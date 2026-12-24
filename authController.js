import jwt from "jsonwebtoken";
import { readTokenFromCookies } from "../middleware/auth.js";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import User from "../models/User.js";
import makeToken from "../utils/token.js";
import { writeAudit } from "../utils/audit.js";
import { recordFailedLogin } from "../utils/rateLimit.js";
import { normalizePhone, phoneFilter, phoneTaken } from "../utils/phone.js";
import { issueAuthCookies, clearAuthCookies } from "../middleware/cookies.js";
import {
  base32Encode, totpNow, verifyTotp, encryptSecret, decryptSecret,
  generateRecoveryCodes, hashRecoveryCode
} from "../utils/otp.js";

const safeUser = (u) => ({
  id: u._id, name: u.name, email: u.email, role: u.role,
  phone: u.phone, age: u.age, gender: u.gender, specialty: u.specialty || "",
  doctorId: u.doctorId, mustChangePassword: u.mustChangePassword,
  emailVerified: u.emailVerified === true, twoFactorEnabled: u.twoFactorEnabled === true
});

const validEmail = (e = "") => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());
const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

/**
 * إرسال بريد — عبر SMTP_HOST الإنتاجي إن وُجد، وإلا تُسجل الرسالة في سجل الخادم
 * (وضع التطوير/الاختبار بلا بيانات اعتماد). لا تُرسل أي بيانات طبية في الإيميلات.
 */
async function sendMail({ to, subject, text }) {
  if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
    // إرسال حقيقي عبر SMTP (nodemailer اختياري إن ثُبت)
    try {
      const nodemailer = (await import("nodemailer")).default;
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: String(process.env.SMTP_SECURE) === "true",
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      });
      await transporter.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text });
      return { sent: true };
    } catch (e) {
      console.error("sendMail:", e.message);
      return { sent: false, error: e.message };
    }
  }
  // وضع بلا SMTP: الرسالة تُطبع في سجل الخادم فقط (يقرأها المطوّر/النظام)
  console.log(`[mail:dev] to=${to} subject="${subject}"\n${text}`);
  return { sent: false, dev: true };
}

export async function register(req, res) {
  try {
    const { name, email, password, phone, age, gender } = req.body;
    if (!name?.trim() || !email?.trim() || !password) return res.status(400).json({ message: "الاسم والبريد وكلمة المرور مطلوبون" });
    if (password.length < 8) return res.status(400).json({ message: "كلمة المرور يجب ألا تقل عن 8 أحرف" });
    if (!validEmail(email)) return res.status(400).json({ message: "صيغة البريد الإلكتروني غير صحيحة" });
    if (age !== undefined && age !== "" && !Number.isFinite(Number(age))) return res.status(400).json({ message: "العمر غير صحيح" });
    if (await User.findOne({ email: email.toLowerCase() })) return res.status(409).json({ message: "البريد الإلكتروني مستخدم بالفعل" });
    if (await phoneTaken(phone)) return res.status(409).json({ message: "رقم الموبايل مستخدم بالفعل" });
    const user = await User.create({ name: name.trim(), email, password: await bcrypt.hash(password, 12), role: "patient", phone: normalizePhone(phone), age: age !== undefined && age !== "" ? Number(age) : undefined, gender });
    await writeAudit(req, "patient.registered", "User", user._id, `تسجيل مريض جديد: ${user.email}`);
    // رمز تأكيد البريد — صالح 24 ساعة، يُخزن مُجزأً فقط
    const verifyToken = crypto.randomBytes(32).toString("hex");
    user.emailVerifyTokenHash = sha256(verifyToken);
    user.emailVerifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();
    const verifyUrl = `${process.env.CLIENT_URL || "http://localhost:5173"}/verify-email?token=${verifyToken}`;
    await sendMail({
      to: user.email,
      subject: "تأكيد البريد الإلكتروني — منصة الدواء",
      text: `أهلًا ${user.name},\nشكرًا لتسجيلك في منصة الدواء.\nأكّد بريدك الإلكتروني من الرابط (صالح 24 ساعة):\n${verifyUrl}\nإن لم تسجل أنت بنفسك فتجاهل هذه الرسالة.`
    });
    issueAuthCookies(res, makeToken(user));
    res.status(201).json({ token: makeToken(user), user: safeUser(user), message: "تم إنشاء الحساب — أرسلنا رابط تأكيد البريد الإلكتروني (صالح 24 ساعة)" });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ message: "البريد أو رقم الموبايل مستخدم بالفعل" }); res.status(500).json({ message: "تعذر إنشاء الحساب" }); }
}

/* ===== تأكيد البريد الإلكتروني ===== */
export async function verifyEmail(req, res) {
  try {
    const token = String(req.body.token || "").trim();
    if (!token) return res.status(400).json({ message: "رمز التأكيد مفقود" });
    const user = await User.findOne({ emailVerifyTokenHash: sha256(token) }).select("+emailVerifyTokenHash +emailVerifyExpires");
    if (!user) return res.status(400).json({ message: "رمز التأكيد غير صحيح أو مستخدم من قبل" });
    if (user.emailVerifyExpires && user.emailVerifyExpires < new Date())
      return res.status(410).json({ message: "انتهت صلاحية رمز التأكيد — سجل الدخول وأعد الإرسال من ملفك" });
    user.emailVerified = true;
    user.emailVerifyTokenHash = null;
    user.emailVerifyExpires = null;
    await user.save();
    await writeAudit(req, "auth.email_verified", "User", user._id, `تأكيد بريد ${user.email}`);
    res.json({ message: "تم تأكيد بريدك الإلكتروني بنجاح" });
  } catch { res.status(500).json({ message: "تعذر تأكيد البريد" }); }
}

/** إعادة إرسال رابط التأكيد — للمستخدم المسجل دخوله فقط */
export async function resendVerification(req, res) {
  try {
    if (req.user.emailVerified) return res.status(409).json({ message: "بريدك مؤكد بالفعل" });
    const user = await User.findById(req.user._id).select("+emailVerifyTokenHash +emailVerifyExpires");
    const verifyToken = crypto.randomBytes(32).toString("hex");
    user.emailVerifyTokenHash = sha256(verifyToken);
    user.emailVerifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();
    const verifyUrl = `${process.env.CLIENT_URL || "http://localhost:5173"}/verify-email?token=${verifyToken}`;
    await sendMail({
      to: user.email, subject: "تأكيد البريد الإلكتروني — منصة الدواء",
      text: `أهلًا ${user.name},\nأكّد بريدك الإلكتروني من الرابط (صالح 24 ساعة):\n${verifyUrl}`
    });
    res.json({ message: "أُرسل رابط التأكيد إلى بريدك إن كان الحساب موجودًا" });
  } catch { res.status(500).json({ message: "تعذر إعادة إرسال رابط التأكيد" }); }
}

/* ===== نسيان كلمة المرور ===== */
export async function forgotPassword(req, res) {
  try {
    const email = String(req.body.email || "").toLowerCase().trim();
    // رد موحد دائمًا (لا نكشف وجود البريد)
    const genericMsg = "إن كان البريد مسجلًا لدينا فستصلك رسالة برابط استعادة كلمة المرور";
    if (!validEmail(email)) return res.json({ message: genericMsg });
    const user = await User.findOne({ email }).select("+resetTokenHash +resetExpires");
    if (!user || !user.active) return res.json({ message: genericMsg });
    const resetToken = crypto.randomBytes(32).toString("hex");
    user.resetTokenHash = sha256(resetToken);
    user.resetExpires = new Date(Date.now() + 60 * 60 * 1000); // ساعة واحدة
    await user.save();
    const resetUrl = `${process.env.CLIENT_URL || "http://localhost:5173"}/reset-password?token=${resetToken}`;
    await sendMail({
      to: user.email, subject: "استعادة كلمة المرور — منصة الدواء",
      text: `وصلنا طلب استعادة كلمة المرور لحسابك.\nأعد التعيين من الرابط (صالح ساعة واحدة):\n${resetUrl}\nإن لم تطلب أنت فتجاهل الرسالة — كلمة مرورك لم تتغير.`
    });
    await writeAudit(req, "auth.forgot_password", "User", user._id, `طلب استعادة كلمة المرور لحساب ${user.email}`);
    res.json({ message: genericMsg });
  } catch { res.status(500).json({ message: "تعذر إرسال طلب الاستعادة" }); }
}

export async function resetPassword(req, res) {
  try {
    const { token, newPassword } = req.body;
    if (!token || !newPassword || newPassword.length < 8)
      return res.status(400).json({ message: "الرمز وكلمة مرور لا تقل عن 8 أحرف مطلوبان" });
    const user = await User.findOne({ resetTokenHash: sha256(token) }).select("+resetTokenHash +resetExpires");
    if (!user || !user.resetExpires || user.resetExpires < new Date())
      return res.status(400).json({ message: "رمز الاستعادة غير صحيح أو منتهي الصلاحية" });
    user.password = await bcrypt.hash(newPassword, 12);
    user.resetTokenHash = null;
    user.resetExpires = null;
    user.mustChangePassword = false;
    user.tokenVersion = (user.tokenVersion || 0) + 1; // إبطال كل الجلسات القديمة فورًا
    await user.save();
    await writeAudit(req, "auth.password_reset", "User", user._id, `إعادة تعيين كلمة المرور بالبريد لحساب ${user.email} وإبطال الجلسات`);
    res.json({ message: "تم تغيير كلمة المرور — سجل الدخول بكلمة المرور الجديدة" });
  } catch { res.status(500).json({ message: "تعذر إعادة تعيين كلمة المرور" }); }
}

/* ===== تسجيل الدخول (بالايميل أو رقم الموبايل، مع 2FA للإدارة) ===== */
export async function login(req, res) {
  try {
    const { email, phone, password, totpCode } = req.body;
    // الدخول بالبريد الإلكتروني أو برقم الموبايل — قيمة واحدة منهما تكفي
    const identifier = String(email || phone || "").trim();
    if (!identifier) return res.status(400).json({ message: "أدخل البريد الإلكتروني أو رقم الموبايل" });
    const isEmail = identifier.includes("@");
    const query = isEmail ? { email: identifier.toLowerCase() } : phoneFilter(identifier);
    // بيانات قديمة قد تحتوي رقمًا مكررًا: نختار الحساب الذي تطابقه كلمة المرور
    const candidates = query ? await User.find(query).select("+password +twoFactorSecret +twoFactorRecovery").limit(5) : [];
    let user = null;
    for (const c of candidates) {
      if (c.active && (await bcrypt.compare(password || "", c.password))) { user = c; break; }
    }
    if (!user) {
      recordFailedLogin(req); // عدّاد محاولات الدخول الفاشلة (حماية من التخمين)
      return res.status(401).json({ message: isEmail ? "البريد الإلكتروني أو كلمة المرور غير صحيحة" : "رقم الموبايل أو كلمة المرور غير صحيحة" });
    }
    // التحقق بخطوتين لحسابات الإدارة المفعّلة — لا دخول بلا رمز صالح
    if (user.role === "admin" && user.twoFactorEnabled) {
      const code = String(totpCode || "").trim();
      let ok = verifyTotp(decryptSecret(user.twoFactorSecret), code);
      if (!ok && code) {
        // رمز استرداد لمرة واحدة (فقد الجهاز) — يُستهلك فور استخدامه
        const hashed = hashRecoveryCode(code);
        // حذف ذري: طلبان متزامنان لا يستخدمان نفس الرمز
        const used = await User.updateOne({ _id: user._id, twoFactorRecovery: hashed }, { $pull: { twoFactorRecovery: hashed } });
        ok = used.modifiedCount === 1;
      }
      if (!ok) {
        recordFailedLogin(req);
        return res.status(401).json({ message: "رمز التحقق بخطوتين مطلوب أو غير صحيح", requires2FA: true });
      }
    }
    issueAuthCookies(res, makeToken(user));
    res.json({ token: makeToken(user), user: safeUser(user) });
  } catch { res.status(500).json({ message: "تعذر تسجيل الدخول" }); }
}

export async function me(req, res) { res.json({ user: safeUser(req.user) }); }

/** تسجيل الخروج: مسح كوكيز الجلسة (httpOnly + CSRF) — التوكن نفسه قصير العمر (12 ساعة) */
export async function logout(req, res) {
  // إبطال كل توكنات الحساب فورًا، لا مسح الكوكي فقط
  const token = readTokenFromCookies(req) || req.headers.authorization?.split(" ")[1];
  try {
    const { id, tv } = jwt.verify(token, process.env.JWT_SECRET);
    await User.updateOne({ _id: id, tokenVersion: tv || 0 }, { $inc: { tokenVersion: 1 } });
  } catch (e) {
    if (!["JsonWebTokenError", "TokenExpiredError"].includes(e.name)) return res.status(500).json({ message: "تعذر تسجيل الخروج" });
  }
  clearAuthCookies(res);
  res.json({ message: "تم تسجيل الخروج" });
}

export async function changePassword(req, res) {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!newPassword || newPassword.length < 8) return res.status(400).json({ message: "كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف" });
    if (newPassword === currentPassword) return res.status(400).json({ message: "كلمة المرور الجديدة يجب أن تختلف عن الحالية" });
    const user = await User.findById(req.user._id).select("+password");
    if (!(await bcrypt.compare(currentPassword || "", user.password))) return res.status(400).json({ message: "كلمة المرور الحالية غير صحيحة" });
    user.password = await bcrypt.hash(newPassword, 12);
    user.mustChangePassword = false;
    user.tokenVersion = (user.tokenVersion || 0) + 1; // إبطال كل الجلسات القديمة
    await user.save();
    await writeAudit(req, "auth.password_changed", "User", user._id, `تغيير كلمة المرور وإبطال الجلسات القديمة لحساب ${user.email}`);
    issueAuthCookies(res, makeToken(user));
    res.json({ message: "تم تغيير كلمة المرور بنجاح", token: makeToken(user), user: safeUser(user) });
  } catch { res.status(500).json({ message: "تعذر تغيير كلمة المرور" }); }
}

/* ===== إدارة التحقق بخطوتين (أدمن) ===== */

/** بدء التهيئة: يولد سرًّا جديدًا ويعرضه — لا يُفعّل قبل تأكيد رمز صالح */
export async function setup2FA(req, res) {
  try {
    if (req.user.role !== "admin") return res.status(403).json({ message: "التحقق بخطوتين متاح لحسابات الإدارة" });
    const secret = base32Encode(crypto.randomBytes(20)); // 160 بت
    const otpauth = `otpauth://totp/${encodeURIComponent("AL DAWA:" + req.user.email)}?secret=${secret}&issuer=AL%20DAWA&algorithm=SHA1&digits=6&period=30`;
    const user = await User.findById(req.user._id).select("+twoFactorSecret");
    // لا يُستبدل السر وهو مفعّل: التغيير يمر أولًا بالتعطيل (المحمي بكلمة المرور)
    if (user.twoFactorEnabled) return res.status(409).json({ message: "التحقق بخطوتين مفعّل بالفعل — عطّله أولًا بكلمة المرور ثم أعد التهيئة" });
    user.twoFactorSecret = encryptSecret(secret); // يُحفظ مشفرًا — يظل غير مفعّل حتى التأكيد
    await user.save();
    res.json({
      secret,
      otpauth,
      currentCode: totpNow(secret), // للتأكد من مطابقة تطبيق المصادقة في وضع العرض
      message: "أضف المفتاح إلى تطبيق المصادقة (Google Authenticator/Authy مثلًا) ثم أكّده برمز صالح من التفعيل"
    });
  } catch { res.status(500).json({ message: "تعذر بدء تهيئة التحقق بخطوتين" }); }
}

/** تفعيل 2FA: يتطلب رمزًا صالحًا من السر المولد + يولد رموز استرداد */
export async function enable2FA(req, res) {
  try {
    if (req.user.role !== "admin") return res.status(403).json({ message: "التحقق بخطوتين متاح لحسابات الإدارة" });
    const user = await User.findById(req.user._id).select("+twoFactorSecret +twoFactorRecovery");
    if (!user.twoFactorSecret) return res.status(409).json({ message: "ابدأ التهيئة أولًا" });
    if (!verifyTotp(decryptSecret(user.twoFactorSecret), String(req.body.code || ""))) {
      recordFailedLogin(req);
      return res.status(400).json({ message: "الرمز غير صحيح — تأكد من وقت تطبيق المصادقة" });
    }
    const recovery = generateRecoveryCodes(8);
    user.twoFactorEnabled = true;
    user.twoFactorRecovery = recovery.map(hashRecoveryCode);
    await user.save();
    await writeAudit(req, "auth.2fa_enabled", "User", user._id, `تفعيل التحقق بخطوتين لحساب ${user.email}`);
    res.json({
      recoveryCodes: recovery, // تُعرض مرة واحدة فقط — يحفظها المستخدم آمنًا
      message: "تم تفعيل التحقق بخطوتين. احفظ رموز الاسترداد في مكان آمن — كل رمز يُستخدم مرة واحدة عند فقد الجهاز."
    });
  } catch { res.status(500).json({ message: "تعذر تفعيل التحقق بخطوتين" }); }
}

/** تعطيل 2FA: يتطلب كلمة المرور الحالية (حارس ضد الاستيلاء على الجلسة) */
export async function disable2FA(req, res) {
  try {
    const user = await User.findById(req.user._id).select("+password +twoFactorSecret +twoFactorRecovery");
    if (!(await bcrypt.compare(String(req.body.password || ""), user.password)))
      return res.status(400).json({ message: "كلمة المرور غير صحيحة" });
    user.twoFactorEnabled = false;
    user.twoFactorSecret = null;
    user.twoFactorRecovery = [];
    await user.save();
    await writeAudit(req, "auth.2fa_disabled", "User", user._id, `تعطيل التحقق بخطوتين لحساب ${user.email}`);
    res.json({ message: "تم تعطيل التحقق بخطوتين" });
  } catch { res.status(500).json({ message: "تعذر تعطيل التحقق بخطوتين" }); }
}

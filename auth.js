import jwt from "jsonwebtoken";
import crypto from "crypto";
import User from "../models/User.js";

/**
 * ============ التوكن في httpOnly Cookie + حماية CSRF ============
 * الوضع المزدوج المتوافق مع الواجهات القديمة:
 *  - الافتراضي (USE_HTTP_ONLY_COOKIE=on): التوكن في كوكي httpOnly SameSite=Lax
 *    + كوكي CSRF قابل للقراءة من JS يُعاد في ترويسة X-CSRF-Token مع كل تعديل.
 *  - الوضع المتاح أيضًا: Authorization: Bearer (الاختبارات الحالية والأدوات).
 * الكوكي يُمضى بـ HMAC (لإبطال أي تلاعب) ويحمل نفس مطالبات الـJWT (id/tv).
 */

const COOKIE_NAME = "al_dawa_token";
const CSRF_COOKIE = "al_dawa_csrf";
const cookieMaxAgeMs = 12 * 60 * 60 * 1000; // 12 ساعة — مطابقة لصلاحية الـJWT

function cookieSecret() {
  // مفتاح توقيع الكوكي من سر البيئة (مستقل عن JWT_SECRET لطبقة حماية إضافية)
  return process.env.COOKIE_SECRET || process.env.JWT_SECRET || "";
}

function signValue(value) {
  const sig = crypto.createHmac("sha256", cookieSecret()).update(String(value)).digest("base64url");
  return `${value}.${sig}`;
}

function verifySignedValue(packed) {
  if (typeof packed !== "string") return null;
  const idx = packed.lastIndexOf(".");
  if (idx === -1) return null;
  const value = packed.slice(0, idx);
  const expected = crypto.createHmac("sha256", cookieSecret()).update(value).digest("base64url");
  const a = Buffer.from(packed.slice(idx + 1)), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return value;
}

/** إصدار الكوكيز بعد تسجيل الدخول/التسجيل: توكن httpOnly + رمز CSRF للواجهة */
export function issueAuthCookies(res, token, { secure = process.env.NODE_ENV === "production" } = {}) {
  const csrfToken = crypto.randomBytes(24).toString("base64url");
  const common = { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: cookieMaxAgeMs, domain: process.env.COOKIE_DOMAIN || undefined };
  res.cookie(COOKIE_NAME, signValue(token), common);
  // كوكي CSRF يقرأه JS ليعيده في الترويسة — ليس httpOnly بطبيعته
  res.cookie(CSRF_COOKIE, csrfToken, { ...common, httpOnly: false });
  return csrfToken;
}

export function clearAuthCookies(res) {
  res.clearCookie(COOKIE_NAME, { path: "/", domain: process.env.COOKIE_DOMAIN || undefined });
  res.clearCookie(CSRF_COOKIE, { path: "/", domain: process.env.COOKIE_DOMAIN || undefined });
}

export function readTokenFromCookies(req) {
  const packed = req.cookies?.[COOKIE_NAME];
  const token = verifySignedValue(packed);
  return token || null;
}

// مسارات مسموحة حتى مع وجود mustChangePassword (تغيير كلمة المرور وجلب بيانات الجلسة الحالية)
function allowedForTempPassword(req) {
  const base = req.baseUrl || "";
  const rel = req.path.startsWith(base) ? req.path.slice(base.length) || "/" : req.path;
  if (base.endsWith("/auth")) return ["/change-password", "/me"].includes(rel);
  return false;
}

/** حماية CSRF: كل طلب تعديل (غير GET/HEAD/OPTIONS) بجانب كوكي التوكن
 *  يجب أن يحمل ترويسة X-CSRF-Token مطابقة لكوكي CSRF — Double Submit Cookie */
function csrfGuard(req) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true; // القراءة بلا حماية CSRF
  if (!readTokenFromCookies(req)) return true; // لا يعتمد على الكوكي (Bearer) → لا CSRF ممكن
  const cookieCsrf = req.cookies?.[CSRF_COOKIE];
  const headerCsrf = req.headers["x-csrf-token"];
  if (!cookieCsrf || !headerCsrf) return false;
  const a = Buffer.from(String(cookieCsrf)), b = Buffer.from(String(headerCsrf));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function protect(req, res, next) {
  try {
    if (!csrfGuard(req)) return res.status(403).json({ message: "فشل التحقق CSRF — أعد تحميل الصفحة" });
    // التوكن من الكوكي الموقّع أو من ترويسة Bearer (توافق الأدوات والاختبارات)
    const token = readTokenFromCookies(req)
      || (req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.split(" ")[1] : null);
    if (!token) return res.status(401).json({ message: "سجل الدخول أولاً" });
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // التحقق من وجود الحساب ونشاطه والدور من قاعدة البيانات — لا يعتمد على محتوى الـtoken
    const user = await User.findById(decoded.id);
    if (!user || !user.active) return res.status(401).json({ message: "الحساب غير متاح" });
    // إبطال الجلسات القديمة بعد تغيير كلمة المرور (مطابقة إصدار الجلسة)
    if ((decoded.tv || 0) !== (user.tokenVersion || 0)) {
      return res.status(401).json({ message: "جلسة الدخول لم تعد صالحة، سجل الدخول مرة أخرى" });
    }
    req.user = user;
    // إجبار الموظفين على تغيير كلمة المرور المؤقتة قبل استخدام أي وظيفة أخرى
    if (user.mustChangePassword && !allowedForTempPassword(req)) {
      return res.status(403).json({ message: "يجب تغيير كلمة المرور المؤقتة أولاً قبل استخدام النظام" });
    }
    next();
  } catch {
    return res.status(401).json({ message: "جلسة الدخول غير صالحة، سجل الدخول مرة أخرى" });
  }
}

export const allowRoles = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ message: "ليس لديك صلاحية لتنفيذ هذا الإجراء" });
  }
  next();
};

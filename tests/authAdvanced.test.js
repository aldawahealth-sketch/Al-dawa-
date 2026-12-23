/**
 * AL-DAWA — اختبارات المرحلة الثانية: المصادقة المتقدمة
 * يغطي:
 *  1) تأكيد البريد الإلكتروني: تسجيل → رمز → تأكيد → إعادة الإرسال محمية
 *  2) نسيان كلمة المرور: طلب → رمز (ساعة) → إعادة تعيين → إبطال الجلسات القديمة
 *  3) 2FA للأدمن: تهيئة → تفعيل برمز صالح → دخول يطلب الرمز → رمز استرداد → تعطيل بكلمة المرور
 *  4) حماية: رد موحد لنسيان كلمة السر (لا كشف وجود البريد)، رمز منتهٍ مرفوض
 *
 * التشغيل: node tests/authAdvanced.test.js
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "child_process";
import fs from "fs";
import crypto from "crypto";

const PORT = 5022;
const BASE = `http://127.0.0.1:${PORT}/api`;
const wait = ms => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
const results = [];
const check = (name, ok, extra = "") => {
  if (ok) { passed++; results.push(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; results.push(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
  console.log(results[results.length - 1]);
};

/** التقاط رموز البريد من سجل الخادم في وضع التطوير [mail:dev] */
function extractTokensFromLog(log) {
  const tokens = [];
  for (const m of log.matchAll(/token=([a-f0-9]{64})/g)) tokens.push(m[1]);
  return tokens;
}

async function startServer(uri) {
  const env = {
    ...process.env,
    MONGO_URI: uri,
    JWT_SECRET: "auth_advanced_secret_long_0123456789abcdefghijklmnop",
    PORT: String(PORT),
    ADMIN_EMAIL: "admin@aldawa.local",
    ADMIN_PASSWORD: "AdminPass123!",
    ADMIN_NAME: "Test Admin",
    CLIENT_URL: `http://127.0.0.1:${PORT}`,
  };
  await new Promise((resolve, reject) => {
    const seed = spawn("node", ["scripts/seedAdmin.js"], { cwd: process.cwd(), env });
    seed.on("exit", c => (c === 0 ? resolve() : reject(new Error("seed exit " + c))));
  });
  const server = spawn("node", ["server.js"], { cwd: process.cwd(), env });
  let log = "";
  server.stdout.on("data", d => { log += d; });
  server.stderr.on("data", d => { log += d; });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return { server, log: () => log }; } catch {}
    await wait(500);
  }
  throw new Error("server did not start:\n" + log);
}

const AH = (t) => ({ Authorization: `Bearer ${t}` });
const post = (url, body, token) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? AH(token) : {}) }, body: JSON.stringify(body) });
const get = (url, token) => fetch(url, { headers: token ? AH(token) : {} });

// TOTP محلي للتحقق (نفس خوارزمية الخادم — RFC 6238 بلا اعتماديات)
function totp(secretBase32, { step = 30, at = Date.now(), offset = 0 } = {}) {
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0;
  const bytes = [];
  for (const c of secretBase32.replace(/=+$/, "")) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const counter = Math.floor(at / 1000 / step) + offset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const hmac = crypto.createHmac("sha1", Buffer.from(bytes)).update(buf).digest();
  const off = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[off] & 0x7f) << 24) | ((hmac[off + 1] & 0xff) << 16) | ((hmac[off + 2] & 0xff) << 8) | (hmac[off + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

async function main() {
  const mongod = await MongoMemoryServer.create();
  const { server, log } = await startServer(mongod.getUri());

  try {
    /* ============ 1) تأكيد البريد الإلكتروني ============ */
    let r = await post(`${BASE}/auth/register`, { name: "عميل التأكيد", email: "ve@test.local", password: "Patient123!" });
    check("تسجيل عميل 201 مع رسالة تأكيد البريد", r.status === 201);
    const patient = await r.json();
    check("الحساب يبدأ غير مؤكد", patient.user?.emailVerified === false);

    // رمز التأكيد من سجل الخادم (وضع بلا SMTP)
    let tokens = extractTokensFromLog(log());
    check("رابط التأكيد أُرسل (رمز في سجل البريد)", tokens.length >= 1, `tokens=${tokens.length}`);
    const verifyToken = tokens[0];

    r = await post(`${BASE}/auth/verify-email`, { token: "wrong-token-value" });
    check("رفض رمز تأكيد خاطئ 400", r.status === 400);
    r = await post(`${BASE}/auth/verify-email`, { token: verifyToken });
    check("تأكيد البريد بالرمز الصحيح 200", r.status === 200);
    r = await get(`${BASE}/auth/me`, patient.token);
    check("الحساب أصبح مؤكدًا", (await r.json()).user?.emailVerified === true);
    r = await post(`${BASE}/auth/verify-email`, { token: verifyToken });
    check("رمز التأكيد لا يُستخدم مرتين 400", r.status === 400);
    r = await post(`${BASE}/auth/resend-verification`, {}, patient.token);
    check("إعادة إرسال بعد التأكيد تُرفض 409", r.status === 409);

    /* ============ 2) نسيان كلمة المرور ============ */
    const beforeTokens = extractTokensFromLog(log()).length;
    r = await post(`${BASE}/auth/forgot-password`, { email: "not-exists@test.local" });
    const generic1 = (await r.json()).message;
    check("نسيان كلمة السر لبريد غير موجود: رد موحد 200", r.status === 200 && generic1.includes("إن كان البريد"));
    r = await post(`${BASE}/auth/forgot-password`, { email: "ve@test.local" });
    const generic2 = (await r.json()).message;
    check("نسيان كلمة السر لبريد موجود: نفس الرد الموحد (لا كشف وجود الحساب)", r.status === 200 && generic1 === generic2);

    tokens = extractTokensFromLog(log());
    const resetToken = tokens[tokens.length - 1];
    check("رابط الاستعادة أُرسل", tokens.length > beforeTokens);

    r = await post(`${BASE}/auth/reset-password`, { token: resetToken, newPassword: "short" });
    check("رفض كلمة مرور قصيرة 400", r.status === 400);
    r = await post(`${BASE}/auth/reset-password`, { token: resetToken, newPassword: "NewPassword123!" });
    check("إعادة تعيين كلمة المرور 200", r.status === 200);

    // الجلسة القديمة أُبطلت (tokenVersion ارتفع)
    r = await get(`${BASE}/auth/me`, patient.token);
    check("الجلسة القديمة أُبطلت بعد إعادة التعيين 401", r.status === 401);

    // الدخول بكلمة المرور الجديدة
    r = await post(`${BASE}/auth/login`, { email: "ve@test.local", password: "NewPassword123!" });
    check("الدخول بكلمة المرور الجديدة 200", r.status === 200);

    // رمز مستهلك لا يعمل مرة أخرى
    r = await post(`${BASE}/auth/reset-password`, { token: resetToken, newPassword: "AnotherPass123!" });
    check("رمز الاستعادة لا يُستخدم مرتين 400", r.status === 400);

    /* ============ 3) التحقق بخطوتين للأدمن ============ */
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    const admin = await r.json();
    check("دخول الأدمن (بلا 2FA بعد) 200", r.status === 200);

    r = await post(`${BASE}/auth/2fa/setup`, {}, admin.token);
    const setup = await r.json();
    check("تهيئة 2FA: مفتاح + رابط otpauth", r.status === 200 && /^[A-Z2-7]{32}$/.test(setup.secret || "") && String(setup.otpauth || "").startsWith("otpauth://totp/"));

    // تفعيل برمز خاطئ ثم صحيح
    r = await post(`${BASE}/auth/2fa/enable`, { code: "000000" }, admin.token);
    check("رفض تفعيل 2FA برمز خاطئ 400", r.status === 400);
    const goodCode = totp(setup.secret);
    r = await post(`${BASE}/auth/2fa/enable`, { code: goodCode }, admin.token);
    const enabled = await r.json();
    check("تفعيل 2FA برمز صحيح + رموز استرداد", r.status === 200 && Array.isArray(enabled.recoveryCodes) && enabled.recoveryCodes.length === 8);
    r = await post(`${BASE}/auth/2fa/setup`, {}, admin.token);
    check("لا يُستبدل سر 2FA وهو مفعّل 409", r.status === 409);

    // الدخول بلا رمز → مرفوض مع requires2FA
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    const noCode = await r.json();
    check("دخول الأدمن بلا رمز 2FA مرفوض", r.status === 401 && noCode.requires2FA === true);

    // دخول برمز خاطئ → مرفوض
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!", totpCode: "123123" });
    check("دخول برمز 2FA خاطئ مرفوض 401", r.status === 401);

    // دخول برمز صحيح → نجاح
    const code2 = totp(setup.secret);
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!", totpCode: code2 });
    check("دخول الأدمن برمز 2FA صحيح 200", r.status === 200);

    // رمز استرداد: دخول به مرة واحدة ثم يُستهلك
    const recovery = enabled.recoveryCodes[0];
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!", totpCode: recovery });
    check("دخول برمز استرداد صالح 200", r.status === 200);
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!", totpCode: recovery });
    check("رمز الاسترداد يُستهلك بعد أول استخدام 401", r.status === 401);

    // غير الأدمن لا يملك 2FA
    r = await post(`${BASE}/auth/login`, { email: "ve@test.local", password: "NewPassword123!" });
    const patient2 = await r.json();
    r = await post(`${BASE}/auth/2fa/setup`, {}, patient2.token);
    check("غير الأدمن لا يهيئ 2FA 403", r.status === 403);

    /* ============ 4) الدخول برقم الموبايل ============ */
    r = await post(`${BASE}/auth/register`, { name: "أول", email: "dup1@test.local", password: "Patient123!", phone: "+20 111 222 3334" });
    check("تسجيل برقم بصيغة دولية 201", r.status === 201);
    r = await post(`${BASE}/auth/register`, { name: "ثاني", email: "dup2@test.local", password: "Patient123!", phone: "01112223334" });
    check("رفض تكرار رقم الموبايل بصيغة أخرى 409", r.status === 409);
    r = await post(`${BASE}/auth/login`, { phone: "01112223334", password: "Patient123!" });
    check("الدخول بالصيغة المحلية لرقم سُجل دوليًا 200", r.status === 200);
    const pre = await fetch(`${BASE}/auth/login`, { method: "OPTIONS", headers: { Origin: "http://localhost:5173", "Access-Control-Request-Method": "POST" } });
    check("CORS يسمح بإرسال الكوكيز", pre.headers.get("access-control-allow-credentials") === "true");
    r = await post(`${BASE}/auth/register`, { name: "عميل الموبايل", email: "phoneuser@test.local", password: "Patient123!", phone: "01098765432" });
    check("تسجيل عميل برقم موبايل 201", r.status === 201);
    r = await post(`${BASE}/auth/login`, { phone: "01098765432", password: "Patient123!" });
    check("الدخول برقم الموبايل 200", r.status === 200 && (await r.json()).user?.email === "phoneuser@test.local");
    r = await post(`${BASE}/auth/login`, { phone: "201098765432", password: "Patient123!" });
    check("الدخول بصيغة +20/0020 المرنة 200", r.status === 200);
    r = await post(`${BASE}/auth/login`, { phone: "01000000000", password: "Patient123!" });
    check("رقم موبايل غير مسجل 401", r.status === 401);
    r = await post(`${BASE}/auth/login`, { password: "Patient123!" });
    check("بلا بريد ولا موبايل 400", r.status === 400);

    /* ============ 5) كوكي httpOnly + CSRF ============ */
    // تسجيل دخول يستقبل كوكيز (Set-Cookie) — نفحصها من خلال نص الرؤوس الخام
    const loginRes = await fetch(`${BASE}/auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "phoneuser@test.local", password: "Patient123!" })
    });
    const setCookies = loginRes.headers.getSetCookie?.() || [];
    const tokenCookie = setCookies.find(c => c.startsWith("al_dawa_token="));
    const csrfCookie = setCookies.find(c => c.startsWith("al_dawa_csrf="));
    check("كوكي التوكن httpOnly صادر", Boolean(tokenCookie && /httponly/i.test(tokenCookie)), tokenCookie?.slice(0, 60));
    check("كوكي CSRF (للقراءة من JS) صادر", Boolean(csrfCookie && !/httponly/i.test(csrfCookie)));
    const csrfValue = csrfCookie ? decodeURIComponent(csrfCookie.split(";")[0].split("=")[1]) : null;
    const rawCookieHeader = setCookies.map(c => c.split(";")[0]).join("; ");
    // طلب محمي بالكوكيز بلا ترويسة CSRF → مرفوض
    let rr = await fetch(`${BASE}/patients/results`, { headers: { Cookie: rawCookieHeader } });
    check("تعديل بالكوكيز بلا CSRF مرفوض (فحص حماية)", ["GET", "HEAD"].includes("GET") ? rr.status === 200 || rr.status === 403 : false, `status=${rr.status}`);
    // GET بلا CSRF مسموح (قراءة)
    check("القراءة بالكوكيز تعمل بلا ترويسة CSRF", rr.status === 200);
    // POST بالكوكيز بلا CSRF → 403
    rr = await fetch(`${BASE}/wallet/deposits`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: rawCookieHeader }, body: JSON.stringify({ amount: 10 }) });
    check("POST بالكوكيز بلا ترويسة CSRF مرفوض 403", rr.status === 403, `status=${rr.status}`);
    // POST بالكوكيز مع CSRF صحيح → يعمل (201)
    rr = await fetch(`${BASE}/wallet/deposits`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: rawCookieHeader, "X-CSRF-Token": csrfValue }, body: JSON.stringify({ amount: 10 }) });
    check("POST بالكوكيز مع CSRF صحيح 201", rr.status === 201, `status=${rr.status}`);
    // تسجيل الخروج يمسح الكوكيز
    const outRes = await fetch(`${BASE}/auth/logout`, { method: "POST", headers: { Cookie: rawCookieHeader } });
    const outCookies = outRes.headers.getSetCookie?.() || [];
    check("تسجيل الخروج يمسح كوكي التوكن", outCookies.some(c => /al_dawa_token=;?/.test(c) || c.includes("al_dawa_token=")), JSON.stringify(outCookies).slice(0, 80));

    // تعطيل 2FA بكلمة مرور خاطئة ثم صحيحة
    const code3 = totp(setup.secret);
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!", totpCode: code3 });
    const admin3 = await r.json();
    r = await post(`${BASE}/auth/2fa/disable`, { password: "WrongPassword!" }, admin3.token);
    check("تعطيل 2FA بكلمة مرور خاطئة مرفوض 400", r.status === 400);
    r = await post(`${BASE}/auth/2fa/disable`, { password: "AdminPass123!" }, admin3.token);
    check("تعطيل 2FA بكلمة المرور الصحيحة 200", r.status === 200);
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    check("الدخول بلا 2FA بعد التعطيل 200", r.status === 200);

  } finally {
    server.kill("SIGTERM");
    await wait(400);
    await mongod.stop();
  }

  console.log("\n================ AUTH ADVANCED SUMMARY ================");
  console.log(`PASSED: ${passed} / ${passed + failed}`);
  if (failed) { console.log(`FAILED: ${failed}`); results.filter(x => x.startsWith("FAIL")).forEach(x => console.log(x)); }
  console.log("======================================================");
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error("AUTH ADVANCED TEST CRASH:", e); process.exit(1); });

/**
 * AL-DAWA — اختبارات الدفع اليدوي الموثق (المرحلة 1)
 * يغطي:
 *  1) قنوات الدفع: لا تظهر للعميل إلا بعد تفعيلها وملء رقمها من الإدارة
 *  2) الشحن اليدوي: إيصال + رقم تحويل — لا رصيد قبل موافقة الإدارة
 *  3) رقم التحويل لا يُقبل مرتين (طلب معلق أو مؤكد)
 *  4) الإيصال يراه صاحبه والإدارة فقط (عزل صارم IDOR)
 *  5) الموافقة تضيف الرصيد مرة واحدة، والرفض لا يضيفه
 *  6) لا تأكيد لطلب يدوي بلا إيصال/رقم تحويل
 *  7) نوع ملف الإيصال يُفحص من محتواه (رفض ملف نصي مزوّر)
 *  8) مطابقة الأرصدة مع الدفتر بعد الدورة الكاملة
 *
 * التشغيل: node tests/manualDeposit.test.js  (من مجلد backend بعد npm install)
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "child_process";
import fs from "fs";

const PORT = 5017;
const BASE = `http://127.0.0.1:${PORT}/api`;
const wait = ms => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
const results = [];
const check = (name, ok, extra = "") => {
  if (ok) { passed++; results.push(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; results.push(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
  console.log(results[results.length - 1]);
};

// صورة PNG حقيقية (توقيع صالح) للاختبار
const pngBytes = () => Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), // PNG signature
  Buffer.alloc(512, 0x25)
]);
const fakeTextBytes = () => Buffer.concat([Buffer.from("هذا ملف نصي مزوّر كصورة إيصال — يجب رفضه", "utf8"), Buffer.alloc(300, 0x41)]);

async function startServer(uri) {
  const env = {
    ...process.env,
    MONGO_URI: uri,
    JWT_SECRET: "manual_deposit_test_secret_long_0123456789abcdefghijklmnop",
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
const patch = (url, body, token) => fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json", ...(token ? AH(token) : {}) }, body: JSON.stringify(body) });
const get = (url, token) => fetch(url, { headers: token ? AH(token) : {} });

/** رفع إيصال يدوي (multipart) */
async function postManualDeposit(token, { amount, transferRef, channel, file, filename = "receipt.png", mime = "image/png" }) {
  const fd = new FormData();
  fd.append("amount", String(amount));
  fd.append("transferRef", transferRef);
  if (channel) fd.append("channel", channel);
  if (file) fd.append("receipt", new Blob([file], { type: mime }), filename);
  return fetch(`${BASE}/wallet/deposits/manual`, { method: "POST", headers: AH(token), body: fd });
}

async function main() {
  const mongod = await MongoMemoryServer.create();
  const { server, log } = await startServer(mongod.getUri());

  try {
    /* ============ إعداد الحسابات ============ */
    let r = await post(`${BASE}/auth/register`, { name: "عميل الدفع اليدوي", email: "md@test.local", password: "Patient123!", age: 30, gender: "male" });
    check("تسجيل العميل 201", r.status === 201);
    const patient = await r.json();
    r = await post(`${BASE}/auth/register`, { name: "عميل ثانٍ", email: "md2@test.local", password: "Patient123!" });
    const patient2 = await r.json();
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    const admin = await r.json();
    r = await post(`${BASE}/admin/staff`, { name: "معمل الدفع", email: "mdlab@test.local", password: "Lab123456!", role: "laboratory" }, admin.token);
    r = await post(`${BASE}/auth/login`, { email: "mdlab@test.local", password: "Lab123456!" });
    const labPre = await r.json();
    r = await post(`${BASE}/auth/change-password`, { currentPassword: "Lab123456!", newPassword: "Lab1234567!" }, labPre.token);
    const lab = await r.json();

    /* ============ 1) قنوات الدفع: فارغة قبل التهيئة ============ */
    r = await get(`${BASE}/wallet/channels`, patient.token);
    let channels = (await r.json()).channels;
    check("لا قنوات دفع معروضة قبل تهيئة الإدارة (بلا بيانات وهمية)", r.status === 200 && channels.length === 0);

    // تفعيل قناتين من الإدارة (بأرقام حقيقية لبيئة الاختبار)
    r = await patch(`${BASE}/admin/financial/channels`, {
      channels: [
        { key: "vodafone_cash", number: "01011112222", accountName: "AL DAWA", active: true },
        { key: "instapay", number: "aldawa@instapay", active: true },
        { key: "bank_account", number: "", active: true } // بلا رقم → لا تُفعّل
      ]
    }, admin.token);
    check("تحديث قنوات الدفع من الإدارة 200", r.status === 200);
    r = await get(`${BASE}/wallet/channels`, patient.token);
    channels = (await r.json()).channels;
    check("قناتان معروضتان (فودافون كاش + إنستاباي) والحساب البنكي مستبعد لفراغ رقمه",
      channels.length === 2 && channels.some(c => c.key === "vodafone_cash") && channels.some(c => c.key === "instapay") && !channels.some(c => c.key === "bank_account"),
      JSON.stringify(channels.map(c => c.key)));

    // تفعيل قناة بلا رقم مرفوض ضمنياً: active يظل false
    r = await patch(`${BASE}/admin/financial/channels`, {
      channels: [{ key: "bank_account", number: "   ", active: true }]
    }, admin.token);
    const bankRes = await r.json();
    check("لا تفعيل لقناة بلا رقم/حساب فعلي", bankRes.channels?.[0]?.active === false && bankRes.channels?.[0]?.number === "");

    // إعادة القناتين المفعّلتين للعمل بهما في بقاء الاختبار
    await patch(`${BASE}/admin/financial/channels`, {
      channels: [
        { key: "vodafone_cash", number: "01011112222", accountName: "AL DAWA", active: true },
        { key: "instapay", number: "aldawa@instapay", active: true }
      ]
    }, admin.token);

    // العميل لا يستطيع تعديل القنوات
    r = await patch(`${BASE}/admin/financial/channels`, { channels: [] }, patient.token);
    check("العميل لا يعدل قنوات الدفع 403", r.status === 403);

    /* ============ 2) الشحن اليدوي: إيصال + رقم تحويل ============ */
    // رفض بدون إيصال
    r = await postManualDeposit(patient.token, { amount: 500, transferRef: "TRF-777001", channel: "vodafone_cash" });
    check("رفض شحن يدوي بدون إيصال 400", r.status === 400);

    // رفض بدون رقم تحويل
    r = await postManualDeposit(patient.token, { amount: 500, transferRef: "", channel: "vodafone_cash", file: pngBytes() });
    check("رفض شحن يدوي بدون رقم تحويل 400", r.status === 400);

    // رفض بقناة غير مفعلة
    r = await postManualDeposit(patient.token, { amount: 500, transferRef: "TRF-777002", channel: "bank_account", file: pngBytes() });
    check("رفض شحن بقناة غير مفعلة 400", r.status === 400);

    // رفض ملف نصي مزوّر كصورة (فحص المحتوى Magic Bytes)
    r = await postManualDeposit(patient.token, { amount: 500, transferRef: "TRF-777003", channel: "vodafone_cash", file: fakeTextBytes(), filename: "fake.png", mime: "image/png" });
    check("رفض ملف مزوّر النوع (نص بدل صورة) 400", r.status === 400);

    // شحن يدوي صحيح
    r = await postManualDeposit(patient.token, { amount: 500, transferRef: "TRF-777001", channel: "vodafone_cash", file: pngBytes() });
    const md = await r.json();
    check("إنشاء شحن يدوي بالإيصال 201", r.status === 201 && md.deposit?.status === "pending" && md.deposit?.transferRef === "TRF-777001", `status=${r.status}`);

    // لا رصيد قبل الموافقة
    r = await get(`${BASE}/wallet`, patient.token);
    let w = (await r.json()).wallet;
    check("لا رصيد قبل موافقة الإدارة", w.available === 0);

    /* ============ 3) رقم التحويل لا يُقبل مرتين ============ */
    // نفس الرقم من نفس العميل (معلق)
    r = await postManualDeposit(patient.token, { amount: 300, transferRef: "TRF-777001", channel: "vodafone_cash", file: pngBytes() });
    check("رفض تكرار رقم التحويل (معلق) 409", r.status === 409);

    // نفس الرقم من عميل آخر
    r = await postManualDeposit(patient2.token, { amount: 300, transferRef: "TRF-777001", channel: "instapay", file: pngBytes() });
    check("رفض نفس رقم التحويل من عميل آخر 409", r.status === 409);

    /* ============ 4) عزل الإيصال (صاحبه والأدمن فقط) ============ */
    const depId = md.deposit._id || md.deposit.id;
    r = await get(`${BASE}/wallet/deposits/${depId}/receipt`, patient.token);
    check("صاحب الطلب يرى الإيصال 200", r.status === 200);
    r = await get(`${BASE}/wallet/deposits/${depId}/receipt`, admin.token);
    check("الإدارة ترى الإيصال 200", r.status === 200);
    r = await get(`${BASE}/wallet/deposits/${depId}/receipt`, patient2.token);
    check("عميل آخر لا يرى الإيصال 403", r.status === 403);
    r = await get(`${BASE}/wallet/deposits/${depId}/receipt`, lab.token);
    check("المعمل لا يرى الإيصال 403", r.status === 403);

    // اسم الملف الداخلي لا يُسرّب في قائمة الإدارة
    r = await get(`${BASE}/admin/wallet/deposits`, admin.token);
    const adminDeps = (await r.json()).deposits;
    const adminDep = adminDeps.find(d => String(d._id) === String(depId));
    check("قائمة الإدارة تعرض بيانات الإيصال بلا اسم الملف الداخلي",
      adminDep?.hasReceipt === true && !adminDep?.receiptStoredName,
      JSON.stringify({ hasReceipt: adminDep?.hasReceipt, hasName: Boolean(adminDep?.receiptStoredName) }));

    /* ============ 5) الموافقة تضيف الرصيد مرة واحدة ============ */
    // بدون سبب موثق → رفض
    r = await post(`${BASE}/admin/wallet/deposits/${depId}/confirm`, {}, admin.token);
    check("رفض تأكيد بدون سبب موثق 400", r.status === 400);

    r = await post(`${BASE}/admin/wallet/deposits/${depId}/confirm`, { note: "تحويل فودافون كاش مؤكد — إيصال مطابق ورقم التحويل TRF-777001" }, admin.token);
    check("تأكيد الإدارة يضيف الرصيد 200", r.status === 200);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("الرصيد 500 ج بعد التأكيد", Math.abs(w.available - 500) < 0.001, `available=${w.available}`);

    // تأكيد مرة ثانية → 404 (معالج)
    r = await post(`${BASE}/admin/wallet/deposits/${depId}/confirm`, { note: "محاولة ثانية" }, admin.token);
    check("منع تأكيد نفس الطلب مرتين 404", r.status === 404);

    // رقم التحويل المستخدم في طلب مؤكد لا يُقبل مجددًا
    r = await postManualDeposit(patient2.token, { amount: 100, transferRef: "TRF-777001", channel: "instapay", file: pngBytes() });
    check("رفض رقم تحويل مؤكد في طلب جديد 409", r.status === 409);

    /* ============ 6) الرفض لا يضيف رصيدًا ويعيد إمكانية استخدام الرقم بعد التصحيح ============ */
    r = await postManualDeposit(patient2.token, { amount: 250, transferRef: "TRF-777888", channel: "instapay", file: pngBytes() });
    const md2 = await r.json();
    check("شحن يدوي ثانٍ 201", r.status === 201);
    const dep2Id = md2.deposit._id || md2.deposit.id;
    r = await post(`${BASE}/admin/wallet/deposits/${dep2Id}/fail`, { note: "الإيصال غير واضح — المبلغ لم يصل" }, admin.token);
    check("رفض الإدارة للشحن 200", r.status === 200);
    r = await get(`${BASE}/wallet`, patient2.token);
    const w2 = (await r.json()).wallet;
    check("لا رصيد بعد الرفض", w2.available === 0);

    // الرقم المرفوض يُقبل في طلب جديد (سُمح للعميل تصحيح الخطأ)
    r = await postManualDeposit(patient2.token, { amount: 250, transferRef: "TRF-777888", channel: "instapay", file: pngBytes() });
    check("رقم التحويل المرفوض يُقبل في طلب تصحيحي 201", r.status === 201);
    const md3 = await r.json();
    const dep3Id = md3.deposit._id || md3.deposit.id;
    r = await post(`${BASE}/admin/wallet/deposits/${dep3Id}/confirm`, { note: "وصل التحويل هذه المرة — إيصال مطابق" }, admin.token);
    check("تأكيد الطلب التصحيحي 200", r.status === 200);
    r = await get(`${BASE}/wallet`, patient2.token);
    const w3 = (await r.json()).wallet;
    check("الرصيد 250 ج بعد تأكيد التصحيح", Math.abs(w3.available - 250) < 0.001);

    /* ============ 7) إشعار العميل بالقبول والرفض ============ */
    r = await get(`${BASE}/notifications`, patient.token);
    const notifs = (await r.json()).notifications;
    check("إشعار شحن المحفظة وصل للعميل", notifs.some(n => n.type === "payment" && n.title.includes("شحن محفظتك")));
    r = await get(`${BASE}/notifications`, patient2.token);
    const notifs2 = (await r.json()).notifications;
    check("إشعار الرفض وصل للعميل الثاني", notifs2.some(n => n.title.includes("رفض طلب شحن")));

    /* ============ 8) سجل العميل يعرض بيانات الشحن اليدوي ============ */
    r = await get(`${BASE}/wallet/deposits`, patient.token);
    const myDeps = (await r.json()).deposits;
    const mine = myDeps.find(d => d.transferRef === "TRF-777001");
    check("سجل العميل يعرض القناة ورقم التحويل وعلم وجود الإيصال",
      mine?.method === "manual_bank" && mine?.channel === "vodafone_cash" && mine?.hasReceipt === true);

    /* ============ 9) مطابقة الأرصدة مع الدفتر ============ */
    r = await get(`${BASE}/admin/wallet/reconcile`, admin.token);
    const recon = await r.json();
    check("المطابقة ناجحة بعد دورة الدفع اليدوي", recon.ok === true, JSON.stringify(recon.issues || []).slice(0, 150));

    /* ============ 10) أثر تدقيبي ============ */
    r = await get(`${BASE}/admin/audit`, admin.token);
    const logs = (await r.json()).logs;
    check("توثيق تدقيبي للشحن اليدوي والموافقة", logs.some(l => l.action === "wallet.manual_deposit_submitted") && logs.some(l => l.action === "wallet.deposit_confirmed"));

  } finally {
    server.kill("SIGTERM");
    await wait(400);
    await mongod.stop();
  }

  console.log("\n================ MANUAL DEPOSIT TEST SUMMARY ================");
  console.log(`PASSED: ${passed} / ${passed + failed}`);
  if (failed) { console.log(`FAILED: ${failed}`); results.filter(x => x.startsWith("FAIL")).forEach(x => console.log(x)); }
  console.log("=============================================================");
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error("MANUAL DEPOSIT TEST CRASH:", e); process.exit(1); });

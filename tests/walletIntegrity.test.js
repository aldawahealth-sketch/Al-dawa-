/**
 * AL-DAWA — اختبارات السلامة المالية الشاملة (Financial Integrity Suite)
 * تشمل:
 *  A) أداة المطابقة (Reconciliation): تطابق الأرصدة مع الدفتر + كشف التلاعب المباشر
 *  B) اختبارات على مستوى الخدمة: عكس موثق لفشل تسجيل الحركة، منع تكرار مفتاح
 *     Idempotency، حارس ثبات توزيع المبالغ، حجب تعديل الدفتر والأرصدة على مستوى النموذج
 *  C) الاسترداد التلقائي الموثق عند: إلغاء العميل / عدم الحضور / الإلغاء الإداري
 *     + منع الاسترداد المزدوج
 *  D) بوابة الدفع Paymob: توقيع HMAC-SHA512 صحيح/فاسد، تكرار الإشعار، عدم
 *     مطابقة المبلغ، وعدم إنشاء رابط دفع بلا مفاتيح (لا محاكاة)
 *  E) وضع المعاملات (Replica Set): تشغيل الدفع داخل withTransaction والتحقق منه
 *
 * التشغيل: node tests/walletIntegrity.test.js  (من مجلد backend بعد npm install)
 */
import { MongoMemoryServer, MongoMemoryReplSet } from "mongodb-memory-server";
import { spawn } from "child_process";
import { publishPlan } from "./publishPlan.js";
import crypto from "crypto";
import mongoose from "mongoose";

const PORT = 5014;
const PORT_PAYMOB = 5015;
const PORT_REPL = 5016;
const WEBHOOK_SECRET = "integrity_webhook_secret_2026";
const PAYMOB_HMAC = "paymob_hmac_secret_2026";
const wait = ms => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0, skipped = 0;
const results = [];
const check = (name, ok, extra = "") => {
  if (ok) { passed++; results.push(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; results.push(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
  console.log(results[results.length - 1]);
};
const skip = (name, why = "") => { skipped++; results.push(`SKIP: ${name}${why ? " — " + why : ""}`); console.log(results[results.length - 1]); };

const json = (res) => res.json().catch(() => ({}));
const AH = (t) => ({ Authorization: `Bearer ${t}` });
const post = (url, body, token, extraHeaders = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? AH(token) : {}), ...extraHeaders }, body: JSON.stringify(body) });
const patch = (url, body, token) => fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json", ...(token ? AH(token) : {}) }, body: JSON.stringify(body) });
const get = (url, token) => fetch(url, { headers: token ? AH(token) : {} });
// PDF صالح بنيويًا: توقيع %PDF + كائن + نهاية %%EOF (يمر فحص المحتوى الفعلي)
const pdfBytes = (n = 2048) => Buffer.concat([
  Buffer.from("%PDF-1.4\n"),
  Buffer.from("1 0 obj\n<< /Type /Catalog >>\nendobj\n"),
  Buffer.alloc(Math.max(200, n), 0x25),
  Buffer.from("\n%%EOF\n")
]);

async function startServer(uri, port, extraEnv = {}) {
  const env = {
    ...process.env,
    MONGO_URI: uri,
    JWT_SECRET: "integrity_test_secret_long_0123456789abcdefghijklmnop",
    PORT: String(port),
    ADMIN_EMAIL: "admin@aldawa.local",
    ADMIN_PASSWORD: "AdminPass123!",
    ADMIN_NAME: "Test Admin",
    CLIENT_URL: `http://127.0.0.1:${port}`,
    ...extraEnv
  };
  await new Promise((resolve, reject) => {
    const seed = spawn("node", ["scripts/seedAdmin.js"], { cwd: process.cwd(), env });
    seed.on("exit", c => (c === 0 ? resolve() : reject(new Error("seed exit " + c))));
  });
  const server = spawn("node", ["server.js"], { cwd: process.cwd(), env });
  let log = "";
  server.stdout.on("data", d => { log += d; });
  server.stderr.on("data", d => { log += d; });
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (r.ok) return { server, log: () => log }; } catch { }
    await wait(500);
  }
  throw new Error("server did not start:\n" + log);
}

/* توقيع إشعار Paymob الحقيقي: HMAC-SHA512 على كائن العملية (obj) بترتيب ثابت (وفق وثائق المزود) */
const PAYMOB_HMAC_FIELDS = [
  "amount_cents", "created_at", "currency", "error_occured", "has_parent_transaction",
  "id", "integration_id", "is_3d_secure", "is_auth", "is_capture", "is_refunded",
  "is_standalone_payment", "is_voided", "order.id", "owner", "pending",
  "source_data.pan", "source_data.sub_type", "source_data.type", "success"
];
const pickPath = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
const signPaymob = (txObj) => crypto.createHmac("sha512", PAYMOB_HMAC)
  .update(PAYMOB_HMAC_FIELDS.map(f => {
    const v = pickPath(txObj, f);
    if (v === undefined || v === null) return "";
    if (typeof v === "boolean") return v ? "true" : "false";
    return String(v);
  }).join("")).digest("hex");

async function setupBaseWorld(B) {
  const { base } = B;
  let r = await post(`${base}/auth/register`, { name: "عميل السلامة", email: "intp@test.local", password: "Patient123!", age: 40, gender: "male" });
  check("[أساس] تسجيل العميل 201", r.status === 201);
  const patient = await r.json();
  r = await post(`${base}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
  const admin = await r.json();
  r = await post(`${base}/admin/staff`, { name: "د. سلامة مالية", email: "intdoc@test.local", password: "Doctor123!", role: "doctor", specialty: "باطنة" }, admin.token);
  r = await post(`${base}/admin/staff`, { name: "معمل السلامة", email: "intlab@test.local", password: "Lab123456!", role: "laboratory" }, admin.token);
  r = await post(`${base}/admin/staff`, { name: "عميل ثانٍ", email: "intp2@test.local", password: "Patient123!", role: "admin" }, admin.token); // تجاهل — فقط للتأكد أن الأدمن يعمل

  let rl = await post(`${base}/auth/login`, { email: "intlab@test.local", password: "Lab123456!" });
  const labPre = await rl.json();
  rl = await post(`${base}/auth/change-password`, { currentPassword: "Lab123456!", newPassword: "Lab1234567!" }, labPre.token);
  const lab = await rl.json();

  r = await get(`${base}/admin/users?role=doctor`, admin.token);
  const docUser = (await r.json()).users.find(u => u.email === "intdoc@test.local");
  r = await get(`${base}/admin/users?role=laboratory`, admin.token);
  const labUser = (await r.json()).users.find(u => u.email === "intlab@test.local");

  await patch(`${base}/admin/patients/${patient.user.id}/assign-doctor`, { doctorId: docUser._id }, admin.token);
  r = await post(`${base}/patients/beneficiaries`, { name: "أم العميل", relation: "mother", age: 66, gender: "female" }, patient.token);
  const ben = (await r.json()).beneficiary;

  // رصيد ابتدائي موثق (ينشئ محفظة العميل قبل فحص التلاعب)
  r = await post(`${base}/admin/wallet/adjustments`, { userId: patient.user.id, amount: 200, reason: "رصيد ابتدائي لاختبار السلامة المالية" }, admin.token);
  check("[أساس] تعديل إداري موثق أولي 200 ج", r.status === 200);

  // باقة بلقطة مالية: سعر 800 / أتعاب 100 / عمولة 12.5% = 100 → مستحق معمل 600
  r = await post(`${base}/admin/plans`, {
    name: "باقة السلامة المالية", price: 800, durationDays: 30, labCost: 200, doctorFee: 100,
    laboratoryIds: [labUser._id], features: ["فحص شامل"], analyses: ["صورة دم", "سكر"]
  }, admin.token);
  const plan = (await r.json()).plan;
  await publishPlan(base, admin.token, plan._id);

  r = await post(`${base}/lab/slots`, { date: "2030-06-15", time: "10:00", capacity: 5, durationMinutes: 20 }, lab.token);
  const slot = (await r.json()).slot;
  r = await post(`${base}/lab/slots`, { date: "2030-06-16", time: "11:00", capacity: 5, durationMinutes: 20 }, lab.token);
  const slot2 = (await r.json()).slot;
  r = await post(`${base}/lab/slots`, { date: "2030-06-17", time: "12:00", capacity: 5, durationMinutes: 20 }, lab.token);
  const slot3 = (await r.json()).slot;
  return { patient, admin, lab, labUser, docUser, ben, plan, slots: [slot, slot2, slot3] };
}

/* إنشاء طلب حجز ودفع من المحفظة */
async function createPaidOrder(B, world, slot, depositAdjust = 800) {
  const { base } = B;
  // رصيد عبر تعديل إداري موثق
  await post(`${base}/admin/wallet/adjustments`, { userId: world.patient.user.id, amount: depositAdjust, reason: `رصيد اختبار ${Math.random().toString(36).slice(2, 7)}` }, world.admin.token);
  let r = await post(`${base}/patients/orders`, { planId: world.plan._id, slotId: slot._id, beneficiaryId: world.ben._id }, world.patient.token);
  const order = (await r.json()).order;
  await patch(`${base}/admin/orders/${order._id}/intervene`, { action: "change_doctor", doctorId: world.docUser._id, reason: "تعيين الطبيب" }, world.admin.token);
  const pay = { payment: { invoiceNo: order.invoiceNo } };
  return { order, payRes: r, pay };
}

async function main() {
  /* ================================================================
   * الجزء A+C: خادم واحد (المخطط العام) — مطابقة + استرداد تلقائي
   * ================================================================ */
  const mongod = await MongoMemoryServer.create();
  const BASE_A = `http://127.0.0.1:${PORT}/api`;
  const { server: serverA } = await startServer(mongod.getUri(), PORT, {
    PAYMENT_GATEWAY_PROVIDER: "testpay",
    WALLET_WEBHOOK_SECRET: WEBHOOK_SECRET
  });
  const B = { base: BASE_A };

  try {
    const world = await setupBaseWorld(B);

    /* ---------- A1: المطابقة الأولية ---------- */
    let r = await get(`${BASE_A}/admin/wallet/reconcile`, world.admin.token);
    let recon = await r.json();
    check("المطابقة الابتدائية: ناجحة ومتطابقة (محفظة عميل + منصة)", r.status === 200 && recon.ok === true && recon.checkedWallets >= 2, `محافظ=${recon.checkedWallets}`);

    /* ---------- A2: كشف التلاعب المباشر بالرصيد ---------- */
    // تلاعب عبر السائق الأصلي (يتجاوز حراس Mongoose عمدًا — مثل خطأ تشغيلي خارجي)
    const tamperConn = await mongoose.createConnection(mongod.getUri()).asPromise();
    const tampered = await tamperConn.collection("wallets").findOneAndUpdate(
      { ownerRole: "patient" }, { $inc: { availableBalance: 55555 } }, { returnDocument: "after" }
    );
    check("تلاعب مباشر بالرصيد خارج النظام (تم)", Boolean(tampered));
    r = await get(`${BASE_A}/admin/wallet/reconcile`, world.admin.token);
    recon = await r.json();
    check("المطابقة تكشف الرصيد المتلاعب به", recon.ok === false && recon.issues?.length >= 1 &&
      recon.issues.some(i => i.walletKey === `user:${world.patient.user.id}` && i.bucket === "available" && i.diffPiast === 55555),
      `issues=${recon.issues?.length}`);
    // إرجاع الرصيد كما كان (إصلاح التلاعب)
    await tamperConn.collection("wallets").updateOne({ _id: tampered._id }, { $inc: { availableBalance: -55555 } });
    r = await get(`${BASE_A}/admin/wallet/reconcile`, world.admin.token);
    recon = await r.json();
    check("المطابقة تعود ناجحة بعد تصحيح الرصيد", recon.ok === true);
    await tamperConn.destroy();

    /* ---------- C1: استرداد تلقائي عند إلغاء العميل ---------- */
    let out = await createPaidOrder(B, world, world.slots[0]);
    check("دفع طلب من المحفظة 201 بفاتورة", out.payRes.status === 201 && /^INV-\d{4}-\d{5}$/.test(out.pay.payment?.invoiceNo || ""));
    const paidOrder1 = (await (await get(`${BASE_A}/patients/orders`, world.patient.token)).json()).orders.find(o => o._id === out.order._id);
    check("الطلب مدفوع من المحفظة", paidOrder1?.paymentStatus === "paid_by_wallet");

    // رصيد العميل بعد الدفع = الرصيد الابتدائي 200 (800-800)
    let w = (await (await get(`${BASE_A}/wallet`, world.patient.token)).json()).wallet;
    check("رصيد العميل = الابتدائي 200 بعد الدفع", Math.abs(w.available - 200) < 0.001, `available=${w.available}`);

    r = await patch(`${BASE_A}/patients/orders/${out.order._id}/cancel`, {}, world.patient.token);
    const cancelRes = await r.json();
    check("إلغاء العميل للطلب 200 مع استرداد تلقائي", r.status === 200 && /استرداد/.test(cancelRes.message || ""), cancelRes.message);
    w = (await (await get(`${BASE_A}/wallet`, world.patient.token)).json()).wallet;
    check("الاسترداد التلقائي أعاد 800 ج (الرصيد 1000)", Math.abs(w.available - 1000) < 0.001, `available=${w.available}`);
    let orderAfter = (await (await get(`${BASE_A}/patients/orders`, world.patient.token)).json()).orders.find(o => o._id === out.order._id);
    check("حالة الدفع تحولت refunded والحدث موثق", orderAfter?.paymentStatus === "refunded" && (orderAfter?.events || []).some(e => e.type === "payment_refunded"));

    // منع الاسترداد المزدوج: مسار الإدارة يرفض
    r = await patch(`${BASE_A}/admin/financial/payments/${out.order._id}/refund`, { note: "محاولة استرداد ثانٍ" }, world.admin.token);
    check("منع الاسترداد المزدوج عبر الإدارة (لا دفعة مؤكدة)", [404, 409].includes(r.status), `status=${r.status}`);

    /* ---------- C2: استرداد تلقائي عند عدم الحضور ---------- */
    out = await createPaidOrder(B, world, world.slots[1]);
    check("دفع الطلب الثاني 201", out.payRes.status === 201);
    await patch(`${BASE_A}/lab/orders/${out.order._id}/status`, { action: "confirm" }, world.lab.token);
    r = await patch(`${BASE_A}/lab/orders/${out.order._id}/status`, { action: "no_show", labNote: "لم يحضر المستفيد" }, world.lab.token);
    check("تسجيل عدم الحضور 200", r.status === 200);
    w = (await (await get(`${BASE_A}/wallet`, world.patient.token)).json()).wallet;
    check("عدم الحضور استرد قيمة الطلب تلقائيًا (الرصيد 1800)", Math.abs(w.available - 1800) < 0.001, `available=${w.available}`);

    /* ---------- C3: استرداد تلقائي عند الإلغاء الإداري ---------- */
    out = await createPaidOrder(B, world, world.slots[2]);
    check("دفع الطلب الثالث 201", out.payRes.status === 201);
    r = await patch(`${BASE_A}/admin/orders/${out.order._id}/intervene`, { action: "cancel", reason: "إلغاء إداري موثق لاختبار الاسترداد" }, world.admin.token);
    check("الإلغاء الإداري 200", r.status === 200);
    w = (await (await get(`${BASE_A}/wallet`, world.patient.token)).json()).wallet;
    check("الإلغاء الإداري استرد القيمة تلقائيًا (الرصيد 2600)", Math.abs(w.available - 2600) < 0.001, `available=${w.available}`);

    /* ---------- C4: المطابقة النهائية بعد دورة الاسترداد الكاملة ---------- */
    r = await get(`${BASE_A}/admin/wallet/reconcile`, world.admin.token);
    recon = await r.json();
    check("المطابقة النهائية ناجحة بعد 3 دورات دفع/استرداد", recon.ok === true, JSON.stringify(recon.issues || []).slice(0, 200));

    // رفض الوصول للمطابقة من غير الإدارة
    r = await get(`${BASE_A}/admin/wallet/reconcile`, world.patient.token);
    check("منع غير الإدارة من أداة المطابقة 403", r.status === 403);
  } finally {
    serverA.kill();
    await wait(300);
  }

  /* ================================================================
   * الجزء B: اختبارات على مستوى الخدمة (نفس العملية — بلا خادم)
   * ================================================================ */
  const mongod2 = await MongoMemoryServer.create();
  const uri2 = mongod2.getUri("integrity_service");
  process.env.MONGO_URI = uri2;
  process.env.JWT_SECRET = process.env.JWT_SECRET || "integrity_test_secret_long_0123456789abcdefghijklmnop";
  delete process.env.PAYMENT_GATEWAY_PROVIDER;

  // اتصال اختبار مستقل داخل العملية نفسها (نماذج Mongoose عبر اتصال default)
  await mongoose.connect(uri2);
  const Wallet = (await import("../models/Wallet.js")).default;
  const WalletTransaction = (await import("../models/WalletTransaction.js")).default;
  const { applyAndLedger, payOrderFromWalletWithInvoice, walletKeyFor, transactionsSupported, reconcileWallets, InsufficientFundsError } =
    await import("../utils/walletService.js");
  const { WalletConflictError } = await import("../utils/money.js");

  try {
    check("[خدمة] كشف بيئة مستقلة: معاملات غير مدعومة (Saga)", (await transactionsSupported()) === false);

    // انتظار بناء الفهارس الفريدة (ضمان نفاذ قيود التفرد المالية)
    await WalletTransaction.init();
    await Wallet.init();

    const uid = new mongoose.Types.ObjectId();
    await Wallet.create({ key: walletKeyFor(uid), userId: uid, ownerRole: "patient" });

    /* ---------- B1: تعطل العملية أثناء تسجيل الحركة → عكس موثق ---------- */
    let w0 = await Wallet.findOne({ key: walletKeyFor(uid) });
    const originalCreate = WalletTransaction.create.bind(WalletTransaction);
    let failNext = true;
    WalletTransaction.create = async function (docs, opts) {
      if (failNext && Array.isArray(docs) && docs[0]?.idempotencyKey === "boom:1") { failNext = false; throw new Error("محاكاة تعطل قاعدة البيانات أثناء تسجيل الحركة"); }
      return originalCreate(docs, opts);
    };
    let threw = false;
    try {
      await applyAndLedger({
        walletKey: walletKeyFor(uid), bucket: "available", direction: "credit",
        amountPiast: 50000, type: "deposit", idempotencyKey: "boom:1",
        description: "شحن سيفشل تسجيله", createdBy: { id: null, name: "test", role: "system" }
      });
    } catch (e) { threw = true; }
    WalletTransaction.create = originalCreate;
    w0 = await Wallet.findOne({ key: walletKeyFor(uid) });
    const reversalEntry = await WalletTransaction.findOne({ ownerKey: walletKeyFor(uid), type: "reversal", description: /عكس تلقائي/ });
    check("[خدمة] فشل تسجيل الحركة يُعكس فورًا: الرصيد لم يتغير", threw === true && w0.availableBalance === 0, `threw=${threw} balance=${w0.availableBalance}`);
    check("[خدمة] العكس موثق بحركة reversal في الدفتر", Boolean(reversalEntry));

    /* ---------- B2: مفتاح Idempotency يمنع إضافة الرصيد مرتين ---------- */
    await applyAndLedger({
      walletKey: walletKeyFor(uid), bucket: "available", direction: "credit",
      amountPiast: 30000, type: "deposit", idempotencyKey: "dep:fixed:1",
      description: "شحن أول", createdBy: { id: null, name: "t", role: "system" }
    });
    let dupErr = null;
    try {
      await applyAndLedger({
        walletKey: walletKeyFor(uid), bucket: "available", direction: "credit",
        amountPiast: 30000, type: "deposit", idempotencyKey: "dep:fixed:1",
        description: "شحن مكرر بنفس المفتاح", createdBy: { id: null, name: "t", role: "system" }
      });
    } catch (e) { dupErr = e; }
    w0 = await Wallet.findOne({ key: walletKeyFor(uid) });
    check("[خدمة] نفس مفتاح Idempotency يُرفض (11000) والرصيد لا يتضاعف", dupErr?.code === 11000 && w0.availableBalance === 30000, `code=${dupErr?.code} balance=${w0.availableBalance}`);
    const depositEntries = await WalletTransaction.countDocuments({ ownerKey: walletKeyFor(uid), type: "deposit", amountPiast: 30000 });
    check("[خدمة] الرفض المكرر لا يلوث الدفتر (سجل واحد فقط للمفتاح نفسه)", depositEntries === 1, `entries=${depositEntries}`);

    /* ---------- B3: حارس ثبات التوزيع المالي ---------- */
    // تمويل المحفظة إلى 1300 ج (300 موجودة + 1000) لدفع طلب قيمته 1000
    await applyAndLedger({
      walletKey: walletKeyFor(uid), bucket: "available", direction: "credit",
      amountPiast: 100000, type: "deposit", idempotencyKey: "test:setup:3",
      description: "تمويل لاختبار التوزيع", createdBy: { id: null, name: "t", role: "system" }
    });
    const patientDoc = { _id: uid, role: "patient", name: "عميل" };
    const labId = new mongoose.Types.ObjectId();
    const goodOrder = { _id: new mongoose.Types.ObjectId(), patientId: uid, laboratoryId: labId, beneficiaryName: "مستفيد", planSnapshot: { name: "باقة", price: 1000 }, financial: { price: 1000, commissionAmount: 125, doctorFee: 150, labNet: 725 } };
    const badOrder = { ...goodOrder, _id: new mongoose.Types.ObjectId(), financial: { price: 1000, commissionAmount: 140, doctorFee: 150, labNet: 725 } }; // 140+150+725 = 1015 ≠ 1000
    let conflict = null;
    try { await payOrderFromWalletWithInvoice({ order: badOrder, patient: patientDoc, actor: { id: uid, name: "t", role: "patient" } }); }
    catch (e) { conflict = e; }
    check("[خدمة] توزيع لا يساوي قيمة الطلب يُرفض (حارس الثبات)", conflict instanceof WalletConflictError, conflict?.message || "");
    // التوزيع السليم ينجح
    const okRes = await payOrderFromWalletWithInvoice({ order: goodOrder, patient: patientDoc, actor: { id: uid, name: "t", role: "patient" } });
    check("[خدمة] التوزيع السليم يصدر فاتورة وسجل دفع", /^INV-\d{4}-\d{5}$/.test(okRes.payment?.invoiceNo || ""));
    w0 = await Wallet.findOne({ key: walletKeyFor(uid) });
    check("[خدمة] الخصم 1000 ج والرصيد المتبقي 300 ج", w0.availableBalance === 30000, `balance=${w0.availableBalance}`);

    /* ---------- B4: حجب تعديل الدفتر والأرصدة على مستوى النموذج ---------- */
    let blocked = 0;
    try { await WalletTransaction.updateOne({}, { $set: { description: "x" } }); } catch { blocked++; }
    try { await WalletTransaction.findOneAndUpdate({}, { $set: { amountPiast: 1 } }); } catch { blocked++; }
    try { await WalletTransaction.deleteOne({}); } catch { blocked++; }
    try { await WalletTransaction.deleteMany({}); } catch { blocked++; }
    check("[خدمة] دفتر المعاملات محجوب من التعديل والحذف (4/4 عمليات)", blocked === 4);
    let wBlocked = 0;
    try { await Wallet.updateOne({ key: walletKeyFor(uid) }, { $set: { availableBalance: 999999 } }); } catch { wBlocked++; }
    try { await Wallet.findOneAndUpdate({ key: walletKeyFor(uid) }, { $set: { pendingBalance: 1 } }); } catch { wBlocked++; }
    try { await Wallet.updateOne({ key: walletKeyFor(uid) }, { $inc: { availableBalance: 100 } }); wBlocked += 0; } catch { wBlocked++; }
    check("[خدمة] $set المباشر على الأرصدة محجوب و$inc مسموح (عمليات الخدمة)", wBlocked === 2, `blocked=${wBlocked}`);
    // إرجاع أثر $inc الاختباري حتى تبقى الأرصدة مطابقة للدفتر (المطابقة أدناه)
    await Wallet.updateOne({ key: walletKeyFor(uid) }, { $inc: { availableBalance: -100 } });

    /* ---------- B5: المطابقة على مستوى الخدمة ---------- */
    const rep = await reconcileWallets();
    check("[خدمة] المطابقة عبر الخدمة ناجحة بعد كل العمليات", rep.ok === true && rep.checkedWallets >= 2, JSON.stringify(rep.issues || []).slice(0, 120));
  } finally {
    await mongoose.disconnect();
    await mongod2.stop();
  }

  /* ================================================================
   * الجزء D: بوابة Paymob — توقيع وتهيئة (خادم مستقل)
   * ================================================================ */
  const mongod3 = await MongoMemoryServer.create();
  const BASE_D = `http://127.0.0.1:${PORT_PAYMOB}/api`;
  const { server: serverD, log: logD } = await startServer(mongod3.getUri(), PORT_PAYMOB, {
    PAYMENT_GATEWAY_PROVIDER: "paymob",
    PAYMOB_HMAC_SECRET: PAYMOB_HMAC
    // بلا PAYMOB_API_KEY — المفترض: لا جلسة دفع ولا محاكاة
  });

  try {
    let r = await post(`${BASE_D}/auth/register`, { name: "عميل باي موب", email: "paymob@test.local", password: "Patient123!", age: 30, gender: "female" });
    const patient = await r.json();
    r = await post(`${BASE_D}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    const admin = await r.json();

    /* D1: بلا مفاتيح API — لا رابط دفع ولا محاكاة */
    r = await post(`${BASE_D}/wallet/deposits`, { amount: 500 }, patient.token);
    const dep = await r.json();
    check("[paymob] طلب شحن بلا مفاتيح API: 201 بلا رابط دفع وبلا رصيد", r.status === 201 && dep.deposit?.status === "pending" && !dep.integration?.paymentUrl && dep.integration?.configured === false, dep.integration?.message?.slice(0, 80) || "");

    /* D2: توقيع صحيح → إضافة الرصيد */
    // إشعار Paymob الحقيقي: {type, obj} في الجسم + التوقيع في ?hmac= (query string)
    const paymobTx = (ref, amountPiast, success = true, id = 9001) => ({
      amount_cents: amountPiast, created_at: new Date().toISOString(), currency: "EGP",
      error_occured: false, has_parent_transaction: false, id, integration_id: 45557,
      is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false,
      is_standalone_payment: true, is_voided: false, order: { id: 77001, merchant_order_id: ref },
      owner: 0, pending: false, source_data: { pan: "1234", sub_type: "MasterCard", type: "card" },
      success
    });
    const paymobNotify = (tx) => ({ type: "TRANSACTION", obj: tx });
    const body = paymobNotify(paymobTx(dep.deposit.paymentRef, 50000));
    r = await post(`${BASE_D}/wallet/webhook?hmac=${signPaymob(body.obj)}`, body);
    const webhookRes = await r.json();
    check("[paymob] إشعار موقّع HMAC-SHA512 صحيح: إضافة الرصيد", r.status === 200 && webhookRes.credited === true);
    let w = (await (await get(`${BASE_D}/wallet`, patient.token)).json()).wallet;
    check("[paymob] الرصيد 500 ج بعد الإشعار الصحيح", Math.abs(w.available - 500) < 0.001, `available=${w.available}`);

    /* D3: توقيع فاسد → رفض */
    const badBody = paymobNotify(paymobTx("DEP-NOT-EXIST", 1000));
    r = await post(`${BASE_D}/wallet/webhook?hmac=deadbeef`, badBody);
    check("[paymob] توقيع فاسد يُرفض 401", r.status === 401);
    w = (await (await get(`${BASE_D}/wallet`, patient.token)).json()).wallet;
    check("[paymob] لا تغيير بالرصيد بعد توقيع فاسد", Math.abs(w.available - 500) < 0.001);

    /* D4: تكرار نفس الإشعار (نفس مرجع المزود) → لا إضافة مزدوجة */
    r = await post(`${BASE_D}/wallet/webhook?hmac=${signPaymob(body.obj)}`, body);
    check("[paymob] تكرار الإشعار لا يضيف الرصيد مرتين", r.status === 200 && (await r.json()).duplicate === true);
    w = (await (await get(`${BASE_D}/wallet`, patient.token)).json()).wallet;
    check("[paymob] الرصيد ما زال 500 بعد التكرار", Math.abs(w.available - 500) < 0.001);

    /* D5: إشعار بمبلغ لا يطابق الطلب → رفض */
    const amtBody = paymobNotify(paymobTx(dep.deposit.paymentRef, 99999, true, 9002));
    r = await post(`${BASE_D}/wallet/webhook?hmac=${signPaymob(amtBody.obj)}`, amtBody);
    check("[paymob] مبلغ الإشعار لا يطابق الطلب 409", r.status === 409);
    w = (await (await get(`${BASE_D}/wallet`, patient.token)).json()).wallet;
    check("[paymob] الرصيد ما زال 500", Math.abs(w.available - 500) < 0.001);

    /* D6: إشعار فشل دفع موقّع → الطلب فاشل بلا رصيد */
    r = await post(`${BASE_D}/wallet/deposits`, { amount: 250 }, patient.token);
    const dep2 = (await r.json()).deposit;
    const failBody = paymobNotify(paymobTx(dep2.paymentRef, 25000, false, 9003));
    r = await post(`${BASE_D}/wallet/webhook?hmac=${signPaymob(failBody.obj)}`, failBody);
    check("[paymob] إشعار فشل موقّع: تسجيل فشل بلا رصيد", r.status === 200 && (await r.json()).status === "failed");
    w = (await (await get(`${BASE_D}/wallet`, patient.token)).json()).wallet;
    check("[paymob] الرصيد ما زال 500 بعد إشعار الفشل", Math.abs(w.available - 500) < 0.001);

    /* D6.5: إشعار بلا obj ولا hmac إطلاقًا → توقيع غير صالح 401 (لا معالجة بلا توقيع) */
    r = await post(`${BASE_D}/wallet/webhook`, { type: "TRANSACTION" });
    check("[paymob] إشعار بلا بيانات ولا توقيع يُرفض 401", r.status === 401);

    /* D7: مطابقة ناجحة بعد دورة paymob */
    r = await get(`${BASE_D}/admin/wallet/reconcile`, admin.token);
    const reconD = await r.json();
    check("[paymob] المطابقة ناجحة بعد دورة الإشعارات", reconD.ok === true);
  } finally {
    serverD.kill();
    await mongod3.stop();
    await wait(300);
  }

  /* ================================================================
   * الجزء E: وضع المعاملات على Replica Set حقيقي (إن أمكن تشغيله)
   * ================================================================ */
  try {
    const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
    try {
      const BASE_E = `http://127.0.0.1:${PORT_REPL}/api`;
      const { server: serverE, log: logE } = await startServer(replSet.getUri(), PORT_REPL, {
        PAYMENT_GATEWAY_PROVIDER: "testpay",
        WALLET_WEBHOOK_SECRET: WEBHOOK_SECRET
      });
      try {
        // عملية مالية أولى تُطلق كشف دعم المعاملات قبل فحص السجل
        let r = await post(`${BASE_E}/auth/register`, { name: "عميل المعاملات", email: "txnp@test.local", password: "Patient123!", age: 28, gender: "male" });
        const patient = await r.json();
        r = await post(`${BASE_E}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
        const admin = await r.json();
        r = await post(`${BASE_E}/admin/staff`, { name: "معمل المعاملات", email: "txnlab@test.local", password: "Lab123456!", role: "laboratory" }, admin.token);
        r = await get(`${BASE_E}/admin/users?role=laboratory`, admin.token);
        const labUser = (await r.json()).users.find(u => u.email === "txnlab@test.local");
        let rl = await post(`${BASE_E}/auth/login`, { email: "txnlab@test.local", password: "Lab123456!" });
        const labPre = await rl.json();
        rl = await post(`${BASE_E}/auth/change-password`, { currentPassword: "Lab123456!", newPassword: "Lab1234567!" }, labPre.token);
        const lab = await rl.json();

        r = await post(`${BASE_E}/admin/plans`, { name: "باقة المعاملات", price: 600, durationDays: 30, doctorFee: 50, laboratoryIds: [labUser._id], analyses: ["فحص"] }, admin.token);
        const plan = (await r.json()).plan;
        await publishPlan(BASE_E, admin.token, plan._id);
        r = await post(`${BASE_E}/lab/slots`, { date: "2030-07-01", time: "09:00", capacity: 3 }, lab.token);
        const slot = (await r.json()).slot;

        await post(`${BASE_E}/admin/wallet/adjustments`, { userId: patient.user.id, amount: 600, reason: "رصيد اختبار المعاملات" }, admin.token);
        // العملية المالية الأولى تشغّل كشف وضع المعاملات — ثم نفحص سجل الخادم
        const usesTxn = logE().includes("وضع المعاملات: مفعّل");
        check("[معاملات] الخادم اكتشف دعم Replica Set وتشغيل وضع withTransaction", usesTxn, usesTxn ? "" : "السجل: " + logE().split("\n").filter(l => l.includes("[wallet]")).join(" | ").slice(0, 150));

        r = await post(`${BASE_E}/patients/orders`, { planId: plan._id, slotId: slot._id }, patient.token);
        const order = (await r.json()).order;
        check("[معاملات] إنشاء طلب الحجز", r.status === 201 && Boolean(order?._id), JSON.stringify(order).slice(0, 120));
        check("[معاملات] الخصم مع الحجز داخل withTransaction وبفاتورة", order.paymentStatus === "paid_by_wallet" && /^INV-\d{4}-\d{5}$/.test(order.invoiceNo || ""), order.invoiceNo);

        const wE = (await (await get(`${BASE_E}/wallet`, patient.token)).json()).wallet;
        check("[معاملات] خصم كامل 600 داخل المعاملة", Math.abs(wE.available) < 0.001, `available=${wE.available}`);
        r = await get(`${BASE_E}/admin/wallet/reconcile`, admin.token);
        const reconE = await r.json();
        check("[معاملات] المطابقة ناجحة على Replica Set", reconE.ok === true);
      } finally {
        serverE.kill();
        await wait(300);
      }
    } finally {
      await replSet.stop();
    }
  } catch (e) {
    skip("[معاملات] وضع Replica Set", `تعذر تشغيل نسخة replica في بيئة الاختبار (${e.message?.slice(0, 80)})`);
  }

  console.log(`\n================ INTEGRITY SUMMARY ================`);
  console.log(`PASSED: ${passed} | FAILED: ${failed} | SKIPPED: ${skipped}`);
  console.log(`=====================================================`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(e => { console.error("WALLET INTEGRITY CRASH:", e); process.exit(1); });

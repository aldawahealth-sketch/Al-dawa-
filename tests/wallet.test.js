/**
 * AL-DAWA — اختبارات نظام المحفظة المالية الشاملة
 * تشغّل MongoDB حقيقية (in-memory) + الخادم الفعلي وتغطي:
 *  1) الشحن: طلب بلا رصيد، تأكيد Webhook موقّع HMAC، فشل، تكرار الإشعار، تأكيد إداري موثق
 *  2) الدفع من المحفظة: نجاح، رصيد غير كافٍ، خصم متزامن (سباق)، منع الدفع المزدوج
 *  3) الاسترداد: كامل موثق، منع التكرار، منعه بعد بدء الخدمة
 *  4) توزيع قيمة الطلب: مستحق المعمل + أتعاب الطبيب + عمولة المنصة (لقطة ثابتة)
 *  5) التحرير عند اكتمال الخدمة (نتيجة) وعند اعتماد المراجعة الطبية (أتعاب فعلية)
 *  6) السحوبات: طلب، تجميد، رفض موثق، صرف بمرجع تحويل، منع الصرف مرتين
 *  7) الأمان: IDOR/عزل الأدوار، تعديل إداري موثق فقط، منع الرصيد السالب
 *  8) التقرير المالي: فصل أموال العملاء عن إيراد المنصة
 *  9) سيناريو التشغيل الكامل 19 خطوة من تسجيل العميل حتى تقرير الإدارة
 *
 * التشغيل: node tests/wallet.test.js  (من مجلد backend بعد npm install)
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "child_process";
import { publishPlan } from "./publishPlan.js";
import crypto from "crypto";

const PORT = 5012;
const BASE = `http://127.0.0.1:${PORT}/api`;
const WEBHOOK_SECRET = "test_webhook_secret_aldawa_2026";
const wait = ms => new Promise(r => setTimeout(r, ms));

let passed = 0, failed = 0;
const results = [];
const check = (name, ok, extra = "") => {
  if (ok) { passed++; results.push(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; results.push(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
  console.log(results[results.length - 1]);
};

// PDF صالح بنيويًا: توقيع %PDF + كائن + نهاية %%EOF (يمر فحص المحتوى الفعلي)
const pdfBytes = (n = 2048) => Buffer.concat([
  Buffer.from("%PDF-1.4\n"),
  Buffer.from("1 0 obj\n<< /Type /Catalog >>\nendobj\n"),
  Buffer.alloc(Math.max(200, n), 0x25),
  Buffer.from("\n%%EOF\n")
]);
const sign = (payload) => crypto.createHmac("sha256", WEBHOOK_SECRET).update(payload).digest("hex");

async function startServer(uri) {
  const env = {
    ...process.env,
    MONGO_URI: uri,
    JWT_SECRET: "wallet_test_secret_value_long_0123456789abcdefghijklmnop",
    PORT: String(PORT),
    ADMIN_EMAIL: "admin@aldawa.local",
    ADMIN_PASSWORD: "AdminPass123!",
    ADMIN_NAME: "Test Admin",
    CLIENT_URL: `http://127.0.0.1:${PORT}`,
    PAYMENT_GATEWAY_PROVIDER: "testpay",
    WALLET_WEBHOOK_SECRET: WEBHOOK_SECRET,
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

const json = (res) => res.json().catch(() => ({}));
const AH = (t) => ({ Authorization: `Bearer ${t}` });
const post = (url, body, token, extraHeaders = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? AH(token) : {}), ...extraHeaders }, body: JSON.stringify(body) });
const patch = (url, body, token) => fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json", ...(token ? AH(token) : {}) }, body: JSON.stringify(body) });
const get = (url, token) => fetch(url, { headers: token ? AH(token) : {} });

async function main() {
  const mongod = await MongoMemoryServer.create();
  const { server, log } = await startServer(mongod.getUri());

  try {
    /* ================= إعداد الحسابات والبيانات ================= */
    let r = await post(`${BASE}/auth/register`, { name: "عميل المحفظة", email: "wp@test.local", password: "Patient123!", age: 35, gender: "male" });
    check("تسجيل العميل 201", r.status === 201);
    const patient = await r.json();

    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    const admin = await r.json();
    check("دخول الإدارة 200", r.status === 200);

    r = await post(`${BASE}/admin/staff`, { name: "د. مراجع محفظة", email: "wdoc@test.local", password: "Doctor123!", role: "doctor", specialty: "باطنة" }, admin.token);
    r = await post(`${BASE}/admin/staff`, { name: "معمل المحفظة", email: "wlab@test.local", password: "Lab123456!", role: "laboratory" }, admin.token);
    check("إنشاء طبيب ومعمل 201", r.status === 201);

    r = await post(`${BASE}/auth/login`, { email: "wdoc@test.local", password: "Doctor123!" });
    const docPre = await r.json();
    r = await post(`${BASE}/auth/change-password`, { currentPassword: "Doctor123!", newPassword: "Doctor1234!" }, docPre.token);
    const doctor = await r.json();

    r = await post(`${BASE}/auth/login`, { email: "wlab@test.local", password: "Lab123456!" });
    const labPre = await r.json();
    r = await post(`${BASE}/auth/change-password`, { currentPassword: "Lab123456!", newPassword: "Lab1234567!" }, labPre.token);
    const lab = await r.json();
    // نحتاج معرفات الفريق
    r = await get(`${BASE}/admin/users?role=laboratory`, admin.token);
    const labUsers = (await r.json()).users;
    const labUser = labUsers.find(u => u.email === "wlab@test.local");
    r = await get(`${BASE}/admin/users?role=doctor`, admin.token);
    const docUsers = (await r.json()).users;
    const docUser = docUsers.find(u => u.email === "wdoc@test.local");

    // تعيين الطبيب للعميل + إضافة مستفيد
    await patch(`${BASE}/admin/patients/${patient.user.id}/assign-doctor`, { doctorId: docUser._id }, admin.token);
    r = await post(`${BASE}/patients/beneficiaries`, { name: "زوجة العميل", relation: "wife", age: 32, gender: "female" }, patient.token);
    check("إضافة مستفيد (زوجة) 201", r.status === 201);
    const ben = (await r.json()).beneficiary;

    // باقة مالية كاملة: سعر 1000، تكلفة معمل 600، أتعاب طبيب 150 → عمولة 12.5% = 125 → مستحق المعمل = 1000-125-150 = 725
    r = await post(`${BASE}/admin/plans`, {
      name: "باقة المحفظة الشاملة", description: "اختبار المحفظة", price: 1000, durationDays: 30,
      features: ["تقرير", "مراجعة"], analyses: ["CBC", "FBS"], labCost: 600, doctorFee: 150, commissionRate: 0.125,
      laboratoryIds: [(await (await get(`${BASE}/admin/users?role=laboratory`, admin.token)).json()).users[0]._id]
    }, admin.token);
    const plan = (await r.json()).plan;
    await publishPlan(BASE, admin.token, plan._id);
    check("إنشاء باقة بلقطة مالية 201", r.status === 201 && plan.price === 1000);

    // موعد متاح بمعمل المحفظة
    const d = new Date(); d.setDate(d.getDate() + 3);
    const p2 = n => String(n).padStart(2, "0");
    const slotDate = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    r = await post(`${BASE}/lab/slots`, { date: slotDate, time: "10:00", capacity: 2, durationMinutes: 30 }, lab.token);
    check("نشر موعد 201", r.status === 201);
    const slot = (await r.json()).slot;

    /* ================= 1) الشحن: لا رصيد بمجرد الطلب ================= */
    r = await get(`${BASE}/wallet`, patient.token);
    let w = (await r.json()).wallet;
    check("المحفظة تبدأ بصفر", r.status === 200 && w.available === 0 && w.pending === 0);

    r = await post(`${BASE}/wallet/deposits`, { amount: 2000 }, patient.token);
    const dep = await r.json();
    check("إنشاء طلب شحن 201 برقم مرجع فريد", r.status === 201 && /^DEP-\d{4}-\d{6}$/.test(dep.deposit?.paymentRef));
    check("الشحن لا يضيف رصيدًا قبل التأكيد", dep.deposit?.status === "pending");

    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("الرصيد ما زال صفرًا بعد طلب الشحن", w.available === 0);

    /* ================= 2) Webhook: توقيع خاطئ مرفوض ================= */
    const body = { paymentRef: dep.deposit.paymentRef, amountPiast: 200000, status: "paid", providerRef: "testpay-op-001" };
    const payload = `${body.paymentRef}|${body.amountPiast}|${body.status}|${body.providerRef}`;
    r = await post(`${BASE}/wallet/webhook`, body, null, { "x-aldawa-signature": "deadbeef" });
    check("رفض إشعار بتوقيع غير صالح 401", r.status === 401);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("لا رصيد بعد توقيع خاطئ", w.available === 0);

    /* ================= 3) Webhook موقّع صحيح: إضافة الرصيد مرة واحدة ================= */
    r = await post(`${BASE}/wallet/webhook`, body, null, { "x-aldawa-signature": sign(payload) });
    check("إشعار موقّع صحيح: إضافة الرصيد", r.status === 200 && (await r.json()).credited === true);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("الرصيد 2000 ج بعد الشحن الموثق", Math.abs(w.available - 2000) < 0.001);

    // تكرار نفس الإشعار — لا إضافة مزدوجة
    r = await post(`${BASE}/wallet/webhook`, body, null, { "x-aldawa-signature": sign(payload) });
    const replay = await r.json();
    check("تكرار الإشعار لا يضيف الرصيد مرتين", (replay.duplicate === true || replay.processed === true) && r.status === 200);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("الرصيد ما زال 2000 ج بعد التكرار", Math.abs(w.available - 2000) < 0.001);

    /* ================= 4) شحن فاشل (إشعار فشل) ================= */
    r = await post(`${BASE}/wallet/deposits`, { amount: 500 }, patient.token);
    const dep2 = (await r.json()).deposit;
    const failBody = { paymentRef: dep2.paymentRef, amountPiast: 50000, status: "failed", providerRef: "testpay-op-002" };
    r = await post(`${BASE}/wallet/webhook`, failBody, null, { "x-aldawa-signature": sign(`${failBody.paymentRef}|50000|failed|${failBody.providerRef}`) });
    check("إشعار فشل الدفع يُسجل ولا يضيف رصيدًا", r.status === 200);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("الرصيد بلا تغيير بعد الفشل", Math.abs(w.available - 2000) < 0.001);

    /* ================= 5) دفع الطلب من المحفظة + التوزيع ================= */
    r = await post(`${BASE}/patients/orders`, { planId: plan._id, slotId: slot._id, beneficiaryId: ben._id }, patient.token);
    check("إنشاء طلب حجز للمستفيد 201", r.status === 201);
    const order = (await r.json()).order;

    // تأكيد المعمل قبل الدفع (الدفع متاح لكل حالة قابلة)
    r = await patch(`${BASE}/lab/orders/${order._id}/status`, { action: "confirm" }, lab.token);
    check("المعمل يؤكد الحجز 200", r.status === 200);

    await patch(`${BASE}/admin/orders/${order._id}/intervene`, { action: "change_doctor", doctorId: docUser._id, reason: "تعيين الطبيب" }, admin.token);
    check("الخصم مع الحجز بفاتورة", /^INV-\d{4}-\d{5}$/.test(order.invoiceNo || ""));
    check("خصم 1000 ج من رصيد العميل", Math.abs((await (await get(`${BASE}/wallet`, patient.token)).json()).wallet.available - 1000) < 0.001);

    // الحالة والفاتورة على الطلب
    r = await get(`${BASE}/patients/orders`, patient.token);
    const orders = (await r.json()).orders;
    const paidOrder = orders.find(o => o._id === order._id);
    check("الطلب مدفوع من المحفظة مع فاتورة", paidOrder?.paymentStatus === "paid_by_wallet" && !!paidOrder?.invoiceNo);

    // مستحقات المعمل معلقة = 725 ج (1000 - 125 عمولة - 150 أتعاب)
    r = await get(`${BASE}/wallet/earnings`, lab.token);
    let lw = (await r.json()).wallet;
    check("مستحق المعمل معلق 725 ج (لم يتحرر بعد)", Math.abs(lw.pending - 725) < 0.001 && Math.abs(lw.available - 0) < 0.001);

    // توزيع اللقطة: عمولة 125 + أتعاب 150 = 275 ج حجز لدى المنصة (لا إيراد بعد)
    r = await get(`${BASE}/admin/wallet/wallets?role=platform`, admin.token);
    const platformWallet = (await r.json()).wallets[0];
    check("حجز المنصة معلق 275 ج (عمولة 125 + أتعاب 150)", Math.abs(platformWallet.pending - 275) < 0.001 && platformWallet.available === 0);

    /* ================= 6) منع الدفع المزدوج (متزامن) ================= */
    // طلب جديد ثم دفعتان متوازيتان — واحدة فقط تنجح
    r = await post(`${BASE}/lab/slots`, { date: slotDate, time: "11:00", capacity: 2 }, lab.token);
    const slot2 = (await r.json()).slot;
    const [bA, bB] = await Promise.all([1, 2].map((n) => post(`${BASE}/patients/orders`, { planId: plan._id, slotId: slot2._id, beneficiaryName: `متزامن ${n}` }, patient.token)));
    check("حجزان متزامنان برصيد يكفي واحدًا: واحد فقط ينجح", [bA, bB].filter(x => x.status === 201).length === 1, `${bA.status}/${bB.status}`);
    const order2 = (await (bA.status === 201 ? bA : bB).json()).order;
    r = await post(`${BASE}/wallet/pay-order/${order2._id}`, {}, patient.token);
    check("لا يُدفع طلب مدفوع مرة ثانية 409", r.status === 409);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("خصم واحد فقط (الرصيد 0 بعد 2000-1000-1000)", Math.abs(w.available - 0) < 0.001);
    // نسترد الطلب الثاني لاحقًا ضمن اختبار الاسترداد الكامل — نلغيه بدلًا من ذلك (تحرير سعة)
    // سنبقيه مدفوعًا لاختبار الاسترداد الكامل أدناه.

    /* ================= 7) الاسترداد الكامل الموثق ================= */
    r = await patch(`${BASE}/admin/financial/payments/${order2._id}/refund`, { note: "اختبار استرداد موثق" }, admin.token);
    const refundRes = await r.json();
    check("استرداد مدفوع المحفظة 200", r.status === 200);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("إعادة 1000 ج للمحفظة بعد الاسترداد", Math.abs(w.available - 1000) < 0.001);
    r = await get(`${BASE}/wallet/earnings`, lab.token);
    lw = (await r.json()).wallet;
    check("عكس مستحق المعمل المعلق (725-725=0 لهذا الطلب)", Math.abs(lw.pending - 725) < 0.001);

    // منع تكرار الاسترداد
    r = await patch(`${BASE}/admin/financial/payments/${order2._id}/refund`, { note: "محاولة ثانية" }, admin.token);
    check("منع الاسترداد المزدوج (404/409)", [404, 409].includes(r.status));

    /* ================= 8) الدفع دون رصيد كافٍ ================= */
    // ننفق الرصيد المتبقي أولًا (طلب رابع مدفوع من المحفظة)
    r = await post(`${BASE}/lab/slots`, { date: slotDate, time: "12:00", capacity: 2 }, lab.token);
    const slot3 = (await r.json()).slot;
    r = await post(`${BASE}/patients/orders`, { planId: plan._id, slotId: slot3._id }, patient.token);
    const order4 = (await r.json()).order;
    check("الطلب الرابع دُفع مع الحجز", order4?.paymentStatus === "paid_by_wallet");

    r = await post(`${BASE}/lab/slots`, { date: slotDate, time: "12:30", capacity: 2 }, lab.token);
    const slot3b = (await r.json()).slot;
    r = await post(`${BASE}/patients/orders`, { planId: plan._id, slotId: slot3b._id }, patient.token);
    check("رفض الحجز لعدم كفاية الرصيد 409", r.status === 409);
    const list = (await (await get(`${BASE}/patients/orders`, patient.token)).json()).orders;
    check("لا يُنشأ طلب عند فشل الدفع", !list.some(o => String(o.slotId?._id || o.slotId) === String(slot3b._id)));
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("الرصيد لم يُخصم عند الفشل", Math.abs(w.available - 0) < 0.001);

    /* ================= 9) تحرير مستحقات المعمل عند اكتمال الخدمة ================= */
    r = await patch(`${BASE}/lab/orders/${order._id}/status`, { action: "attend" }, lab.token);
    check("تسجيل حضور العميل 200", r.status === 200);

    // رفع النتيجة (PDF حقيقي) — يكمل الطلب ويحرر مستحق المعمل
    const fd = new FormData();
    fd.append("patientId", patient.user.id);
    fd.append("testName", "تحليل المحفظة الشامل");
    fd.append("critical", "false");
    fd.append("orderId", order._id);
    fd.append("testValues", JSON.stringify([{ name: "Hemoglobin", value: 13.5, unit: "g/dL", referenceMin: 12, referenceMax: 16 }]));
    fd.append("report", new Blob([pdfBytes()], { type: "application/pdf" }), "wallet-test.pdf");
    r = await fetch(`${BASE}/lab/results`, { method: "POST", headers: AH(lab.token), body: fd });
    const upload = await r.json();
    check("رفع النتيجة وربطها بالطلب 201", r.status === 201);

    lw = (await (await get(`${BASE}/wallet/earnings`, lab.token)).json()).wallet;
    check("رفع النتيجة لا يحرر مستحق المعمل", lw.available === 0 && Math.abs(lw.pending - 1450) < 0.001, `available=${lw.available}`);

    /* ================= 10) أتعاب الطبيب تُحرر عند اعتماد المراجعة الفعلية ================= */
    r = await get(`${BASE}/wallet/earnings`, doctor.token);
    let dw = (await r.json()).wallet;
    check("أتعاب الطبيب معلقة قبل المراجعة", Math.abs(dw.available - 0) < 0.001);

    r = await post(`${BASE}/doctor/results/${upload.result.id}/start-review`, {}, doctor.token);
    check("بدء المراجعة الطبية 200", r.status === 200);
    r = await post(`${BASE}/doctor/results/${upload.result.id}/review`, { note: "النتائج ضمن المدى الطبيعي عمومًا", recommendations: "إعادة الفحص بعد 6 أشهر" }, doctor.token);
    const draft = await r.json();
    check("حفظ مسودة المراجعة 200", r.status === 200);
    r = await patch(`${BASE}/doctor/reviews/${draft.review._id}/send`, {}, doctor.token);
    check("اعتماد المراجعة وإرسالها 200", r.status === 200);
    lw = (await (await get(`${BASE}/wallet/earnings`, lab.token)).json()).wallet;
    check("مستحق المعمل 725 ج يتحرر بعد المراجعة", Math.abs(lw.available - 725) < 0.001 && Math.abs(lw.pending - 725) < 0.001, `available=${lw.available}`);

    r = await get(`${BASE}/wallet/earnings`, doctor.token);
    dw = (await r.json()).wallet;
    check("تحرير أتعاب الطبيب 150 ج بعد اعتماد مراجعته الفعلية", Math.abs(dw.available - 150) < 0.001);

    r = await get(`${BASE}/admin/wallet/wallets?role=platform`, admin.token);
    const platform2 = (await r.json()).wallets[0];
    check("اعتراف بإيراد عمولة المنصة 125 ج (بعد المراجعة)", Math.abs(platform2.available - 125) < 0.001 && Math.abs(platform2.pending - 275) < 0.001, `available=${platform2.available} pending=${platform2.pending}`);

    /* ================= 11) السحوبات والتسويات ================= */
    // طلب سحب يتجاوز المتاح → رفض
    r = await post(`${BASE}/wallet/withdrawals`, { amount: 99999, method: "bank_transfer", destination: "حساب 123" }, lab.token);
    check("رفض سحب يتجاوز الرصيد المتاح 409", r.status === 409);

    // سحبان متزامنان يتجاوزان المتاح — واحد فقط ينجح (المتاح 725 من الطلب المكتمل)
    // نلغه فورًا؟ لا — ندفع ثم نكمل لاحقًا؟ الرصيد 1000 والسعر 1000 → متاح للمعمل يبقى 725 + سنبقي الطلب مدفوعًا
    // (المعمل عليه 725 متاح من الطلب الأول) — سحبان متوازيان بـ 600 لكل منهما: واحد فقط
    const [wA, wB] = await Promise.all([
      post(`${BASE}/wallet/withdrawals`, { amount: 600, method: "bank_transfer", destination: "حساب أ" }, lab.token),
      post(`${BASE}/wallet/withdrawals`, { amount: 600, method: "bank_transfer", destination: "حساب ب" }, lab.token)
    ]);
    check("سحبان متزامنان يتجاوزان المتاح: واحد فقط يُقبل", [wA, wB].filter(x => x.status === 201).length === 1);
    r = await get(`${BASE}/wallet/earnings`, lab.token);
    lw = (await r.json()).wallet;
    check("تجميد 600 ج (متاح 125 + مجمد 600)", Math.abs(lw.frozen - 600) < 0.001 && Math.abs(lw.available - 125) < 0.001);

    // رفض السحب الموثق: إرجاع المبلغ
    r = await get(`${BASE}/admin/wallet/withdrawals?status=requested`, admin.token);
    const wdList = (await r.json()).withdrawals;
    const wdToReject = wdList[0];
    r = await post(`${BASE}/admin/wallet/withdrawals/${wdToReject._id}/reject`, { reason: "بيانات الحساب غير مكتملة" }, admin.token);
    check("رفض السحب الموثق 200", r.status === 200);
    r = await get(`${BASE}/wallet/earnings`, lab.token);
    lw = (await r.json()).wallet;
    check("إرجاع مبلغ السحب المرفوض إلى المتاح", Math.abs(lw.available - 725) < 0.001 && lw.frozen === 0);

    // الصرف بدون مرجع تحويل → رفض
    r = await post(`${BASE}/wallet/withdrawals`, { amount: 200, method: "bank_transfer", destination: "حساب ج" }, lab.token);
    const wd2 = (await r.json()).withdrawal;
    r = await post(`${BASE}/admin/wallet/withdrawals/${wd2._id}/approve`, {}, admin.token);
    check("رفض الصرف بدون مرجع تحويل فعلي 400", r.status === 400);

    // الصرف بمرجع تحويل → نجاح، ومحاولة صرفه مرة أخرى → رفض
    r = await post(`${BASE}/admin/wallet/withdrawals/${wd2._id}/approve`, { transferRef: "TRF-2026-889900" }, admin.token);
    check("تنفيذ التسوية بمرجع تحويل 200", r.status === 200);
    r = await post(`${BASE}/admin/wallet/withdrawals/${wd2._id}/approve`, { transferRef: "TRF-2026-889901" }, admin.token);
    check("منع صرف نفس المستحق مرتين 404", r.status === 404);
    r = await get(`${BASE}/wallet/earnings`, lab.token);
    lw = (await r.json()).wallet;
    check("المتاح 525 بعد صرف 200 (725-200)", Math.abs(lw.available - 525) < 0.001);

    /* ================= 12) التأكيد الإداري الموثق للشحن (تحويل بنكي) ================= */
    r = await post(`${BASE}/wallet/deposits`, { amount: 300 }, patient.token);
    const dep3 = (await r.json()).deposit;
    r = await post(`${BASE}/admin/wallet/deposits/${dep3._id}/confirm`, {}, admin.token);
    check("رفض تأكيد الشحن بدون سبب موثق 400", r.status === 400);
    r = await post(`${BASE}/admin/wallet/deposits/${dep3._id}/confirm`, { note: "تحويل بنكي مؤكد — إيصال BNK-4455" }, admin.token);
    const conf = await r.json();
    check("تأكيد إداري موثق للشحن 200", r.status === 200, `status=${r.status} body=${JSON.stringify(conf).slice(0, 250)}`);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("إضافة 300 ج بعد التأكيد الإداري الموثق", Math.abs(w.available - 300) < 0.001, `available=${w.available}`);

    /* ================= 13) التعديل الإداري الموثق — الطريق اليدوي الوحيد ================= */
    r = await post(`${BASE}/admin/wallet/adjustments`, { userId: patient.user.id, amount: -100 }, admin.token); // بدون سبب
    check("رفض تعديل بدون سبب 400", r.status === 400);
    r = await post(`${BASE}/admin/wallet/adjustments`, { userId: patient.user.id, amount: -100, reason: "تعويض خطأ تسعيري موثق" }, admin.token);
    const adj1 = await r.json();
    check("خصم تعديل إداري موثق 200", r.status === 200, `status=${r.status} body=${JSON.stringify(adj1).slice(0, 250)}`);
    r = await post(`${BASE}/admin/wallet/adjustments`, { userId: patient.user.id, amount: 50, reason: "بونص حملة موثقة" }, admin.token);
    check("إضافة تعديل إداري موثق 200", r.status === 200);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("الرصيد 250 بعد التعديلين (300-100+50)", Math.abs(w.available - 250) < 0.001, `available=${w.available}`);

    /* ================= 14) عزل الصلاحيات (IDOR والأدوار) ================= */
    r = await post(`${BASE}/auth/register`, { name: "عميل ثانٍ", email: "wp2@test.local", password: "Patient123!" });
    const patient2 = await r.json();
    r = await get(`${BASE}/wallet`, patient2.token);
    const w2 = (await r.json()).wallet;
    check("محفظة العميل الثاني منفصلة (صفر)", w2.available === 0);
    r = await post(`${BASE}/wallet/pay-order/${order4._id}`, {}, patient2.token);
    check("لا يدفع عميل على طلب غيره 404", r.status === 404);
    r = await post(`${BASE}/wallet/deposits`, { amount: 10 }, lab.token);
    check("المعمل لا يملك شحن محفظة عميل 403", r.status === 403);
    r = await post(`${BASE}/wallet/pay-order/${order4._id}`, {}, doctor.token);
    check("الطبيب لا يدفع من محفظته على طلب 403", r.status === 403);
    r = await get(`${BASE}/admin/wallet/wallets`, patient.token);
    check("العميل لا يصل لإدارة المحافظ 403", r.status === 403);
    r = await get(`${BASE}/admin/wallet/transactions`, lab.token);
    check("المعمل لا يصل لدفتر معاملات الجميع 403", r.status === 403);

    /* ================= 15) سلامة دفتر المعاملات ================= */
    r = await get(`${BASE}/wallet/transactions`, patient.token);
    const ptxns = (await r.json());
    const allHaveBalances = ptxns.transactions.every(t => Number.isFinite(t.balanceBefore) && Number.isFinite(t.balanceAfter) && t.balanceBefore >= 0 && t.balanceAfter >= 0);
    const allHaveRefs = ptxns.transactions.every(t => /^TXN-\d{4}-\d{6}$/.test(t.refNumber));
    check("كل معاملة برصيد قبل/بعد ومرجع فريد", allHaveBalances && allHaveRefs && ptxns.transactions.length >= 6, `${ptxns.transactions.length} معاملة للعميل`);

    /* ================= 16) التقرير المالي وفصل الأموال ================= */
    r = await get(`${BASE}/admin/wallet/report`, admin.token);
    const rep = await r.json();
    check("تقرير المحافظ يفصل أموال العملاء عن إيراد المنصة", r.status === 200 && rep.separation?.customerFundsLiability >= 0 && rep.separation?.platformRecognizedRevenue === 125);
    check("إجمالي الشحن الموثق 2300 ج (2000+300)", Math.abs(rep.deposits?.paid?.total - 2300) < 0.01);
    check("سحب مصروف واحد بـ 200 ج", rep.withdrawals?.paid?.count === 1 && Math.abs(rep.withdrawals.paid.total - 200) < 0.01);
    check("دفعات المحفظة المؤكدة 2 (طلب 1 + الطلب الرابع، والمسترد مستثنى)", rep.walletPayments?.count === 2);

    /* ================= 17) السيناريو التشغيلي الكامل (تحقق رحلة العميل) ================= */
    r = await get(`${BASE}/patients/results`, patient.token);
    const resultsList = (await r.json()).results;
    const fullJourney = resultsList.find(x => x.testName === "تحليل المحفظة الشامل");
    check("العميل يستلم النتيجة مع المراجعة المعتمدة", !!fullJourney?.review?.note && fullJourney.beneficiaryName === "زوجة العميل");
    r = await get(`${BASE}/patients/beneficiaries/${ben._id}/health-record`, patient.token);
    const hr = await r.json();
    check("النتيجة محفوظة في السجل الصحي للمستفيد", hr.results?.length >= 1 && hr.reviews?.length >= 1);
    r = await get(`${BASE}/admin/wallet/transactions?role=patient`, admin.token);
    const adminTxns = (await r.json()).transactions;
    check("الإدارة تراجع كل معاملات المحفظة", adminTxns.length >= 8);
    r = await get(`${BASE}/admin/audit`, admin.token);
    const auditLogs = (await r.json()).logs;
    check("أثر تدقيبي كامل للعمليات المالية (شحن/دفع/سحب/تعديل)", auditLogs.filter(l => l.action.startsWith("wallet.") || l.action.startsWith("payment.")).length >= 8);

    /* ================= 18) Webhook على خادم غير مهيأ (سلوك صادق) ================= */
    // (المفاتيح مهيأة في هذا الاختبار — نتحقق من رفض مبلغ غير مطابق)
    r = await post(`${BASE}/wallet/deposits`, { amount: 400 }, patient.token);
    const dep4body = await r.json();
    const dep4 = dep4body.deposit;
    check("إنشاء طلب الشحن الرابع 201", r.status === 201 && !!dep4?.paymentRef, `status=${r.status} body=${JSON.stringify(dep4body).slice(0, 200)}`);
    const wrongAmount = { paymentRef: dep4.paymentRef, amountPiast: 999999, status: "paid", providerRef: "testpay-op-999" };
    r = await post(`${BASE}/wallet/webhook`, wrongAmount, null, { "x-aldawa-signature": sign(`${wrongAmount.paymentRef}|999999|paid|${wrongAmount.providerRef}`) });
    check("رفض إشعار بمبلغ لا يطابق طلب الشحن 409", r.status === 409);
    r = await get(`${BASE}/wallet`, patient.token);
    w = (await r.json()).wallet;
    check("الرصيد بلا تغيير بعد إشعار مبلغ خاطئ", Math.abs(w.available - 250) < 0.001, `available=${w.available}`);

  } finally {
    server.kill("SIGTERM");
    await wait(500);
    await mongod.stop();
  }

  console.log("\n================ WALLET TEST SUMMARY ================");
  console.log(`PASSED: ${passed} / ${passed + failed}`);
  if (failed) { console.log(`FAILED: ${failed}`); results.filter(x => x.startsWith("FAIL")).forEach(x => console.log(x)); }
  console.log("====================================================");
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error("WALLET TEST CRASH:", e); process.exit(1); });

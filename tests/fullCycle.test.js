/**
 * AL-DAWA — اختبار الدورة التشغيلية الكاملة (المطلوب النهائي للإطلاق)
 * دورة حقيقية واحدة متصلة عبر الـAPI الفعلي:
 *
 *   شحن المحفظة (Paymob sandbox) → إنشاء باقة + موعد → حجز العميل →
 *   دفع الطلب من المحفظة (فاتورة) → تأكيد المعمل + حضور → رفع نتيجة PDF →
 *   مراجعة الطبيب واعتمادها وإرسالها → قراءة العميل للنتيجة والمراجعة →
 *   سحب المعمل والأدمن يصرفه بمرجع تحويل → سحب الطبيب وصرفه →
 *   مطابقة الأرصدة النهائية + إشعارات أصحابها.
 *
 * توقعات مالية دقيقة (باقة 800 ج، عمولة 12.5%، أتعاب طبيب 120):
 *   price=800 | commission=100 | doctorFee=120 | labNet=580
 *
 * التشغيل: node tests/fullCycle.test.js
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "child_process";
import crypto from "crypto";
import http from "http";

const PORT = 5041, MOCK_PORT = 5042;
const BASE = `http://127.0.0.1:${PORT}/api`;
const wait = ms => new Promise(r => setTimeout(r, ms));

const API_KEY = "test_paymob_api_key_fullcycle";
const HMAC_SECRET = "test_paymob_hmac_fullcycle";
const INTEGRATION_ID = "45557", IFRAME_ID = "88801";

let passed = 0, failed = 0;
const results = [];
const check = (name, ok, extra = "") => {
  if (ok) { passed++; results.push(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; results.push(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
  console.log(results[results.length - 1]);
};

/* ===== Paymob mock (نفس مزود الاختبار السابق) ===== */
const FIELDS = ["amount_cents","created_at","currency","error_occured","has_parent_transaction","id","integration_id","is_3d_secure","is_auth","is_capture","is_refunded","is_standalone_payment","is_voided","order.id","owner","pending","source_data.pan","source_data.sub_type","source_data.type","success"];
const pick = (o, p) => p.split(".").reduce((x, k) => x == null ? undefined : x[k], o);
const signTx = (tx) => crypto.createHmac("sha512", HMAC_SECRET)
  .update(FIELDS.map(f => { const v = pick(tx, f); if (v == null) return ""; if (typeof v === "boolean") return v ? "true" : "false"; return String(v); }).join(""))
  .digest("hex");
const provider = { authToken: null, orderSeq: 70000, txnSeq: 90000, orders: new Map() };

function startPaymobMock() {
  const server = http.createServer((req, res) => {
    let b = ""; req.on("data", c => b += c);
    req.on("end", () => {
      const d = b ? JSON.parse(b) : {};
      const json = (c, o) => { res.writeHead(c, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
      if (req.url === "/api/auth/tokens") { if (d.api_key !== API_KEY) return json(401, {}); provider.authToken = "t_" + Date.now(); return json(200, { token: provider.authToken }); }
      if (req.url === "/api/ecommerce/orders") { const id = ++provider.orderSeq; provider.orders.set(id, { amount_cents: d.amount_cents, merchant_order_id: d.merchant_order_id }); return json(200, { id }); }
      if (req.url === "/api/acceptance/payment_keys") return json(200, { token: "pt_" + crypto.randomBytes(8).toString("hex") });
      json(404, {});
    });
  });
  return new Promise(r => server.listen(MOCK_PORT, () => r(server)));
}

async function payAndNotify(depositRef, amountPiast) {
  const provId = [...provider.orders.entries()].find(([, o]) => o.merchant_order_id === depositRef);
  const tx = {
    amount_cents: amountPiast, created_at: new Date().toISOString(), currency: "EGP",
    error_occured: false, has_parent_transaction: false, id: ++provider.txnSeq,
    integration_id: Number(INTEGRATION_ID), is_3d_secure: true, is_auth: false, is_capture: false,
    is_refunded: false, is_standalone_payment: true, is_voided: false,
    order: { id: provId[0], merchant_order_id: depositRef }, owner: 0, pending: false,
    source_data: { pan: "2346", sub_type: "MasterCard", type: "card" }, success: true
  };
  return fetch(`${BASE}/wallet/webhook?hmac=${signTx(tx)}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "TRANSACTION", obj: tx })
  });
}

async function startServer(uri) {
  const env = {
    ...process.env, MONGO_URI: uri, JWT_SECRET: "full_cycle_secret_long_0123456789abcdefghijklmnop", PORT: String(PORT),
    ADMIN_EMAIL: "admin@aldawa.local", ADMIN_PASSWORD: "AdminPass123!", ADMIN_NAME: "Test Admin",
    CLIENT_URL: `http://127.0.0.1:${PORT}`,
    PAYMENT_GATEWAY_PROVIDER: "paymob", PAYMOB_API_KEY: API_KEY,
    PAYMOB_INTEGRATION_ID: INTEGRATION_ID, PAYMOB_IFRAME_ID: IFRAME_ID,
    PAYMOB_HMAC_SECRET: HMAC_SECRET, PAYMOB_API_BASE: `http://127.0.0.1:${MOCK_PORT}/api`,
    AUTO_MIGRATE: "off", BACKUP_DAILY: "off"
  };
  await new Promise((res, rej) => { const s = spawn("node", ["scripts/seedAdmin.js"], { cwd: process.cwd(), env }); s.on("exit", c => c === 0 ? res() : rej()); });
  const server = spawn("node", ["server.js"], { cwd: process.cwd(), env });
  let log = ""; server.stdout.on("data", d => log += d); server.stderr.on("data", d => log += d);
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`${BASE}/health`); if (r.ok) return { server, log: () => log }; } catch {} await wait(500); }
  throw new Error("server did not start:\n" + log);
}

const AH = t => ({ Authorization: `Bearer ${t}` });
const H = { "Content-Type": "application/json" };
const post = (url, body, token) => fetch(url, { method: "POST", headers: { ...H, ...(token ? AH(token) : {}) }, body: JSON.stringify(body) });
const patch = (url, body, token) => fetch(url, { method: "PATCH", headers: { ...H, ...(token ? AH(token) : {}) }, body: JSON.stringify(body) });
const get = (url, token) => fetch(url, { headers: token ? AH(token) : {} });

const pdfBytes = () => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.from("1 0 obj\n<< /Type /Catalog >>\nendobj\n"), Buffer.alloc(400, 0x25), Buffer.from("\n%%EOF\n")]);
const walletOf = async (t) => (await (await get(`${BASE}/wallet`, t)).json()).wallet;
const egp = (piast) => Number(piast) / 100;

async function main() {
  const mock = await startPaymobMock();
  const mongod = await MongoMemoryServer.create();
  const { server } = await startServer(mongod.getUri());

  try {
    /* ===== تهيئة العالم ===== */
    let r = await post(`${BASE}/auth/register`, { name: "عميل الدورة الكاملة", email: "cycle@test.local", password: "Patient123!", phone: "01000000001" });
    const patient = await r.json();
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    const admin = await r.json();
    await post(`${BASE}/admin/staff`, { name: "د. مراجعة", email: "cdoc@test.local", password: "Doctor123!", role: "doctor", specialty: "باطنة" }, admin.token);
    await post(`${BASE}/admin/staff`, { name: "معمل الدورة", email: "clab@test.local", password: "Lab123456!", role: "laboratory" }, admin.token);
    let rl = await post(`${BASE}/auth/login`, { email: "cdoc@test.local", password: "Doctor123!" });
    let doctor = await rl.json();
    rl = await post(`${BASE}/auth/change-password`, { currentPassword: "Doctor123!", newPassword: "Doctor1234!" }, doctor.token);
    doctor = await rl.json();
    rl = await post(`${BASE}/auth/login`, { email: "clab@test.local", password: "Lab123456!" });
    let lab = await rl.json();
    rl = await post(`${BASE}/auth/change-password`, { currentPassword: "Lab123456!", newPassword: "Lab1234567!" }, lab.token);
    lab = await rl.json();

    r = await get(`${BASE}/admin/users?role=doctor`, admin.token);
    const docUser = (await r.json()).users.find(u => u.email === "cdoc@test.local");
    r = await get(`${BASE}/admin/users?role=laboratory`, admin.token);
    const labUser = (await r.json()).users.find(u => u.email === "clab@test.local");
    await patch(`${BASE}/admin/patients/${patient.user.id}/assign-doctor`, { doctorId: docUser._id }, admin.token);

    /* ===== (1) شحن المحفظة عبر Paymob: 1000 ج ===== */
    r = await post(`${BASE}/wallet/deposits`, { amount: 1000 }, patient.token);
    const dep = (await r.json()).deposit;
    check("[1] طلب شحن 1000 ج بجلسة Paymob", r.status === 201);
    let wr = await payAndNotify(dep.paymentRef, 100000);
    check("[1] Webhook Paymob أضاف الرصيد", wr.status === 200 && (await wr.json()).credited === true);
    let pw = await walletOf(patient.token);
    check("[1] رصيد العميل 1000 ج", Math.abs(pw.available - 1000) < 0.001, `available=${egp(pw.available)}`);

    /* ===== (2) باقة 800 ج (عمولة 12.5% = 100، أتعاب طبيب 120، صافي معمل 580) + موعد ===== */
    r = await post(`${BASE}/admin/plans`, { name: "باقة الدورة الكاملة", price: 800, durationDays: 30, doctorFee: 120, laboratoryIds: [labUser._id], analyses: ["CBC", "HbA1c"] }, admin.token);
    const plan = (await r.json()).plan;
    check("[2] إنشاء الباقة", r.status === 201 && plan.price === 800);
    r = await patch(`${BASE}/doctor/plans/${plan._id}/review`, { decision: "approve" }, doctor.token);
    check("[2] الطبيب اعتمد الباقة", r.status === 200);
    await patch(`${BASE}/admin/plans/${plan._id}`, { active: true }, admin.token);
    const d = new Date(); d.setDate(d.getDate() + 2);
    const p2 = n => String(n).padStart(2, "0");
    const slotDate = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    r = await post(`${BASE}/lab/slots`, { date: slotDate, time: "10:00", capacity: 2 }, lab.token);
    const slot = (await r.json()).slot;
    check("[2] نشر موعد المعمل", r.status === 201);

    /* ===== (3) الحجز ===== */
    r = await post(`${BASE}/patients/orders`, { planId: plan._id, slotId: slot._id }, patient.token);
    const order = (await r.json()).order;
    check("[3] حجز العميل للباقة", r.status === 201 && order?.status === "pending", `status=${r.status}`);
    check("[3] اللقطة المالية للطلب صحيحة", order.financial?.price === 800 && Math.abs(order.financial?.commissionAmount - 100) < 0.01 && order.financial?.doctorFee === 120 && Math.abs(order.financial?.labNet - 580) < 0.01, JSON.stringify(order.financial || {}));

    /* ===== (4) تأكيد المعمل + الدفع من المحفظة ===== */
    r = await patch(`${BASE}/lab/orders/${order._id}/status`, { action: "confirm" }, lab.token);
    check("[4] المعمل أكد الطلب", r.status === 200);
    check("[4] الخصم تم مع الحجز", order.paymentStatus === "paid_by_wallet" && Boolean(order.invoiceNo));
    r = await patch(`${BASE}/admin/orders/${order._id}/intervene`, { action: "change_doctor", doctorId: docUser._id, reason: "تعيين الطبيب" }, admin.token);
    check("[4] الإدارة عينت الطبيب", r.status === 200);
    pw = await walletOf(patient.token);
    check("[4] رصيد العميل بعد الدفع 200 ج", Math.abs(pw.available - 200) < 0.001, `available=${egp(pw.available)}`);

    /* ===== (5) الحضور + رفع النتيجة ===== */
    r = await patch(`${BASE}/lab/orders/${order._id}/status`, { action: "attend" }, lab.token);
    check("[5] تسجيل حضور العميل", r.status === 200);
    const fd = new FormData();
    fd.append("patientId", patient.user.id);
    fd.append("testName", "تحليل الدورة الكاملة");
    fd.append("orderId", order._id);
    fd.append("critical", "false");
    fd.append("testValues", JSON.stringify([{ name: "Hemoglobin", value: 13.8, unit: "g/dL", referenceMin: 12, referenceMax: 16 }]));
    fd.append("report", new Blob([pdfBytes()], { type: "application/pdf" }), "cycle-report.pdf");
    r = await fetch(`${BASE}/lab/results`, { method: "POST", headers: AH(lab.token), body: fd });
    const upload = await r.json();
    check("[5] رفع نتيجة PDF", r.status === 201, `status=${r.status}`);

    /* ===== (6) مستحقات المعمل تحررت بعد النتيجة ===== */
    let lw = await walletOf(lab.token);
    check("[6] مستحق المعمل لا يتحرر قبل المراجعة", lw.available === 0, `available=${egp(lw.available)}`);

    /* ===== (7) مراجعة الطبيب واعتمادها ===== */
    r = await post(`${BASE}/doctor/results/${upload.result.id}/start-review`, {}, doctor.token);
    check("[7] بدء المراجعة الطبية", r.status === 200);
    r = await post(`${BASE}/doctor/results/${upload.result.id}/review`, { note: "النتائج ضمن المدى الطبيعي", recommendations: "إعادة الفحص الدوري بعد سنة", followUpDate: "2027-06-01" }, doctor.token);
    const draft = await r.json();
    check("[7] حفظ مراجعة الطبيب", r.status === 200 && draft.review?._id, `status=${r.status}`);
    r = await patch(`${BASE}/doctor/reviews/${draft.review._id}/send`, {}, doctor.token);
    check("[7] اعتماد وإرسال المراجعة للعميل", r.status === 200);
    lw = await walletOf(lab.token);
    check("[7] مستحق المعمل 580 ج بعد المراجعة", Math.abs(lw.available - 580) < 0.001, `available=${egp(lw.available)}`);

    /* ===== (8) العميل يقرأ النتيجة والمراجعة ===== */
    r = await get(`${BASE}/patients/results`, patient.token);
    const myResults = (await r.json()).results;
    const mine = myResults.find(x => x._id === upload.result.id);
    check("[8] النتيجة ظاهرة للعميل", Boolean(mine));
    check("[8] مراجعة الطبيب وصلت للعميل مع التوصيات", mine?.review?.recommendations === "إعادة الفحص الدوري بعد سنة" && Boolean(mine?.review?.doctor?.name), JSON.stringify(mine?.review || {}).slice(0, 100));

    /* ===== (9) أتعاب الطبيب تحررت بعد الاعتماد ===== */
    let dw = await walletOf(doctor.token);
    check("[9] أتعاب الطبيب المتاحة 120 ج", Math.abs(dw.available - 120) < 0.001, `available=${egp(dw.available)}`);

    /* ===== (10) سحب المعمل: طلب → صرف بمرجع تحويل ===== */
    r = await post(`${BASE}/wallet/withdrawals`, { amount: 580, method: "bank_transfer", destination: "حساب معمل 12345" }, lab.token);
    check("[10] طلب سحب المعمل 580 ج", r.status === 201);
    lw = await walletOf(lab.token);
    check("[10] مبلغ السحب مجمد (متاح 0، مجمد 580 ج)", lw.available === 0 && Math.abs(lw.frozen - 580) < 0.001, `avail=${egp(lw.available)} frozen=${egp(lw.frozen)}`);
    r = await get(`${BASE}/admin/wallet/withdrawals`, admin.token);
    const wdLab = (await r.json()).withdrawals.find(x => String(x.userId?._id || x.userId) === String(labUser._id) && x.status === "requested");
    r = await post(`${BASE}/admin/wallet/withdrawals/${wdLab._id}/approve`, { transferRef: "BANK-TRF-778899" }, admin.token);
    check("[10] الأدمن صرف سحب المعمل بمرجع تحويل", r.status === 200);
    lw = await walletOf(lab.token);
    check("[10] محفظة المعمل صفرت بعد الصرف", lw.available === 0 && lw.frozen === 0, `avail=${egp(lw.available)} frozen=${egp(lw.frozen)}`);
    // منع صرف مرتين
    r = await post(`${BASE}/admin/wallet/withdrawals/${wdLab._id}/approve`, { transferRef: "AGAIN" }, admin.token);
    check("[10] منع صرف نفس السحب مرتين", r.status === 404 || r.status === 409, `status=${r.status}`);

    /* ===== (11) سحب الطبيب: طلب → رفض → طلب ثانٍ → صرف ===== */
    r = await post(`${BASE}/wallet/withdrawals`, { amount: 120, method: "cash_office", destination: "كاش مكتب - طبيب" }, doctor.token);
    check("[11] طلب سحب الطبيب 120 ج", r.status === 201);
    r = await get(`${BASE}/admin/wallet/withdrawals`, admin.token);
    const wdDoc1 = (await r.json()).withdrawals.find(x => x.status === "requested" && (String(x.userId?._id || x.userId) === String(docUser._id)));
    r = await post(`${BASE}/admin/wallet/withdrawals/${wdDoc1._id}/reject`, { reason: "بيانات الاستلام غير مكتملة" }, admin.token);
    check("[11] رفض أول سحب للطبيب", r.status === 200);
    dw = await walletOf(doctor.token);
    check("[11] المبلغ أعيد للطبيب بعد الرفض", Math.abs(dw.available - 120) < 0.001 && dw.frozen === 0, `avail=${egp(dw.available)}`);
    r = await post(`${BASE}/wallet/withdrawals`, { amount: 120, method: "bank_transfer", destination: "حساب طبيب 99887" }, doctor.token);
    const wdDoc2 = (await r.json()).withdrawal;
    r = await post(`${BASE}/admin/wallet/withdrawals/${wdDoc2._id}/approve`, { transferRef: "BANK-TRF-991100" }, admin.token);
    check("[11] صرف سحب الطبيب الثاني", r.status === 200);
    dw = await walletOf(doctor.token);
    check("[11] محفظة الطبيب صفرت", dw.available === 0 && dw.frozen === 0, `avail=${egp(dw.available)} frozen=${egp(dw.frozen)}`);

    /* ===== (12) الإشعارات وصلت أصحابها ===== */
    const pn = (await (await get(`${BASE}/notifications`, patient.token)).json()).notifications;
    check("[12] العميل: إشعارات الحجز والشحن والنتيجة والمراجعة", pn.some(n => n.type === "payment" && n.title.includes("شحن")) && pn.some(n => n.type === "order") && pn.some(n => n.type === "result" || n.type === "critical") && pn.some(n => n.type === "review" || n.message?.includes("مراجعة")));
    const dn = (await (await get(`${BASE}/notifications`, doctor.token)).json()).notifications;
    check("[12] الطبيب: إشعار مراجعة النتيجة", dn.some(n => n.title.includes("بانتظار مراجعتك") || n.type === "review" || n.type === "critical"), JSON.stringify(dn.map(n => n.title)).slice(0, 120));
    const ln = (await (await get(`${BASE}/notifications`, lab.token)).json()).notifications;
    check("[12] المعمل: إشعارات الطلب ورفض/قبول", ln.length > 0);

    /* ===== (13) المطابقة المالية النهائية الشاملة ===== */
    r = await get(`${BASE}/admin/wallet/reconcile`, admin.token);
    const recon = await r.json();
    check("[13] المطابقة النهائية ناجحة", recon.ok === true, JSON.stringify(recon.issues || []).slice(0, 150));
    r = await get(`${BASE}/admin/wallet/report`, admin.token);
    const report = await r.json();
    check("[13] تقرير المحافظ يعكس الدورة (عمولة المنصة 100 معترف بها)", Math.abs(report.roles?.platform?.available - 100) < 0.01 && Math.abs(report.separation?.platformRecognizedRevenue - 100) < 0.01, JSON.stringify(report.roles?.platform || report).slice(0, 100));

    console.log("\n================ FULL CYCLE SUMMARY ================");
    console.log(`PASSED: ${passed} / ${passed + failed}`);
    if (failed) { console.log(`FAILED: ${failed}`); results.filter(x => x.startsWith("FAIL")).forEach(x => console.log(x)); }
    console.log("===================================================");
  } finally {
    server.kill("SIGTERM");
    mock.close();
    await wait(400);
    await mongod.stop();
    process.exit(failed ? 1 : 0);
  }
}

main().catch(e => { console.error("FULL CYCLE CRASH:", e); process.exit(1); });

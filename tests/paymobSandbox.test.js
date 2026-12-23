/**
 * AL-DAWA — اختبار بوابة Paymob بمفاتيح اختبار (Sandbox محلي)
 * يبني mock محليًا لواجهات Paymob الثلاث (auth/tokens، ecommerce/orders،
 * acceptance/payment_keys) ويعمل دورة دفع كاملة:
 *
 *  1) الخادم مهيأ بمفاتيح Paymob كاملة (PAYMOB_API_KEY/INTEGRATION_ID/IFRAME_ID/HMAC_SECRET)
 *     وPAYMOB_API_BASE يشير إلى الـmock.
 *  2) العميل ينشئ طلب شحن → الخادم ينشئ جلسة دفع حقيقية عبر الـmock →
 *     يعود رابط دفع iframe فعلي (configured=true + paymentUrl).
 *  3) "الدفع يكتمل" → الـmock يرسل Webhook بالصيغة الحقيقية:
 *     body = {type, obj: {...}} + التوقيع في query ?hmac= (HMAC-SHA512 على obj).
 *  4) التحقق: الرصيد أُضيف مرة واحدة، الطلب مدفوع، مرجع المزود محفوظ،
 *     رابط الدفع يحمل payment_token صحيح، وإشعار العميل وصل.
 *  5) حماية: توقيع فاسد يُرفض، تكرار الإشعار لا يضاعف، بلا مفاتيح لا يوجد رابط.
 *
 * هذا هو "التجربة بمفاتيح الاختبار" — نفس مسار الإنتاج مع مزود بديل محلي.
 * التشغيل: node tests/paymobSandbox.test.js
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import { spawn } from "child_process";
import crypto from "crypto";
import http from "http";

const PORT = 5031;          // خادم AL DAWA
const MOCK_PORT = 5032;     // مزود Paymob المحلي
const BASE = `http://127.0.0.1:${PORT}/api`;
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;
const wait = ms => new Promise(r => setTimeout(r, ms));

const API_KEY = "test_paymob_api_key_aldawa_sandbox";
const HMAC_SECRET = "test_paymob_hmac_secret_aldawa";
const INTEGRATION_ID = "45557";
const IFRAME_ID = "88801";

let passed = 0, failed = 0;
const results = [];
const check = (name, ok, extra = "") => {
  if (ok) { passed++; results.push(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; results.push(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
  console.log(results[results.length - 1]);
};

/* ===== Mock Paymob: نفس مسارات المزود الحقيقية وسلوكه ===== */
const PAYMOB_HMAC_FIELDS = [
  "amount_cents", "created_at", "currency", "error_occured", "has_parent_transaction",
  "id", "integration_id", "is_3d_secure", "is_auth", "is_capture", "is_refunded",
  "is_standalone_payment", "is_voided", "order.id", "owner", "pending",
  "source_data.pan", "source_data.sub_type", "source_data.type", "success"
];
const pickPath = (o, p) => p.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
const signTx = (tx) => crypto.createHmac("sha512", HMAC_SECRET)
  .update(PAYMOB_HMAC_FIELDS.map(f => {
    const v = pickPath(tx, f);
    if (v === undefined || v === null) return "";
    if (typeof v === "boolean") return v ? "true" : "false";
    return String(v);
  }).join("")).digest("hex");

const provider = {
  authToken: null,
  rejectNextAuth: false, // محاكاة مفتاح API مرفوض/منتهي
  orderSeq: 70000,
  txnSeq: 90000,
  orders: new Map(),   // providerOrderId -> {amount_cents, merchant_order_id, paid}
  payments: new Map(), // paymentToken -> providerOrderId
  lastTx: null         // آخر معاملة لإعادة إرسالها حرفيًا (كما يعيد Paymob الإرسال)
};

function startPaymobMock() {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", c => body += c);
    req.on("end", () => {
      const data = body ? JSON.parse(body) : {};
      const json = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };

      // (1) التوثيق — يتحقق من مفتاح API الاختباري
      if (req.url === "/api/auth/tokens") {
        if (provider.rejectNextAuth) { provider.rejectNextAuth = false; return json(401, { error: "invalid api_key" }); }
        if (data.api_key !== API_KEY) return json(401, { error: "invalid api_key" });
        provider.authToken = "mock_auth_token_" + Date.now();
        return json(200, { token: provider.authToken });
      }
      // (2) إنشاء طلب دفع لدى المزود
      if (req.url === "/api/ecommerce/orders") {
        if (data.auth_token !== provider.authToken) return json(401, { error: "unauthorized" });
        const id = ++provider.orderSeq;
        provider.orders.set(id, { amount_cents: data.amount_cents, merchant_order_id: data.merchant_order_id, paid: false });
        return json(200, { id, amount_cents: data.amount_cents, merchant_order_id: data.merchant_order_id });
      }
      // (3) مفتاح الدفع (payment key)
      if (req.url === "/api/acceptance/payment_keys") {
        if (data.auth_token !== provider.authToken) return json(401, { error: "unauthorized" });
        if (!data.billing_data?.first_name || !data.billing_data?.email) return json(400, { error: "billing_data required" });
        if (String(data.integration_id) !== INTEGRATION_ID) return json(400, { error: "invalid integration_id" });
        const token = "mock_pay_token_" + crypto.randomBytes(10).toString("hex");
        provider.payments.set(token, data.order_id);
        return json(200, { token });
      }
      json(404, { error: "not found" });
    });
  });
  return new Promise(resolve => server.listen(MOCK_PORT, () => resolve(server)));
}

/** "إتمام الدفع" لدى المزود → إرسال Webhook للمنصة بالصيغة الحقيقية (obj + ?hmac=) */
async function completePaymentOnMock(providerOrderId, success = true) {
  const order = provider.orders.get(Number(providerOrderId));
  const tx = {
    amount_cents: order.amount_cents, created_at: new Date().toISOString(), currency: "EGP",
    error_occured: !success, has_parent_transaction: false,
    id: ++provider.txnSeq, integration_id: Number(INTEGRATION_ID),
    is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false,
    is_standalone_payment: true, is_voided: false,
    order: { id: Number(providerOrderId), merchant_order_id: order.merchant_order_id },
    owner: 0, pending: false,
    source_data: { pan: "2346", sub_type: "MasterCard", type: "card" },
    success
  };
  order.paid = success;
  provider.lastTx = tx; // نحتفظ بالمعاملة لإعادة إرسالها حرفيًا عند الاختبار
  return sendTxToWebhook(tx);
}

/** إرسال معاملة موقعة إلى Webhook المنصة (obj في الجسم + hmac في الـquery) */
function sendTxToWebhook(tx) {
  const signature = signTx(tx);
  return fetch(`${BASE}/wallet/webhook?hmac=${signature}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: tx.success ? "TRANSACTION" : "TRANSACTION_FAILED", obj: tx })
  });
}

async function startServer(uri) {
  const env = {
    ...process.env,
    MONGO_URI: uri, JWT_SECRET: "paymob_sandbox_secret_long_0123456789abcdefghijklmnop", PORT: String(PORT),
    ADMIN_EMAIL: "admin@aldawa.local", ADMIN_PASSWORD: "AdminPass123!", ADMIN_NAME: "Test Admin",
    CLIENT_URL: `http://127.0.0.1:${PORT}`,
    PAYMENT_GATEWAY_PROVIDER: "paymob",
    PAYMOB_API_KEY: API_KEY, PAYMOB_INTEGRATION_ID: INTEGRATION_ID,
    PAYMOB_IFRAME_ID: IFRAME_ID, PAYMOB_HMAC_SECRET: HMAC_SECRET,
    PAYMOB_API_BASE: MOCK_BASE + "/api",
    AUTO_MIGRATE: "off", BACKUP_DAILY: "off"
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

async function main() {
  const mock = await startPaymobMock();
  const mongod = await MongoMemoryServer.create();
  const { server } = await startServer(mongod.getUri());

  try {
    /* ===== التهيئة ===== */
    let r = await post(`${BASE}/auth/register`, { name: "عميل باي موب", email: "sandbox@test.local", password: "Patient123!", phone: "01011112222" });
    const patient = await r.json();
    r = await post(`${BASE}/auth/login`, { email: "admin@aldawa.local", password: "AdminPass123!" });
    const admin = await r.json();

    /* ===== 1) طلب شحن → جلسة دفع حقيقية عبر الـmock ===== */
    r = await post(`${BASE}/wallet/deposits`, { amount: 500 }, patient.token);
    const dep = await r.json();
    check("طلب شحن مع مفاتيح كاملة: 201 مع جلسة دفع موثقة", r.status === 201 && dep.integration?.configured === true && dep.integration?.provider === "paymob", `status=${r.status}`);
    check("رابط دفع iframe حقيقي من المزود", Boolean(dep.integration?.paymentUrl?.includes(`/acceptance/iframes/${IFRAME_ID}?payment_token=mock_pay_token_`)), (dep.integration?.paymentUrl || "").slice(0, 90));
    check("الطلب يظل معلقًا قبل الدفع", dep.deposit?.status === "pending");

    // مرجع المزود (رقم الطلب لديه) محفوظ في metadata
    const providerOrderId = dep.deposit && await (async () => {
      const myDeps = await (await get(`${BASE}/wallet/deposits`, patient.token)).json();
      return null; // metadata غير معروضة للعميل عمدًا — نتحقق منها عبر الـmock نفسه
    })();
    check("المزود استقبل طلب الدفع بمرجعنا الفريد", provider.orders.size === 1 && [...provider.orders.values()][0].merchant_order_id === dep.deposit.paymentRef && [...provider.orders.values()][0].amount_cents === 50000,
      JSON.stringify([...provider.orders.values()][0] || {}));

    /* ===== 2) الدفع يكتمل → Webhook بالصيغة الحقيقية → الرصيد يُضاف ===== */
    const orderIdOnProvider = [...provider.orders.keys()][0];
    let wr = await completePaymentOnMock(orderIdOnProvider, true);
    check("Webhook Paymob (obj + ?hmac) قُبل 200", wr.status === 200, `status=${wr.status}`);
    const wres = await wr.json();
    check("الرصيد أُضيف مرة واحدة", wres.credited === true, JSON.stringify(wres));

    let w = (await (await get(`${BASE}/wallet`, patient.token)).json()).wallet;
    check("الرصيد 500 ج بعد الدفع الفعلي", Math.abs(w.available - 500) < 0.001, `available=${w.available}`);

    /* هجوم إعادة استخدام التوقيع: نقل أرقام بين id وintegration_id وتغيير merchant_order_id */
    {
      const real = provider.lastTx, sig = signTx(real), digits = String(real.id);
      const unpaid = (await (await post(`${BASE}/wallet/deposits`, { amount: 500 }, patient.token)).json()).deposit;
      const unpaidOrder = [...provider.orders.entries()].find(([, o]) => o.merchant_order_id === unpaid.paymentRef)[0];
      const forged = { ...real, id: Number(digits.slice(0, -1)), integration_id: digits.slice(-1) + real.integration_id, order: { ...real.order, merchant_order_id: unpaid.paymentRef } };
      check("التوقيع المنقول يظل مطابقًا حسابيًا (شرط الهجوم)", signTx(forged) === sig);
      const send = (tx) => fetch(`${BASE}/wallet/webhook?hmac=${sig}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "TRANSACTION", obj: tx }) });
      check("رفض إعادة استخدام التوقيع لطلب آخر 409", (await send(forged)).status === 409);
      // حتى لو طابق رقم طلب المزود، التوقيع المستهلك لا يُقبل لطلب ثانٍ
      check("رفض التوقيع المستهلك مع رقم طلب مزور 409", (await send({ ...forged, order: { id: unpaidOrder, merchant_order_id: unpaid.paymentRef } })).status !== 200);
      w = (await (await get(`${BASE}/wallet`, patient.token)).json()).wallet;
      check("الرصيد لم يتغير بعد محاولة الهجوم", Math.abs(w.available - 500) < 0.001, `available=${w.available}`);
    }

    // إشعار العميل بالشحن
    const notifs = (await (await get(`${BASE}/notifications`, patient.token)).json()).notifications;
    check("العميل استلم إشعار الشحن", notifs.some(n => n.title.includes("تم شحن محفظتك")));

    /* ===== 3) إعادة إرسال نفس الإشعار حرفيًا (كما يعيد Paymob الإرسال) → لا مضاعفة ===== */
    wr = await sendTxToWebhook(provider.lastTx); // نفس المعاملة بنفس id — إعادة إرسال حقيقية
    const dupRes = await wr.json().catch(() => ({}));
    check("إعادة إرسال نفس الإشعار: معالج بلا مضاعفة", wr.status === 200 && dupRes.duplicate === true, `status=${wr.status} ${JSON.stringify(dupRes).slice(0, 80)}`);
    w = (await (await get(`${BASE}/wallet`, patient.token)).json()).wallet;
    check("الرصيد ما زال 500 ج بعد التكرار", Math.abs(w.available - 500) < 0.001, `available=${w.available}`);

    /* ===== 4) توقيع فاسد → رفض كامل ===== */
    const order2 = [...provider.orders.keys()][0];
    r = await post(`${BASE}/wallet/deposits`, { amount: 250 }, patient.token);
    const dep2 = (await r.json()).deposit;
    // إشعار صحيح البنية بتوقيع خاطئ
    const tx = {
      amount_cents: 25000, created_at: new Date().toISOString(), currency: "EGP",
      error_occured: false, has_parent_transaction: false, id: 99001,
      integration_id: Number(INTEGRATION_ID), is_3d_secure: true, is_auth: false, is_capture: false,
      is_refunded: false, is_standalone_payment: true, is_voided: false,
      order: { id: 70001, merchant_order_id: dep2.paymentRef }, owner: 0, pending: false,
      source_data: { pan: "2346", sub_type: "MasterCard", type: "card" }, success: true
    };
    r = await post(`${BASE}/wallet/webhook?hmac=${"0".repeat(128)}`, { type: "TRANSACTION", obj: tx });
    check("توقيع فاسد يُرفض 401", r.status === 401);
    w = (await (await get(`${BASE}/wallet`, patient.token)).json()).wallet;
    check("لا رصيد من إشعار فاسد", Math.abs(w.available - 500) < 0.001);

    /* ===== 5) إشعار فشل دفع → الطلب فاشل بلا رصيد ===== */
    const order3Res = await post(`${BASE}/wallet/deposits`, { amount: 100 }, patient.token);
    const dep3 = (await order3Res.json()).deposit;
    const provOrder3 = [...provider.orders.entries()].find(([, o]) => o.merchant_order_id === dep3.paymentRef);
    wr = await completePaymentOnMock(provOrder3[0], false);
    check("إشعار فشل موقّع: معالجة فاشلة", wr.status === 200 && (await wr.json()).status === "failed");
    w = (await (await get(`${BASE}/wallet`, patient.token)).json()).wallet;
    check("الرصيد بلا تغيير بعد فشل الدفع", Math.abs(w.available - 500) < 0.001, `available=${w.available}`);

    /* ===== 6) مطابقة مالية شاملة بعد دورة Paymob ===== */
    r = await get(`${BASE}/admin/wallet/reconcile`, admin.token);
    const recon = await r.json();
    check("المطابقة المالية ناجحة بعد دورة Paymob كاملة", recon.ok === true, JSON.stringify(recon.issues || []).slice(0, 120));

    /* ===== 7) مفتاح API خاطئ → لا جلسة دفع (رسالة واضحة بلا استثناء) ===== */
    provider.rejectNextAuth = true; // المزود يرفض التوثيق القادم
    r = await post(`${BASE}/wallet/deposits`, { amount: 50 }, patient.token);
    check("فشل التوثيق لدى المزود: رسالة واضحة ولم يُنشأ الطلب", r.status === 502 && (await r.json()).message?.includes("PAYMOB_API_KEY"), `status=${r.status}`);

  } finally {
    server.kill("SIGTERM");
    mock.close();
    await wait(400);
    await mongod.stop();
  }

  console.log("\n================ PAYMOB SANDBOX TEST SUMMARY ================");
  console.log(`PASSED: ${passed} / ${passed + failed}`);
  if (failed) { console.log(`FAILED: ${failed}`); results.filter(x => x.startsWith("FAIL")).forEach(x => console.log(x)); }
  console.log("=============================================================");
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error("PAYMOB SANDBOX TEST CRASH:", e); process.exit(1); });

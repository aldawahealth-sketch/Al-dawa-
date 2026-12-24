import crypto from "crypto";

/**
 * ============ بوابة الدفع القابلة للتهيئة ============
 * مزودان مدعومان:
 *  1) "paymob": بوابة الدفع المصرية (accept.paymob.com) — تكامل حقيقي وفق وثائق المزود:
 *     - إنشاء جلسة دفع: توثيق (auth/tokens) ← إنشاء طلب (ecommerce/orders برقم مرجعنا
 *       merchant_order_id) ← مفتاح الدفع (acceptance/payment_keys) ← رابط الدفع iframe.
 *     - Webhook: توقيع HMAC-SHA512 من المزود على قيم الحقول المالية بترتيب ثابت
 *       (وثائق Paymob الرسمية) مع مقارنة زمنية ثابتة (timing-safe).
 *  2) أي اسم مزود آخر (مثل "custom"): مخطط التوقيع العام HMAC-SHA256 الخاص بنا
 *     على "paymentRef|amountPiast|status|providerRef" — مناسب لتكامل جهة داخلية
 *     أو بوابة ترسل إشعارًا موقّعًا بهذا الشكل.
 *
 * لا توجد محاكاة: بدون مفاتيح API لا يُنشأ رابط دفع ولا يُضاف رصيد —
 * تعمل المنصة عندها بنظام التحويل البنكي الموثق يدويًا من الإدارة المالية.
 * التهيئة عبر متغيرات البيئة (انظر .env.example).
 */

// تُقرأ وقت الاستدعاء لا وقت الاستيراد (قبل dotenv.config)
const paymobBase = () => process.env.PAYMOB_API_BASE || "https://accept.paymob.com/api";

const timedFetch = (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(15000) });

export class GatewayError extends Error {
  constructor(message, { status = 502, provider = "" } = {}) {
    super(message); this.name = "GatewayError"; this.status = status; this.provider = provider;
  }
}

/** حالة المزود الحالية من متغيرات البيئة (بدون مفاتيح → configured=false بوضوح) */
export function gatewayStatus() {
  const name = (process.env.PAYMENT_GATEWAY_PROVIDER || "").trim().toLowerCase();
  if (!name) return { name: null, configured: false, webhookConfigured: false };
  if (name === "paymob") {
    return {
      name: "paymob",
      // إنشاء جلسات الدفع يحتاج مفاتيح API كاملة
      configured: Boolean(process.env.PAYMOB_API_KEY && process.env.PAYMOB_INTEGRATION_ID && process.env.PAYMOB_IFRAME_ID),
      // معالجة Webhook تحتاج سر التوقيع فقط
      webhookConfigured: Boolean(process.env.PAYMOB_HMAC_SECRET)
    };
  }
  return {
    name, configured: Boolean(process.env.WALLET_WEBHOOK_SECRET),
    webhookConfigured: Boolean(process.env.WALLET_WEBHOOK_SECRET)
  };
}

/* ============ 1) إنشاء جلسة دفع حقيقية لدى المزود ============ */
async function paymobCreateCheckout({ paymentRef, amountPiast, customer, onOrderCreated }) {
  // (أ) التوثيق والحصول على token
  const authRes = await timedFetch(`${paymobBase()}/auth/tokens`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: process.env.PAYMOB_API_KEY })
  });
  if (!authRes.ok) throw new GatewayError("تعذر التوثيق لدى مزود الدفع — تحقق من PAYMOB_API_KEY", { provider: "paymob" });
  const auth = await authRes.json();
  if (!auth?.token) throw new GatewayError("استجابة توثيق غير صالحة من مزود الدفع", { provider: "paymob" });

  // (ب) إنشاء طلب الدفع لدى المزود برقم مرجعنا الفريد (merchant_order_id)
  const orderRes = await timedFetch(`${paymobBase()}/ecommerce/orders`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      auth_token: auth.token, delivery_needed: false,
      amount_cents: amountPiast, currency: "EGP",
      merchant_order_id: paymentRef, items: []
    })
  });
  if (!orderRes.ok) throw new GatewayError("تعذر إنشاء طلب الدفع لدى المزود", { provider: "paymob" });
  const order = await orderRes.json();
  if (!order?.id) throw new GatewayError("استجابة طلب دفع غير صالحة من المزود", { provider: "paymob" });

  // يُحفظ رقم طلب المزود قبل إصدار مفتاح الدفع: لو فشل الحفظ يبقى طلب المزود غير قابل للدفع
  if (onOrderCreated) await onOrderCreated(String(order.id));

  // (ج) مفتاح الدفع (بيانات الفاتورة إلزامية لدى Paymob حتى لو وهمية البنية)
  const keyRes = await timedFetch(`${paymobBase()}/acceptance/payment_keys`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      auth_token: auth.token, amount_cents: amountPiast, currency: "EGP",
      order_id: order.id, integration_id: Number(process.env.PAYMOB_INTEGRATION_ID),
      billing_data: {
        first_name: (customer?.name || "ALDAWA").split(" ")[0].slice(0, 30) || "ALDAWA",
        last_name: (customer?.name || "Customer").split(" ").slice(1).join(" ").slice(0, 30) || "Customer",
        email: customer?.email || "wallet@aldawa.local",
        phone_number: customer?.phone || "+20000000000",
        apartment: "NA", floor: "NA", street: "NA", building: "NA",
        shipping_method: "NA", postal_code: "NA", city: "NA", country: "EG", state: "NA"
      }
    })
  });
  if (!keyRes.ok) throw new GatewayError("تعذر إصدار مفتاح الدفع من المزود — تحقق من PAYMOB_INTEGRATION_ID", { provider: "paymob" });
  const key = await keyRes.json();
  if (!key?.token) throw new GatewayError("استجابة مفتاح دفع غير صالحة من المزود", { provider: "paymob" });

  // (د) رابط الدفع الحقيقي (صفحة الدفع المستضافة لدى المزود)
  return {
    configured: true, provider: "paymob", providerOrderId: String(order.id),
    paymentUrl: `${paymobBase()}/acceptance/iframes/${process.env.PAYMOB_IFRAME_ID}?payment_token=${key.token}`
  };
}

/**
 * إنشاء جلسة دفع — يعيد رابط الدفع الحقيقي أو configured:false بوضوح (بلا أي محاكاة).
 */
export async function createGatewayCheckout({ paymentRef, amountPiast, customer, onOrderCreated }) {
  const status = gatewayStatus();
  if (!status.name) return { configured: false, reason: "no_provider" };
  if (status.name === "paymob") {
    if (!status.configured)
      return { configured: false, reason: "missing_keys", message: "بوابة Paymob محددة لكن مفاتيحها غير مكتملة (PAYMOB_API_KEY / PAYMOB_INTEGRATION_ID / PAYMOB_IFRAME_ID) — أكمل التهيئة أو استخدم التحويل البنكي الموثق" };
    return paymobCreateCheckout({ paymentRef, amountPiast, customer, onOrderCreated });
  }
  // المزود العام: التكامل الخارجي يتولى الدفع ثم يرسل Webhook موقّعًا — لا رابط من جهتنا
  return { configured: true, provider: status.name, paymentUrl: null, note: "تكامل خارجي مسؤول عن الدفع ثم إرسال إشعار موقّع" };
}

/* ============ 2) التحقق من توقيع Webhook ============ */
// Paymob: HMAC-SHA512 على القيم المالية بترتيب ثابت (وثائق المزود الرسمية)
const PAYMOB_HMAC_FIELDS = [
  "amount_cents", "created_at", "currency", "error_occured", "has_parent_transaction",
  "id", "integration_id", "is_3d_secure", "is_auth", "is_capture", "is_refunded",
  "is_standalone_payment", "is_voided", "order.id", "owner", "pending",
  "source_data.pan", "source_data.sub_type", "source_data.type", "success"
];
const pickPath = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

/**
 * توقيع إشعار Paymob الحقيقي: البيانات داخل obj — كل قيمة حقل تُسلسل كسلسلة نصية
 * (القيم المنطقية كـtrue/false والقيم المتسلسلة كما هي — وفق سلوك المزود الموثق).
 */
export function computePaymobHmac(transactionObj, secret = process.env.PAYMOB_HMAC_SECRET) {
  if (!secret || !transactionObj || typeof transactionObj !== "object") return null;
  const concat = PAYMOB_HMAC_FIELDS.map(f => {
    const v = pickPath(transactionObj, f);
    if (v === undefined || v === null) return ""; // الحقل الغائب يُسهم بسلسلة فارغة
    if (typeof v === "boolean") return v ? "true" : "false";
    return String(v);
  }).join("");
  return crypto.createHmac("sha512", secret).update(concat).digest("hex");
}

/** "paid" فقط عند تحصيل نهائي مؤكد؛ أي حقل ناقص لا يُعد نجاحًا */
export function paymobStatus(tx) {
  if (tx.pending === true || (tx.is_auth === true && tx.success === true)) return "pending";
  const paid = tx.success === true && tx.pending === false && tx.error_occured === false
    && tx.is_voided === false && tx.is_refunded === false;
  return paid ? "paid" : "failed";
}

export function verifyPaymobSignature(transactionObj, receivedHex) {
  const secret = process.env.PAYMOB_HMAC_SECRET;
  if (!secret || !receivedHex) return false;
  const expected = computePaymobHmac(transactionObj, secret);
  if (!expected) return false;
  const a = Buffer.from(String(receivedHex)), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// المخطط العام: HMAC-SHA256 على "paymentRef|amountPiast|status|providerRef"
export function verifyGenericSignature(secret, { paymentRef, amountPiast, status, providerRef }, receivedHex) {
  if (!secret || !receivedHex) return false;
  const expected = crypto.createHmac("sha256", secret)
    .update(`${paymentRef}|${Number(amountPiast)}|${status}|${providerRef || ""}`).digest("hex");
  const a = Buffer.from(String(receivedHex)), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * معالجة إشعار الدفع الوارد: التحقق من التوقيع بمخطط المزود + ترجمة الحقول الموحدة.
 * يعيد {verified, paymentRef, amountPiast, status, providerRef} أو {verified:false}.
 *
 * شكل إشعار Paymob الفعلي (Transaction_processed webhook):
 *  - بيانات العملية داخل req.body.obj (transaction object)
 *  - توقيع HMAC-SHA512 في req.query.hmac (query string — ليس headers ولا body)
 * وفقًا لسلوك المزود: قد يصل الإشعار أيضًا كـ{"type": "...", "obj": {...}} أو
 * كـtransaction مباشر في بعض التهيئات — ندعم الشكلين مع الأفضلية لـobj.
 */
export function verifyWebhookRequest(req) {
  const gwStatus = gatewayStatus();
  if (!gwStatus.name || !gwStatus.webhookConfigured) return { configured: false };

  if (gwStatus.name === "paymob") {
    const body = req.body || {};
    // بيانات العملية: داخل obj (السلوك الفعلي الموثق) — مع احتياط للنمط المسطح القديم
    const tx = (body.obj && typeof body.obj === "object") ? body.obj : body;
    // التوقيع: في query string (?hmac=...) — مع احتياط لرأس/troيسة أو نسخة داخل obj
    const received = String(req.query?.hmac || req.headers["x-aldawa-signature"] || tx.hmac || body.hmac || "");
    if (!verifyPaymobSignature(tx, received)) return { configured: true, verified: false };
    return {
      configured: true, verified: true, provider: "paymob",
      paymentRef: tx.order?.merchant_order_id,
      amountPiast: Number(tx.amount_cents),
      // Paymob ترسل success=true/false — لا يوجد أي رصيد قبل نجاح مؤكد
      status: paymobStatus(tx),
      reversed: tx.is_voided === true || tx.is_refunded === true,
      providerRef: String(tx.id ?? ""),
      // رقم الطلب لدى Paymob (داخل التوقيع) + التوقيع نفسه: لربط الإشعار بطلب شحن واحد
      providerOrderId: String(tx.order?.id ?? ""),
      signature: received
    };
  }

  // المخطط العام (default): حقول مسطحة موقعة بـ HMAC-SHA256
  const payload = req.body || {};
  const received = req.headers["x-aldawa-signature"] || "";
  if (!verifyGenericSignature(process.env.WALLET_WEBHOOK_SECRET, {
    paymentRef: payload.paymentRef, amountPiast: payload.amountPiast,
    status: payload.status, providerRef: payload.providerRef
  }, received))
    return { configured: true, verified: false };
  return {
    configured: true, verified: true, provider: gwStatus.name,
    paymentRef: payload.paymentRef, amountPiast: Number(payload.amountPiast),
    status: payload.status, providerRef: payload.providerRef || ""
  };
}

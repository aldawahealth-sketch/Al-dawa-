// فحص اتصال بحساب Paymob الحقيقي بمفاتيح الاختبار (ينشئ طلبًا ورابط دفع بجنيه واحد)
// الاستخدام: PAYMOB_SANDBOX_CONFIRM=test npm run paymob:sandbox
import dotenv from "dotenv";
import { gatewayStatus, createGatewayCheckout } from "../utils/paymentGateway.js";
dotenv.config();

const fail = (m) => { console.error(m); process.exit(1); };
// المفتاح القديم (API Key) لا يبين إن كان اختباريًا — التأكيد يدوي من لوحة Paymob
if (process.env.PAYMOB_SANDBOX_CONFIRM !== "test") fail("تأكد أن Integration ID في وضع Test ثم شغّل بـ PAYMOB_SANDBOX_CONFIRM=test");
if (process.env.PAYMOB_API_BASE && !process.env.PAYMOB_API_BASE.startsWith("https://accept.paymob.com/")) fail("PAYMOB_API_BASE لا يشير إلى Paymob الحقيقي");
const g = gatewayStatus();
if (g.name !== "paymob" || !g.configured || !g.webhookConfigured) fail("أكمل PAYMENT_GATEWAY_PROVIDER=paymob وكل متغيرات PAYMOB_*");

const out = await createGatewayCheckout({ paymentRef: `SANDBOX-${Date.now()}`, amountPiast: 100, customer: { name: "Sandbox Test" } });
console.log("نجح إنشاء الطلب:", out.providerOrderId);
console.log("رابط الدفع:", out.paymentUrl);
console.log("هذا فحص اتصال فقط. اختبار الإشعار والرصيد: PAYMOB-SANDBOX.md");

import mongoose from "mongoose";

/**
 * طلب شحن محفظة — يبدأ "معلقًا" ولا يضيف أي رصيد قبل تأكيد مالي حقيقي:
 * تأكيد موقّع من بوابة الدفع (Webhook HMAC) أو تأكيد إداري موثق
 * (لتحويل بنكي/محفظة إلكترونية تم التحقق منه يدويًا مع الإيصال ورقم التحويل).
 *
 * paymentRef مرجعنا الفريد الذي يُمرر للبوابة، وproviderRef مرجع المزود الفريد
 * (فهرس فريد يمنع معالجة إشعار الدفع نفسه مرتين).
 *
 * الدفع اليدوي الموثق: العميل يرفع صورة الإيصال (receiptStoredName) ويكتب
 * رقم التحويل (transferRef) — رقم التحويل يقبل مرة واحدة فقط (فهرس فريد جزئي
 * على الطلبات التي لم تُلغَ/تُرفض) والرصيد يُضاف مرة واحدة بعد موافقة الإدارة
 * على الطلب المعلق فقط (تبديل ذري pending→paid).
 */
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  amountPiast: { type: Number, required: true, min: 100, max: 100 * 100 * 100 * 100 }, // من 1 جنيه إلى مليون
  currency: { type: String, default: "EGP" },
  method: { type: String, enum: ["gateway", "manual_bank"], default: "gateway" },
  paymentRef: { type: String, required: true, unique: true, index: true }, // DEP-2026-000123
  status: { type: String, enum: ["pending", "paid", "failed", "cancelled", "expired"], default: "pending", index: true },
  provider: { type: String, default: "" },      // اسم مزود الدفع عند التهيئة (paymob/stripe/...)
  providerRef: { type: String, default: null }, // مرجع المزود — لا يتكرر بين طلبين (فهرس جزئي يشمل القيم النصية فقط)
  webhookSignature: { type: String }, // توقيع الإشعار المستهلك — فريد
  // ===== الدفع اليدوي الموثق (فودافون كاش / إنستاباي / تحويل بنكي) =====
  transferRef: {                         // رقم التحويل من الإيصال — يقبل مرة واحدة فقط
    type: String, default: null, trim: true, maxlength: 100,
    set: v => (v === "" || v == null ? null : String(v))
  },
  receiptStoredName: { type: String, default: null }, // صورة الإيصال داخل uploads/receipts — يراها صاحبها والإدارة فقط
  receiptMimeType: { type: String, default: null },
  receiptSize: { type: Number, default: 0 },
  channel: { type: String, default: null, maxlength: 40 }, // قناة الدفع المختارة (vodafone_cash/instapay/bank)
  creditedTxn: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction", default: null },
  confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  confirmedAt: { type: Date, default: null },
  note: { type: String, default: "", maxlength: 500 },       // توثيق التأكيد اليدوي
  failureNote: { type: String, default: "", maxlength: 500 },
  expiresAt: { type: Date, default: () => new Date(Date.now() + 24 * 60 * 60 * 1000) },
  metadata: { type: mongoose.Schema.Types.Mixed, default: null }
}, { timestamps: true });

// فهرس جزئي فريد: مرجع المزود فريد بين الطلبات التي لديها مرجع فعلي (نصي) —
// القيم null (لم تأتِ إشعارات بعد) خارج الفهرس فلا تتصادم طلبات شحن معلقة متعددة.
schema.index({ providerRef: 1 }, { unique: true, partialFilterExpression: { providerRef: { $type: "string" } } });
schema.index({ webhookSignature: 1 }, { unique: true, partialFilterExpression: { webhookSignature: { $type: "string" } } });
// رقم التحويل اليدوي لا يُقبل مرتين: فريد بين الطلبات غير الملغاة/الفاشلة
// (الطلب المرفوض يُعيد للعميل إمكانية استخدام نفس المرجع في طلب جديد بعد تصحيح الخطأ).
schema.index(
  { transferRef: 1 },
  {
    unique: true,
    partialFilterExpression: {
      transferRef: { $type: "string" },
      status: { $in: ["pending", "paid"] }
    }
  }
);
// استعلام لوحة العميل/الإدارة: طلبات شحن مستخدم حسب الحالة
schema.index({ userId: 1, status: 1, createdAt: -1 });

export default mongoose.model("DepositRequest", schema);

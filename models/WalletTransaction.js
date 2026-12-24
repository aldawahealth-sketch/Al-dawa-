import mongoose from "mongoose";

/**
 * دفتر المعاملات المالية — سجل موثوق غير قابل للتلاعب.
 * كل حركة مالية لها سجل كامل: رصيد قبل/بعد، مرجع فريد، نوع، مبلغ بالقروش،
 * مرتبط بالطلب/الدفع/الإيداع/السحب عند وجوده، ومنفذها ووقتها.
 *
 * قواعد صارمة مفروضة على مستوى النموذج نفسه (وليس بالتزام فقط):
 * - أي محاولة تعديل أو حذف سجل عبر Mongoose تُرفض برسالة واضحة — السجل إلحاقي فقط.
 * - لا يتغير أي رصيد محفظة إلا مع سجل معاملة مقابل.
 * - idempotencyKey فريد يمنع تكرار العملية المالية نفسها مرتين (دفع/إيداع/تحرير/استرداد).
 * - refNumber مرجع عرض فريد لكل معاملة.
 */
const schema = new mongoose.Schema({
  refNumber: { type: String, required: true, unique: true, index: true }, // TXN-2026-000123
  // مفتاح منع التكرار: deposit:<ref> | orderpay:<orderId> | refund:<orderId> | release:<orderId>:... | wd:<id>:...
  idempotencyKey: { type: String, default: null },
  walletId: { type: mongoose.Schema.Types.ObjectId, ref: "Wallet", required: true, index: true },
  ownerKey: { type: String, required: true, index: true },   // "user:<id>" أو "platform"
  ownerRole: { type: String, required: true, index: true },
  direction: { type: String, enum: ["credit", "debit"], required: true }, // credit = زيادة / debit = نقص
  bucket: { type: String, enum: ["available", "pending", "frozen"], required: true }, // الدلو المتأثر
  type: {
    type: String,
    enum: [
      "deposit",          // شحن محفظة عميل بعد تأكيد دفع حقيقي
      "payment",          // دفع قيمة طلب من محفظة العميل
      "refund",           // استرداد إلى محفظة العميل
      "reversal",         // عكس مالي موثق لعملية سابقة (إلغاء/تصحيح خطأ)
      "adjustment",       // تعديل إداري موثق (الطريقة الوحيدة لتغيير رصيد يدويًا)
      "earnings_hold",    // تجميع مستحقات (معمل/منصة) لحين اكتمال الخدمة
      "earnings_release", // تحرير مستحقات إلى الرصيد المتاح
      "withdrawal_hold",  // تجميد مبلغ طلب سحب
      "withdrawal_payout", // صرف سحب فعلي بعد التحويل
      "withdrawal_reject" // إرجاع سحب مرفوض إلى الرصيد المتاح
    ],
    required: true, index: true
  },
  amountPiast: { type: Number, required: true, min: 1 },    // القروش — عدد صحيح موجب دائمًا
  currency: { type: String, default: "EGP" },
  balanceBefore: { type: Number, required: true, min: 0 },   // رصيد الدلو قبل العملية (قروش)
  balanceAfter: { type: Number, required: true, min: 0 },    // رصيد الدلو بعد العملية (قروش)
  relatedOrder: { type: mongoose.Schema.Types.ObjectId, ref: "LabOrder", default: null, index: true },
  relatedPayment: { type: mongoose.Schema.Types.ObjectId, ref: "Payment", default: null },
  relatedDeposit: { type: mongoose.Schema.Types.ObjectId, ref: "DepositRequest", default: null },
  relatedWithdrawal: { type: mongoose.Schema.Types.ObjectId, ref: "WithdrawalRequest", default: null },
  description: { type: String, default: "", maxlength: 500 },
  createdBy: {
    id: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    name: { type: String, default: "" },
    role: { type: String, default: "" }
  },
  metadata: { type: mongoose.Schema.Types.Mixed, default: null }
}, { timestamps: true, versionKey: false });

schema.index({ walletId: 1, createdAt: -1 });
schema.index({ ownerKey: 1, createdAt: -1 });
// فهرس جزئي فريد: مفتاح منع التكرار فريد عندما يكون نصًا — القيم null (سجلات العكس الاضطراري) خارج الفهرس.
schema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });

/* ===== حماية على مستوى النموذج: السجل إلحاقي فقط — لا تعديل ولا حذف ===== */
const BLOCK_MSG = "دفتر المعاملات المالية سجل إلحاقي (Append-Only) — لا يمكن تعديل أو حذف أي حركة؛ التصحيح يكون بحركة عكس موثقة";
const blockMutation = function (next) {
  const err = new Error(BLOCK_MSG); err.status = 409;
  if (typeof next === "function") return next(err);
  throw err;
};
schema.pre("updateOne", { document: false, query: true }, blockMutation);
schema.pre("updateMany", { document: false, query: true }, blockMutation);
schema.pre("findOneAndUpdate", { document: false, query: true }, blockMutation);
schema.pre("deleteOne", { document: false, query: true }, blockMutation);
schema.pre("findOneAndDelete", { document: false, query: true }, blockMutation);
schema.pre("deleteMany", { document: false, query: true }, blockMutation);
// حجب الحفظ المباشر على مستندات موجودة (doc.save بعد التعديل)
// ملاحظة توافق mongoose 9: داخل create([...]) قد لا يُمرر next للـhook —
// نرمي الخطأ مباشرة في هذه الحالة (نفس دلالات next(err) في v8 وv9).
schema.pre("save", { document: true, query: false }, function (next) {
  if (!this.isNew) {
    const err = new Error(BLOCK_MSG); err.status = 409;
    if (typeof next === "function") return next(err);
    throw err;
  }
  if (typeof next === "function") next();
});

export default mongoose.model("WalletTransaction", schema);

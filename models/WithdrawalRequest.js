import mongoose from "mongoose";

/**
 * طلب سحب مستحقات (معمل/طبيب):
 * - الطلب يجمد المبلغ من الرصيد المتاح فورًا (متاح ← مجمد) — لا يمكن طلب نفس المبلغ مرتين.
 * - القبول يتطلب مرجع تحويل حقيقي transferRef — لا يُعد الطلب مدفوعًا قبل تنفيذ التحويل فعليًا.
 * - الرفض يوثق سببه ويعيد المبلغ إلى الرصيد المتاح.
 */
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  role: { type: String, enum: ["patient", "laboratory", "doctor"], required: true, index: true },
  amountPiast: { type: Number, required: true, min: 100 }, // 1 جنيه حد أدنى
  currency: { type: String, default: "EGP" },
  method: { type: String, enum: ["bank_transfer", "cash_office", "other"], default: "bank_transfer" },
  destination: { type: String, required: true, maxlength: 300 }, // بيانات الاستلام التي يدخلها صاحب الحساب
  status: { type: String, enum: ["requested", "rejected", "paid"], default: "requested", index: true },
  holdTxn: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction", default: null },
  payoutTxn: { type: mongoose.Schema.Types.ObjectId, ref: "WalletTransaction", default: null },
  rejectionReason: { type: String, default: "", maxlength: 500 },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  reviewedAt: { type: Date, default: null },
  transferRef: { type: String, default: "", maxlength: 200, index: true }, // مرجع التحويل الفعلي
  paidAt: { type: Date, default: null }
}, { timestamps: true });

export default mongoose.model("WithdrawalRequest", schema);

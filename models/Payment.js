import mongoose from "mongoose";

// سجل دفع حقيقي مرتبط بطلب واحد فقط (فهرس فريد يمنع احتساب الدفع/العمولة مرتين).
// الدفع إما مسجل فعليًا عند الحضور (نقدًا/تحويلًا) أو مدفوع مسبقًا من محفظة العميل.
// لا توجد بوابة دفع إلكتروني مزيفة — رصيد المحفظة لا يُضاف إلا بعد تأكيد مالي حقيقي.
const schema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: "LabOrder", required: true, unique: true, index: true },
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, default: "EGP" },
  method: { type: String, enum: ["cash_at_lab", "bank_transfer", "card", "wallet", "other"], default: "cash_at_lab" },
  status: { type: String, enum: ["confirmed", "refunded"], default: "confirmed" },
  invoiceNo: { type: String, default: "" },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  note: { type: String, default: "", maxlength: 500 },
  refundedAt: { type: Date, default: null },
  refundedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  refundNote: { type: String, default: "", maxlength: 500 }
}, { timestamps: true });

// رقم الفاتورة فريد بين الدفعات الصادرة (العدّاد الذري يولده — الفهرس يفرض التفرد)
schema.index({ invoiceNo: 1 }, { unique: true, partialFilterExpression: { invoiceNo: { $type: "string", $gt: "" } } });

export default mongoose.model("Payment", schema);

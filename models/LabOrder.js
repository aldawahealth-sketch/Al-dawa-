import mongoose from "mongoose";

// طلب حجز باقة — وحدة تشغيل مستقلة مترابطة بالكامل:
// العميل صاحب الحجز + المستفيد الذي تُجرى له التحاليل + الباقة + المعمل + الموعد
// + الطبيب المسؤول عن المراجعة + الحالة + اللقطة المالية + النتيجة + سجل الأحداث.
const eventSchema = new mongoose.Schema({
  type: { type: String, required: true },          // نوع الحدث (created/confirmed/attended/...)
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  actorRole: { type: String, default: "" },
  from: { type: String, default: "" },             // الحالة السابقة
  to: { type: String, default: "" },               // الحالة الجديدة
  note: { type: String, default: "", maxlength: 500 }, // سبب التغيير (إلزامي للتدخل الإداري)
  at: { type: Date, default: Date.now }
}, { _id: true });

const schema = new mongoose.Schema({
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  laboratoryId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  planId: { type: mongoose.Schema.Types.ObjectId, ref: "Plan", required: true },
  slotId: { type: mongoose.Schema.Types.ObjectId, ref: "LabSlot", required: true },
  // الطبيب المسؤول عن مراجعة هذا الطلب تحديدًا (لا يعتمد فقط على doctorId بحساب العميل)
  doctorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
  // المستفيد الذي ستُجرى له التحاليل — null = صاحب الحساب نفسه
  beneficiaryId: { type: mongoose.Schema.Types.ObjectId, ref: "Beneficiary", default: null, index: true },
  // لقطة ثابتة من الباقة وقت الطلب حتى لا يتغير معنى الطلب عند تعديل الباقة لاحقًا
  planSnapshot: {
    name: { type: String, default: "" },
    price: { type: Number, default: 0 },
    durationDays: { type: Number, default: 0 }
  },
  // اللقطة المالية تُحسب مرة واحدة عند الإنشاء — تمنع احتساب العمولة مرتين أو تغير الطلبات القديمة
  financial: {
    price: { type: Number, default: 0 },           // سعر الباقة للعميل
    labCost: { type: Number, default: 0 },         // تكلفة التحاليل على المعمل
    doctorFee: { type: Number, default: 0 },      // أتعاب الطبيب
    commissionRate: { type: Number, default: 0 },  // نسبة عمولة المنصة (0.125 = 12.5%)
    commissionAmount: { type: Number, default: 0 }, // قيمة العمولة بالجنيه
    labNet: { type: Number, default: 0 },           // مستحقات المعمل = السعر - العمولة - أتعاب الطبيب
    doctorNet: { type: Number, default: 0 },       // أتعاب الطبيب
    platformNet: { type: Number, default: 0 },     // صافي المنصة = العمولة
    currency: { type: String, default: "EGP" }
  },
  paymentStatus: { type: String, enum: ["unpaid", "paid_at_attendance", "paid_by_wallet", "refunded", "waived"], default: "unpaid", index: true },
  invoiceNo: { type: String, default: "" },
  beneficiaryName: { type: String, required: true, trim: true, maxlength: 120 }, // نسخة نصية للتوافق التاريخي
  beneficiaryAge: { type: Number, default: null, min: 0, max: 120 },
  beneficiaryGender: { type: String, enum: ["", "male", "female", "other"], default: "" },
  patientNote: { type: String, default: "", maxlength: 1000 },
  labNote: { type: String, default: "", maxlength: 1000 },
  // pending → confirmed → attended → completed | reschedule_requested → rescheduled | no_show | rejected | cancelled
  status: {
    type: String,
    enum: ["pending", "confirmed", "attended", "results_uploaded", "completed", "reschedule_requested", "rescheduled", "no_show", "rejected", "cancelled"],
    default: "pending", index: true
  },
  resultId: { type: mongoose.Schema.Types.ObjectId, ref: "TestResult", default: null },
  cancelledBy: { type: String, enum: ["", "patient", "laboratory", "admin"], default: "" },
  // أسباب موثقة
  rejectReason: { type: String, default: "", maxlength: 500 },
  noShowReason: { type: String, default: "", maxlength: 500 },
  cancelReason: { type: String, default: "", maxlength: 500 },
  // طلب إعادة الجدولة من العميل
  rescheduleRequestedSlotId: { type: mongoose.Schema.Types.ObjectId, ref: "LabSlot", default: null },
  rescheduleReason: { type: String, default: "", maxlength: 500 },
  rescheduleNote: { type: String, default: "", maxlength: 500 },
  // سجل الأحداث والتغييرات الزمني — لا يُحذف
  events: { type: [eventSchema], default: [] }
}, { timestamps: true, optimisticConcurrency: true }); // لا يُحفظ طلب تغيّر منذ قراءته

schema.index({ status: 1, createdAt: -1 });
schema.index({ laboratoryId: 1, status: 1 });
schema.index({ doctorId: 1, status: 1 });
schema.index({ slotId: 1, status: 1 });

export default mongoose.model("LabOrder", schema);

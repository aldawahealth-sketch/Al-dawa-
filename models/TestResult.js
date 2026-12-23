import mongoose from "mongoose";

const schema = new mongoose.Schema({
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  laboratoryId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  // المستفيد الذي أُجري له التحليل — null = صاحب الحساب نفسه (منع اختلاط ملفات الأسرة)
  beneficiaryId: { type: mongoose.Schema.Types.ObjectId, ref: "Beneficiary", default: null, index: true },
  // الطلب المرتبط (إن رُفعت ضمن دورة الحجز)
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: "LabOrder", default: null, index: true },
  testName: { type: String, required: true, trim: true },
  notes: { type: String, default: "", maxlength: 2000 },
  testValues: [{
    name: { type: String, required: true, trim: true, maxlength: 100 },
    value: { type: Number, required: true },
    unit: { type: String, default: "", maxlength: 30 },
    referenceMin: { type: Number, default: null },
    referenceMax: { type: Number, default: null },
    flag: { type: String, enum: ["normal", "low", "high", "critical"], default: "normal" },
    explanation: { type: String, default: "", maxlength: 500 }
  }],
  fileName: { type: String, required: true },
  storedName: { type: String, required: true },
  mimeType: { type: String, required: true },
  uploadDurationMs: { type: Number, default: 0, min: 0 },
  // حالات التقرير: متاح — طلب تصحيح قيد المراجعة — تمت معالجة التصحيح — تم إغلاق الطلب
  status: { type: String, enum: ["available", "correction_requested", "resolved", "rejected"], default: "available", index: true },
  // دورة المراجعة الطبية — رفع PDF لا يعني اكتمالًا طبيًا
  reviewStatus: {
    type: String,
    enum: ["pending_review", "under_review", "review_completed", "sent_to_patient", "followup_required", "reopened_for_correction"],
    default: "pending_review", index: true
  },
  critical: { type: Boolean, default: false },
  openedAt: { type: Date, default: null },
  correctionNote: { type: String, default: "", maxlength: 1000 },
  correctionResponse: { type: String, default: "", maxlength: 1000 },
  correctionResolvedAt: { type: Date, default: null },
  // سجل الإصدارات: عند استبدال الملف بموجب طلب تصحيح يُحفظ الإصدار القديم هنا — لا يُحذف أي تقرير
  versions: [{
    fileName: { type: String, default: "" },
    storedName: { type: String, default: "" },
    mimeType: { type: String, default: "" },
    uploadedAt: { type: Date, default: Date.now },
    reason: { type: String, default: "", maxlength: 500 }
  }]
}, { timestamps: true });

schema.index({ patientId: 1, createdAt: -1 });
schema.index({ laboratoryId: 1, createdAt: -1 });

export default mongoose.model("TestResult", schema);

import mongoose from "mongoose";

// المراجعة الطبية للنتيجة — يكتبها الطبيب المعني ويعتمدها ويرسلها للعميل.
// المعمل لا يستطيع لمس هذا السجل إطلاقًا، والطبيب لا يستطيع تعديل ملف المعمل الأصلي.
// عند إعادة فتح المراجعة بعد تصحيح: يُحفظ الإصدار السابق في versions ولا يُحذف.
const schema = new mongoose.Schema({
  resultId: { type: mongoose.Schema.Types.ObjectId, ref: "TestResult", required: true, index: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: "LabOrder", default: null, index: true },
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  // null = المستفيد هو صاحب الحساب نفسه
  beneficiaryId: { type: mongoose.Schema.Types.ObjectId, ref: "Beneficiary", default: null, index: true },
  doctorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  // draft = مسودة لم تُرسل بعد | sent = معتمدة وأُرسلت للعميل ولا تُعدل
  status: { type: String, enum: ["draft", "sent"], default: "draft" },
  note: { type: String, default: "", maxlength: 3000 },          // الملاحظات الطبية
  recommendations: { type: String, default: "", maxlength: 2000 }, // التوصيات
  followUpPlan: { type: String, default: "", maxlength: 2000 },   // خطة المتابعة
  followUpDate: { type: Date, default: null },                     // موعد المتابعة
  version: { type: Number, default: 1 },
  sentAt: { type: Date, default: null },
  // الإصدارات السابقة بعد إعادة الفتح — تُحفظ ولا تُحذف
  versions: [{
    note: { type: String, default: "" },
    recommendations: { type: String, default: "" },
    followUpPlan: { type: String, default: "" },
    followUpDate: { type: Date, default: null },
    version: { type: Number, default: 1 },
    sentAt: { type: Date, default: null },
    replacedAt: { type: Date, default: Date.now },
    replacedReason: { type: String, default: "", maxlength: 500 }
  }]
}, { timestamps: true });

export default mongoose.model("MedicalReview", schema);

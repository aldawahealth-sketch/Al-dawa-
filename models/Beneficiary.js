import mongoose from "mongoose";

// مستفيد من حساب العميل (أحد أفراد الأسرة) — ملف صحي مستقل لكل مستفيد.
// صاحب الحساب نفسه يُمثَّل بـ beneficiaryId = null على الطلبات والنتائج (توافقًا مع البيانات القديمة)،
// أما أفراد الأسرة فلهم سجلات مستقلة تمنع اختلاط الملفات والنتائج.
const schema = new mongoose.Schema({
  patientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  // صلة القرابة بصاحب الحساب المسؤول عن إدارة الملف
  relation: { type: String, enum: ["father", "mother", "son", "daughter", "husband", "wife", "other"], required: true },
  age: { type: Number, default: null, min: 0, max: 120 },
  gender: { type: String, enum: ["", "male", "female", "other"], default: "" },
  nationalIdLast4: { type: String, default: "", maxlength: 4 }, // للتحقق قبل الفحص دون تخزين رقم كامل
  // الملف الصحي المستقل لكل مستفيد
  bloodType: { type: String, enum: ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"], default: "" },
  chronicDiseases: { type: String, default: "", maxlength: 1000 },
  allergies: { type: String, default: "", maxlength: 1000 },
  currentMedications: { type: String, default: "", maxlength: 1000 },
  familyHistory: { type: String, default: "", maxlength: 1000 },
  // القُصّر: تُدار بياناتهم من صاحب الحساب المسؤول (الوصي) وفق سياسة المنصة
  isMinor: { type: Boolean, default: false },
  active: { type: Boolean, default: true }
}, { timestamps: true });

// منع تكرار نفس اسم المستفيد لنفس صاحب الحساب
schema.index({ patientId: 1, name: 1 }, { unique: true });

export default mongoose.model("Beneficiary", schema);

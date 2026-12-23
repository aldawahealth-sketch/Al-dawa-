import mongoose from 'mongoose';

// باقة فحوصات — تعريف تجاري قابل للتشغيل:
// التحاليل المتضمنة + التكاليف + أتعاب الطبيب + السعر للعميل + عمولة المنصة + صلاحية العرض
// + المعامل التي تقدم الباقة (فارغ = كل المعامل النشطة).
const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  description: { type: String, default: '', maxlength: 1000 },
  price: { type: Number, default: 0, min: 0 },          // سعر الباقة للعميل
  durationDays: { type: Number, default: 30, min: 1 },
  features: { type: [String], default: [] },
  analyses: { type: [String], default: [] },             // التحاليل المتضمنة داخل الباقة
  labCost: { type: Number, default: 0, min: 0 },         // تكلفة التحاليل على المعمل
  doctorFee: { type: Number, default: 0, min: 0 },      // أتعاب الطبيب عن المراجعة
  commissionRate: { type: Number, default: null, min: 0, max: 0.9 }, // null = استخدام نسبة الإعدادات العامة
  validUntil: { type: Date, default: null },             // مدة صلاحية العرض (بعد ذلك لا تُحجز)
  laboratoryIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: [] }, // معامل تقدمها
  active: { type: Boolean, default: true },
  // اعتماد الطبيب: باقات الإدارة تبدأ pending ولا تُنشر قبل الموافقة
  approvalStatus: { type: String, enum: ['approved', 'pending', 'changes_requested'], default: 'approved' },
  reviewerDoctorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reviewNote: { type: String, default: '', maxlength: 500 }
}, { timestamps: true });

export default mongoose.model('Plan', schema);

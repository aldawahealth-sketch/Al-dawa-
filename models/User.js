import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, select: false },
  role: { type: String, enum: ["patient", "admin", "doctor", "laboratory"], required: true },
  phone: { type: String, default: "" },
  age: { type: Number, min: 0, max: 120 },
  gender: { type: String, enum: ["", "male", "female", "other"], default: "" },
  doctorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  caseStatus: { type: String, enum: ["new", "urgent", "review", "followup", "completed"], default: "new" },
  mustChangePassword: { type: Boolean, default: false },
  active: { type: Boolean, default: true },
  // التخصص والبيانات المهنية للأطباء
  specialty: { type: String, default: "", maxlength: 120 },
  // إبطال الجلسات القديمة عند تغيير كلمة المرور (إدارة آمنة للـJWT)
  tokenVersion: { type: Number, default: 0 },
  // ===== تأكيد البريد الإلكتروني (عند التسجيل) =====
  emailVerified: { type: Boolean, default: false },
  emailVerifyTokenHash: { type: String, default: null, select: false }, // SHA-256 للرمز (لا يُخزن صريحًا)
  emailVerifyExpires: { type: Date, default: null },
  // ===== استعادة كلمة المرور =====
  resetTokenHash: { type: String, default: null, select: false }, // SHA-256 للرمز (لا يُخزن صريحًا)
  resetExpires: { type: Date, default: null },
  // ===== التحقق بخطوتين (TOTP) لحسابات الإدارة =====
  twoFactorEnabled: { type: Boolean, default: false },
  twoFactorSecret: { type: String, default: null, select: false }, // مشفر AES-256-GCM
  twoFactorRecovery: { type: [String], default: [], select: false }, // مُجزأ SHA-256، لمرة واحدة
  // الملف الصحي — بيانات اختيارية يدخلها العميل بنفسه ويطّلع عليها الطبيب المعيّن فقط
  bloodType: { type: String, enum: ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"], default: "" },
  chronicDiseases: { type: String, default: "", maxlength: 1000 },
  allergies: { type: String, default: "", maxlength: 1000 },
  currentMedications: { type: String, default: "", maxlength: 1000 }
}, { timestamps: true });

// منع تكرار الموبايل على مستوى قاعدة البيانات (الحقل الفارغ مستثنى)
userSchema.index({ phone: 1 }, { unique: true, partialFilterExpression: { phone: { $gt: "" } } });

export default mongoose.model("User", userSchema);

import mongoose from "mongoose";

// إعدادات النظام المالي — مستند واحد فقط (Singleton).
// نسبة عمولة المنصة الافتراضية 12.5% وتُطبق على الطلبات الجديدة فقط؛ كل طلب يحفظ لقطته المالية وقت إنشائه.
// paymentChannels: قنوات الدفع اليدوي المعروضة للعميل في صفحة المحفظة
// (فودافون كاش / إنستاباي / الحساب البنكي) — يملؤها الأدمن من الإعدادات بالبيانات الحقيقية،
// لا توجد أي قيم افتراضية وهمية: القناة تظهر للعميل فقط إذا كان حقل الرقم/الحساب مملوءًا.
const channelSchema = new mongoose.Schema({
  key: { type: String, required: true, enum: ["vodafone_cash", "instapay", "bank_account"], default: "vodafone_cash" },
  label: { type: String, default: "", maxlength: 60 },      // اسم معروض (اختياري — الاسم الافتراضي حسب النوع)
  number: { type: String, default: "", maxlength: 120 },    // رقم المحفظة / معرف إنستاباي / رقم الحساب IBAN
  accountName: { type: String, default: "", maxlength: 120 }, // اسم صاحب الحساب
  bankName: { type: String, default: "", maxlength: 120 },  // للتحويل البنكي (اختياري للمحافظ الإلكترونية)
  instructions: { type: String, default: "", maxlength: 500 }, // ملاحظات إضافية (رسوم التحويل مثلًا)
  active: { type: Boolean, default: false }
}, { _id: false });

const schema = new mongoose.Schema({
  key: { type: String, default: "main", unique: true },
  commissionRate: { type: Number, default: 0.125, min: 0, max: 0.9 },
  currency: { type: String, default: "EGP" },
  payAtAttendance: { type: Boolean, default: true },
  // قنوات استلام الشحن اليدوي — يضبطها الأدمن من الإعدادات المالية (بلا قيم وهمية)
  paymentChannels: { type: [channelSchema], default: () => [
    { key: "vodafone_cash", active: false },
    { key: "instapay", active: false },
    { key: "bank_account", active: false }
  ] },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  history: [{
    commissionRate: { type: Number },
    changedAt: { type: Date, default: Date.now },
    changedBy: { type: String, default: "" }
  }]
}, { timestamps: true });

/** قنوات الدفع المسموح عرضها للعميل: المفعّلة فقط والمملوءة الرقم فعليًا */
export function visibleChannels(settings) {
  return (settings.paymentChannels || [])
    .filter(c => c.active && String(c.number || "").trim())
    .map(c => ({
      key: c.key,
      label: c.label?.trim() || ({ vodafone_cash: "فودافون كاش", instapay: "إنستاباي", bank_account: "تحويل بنكي" })[c.key],
      number: String(c.number).trim(),
      accountName: c.accountName?.trim() || "",
      bankName: c.bankName?.trim() || "",
      instructions: c.instructions?.trim() || ""
    }));
}

export async function getFinancialSettings() {
  let doc = await mongoose.model("FinancialSettings").findOne({ key: "main" });
  if (!doc) doc = await mongoose.model("FinancialSettings").create({ key: "main" });
  return doc;
}

export default mongoose.model("FinancialSettings", schema);

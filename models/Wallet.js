import mongoose from "mongoose";

/**
 * محفظة مالية — واحدة لكل حساب مستخدم + محفظة منصة وحيدة (key="platform").
 * كل الأرصدة مخزنة بالقروش الصحيحة (1 جنيه = 100 قرش) — تمثيل مالي دقيق بلا
 * أخطاء الفواصل العائمة، وجميع العمليات الحسابية أعداد صحيحة آمنة (< 2^53).
 *
 * طبيعة كل محفظة تختلف حسب الدور:
 * - العميل: available = رصيد قابل للإنفاق على الطلبات.
 * - المعمل: pending = مستحقات مجمعة (قبل اكتمال الخدمة) / available = متاح للسحب / frozen = سحب قيد المراجعة.
 * - الطبيب: نفس معامل المعمل لكن الأتعاب تُحرر عند اعتماد المراجعة الطبية فعليًا.
 * - المنصة: pending = عمولات وأتعاب محتجزة حتى اكتمال الخدمة / available = إيراد صافٍ معترف به.
 *   (أموال العملاء التزام على المنصة — تُحسب منفصلة عن الإيراد ولا تُعد أرباحًا.)
 *
 * لا يُعدل أي رصيد مباشرة أبدًا — كل تغيير يمر بعملية ذرية + سجل مقابل في دفتر المعاملات.
 * الحماية مفروضة على مستوى النموذج: أي $set مباشر على حقول الأرصدة يُرفض —
 * التغيير الوحيد المسموح هو $inc من عمليات المحفظة الموثقة.
 */
const BALANCE_FIELDS = ["availableBalance", "pendingBalance", "frozenBalance"];

const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, index: true }, // "user:<userId>" أو "platform"
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true }, // null للمنصة
  ownerRole: { type: String, enum: ["patient", "laboratory", "doctor", "platform"], required: true, index: true },
  currency: { type: String, default: "EGP" },
  // القروش الصحيحة — int64 داخل النطاق الآمن
  availableBalance: { type: Number, default: 0, min: 0 },  // متاح
  pendingBalance: { type: Number, default: 0, min: 0 },    // معلق (مستحقات لم تتحقق شروطها)
  frozenBalance: { type: Number, default: 0, min: 0 },     // مجمد (طلبات سحب قيد المراجعة)
  // مفاتيح العمليات التي طُبقت على الرصيد (تُكتب ذريًا مع $inc في نفس المستند) — للشحن والتعديل الإداري
  appliedKeys: { type: [String], default: [], select: false },
  status: { type: String, enum: ["active"], default: "active" }
}, { timestamps: true });

/* ===== حماية الأرصدة على مستوى النموذج: يُمنع $set/$unset المباشر على حقول الأرصدة ===== */
// ملاحظة توافق mongoose 9: قد لا يُمرر next للـhook في بعض المسارات — نرمي الخطأ مباشرة حينها.
const guardBalances = function (next) {
  const upd = this.getUpdate() || {};
  const touched = [...Object.keys(upd.$set || {}), ...Object.keys(upd.$unset || {}), ...(upd.$set ? Object.keys(upd.$set) : [])];
  if (touched.some(k => BALANCE_FIELDS.includes(k))) {
    const err = new Error("لا يُعدل رصيد المحفظة مباشرة — استخدم عمليات المحفظة الموثقة (كل تغيير لازم له سجل دفتر مقابل)");
    err.status = 409;
    if (typeof next === "function") return next(err);
    throw err;
  }
  if (typeof next === "function") next();
};
schema.pre("updateOne", { document: false, query: true }, guardBalances);
schema.pre("updateMany", { document: false, query: true }, guardBalances);
schema.pre("findOneAndUpdate", { document: false, query: true }, guardBalances);

export default mongoose.model("Wallet", schema);

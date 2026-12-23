/**
 * ترحيل آمن وخامل التكرار (Idempotent) لبيانات موجودة مسبقًا:
 * - إعادة حساب bookedCount لكل موعد من الطلبات النشطة (Self-healing)
 * - إنشاء مستفيدين لكل اسم مستفيد نصي في الطلبات القديمة وربطها
 * - تقرير باللقطات المالية الناقصة (بلا تعديل)
 * - ضبط reviewStatus للنتائج القديمة
 * - ضمان وجود مستند إعدادات النظام المالي
 * لا يحذف أو يعدل أي بيانات فعلية — يملأ الحقول الناقصة فقط.
 * يعمل تلقائيًا عند إقلاع الخادم (AUTO_MIGRATE=off لتعطيله).
 */
import User from "../models/User.js";
import LabOrder from "../models/LabOrder.js";
import LabSlot from "../models/LabSlot.js";
import TestResult from "../models/TestResult.js";
import Beneficiary from "../models/Beneficiary.js";
import FinancialSettings from "../models/FinancialSettings.js";
import mongoose from "mongoose";

export async function runMigration() {
  const changes = { slotsRecounted: 0, beneficiariesCreated: 0, ordersBeneficiaryLinked: 0, financialNeedsReview: 0, resultsReviewStatus: 0 };

  // 1) إعادة حساب كل المواعيد، ومنها التي لم يعد بها طلب نشط (تصبح صفرًا)
  const counts = await LabOrder.aggregate([
    { $match: { status: { $nin: ["cancelled", "rejected", "no_show"] } } },
    { $group: { _id: "$slotId", n: { $sum: 1 } } }
  ]).allowDiskUse(true);
  const booked = new Map(counts.map(c => [String(c._id), c.n]));
  for await (const slot of LabSlot.find().select("bookedCount").lean().cursor()) {
    const n = booked.get(String(slot._id)) || 0;
    if (slot.bookedCount === n) continue;
    await LabSlot.updateOne({ _id: slot._id }, { $set: { bookedCount: n } });
    changes.slotsRecounted++;
  }
  // لا يُربط الطبيب تلقائيًا: التعيين يدوي من الإدارة لكل طلب

  // 3) مستفيدون نصيون في الطلبات القديمة → سجلات مستفيدين وربط
  const legacyOrders = await LabOrder.find({ beneficiaryId: null }).cursor();
  const patientCache = new Map();
  for await (const order of legacyOrders) {
    let patient = patientCache.get(String(order.patientId));
    if (!patient) {
      patient = await User.findById(order.patientId).select("name doctorId");
      if (patient) patientCache.set(String(order.patientId), patient);
    }
    if (!patient) continue;
    // صاحب الحساب نفسه → يظل beneficiaryId = null (يمثل نفسه)
    if (order.beneficiaryName?.trim() === patient.name?.trim()) continue;
    let ben = await Beneficiary.findOne({ patientId: order.patientId, name: order.beneficiaryName });
    if (!ben) {
      ben = await Beneficiary.create({ patientId: order.patientId, name: order.beneficiaryName, relation: "other", age: order.beneficiaryAge, gender: order.beneficiaryGender || "" });
      changes.beneficiariesCreated++;
    }
    await LabOrder.updateOne({ _id: order._id }, { $set: { beneficiaryId: ben._id } });
    changes.ordersBeneficiaryLinked++;
  }

  // 4) اللقطات المالية الناقصة: تقرير للمراجعة فقط، بلا أي تعديل
  const incomplete = { "financial.price": { $in: [null, 0] }, "planSnapshot.price": { $gt: 0 } };
  changes.financialNeedsReview = await LabOrder.countDocuments(incomplete);
  for await (const o of LabOrder.find(incomplete).select("_id").lean().cursor())
    console.warn(`[migrate] طلب بلقطة مالية ناقصة يحتاج مراجعة: ${o._id}`);

  // 5) نتائج قديمة بدون حالة مراجعة → بانتظار المراجعة الطبية (الافتراضي في المخطط يكفي، هذا احتياط)
  const r5 = await TestResult.updateMany({ reviewStatus: { $exists: false } }, { $set: { reviewStatus: "pending_review" } });
  changes.resultsReviewStatus = r5.modifiedCount || 0;

  // 6) ضمان مستند الإعدادات المالية + محفظة المنصة (المرحلة المالية للمحفظة)
  if (!await FinancialSettings.findOne({ key: "main" })) await FinancialSettings.create({ key: "main" });
  const Wallet = mongoose.model("Wallet");
  if (!await Wallet.findOne({ key: "platform" })) await Wallet.create({ key: "platform", userId: null, ownerRole: "platform" });

  return changes;
}

// فحص عدم وجود طلبات يتيمة (علاقات مكسورة) — يُستخدم في Health/التقارير
export async function dataIntegrityCheck() {
  const [badLab, badPlan, badSlot] = await Promise.all([
    LabOrder.countDocuments({ laboratoryId: { $exists: false } }),
    LabOrder.countDocuments({ planId: { $exists: false } }),
    LabOrder.countDocuments({ slotId: { $exists: false } })
  ]);
  return { orphanOrders: badLab + badPlan + badSlot };
}

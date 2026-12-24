import User from "../models/User.js";
import Beneficiary from "../models/Beneficiary.js";
import LabOrder from "../models/LabOrder.js";
import TestResult from "../models/TestResult.js";
import MedicalReview from "../models/MedicalReview.js";
import MedicalNote from "../models/MedicalNote.js";
import LabSlot from "../models/LabSlot.js";
import { writeAudit } from "../utils/audit.js";

const RELATION_LABELS = { father: "الأب", mother: "الأم", son: "ابن", daughter: "ابنة", husband: "الزوج", wife: "الزوجة", other: "آخر" };

const selfRecord = (user) => ({
  _id: "self", patientId: user._id, name: user.name, relation: "self", relationLabel: "صاحب الحساب (نفسي)",
  age: user.age, gender: user.gender, bloodType: user.bloodType, chronicDiseases: user.chronicDiseases,
  allergies: user.allergies, currentMedications: user.currentMedications,
  familyHistory: "", isMinor: false, active: true, createdAt: user.createdAt
});

// قائمة مستفيدي الحساب: صاحب الحساب نفسه (سجل افتراضي من بياناته) + أفراد الأسرة
export async function listBeneficiaries(req, res) {
  const family = await Beneficiary.find({ patientId: req.user._id, active: true }).sort({ createdAt: 1 });
  res.json({ beneficiaries: [selfRecord(req.user), ...family.map(b => ({ ...b.toObject(), relationLabel: RELATION_LABELS[b.relation] || b.relation }))] });
}

export async function createBeneficiary(req, res) {
  try {
    const { name, relation, age, gender, bloodType, chronicDiseases, allergies, currentMedications, familyHistory, nationalIdLast4 } = req.body;
    if (!name?.trim()) return res.status(400).json({ message: "اكتب اسم المستفيد" });
    if (!Object.keys(RELATION_LABELS).includes(relation)) return res.status(400).json({ message: "اختر صلة القرابة بصاحب الحساب" });
    if (age !== undefined && age !== "" && age !== null) {
      const n = Number(age);
      if (!Number.isFinite(n) || n < 0 || n > 120) return res.status(400).json({ message: "العمر غير صحيح" });
    }
    if (await Beneficiary.findOne({ patientId: req.user._id, name: name.trim() }))
      return res.status(409).json({ message: "يوجد مستفيد بنفس الاسم على حسابك بالفعل" });
    // القاصر: دون 18 — تُدار بياناته من الوصي (صاحب الحساب) وفق سياسة المنصة
    const isMinor = age !== undefined && age !== "" && age !== null ? Number(age) < 18 : false;
    const ben = await Beneficiary.create({
      patientId: req.user._id, name: name.trim().slice(0, 120), relation,
      age: age === undefined || age === "" || age === null ? null : Number(age),
      gender: gender || "", bloodType: bloodType || "",
      chronicDiseases: String(chronicDiseases || "").slice(0, 1000),
      allergies: String(allergies || "").slice(0, 1000),
      currentMedications: String(currentMedications || "").slice(0, 1000),
      familyHistory: String(familyHistory || "").slice(0, 1000),
      nationalIdLast4: String(nationalIdLast4 || "").slice(0, 4),
      isMinor
    });
    await writeAudit(req, "beneficiary.created", "Beneficiary", ben._id, `إضافة مستفيد (${RELATION_LABELS[relation]}) باسم ${ben.name}`);
    res.status(201).json({ beneficiary: { ...ben.toObject(), relationLabel: RELATION_LABELS[ben.relation] }, message: "تمت إضافة المستفيد وإنشاء ملفه الصحي المستقل" });
  } catch (e) {
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات المستفيد" });
    if (e.code === 11000) return res.status(409).json({ message: "يوجد مستفيد بنفس الاسم على حسابك بالفعل" });
    res.status(500).json({ message: "تعذر إضافة المستفيد" });
  }
}

export async function updateBeneficiary(req, res) {
  try {
    const ben = await Beneficiary.findOne({ _id: req.params.id, patientId: req.user._id, active: true });
    if (!ben) return res.status(404).json({ message: "المستفيد غير موجود على حسابك" });
    const { name, relation, age, gender, bloodType, chronicDiseases, allergies, currentMedications, familyHistory, nationalIdLast4 } = req.body;
    if (name !== undefined) {
      if (!String(name).trim()) return res.status(400).json({ message: "الاسم مطلوب" });
      const dup = await Beneficiary.findOne({ patientId: req.user._id, name: String(name).trim(), _id: { $ne: ben._id } });
      if (dup) return res.status(409).json({ message: "يوجد مستفيد آخر بنفس الاسم" });
      ben.name = String(name).trim().slice(0, 120);
    }
    if (relation !== undefined) {
      if (!Object.keys(RELATION_LABELS).includes(relation)) return res.status(400).json({ message: "صلة القرابة غير صحيحة" });
      ben.relation = relation;
    }
    if (age !== undefined) {
      if (age === "" || age === null) ben.age = null;
      else {
        const n = Number(age);
        if (!Number.isFinite(n) || n < 0 || n > 120) return res.status(400).json({ message: "العمر غير صحيح" });
        ben.age = n;
      }
      ben.isMinor = ben.age != null && ben.age < 18;
    }
    if (gender !== undefined) ben.gender = gender;
    if (bloodType !== undefined) ben.bloodType = bloodType;
    if (chronicDiseases !== undefined) ben.chronicDiseases = String(chronicDiseases).slice(0, 1000);
    if (allergies !== undefined) ben.allergies = String(allergies).slice(0, 1000);
    if (currentMedications !== undefined) ben.currentMedications = String(currentMedications).slice(0, 1000);
    if (familyHistory !== undefined) ben.familyHistory = String(familyHistory).slice(0, 1000);
    if (nationalIdLast4 !== undefined) ben.nationalIdLast4 = String(nationalIdLast4).slice(0, 4);
    await ben.save();
    await writeAudit(req, "beneficiary.updated", "Beneficiary", ben._id, `تحديث بيانات المستفيد ${ben.name}`);
    res.json({ beneficiary: { ...ben.toObject(), relationLabel: RELATION_LABELS[ben.relation] }, message: "تم تحديث بيانات المستفيد" });
  } catch (e) {
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات المستفيد" });
    res.status(500).json({ message: "تعذر تحديث المستفيد" });
  }
}

// تعديل/إيقاف مستفيد مرتبط بطلبات: يُوقف ولا يُحذف حفاظًا على السجل التاريخي للنتائج
export async function deleteBeneficiary(req, res) {
  try {
    const ben = await Beneficiary.findOne({ _id: req.params.id, patientId: req.user._id });
    if (!ben) return res.status(404).json({ message: "المستفيد غير موجود على حسابك" });
    const linked = await LabOrder.countDocuments({ beneficiaryId: ben._id });
    if (linked > 0) {
      ben.active = false;
      await ben.save();
      await writeAudit(req, "beneficiary.deactivated", "Beneficiary", ben._id, `إيقاف مستفيد ${ben.name} — مرتبط بـ ${linked} طلب فحص فلا يُحذف`);
      return res.json({ message: `هذا المستفيد مرتبط بـ ${linked} طلب فحص سابق، لذلك تم إيقافه مع الحفاظ على سجله الصحي ونتائجه` });
    }
    const name = ben.name;
    await ben.deleteOne();
    await writeAudit(req, "beneficiary.deleted", "Beneficiary", ben._id, `حذف مستفيد ${name} (لا ارتباطات له)`);
    res.json({ message: "تم حذف المستفيد" });
  } catch { res.status(500).json({ message: "تعذر حذف المستفيد" }); }
}

/* ============ السجل الصحي الإلكتروني لكل مستفيد ============ */
// id = "self" لصاحب الحساب أو معرف المستفيد — يجمع كل شيء في سجل واحد طويل المدى.
export async function healthRecord(req, res) {
  const self = req.params.id === "self";
  let beneficiary = null;
  if (!self) {
    beneficiary = await Beneficiary.findOne({ _id: req.params.id, patientId: req.user._id });
    if (!beneficiary) return res.status(404).json({ message: "المستفيد غير موجود على حسابك" });
  }
  const benFilter = self ? { $in: [null] } : beneficiary._id; // null = صاحب الحساب
  const base = self
    ? { name: req.user.name, relationLabel: "صاحب الحساب (نفسي)", age: req.user.age, gender: req.user.gender, bloodType: req.user.bloodType, chronicDiseases: req.user.chronicDiseases, allergies: req.user.allergies, currentMedications: req.user.currentMedications, familyHistory: "", isMinor: false }
    : { ...beneficiary.toObject(), relationLabel: RELATION_LABELS[beneficiary.relation] };

  const [orders, results, notes] = await Promise.all([
    LabOrder.find({ patientId: req.user._id, beneficiaryId: self ? { $in: [null, undefined] } : beneficiary._id })
      .populate("laboratoryId", "name").populate("doctorId", "name specialty")
      .populate("slotId", "date time").select("-events").sort({ createdAt: -1 }).limit(200),
    TestResult.find({ patientId: req.user._id, beneficiaryId: self ? { $in: [null, undefined] } : beneficiary._id })
      .select("-storedName -versions.storedName").populate("laboratoryId", "name").sort({ createdAt: -1 }).limit(200),
    MedicalNote.find({ patientId: req.user._id, beneficiaryId: self ? { $in: [null, undefined] } : beneficiary._id })
      .populate("doctorId", "name specialty").sort({ createdAt: -1 }).limit(200)
  ]);
  const reviews = await MedicalReview.find({ patientId: req.user._id, beneficiaryId: self ? { $in: [null, undefined] } : beneficiary._id, status: "sent" })
    .populate("doctorId", "name specialty").sort({ sentAt: -1 }).limit(200);

  // المواعيد السابقة والقادمة من طلبات الحجز
  const today = new Date().toISOString().slice(0, 10);
  const appointments = orders.filter(o => o.slotId).map(o => ({
    orderId: o._id, date: o.slotId.date, time: o.slotId.time, plan: o.planSnapshot?.name || "",
    status: o.status, past: o.slotId.date < today
  }));
  const past = appointments.filter(a => a.past).length, upcoming = appointments.length - past;

  // تسلسل زمني موحد (طلبات + نتائج + مراجعات + ملاحظات)
  const timeline = [
    ...orders.map(o => ({ at: o.createdAt, type: "order", title: `طلب فحص: ${o.planSnapshot?.name || "باقة"}`, detail: `الحالة: ${o.status}${o.slotId ? ` — موعد ${o.slotId.date} ${o.slotId.time}` : ""}`, id: o._id })),
    ...results.map(r => ({ at: r.createdAt, type: "result", title: `نتيجة: ${r.testName}`, detail: r.critical ? "صنّفها المعمل كحرجة" : "نتيجة مرفوعة من المعمل", id: r._id })),
    ...reviews.map(v => ({ at: v.sentAt || v.createdAt, type: "review", title: `مراجعة طبية: ${v.note?.slice(0, 60) || ""}`, detail: `الدكتور ${v.doctorId?.name || ""}${v.followUpDate ? ` — متابعة بتاريخ ${new Date(v.followUpDate).toLocaleDateString("ar-EG")}` : ""}`, id: v._id })),
    ...notes.map(n => ({ at: n.createdAt, type: "note", title: `ملاحظة طبية: ${n.note?.slice(0, 60) || ""}`, detail: `الدكتور ${n.doctorId?.name || ""}`, id: n._id }))
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 100);

  res.json({
    beneficiary: base,
    stats: { orders: orders.length, results: results.length, reviews: reviews.length, notes: notes.length, pastAppointments: past, upcomingAppointments: upcoming },
    orders, results, reviews, notes, appointments, timeline
  });
}

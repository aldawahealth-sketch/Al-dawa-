import Plan from "../models/Plan.js";
import User from "../models/User.js";
import MedicalNote from "../models/MedicalNote.js";
import MedicalReview from "../models/MedicalReview.js";
import TestResult from "../models/TestResult.js";
import LabOrder from "../models/LabOrder.js";
import Beneficiary from "../models/Beneficiary.js";
import Notification from "../models/Notification.js";
import { writeAudit } from "../utils/audit.js";
import { releaseDoctorAndCommission, releaseLabEarnings } from "../utils/walletService.js";

const todayStr = () => new Date().toISOString().slice(0, 10);

// هل يحق للطبيب الوصول لهذا المريض/الطلب؟ (طبيب الطلب أو طبيب العميل المعيّن)
async function doctorOwnsPatient(doctorId, patientId) {
  const p = await User.findById(patientId).select("role doctorId");
  return p && p.role === "patient" && String(p.doctorId) === String(doctorId);
}
async function doctorOwnsOrder(doctorId, orderId) {
  const o = await LabOrder.findById(orderId).select("doctorId patientId");
  if (!o) return null;
  return (o.doctorId && String(o.doctorId) === String(doctorId)) || (await doctorOwnsPatient(doctorId, o.patientId)) ? o : null;
}

export async function patients(req, res) {
  const users = await User.find({ role: "patient", doctorId: req.user._id })
    .select("name email phone age gender specialty createdAt caseStatus").sort({ name: 1 });
  const patients = await Promise.all(users.map(async patient => {
    const [total, critical, latest, pendingReviews, upcomingFollowUps] = await Promise.all([
      TestResult.countDocuments({ patientId: patient._id }),
      TestResult.countDocuments({ patientId: patient._id, critical: true }),
      TestResult.findOne({ patientId: patient._id }).sort({ createdAt: -1 }).select("createdAt critical"),
      TestResult.countDocuments({ patientId: patient._id, reviewStatus: { $in: ["pending_review", "under_review", "review_completed", "reopened_for_correction"] } }),
      MedicalReview.countDocuments({ patientId: patient._id, doctorId: req.user._id, status: "sent", followUpDate: { $gte: todayStr() } })
    ]);
    return { ...patient.toObject(), resultCount: total, criticalCount: critical, latestResultAt: latest?.createdAt || null, hasCritical: critical > 0, pendingReviews, upcomingFollowUps };
  }));
  res.json({ patients });
}

export async function addNote(req, res) {
  try {
    const { note, followUpDate, beneficiaryId } = req.body;
    const patient = await User.findOne({ _id: req.params.patientId, role: "patient", doctorId: req.user._id });
    if (!patient) return res.status(404).json({ message: "المريض غير موجود ضمن مرضاك" });
    if (!note?.trim()) return res.status(400).json({ message: "اكتب ملاحظة المتابعة" });
    let benId = null;
    if (beneficiaryId && beneficiaryId !== "self") {
      const ben = await Beneficiary.findOne({ _id: beneficiaryId, patientId: patient._id });
      if (!ben) return res.status(404).json({ message: "المستفيد غير موجود لهذا المريض" });
      benId = ben._id;
    }
    const record = await MedicalNote.create({ patientId: patient._id, beneficiaryId: benId, doctorId: req.user._id, note: note.trim(), followUpDate: followUpDate || null });
    await Notification.create({ userId: patient._id, type: "system", title: "ملاحظة طبية جديدة", message: `أضاف ${req.user.name} ملاحظة متابعة طبية إلى ملفك الصحي${followUpDate ? ` مع موعد متابعة بتاريخ ${new Date(followUpDate).toLocaleDateString("ar-EG")}` : ""}.`, relatedOrder: null });
    await writeAudit(req, "doctor.note_added", "MedicalNote", record._id, `إضافة ملاحظة متابعة للمريض ${patient.name}`);
    res.status(201).json({ note: record, message: "تم حفظ ملاحظة المتابعة وإشعار المريض" });
  } catch (e) {
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات الملاحظة" });
    res.status(500).json({ message: "تعذر حفظ الملاحظة" });
  }
}

// ملف المريض للطبيب المعيّن فقط: بياناته الأساسية + معلوماته الصحية + التقارير + مستفيدوه
export async function patientDetails(req, res) {
  const patient = await User.findOne({ _id: req.params.patientId, role: "patient", doctorId: req.user._id })
    .select("name email phone age gender bloodType chronicDiseases allergies currentMedications caseStatus createdAt");
  if (!patient) return res.status(404).json({ message: "المريض غير موجود ضمن مرضاك" });
  const [notes, results, beneficiaries] = await Promise.all([
    MedicalNote.find({ patientId: patient._id, doctorId: req.user._id }).sort({ createdAt: -1 }),
    TestResult.find({ patientId: patient._id }).select("-storedName -versions.storedName").populate("laboratoryId", "name").sort({ createdAt: -1 }),
    Beneficiary.find({ patientId: patient._id, active: true }).sort({ createdAt: 1 })
  ]);
  res.json({ patient, notes, results, beneficiaries });
}

export async function updateCaseStatus(req, res) {
  try {
    const allowed = ["new", "urgent", "review", "followup", "completed"]; const { status } = req.body;
    if (!allowed.includes(status)) return res.status(400).json({ message: "حالة المتابعة غير صحيحة" });
    const patient = await User.findOneAndUpdate({ _id: req.params.patientId, role: "patient", doctorId: req.user._id }, { caseStatus: status }, { new: true }).select("name caseStatus");
    if (!patient) return res.status(404).json({ message: "المريض غير موجود ضمن مرضاك" });
    await writeAudit(req, "doctor.case_status_updated", "User", patient._id, `تحديث حالة المريض إلى ${status}`);
    res.json({ patient, message: "تم تحديث حالة المتابعة" });
  } catch { res.status(500).json({ message: "تعذر تحديث الحالة" }); }
}

/* ============ قائمة انتظار المراجعات الطبية (المرحلة 6) ============ */

export async function reviewQueue(req, res) {
  // نتائج مرضاي/طلباتي بانتظار المراجعة أو قيد التنفيذ أو المعاد فتحها
  const myOrders = await LabOrder.find({ doctorId: req.user._id }).select("_id");
  const orderIds = myOrders.map(o => o._id);
  const patients = await User.find({ role: "patient", doctorId: req.user._id }).select("_id");
  const patientIds = patients.map(p => p._id);
  const baseFilter = { $or: [{ patientId: { $in: patientIds } }, { orderId: { $in: orderIds } }] };

  const [pending, inProgress, reopened, completed, upcomingFollowUps, criticalPending] = await Promise.all([
    TestResult.find({ ...baseFilter, reviewStatus: "pending_review" }).populate("patientId", "name").populate("orderId", "planSnapshot beneficiaryName").sort({ critical: -1, createdAt: 1 }).limit(200),
    TestResult.find({ ...baseFilter, reviewStatus: { $in: ["under_review", "review_completed"] } }).populate("patientId", "name").sort({ createdAt: 1 }).limit(200),
    TestResult.find({ ...baseFilter, reviewStatus: "reopened_for_correction" }).populate("patientId", "name").sort({ updatedAt: -1 }).limit(200),
    MedicalReview.find({ doctorId: req.user._id, status: "sent" }).populate("patientId", "name").sort({ sentAt: -1 }).limit(200),
    MedicalReview.find({ doctorId: req.user._id, status: "sent", followUpDate: { $gte: todayStr() } }).populate("patientId", "name").sort({ followUpDate: 1 }).limit(200),
    TestResult.countDocuments({ ...baseFilter, reviewStatus: { $in: ["pending_review", "under_review", "reopened_for_correction"] }, critical: true })
  ]);
  res.json({
    stats: {
      pendingReviews: pending.length, inProgress: inProgress.length, reopened: reopened.length,
      completedReviews: completed.length, upcomingFollowUps: upcomingFollowUps.length, criticalPending
    },
    pending, inProgress, reopened, completed, upcomingFollowUps
  });
}

// فتح النتيجة للمراجعة: يتحقق الطبيب من صلاحيته ثم تتحول الحالة إلى "قيد المراجعة الطبية"
export async function startReview(req, res) {
  const result = await TestResult.findById(req.params.resultId).populate("patientId", "name role doctorId").populate("orderId");
  if (!result) return res.status(404).json({ message: "النتيجة غير موجودة" });
  const order = result.orderId;
  const allowed = (order && String(order.doctorId) === String(req.user._id)) || (result.patientId && String(result.patientId.doctorId) === String(req.user._id));
  if (!allowed) return res.status(403).json({ message: "لا تملك صلاحية مراجعة هذه النتيجة" });
  if (!["pending_review", "under_review", "reopened_for_correction", "review_completed"].includes(result.reviewStatus))
    return res.status(409).json({ message: "هذه النتيجة ليست ضمن قائمة المراجعة الحالية" });
  if (result.reviewStatus === "pending_review" || result.reviewStatus === "reopened_for_correction") {
    result.reviewStatus = "under_review";
    await result.save();
    await writeAudit(req, "review.started", "TestResult", result._id, `بدء مراجعة ${result.testName} للمريض ${result.patientId?.name}`);
  }
  // سياق المراجعة الكامل: المريض + المستفيد + التاريخ الصحي + النتائج السابقة + المراجعة الحالية
  const patient = await User.findById(result.patientId._id).select("name email phone age gender bloodType chronicDiseases allergies currentMedications caseStatus");
  let beneficiary = null;
  if (result.beneficiaryId) beneficiary = await Beneficiary.findById(result.beneficiaryId);
  const previousResults = await TestResult.find({
    patientId: result.patientId._id, beneficiaryId: result.beneficiaryId || { $in: [null, undefined] },
    _id: { $ne: result._id }
  }).select("-storedName -versions.storedName").populate("laboratoryId", "name").sort({ createdAt: -1 }).limit(50);
  const review = await MedicalReview.findOne({ resultId: result._id, doctorId: req.user._id, status: "draft" });
  const previousSent = await MedicalReview.findOne({ resultId: result._id, status: "sent" }).sort({ sentAt: -1 });
  const orderContext = order ? await LabOrder.findById(order._id).populate("slotId", "date time").populate("laboratoryId", "name") : null;
  res.json({ result: { ...result.toObject(), patientId: result.patientId._id }, patient, beneficiary, previousResults, draft: review, previousSent, order: orderContext });
}

// حفظ مسودة المراجعة (لا تصل للعميل قبل الاعتماد والإرسال)
export async function saveReviewDraft(req, res) {
  try {
    const { note, recommendations, followUpPlan, followUpDate } = req.body;
    const result = await TestResult.findById(req.params.resultId).populate("patientId", "doctorId");
    if (!result) return res.status(404).json({ message: "النتيجة غير موجودة" });
    const order = result.orderId ? await LabOrder.findById(result.orderId).select("doctorId patientId beneficiaryId") : null;
    const allowed = (order && String(order.doctorId) === String(req.user._id)) || (result.patientId && String(result.patientId.doctorId) === String(req.user._id));
    if (!allowed) return res.status(403).json({ message: "لا تملك صلاحية مراجعة هذه النتيجة" });
    if (result.reviewStatus === "sent_to_patient" || result.reviewStatus === "followup_required")
      return res.status(409).json({ message: "أُرسلت المراجعة للعميل بالفعل — استخدم طلب إعادة الفتح عند وجود تصحيح" });
    if (!String(note || "").trim()) return res.status(400).json({ message: "اكتب الملاحظات الطبية" });
    let review = await MedicalReview.findOne({ resultId: result._id, doctorId: req.user._id, status: "draft" });
    if (!review) {
      review = new MedicalReview({
        resultId: result._id, orderId: result.orderId || null, patientId: result.patientId._id,
        beneficiaryId: result.beneficiaryId || null, doctorId: req.user._id, status: "draft", version: (await MedicalReview.countDocuments({ resultId: result._id })) + 1
      });
    }
    review.note = String(note).trim().slice(0, 3000);
    review.recommendations = String(recommendations || "").slice(0, 2000);
    review.followUpPlan = String(followUpPlan || "").slice(0, 2000);
    review.followUpDate = followUpDate || null;
    await review.save();
    // المسودة الكاملة = اكتملت المراجعة الطبية (لم تُرسل بعد)
    if (result.reviewStatus !== "review_completed") { result.reviewStatus = "review_completed"; await result.save(); }
    await writeAudit(req, "review.draft_saved", "MedicalReview", review._id, `حفظ مسودة مراجعة ${result.testName}`);
    res.json({ review, message: "تم حفظ مسودة المراجعة — لم تصل للعميل بعد" });
  } catch (e) {
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات المراجعة" });
    res.status(500).json({ message: "تعذر حفظ المراجعة" });
  }
}

// اعتماد المراجعة وإرسالها للعميل — تسجل نهائيًا ولا تعدل بعد الإرسال
export async function sendReview(req, res) {
  try {
    const review = await MedicalReview.findOne({ _id: req.params.reviewId, doctorId: req.user._id, status: "draft" });
    if (!review) return res.status(404).json({ message: "المسودة غير موجودة أو أُرسلت مسبقًا" });
    if (!review.note?.trim()) return res.status(400).json({ message: "اكتب الملاحظات الطبية قبل الإرسال" });
    const result = await TestResult.findById(review.resultId).populate("patientId", "name");
    if (!result) return res.status(404).json({ message: "النتيجة غير موجودة" });
    if (["sent_to_patient", "followup_required"].includes(result.reviewStatus))
      return res.status(409).json({ message: "أُرسلت مراجعة لهذه النتيجة بالفعل" });
    if (result.status === "correction_requested") return res.status(409).json({ message: "في انتظار النتيجة المصححة من المعمل" });
    review.status = "sent";
    review.sentAt = new Date();
    await review.save();
    // حالة النتيجة: أُرسلت للعميل + متابعة مطلوبة عند وجود موعد متابعة
    result.reviewStatus = review.followUpDate ? "followup_required" : "sent_to_patient";
    await result.save();
    if (review.orderId) {
      const order = await LabOrder.findById(review.orderId);
      if (order) {
        const from = order.status;
        if (from === "results_uploaded") order.status = "completed";
        order.events.push({ type: "review_sent", actorId: req.user._id, actorRole: "doctor", from, to: order.status, note: `اعتماد المراجعة الطبية وإرسالها للعميل (إصدار ${review.version})`, at: new Date() });
        await order.save();
        // تحرير أتعاب الطبيب المراجع فعليًا + إيراد عمولة المنصة (للطلبات المدفوعة من المحفظة فقط)
        if (order.status === "completed" && order.paymentStatus === "paid_by_wallet") {
          await releaseLabEarnings({ order, actor: { id: req.user._id, name: req.user.name, role: "doctor" } })
            .catch(e => console.error("releaseLabEarnings:", e.message));
          await releaseDoctorAndCommission({ order, actor: { id: req.user._id, name: req.user.name, role: "doctor" }, doctorId: req.user._id })
            .catch(e => console.error("releaseDoctorAndCommission:", e.message));
        }
      }
    }
    await Notification.create({
      userId: review.patientId, type: "review", title: "المراجعة الطبية لنتيجتك جاهزة",
      message: `اعتمد ${req.user.name} المراجعة الطبية لتقرير ${result.testName} وأرسلها. تجدها مع التوصيات وخطة المتابعة في ملفك الصحي${review.followUpDate ? ` — موعد المتابعة المقترح: ${new Date(review.followUpDate).toLocaleDateString("ar-EG")}` : ""}.`,
      relatedResult: result._id, relatedOrder: review.orderId
    });
    await writeAudit(req, "review.sent", "MedicalReview", review._id, `اعتماد وإرسال مراجعة ${result.testName} للمريض ${result.patientId?.name} (إصدار ${review.version})`);
    res.json({ review, message: "تم اعتماد المراجعة وإرسالها للعميل" });
  } catch { res.status(500).json({ message: "تعذر إرسال المراجعة" }); }
}

// طلب توضيح أو إعادة رفع نتيجة من المعمل (من الطبيب المسؤول)
export async function requestReupload(req, res) {
  try {
    const { reason } = req.body;
    if (!String(reason || "").trim()) return res.status(400).json({ message: "اكتب سبب طلب إعادة رفع النتيجة" });
    const result = await TestResult.findById(req.params.resultId).populate("patientId", "name doctorId");
    if (!result) return res.status(404).json({ message: "النتيجة غير موجودة" });
    const order = result.orderId ? await LabOrder.findById(result.orderId).select("doctorId") : null;
    const allowed = (order && String(order.doctorId) === String(req.user._id)) || (result.patientId && String(result.patientId.doctorId) === String(req.user._id));
    if (!allowed) return res.status(403).json({ message: "لا تملك صلاحية طلب تصحيح هذه النتيجة" });
    if (result.status !== "available") return res.status(409).json({ message: "يوجد طلب تصحيح قائم لهذه النتيجة" });
    result.status = "correction_requested";
    result.correctionNote = `[طلب من الطبيب ${req.user.name}] ${String(reason).trim()}`.slice(0, 1000);
    result.reviewStatus = "reopened_for_correction";
    await result.save();
    await Notification.create({ userId: result.laboratoryId, type: "correction", title: "طلب طبيب إعادة رفع نتيجة", message: `طلب الدكتور ${req.user.name} إعادة رفع أو توضيح تقرير ${result.testName} للمريض ${result.patientId?.name}. السبب: ${String(reason).trim().slice(0, 300)}`, relatedResult: result._id });
    await Notification.create({ userId: result.patientId._id, type: "correction", title: "إعادة فتح مراجعة نتيجة", message: `طلب طبيبك إعادة رفع أو توضيح تقرير ${result.testName} من المعمل. سنخطرك فور اكتمال المراجعة.`, relatedResult: result._id });
    await writeAudit(req, "doctor.reupload_requested", "TestResult", result._id, `طلب الطبيب إعادة رفع ${result.testName}: ${reason}`);
    res.json({ message: "تم إرسال طلب إعادة الرفع إلى المعمل وستُعاد المراجعة بعد التصحيح" });
  } catch { res.status(500).json({ message: "تعذر إرسال الطلب" }); }
}

// السجل الصحي للمستفيد كما يراه الطبيب المعيّن
export async function beneficiaryRecord(req, res) {
  const patient = await User.findOne({ _id: req.params.patientId, role: "patient", doctorId: req.user._id })
    .select("name email phone age gender bloodType chronicDiseases allergies currentMedications caseStatus");
  if (!patient) return res.status(404).json({ message: "المريض غير موجود ضمن مرضاك" });
  const self = req.params.beneficiaryId === "self";
  let beneficiary = null;
  if (!self) {
    beneficiary = await Beneficiary.findOne({ _id: req.params.beneficiaryId, patientId: patient._id });
    if (!beneficiary) return res.status(404).json({ message: "المستفيد غير موجود لهذا المريض" });
  }
  const benFilter = self ? { $in: [null, undefined] } : beneficiary._id;
  const [orders, results, reviews, notes] = await Promise.all([
    LabOrder.find({ patientId: patient._id, beneficiaryId: benFilter }).populate("slotId", "date time").populate("laboratoryId", "name").select("-events").sort({ createdAt: -1 }).limit(100),
    TestResult.find({ patientId: patient._id, beneficiaryId: benFilter }).select("-storedName -versions.storedName").populate("laboratoryId", "name").sort({ createdAt: -1 }).limit(100),
    MedicalReview.find({ patientId: patient._id, beneficiaryId: benFilter, status: "sent" }).sort({ sentAt: -1 }).limit(100),
    MedicalNote.find({ patientId: patient._id, beneficiaryId: benFilter }).sort({ createdAt: -1 }).limit(100)
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const appointments = orders.filter(o => o.slotId).map(o => ({ orderId: o._id, date: o.slotId.date, time: o.slotId.time, plan: o.planSnapshot?.name || "", status: o.status, past: o.slotId.date < today }));
  const timeline = [
    ...orders.map(o => ({ at: o.createdAt, type: "order", title: `طلب فحص: ${o.planSnapshot?.name || ""}`, detail: `الحالة: ${o.status}`, id: o._id })),
    ...results.map(r => ({ at: r.createdAt, type: "result", title: `نتيجة: ${r.testName}`, detail: r.critical ? "حرجة حسب تصنيف المعمل" : "عادية", id: r._id })),
    ...reviews.map(v => ({ at: v.sentAt || v.createdAt, type: "review", title: "مراجعة طبية معتمدة", detail: `إصدار ${v.version}${v.followUpDate ? ` — متابعة ${new Date(v.followUpDate).toLocaleDateString("ar-EG")}` : ""}`, id: v._id })),
    ...notes.map(n => ({ at: n.createdAt, type: "note", title: "ملاحظة طبية", detail: n.note?.slice(0, 80), id: n._id }))
  ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 60);
  res.json({ patient, beneficiary: self ? { _id: "self", name: patient.name, relationLabel: "صاحب الحساب" } : { ...beneficiary.toObject(), relationLabel: "مستفيد" }, orders, results, reviews, notes, appointments, timeline });
}

/* اعتماد الباقات قبل نشرها */
const mine = (req) => ({ approvalStatus: "pending", reviewerDoctorId: { $in: [null, req.user._id] } });

export async function pendingPlans(req, res) {
  const plans = await Plan.find(mine(req)).populate("laboratoryIds", "name").sort({ createdAt: -1 });
  res.json({ plans });
}

export async function reviewPlan(req, res) {
  const { decision, note } = req.body;
  if (!["approve", "changes"].includes(decision)) return res.status(400).json({ message: "قرار غير صحيح" });
  if (decision === "changes" && !String(note || "").trim()) return res.status(400).json({ message: "اكتب سبب طلب التغيير" });
  const plan = await Plan.findOne({ _id: req.params.id, ...mine(req) });
  if (!plan) return res.status(404).json({ message: "الباقة غير متاحة للمراجعة" });
  if (decision === "approve" && plan.laboratoryIds.length !== 1) return res.status(409).json({ message: "يجب ربط الباقة بمعمل واحد قبل الاعتماد" });
  plan.approvalStatus = decision === "approve" ? "approved" : "changes_requested";
  plan.reviewNote = String(note || "").slice(0, 500);
  plan.reviewerDoctorId = req.user._id;
  await plan.save();
  await writeAudit(req, `plan.${decision === "approve" ? "approved" : "changes_requested"}`, "Plan", plan._id, `قرار الطبيب على الباقة ${plan.name}`);
  res.json({ message: decision === "approve" ? "تم اعتماد الباقة، ويمكن للإدارة نشرها" : "تم إرسال طلب التغيير للإدارة" });
}

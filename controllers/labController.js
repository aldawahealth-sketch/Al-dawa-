import User from "../models/User.js";
import TestResult from "../models/TestResult.js";
import Notification from "../models/Notification.js";
import Plan from "../models/Plan.js";
import LabSlot from "../models/LabSlot.js";
import LabOrder from "../models/LabOrder.js";
import Beneficiary from "../models/Beneficiary.js";
import Payment from "../models/Payment.js";
import AuditLog from "../models/AuditLog.js";
import { nextSeq } from "../models/Counter.js";
import { writeAudit } from "../utils/audit.js";
import { todayStr } from "../utils/dates.js";
import { releaseSlotSeat } from "../utils/slots.js";
import { releaseLabEarnings, autoRefundWalletOrder } from "../utils/walletService.js";
import fs from "fs";

// التحقق أن الملف PDF حقيقي (التوقيع %PDF) وليس ملفًا آخر بامتداد مزيف
function looksLikePdf(path) {
  try {
    const fd = fs.openSync(path, "r");
    const buf = Buffer.alloc(5);
    fs.readSync(fd, buf, 0, 5, 0);
    fs.closeSync(fd);
    return buf.toString("latin1") === "%PDF-";
  } catch { return false; }
}

export async function uploadResult(req, res) {
  if (!req.file) return res.status(400).json({ message: "اختر ملف النتيجة أولاً" });
  try {
    const { patientId, testName, notes, critical, beneficiaryId } = req.body;
    if (!testName?.trim()) { fs.unlinkSync(req.file.path); return res.status(400).json({ message: "اكتب اسم التحليل أو التقرير" }); }
    if (!looksLikePdf(req.file.path)) { fs.unlinkSync(req.file.path); return res.status(400).json({ message: "محتوى الملف ليس تقرير PDF صالحًا" }); }
    const patient = await User.findOne({ _id: patientId, role: "patient", active: true }).select("name doctorId");
    if (!patient) { fs.unlinkSync(req.file.path); return res.status(404).json({ message: "المريض غير موجود" }); }
    if (!(await LabOrder.exists({ patientId: patient._id, laboratoryId: req.user._id, status: { $in: ["attended", "results_uploaded", "completed"] } }))) { fs.unlinkSync(req.file.path); return res.status(403).json({ message: "لا يوجد لهذا العميل طلب سُجل حضوره لدى معملك" }); }
    // ربط اختياري بطلب حجز مكتمل الحضور: التحقق من ملكية الطلب لهذا المريض وهذا المعمل
    let order = null;
    if (req.body.orderId) {
      order = await LabOrder.findOne({ _id: req.body.orderId, patientId: patient._id, laboratoryId: req.user._id, status: "attended" });
      if (!order) { fs.unlinkSync(req.file.path); return res.status(400).json({ message: "طلب الحجز غير صالح لهذا المريض أو لم يُسجل حضوره بعد" }); }
    }
    // المستفيد الذي أُجري له التحليل: من الطلب المرتبط أو من الحقول — null = صاحب الحساب نفسه
    let benId = null;
    if (order?.beneficiaryId) benId = order.beneficiaryId;
    else if (beneficiaryId && beneficiaryId !== "self") {
      const ben = await Beneficiary.findOne({ _id: beneficiaryId, patientId: patient._id, active: true }).select("_id");
      if (!ben) { fs.unlinkSync(req.file.path); return res.status(400).json({ message: "المستفيد غير صحيح لهذا المريض" }); }
      benId = ben._id;
    }
    let testValues = [];
    try { testValues = req.body.testValues ? JSON.parse(req.body.testValues) : []; }
    catch { fs.unlinkSync(req.file.path); return res.status(400).json({ message: "بيانات قيم التحاليل غير صحيحة؛ استخدم صيغة JSON صحيحة" }); }
    if (!Array.isArray(testValues) || testValues.length > 100 || testValues.some(v => !v.name || !Number.isFinite(Number(v.value)) || (v.referenceMin != null && !Number.isFinite(Number(v.referenceMin))) || (v.referenceMax != null && !Number.isFinite(Number(v.referenceMax))) || (v.referenceMin != null && v.referenceMax != null && Number(v.referenceMin) > Number(v.referenceMax)))) {
      fs.unlinkSync(req.file.path); return res.status(400).json({ message: "راجع اسم وقيمة كل تحليل والمدى المرجعي المدخل" });
    }
    testValues = testValues.map(v => {
      const value = Number(v.value), low = v.referenceMin == null ? null : Number(v.referenceMin), high = v.referenceMax == null ? null : Number(v.referenceMax);
      const flag = v.flag || (low != null && value < low ? "low" : high != null && value > high ? "high" : "normal");
      return { ...v, value, referenceMin: low, referenceMax: high, flag, explanation: v.explanation || (flag === "low" ? "القيمة أقل من الحد الأدنى للمدى المرجعي المدخل." : flag === "high" ? "القيمة أعلى من الحد الأعلى للمدى المرجعي المدخل." : flag === "critical" ? "المعمل صنّف القيمة كحرجة؛ راجع الطبيب فورًا." : "القيمة داخل المدى المرجعي المدخل.") };
    });
    // رفع PDF لا يعني اكتمالًا طبيًا — النتيجة تدخل دورة المراجعة الطبية
    const result = await TestResult.create({
      patientId, laboratoryId: req.user._id, beneficiaryId: benId, orderId: order?._id || null,
      testName: testName.trim(), notes, testValues, critical: critical === "true",
      reviewStatus: "pending_review",
      fileName: req.file.originalname, storedName: req.file.filename, mimeType: req.file.mimetype,
      uploadDurationMs: Math.max(0, Date.now() - (req.uploadStartedAt || Date.now()))
    });
    // عند وجود طلب حجز مرتبط: إكمال الطلب وربط النتيجة به + تسجيل الحدث
    if (order) {
      order.status = "results_uploaded"; order.resultId = result._id;
      order.events.push({ type: "result_uploaded", actorId: req.user._id, actorRole: "laboratory", from: "attended", to: "results_uploaded", note: `رفع نتيجة ${result.testName}`, at: new Date() });
      await order.save();
      // المستحقات لا تتحرر هنا — تتحرر بعد إرسال الطبيب للمراجعة
      await Notification.create({ userId: patient._id, type: "order", title: "رُفعت نتيجة طلبك", message: `تم رفع نتيجة طلب حجز باقة ${order.planSnapshot?.name || ""} وأصبحت متاحة في ملفك الصحي بانتظار المراجعة الطبية.`, relatedOrder: order._id });
    }
    const patientNotice = { userId: patient._id, type: result.critical ? "critical" : "result", title: result.critical ? "تنبيه: نتيجة حرجة" : "نتيجة تحليل جديدة", message: result.critical ? `رفع المعمل تقرير ${testName} وصنّفه كحرج. راجع الطبيب فوراً، واتصل بالإسعاف 123 عند وجود أعراض طارئة.` : `تم رفع تقرير ${testName} وأصبح متاحاً في ملفك الصحي بانتظار مراجعة الطبيب.`, relatedResult: result._id, relatedOrder: order?._id || null };
    await Notification.create(patientNotice);
    await writeAudit(req, "result.uploaded", "TestResult", result._id, `رفع تقرير ${testName} للمريض ${patient.name}${order ? " (مرتبط بطلب حجز)" : ""}`);
    // إشعار الطبيب المسؤول عن هذا الطلب تحديدًا ثم طبيب العميل (للتوافق) — النتيجة بانتظار المراجعة الطبية
    const doctorId = order?.doctorId || patient.doctorId;
    if (doctorId) await Notification.create({ ...patientNotice, userId: doctorId, type: result.critical ? "critical" : "review", title: result.critical ? "تنبيه عاجل: نتيجة حرجة بانتظار مراجعتك" : "نتيجة جديدة بانتظار مراجعتك", message: `${patient.name}: تم رفع تقرير ${testName}${result.critical ? " وهو مصنف كحرج" : ""} — بانتظار مراجعتك الطبية.` });
    else {
      const admins = await User.find({ role: "admin", active: true }).select("_id");
      await Notification.insertMany(admins.map(a => ({ userId: a._id, type: "system", title: "نتيجة بلا طبيب مسؤول", message: `عيّن طبيبًا للمريض ${patient.name} لمراجعة تقرير ${testName}.`, relatedResult: result._id })));
    }
    res.status(201).json({ result: { id: result._id, testName: result.testName, fileName: result.fileName, createdAt: result.createdAt }, message: "تم رفع النتيجة وأصبحت بانتظار المراجعة الطبية من الطبيب المسؤول" });
  } catch (e) {
    if (req.file?.path) { try { fs.unlinkSync(req.file.path); } catch {} }
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات التقرير المدخلة" });
    return res.status(500).json({ message: "تعذر رفع النتيجة" });
  }
}

export async function recentResults(req, res) {
  const results = await TestResult.find({ laboratoryId: req.user._id }).select("-storedName -versions.storedName")
    .populate("patientId", "name email").sort({ createdAt: -1 }).limit(100);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const [todayCount, pendingCount] = await Promise.all([TestResult.countDocuments({ laboratoryId: req.user._id, createdAt: { $gte: start } }), TestResult.countDocuments({ laboratoryId: req.user._id, status: "correction_requested" })]);
  const averageUploadDurationMs = results.length ? Math.round(results.reduce((sum, item) => sum + (item.uploadDurationMs || 0), 0) / results.length) : 0;
  res.json({ results, todayCount, pendingCount, criticalCount: results.filter(r => r.critical).length, averageUploadDurationMs });
}

export async function listPatients(req, res) {
  const ids = await LabOrder.distinct("patientId", { laboratoryId: req.user._id });
  const patients = await User.find({ _id: { $in: ids }, role: "patient", active: true })
    .select("name email").sort({ name: 1 });
  res.json({ patients });
}

export async function correctionRequests(req, res) {
  const results = await TestResult.find({ laboratoryId: req.user._id, status: { $in: ["correction_requested", "resolved", "rejected"] } })
    .select("-storedName -versions.storedName").populate("patientId", "name email").sort({ updatedAt: -1 });
  res.json({ results });
}

// معالجة طلب التصحيح: قبول مع إصدار مصحح اختياري (يُحفظ الإصدار القديم في versions) أو إغلاق الطلب
export async function resolveCorrection(req, res) {
  try {
    const { action, note } = req.body;
    if (!["resolved", "rejected"].includes(action)) return res.status(400).json({ message: "اختر قبول التصحيح أو إغلاق الطلب" });
    if (action === "rejected" && !String(note || "").trim()) return res.status(400).json({ message: "اكتب سبب إغلاق الطلب" });
    const result = await TestResult.findOne({ _id: req.params.id, laboratoryId: req.user._id, status: "correction_requested" });
    if (!result) return res.status(404).json({ message: "طلب التصحيح غير موجود أو تمت معالجته مسبقًا" });

    let newVersionMessage = "";
    if (action === "resolved" && req.file) {
      if (!looksLikePdf(req.file.path)) { fs.unlinkSync(req.file.path); return res.status(400).json({ message: "محتوى الملف ليس تقرير PDF صالحًا" }); }
      // حفظ الإصدار القديم في سجل الإصدارات ثم تعيين الملف الجديد كإصدار حالي
      result.versions.push({ fileName: result.fileName, storedName: result.storedName, mimeType: result.mimeType, uploadedAt: result.createdAt || new Date(), reason: `استبدال بموجب طلب تصحيح: ${result.correctionNote || ""}`.slice(0, 500) });
      result.fileName = req.file.originalname;
      result.storedName = req.file.filename;
      result.mimeType = req.file.mimetype;
      newVersionMessage = " وتم رفع النسخة المصححة من التقرير.";
    } else if (req.file?.path) {
      fs.unlinkSync(req.file.path);
    }
    result.status = action;
    result.correctionResponse = String(note || (action === "resolved" ? "تمت مراجعة الطلب من المعمل." : "تم إغلاق الطلب من المعمل.")).slice(0, 1000);
    result.correctionResolvedAt = new Date();
    // بعد التصحيح: تعود النتيجة بانتظار المراجعة الطبية من جديد (لا تُعد مكملة طبيًا بمجرد استبدال الملف)
    if (action === "resolved") result.reviewStatus = "pending_review";
    await result.save();
    await writeAudit(req, `correction.${action}`, "TestResult", result._id, `تم ${action === "resolved" ? "مراجعة" : "إغلاق"} طلب تصحيح ${result.testName}${req.file ? " مع إصدار مصحح" : ""}`);
    const patient = await User.findById(result.patientId).select("name doctorId");
    await Notification.create({ userId: result.patientId, type: "correction", title: "تحديث طلب التصحيح", message: (action === "resolved" ? "تمت معالجة طلب تصحيح التقرير من المعمل وأصبح بانتظار إعادة المراجعة الطبية." : "تم إغلاق طلب التصحيح من المعمل.") + newVersionMessage + (String(note || "").trim() ? ` رد المعمل: ${String(note).trim().slice(0, 300)}` : ""), relatedResult: result._id });
    const doctorId = result.orderId ? (await LabOrder.findById(result.orderId).select("doctorId"))?.doctorId : patient?.doctorId;
    if (doctorId) await Notification.create({ userId: doctorId, type: "correction", title: "تحديث طلب تصحيح — مطلوب إعادة المراجعة", message: `${patient.name}: ${action === "resolved" ? "تمت معالجة" : "تم إغلاق"} طلب تصحيح تقرير ${result.testName}.${newVersionMessage}${action === "resolved" ? " النتيجة بانتظار إعادة مراجعتك." : ""}`, relatedResult: result._id });
    res.json({ message: "تم تحديث طلب التصحيح", result: { ...result.toObject(), versions: (result.versions || []).length } });
  } catch (e) {
    if (req.file?.path) { try { fs.unlinkSync(req.file.path); } catch {} }
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات الطلب" });
    return res.status(500).json({ message: "تعذر تحديث الطلب" });
  }
}

/* ============ دورة الباقات والحجوزات — جانب المعمل ============ */

// انتهاء مهلة تأكيد المعمل: طلبات معلقة على مواعيد انقضى تاريخها/وقتها تُلغى تلقائيًا وتُحرر سعتها
async function expireStaleOrders(laboratoryId) {
  const today = todayStr();
  const now = new Date();
  const staleSlots = await LabSlot.find({ laboratoryId, $or: [{ date: { $lt: today } }, { date: today }] }).select("date time");
  const staleIds = staleSlots.filter(s => s.date < today || (s.date === today && s.time <= `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`)).map(s => s._id);
  if (!staleIds.length) return 0;
  const stale = await LabOrder.find({ laboratoryId, status: { $in: ["pending", "reschedule_requested"] }, slotId: { $in: staleIds } });
  for (const order of stale) {
    const from = order.status;
    order.status = "cancelled"; order.cancelledBy = "laboratory";
    order.cancelReason = "إلغاء تلقائي: انتهت مهلة تأكيد الموعد دون حضور";
    order.events.push({ type: "auto_expired", actorRole: "system", from, to: "cancelled", note: "انتهاء مهلة تأكيد المعمل", at: new Date() });
    await order.save();
    await releaseSlotSeat(order.slotId); // تحرير السعة مرة واحدة (بحد أدنى صفر — لا يصبح سالبًا أبدًا)
    await Notification.create({ userId: order.patientId, type: "order", title: "انتهاء مهلة تأكيد الحجز", message: `أُلغي طلب باقة ${order.planSnapshot?.name || ""} تلقائيًا لعدم تأكيده قبل انقضاء الموعد. يمكنك الحجز في موعد جديد.`, relatedOrder: order._id });
  }
  return stale.length;
}

// إحصائيات لوحة المعمل التشغيلية
export async function labStats(req, res) {
  const labId = req.user._id, today = todayStr();
  const todaySlotIds = (await LabSlot.find({ laboratoryId: labId, date: today }).select("_id")).map(s => s._id);
  // الطلبات المتأخرة: سُجل حضورها وموعد تاريخه انقضى دون رفع نتيجة (slotId مرجع خارجي — نستعلم بمعرفات المواعيد)
  const pastSlotIds = (await LabSlot.find({ laboratoryId: labId, date: { $lt: today } }).select("_id")).map(s => s._id);
  const [pending, confirmed, attended, completed, noShow, todaysOrders, rescheduleRequests, pendingCorrections, lateResults] = await Promise.all([
    LabOrder.countDocuments({ laboratoryId: labId, status: "pending" }),
    LabOrder.countDocuments({ laboratoryId: labId, status: "confirmed" }),
    LabOrder.countDocuments({ laboratoryId: labId, status: "attended" }),
    LabOrder.countDocuments({ laboratoryId: labId, status: "completed" }),
    LabOrder.countDocuments({ laboratoryId: labId, status: "no_show" }),
    LabOrder.countDocuments({ laboratoryId: labId, slotId: { $in: todaySlotIds }, status: { $nin: ["cancelled", "rejected", "no_show"] } }),
    LabOrder.countDocuments({ laboratoryId: labId, status: "reschedule_requested" }),
    TestResult.countDocuments({ laboratoryId: labId, status: "correction_requested" }),
    LabOrder.countDocuments({ laboratoryId: labId, status: "attended", slotId: { $in: pastSlotIds } })
  ]);
  res.json({ stats: { pending, confirmed, attended, completed, noShow, todaysOrders, rescheduleRequests, pendingCorrections, awaitingResults: attended, lateResults } });
}

// قائمة طلبات المعمل مع بحث وتصفية وترقيم صفحات — تُلغي تلقائيًا الطلبات المنتهية المهلة أولًا
export async function listOrders(req, res) {
  await expireStaleOrders(req.user._id);
  const filter = { laboratoryId: req.user._id };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.patientId) filter.patientId = req.query.patientId;
  if (req.query.date) {
    // تصفية بتاريخ الموعد: نجلب معرفات مواعيد ذلك اليوم أولًا (slotId مرجع خارجي)
    const ids = (await LabSlot.find({ laboratoryId: req.user._id, date: req.query.date }).select("_id")).map(s => s._id);
    filter.slotId = { $in: ids };
  }
  const search = (req.query.search || "").trim();
  if (search) {
    const pat = await User.find({ role: "patient", $or: [{ name: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }, { email: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }] }).select("_id");
    filter.$or = [{ patientId: { $in: pat.map(p => p._id) } }, { beneficiaryName: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }];
  }
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(5, Number(req.query.limit) || 50));
  const total = await LabOrder.countDocuments(filter);
  const orders = await LabOrder.find(filter)
    .populate("patientId", "name email phone")
    .populate("planId", "name price durationDays")
    .populate("slotId", "date time")
    .populate("resultId", "testName createdAt")
    .populate("doctorId", "name specialty")
    .populate("beneficiaryId", "name relation")
    .populate("rescheduleRequestedSlotId", "date time")
    .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit);
  const [pending, confirmed, attended, completed] = await Promise.all([
    LabOrder.countDocuments({ laboratoryId: req.user._id, status: "pending" }),
    LabOrder.countDocuments({ laboratoryId: req.user._id, status: "confirmed" }),
    LabOrder.countDocuments({ laboratoryId: req.user._id, status: "attended" }),
    LabOrder.countDocuments({ laboratoryId: req.user._id, status: "completed" })
  ]);
  res.json({ orders, stats: { pending, confirmed, attended, completed }, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

const orderTransitions = {
  confirm: { from: "pending", to: "confirmed" },
  reject: { from: "pending", to: "rejected" },
  attend: { from: ["confirmed", "rescheduled"], to: "attended" },
  no_show: { from: ["confirmed", "rescheduled", "reschedule_requested"], to: "no_show" },
  approve_reschedule: { from: ["reschedule_requested"], to: "rescheduled" },
  reject_reschedule: { from: ["reschedule_requested"], to: "confirmed" }
};

export async function updateOrderStatus(req, res) {
  try {
    const { action, labNote } = req.body;
    const t = orderTransitions[action];
    if (!t) return res.status(400).json({ message: "إجراء غير صحيح" });
    const order = await LabOrder.findOne({ _id: req.params.orderId, laboratoryId: req.user._id });
    if (!order) return res.status(404).json({ message: "الطلب غير موجود" });
    const fromList = Array.isArray(t.from) ? t.from : [t.from];
    if (!fromList.includes(order.status)) return res.status(409).json({ message: `لا يمكن تنفيذ الإجراء في الحالة الحالية (${order.status})` });
    if (["reject", "no_show"].includes(action) && !String(labNote || "").trim())
      return res.status(400).json({ message: action === "reject" ? "اكتب سبب رفض الطلب" : "اكتب سبب تسجيل عدم الحضور" });
    const from = order.status;
    const planName = order.planSnapshot?.name || "باقة";

    // الموافقة على إعادة الجدولة: حجز مقعد الموعد الجديد ذريًا ثم تحرير القديم
    if (action === "approve_reschedule") {
      const newSlot = order.rescheduleRequestedSlotId && await LabSlot.findById(order.rescheduleRequestedSlotId);
      if (!newSlot || newSlot.closed || newSlot.date < todayStr()) return res.status(409).json({ message: "الموعد الجديد غير متاح بعد الآن" });
      const booked = await LabSlot.findOneAndUpdate(
        { _id: newSlot._id, closed: { $ne: true }, $expr: { $lt: ["$bookedCount", "$capacity"] } },
        { $inc: { bookedCount: 1 } }, { new: true }
      );
      if (!booked) return res.status(409).json({ message: "الموعد الجديد ممتلئ، اطلب من العميل اختيار موعد آخر" });
      const oldSlotId = order.slotId;
      order.slotId = newSlot._id;
      order.status = "rescheduled";
      order.rescheduleNote = String(labNote || "").slice(0, 500);
      order.events.push({ type: "rescheduled", actorId: req.user._id, actorRole: "laboratory", from, to: "rescheduled", note: `نقل الموعد إلى ${newSlot.date} ${newSlot.time}`, at: new Date() });
      await order.save();
      await releaseSlotSeat(oldSlotId); // تحرير مقعد الموعد القديم مرة واحدة
      await Notification.create({ userId: order.patientId, type: "order", title: "تمت إعادة جدولة موعدك", message: `وافق المعمل على نقل موعد باقة ${planName} إلى ${newSlot.date} ${newSlot.time}.`, relatedOrder: order._id });
      await writeAudit(req, "order.rescheduled", "LabOrder", order._id, `الموافقة على إعادة جدولة باقة ${planName} إلى ${newSlot.date} ${newSlot.time}`);
      return res.json({ message: "تمت إعادة الجدولة وتحرير مقعد الموعد القديم", order });
    }

    // رفض طلب إعادة الجدولة: يعود الطلب مؤكدًا على موعده الأصلي
    if (action === "reject_reschedule") {
      order.rescheduleNote = String(labNote || "لم يوافق المعمل على إعادة الجدولة.").slice(0, 500);
      order.rescheduleRequestedSlotId = null;
      order.events.push({ type: "reschedule_rejected", actorId: req.user._id, actorRole: "laboratory", from, to: "confirmed", note: order.rescheduleNote, at: new Date() });
      order.status = "confirmed";
      await order.save();
      await Notification.create({ userId: order.patientId, type: "order", title: "رفض إعادة الجدولة", message: `لم يوافق المعمل على طلب إعادة جدولة باقة ${planName}. موعدك الأصلي قائم.${String(labNote || "").trim() ? ` ملاحظة: ${String(labNote).trim().slice(0, 300)}` : ""}`, relatedOrder: order._id });
      await writeAudit(req, "order.reschedule_rejected", "LabOrder", order._id, `رفض إعادة جدولة باقة ${planName}`);
      return res.json({ message: "تم رفض طلب إعادة الجدولة وبقاء الموعد الأصلي", order });
    }

    order.status = t.to;
    if (labNote !== undefined) order.labNote = String(labNote).slice(0, 1000);
    if (action === "reject") { order.cancelledBy = "laboratory"; order.rejectReason = String(labNote).slice(0, 500); }
    if (action === "no_show") { order.noShowReason = String(labNote).slice(0, 500); order.cancelledBy = "laboratory"; }
    order.events.push({ type: t.to, actorId: req.user._id, actorRole: "laboratory", from, to: t.to, note: String(labNote || "").slice(0, 500), at: new Date() });
    await order.save();
    // تحرير السعة عند الرفض أو عدم الحضور — مرة واحدة وبحارس لا يجعل العدد سالبًا
    if (["reject", "no_show"].includes(action)) {
      await releaseSlotSeat(order.slotId);
      // استرداد تلقائي موثق إذا كان الطلب مدفوعًا من المحفظة (الخدمة لم تُنفذ — المستحقات ما زالت معلقة)
      if (order.paymentStatus === "paid_by_wallet") {
        const rr = await autoRefundWalletOrder({ order, actor: { id: req.user._id, name: req.user.name, role: "laboratory" }, reason: action === "reject" ? "رفض المعمل للطلب قبل تنفيذ الخدمة" : "عدم حضور المستفيد للخدمة المدفوعة مسبقًا" }).catch(e => { console.error("autoRefundWalletOrder:", e.message); return { refunded: false }; });
        if (rr.refunded)
          await Notification.create({ userId: order.patientId, type: "payment", title: "استرداد قيمة طلبك إلى محفظتك", message: `${action === "reject" ? "رُفض" : "سُجل عدم حضور"} طلب باقة ${planName} وأُعيد مبلغه كاملًا (${order.financial?.price ?? 0} ج) إلى محفظتك — عملية موثقة.`, relatedOrder: order._id });
        else
          await LabOrder.updateOne({ _id: order._id }, { $push: { events: { type: "refund_pending_admin", actorRole: "system", note: "تعذر الاسترداد التلقائي — يحتاج قرارًا إداريًا موثقًا", at: new Date() } } });
      }
    }

    const messages = {
      confirm: `تم تأكيد طلب حجز باقة ${planName}. يرجى الحضور إلى المعمل في الموعد المتفق عليه.`,
      reject: `تم رفض طلب حجز باقة ${planName}.${String(labNote || "").trim() ? ` السبب: ${String(labNote).trim().slice(0, 300)}` : ""}`,
      attend: `تم تسجيل حضورك لطلب باقة ${planName}. سيتم رفع النتيجة إلى ملفك الصحي.`,
      no_show: `تم تسجيل عدم حضورك لطلب باقة ${planName}.${String(labNote || "").trim() ? ` السبب: ${String(labNote).trim().slice(0, 300)}` : ""}`
    };
    await Notification.create({ userId: order.patientId, type: "order", title: { confirm: "تأكيد طلب الحجز", reject: "رفض طلب الحجز", attend: "تسجيل الحضور", no_show: "تسجيل عدم الحضور" }[action], message: messages[action], relatedOrder: order._id });
    await writeAudit(req, `order.${{ confirm: "confirmed", reject: "rejected", attend: "attended", no_show: "no_show" }[action]}`, "LabOrder", order._id, `${action} طلب حجز باقة ${planName}`);
    res.json({ message: "تم تحديث الطلب", order });
  } catch { res.status(500).json({ message: "تعذر تحديث الطلب" }); }
}

/* ============ إدارة المواعيد والسعة ============ */

export async function createSlot(req, res) {
  try {
    const { date, time, capacity, note, durationMinutes } = req.body;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return res.status(400).json({ message: "صيغة التاريخ غير صحيحة (YYYY-MM-DD)" });
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || "")) return res.status(400).json({ message: "صيغة الوقت غير صحيحة (HH:mm)" });
    if (date < todayStr()) return res.status(400).json({ message: "لا يمكن نشر موعد في الماضي" });
    const parsed = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return res.status(400).json({ message: "تاريخ غير صالح" });
    const cap = capacity === undefined || capacity === "" ? 1 : Number(capacity);
    if (!Number.isInteger(cap) || cap < 1 || cap > 20) return res.status(400).json({ message: "سعة الموعد بين 1 و 20" });
    const dur = durationMinutes === undefined || durationMinutes === "" ? 15 : Number(durationMinutes);
    if (!Number.isInteger(dur) || dur < 5 || dur > 240) return res.status(400).json({ message: "مدة الموعد بين 5 و 240 دقيقة" });
    const exists = await LabSlot.findOne({ laboratoryId: req.user._id, date, time });
    if (exists) return res.status(409).json({ message: "هذا الموعد منشور بالفعل" });
    const slot = await LabSlot.create({ laboratoryId: req.user._id, date, time, capacity: cap, durationMinutes: dur, note: String(note || "").slice(0, 300), bookedCount: 0 });
    await writeAudit(req, "slot.created", "LabSlot", slot._id, `نشر موعد ${date} ${time} بسعة ${cap} ومدة ${dur} دقيقة`);
    res.status(201).json({ slot, message: "تم نشر الموعد" });
  } catch { res.status(500).json({ message: "تعذر نشر الموعد" }); }
}

export async function listSlots(req, res) {
  const filter = { laboratoryId: req.user._id, date: { $gte: todayStr() } };
  if (req.query.all === "true") delete filter.date; // إظهار المواعيد القديمة عند الطلب
  const slots = await LabSlot.find(filter).sort({ date: 1, time: 1 }).limit(300);
  // Self-healing: إعادة حساب bookedCount من الطلبات النشطة
  const counts = await LabOrder.aggregate([
    { $match: { laboratoryId: req.user._id, status: { $nin: ["cancelled", "rejected", "no_show"] } } },
    { $group: { _id: "$slotId", booked: { $sum: 1 } } }
  ]);
  const bookedMap = new Map(counts.map(c => [String(c._id), c.booked]));
  const fixed = [];
  for (const s of slots) {
    const real = bookedMap.get(String(s._id)) || 0;
    if (real !== (s.bookedCount || 0)) { await LabSlot.updateOne({ _id: s._id }, { $set: { bookedCount: real } }); s.bookedCount = real; fixed.push(String(s._id)); }
  }
  res.json({ slots: slots.map(s => ({ ...s.toObject(), booked: s.bookedCount || 0, available: (s.bookedCount || 0) < s.capacity })) });
}

// تعديل موعد مستقبلي: السعة/المدة/الملاحظة/إيقاف استقبال الحجوزات
export async function updateSlot(req, res) {
  try {
    const slot = await LabSlot.findOne({ _id: req.params.slotId, laboratoryId: req.user._id });
    if (!slot) return res.status(404).json({ message: "الموعد غير موجود" });
    if (slot.date < todayStr()) return res.status(409).json({ message: "لا يمكن تعديل موعد انتهى بالفعل" });
    const { capacity, note, closed, durationMinutes } = req.body;
    if (capacity !== undefined) {
      const cap = Number(capacity);
      if (!Number.isInteger(cap) || cap < 1 || cap > 20) return res.status(400).json({ message: "السعة بين 1 و 20" });
      if (cap < (slot.bookedCount || 0)) return res.status(409).json({ message: `لا يمكن تخفيض السعة إلى أقل من المحجوز فعليًا (${slot.bookedCount})` });
      slot.capacity = cap;
    }
    if (durationMinutes !== undefined) {
      const dur = Number(durationMinutes);
      if (!Number.isInteger(dur) || dur < 5 || dur > 240) return res.status(400).json({ message: "المدة بين 5 و 240 دقيقة" });
      slot.durationMinutes = dur;
    }
    if (note !== undefined) slot.note = String(note).slice(0, 300);
    if (closed !== undefined) slot.closed = Boolean(closed);
    await slot.save();
    await writeAudit(req, "slot.updated", "LabSlot", slot._id, `تعديل موعد ${slot.date} ${slot.time}${closed !== undefined ? ` (${closed ? "إيقاف استقبال الحجوزات" : "إعادة فتح الاستقبال"})` : ""}`);
    res.json({ slot, message: "تم تحديث الموعد" });
  } catch { res.status(500).json({ message: "تعذر تحديث الموعد" }); }
}

export async function deleteSlot(req, res) {
  try {
    const slot = await LabSlot.findOne({ _id: req.params.slotId, laboratoryId: req.user._id });
    if (!slot) return res.status(404).json({ message: "الموعد غير موجود" });
    const activeOrders = await LabOrder.countDocuments({ slotId: slot._id, status: { $nin: ["cancelled", "rejected", "no_show"] } });
    if (activeOrders > 0) return res.status(409).json({ message: "لا يمكن حذف موعد عليه طلبات نشطة" });
    await slot.deleteOne();
    await writeAudit(req, "slot.deleted", "LabSlot", slot._id, `حذف موعد ${slot.date} ${slot.time}`);
    res.json({ message: "تم حذف الموعد" });
  } catch { res.status(500).json({ message: "تعذر حذف الموعد" }); }
}

/* ============ تسجيل الدفع عند الحضور (نظام مالي حقيقي بلا بوابة مزيفة) ============ */


/* ============ باقات المعمل ============ */

export async function listLabPlans(req, res) {
  const plans = await Plan.find({ $or: [{ laboratoryIds: req.user._id }, { laboratoryIds: { $size: 0 } }] }).sort({ createdAt: -1 });
  res.json({ plans });
}

export async function createLabPlan(req, res) {
  try {
    const { name, description, price, durationDays, features, analyses, labCost, doctorFee, validUntil } = req.body;
    if (!String(name || "").trim()) return res.status(400).json({ message: "اسم الباقة مطلوب" });
    const settings = await (await import("../models/FinancialSettings.js")).getFinancialSettings();
    const plan = await Plan.create({
      name: name.trim().slice(0, 100), description: String(description || "").slice(0, 1000),
      price: Number(price) || 0, durationDays: Number(durationDays) || 30,
      features: Array.isArray(features) ? features.map(f => String(f).slice(0, 200)).filter(Boolean) : [],
      analyses: Array.isArray(analyses) ? analyses.map(a => String(a).slice(0, 120)).filter(Boolean) : [],
      labCost: Math.max(0, Number(labCost) || 0), doctorFee: Math.max(0, Number(doctorFee) || 0),
      validUntil: validUntil || null, laboratoryIds: [req.user._id], active: true
    });
    await writeAudit(req, "plan.created", "Plan", plan._id, `إنشاء باقة المعمل ${plan.name} (${settings.commissionRate * 100}% عمولة)`);
    res.status(201).json({ plan, message: "تم إنشاء الباقة وربطها بمعملك" });
  } catch (e) {
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات الباقة" });
    res.status(500).json({ message: "تعذر حفظ الباقة" });
  }
}

// المعمل يعدل باقته الخاصة فقط — لا يستطيع تعديل باقات معامل أخرى أو أسعار خارج صلاحياته
export async function updateLabPlan(req, res) {
  try {
    const plan = await Plan.findOne({ _id: req.params.id, laboratoryIds: req.user._id });
    if (!plan) return res.status(404).json({ message: "الباقة غير موجودة ضمن باقات معملك" });
    const { name, description, price, durationDays, features, analyses, labCost, doctorFee, validUntil, active } = req.body;
    if (name !== undefined) { if (!String(name).trim()) return res.status(400).json({ message: "الاسم مطلوب" }); plan.name = String(name).trim().slice(0, 100); }
    if (description !== undefined) plan.description = String(description).slice(0, 1000);
    if (price !== undefined) { const p = Number(price); if (!Number.isFinite(p) || p < 0) return res.status(400).json({ message: "السعر غير صحيح" }); plan.price = p; }
    if (durationDays !== undefined) { const d = Number(durationDays); if (!Number.isInteger(d) || d < 1) return res.status(400).json({ message: "المدة يوم واحد على الأقل" }); plan.durationDays = d; }
    if (features !== undefined) plan.features = Array.isArray(features) ? features.map(f => String(f).slice(0, 200)).filter(Boolean) : [];
    if (analyses !== undefined) plan.analyses = Array.isArray(analyses) ? analyses.map(a => String(a).slice(0, 120)).filter(Boolean) : [];
    if (labCost !== undefined) plan.labCost = Math.max(0, Number(labCost) || 0);
    if (doctorFee !== undefined) plan.doctorFee = Math.max(0, Number(doctorFee) || 0);
    if (validUntil !== undefined) plan.validUntil = validUntil || null;
    if (active !== undefined) plan.active = Boolean(active);
    await plan.save();
    await writeAudit(req, "plan.updated", "Plan", plan._id, `تحديث باقة المعمل ${plan.name}${active !== undefined ? ` (${active ? "تفعيل" : "إيقاف"})` : ""}`);
    res.json({ plan, message: "تم تحديث الباقة" });
  } catch (e) {
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات الباقة" });
    res.status(500).json({ message: "تعذر تحديث الباقة" });
  }
}

/* ============ سجل نشاط المعمل ============ */

export async function labAudit(req, res) {
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(10, Number(req.query.limit) || 30));
  const filter = { actorId: req.user._id };
  const [logs, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    AuditLog.countDocuments(filter)
  ]);
  res.json({ logs, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

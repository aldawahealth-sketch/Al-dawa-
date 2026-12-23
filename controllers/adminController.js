import { normalizePhone, phoneTaken } from "../utils/phone.js";
import bcrypt from "bcryptjs";
import User from "../models/User.js";
import TestResult from "../models/TestResult.js";
import MedicalReview from "../models/MedicalReview.js";
import LabOrder from "../models/LabOrder.js";
import LabSlot from "../models/LabSlot.js";
import Plan from "../models/Plan.js";
import Complaint from "../models/Complaint.js";
import Notification from "../models/Notification.js";
import { writeAudit } from "../utils/audit.js";
import { escapeRegex } from "../utils/validate.js";
import { releaseSlotSeat } from "../utils/slots.js";
import { autoRefundWalletOrder, transferPendingLabEarnings } from "../utils/walletService.js";

export async function overview(_req, res) {
  const [patients, doctors, labs] = await Promise.all([
    User.countDocuments({ role: "patient" }), User.countDocuments({ role: "doctor" }),
    User.countDocuments({ role: "laboratory" })
  ]);
  const [totalResults, criticalResults, opened, byLab, recent, uploadAverage, pendingCorrections] = await Promise.all([
    TestResult.countDocuments(), TestResult.countDocuments({ critical: true }), TestResult.countDocuments({ openedAt: { $ne: null } }),
    TestResult.aggregate([{ $group: { _id: "$laboratoryId", count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
    TestResult.find().populate("laboratoryId", "name").sort({ createdAt: -1 }).limit(8).select("testName createdAt critical laboratoryId"),
    TestResult.aggregate([{ $group: { _id: null, average: { $avg: "$uploadDurationMs" } } }]),
    TestResult.countDocuments({ status: "correction_requested" })
  ]);
  const labIds = byLab.map(x => x._id); const labUsers = await User.find({ _id: { $in: labIds } }).select("name"); const labNames = new Map(labUsers.map(u => [String(u._id), u.name])); const labStats = byLab.map(x => ({ ...x, name: labNames.get(String(x._id)) || "معمل" }));
  res.json({ patients, doctors, laboratories: labs, totalResults, criticalResults, openedResults: opened, openedRate: totalResults ? Math.round(opened / totalResults * 100) : 0, averageUploadDurationMs: Math.round(uploadAverage[0]?.average || 0), labStats, recentResults: recent, pendingCorrections });
}

export async function listUsers(req, res) {
  const role = req.query.role;
  const filter = role ? { role } : { role: { $in: ["patient", "doctor", "laboratory", "admin"] } };
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(50, Math.max(5, Number(req.query.limit) || 10));
  const search = (req.query.search || "").trim();
  if (search) {
    const safe = escapeRegex(search);
    filter.$or = [{ name: { $regex: safe, $options: "i" } }, { email: { $regex: safe, $options: "i" } }];
  }
  const total = await User.countDocuments(filter);
  const users = await User.find(filter).select("name email role phone age gender doctorId active specialty createdAt")
    .populate("doctorId", "name email").sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit);
  res.json({ users, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

// إنشاء حسابات فريق العمل: أطباء / معامل (بلا حد معمل واحد — تعدد معامل مدعوم) / موظفي إدارة
export async function createStaff(req, res) {
  try {
    const { name, email, password, role, phone, specialty } = req.body;
    if (!["doctor", "laboratory", "admin"].includes(role)) return res.status(400).json({ message: "يمكن إنشاء حساب طبيب أو معمل أو موظف إدارة فقط" });
    if (!name?.trim() || !email?.trim() || !password || password.length < 8) return res.status(400).json({ message: "أدخل البيانات المطلوبة وكلمة مرور 8 أحرف على الأقل" });
    if (role === "doctor" && !String(specialty || "").trim()) return res.status(400).json({ message: "اكتب تخصص الطبيب" });
    if (await User.exists({ email: email.toLowerCase() })) return res.status(409).json({ message: "البريد الإلكتروني مستخدم بالفعل" });
    const user = await User.create({
      name: name.trim(), email, password: await bcrypt.hash(password, 12), role, phone: normalizePhone(phone),
      specialty: role === "doctor" ? String(specialty).trim().slice(0, 120) : "",
      mustChangePassword: true
    });
    await writeAudit(req, "staff.created", "User", user._id, `إنشاء حساب ${role}: ${email}${role === "doctor" ? ` (تخصص: ${specialty})` : ""}`);
    res.status(201).json({ user: { id: user._id, name, email, role }, message: "تم إنشاء الحساب. سلّم بيانات الدخول لصاحب الحساب بطريقة آمنة." });
  } catch (e) {
    if (e.code === 11000) return res.status(409).json({ message: "البريد الإلكتروني مستخدم بالفعل" });
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات الحساب" });
    res.status(500).json({ message: "تعذر إنشاء الحساب" });
  }
}

// تعديل بيانات حساب (هاتف/تخصص الطبيب/الاسم) — يسجل في التدقيق
export async function updateUserProfile(req, res) {
  try {
    const user = await User.findById(req.params.userId);
    if (!user) return res.status(404).json({ message: "الحساب غير موجود" });
    const { name, phone, specialty } = req.body;
    const changes = [];
    const before = { name: user.name, phone: user.phone, specialty: user.specialty };
    if (name !== undefined && String(name).trim()) { user.name = String(name).trim(); changes.push("الاسم"); }
    if (phone !== undefined && normalizePhone(phone) !== normalizePhone(user.phone)) {
      if (await phoneTaken(phone, user._id)) return res.status(409).json({ message: "رقم الموبايل مستخدم بالفعل" });
      user.phone = normalizePhone(phone); changes.push("الهاتف");
    }
    if (specialty !== undefined && user.role === "doctor") { user.specialty = String(specialty).trim().slice(0, 120); changes.push("التخصص"); }
    await user.save();
    await writeAudit(req, "user.profile_updated", "User", user._id, `تعديل ${changes.join(" و") || "بيانات"} لحساب ${user.email}`, { before, after: { name: user.name, phone: user.phone, specialty: user.specialty } });
    res.json({ user: { id: user._id, name: user.name, phone: user.phone, specialty: user.specialty }, message: "تم تحديث بيانات الحساب" });
  } catch { res.status(500).json({ message: "تعذر تحديث الحساب" }); }
}

export async function assignDoctor(req, res) {
  try {
    const { doctorId } = req.body;
    const patient = await User.findOne({ _id: req.params.patientId, role: "patient" });
    const doctor = await User.findOne({ _id: doctorId, role: "doctor", active: true });
    if (!patient || !doctor) return res.status(404).json({ message: "المريض أو الدكتور غير موجود" });
    const previousDoctorId = patient.doctorId ? String(patient.doctorId) : null;
    patient.doctorId = doctor._id;
    await patient.save();
    // إشعار الطبيب الجديد بتعيين مريض له
    await Notification.create({ userId: doctor._id, type: "system", title: "تعيين مريض جديد", message: `تم تعيين المريض ${patient.name} إليك للمتابعة الطبية. تظهر تقاريره السابقة والحديثة في قائمة مرضاك.` });
    await writeAudit(req, "doctor.assigned", "User", patient._id, `تعيين الطبيب ${doctor.name} للمريض ${patient.name}${previousDoctorId ? " (تغيير طبيب)" : ""}`);
    res.json({ message: "تم تعيين الدكتور للمريض بنجاح" });
  } catch { res.status(500).json({ message: "تعذر التعيين" }); }
}

// تفعيل أو إيقاف حساب (مرضى/أطباء/معامل فقط — لا يمكن إيقاف حسابات الإدارة)
export async function setUserStatus(req, res) {
  try {
    const { active } = req.body;
    if (typeof active !== "boolean") return res.status(400).json({ message: "حدد حالة الحساب" });
    const user = await User.findOne({ _id: req.params.userId });
    if (!user) return res.status(404).json({ message: "الحساب غير موجود" });
    if (user.role === "admin") return res.status(403).json({ message: "لا يمكن تعديل حالة حسابات الإدارة" });
    if (String(user._id) === String(req.user._id)) return res.status(403).json({ message: "لا يمكن تعديل حالة حسابك الحالي" });
    if (user.role === "laboratory" && active === false) {
      const activeOrders = await LabOrder.countDocuments({ laboratoryId: user._id, status: { $in: ["pending", "confirmed", "attended", "reschedule_requested", "rescheduled"] } });
      await User.findByIdAndUpdate(user._id, { active: false });
      await writeAudit(req, "user.deactivated", "User", user._id, `إيقاف حساب معمل: ${user.email}${activeOrders ? ` (توجد ${activeOrders} طلبات حجز نشطة مرتبطة بالمعمل)` : ""}`);
      return res.json({ message: activeOrders ? `تم إيقاف حساب المعمل. تنبيه: توجد ${activeOrders} طلبات نشطة مرتبطة به.` : "تم إيقاف حساب المعمل.", user: { id: user._id, active: false } });
    }
    user.active = active;
    await user.save();
    await writeAudit(req, active ? "user.activated" : "user.deactivated", "User", user._id, `${active ? "تفعيل" : "إيقاف"} حساب ${user.role}: ${user.email}`);
    res.json({ message: active ? "تم تفعيل الحساب" : "تم إيقاف الحساب", user: { id: user._id, active } });
  } catch { res.status(500).json({ message: "تعذر تحديث حالة الحساب" }); }
}

// متابعة طلبات التصحيح من الإدارة (كل المعامل)
export async function listCorrections(_req, res) {
  const results = await TestResult.find({ status: { $in: ["correction_requested", "resolved", "rejected"] } })
    .select("-storedName -versions.storedName")
    .populate("patientId", "name email")
    .populate("laboratoryId", "name")
    .sort({ updatedAt: -1 }).limit(300);
  res.json({ results });
}

// متابعة طلبات الحجز من الإدارة — بحث وتصفية وترقيم
export async function listOrders(req, res) {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.laboratoryId) filter.laboratoryId = req.query.laboratoryId;
  if (req.query.doctorId) filter.doctorId = req.query.doctorId;
  const search = (req.query.search || "").trim();
  if (search) {
    const safe = escapeRegex(search);
    const patients = await User.find({ role: "patient", $or: [{ name: { $regex: safe, $options: "i" } }, { email: { $regex: safe, $options: "i" } }] }).select("_id");
    filter.$or = [{ patientId: { $in: patients.map(p => p._id) } }, { beneficiaryName: { $regex: safe, $options: "i" } }, { invoiceNo: { $regex: safe, $options: "i" } }];
  }
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(5, Number(req.query.limit) || 50));
  const total = await LabOrder.countDocuments(filter);
  const orders = await LabOrder.find(filter)
    .populate("patientId", "name email")
    .populate("laboratoryId", "name")
    .populate("doctorId", "name specialty")
    .populate("planId", "name price durationDays")
    .populate("slotId", "date time")
    .populate("resultId", "testName createdAt")
    .populate("beneficiaryId", "name relation")
    .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit);
  const [pending, confirmed, attended, completed, cancelled, rejected, totalAll] = await Promise.all([
    LabOrder.countDocuments({ status: "pending" }), LabOrder.countDocuments({ status: "confirmed" }),
    LabOrder.countDocuments({ status: "attended" }), LabOrder.countDocuments({ status: "completed" }),
    LabOrder.countDocuments({ status: "cancelled" }), LabOrder.countDocuments({ status: "rejected" }),
    LabOrder.countDocuments()
  ]);
  res.json({ orders, stats: { total: totalAll, pending, confirmed, attended, completed, cancelled, rejected }, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

/* ============ التدخل الإداري في الطلبات — كل تدخل يوثق بالكامل ============ */
// تغيير المعمل/الطبيب/الموعد أو الإرجاع لمرحلة سابقة أو الإلغاء — بسبب إلزامي
export async function interveneOrder(req, res) {
  try {
    const { action, reason, laboratoryId, doctorId, newSlotId } = req.body;
    if (!String(reason || "").trim()) return res.status(400).json({ message: "تسجيل سبب التدخل الإداري إلزامي" });
    const order = await LabOrder.findById(req.params.orderId);
    if (!order) return res.status(404).json({ message: "الطلب غير موجود" });
    const from = order.status;
    const event = { actorId: req.user._id, actorRole: "admin", note: `تدخل إداري: ${String(reason).trim().slice(0, 500)}`, at: new Date() };

    if (action === "change_lab") {
      if (!["pending", "confirmed", "rescheduled", "reschedule_requested"].includes(order.status))
        return res.status(409).json({ message: "تغيير المعمل متاح فقط قبل تنفيذ الخدمة" });
      const lab = await User.findOne({ _id: laboratoryId, role: "laboratory", active: true });
      if (!lab) return res.status(404).json({ message: "المعمل الجديد غير موجود أو موقوف" });
      if (String(lab._id) === String(order.laboratoryId)) return res.status(400).json({ message: "الطلب منسوب لهذا المعمل بالفعل" });
      // الموعد الجديد يجب أن يكون من مواعيد المعمل الجديد ومتاحًا
      const newSlot = newSlotId ? await LabSlot.findOne({ _id: newSlotId, laboratoryId: lab._id, closed: { $ne: true } }) : null;
      if (!newSlot) return res.status(404).json({ message: "اختر موعدًا متاحًا لدى المعمل الجديد" });
      if ((newSlot.bookedCount || 0) >= newSlot.capacity) return res.status(409).json({ message: "الموعد الجديد ممتلئ" });
      const oldLab = order.laboratoryId, oldSlotId = order.slotId;
      // حجز مقعد ذري في موعد المعمل الجديد
      const booked = await LabSlot.findOneAndUpdate(
        { _id: newSlot._id, closed: { $ne: true }, $expr: { $lt: ["$bookedCount", "$capacity"] } },
        { $inc: { bookedCount: 1 } }, { new: true }
      );
      if (!booked) return res.status(409).json({ message: "الموعد الجديد ممتلئ" });
      try {
        await transferPendingLabEarnings({ order, fromLabId: oldLab, toLabId: lab._id, actor: { id: req.user._id, name: req.user.name, role: "admin" }, key: `move:${order._id}:${order.events.length}` });
      } catch (e) {
        await releaseSlotSeat(newSlot._id);
        console.error("transferPendingLabEarnings:", e.message);
        return res.status(409).json({ message: "تعذر نقل المستحقات المالية، لم يتم تحويل الطلب" });
      }
      event.type = "admin_lab_changed";
      event.from = String(oldLab); event.to = String(lab._id);
      order.laboratoryId = lab._id;
      order.slotId = newSlot._id;
      order.status = "pending"; // المعمل الجديد يعيد تأكيد الطلب
      order.events.push(event);
      await order.save();
      await releaseSlotSeat(oldSlotId); // تحرير مقعد المعمل القديم مرة واحدة (بحد أدنى صفر)
      await Notification.create({ userId: lab._id, type: "order", title: "إسناد طلب لمعملكم", message: `أسندت الإدارة طلب باقة ${order.planSnapshot?.name || ""} (المستفيد ${order.beneficiaryName}) إلى معملكم بناءً على: ${String(reason).trim().slice(0, 300)}.`, relatedOrder: order._id });
      await Notification.create({ userId: order.patientId, type: "order", title: "تغيير معمل طلبك", message: `تم تحويل طلب باقة ${order.planSnapshot?.name || ""} إلى معمل آخر بناءً على: ${String(reason).trim().slice(0, 300)}.`, relatedOrder: order._id });
    } else if (action === "change_doctor") {
      const doctor = await User.findOne({ _id: doctorId, role: "doctor", active: true });
      if (!doctor) return res.status(404).json({ message: "الطبيب الجديد غير موجود أو موقوف" });
      event.type = "admin_doctor_changed";
      event.from = String(order.doctorId || ""); event.to = String(doctor._id);
      order.doctorId = doctor._id;
      order.events.push(event);
      await order.save();
      await Notification.create({ userId: doctor._id, type: "system", title: "إسناد طلب للمراجعة", message: `أسندت الإدارة إليك طلب باقة ${order.planSnapshot?.name || ""} (المستفيد ${order.beneficiaryName}). بناءً على: ${String(reason).trim().slice(0, 300)}`, relatedOrder: order._id });
      await Notification.create({ userId: order.patientId, type: "order", title: "تغيير الطبيب المسؤول", message: `تم تغيير الطبيب المسؤول عن مراجعة طلب باقة ${order.planSnapshot?.name || ""} إلى ${doctor.name}.`, relatedOrder: order._id });
    } else if (action === "reschedule") {
      const newSlot = await LabSlot.findOne({ _id: newSlotId, laboratoryId: order.laboratoryId, closed: { $ne: true } });
      if (!newSlot) return res.status(404).json({ message: "الموعد الجديد غير متاح لهذا المعمل" });
      if ((newSlot.bookedCount || 0) >= newSlot.capacity) return res.status(409).json({ message: "الموعد الجديد ممتلئ" });
      const booked = await LabSlot.findOneAndUpdate(
        { _id: newSlot._id, closed: { $ne: true }, $expr: { $lt: ["$bookedCount", "$capacity"] } },
        { $inc: { bookedCount: 1 } }, { new: true }
      );
      if (!booked) return res.status(409).json({ message: "الموعد الجديد ممتلئ" });
      const oldSlot = order.slotId;
      event.type = "admin_rescheduled";
      event.from = ""; event.to = `${newSlot.date} ${newSlot.time}`;
      order.slotId = newSlot._id;
      order.rescheduleNote = `تدخل إداري: ${String(reason).trim().slice(0, 400)}`;
      order.events.push(event);
      await order.save();
      await releaseSlotSeat(oldSlot);
      await Notification.create({ userId: order.patientId, type: "order", title: "تعديل موعدك", message: `عدلت الإدارة موعد باقة ${order.planSnapshot?.name || ""} إلى ${newSlot.date} ${newSlot.time}. بناءً على: ${String(reason).trim().slice(0, 300)}`, relatedOrder: order._id });
    } else if (action === "revert") {
      // إرجاع الطلب لمرحلة سابقة عند وجود سبب مشروع — بضوابط واضحة
      const allowedReverts = { results_uploaded: "attended", completed: "attended", rejected: "pending", cancelled: "pending", no_show: "confirmed" };
      const target = allowedReverts[order.status];
      if (!target) return res.status(409).json({ message: `لا يسمح النظام بإرجاع الطلب من حالة ${order.status}` });
      event.type = "admin_reverted";
      event.from = from; event.to = target;
      order.status = target;
      order.events.push(event);
      await order.save();
      await Notification.create({ userId: order.patientId, type: "order", title: "إعادة فتح طلبك", message: `أعادت الإدارة طلب باقة ${order.planSnapshot?.name || ""} إلى مرحلة سابقة. السبب: ${String(reason).trim().slice(0, 300)}`, relatedOrder: order._id });
    } else if (action === "cancel") {
      // سياسة الإلغاء الإداري: يُسمح قبل اكتمال النتيجة (الطلب المكتمل يُرجع لمرحلة سابقة أولًا إن لزم)
      if (!["pending", "confirmed", "reschedule_requested", "rescheduled", "attended", "results_uploaded", "no_show"].includes(order.status))
        return res.status(409).json({ message: "سياسة الإلغاء: أرجع الطلب المكتمل لمرحلة سابقة أولًا أو استخدم التدخل المناسب" });
      event.type = "admin_cancelled";
      event.from = from; event.to = "cancelled";
      order.status = "cancelled"; order.cancelledBy = "admin";
      order.cancelReason = String(reason).trim().slice(0, 500);
      order.events.push(event);
      await order.save();
      await releaseSlotSeat(order.slotId);
      // استرداد تلقائي موثق إذا كان الطلب مدفوعًا من المحفظة (المستحقات لم تُحرر بعد)
      if (order.paymentStatus === "paid_by_wallet") {
        const rr = await autoRefundWalletOrder({ order, actor: { id: req.user._id, name: req.user.name, role: "admin" }, reason: `إلغاء إداري موثق — ${String(reason).trim().slice(0, 300)}` }).catch(e => { console.error("autoRefundWalletOrder:", e.message); return { refunded: false }; });
        if (rr.refunded)
          await Notification.create({ userId: order.patientId, type: "payment", title: "استرداد قيمة طلبك إلى محفظتك", message: `ألغت الإدارة طلب باقة ${order.planSnapshot?.name || ""} وأُعيد مبلغه كاملًا (${order.financial?.price ?? 0} ج) إلى محفظتك — عملية موثقة.`, relatedOrder: order._id });
        else
          await LabOrder.updateOne({ _id: order._id }, { $push: { events: { type: "refund_pending_admin", actorRole: "system", note: "تعذر الاسترداد التلقائي — يحتاج قرارًا إداريًا موثقًا", at: new Date() } } });
      }
      await Notification.create({ userId: order.patientId, type: "order", title: "إلغاء طلبك إداريًا", message: `ألغت الإدارة طلب باقة ${order.planSnapshot?.name || ""}. السبب: ${String(reason).trim().slice(0, 300)}${order.paymentStatus === "refunded" ? " — وأُعيد المبلغ إلى محفظتك." : ""}`, relatedOrder: order._id });
      await Notification.create({ userId: order.laboratoryId, type: "order", title: "إلغاء طلب إداريًا", message: `ألغت الإدارة طلب باقة ${order.planSnapshot?.name || ""} (المستفيد ${order.beneficiaryName}). السبب: ${String(reason).trim().slice(0, 300)}`, relatedOrder: order._id });
    } else {
      return res.status(400).json({ message: "إجراء تدخل غير معروف" });
    }
    await writeAudit(req, `admin.order_${action}`, "LabOrder", order._id, `تدخل إداري (${action}) على طلب باقة ${order.planSnapshot?.name || ""} — السبب: ${String(reason).trim().slice(0, 500)}`);
    res.json({ message: "تم تنفيذ التدخل الإداري وتوثيقه بالكامل", order });
  } catch { res.status(500).json({ message: "تعذر تنفيذ التدخل" }); }
}

/* ============ الشكاوى ============ */

export async function listComplaints(req, res) {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.category) filter.category = req.query.category;
  const complaints = await Complaint.find(filter).populate("assignedTo", "name").populate("patientId", "name email").sort({ createdAt: -1 }).limit(300);
  res.json({ complaints });
}

// إدارة الشكوى: إسناد/جارٍ/حل/إغلاق/تظلم مُراجع — كل قرار موثق
export async function updateComplaint(req, res) {
  try {
    const { status, assignedTo, resolution, resolutionNote } = req.body;
    const complaint = await Complaint.findById(req.params.id);
    if (!complaint) return res.status(404).json({ message: "الشكوى غير موجودة" });
    const valid = ["assigned", "in_progress", "resolved", "closed", "escalated"];
    if (status !== undefined && !valid.includes(status)) return res.status(400).json({ message: "حالة الشكوى غير صحيحة" });
    if (status === "assigned") {
      const staff = await User.findOne({ _id: assignedTo, role: "admin", active: true });
      if (!staff) return res.status(404).json({ message: "الموظف المسؤول غير موجود" });
      complaint.assignedTo = staff._id;
      await Notification.create({ userId: staff._id, type: "complaint", title: "إسناد شكوى إليك", message: `أُسندت إليك شكوى: ${complaint.subject}` });
    }
    if (status === "resolved") {
      if (!String(resolution || "").trim()) return res.status(400).json({ message: "اكتب قرار حل الشكوى" });
      complaint.resolution = String(resolution).trim().slice(0, 2000);
      complaint.resolvedAt = new Date();
      if (complaint.patientId) await Notification.create({ userId: complaint.patientId, type: "complaint", title: "قرار في شكواك", message: `تم حل شكواك: ${complaint.subject}. القرار: ${String(resolution).trim().slice(0, 300)}` });
    }
    if (resolutionNote !== undefined) complaint.resolutionNote = String(resolutionNote).slice(0, 1000);
    if (status !== undefined) complaint.status = status;
    await complaint.save();
    await writeAudit(req, `complaint.${status || "updated"}`, "Complaint", complaint._id, `تحديث شكوى "${complaint.subject}" إلى ${complaint.status}${resolution ? ` — القرار: ${String(resolution).trim().slice(0, 300)}` : ""}`);
    res.json({ complaint, message: "تم تحديث الشكوى" });
  } catch { res.status(500).json({ message: "تعذر تحديث الشكوى" }); }
}

// قائمة المعامل النشطة (للتدخل الإداري: تحويل طلب لمعمل آخر)
export async function listLabs(_req, res) {
  const labs = await User.find({ role: "laboratory" }).select("name active email phone").sort({ name: 1 });
  res.json({ labs });
}

// مواعيد معمل محدد ومتاحيتها (للإدارة عند تحويل الطلب أو تعديل الموعد)
export async function listLabSlots(req, res) {
  const filter = { laboratoryId: req.query.laboratoryId, date: { $gte: new Date().toISOString().slice(0, 10) }, closed: { $ne: true } };
  const slots = await LabSlot.find(filter).sort({ date: 1, time: 1 }).limit(100);
  res.json({ slots: slots.map(s => ({ _id: s._id, date: s.date, time: s.time, capacity: s.capacity, booked: s.bookedCount || 0, available: (s.bookedCount || 0) < s.capacity })) });
}

/* ============ التقارير التشغيلية ============ */

export async function reports(_req, res) {
  const today = new Date().toISOString().slice(0, 10);
  // الطلبات المتأخرة: حضور مسجل وموعد انقضى دون نتيجة (نستعلم بمعرفات المواعيد المنقضية)
  const pastSlotIds = (await LabSlot.find({ date: { $lt: today } }).select("_id")).map(s => s._id);
  const [customers, bookings, completed, cancelled, rejected, noShow, pendingReviews, lateOrders] = await Promise.all([
    User.countDocuments({ role: "patient" }),
    LabOrder.countDocuments(),
    LabOrder.countDocuments({ status: "completed" }),
    LabOrder.countDocuments({ status: "cancelled" }),
    LabOrder.countDocuments({ status: "rejected" }),
    LabOrder.countDocuments({ status: "no_show" }),
    TestResult.countDocuments({ reviewStatus: { $in: ["pending_review", "under_review", "reopened_for_correction"] } }),
    LabOrder.countDocuments({ status: "attended", slotId: { $in: pastSlotIds } })
  ]);
  // أداء المعامل: طلبات/مكتملة/متأخرة/متوسط زمن الإكمال
  const labPerformance = await LabOrder.aggregate([
    { $group: { _id: "$laboratoryId", total: { $sum: 1 }, completed: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, 1, 0] } }, cancelled: { $sum: { $cond: [{ $in: ["$status", ["cancelled", "rejected"]] }, 1, 0] } }, avgCompletionHours: { $avg: { $cond: [{ $eq: ["$status", "completed"] }, { $divide: [{ $subtract: ["$updatedAt", "$createdAt"] }, 3600000] }, null] } } } },
    { $sort: { total: -1 } }
  ]);
  const labUsers = await User.find({ role: "laboratory" }).select("name active");
  const labMap = new Map(labUsers.map(l => [String(l._id), l]));
  const labs = labPerformance.map(x => ({
    id: x._id, name: labMap.get(String(x._id))?.name || "معمل", active: labMap.get(String(x._id))?.active ?? false,
    total: x.total, completed: x.completed, cancelled: x.cancelled,
    avgCompletionHours: x.avgCompletionHours != null ? Math.round(x.avgCompletionHours * 10) / 10 : null
  }));
  // أداء الأطباء: مراجعات معتمدة ومتوسط زمن المراجعة
  const doctorPerformance = await MedicalReview.aggregate([
    { $match: { status: "sent" } },
    { $group: { _id: "$doctorId", reviews: { $sum: 1 }, avgReviewHours: { $avg: { $divide: [{ $subtract: ["$sentAt", "$createdAt"] }, 3600000] } } } },
    { $sort: { reviews: -1 } }
  ]);
  const doctorUsers = await User.find({ role: "doctor" }).select("name specialty active");
  const docMap = new Map(doctorUsers.map(d => [String(d._id), d]));
  const doctors = doctorPerformance.map(x => ({
    id: x._id, name: docMap.get(String(x._id))?.name || "طبيب", specialty: docMap.get(String(x._id))?.specialty || "", active: docMap.get(String(x._id))?.active ?? false,
    reviews: x.reviews, avgReviewHours: x.avgReviewHours != null ? Math.round(x.avgReviewHours * 10) / 10 : null
  }));
  // الباقات الأكثر طلبًا
  const topPackages = await LabOrder.aggregate([
    { $group: { _id: "$planSnapshot.name", count: { $sum: 1 }, revenue: { $sum: "$financial.price" } } },
    { $sort: { count: -1 } }, { $limit: 10 }
  ]);
  const cancellationRate = bookings ? Math.round((cancelled + rejected) / bookings * 100) : 0;
  const noShowRate = bookings ? Math.round(noShow / bookings * 100) : 0;
  res.json({
    customers, bookings, completed, cancelled, rejected, noShow, pendingReviews, lateOrders,
    cancellationRate, noShowRate, labs, doctors, topPackages
  });
}

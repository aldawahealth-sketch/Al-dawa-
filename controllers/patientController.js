import { normalizePhone, phoneTaken } from "../utils/phone.js";
import User from "../models/User.js";
import TestResult from "../models/TestResult.js";
import MedicalNote from "../models/MedicalNote.js";
import MedicalReview from "../models/MedicalReview.js";
import Notification from "../models/Notification.js";
import Plan from "../models/Plan.js";
import LabSlot from "../models/LabSlot.js";
import LabOrder from "../models/LabOrder.js";
import Beneficiary from "../models/Beneficiary.js";
import Complaint from "../models/Complaint.js";
import { writeAudit } from "../utils/audit.js";
import { releaseSlotSeat } from "../utils/slots.js";
import { autoRefundWalletOrder, payOrderFromWalletWithInvoice, InsufficientFundsError } from "../utils/walletService.js";

const todayStr = () => new Date().toISOString().slice(0, 10);

export async function profile(req, res) {
  const user = await User.findById(req.user._id).select("-password").populate("doctorId", "name email phone specialty");
  res.json({ profile: user });
}

export async function updateProfile(req, res) {
  try {
    const { name, phone, age, gender, bloodType, chronicDiseases, allergies, currentMedications } = req.body;
    const update = {};
    if (name !== undefined) { if (!String(name).trim()) return res.status(400).json({ message: "الاسم مطلوب" }); update.name = String(name).trim(); }
    // يُفحص التكرار فقط عند تغيير الرقم، حتى لا تتعطل تعديلات الحسابات القديمة
    if (phone !== undefined && normalizePhone(phone) !== normalizePhone(req.user.phone)) {
      if (await phoneTaken(phone, req.user._id)) return res.status(409).json({ message: "رقم الموبايل مستخدم بالفعل" });
      update.phone = normalizePhone(phone);
    }
    if (gender !== undefined) update.gender = gender;
    if (bloodType !== undefined) update.bloodType = bloodType;
    if (chronicDiseases !== undefined) update.chronicDiseases = String(chronicDiseases).slice(0, 1000);
    if (allergies !== undefined) update.allergies = String(allergies).slice(0, 1000);
    if (currentMedications !== undefined) update.currentMedications = String(currentMedications).slice(0, 1000);
    if (age !== undefined && age !== null && age !== "") {
      const n = Number(age);
      if (!Number.isFinite(n) || n < 0 || n > 120) return res.status(400).json({ message: "العمر غير صحيح" });
      update.age = n;
    } else if (age === "" || age === null) update.age = null;
    const user = await User.findByIdAndUpdate(req.user._id, update, { new: true, runValidators: true }).select("-password").populate("doctorId", "name email phone specialty");
    res.json({ profile: user });
  } catch (e) {
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع البيانات المدخلة" });
    res.status(500).json({ message: "تعذر تحديث البيانات" });
  }
}

export async function myResults(req, res) {
  const filter = { patientId: req.user._id };
  if (req.query.beneficiaryId === "self") filter.beneficiaryId = { $in: [null, undefined] };
  else if (req.query.beneficiaryId) {
    const ben = await Beneficiary.findOne({ _id: req.query.beneficiaryId, patientId: req.user._id }).select("_id name");
    if (!ben) return res.status(404).json({ message: "المستفيد غير موجود على حسابك" });
    filter.beneficiaryId = ben._id;
  }
  const results = await TestResult.find(filter).select("-storedName -versions.storedName")
    .populate("laboratoryId", "name").populate("beneficiaryId", "name relation").sort({ createdAt: -1 });
  // إرفاق آخر مراجعة طبية معتمدة لكل نتيجة (المعروضة للعميل حصرًا)
  const withReviews = await Promise.all(results.map(async r => {
    const review = await MedicalReview.findOne({ resultId: r._id, status: "sent" }).populate("doctorId", "name specialty").sort({ sentAt: -1 });
    return { ...r.toObject(), beneficiaryName: r.beneficiaryId?.name || null, review: review ? { note: review.note, recommendations: review.recommendations, followUpPlan: review.followUpPlan, followUpDate: review.followUpDate, version: review.version, sentAt: review.sentAt, doctor: review.doctorId } : null };
  }));
  res.json({ results: withReviews });
}

export async function myNotes(req, res) {
  const notes = await MedicalNote.find({ patientId: req.user._id }).populate("doctorId", "name specialty").sort({ createdAt: -1 });
  res.json({ notes });
}

export async function requestCorrection(req, res) {
  try {
    const { note } = req.body;
    if (!note?.trim()) return res.status(400).json({ message: "اكتب سبب طلب التصحيح" });
    const result = await TestResult.findOne({ _id: req.params.id, patientId: req.user._id });
    if (!result) return res.status(404).json({ message: "النتيجة غير موجودة" });
    if (result.status !== "available") return res.status(409).json({ message: "يوجد طلب تصحيح سابق لهذه النتيجة أو تم إغلاقه" });
    result.status = "correction_requested";
    result.correctionNote = note.trim().slice(0, 1000);
    result.reviewStatus = "reopened_for_correction"; // إعادة فتح دورة المراجعة الطبية بعد التصحيح
    await result.save();
    await writeAudit(req, "correction.requested", "TestResult", result._id, `طلب المريض تصحيح ${result.testName}`);
    const labUsers = await User.find({ role: "laboratory", active: true }).select("_id");
    const notices = labUsers.map(lab => ({ userId: lab._id, type: "correction", title: "طلب تصحيح تقرير", message: `طلب المريض مراجعة تقرير ${result.testName}.`, relatedResult: result._id }));
    if (labUsers.length) await Notification.insertMany(notices);
    if (req.user.doctorId) await Notification.create({ userId: req.user.doctorId, type: "correction", title: "طلب مراجعة تقرير", message: `طلب المريض مراجعة تقرير ${result.testName}.`, relatedResult: result._id });
    res.json({ message: "تم إرسال طلب التصحيح إلى المعمل" });
  } catch { res.status(500).json({ message: "تعذر إرسال الطلب" }); }
}

/* ============ دورة الباقات والحجوزات — جانب العميل ============ */

// المعامل النشطة المتاحة للحجز (تعدد معامل مع عزل بيانات كل معمل)
export async function listLabs(_req, res) {
  const labs = await User.find({ role: "laboratory", active: true }).select("name email phone");
  res.json({ labs });
}

// الباقات النشطة المتاحة للحجز (مع عرض المعامل التي تقدمها)
export async function listActivePlans(_req, res) {
  const plans = await Plan.find({ active: true, approvalStatus: { $nin: ["pending", "changes_requested"] } }).select("name description price durationDays features analyses laboratoryIds").sort({ price: 1 });
  res.json({ plans });
}

// المواعيد المتاحة لمعمل محدد (أو كل المعامل النشطة) مع السعة الفعلية الذرية
export async function listAvailableSlots(req, res) {
  const filter = { date: { $gte: todayStr() }, closed: { $ne: true } };
  if (req.query.laboratoryId) filter.laboratoryId = req.query.laboratoryId;
  else {
    const labs = await User.find({ role: "laboratory", active: true }).select("_id");
    if (!labs.length) return res.json({ slots: [] });
    filter.laboratoryId = { $in: labs.map(l => l._id) };
  }
  const slots = await LabSlot.find(filter).populate("laboratoryId", "name").sort({ date: 1, time: 1 }).limit(200);
  const available = slots
    .filter(s => (s.bookedCount || 0) < s.capacity)
    .map(s => ({ _id: s._id, date: s.date, time: s.time, capacity: s.capacity, booked: s.bookedCount || 0, note: s.note, durationMinutes: s.durationMinutes, laboratory: s.laboratoryId?.name || "", laboratoryId: s.laboratoryId?._id }));
  res.json({ slots: available });
}

// إنشاء طلب حجز — حجز السعة ذريًا (findOneAndUpdate بشرط $expr) يمنع تجاوز السعة عند التزامن
export async function createOrder(req, res) {
  try {
    const { planId, slotId, beneficiaryId, beneficiaryName, beneficiaryAge, beneficiaryGender, patientNote } = req.body;
    if (!planId || !slotId) return res.status(400).json({ message: "اختر الباقة والموعد" });

    const slot = await LabSlot.findById(slotId).populate("laboratoryId", "name active role");
    if (!slot) return res.status(404).json({ message: "الموعد غير متاح" });
    const lab = slot.laboratoryId;
    if (!lab || lab.role !== "laboratory" || !lab.active) return res.status(400).json({ message: "الموعد غير متاح حاليًا" });

    // الباقة: متاحة ونشطة وصالحة زمنيًا ومعملنا يقدمها
    const plan = await Plan.findOne({ _id: planId, active: true, approvalStatus: { $nin: ["pending", "changes_requested"] } });
    if (!plan) return res.status(404).json({ message: "الباقة غير متاحة" });
    if (plan.validUntil && new Date(plan.validUntil) < new Date()) return res.status(409).json({ message: "انتهت صلاحية عرض هذه الباقة" });
    if (plan.laboratoryIds?.length && !plan.laboratoryIds.some(id => String(id) === String(lab._id)))
      return res.status(409).json({ message: "هذه الباقة غير متاحة لدى المعمل المختار" });

    // منع الحجز في موعد انتهى أو مغلق
    if (slot.date < todayStr()) return res.status(409).json({ message: "لا يمكن الحجز في موعد انتهى بالفعل" });
    if (slot.closed) return res.status(409).json({ message: "هذا الموعد مغلق لاستقبال الحجوزات" });

    // المستفيد: صاحب الحساب (self/null) أو أحد أفراد أسرته المسجلين — منع اختلاط الملفات
    let benName, benAge = null, benGender = "", benId = null;
    if (beneficiaryId && beneficiaryId !== "self") {
      const ben = await Beneficiary.findOne({ _id: beneficiaryId, patientId: req.user._id, active: true });
      if (!ben) return res.status(404).json({ message: "المستفيد غير موجود على حسابك" });
      benId = ben._id; benName = ben.name; benAge = ben.age; benGender = ben.gender || "";
    } else if (beneficiaryName?.trim()) {
      benName = beneficiaryName.trim().slice(0, 120); // توافق تاريخي: اسم نصي (لصاحب الحساب)
      benAge = beneficiaryAge === undefined || beneficiaryAge === "" || beneficiaryAge === null ? null : Number(beneficiaryAge);
      benGender = beneficiaryGender || "";
    } else {
      benName = req.user.name; benAge = req.user.age ?? null; benGender = req.user.gender || ""; // الافتراضي: صاحب الحساب نفسه
    }

    // منع تكرار الطلب عند إعادة إرسال نفس الطلب (double-click / إعادة تحميل):
    // طلب مطابق (نفس العميل+الباقة+الموعد+المستفيد) لا يزال قائمًا خلال 60 ثانية يُرفض 409
    const duplicate = await LabOrder.findOne({
      patientId: req.user._id, planId, slotId,
      beneficiaryId: benId === null ? { $in: [null, undefined] } : benId,
      status: { $in: ["pending", "confirmed"] },
      createdAt: { $gte: new Date(Date.now() - 60 * 1000) }
    }).select("_id");
    if (duplicate) return res.status(409).json({ message: "طلب مطابق أُنشئ للتو — تحقق من قائمة طلباتك قبل الإعادة" });

    // الحجز الذري للمقعد: شرط السعة داخل التحديث نفسه — لا يمكن لطلبين متزامنين أخذ آخر مقعد
    const booked = await LabSlot.findOneAndUpdate(
      { _id: slot._id, closed: { $ne: true }, $expr: { $lt: ["$bookedCount", "$capacity"] } },
      { $inc: { bookedCount: 1 } }, { new: true }
    );
    if (!booked) return res.status(409).json({ message: "هذا الموعد محجوز بالفعل، اختر موعدًا آخر" });

    // اللقطة المالية تُحسب مرة واحدة عند الإنشاء (لا تتغير مع تعديل الباقة لاحقًا)
    const settings = await (await import("../models/FinancialSettings.js")).getFinancialSettings();
    const rate = plan.commissionRate ?? settings.commissionRate;
    const price = plan.price || 0;
    const commissionAmount = Math.round(price * rate * 100) / 100;
    const doctorFee = plan.doctorFee || 0;
    const financial = {
      price, labCost: plan.labCost || 0, doctorFee,
      commissionRate: rate, commissionAmount,
      labNet: Math.round((price - commissionAmount - doctorFee) * 100) / 100,
      doctorNet: doctorFee, platformNet: commissionAmount, currency: settings.currency || "EGP"
    };

    // الطبيب المسؤول عن هذا الطلب: طبيب العميل الحالي (يمكن للإدارة تغييره لاحقًا مع تسجيل السبب)
    const patient = await User.findById(req.user._id).select("name doctorId");

    const order = await LabOrder.create({
      patientId: req.user._id, laboratoryId: lab._id, planId: plan._id, slotId: slot._id,
      doctorId: null, beneficiaryId: benId,
      planSnapshot: { name: plan.name, price: plan.price, durationDays: plan.durationDays },
      financial, beneficiaryName: benName, beneficiaryAge: benAge, beneficiaryGender: benGender,
      patientNote: String(patientNote || "").slice(0, 1000),
      events: [{ type: "created", actorId: req.user._id, actorRole: "patient", to: "pending", note: "إنشاء الطلب", at: new Date() }]
    }).catch(async () => { await releaseSlotSeat(slot._id); return null; });
    if (!order) return res.status(400).json({ message: "راجع بيانات الطلب" });

    // الخصم من المحفظة جزء من إنشاء الطلب: لو فشل يُلغى الطلب ويتحرر الموعد
    if (price > 0) {
      try {
        const { payment } = await payOrderFromWalletWithInvoice({ order, patient: req.user, actor: { id: req.user._id, name: req.user.name, role: "patient" } });
        order.paymentStatus = "paid_by_wallet"; order.invoiceNo = payment.invoiceNo;
        try {
          await LabOrder.updateOne({ _id: order._id }, {
            $inc: { __v: 1 }, $set: { paymentStatus: "paid_by_wallet", invoiceNo: payment.invoiceNo },
            $push: { events: { type: "wallet_payment", actorId: req.user._id, actorRole: "patient", from: "unpaid", to: "paid_by_wallet", note: `${price} ج — فاتورة ${payment.invoiceNo}`, at: new Date() } }
          });
          await writeAudit(req, "wallet.order_paid", "Payment", payment._id, `دفع ${price} ج من المحفظة للطلب ${order._id} — فاتورة ${payment.invoiceNo}`);
        } catch (e) { console.error("createOrder after payment:", String(order._id), payment.invoiceNo, e.message); }
      } catch (e) {
        await LabOrder.deleteOne({ _id: order._id });
        await releaseSlotSeat(slot._id);
        if (e instanceof InsufficientFundsError) return res.status(409).json({ message: "رصيد المحفظة غير كافٍ — اشحن المحفظة ثم أعد الحجز" });
        throw e;
      }
    }

    await Notification.create({ userId: lab._id, type: "order", title: "طلب حجز جديد", message: `طلب المريض ${req.user.name} حجز باقة ${plan.name} (موعد ${slot.date} ${slot.time})${benId ? ` للمستفيد ${benName}` : ""}.`, relatedOrder: order._id });
    await writeAudit(req, "order.created", "LabOrder", order._id, `طلب حجز باقة ${plan.name} — موعد ${slot.date} ${slot.time}${benId ? ` — مستفيد: ${benName}` : ""}`);
    res.status(201).json({ order, message: "تم إنشاء طلب الحجز وسيؤكد المعمل موعده" });
  } catch (e) {
    if (e.name === "ValidationError") return res.status(400).json({ message: "راجع بيانات الطلب" });
    res.status(500).json({ message: "تعذر إنشاء الطلب" });
  }
}

export async function myOrders(req, res) {
  const orders = await LabOrder.find({ patientId: req.user._id })
    .populate("slotId", "date time")
    .populate("laboratoryId", "name")
    .populate("doctorId", "name specialty")
    .populate("beneficiaryId", "name relation")
    .populate("rescheduleRequestedSlotId", "date time")
    .sort({ createdAt: -1 });
  res.json({ orders });
}

// إلغاء الطلب من العميل — يحرر السعة فورًا ويسترد تلقائيًا أي دفعة محفظة (قبل تنفيذ الخدمة)
export async function cancelOrder(req, res) {
  try {
    const order = await LabOrder.findOne({ _id: req.params.orderId, patientId: req.user._id });
    if (!order) return res.status(404).json({ message: "الطلب غير موجود" });
    if (!["pending", "confirmed", "reschedule_requested"].includes(order.status)) return res.status(409).json({ message: "لا يمكن إلغاء الطلب في هذه المرحلة" });
    const from = order.status;
    order.status = "cancelled"; order.cancelledBy = "patient";
    order.events.push({ type: "cancelled", actorId: req.user._id, actorRole: "patient", from, to: "cancelled", at: new Date() });
    await order.save();
    await releaseSlotSeat(order.slotId); // تحرير السعة مرة واحدة (بحد أدنى صفر)
    await Notification.create({ userId: order.laboratoryId, type: "order", title: "إلغاء حجز", message: `ألغى المريض ${req.user.name} طلب حجز باقة ${order.planSnapshot?.name || ""}.`, relatedOrder: order._id });
    await writeAudit(req, "order.cancelled", "LabOrder", order._id, `إلغاء طلب حجز باقة ${order.planSnapshot?.name || ""} بواسطة المريض — تم تحرير سعة الموعد`);
    // استرداد تلقائي موثق إذا كان الطلب مدفوعًا من المحفظة (الخدمة لم تبدأ — المستحقات ما زالت معلقة)
    if (order.paymentStatus === "paid_by_wallet") {
      const rr = await autoRefundWalletOrder({ order, actor: { id: req.user._id, name: req.user.name, role: "patient" }, reason: `إلغاء العميل للطلب قبل تنفيذ الخدمة` });
      if (rr.refunded) {
        await Notification.create({ userId: order.patientId, type: "payment", title: "استرداد قيمة طلبك إلى محفظتك", message: `أُلغي طلب باقة ${order.planSnapshot?.name || ""} وأُعيد مبلغه كاملًا (${order.financial?.price ?? order.planSnapshot?.price ?? 0} ج) إلى محفظتك — عملية موثقة في دفتر معاملاتك.`, relatedOrder: order._id });
        return res.json({ message: "تم إلغاء الطلب وتحرير مقعد الموعد واسترداد المبلغ إلى محفظتك", order: await LabOrder.findById(order._id) });
      }
      await LabOrder.updateOne({ _id: order._id }, { $push: { events: { type: "refund_pending_admin", actorRole: "system", note: "تعذر الاسترداد التلقائي — يحتاج قرارًا إداريًا موثقًا", at: new Date() } } });
    }
    res.json({ message: "تم إلغاء الطلب وتحرير مقعد الموعد", order });
  } catch { res.status(500).json({ message: "تعذر إلغاء الطلب" }); }
}

// طلب إعادة جدولة الموعد من العميل — يوافق المعمل على الموعد الجديد
export async function requestReschedule(req, res) {
  try {
    const { newSlotId, reason } = req.body;
    if (!newSlotId) return res.status(400).json({ message: "اختر الموعد الجديد المطلوب" });
    if (!String(reason || "").trim()) return res.status(400).json({ message: "اكتب سبب طلب إعادة الجدولة" });
    const order = await LabOrder.findOne({ _id: req.params.orderId, patientId: req.user._id });
    if (!order) return res.status(404).json({ message: "الطلب غير موجود" });
    if (!["pending", "confirmed"].includes(order.status)) return res.status(409).json({ message: "إعادة الجدولة متاحة قبل الحضور فقط" });
    if (String(order.slotId) === String(newSlotId)) return res.status(400).json({ message: "الموعد الجديد مطابق للموعد الحالي" });
    const newSlot = await LabSlot.findOne({ _id: newSlotId, laboratoryId: order.laboratoryId, closed: { $ne: true }, date: { $gte: todayStr() } });
    if (!newSlot) return res.status(404).json({ message: "الموعد الجديد غير متاح لدى هذا المعمل" });
    if ((newSlot.bookedCount || 0) >= newSlot.capacity) return res.status(409).json({ message: "الموعد الجديد ممتلئ، اختر موعدًا آخر" });
    const from = order.status;
    order.status = "reschedule_requested";
    order.rescheduleRequestedSlotId = newSlot._id;
    order.rescheduleReason = String(reason).trim().slice(0, 500);
    order.events.push({ type: "reschedule_requested", actorId: req.user._id, actorRole: "patient", from, to: "reschedule_requested", note: order.rescheduleReason, at: new Date() });
    await order.save();
    await Notification.create({ userId: order.laboratoryId, type: "order", title: "طلب إعادة جدولة", message: `طلب المريض ${req.user.name} نقل موعد باقة ${order.planSnapshot?.name || ""} إلى ${newSlot.date} ${newSlot.time}. السبب: ${order.rescheduleReason}`, relatedOrder: order._id });
    await writeAudit(req, "order.reschedule_requested", "LabOrder", order._id, `طلب عميل إعادة جدولة إلى ${newSlot.date} ${newSlot.time}`);
    res.json({ message: "تم إرسال طلب إعادة الجدولة للمعمل", order });
  } catch { res.status(500).json({ message: "تعذر إرسال الطلب" }); }
}

/* ============ الشكاوى ============ */
export async function submitComplaint(req, res) {
  try {
    const { category, subject, message } = req.body;
    if (!subject?.trim() || !message?.trim()) return res.status(400).json({ message: "اكتب عنوان الشكوى ونصها" });
    const complaint = await Complaint.create({
      patientId: req.user._id, name: req.user.name, email: req.user.email,
      category: ["service_quality", "lab_result", "billing", "other"].includes(category) ? category : "other",
      subject: subject.trim().slice(0, 180), message: message.trim().slice(0, 3000)
    });
    const admins = await User.find({ role: "admin", active: true }).select("_id");
    if (admins.length) await Notification.insertMany(admins.map(a => ({ userId: a._id, type: "complaint", title: "شكوى جديدة", message: `شكوى جديدة من ${req.user.name}: ${complaint.subject}` })));
    await writeAudit(req, "complaint.submitted", "Complaint", complaint._id, `شكوى جديدة: ${complaint.subject}`);
    res.status(201).json({ complaint, message: "تم استلام شكواك وسيصل الرد عبر الإشعارات" });
  } catch { res.status(500).json({ message: "تعذر إرسال الشكوى" }); }
}

export async function myComplaints(req, res) {
  const complaints = await Complaint.find({ patientId: req.user._id }).sort({ createdAt: -1 });
  res.json({ complaints });
}

// اعتراض/تظلم على قرار الشكوى
export async function escalateComplaint(req, res) {
  try {
    const complaint = await Complaint.findOne({ _id: req.params.id, patientId: req.user._id });
    if (!complaint) return res.status(404).json({ message: "الشكوى غير موجودة" });
    if (!["resolved", "closed"].includes(complaint.status)) return res.status(409).json({ message: "الاعتراض متاح بعد إصدار قرار في الشكوى" });
    complaint.status = "escalated"; complaint.escalatedAt = new Date();
    await complaint.save();
    const admins = await User.find({ role: "admin", active: true }).select("_id");
    if (admins.length) await Notification.insertMany(admins.map(a => ({ userId: a._id, type: "complaint", title: "تظلم على قرار شكوى", message: `قدّم ${req.user.name} تظلمًا على قرار الشكوى: ${complaint.subject}` })));
    await writeAudit(req, "complaint.escalated", "Complaint", complaint._id, `تظلم العميل على قرار الشكوى: ${complaint.subject}`);
    res.json({ message: "تم تسجيل تظلمك وسيُراجع القرار", complaint });
  } catch { res.status(500).json({ message: "تعذر تسجيل التظلم" }); }
}

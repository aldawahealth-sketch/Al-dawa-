import FinancialSettings, { getFinancialSettings } from "../models/FinancialSettings.js";
import LabOrder from "../models/LabOrder.js";
import Payment from "../models/Payment.js";
import User from "../models/User.js";
import Notification from "../models/Notification.js";
import { writeAudit } from "../utils/audit.js";
import { refundWalletPayment } from "../utils/walletService.js";

// قراءة إعدادات النظام المالي
export async function getSettings(_req, res) {
  const settings = await getFinancialSettings();
  res.json({ settings });
}

// تعديل نسبة العمولة (تسري على الطلبات الجديدة فقط) — كل تعديل يوثق
export async function updateSettings(req, res) {
  try {
    const { commissionRate, payAtAttendance } = req.body;
    const settings = await getFinancialSettings();
    const changes = [];
    const before = { commissionRate: settings.commissionRate, payAtAttendance: settings.payAtAttendance };
    if (commissionRate !== undefined) {
      const rate = Number(commissionRate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 0.9) return res.status(400).json({ message: "نسبة العمولة بين 0 و 90%" });
      if (rate !== settings.commissionRate) {
        settings.history.push({ commissionRate: settings.commissionRate, changedAt: new Date(), changedBy: req.user.name });
        settings.commissionRate = rate;
        changes.push(`نسبة العمولة ${(rate * 100).toFixed(1)}%`);
      }
    }
    if (payAtAttendance !== undefined) { settings.payAtAttendance = Boolean(payAtAttendance); changes.push("سياسة الدفع عند الحضور"); }
    settings.updatedBy = req.user._id;
    await settings.save();
    await writeAudit(req, "financial.settings_updated", "FinancialSettings", settings._id, `تحديث الإعدادات المالية: ${changes.join("، ") || "لا تغييرات"} — تسري على الطلبات الجديدة فقط`, { before, after: { commissionRate: settings.commissionRate, payAtAttendance: settings.payAtAttendance } });
    res.json({ settings, message: "تم تحديث الإعدادات المالية (تسري على الطلبات الجديدة فقط)" });
  } catch { res.status(500).json({ message: "تعذر تحديث الإعدادات" }); }
}

// ملخص مالي شامل: إجمالي حسب اللقطة المالية + المدفوع الفعلي + المستحقات
export async function financialReport(_req, res) {
  const [totals, paid, refunded, ordersWithPayment, perLab, perDoctor] = await Promise.all([
    LabOrder.aggregate([
      { $group: { _id: null, grossRevenue: { $sum: "$financial.price" }, commission: { $sum: "$financial.commissionAmount" }, doctorFees: { $sum: "$financial.doctorFee" }, labDues: { $sum: "$financial.labNet" }, orders: { $sum: 1 } } }
    ]),
    Payment.aggregate([{ $match: { status: "confirmed" } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]),
    Payment.aggregate([{ $match: { status: "refunded" } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]),
    LabOrder.countDocuments({ paymentStatus: "paid_at_attendance" }),
    LabOrder.aggregate([
      { $group: { _id: "$laboratoryId", orders: { $sum: 1 }, labDues: { $sum: "$financial.labNet" }, gross: { $sum: "$financial.price" } } },
      { $sort: { labDues: -1 } }
    ]),
    LabOrder.aggregate([
      { $match: { doctorId: { $ne: null } } },
      { $group: { _id: "$doctorId", orders: { $sum: 1 }, fees: { $sum: "$financial.doctorFee" } } },
      { $sort: { fees: -1 } }
    ])
  ]);
  const labUsers = await User.find({ role: "laboratory" }).select("name active");
  const docUsers = await User.find({ role: "doctor" }).select("name specialty active");
  const labMap = new Map(labUsers.map(l => [String(l._id), l]));
  const docMap = new Map(docUsers.map(d => [String(d._id), d]));
  const t = totals[0] || { grossRevenue: 0, commission: 0, doctorFees: 0, labDues: 0, orders: 0 };
  res.json({
    totals: {
      orders: t.orders, grossRevenue: Math.round(t.grossRevenue * 100) / 100,
      commission: Math.round(t.commission * 100) / 100,
      doctorFees: Math.round(t.doctorFees * 100) / 100,
      labDues: Math.round(t.labDues * 100) / 100,
      collected: Math.round((paid[0]?.total || 0) * 100) / 100, collectedCount: paid[0]?.count || 0,
      refunded: Math.round((refunded[0]?.total || 0) * 100) / 100, refundedCount: refunded[0]?.count || 0,
      ordersWithPayment
    },
    perLab: perLab.map(x => ({ id: x._id, name: labMap.get(String(x._id))?.name || "معمل", active: labMap.get(String(x._id))?.active ?? false, orders: x.orders, labDues: Math.round(x.labDues * 100) / 100, gross: Math.round(x.gross * 100) / 100 })),
    perDoctor: perDoctor.map(x => ({ id: x._id, name: docMap.get(String(x._id))?.name || "طبيب", specialty: docMap.get(String(x._id))?.specialty || "", orders: x.orders, fees: Math.round(x.fees * 100) / 100 })),
    note: "العمولة تُحسب مرة واحدة عند إنشاء كل طلب من اللقطة المالية المحفوظة — لا تتأثر الطلبات القديمة بتعديل النسبة"
  });
}

// تسويات الطلبات (تفصيلية مع ترقيم)
export async function settlements(req, res) {
  const filter = {};
  if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
  if (req.query.laboratoryId) filter.laboratoryId = req.query.laboratoryId;
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(5, Number(req.query.limit) || 30));
  const total = await LabOrder.countDocuments(filter);
  const orders = await LabOrder.find(filter).select("planSnapshot financial paymentStatus invoiceNo createdAt status beneficiaryName")
    .populate("laboratoryId", "name").populate("doctorId", "name")
    .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit);
  res.json({ orders, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

// استرداد دفعة (موثق بالكامل) — ذري: تبديل حالة الدفعة بشرط confirmed يمنع الاسترداد المزدوج
export async function refundPayment(req, res) {
  try {
    const { note } = req.body;
    // الدفعة المدفوعة من المحفظة لها مسار استرداد خاص يعكس التوزيع المالي كاملاً
    const payment = await Payment.findOne({ orderId: req.params.orderId, status: "confirmed" });
    if (!payment) return res.status(404).json({ message: "لا يوجد دفع مؤكد لهذا الطلب" });
    const order = await LabOrder.findById(req.params.orderId);
    if (!order) return res.status(404).json({ message: "الطلب غير موجود" });

    if (payment.method === "wallet") {
      // استرداد مدفوعات المحفظة مسموح قبل بدء تنفيذ الخدمة أو بعد إلغاء الطلب
      // (المستحقات المعلقة لم تُحرر — التوزيع قابل للعكس الكامل الموثق).
      // الحالات الجارية (حضور/اكتمال) تحتاج إرجاعًا إداريًا لمرحلة سابقة أولًا.
      const refundable = ["pending", "confirmed", "reschedule_requested", "rescheduled", "cancelled", "rejected", "no_show"];
      if (!refundable.includes(order.status))
        return res.status(409).json({ message: "لا يمكن استرداد مدفوع المحفظة بعد بدء تنفيذ الخدمة — أرجع الطلب لمرحلة سابقة أولًا أو استخدم التعديل الموثق" });
      // الحارس الذري: تبديل حالة الدفعة confirmed→refunded — عملية واحدة فقط تنجح
      const flip = await Payment.updateOne(
        { _id: payment._id, status: "confirmed" },
        { status: "refunded", refundedAt: new Date(), refundedBy: req.user._id, refundNote: String(note || "").slice(0, 500) }
      );
      if (flip.modifiedCount !== 1) return res.status(409).json({ message: "عُالج استرداد هذا الطلب للتو — لا يمكن مرتين" });
      try {
        await refundWalletPayment({ order, actor: { id: req.user._id, name: req.user.name, role: req.user.role }, reason: note });
      } catch (e) {
        await Payment.updateOne({ _id: payment._id, status: "refunded" }, { status: "confirmed", refundedAt: null, refundedBy: null, refundNote: "" });
        console.error("refundWalletPayment:", e.message);
        return res.status(500).json({ message: "تعذر عكس التوزيع المالي — أُعيدت الدفعة لحالتها" });
      }
      await LabOrder.updateOne({ _id: order._id }, { paymentStatus: "refunded", $push: { events: { type: "payment_refunded", actorId: req.user._id, actorRole: "admin", from: "paid_by_wallet", to: "refunded", note: `استرداد مدفوع المحفظة${note ? ` — ${String(note).slice(0, 300)}` : ""}`, at: new Date() } } });
      await Notification.create({ userId: payment.patientId, type: "payment", title: "استرداد دفعة إلى محفظتك", message: `استُرد مبلغ ${payment.amount} ج إلى محفظتك للطلب رقم ${payment.invoiceNo || ""}.${String(note || "").trim() ? ` السبب: ${String(note).trim().slice(0, 300)}` : ""}` });
      await writeAudit(req, "payment.refunded_wallet", "Payment", payment._id, `استرداد دفعة محفظة ${payment.amount} ج — فاتورة ${payment.invoiceNo} (عكس التوزيع كاملًا). ${String(note || "").trim().slice(0, 300)}`);
      return res.json({ payment: await Payment.findById(payment._id), message: "تم الاسترداد وعكس التوزيع المالي كاملًا إلى محفظة العميل" });
    }

    // دفع نقدي/بنكي: تبديل ذري يمنع الاسترداد المزدوج المتزامن
    const refunded = await Payment.findOneAndUpdate(
      { _id: payment._id, status: "confirmed" },
      { status: "refunded", refundedAt: new Date(), refundedBy: req.user._id, refundNote: String(note || "").slice(0, 500) },
      { new: true }
    );
    if (!refunded) return res.status(409).json({ message: "عُالج استرداد هذا الطلب للتو — لا يمكن مرتين" });
    await LabOrder.updateOne({ _id: req.params.orderId }, { paymentStatus: "refunded" });
    await Notification.create({ userId: payment.patientId, type: "payment", title: "استرداد دفعة", message: `تم تسجيل استرداد مبلغ ${payment.amount} جنيه للطلب رقم ${payment.invoiceNo || ""}.${String(note || "").trim() ? ` السبب: ${String(note).trim().slice(0, 300)}` : ""}` });
    await writeAudit(req, "payment.refunded", "Payment", payment._id, `استرداد دفعة ${payment.amount} جنيه — فاتورة ${payment.invoiceNo}. ${String(note || "").trim().slice(0, 300)}`);
    res.json({ payment: refunded, message: "تم تسجيل الاسترداد" });
  } catch (e) { console.error("refundPayment error:", e); res.status(500).json({ message: "تعذر تسجيل الاسترداد" }); }
}

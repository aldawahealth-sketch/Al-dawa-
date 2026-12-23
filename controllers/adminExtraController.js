import ContactMessage from '../models/ContactMessage.js';
import Plan from '../models/Plan.js';
import AuditLog from '../models/AuditLog.js';
import LabOrder from '../models/LabOrder.js';
import { writeAudit } from '../utils/audit.js';

export async function createContactMessage(req, res) {
  try {
    const { name, email, subject, message } = req.body;
    if (!name?.trim() || !email?.trim() || !message?.trim()) return res.status(400).json({ message: 'اكتب الاسم والبريد والرسالة' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return res.status(400).json({ message: 'صيغة البريد الإلكتروني غير صحيحة' });
    const saved = await ContactMessage.create({ name: name.trim().slice(0, 120), email, subject, message: message.trim().slice(0, 4000) });
    await writeAudit(req, 'contact.message_received', 'ContactMessage', saved._id, `رسالة تواصل جديدة من ${name}`);
    res.status(201).json({ message: 'تم إرسال رسالتك بنجاح', id: saved._id });
  } catch { res.status(500).json({ message: 'تعذر إرسال الرسالة' }); }
}

export async function listMessages(_req, res) { const messages = await ContactMessage.find().sort({ createdAt: -1 }).limit(300); res.json({ messages }); }

export async function updateMessage(req, res) {
  try {
    const { status, adminNote } = req.body;
    if (!['new', 'read', 'replied', 'closed'].includes(status)) return res.status(400).json({ message: 'حالة الرسالة غير صحيحة' });
    const message = await ContactMessage.findByIdAndUpdate(req.params.id, { status, adminNote: adminNote !== undefined ? String(adminNote).slice(0, 1000) : undefined }, { new: true, runValidators: true });
    if (!message) return res.status(404).json({ message: 'الرسالة غير موجودة' });
    await writeAudit(req, 'contact.message_updated', 'ContactMessage', message._id, `تحديث حالة رسالة ${message.email} إلى ${status}`);
    res.json({ message: 'تم تحديث الرسالة', item: message });
  } catch { res.status(500).json({ message: 'تعذر تحديث الرسالة' }); }
}

export async function listPlans(_req, res) { const plans = await Plan.find().populate('laboratoryIds', 'name').sort({ createdAt: -1 }); res.json({ plans }); }

function validatePlanInput(body, { partial = false } = {}) {
  const update = {};
  if (body.name !== undefined) { if (!String(body.name).trim()) return { error: 'اسم الباقة مطلوب' }; update.name = String(body.name).trim().slice(0, 100); }
  if (body.description !== undefined) update.description = String(body.description).slice(0, 1000);
  if (body.price !== undefined) { const p = Number(body.price); if (!Number.isFinite(p) || p < 0) return { error: 'السعر غير صحيح' }; update.price = p; }
  if (body.durationDays !== undefined) { const d = Number(body.durationDays); if (!Number.isInteger(d) || d < 1) return { error: 'المدة يجب أن تكون يومًا واحدًا على الأقل' }; update.durationDays = d; }
  if (body.features !== undefined) { if (!Array.isArray(body.features) || body.features.some(f => typeof f !== 'string')) return { error: 'المميزات يجب أن تكون قائمة نصوص' }; update.features = body.features.map(f => f.slice(0, 200)).filter(Boolean); }
  if (body.analyses !== undefined) { if (!Array.isArray(body.analyses) || body.analyses.some(a => typeof a !== 'string')) return { error: 'التحاليل يجب أن تكون قائمة نصوص' }; update.analyses = body.analyses.map(a => a.slice(0, 120)).filter(Boolean); }
  if (body.labCost !== undefined) { const c = Number(body.labCost); if (!Number.isFinite(c) || c < 0) return { error: 'تكلفة التحاليل غير صحيحة' }; update.labCost = c; }
  if (body.doctorFee !== undefined) { const f = Number(body.doctorFee); if (!Number.isFinite(f) || f < 0) return { error: 'أتعاب الطبيب غير صحيحة' }; update.doctorFee = f; }
  if (body.commissionRate !== undefined) { if (body.commissionRate === null || body.commissionRate === '') { update.commissionRate = null; } else { const r = Number(body.commissionRate); if (!Number.isFinite(r) || r < 0 || r > 0.9) return { error: 'نسبة العمولة بين 0 و 90%' }; update.commissionRate = r; } }
  if (body.validUntil !== undefined) update.validUntil = body.validUntil || null;
  if (body.laboratoryIds !== undefined) { if (!Array.isArray(body.laboratoryIds)) return { error: 'المعامل يجب أن تكون قائمة' }; update.laboratoryIds = body.laboratoryIds.filter(Boolean); }
  if (body.reviewerDoctorId !== undefined) update.reviewerDoctorId = body.reviewerDoctorId || null;
  if (body.active !== undefined) update.active = Boolean(body.active);
  if (!partial && body.name === undefined) return { error: 'اسم الباقة مطلوب' };
  return { update };
}

export async function createPlan(req, res) {
  try {
    const { error, update } = validatePlanInput(req.body);
    if (error) return res.status(400).json({ message: error });
    const plan = await Plan.create({ ...update, approvalStatus: 'pending', active: false });
    await writeAudit(req, 'plan.created', 'Plan', plan._id, `إنشاء الباقة ${plan.name}`);
    res.status(201).json({ plan, message: 'تم إنشاء الباقة وإرسالها للطبيب للاعتماد' });
  } catch (e) {
    if (e.name === 'ValidationError') return res.status(400).json({ message: 'راجع بيانات الباقة' });
    res.status(500).json({ message: 'تعذر حفظ الباقة' });
  }
}

export async function updatePlan(req, res) {
  try {
    const { error, update } = validatePlanInput(req.body, { partial: true });
    if (error) return res.status(400).json({ message: error });
    if (!Object.keys(update).length) return res.status(400).json({ message: 'لا توجد بيانات للتحديث' });
    const plan = await Plan.findById(req.params.id);
    if (!plan) return res.status(404).json({ message: 'الباقة غير موجودة' });
    const before = JSON.stringify([plan.analyses, plan.description, plan.laboratoryIds]);
    plan.set(update);
    // تغيير المحتوى الطبي أو المعمل يلغي الاعتماد السابق
    if (before !== JSON.stringify([plan.analyses, plan.description, plan.laboratoryIds])) plan.approvalStatus = 'pending';
    if (plan.approvalStatus !== 'approved') {
      if (update.active === true && Object.keys(update).length === 1) return res.status(409).json({ message: 'لا يمكن نشر الباقة قبل اعتماد الطبيب' });
      plan.active = false;
    }
    await plan.save();
    await writeAudit(req, 'plan.updated', 'Plan', plan._id, `تحديث الباقة ${plan.name}${update.active !== undefined ? ` (${update.active ? 'تفعيل' : 'إيقاف'})` : ''}`);
    res.json({ plan, message: 'تم تحديث الباقة' });
  } catch (e) {
    if (e.name === 'ValidationError') return res.status(400).json({ message: 'راجع بيانات الباقة' });
    res.status(500).json({ message: 'تعذر تحديث الباقة' });
  }
}

export async function deletePlan(req, res) {
  try {
    const plan = await Plan.findById(req.params.id);
    if (!plan) return res.status(404).json({ message: 'الباقة غير موجودة' });
    // منع حذف باقة لها ارتباطات (طلبات حجز) — استخدم الإيقاف بدلاً من الحذف
    const linkedOrders = await LabOrder.countDocuments({ planId: plan._id });
    if (linkedOrders > 0) return res.status(409).json({ message: `الباقة مرتبطة بـ ${linkedOrders} طلب حجز سابق. أوقف الباقة بدلاً من حذفها للحفاظ على السجل التاريخي.` });
    await plan.deleteOne();
    await writeAudit(req, 'plan.deleted', 'Plan', plan._id, `حذف الباقة ${plan.name}`);
    res.json({ message: 'تم حذف الباقة' });
  } catch { res.status(500).json({ message: 'تعذر حذف الباقة' }); }
}

export async function listAudit(req, res) {
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(10, Number(req.query.limit) || 30));
  const [logs, total] = await Promise.all([AuditLog.find().sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit), AuditLog.countDocuments()]);
  res.json({ logs, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

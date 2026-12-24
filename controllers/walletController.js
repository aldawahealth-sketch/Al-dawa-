import User from "../models/User.js";
import LabOrder from "../models/LabOrder.js";
import Payment from "../models/Payment.js";
import Notification from "../models/Notification.js";
import DepositRequest from "../models/DepositRequest.js";
import WithdrawalRequest from "../models/WithdrawalRequest.js";
import FinancialSettings, { getFinancialSettings, visibleChannels } from "../models/FinancialSettings.js";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import { nextSeq } from "../models/Counter.js";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { writeAudit } from "../utils/audit.js";
import {
  getOrCreateUserWallet, getPlatformWallet, walletKeyFor, PLATFORM_KEY,
  creditDeposit, payOrderFromWallet, payOrderFromWalletWithInvoice, reverseOrderPayment, refundWalletPayment,
  releaseLabEarnings, releaseDoctorAndCommission, adminAdjustWallet,
  holdWithdrawal, payoutWithdrawal, rejectWithdrawalRefund,
  reconcileWallets, InsufficientFundsError, WalletConflictError, toPiast
} from "../utils/walletService.js";
import { gatewayStatus, createGatewayCheckout, verifyWebhookRequest, GatewayError } from "../utils/paymentGateway.js";
import { fromPiast } from "../utils/money.js";

const GATEWAY_FAILURE = "إشعار فشل دفع من المزود";
const actorOf = (req) => ({ id: req.user?._id || null, name: req.user?.name || "", role: req.user?.role || "system" });

/** عرض المحفظة للعميل (رصيد متاح + ملخص + آخر الحركات) */
export async function myWallet(req, res) {
  const wallet = await getOrCreateUserWallet(req.user);
  const txns = await WalletTransaction.find({ ownerKey: walletKeyFor(req.user._id) }).sort({ createdAt: -1 }).limit(10);
  const pendingDeposits = await DepositRequest.countDocuments({ userId: req.user._id, status: "pending" });
  res.json({
    wallet: walletView(wallet), transactions: txns.map(txnView),
    summary: {
      currency: "EGP",
      hasPendingDeposit: pendingDeposits > 0,
      note: "رصيد المحفظة يُستخدم في دفع قيمة الطلبات — لا يُضاف أي شحن إلا بعد تأكيد مالي حقيقي موثق"
    }
  });
}

/** سجل معاملات المحفظة (ترقيم صفحات) — للمستخدم نفسه فقط */
export async function myWalletTransactions(req, res) {
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(5, Number(req.query.limit) || 20));
  const filter = { ownerKey: walletKeyFor(req.user._id) };
  if (req.query.type) filter.type = req.query.type;
  const [total, txns] = await Promise.all([
    WalletTransaction.countDocuments(filter),
    WalletTransaction.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
  ]);
  res.json({ transactions: txns.map(txnView), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

/* ============ شحن المحفظة ============ */

/** قنوات الدفع اليدوي المعروضة للعميل — من إعدادات الإدارة (بلا أي بيانات وهمية) */
export async function paymentChannels(_req, res) {
  const settings = await getFinancialSettings();
  res.json({ channels: visibleChannels(settings) });
}

/** إنشاء طلب شحن — لا يضيف أي رصيد قبل تأكيد الدفع الحقيقي.
 *  عند تهيئة مزود دفع بمفاتيح كاملة: يُنشأ طلب الدفع لدى المزود ويعود رابط الدفع الحقيقي.
 *  بدون مفاتيح: يعمل النظام بالتحويل اليدوي الموثق (إيصال + رقم تحويل) بلا أي محاكاة. */
export async function createDeposit(req, res) {
  try {
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount < 1) return res.status(400).json({ message: "أقل مبلغ شحن جنيه واحد" });
    if (amount > 1000000) return res.status(400).json({ message: "أقصى مبلغ شحن 1,000,000 جنيه للعملية الواحدة" });
    const amountPiast = toPiast(amount);
    const seq = await nextSeq("deposit");
    const paymentRef = `DEP-${new Date().getFullYear()}-${String(seq).padStart(6, "0")}`;

    // طلب الشحن يُحفظ أولًا، ثم جلسة الدفع لدى المزود — فلا يوجد رابط دفع بلا سجل لدينا
    let checkout = { configured: false, paymentUrl: null };
    const gateway = gatewayStatus();
    const online = Boolean(gateway.name && gateway.configured);
    const deposit = await DepositRequest.create({
      userId: req.user._id, amountPiast, paymentRef, method: "gateway",
      provider: online ? gateway.name : "",
      metadata: online && gateway.name === "paymob" ? { checkoutStarted: true } : null
    });
    if (gateway.name) {
      try {
        checkout = await createGatewayCheckout({
          paymentRef, amountPiast,
          customer: { name: req.user.name, email: req.user.email, phone: req.user.phone },
          onOrderCreated: (providerOrderId) => DepositRequest.updateOne({ _id: deposit._id }, { metadata: { checkoutStarted: true, providerOrderId } })
        });
      } catch (e) {
        await DepositRequest.updateOne({ _id: deposit._id, status: "pending" }, { status: "failed", failureNote: "تعذر إنشاء جلسة الدفع لدى المزود" })
          .catch((err) => console.error("createDeposit cleanup:", paymentRef, err.message)); // يبقى بلا رابط دفع وتنتهي صلاحيته
        if (e instanceof GatewayError)
          return res.status(e.status).json({ message: `${e.message} — لم يُنشأ طلب الشحن، أعد المحاولة أو استخدم التحويل البنكي الموثق` });
        throw e;
      }
    }
    await writeAudit(req, "wallet.deposit_requested", "DepositRequest", deposit._id, `طلب شحن محفظة بمبلغ ${amount} ج — مرجع الدفع ${paymentRef} (بانتظار التأكيد المالي)${checkout.paymentUrl ? " مع جلسة دفع لدى المزود" : ""}`);
    const gatewayConfigured = Boolean(checkout.configured);
    res.status(201).json({
      deposit: { id: deposit._id, _id: deposit._id, paymentRef, amountPiast, status: deposit.status, createdAt: deposit.createdAt },
      integration: {
        configured: gatewayConfigured,
        provider: checkout.configured ? (checkout.provider || gateway.name) : (gateway.name || null),
        paymentUrl: checkout.paymentUrl || null,
        message: gatewayConfigured
          ? (checkout.paymentUrl
            ? `أكمل الدفع عبر بوابة الدفع من الرابط المرفق — الرصيد يُضاف تلقائيًا بعد تأكيد موقّع من المزود (المرجع ${paymentRef})`
            : `أكمل الدفع عبر تكامل المزود ثم سيُضاف الرصيد بعد الإشعار الموقّع — المرجع ${paymentRef}`)
          : (gateway.name
            ? (checkout.message || "المزود محدد لكن مفاتيحه غير مكتملة — استخدم التحويل البنكي الموثق حتى إكمال التهيئة")
            : "بوابة الدفع الإلكتروني غير مهيأة بعد. أنشئ الطلب وسجّل التحويل البنكي، وستؤكده الإدارة المالية بعد التحقق منه — لن يُضاف أي رصيد قبل تأكيد مالي حقيقي موثق")
      },
      message: "تم إنشاء طلب الشحن — الرصيد يُضاف فقط بعد تأكيد الدفع"
    });
  } catch (e) { console.error("createDeposit error:", e.message); res.status(500).json({ message: "تعذر إنشاء طلب الشحن" }); }
}

/** سجل طلبات الشحن الخاصة بي */
export async function myDeposits(req, res) {
  const deposits = await DepositRequest.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(100);
  res.json({ deposits: deposits.map(d => ({
    id: d._id, paymentRef: d.paymentRef, amountPiast: d.amountPiast, status: d.status,
    method: d.method, channel: d.channel || null, transferRef: d.transferRef || null,
    hasReceipt: Boolean(d.receiptStoredName),
    provider: d.provider || null, note: d.note || null, confirmedAt: d.confirmedAt, createdAt: d.createdAt
  })) });
}

/* ============ الشحن اليدوي الموثق (إيصال + رقم تحويل) ============ */

/**
 * رفع إيصال شحن يدوي: العميل يحدد المبلغ وقناة الدفع ورقم التحويل ويرفع صورة الإيصال.
 * - رقم التحويل فريد بين الطلبات المعلقة/المؤكدة (فهرس جزئي فريد) — لا يُقبل مرتين.
 * - الإيصال يُخزن في uploads/receipts ولا يُعرض إلا لصاحبه والإدارة المالية.
 * - لا يُضاف أي رصيد هنا — فقط بعد موافقة الإدارة (adminConfirmDeposit).
 */
export async function createManualDeposit(req, res) {
  try {
    const amount = Number(req.body.amount);
    const transferRef = String(req.body.transferRef || "").trim();
    const channel = String(req.body.channel || "").trim();
    if (!Number.isFinite(amount) || amount < 1) return res.status(400).json({ message: "أقل مبلغ شحن جنيه واحد" });
    if (amount > 1000000) return res.status(400).json({ message: "أقصى مبلغ شحن 1,000,000 جنيه للعملية الواحدة" });
    if (!transferRef) return res.status(400).json({ message: "اكتب رقم التحويل كما يظهر في الإيصال" });
    if (transferRef.length > 100) return res.status(400).json({ message: "رقم التحويل طويل جدًا (حد 100 حرف)" });
    if (!req.file) return res.status(400).json({ message: "ارفع صورة الإيصال (JPG/PNG/WEBP أو PDF)" });

    // القناة يجب أن تكون من قنوات الإدارة المفعّلة فعلًا
    const settings = await getFinancialSettings();
    const channels = visibleChannels(settings);
    const chosen = channels.find(c => c.key === channel);
    if (!chosen) return res.status(400).json({ message: "اختر قناة دفع مفعّلة من الإعدادات" });

    // فهرس transferRef الفريد الجزئي هو الحارس الأساسي ضد التكرار
    const exists = await DepositRequest.exists({ transferRef, status: { $in: ["pending", "paid"] } });
    if (exists) return res.status(409).json({ message: "رقم التحويل هذا مستخدم من قبل — كل عملية تحويل تُوثق مرة واحدة فقط" });

    const amountPiast = toPiast(amount);
    const seq = await nextSeq("deposit");
    const paymentRef = `DEP-${new Date().getFullYear()}-${String(seq).padStart(6, "0")}`;

    let deposit;
    try {
      deposit = await DepositRequest.create({
        userId: req.user._id, amountPiast, paymentRef, method: "manual_bank",
        channel: chosen.key, transferRef,
        receiptStoredName: req.file.filename,
        receiptMimeType: req.file.detectedMime || req.file.mimetype,
        receiptSize: req.file.size
      });
    } catch (e) {
      fs.unlink(req.file.path, () => { }); // لا نُبقي ملفًا لطلب لم يُسجل
      if (e.code === 11000 && e.keyPattern?.transferRef)
        return res.status(409).json({ message: "رقم التحويل هذا مستخدم من قبل — كل عملية تحويل تُوثق مرة واحدة فقط" });
      throw e;
    }

    await writeAudit(req, "wallet.manual_deposit_submitted", "DepositRequest", deposit._id, `شحن يدوي موثق: ${amount} ج عبر ${chosen.label} — رقم التحويل ${transferRef} مع صورة الإيصال`);
    res.status(201).json({
      deposit: {
        id: deposit._id, _id: deposit._id, paymentRef, amountPiast, status: deposit.status,
        method: "manual_bank", channel: chosen.key, transferRef, hasReceipt: true, createdAt: deposit.createdAt
      },
      message: "تم استلام طلب الشحن بالإيصال — يراجعه القسم المالي ويتحقق من وصول المبلغ فعليًا قبل إضافة الرصيد"
    });
  } catch (e) {
    if (req.file) fs.unlink(req.file.path, () => { });
    console.error("createManualDeposit error:", e.message);
    res.status(500).json({ message: "تعذر تسجيل طلب الشحن اليدوي" });
  }
}

/** عرض صورة الإيصال — صاحب الطلب أو الإدارة المالية فقط (لا غير) */
export async function depositReceipt(req, res) {
  try {
    const deposit = await DepositRequest.findById(req.params.id);
    if (!deposit || !deposit.receiptStoredName) return res.status(404).json({ message: "الإيصال غير موجود" });
    if (String(deposit.userId) !== String(req.user._id) && req.user.role !== "admin")
      return res.status(403).json({ message: "ليس لديك صلاحية عرض هذا الإيصال" });
    const receiptsRoot = path.resolve("uploads", "receipts");
    const filePath = path.resolve(receiptsRoot, deposit.receiptStoredName);
    if (!filePath.startsWith(receiptsRoot + path.sep)) return res.status(400).json({ message: "مسار ملف غير صالح" });
    if (!fs.existsSync(filePath)) return res.status(404).json({ message: "ملف الإيصال غير موجود على الخادم" });
    res.setHeader("Content-Type", deposit.receiptMimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(deposit.receiptStoredName)}`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store"); // إيصال مالي خاص — لا يُخزن في كاش مشترك
    res.sendFile(filePath);
  } catch { res.status(500).json({ message: "تعذر عرض الإيصال" }); }
}

/* ============ الدفع من المحفظة لطلب حجز ============ */

export async function payOrderWithWallet(req, res) {
  const order = await LabOrder.findOne({ _id: req.params.orderId, patientId: req.user._id });
  if (!order) return res.status(404).json({ message: "الطلب غير موجود" });
  if (order.paymentStatus !== "unpaid") return res.status(409).json({ message: "هذا الطلب مدفوع بالفعل — لا يمكن دفعه مرتين" });
  if (!["pending", "confirmed", "rescheduled", "attended"].includes(order.status))
    return res.status(409).json({ message: "الطلب غير قابل للدفع في هذه المرحلة (ملغى أو مرفوض أو انتهى موعده)" });
  if (await Payment.exists({ orderId: order._id })) return res.status(409).json({ message: "يوجد سجل دفع لهذا الطلب بالفعل" });
  const amount = order.financial?.price ?? order.planSnapshot?.price ?? 0;
  if (!(amount > 0)) return res.status(409).json({ message: "لا يوجد مبلغ مستحق على هذا الطلب" });

  // التدفق الكامل (توزيع المحفظة + الفاتورة + سجل الدفع) — داخل معاملة واحدة على Replica Set،
  // وبنمط Saga المعكوس الموثق على البيئة المستقلة. فهرس Payment.orderId الفريد هو الحارس النهائي.
  let payment;
  try {
    ({ payment } = await payOrderFromWalletWithInvoice({ order, patient: req.user, actor: actorOf(req) }));
  } catch (e) {
    if (e instanceof InsufficientFundsError) {
      const wallet = await getOrCreateUserWallet(req.user);
      return res.status(409).json({
        message: `رصيد المحفظة غير كافٍ — المطلوب ${fromPiast(e.neededPiast)} ج ويوجد ${fromPiast(e.availablePiast)} ج. المتبقي المطلوب: ${fromPiast(e.missingPiast)} ج`,
        needed: fromPiast(e.neededPiast), available: fromPiast(e.availablePiast), missing: fromPiast(e.missingPiast)
      });
    }
    if (e instanceof WalletConflictError) return res.status(409).json({ message: e.message });
    console.error("payOrderWithWallet:", e.message);
    return res.status(500).json({ message: "تعذر تنفيذ الدفع من المحفظة" });
  }

  const updated = await LabOrder.updateOne(
    { _id: order._id, paymentStatus: "unpaid", status: order.status },
    { $inc: { __v: 1 }, $set: { paymentStatus: "paid_by_wallet", invoiceNo: payment.invoiceNo }, $push: { events: { type: "wallet_payment", actorId: req.user._id, actorRole: "patient", from: "unpaid", to: "paid_by_wallet", note: `${amount} ج من محفظة العميل — فاتورة ${payment.invoiceNo}`, at: new Date() } } }
  );
  if (updated.modifiedCount !== 1) { // سباق نظري فقط (الفهرس الفريد يمنعه) — دفاع إضافي
    try {
      await reverseOrderPayment({ order, actor: actorOf(req) });
      await Payment.updateOne({ _id: payment._id }, { status: "refunded", refundedAt: new Date(), refundNote: "تغير الطلب أثناء الدفع" });
    } catch (e) {
      console.error("payOrderWithWallet reverse:", String(order._id), e.message);
      return res.status(500).json({ message: "تغير الطلب أثناء الدفع وتعذر إرجاع المبلغ تلقائيًا — تواصل مع الإدارة" });
    }
    return res.status(409).json({ message: "تغير الطلب أثناء الدفع فأُعيد المبلغ إلى محفظتك — حدّث الصفحة" });
  }

  const wallet = await getOrCreateUserWallet(req.user);
  await Notification.create({ userId: order.patientId, type: "payment", title: "تم الدفع من محفظتك", message: `تم خصم ${amount} ج من محفظتك لطلب باقة ${order.planSnapshot?.name || ""}. رقم الفاتورة ${payment.invoiceNo}. رصيدك الحالي ${fromPiast(wallet.availableBalance)} ج.`, relatedOrder: order._id });
  await Notification.create({ userId: order.laboratoryId, type: "order", title: "طلب مدفوع مسبقًا من المحفظة", message: `طلب باقة ${order.planSnapshot?.name || ""} (المستفيد ${order.beneficiaryName}) مدفوع مسبقًا من محفظة العميل — لا تحصّل المبلغ نقديًا مرة أخرى. الفاتورة ${payment.invoiceNo}.`, relatedOrder: order._id });
  await writeAudit(req, "wallet.order_paid", "Payment", payment._id, `دفع ${amount} ج من المحفظة للطلب ${order._id} — فاتورة ${payment.invoiceNo}`);
  res.status(201).json({
    message: `تم الدفع من المحفظة وإصدار الفاتورة ${payment.invoiceNo}`,
    payment: { invoiceNo: payment.invoiceNo, amount }, wallet: walletView(wallet)
  });
}

/* ============ محفظة المعمل والطبيب: المستحقات والسحب ============ */

export async function myEarningsWallet(req, res) {
  const wallet = await getOrCreateUserWallet(req.user);
  const txns = await WalletTransaction.find({ ownerKey: walletKeyFor(req.user._id) }).sort({ createdAt: -1 }).limit(10);
  const withdrawals = await WithdrawalRequest.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(10);
  const ordersEarnings = await WalletTransaction.aggregate([
    { $match: { ownerKey: walletKeyFor(req.user._id), type: { $in: ["earnings_hold", "earnings_release"] } } },
    { $group: { _id: "$type", count: { $sum: 1 }, totalPiast: { $sum: "$amountPiast" } } }
  ]);
  const agg = Object.fromEntries(ordersEarnings.map(x => [x._id, x]));
  res.json({
    wallet: walletView(wallet), transactions: txns.map(txnView), withdrawals,
    summary: {
      role: req.user.role,
      pendingEarnings: fromPiast(wallet.pendingBalance),
      availableForWithdrawal: fromPiast(wallet.availableBalance),
      frozenInWithdrawals: fromPiast(wallet.frozenBalance),
      currency: "EGP",
      policy: req.user.role === "doctor"
        ? "تُحرر أتعابك عند اعتماد مراجعتك الطبية وإرسالها للعميل — مرتبطة بالخدمة الفعلية"
        : "تُحرر مستحقاتك بعد اكتمال خدمة الطلب ورفع النتيجة — قبل ذلك تبقى معلقة"
    }
  });
}

export async function requestWithdrawal(req, res) {
  try {
    if (!["patient", "laboratory", "doctor"].includes(req.user.role)) return res.status(403).json({ message: "السحب غير متاح لهذا الحساب" });
    const amount = Number(req.body.amount);
    const method = ["bank_transfer", "cash_office", "other"].includes(req.body.method) ? req.body.method : "bank_transfer";
    const destination = String(req.body.destination || "").trim();
    if (!Number.isFinite(amount) || amount < 1) return res.status(400).json({ message: "أقل مبلغ سحب جنيه واحد" });
    if (!destination) return res.status(400).json({ message: "اكتب بيانات استلام المستحق (رقم حساب/محفظة)" });
    const wallet = await getOrCreateUserWallet(req.user);
    if (wallet.availableBalance < toPiast(amount))
      return res.status(409).json({ message: `المبلغ المطلوب يتجاوز رصيدك المتاح (${fromPiast(wallet.availableBalance)} ج)` });

    const amountPiast = toPiast(amount);
    // إنشاء الطلب ثم تجميد المبلغ — إن فشل التجميد يُلغى الطلب
    const wd = await WithdrawalRequest.create({ userId: req.user._id, role: req.user.role, amountPiast, method, destination });
    try { await holdWithdrawal({ user: req.user, amountPiast, withdrawalId: wd._id, actor: actorOf(req) }); }
    catch (e) {
      await WithdrawalRequest.updateOne({ _id: wd._id, status: "requested" }, { status: "rejected", rejectionReason: "فشل تجميد المبلغ — أعد المحاولة", reviewedAt: new Date() });
      return res.status(e instanceof InsufficientFundsError ? 409 : 500).json({ message: e.message || "تعذر تجميد مبلغ السحب" });
    }
    const admins = await User.find({ role: "admin", active: true }).select("_id");
    if (admins.length) await Notification.insertMany(admins.map(a => ({ userId: a._id, type: "payment", title: "طلب سحب مستحقات جديد", message: `${req.user.name} يطلب سحب ${amount} ج إلى ${destination.slice(0, 80)}` })));
    await writeAudit(req, "wallet.withdrawal_requested", "WithdrawalRequest", wd._id, `طلب سحب ${amount} ج (${method}) — تم تجميد المبلغ من الرصيد المتاح`);
    res.status(201).json({ message: "تم تسجيل طلب السحب وتجميد المبلغ — يراجعه القسم المالي ويتطلب مرجع تحويل فعليًا عند القبول", withdrawal: wd });
  } catch (e) {
    if (e instanceof WalletConflictError) return res.status(409).json({ message: e.message });
    res.status(500).json({ message: "تعذر تسجيل طلب السحب" });
  }
}

export async function myWithdrawals(req, res) {
  const withdrawals = await WithdrawalRequest.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(100);
  res.json({ withdrawals });
}

/** ائتمان طلب شحن مدفوع — يُستدعى بأمان أكثر من مرة. فشل الإشعار لا يؤثر على العملية المالية */
async function settleDeposit(deposit, confirmedBy, note) {
  const { txn } = await creditDeposit({ depositRequest: deposit, confirmedBy, note });
  const mark = await DepositRequest.updateOne({ _id: deposit._id, creditedTxn: null }, { creditedTxn: txn._id });
  if (mark.modifiedCount !== 1) return;
  try {
    const wallet = await Wallet.findOne({ key: walletKeyFor(deposit.userId) });
    await Notification.create({ userId: deposit.userId, type: "payment", title: "تم شحن محفظتك", message: `أُضيف ${fromPiast(deposit.amountPiast)} ج إلى محفظتك بعد تأكيد الدفع (مرجع ${deposit.paymentRef}). الرصيد الحالي ${fromPiast(wallet?.availableBalance || 0)} ج.` });
  } catch (e) { console.error("deposit notification:", e.message); }
}

/* ============ Webhook بوابة الدفع (توقيع حسب آلية المزود الرسمية) ============ */
// - Paymob: توقيع HMAC-SHA512 على القيم المالية بترتيب ثابت (وثائق المزود).
// - المخطط العام: HMAC-SHA256 على "paymentRef|amountPiast|status|providerRef".
// لا يُضاف أي رصيد إلا بتوقيع صحيح، ومرجع المزود الفريد يمنع معالجة الإشعار مرتين.
export async function paymentWebhook(req, res) {
  const gateway = gatewayStatus();
  if (!gateway.name || !gateway.webhookConfigured) {
    return res.status(503).json({ message: "بوابة الدفع غير مهيأة على هذا الخادم — التشغيل الفعلي يحتاج مفاتيح المزود" });
  }
  try {
    const parsed = verifyWebhookRequest(req);
    if (!parsed.configured) return res.status(503).json({ message: "بوابة الدفع غير مهيأة" });
    if (!parsed.verified) return res.status(401).json({ message: "توقيع الإشعار غير صالح" });

    const { paymentRef, amountPiast, status, providerRef, providerOrderId, signature } = parsed;
    if (!paymentRef || !Number.isFinite(Number(amountPiast)) || !["paid", "failed", "pending"].includes(status))
      return res.status(400).json({ message: "بيانات إشعار الدفع غير مكتملة" });

    const deposit = await DepositRequest.findOne({ paymentRef });
    if (!deposit) return res.status(404).json({ message: "مرجع الدفع غير موجود" });
    // استرداد/إلغاء من المزود بعد شحن تم: لا خصم تلقائي، لكن تُنبَّه الإدارة
    if (parsed.reversed && deposit.status === "paid" && (!deposit.metadata?.providerOrderId || providerOrderId === deposit.metadata.providerOrderId)) {
      const admins = await User.find({ role: "admin", active: true }).select("_id");
      await Notification.insertMany(admins.map(a => ({ userId: a._id, type: "payment", title: "استرداد/إلغاء من بوابة الدفع", message: `طلب الشحن ${paymentRef} وصل له إشعار استرداد أو إلغاء — راجع رصيد العميل يدويًا.` })));
      return res.json({ processed: true, status: "reversal_flagged" });
    }
    if (Number(amountPiast) !== deposit.amountPiast)
      return res.status(409).json({ message: "مبلغ الإشعار لا يطابق طلب الشحن" });
    // محاولة فاشلة لا تمنع نجاح محاولة لاحقة على نفس طلب المزود
    const retryable = deposit.status === "failed" && deposit.failureNote === GATEWAY_FAILURE;
    if (!retryable && providerRef && deposit.providerRef && providerRef !== deposit.providerRef)
      return res.status(409).json({ message: "مرجع المزود لا يطابق السجل" });
    if (providerRef && deposit.providerRef !== providerRef && await DepositRequest.exists({ providerRef }))
      return res.status(409).json({ message: "مرجع المزود مستخدم لطلب شحن آخر" });
    // merchant_order_id خارج توقيع Paymob: الربط يكون برقم طلب المزود الموقّع
    const expectedOrder = deposit.metadata?.providerOrderId;
    // جلسة لم يكتمل ربطها برقم طلب المزود: لا يُقبل إشعار يعتمد على merchant_order_id غير الموقّع
    if (deposit.metadata?.checkoutStarted && !expectedOrder)
      return res.status(409).json({ message: "طلب الشحن غير مربوط بطلب لدى المزود" });
    if (expectedOrder && providerOrderId !== undefined && providerOrderId !== expectedOrder)
      return res.status(409).json({ message: "الإشعار لا يخص طلب الشحن هذا" });
    // التوقيع الواحد لا يخدم طلبين (الحقول تُدمج بلا فواصل فيمكن تحريك الأرقام بينها)
    if (signature && await DepositRequest.exists({ webhookSignature: signature, _id: { $ne: deposit._id } }))
      return res.status(409).json({ message: "إشعار مستخدم لطلب شحن آخر" });
    // إشعار "قيد التنفيذ": لا نغير شيئًا وننتظر الإشعار النهائي
    if (status === "pending") return res.json({ processed: true, status: "pending" });
    const uncredited = (d) => d.status === "paid" && !d.creditedTxn;
    if (deposit.status === "paid" && !uncredited(deposit)) return res.json({ processed: true, duplicate: true, message: "معالج مسبقًا — لا تكرار للرصيد" });

    if (status === "failed") {
      const upd = await DepositRequest.updateOne({ _id: deposit._id, status: "pending" }, { status: "failed", failureNote: GATEWAY_FAILURE });
      if (upd.modifiedCount) await Notification.create({ userId: deposit.userId, type: "payment", title: "فشل شحن المحفظة", message: `فشل دفع طلب الشحن ${paymentRef} من جهة الدفع. يمكنك إعادة المحاولة.` });
      return res.json({ processed: true, status: "failed" });
    }

    // الدفع ناجح: تبديل ذري للحالة (pending أو فشل سابق من المزود → paid)، ثم ائتمان آمن للتكرار
    if (deposit.status === "pending" || retryable) {
      await DepositRequest.updateOne(
        { _id: deposit._id, status: deposit.status },
        { status: "paid", providerRef: providerRef || null, ...(signature ? { webhookSignature: signature } : {}), provider: gateway.name, confirmedAt: new Date(), note: "تأكيد موقّع من بوابة الدفع" }
      );
    }
    const fresh = await DepositRequest.findById(deposit._id);
    if (["failed", "cancelled", "expired"].includes(fresh.status)) {
      // دُفع فعلًا لطلب أغلقته الإدارة: لا ائتمان تلقائي، لكن لا يُتجاهل
      const admins = await User.find({ role: "admin", active: true }).select("_id");
      await Notification.insertMany(admins.map(a => ({ userId: a._id, type: "payment", title: "دفع ناجح لطلب شحن مغلق", message: `طلب الشحن ${paymentRef} حُصّل لدى المزود بعد إغلاقه — راجع وأضف الرصيد أو استرد المبلغ.` })));
      return res.json({ processed: true, status: "needs_review" });
    }
    if (!uncredited(fresh)) return res.json({ processed: true, duplicate: true });
    try {
      await settleDeposit(fresh, { id: null, name: gateway.name, role: "system" }, `إشعار موقّع — ${providerRef || ""}`);
      res.json({ processed: true, credited: true });
    } catch (e) {
      // الطلب يبقى paid بلا creditedTxn — إعادة إرسال الإشعار أو التأكيد الإداري يستكملانه بأمان
      console.error("paymentWebhook credit:", e.message);
      res.status(500).json({ message: "تعذر إتمام إضافة الرصيد — سيُعاد المحاولة بأمان" });
    }
  } catch (e) {
    console.error("paymentWebhook:", e.message);
    res.status(500).json({ message: "خطأ في معالجة الإشعار" });
  }
}

/* ==================== إدارة المحافظ (أدمن) ==================== */

export async function adminListWallets(req, res) {
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(5, Number(req.query.limit) || 20));
  const filter = {};
  if (req.query.role && ["patient", "laboratory", "doctor", "platform"].includes(req.query.role)) filter.ownerRole = req.query.role;
  const search = (req.query.search || "").trim();
  if (search) {
    const safe = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const users = await User.find({ $or: [{ name: { $regex: safe, $options: "i" } }, { email: { $regex: safe, $options: "i" } }] }).select("_id");
    filter.$or = [{ userId: { $in: users.map(u => u._id) } }, { key: PLATFORM_KEY }];
  }
  const [total, wallets] = await Promise.all([
    Wallet.countDocuments(filter),
    Wallet.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit)
  ]);
  const userIds = wallets.map(w => w.userId).filter(Boolean);
  const users = await User.find({ _id: { $in: userIds } }).select("name email role active");
  const userMap = new Map(users.map(u => [String(u._id), u]));
  res.json({
    wallets: wallets.map(w => ({
      ...walletView(w),
      user: w.userId && userMap.get(String(w.userId)) ? { id: w.userId, name: userMap.get(String(w.userId)).name, email: userMap.get(String(w.userId)).email, active: userMap.get(String(w.userId)).active } : null
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) }
  });
}

export async function adminListTransactions(req, res) {
  const page = Math.max(1, Number(req.query.page) || 1), limit = Math.min(100, Math.max(10, Number(req.query.limit) || 30));
  const filter = {};
  if (req.query.type) filter.type = req.query.type;
  if (req.query.role) filter.ownerRole = req.query.role;
  if (req.query.orderId) { try { filter.relatedOrder = req.query.orderId; } catch { } }
  if (req.query.search) {
    const safe = req.query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [{ refNumber: { $regex: safe, $options: "i" } }, { ownerKey: { $regex: safe, $options: "i" } }, { description: { $regex: safe, $options: "i" } }];
  }
  const [total, txns] = await Promise.all([
    WalletTransaction.countDocuments(filter),
    WalletTransaction.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit)
  ]);
  res.json({ transactions: txns.map(txnView), pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}

export async function adminListDeposits(req, res) {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const deposits = await DepositRequest.find(filter).populate("userId", "name email role").sort({ createdAt: -1 }).limit(200);
  res.json({
    deposits: deposits.map(d => ({
      ...d.toObject(),
      hasReceipt: Boolean(d.receiptStoredName),
      receiptMimeType: d.receiptMimeType || null,
      receiptSize: d.receiptSize || 0,
      receiptStoredName: undefined, // اسم الملف الداخلي لا يُسرّب للواجهة
      confirmedBy: undefined
    }))
  });
}

/** تأكيد إداري موثق لطلب شحن (تحويل بنكي/محفظة تم التحقق منه) — السبب إلزامي.
 *  للطلبات اليدوية: يجب أن يكون الإيصال ورقم التحويل موجودين — لا تأكيد بلا إيصال. */
export async function adminConfirmDeposit(req, res) {
  try {
    const note = String(req.body.note || "").trim();
    if (!note) return res.status(400).json({ message: "توثيق سبب التأكيد إلزامي (مرجع التحويل البنكي مثلًا)" });
    const deposit = await DepositRequest.findOne({ _id: req.params.id, $or: [{ status: "pending" }, { status: "paid", creditedTxn: null }] });
    if (!deposit) return res.status(404).json({ message: "طلب الشحن غير موجود أو تمت معالجته" });
    if (deposit.method === "manual_bank") {
      if (!deposit.receiptStoredName) return res.status(409).json({ message: "طلب شحن يدوي بلا إيصال — لا يمكن تأكيده" });
      if (!deposit.transferRef) return res.status(409).json({ message: "طلب شحن يدوي بلا رقم تحويل — لا يمكن تأكيده" });
    }
    if (deposit.status === "pending" && deposit.expiresAt && deposit.expiresAt < new Date())
      return res.status(409).json({ message: "انتهت صلاحية طلب الشحن — ليطلب العميل شحنًا جديدًا" });
    if (deposit.status === "pending") {
      const flip = await DepositRequest.updateOne({ _id: deposit._id, status: "pending" }, { status: "paid", confirmedBy: req.user._id, confirmedAt: new Date(), note: `تأكيد إداري موثق: ${note}`.slice(0, 500) });
      if (flip.modifiedCount !== 1) return res.status(409).json({ message: "عُالج الطلب للتو بواسطة إجراء آخر" });
    }
    const fresh = await DepositRequest.findById(deposit._id);
    try {
      await settleDeposit(fresh, actorOf(req), note);
    } catch (e) {
      console.error("adminConfirmDeposit credit:", e.message);
      return res.status(500).json({ message: "تعذر إتمام إضافة الرصيد — أعد التأكيد، ولن يُضاف المبلغ مرتين" });
    }
    await writeAudit(req, "wallet.deposit_confirmed", "DepositRequest", fresh._id, `تأكيد شحن ${fromPiast(fresh.amountPiast)} ج للعميل — السبب الموثق: ${note}`);
    res.json({ message: "تم تأكيد الشحن وإضافة الرصيد (موثق)" });
  } catch (e) { console.error("adminConfirmDeposit:", e.message); res.status(500).json({ message: "تعذر تأكيد الشحن" }); }
}

export async function adminFailDeposit(req, res) {
  try {
    const note = String(req.body.note || "").trim();
    if (!note) return res.status(400).json({ message: "اكتب سبب إلغاء طلب الشحن" });
    const upd = await DepositRequest.updateOne({ _id: req.params.id, status: "pending" }, { status: "failed", failureNote: note.slice(0, 500) });
    if (upd.modifiedCount !== 1) return res.status(404).json({ message: "الطلب غير موجود أو تمت معالجته" });
    const deposit = await DepositRequest.findById(req.params.id);
    await Notification.create({ userId: deposit.userId, type: "payment", title: "رفض طلب شحن المحفظة", message: `لم يكتمل شحن المحفظة (مرجع ${deposit.paymentRef}). السبب: ${note.slice(0, 300)}` });
    await writeAudit(req, "wallet.deposit_failed", "DepositRequest", deposit._id, `إلغاء طلب شحن ${deposit.paymentRef} — السبب: ${note}`);
    res.json({ message: "تم إلغاء طلب الشحن (موثق)" });
  } catch { res.status(500).json({ message: "تعذر الإلغاء" }); }
}

/** تحديث قنوات الدفع اليدوي (فودافون كاش / إنستاباي / الحساب البنكي) — أدمن فقط.
 *  القناة تُعرض للعميل فقط إذا كانت مفعّلة ورقمها مملوء — لا قيم افتراضية وهمية. */
export async function adminUpdateChannels(req, res) {
  try {
    if (!Array.isArray(req.body.channels)) return res.status(400).json({ message: "قائمة قنوات الدفع غير صحيحة" });
    const allowed = ["vodafone_cash", "instapay", "bank_account"];
    const seen = new Set();
    const channels = req.body.channels.slice(0, allowed.length).map(c => {
      const key = String(c?.key || "");
      if (!allowed.includes(key)) throw Object.assign(new Error(`قناة غير معروفة: ${key}`), { status: 400 });
      if (seen.has(key)) throw Object.assign(new Error("لا يمكن تكرار نفس القناة"), { status: 400 });
      seen.add(key);
      const number = String(c?.number || "").trim();
      const active = Boolean(c?.active) && number.length > 0; // لا تفعيل بلا رقم/حساب فعلي
      return {
        key, number: number.slice(0, 120),
        label: String(c?.label || "").trim().slice(0, 60),
        accountName: String(c?.accountName || "").trim().slice(0, 120),
        bankName: String(c?.bankName || "").trim().slice(0, 120),
        instructions: String(c?.instructions || "").trim().slice(0, 500),
        active
      };
    });
    const settings = await getFinancialSettings();
    settings.paymentChannels = channels;
    settings.updatedBy = req.user._id;
    await settings.save();
    await writeAudit(req, "financial.payment_channels_updated", "FinancialSettings", settings._id,
      `تحديث قنوات الدفع اليدوي: ${channels.map(c => `${c.key}${c.active ? " (مفعّلة)" : " (متوقفة)"}`).join("، ")}`);
    res.json({ channels: settings.paymentChannels, message: "تم تحديث قنوات الدفع" });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    console.error("adminUpdateChannels:", e.message);
    res.status(500).json({ message: "تعذر تحديث قنوات الدفع" });
  }
}

export async function adminListWithdrawals(req, res) {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const withdrawals = await WithdrawalRequest.find(filter).populate("userId", "name email role").sort({ createdAt: -1 }).limit(200);
  res.json({ withdrawals });
}

/** تنفيذ السحب — مرجع تحويل حقيقي إلزامي: لا يُعد الطلب مدفوعًا قبل تنفيذ التحويل فعليًا */
export async function adminApproveWithdrawal(req, res) {
  try {
    const transferRef = String(req.body.transferRef || "").trim();
    if (!transferRef) return res.status(400).json({ message: "مرجع التحويل الفعلي إلزامي — لا يُصرف المستحق قبل تنفيذ التحويل" });
    const wd = await WithdrawalRequest.findOne({ _id: req.params.id, status: "requested" }).populate("userId", "name role");
    if (!wd) return res.status(404).json({ message: "طلب السحب غير موجود أو تمت معالجته" });
    const flip = await WithdrawalRequest.updateOne({ _id: wd._id, status: "requested" }, { status: "paid", transferRef: transferRef.slice(0, 200), reviewedBy: req.user._id, reviewedAt: new Date(), paidAt: new Date() });
    if (flip.modifiedCount !== 1) return res.status(409).json({ message: "عُالج الطلب للتو بواسطة إجراء آخر" });
    try {
      await payoutWithdrawal({ user: wd.userId, amountPiast: wd.amountPiast, withdrawalId: wd._id, transferRef, actor: actorOf(req) });
    } catch (e) {
      await WithdrawalRequest.updateOne({ _id: wd._id, status: "paid" }, { status: "requested", transferRef: "", paidAt: null });
      return res.status(500).json({ message: "تعذر تسجيل الصرف في الدفتر — أُعيد الطلب للمراجعة" });
    }
    await Notification.create({ userId: wd.userId._id, type: "payment", title: "تم صرف مستحقاتك", message: `نُفذ تحويل ${fromPiast(wd.amountPiast)} ج بنجاح — مرجع التحويل ${transferRef.slice(0, 100)}.` });
    await writeAudit(req, "wallet.withdrawal_paid", "WithdrawalRequest", wd._id, `صرف مستحقات ${fromPiast(wd.amountPiast)} ج لـ ${wd.userId.name} — مرجع التحويل ${transferRef}`);
    res.json({ message: "تم تنفيذ الصرف وتوثيقه — منع صرف نفس المستحق مرتين" });
  } catch (e) { console.error("adminApproveWithdrawal:", e.message); res.status(500).json({ message: "تعذر تنفيذ الصرف" }); }
}

export async function adminRejectWithdrawal(req, res) {
  try {
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ message: "تسجيل سبب الرفض إلزامي" });
    const wd = await WithdrawalRequest.findOne({ _id: req.params.id, status: "requested" }).populate("userId", "name role");
    if (!wd) return res.status(404).json({ message: "طلب السحب غير موجود أو تمت معالجته" });
    const flip = await WithdrawalRequest.updateOne({ _id: wd._id, status: "requested" }, { status: "rejected", rejectionReason: reason.slice(0, 500), reviewedBy: req.user._id, reviewedAt: new Date() });
    if (flip.modifiedCount !== 1) return res.status(409).json({ message: "عُالج الطلب للتو بواسطة إجراء آخر" });
    try {
      await rejectWithdrawalRefund({ user: wd.userId, amountPiast: wd.amountPiast, withdrawalId: wd._id, reason, actor: actorOf(req) });
    } catch (e) {
      await WithdrawalRequest.updateOne({ _id: wd._id, status: "rejected" }, { status: "requested" });
      return res.status(500).json({ message: "تعذر إرجاع المبلغ — أُعيد الطلب للمراجعة" });
    }
    await Notification.create({ userId: wd.userId._id, type: "payment", title: "رفض طلب السحب", message: `رُفض طلب سحب ${fromPiast(wd.amountPiast)} ج وأُعيد المبلغ إلى رصيدك المتاح. السبب: ${reason.slice(0, 300)}` });
    await writeAudit(req, "wallet.withdrawal_rejected", "WithdrawalRequest", wd._id, `رفض سحب ${fromPiast(wd.amountPiast)} ج لـ ${wd.userId.name} — السبب: ${reason}`);
    res.json({ message: "تم رفض السحب وإرجاع المبلغ إلى الرصيد المتاح (موثق)" });
  } catch (e) { console.error("adminRejectWithdrawal:", e.message); res.status(500).json({ message: "تعذر رفض السحب" }); }
}

/** تعديل إداري موثق على رصيد — الطريق الوحيد لتغيير رصيد يدويًا (السبب إلزامي) */
export async function adminWalletAdjustment(req, res) {
  try {
    const { userId, amount, reason } = req.body;
    const amt = Number(amount);
    if (!String(reason || "").trim()) return res.status(400).json({ message: "تسجيل سبب التعديل إلزامي — لا تغيير رصيد بلا أثر تدقيقي" });
    if (!Number.isFinite(amt) || amt === 0) return res.status(400).json({ message: "أدخل مبلغًا صحيحًا (موجب للإضافة وسالب للخصم)" });
    if (Math.abs(amt) > 1000000) return res.status(400).json({ message: "الحد الأقصى للتعديل الواحد ±1,000,000 ج" });
    const target = await User.findById(userId).select("name email role");
    if (!target) return res.status(404).json({ message: "الحساب غير موجود" });
    if (target.role === "admin" || target.role === "platform") return res.status(403).json({ message: "لا تعديل على محافظ الإدارة" });
    try {
      const requestKey = String(req.get("Idempotency-Key") || "").slice(0, 100);
      const done = await adminAdjustWallet({ targetUser: target, amountPiast: Math.round(amt * 100), reason: String(reason).trim(), actor: actorOf(req), requestKey });
      if (done.replayed) return res.json({ message: "التعديل منفذ مسبقًا — لم يُكرر" });
    } catch (e) {
      if (e instanceof InsufficientFundsError) return res.status(409).json({ message: `الرصيد المتاح للحساب لا يكفي الخصم (${fromPiast(e.availablePiast)} ج)` });
      throw e;
    }
    const wallet = await Wallet.findOne({ key: walletKeyFor(target._id) });
    await Notification.create({ userId: target._id, type: "payment", title: "تعديل على رصيد محفظتك", message: `أجرت الإدارة المالية تعديلًا موثقًا على رصيدك (${amt > 0 ? "+" : ""}${amt} ج). السبب: ${String(reason).trim().slice(0, 300)}. رصيدك الحالي ${fromPiast(wallet.availableBalance)} ج.` });
    await writeAudit(req, "wallet.adjusted", "Wallet", wallet._id, `تعديل إداري (${amt > 0 ? "+" : ""}${amt} ج) على محفظة ${target.name} — السبب: ${String(reason).trim().slice(0, 400)}`);
    res.json({ message: "تم تنفيذ التعديل الموثق", wallet: walletView(wallet) });
  } catch (e) { console.error("adminWalletAdjustment:", e.message); res.status(500).json({ message: "تعذر تنفيذ التعديل" }); }
}

/** تحرير إداري موثق لمستحقات طلب مكتمل لم تُحرر تلقائيًا (حالات خاصة) */
export async function adminReleaseOrderEarnings(req, res) {
  try {
    const reason = String(req.body.reason || "").trim();
    if (!reason) return res.status(400).json({ message: "تسجيل سبب التحرير الإداري إلزامي" });
    const order = await LabOrder.findOne({ _id: req.params.orderId, paymentStatus: "paid_by_wallet" });
    if (!order) return res.status(404).json({ message: "الطلب غير موجود أو غير مدفوع من المحفظة" });
    if (order.status !== "completed") return res.status(409).json({ message: "التحرير متاح للطلبات المكتملة فقط" });
    let released = 0;
    if (order.status === "completed") {
      const lab = await releaseLabEarnings({ order, actor: actorOf(req) }).catch(e => { if (e instanceof WalletConflictError) return null; throw e; });
      if (lab) released++;
      await releaseDoctorAndCommission({ order, actor: actorOf(req), doctorId: order.doctorId });
      released++;
    }
    await writeAudit(req, "wallet.order_released", "LabOrder", order._id, `تحرير إداري لمستحقات الطلب — السبب: ${reason}`);
    res.json({ message: "تم التحرير الموثق لمستحقات الطلب (ما لم يكن محررًا مسبقًا)" });
  } catch (e) {
    if (e instanceof WalletConflictError) return res.status(409).json({ message: e.message });
    console.error("adminReleaseOrderEarnings:", e.message);
    res.status(500).json({ message: "تعذر التحرير" });
  }
}

/** التقرير المالي للمحافظ — فصل أموال العملاء عن إيرادات المنصة */
export async function adminWalletReport(_req, res) {
  const [byRole, deposits, withdrawals, walletPayments, refunds] = await Promise.all([
    Wallet.aggregate([{ $group: { _id: "$ownerRole", wallets: { $sum: 1 }, available: { $sum: "$availableBalance" }, pending: { $sum: "$pendingBalance" }, frozen: { $sum: "$frozenBalance" } } }]),
    DepositRequest.aggregate([{ $group: { _id: "$status", count: { $sum: 1 }, total: { $sum: "$amountPiast" } } }]),
    WithdrawalRequest.aggregate([{ $group: { _id: "$status", count: { $sum: 1 }, total: { $sum: "$amountPiast" } } }]),
    Payment.aggregate([{ $match: { method: "wallet", status: "confirmed" } }, { $group: { _id: null, count: { $sum: 1 }, total: { $sum: "$amount" } } }]),
    Payment.aggregate([{ $match: { status: "refunded" } }, { $group: { _id: null, count: { $sum: 1 }, total: { $sum: "$amount" } } }])
  ]);
  const roleMap = Object.fromEntries(byRole.map(r => [r._id, { wallets: r.wallets, available: fromPiast(r.available), pending: fromPiast(r.pending), frozen: fromPiast(r.frozen) }]));
  const depositMap = Object.fromEntries(deposits.map(d => [d._id, { count: d.count, total: fromPiast(d.total) }]));
  const wdMap = Object.fromEntries(withdrawals.map(d => [d._id, { count: d.count, total: fromPiast(d.total) }]));
  const patient = roleMap.patient || { available: 0, pending: 0, frozen: 0 };
  const platform = roleMap.platform || { available: 0, pending: 0, frozen: 0 };
  res.json({
    roles: {
      patient, laboratory: roleMap.laboratory || { available: 0, pending: 0, frozen: 0 },
      doctor: roleMap.doctor || { available: 0, pending: 0, frozen: 0 }, platform
    },
    deposits: { pending: depositMap.pending || { count: 0, total: 0 }, paid: depositMap.paid || { count: 0, total: 0 }, failed: depositMap.failed || { count: 0, total: 0 } },
    withdrawals: { requested: wdMap.requested || { count: 0, total: 0 }, paid: wdMap.paid || { count: 0, total: 0 }, rejected: wdMap.rejected || { count: 0, total: 0 } },
    walletPayments: { count: walletPayments[0]?.count || 0, total: Math.round((walletPayments[0]?.total || 0) * 100) / 100 },
    refunds: { count: refunds[0]?.count || 0, total: Math.round((refunds[0]?.total || 0) * 100) / 100 },
    separation: {
      customerFundsLiability: Math.round((patient.available + patient.pending + patient.frozen) * 100) / 100,
      platformRecognizedRevenue: platform.available,
      note: "أموال العملاء (مجموع محافظ العملاء) التزام مالي على المنصة ولا تُعد إيرادًا — إيراد المنصة المعترف به = العمولات المحررة فقط"
    },
    currency: "EGP"
  });
}

/** أداة المطابقة المالية (Reconciliation) — تقارن أرصدة المحافظ بإجمالي حركات الدفتر */
export async function adminWalletReconcile(req, res) {
  try {
    const report = await reconcileWallets();
    if (!report.ok) {
      // اختلاف مكتشف: يوثق في سجل التدقيق للمراجعة الفورية
      await writeAudit(req, "wallet.reconciliation_failed", "Wallet", "", `كشف المطابقة ${report.issues.length} اختلافًا في الأرصدة مقابل الدفتر`);
    } else {
      await writeAudit(req, "wallet.reconciliation_ok", "Wallet", "", `مطابقة ناجحة لـ ${report.checkedWallets} محفظة مقابل دفتر المعاملات`);
    }
    res.json(report);
  } catch (e) {
    console.error("adminWalletReconcile:", e.message);
    res.status(500).json({ message: "تعذر تنفيذ المطابقة المالية" });
  }
}

/* ============ أدوات عرض ============ */
function walletView(w) {
  return {
    id: w._id, key: w.key, role: w.ownerRole, currency: w.currency,
    available: fromPiast(w.availableBalance), pending: fromPiast(w.pendingBalance), frozen: fromPiast(w.frozenBalance),
    updatedAt: w.updatedAt
  };
}
function txnView(t) {
  return {
    id: t._id, refNumber: t.refNumber, direction: t.direction, bucket: t.bucket, type: t.type,
    amount: fromPiast(t.amountPiast), currency: t.currency,
    balanceBefore: fromPiast(t.balanceBefore), balanceAfter: fromPiast(t.balanceAfter),
    orderId: t.relatedOrder, depositId: t.relatedDeposit, withdrawalId: t.relatedWithdrawal,
    description: t.description, createdBy: t.createdBy, createdAt: t.createdAt
  };
}

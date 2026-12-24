import crypto from "crypto";
import mongoose from "mongoose";
import Wallet from "../models/Wallet.js";
import WalletTransaction from "../models/WalletTransaction.js";
import Payment from "../models/Payment.js";
import LabOrder from "../models/LabOrder.js";
import { nextSeq } from "../models/Counter.js";
import { toPiast, InsufficientFundsError, WalletConflictError } from "../utils/money.js";

/**
 * ============ طبقة تشغيل المحفظة — عمليات ذرية + دفتر موثق ============
 * نمط مزدوج حسب قدرة البيئة:
 *  A) بيئة تدعم MongoDB Transactions (Replica Set): كل تدفق مالي مترابط يُنفذ داخل
 *     session.withTransaction واحدة (تحديث الأرصدة + تسجيل الدفتر + سجل الدفع معًا) —
 *     إما تنجح كلها أو تُلغى كلها ذريًا.
 *  B) بيئة مستقلة (Standalone) لا تدعم المعاملات: نمط Saga فاشل بأمان —
 *     كل تغيير رصيد ذري بذاته (findOneAndUpdate شرطي) ومع أي فشل وسط السلسلة
 *     يُعكس الأثر فورًا بعمليات عكس موثقة في الدفتر (لا نُبقي نجاحًا جزئيًا).
 *
 * قواعد ثابتة في النمطين:
 *  1) لا رصيد سالب ولا خصم مزدوج ولا إضافة مزدوجة (شرط السعة داخل التحديث نفسه).
 *  2) لكل تغيير سجل دفتر (قبل/بعد + مرجع فريد + منفذها + وقتها) — الدفتر إلحاقي فقط.
 *  3) حارس التكرار النهائي: فهرس فريد (Payment.orderId / مفاتيح التحرير الثابتة /
 *     تبديلات الحالة الذرية) — لا يمكن للعملية المالية نفسها النجاح مرتين.
 *  4) أي فشل وسط السلسلة يعكس كل الأثر الموثق السابق قبل رفع الخطأ.
 */

const bucketField = (bucket) => ({ available: "availableBalance", pending: "pendingBalance", frozen: "frozenBalance" }[bucket]);
const uniq = (base) => `${base}:${crypto.randomUUID()}`;

export function walletKeyFor(userId) { return `user:${String(userId)}`; }
export const PLATFORM_KEY = "platform";

async function nextRefNumber() {
  const seq = await nextSeq("txn");
  return `TXN-${new Date().getFullYear()}-${String(seq).padStart(6, "0")}`;
}

/* ============ كشف دعم المعاملات (مرة واحدة ثم تخزين) ============ */
let txnSupportCache = null;
export async function transactionsSupported() {
  if (txnSupportCache !== null) return txnSupportCache;
  try {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        // كتابة فعلية داخل المعاملة: على البيئة المستقلة (Standalone) تفشل فورًا
        // برسالة "Transaction numbers are only allowed on a replica set member or mongos"
        // — الجلسة الفارغة لا تكفي للكشف لأنها تنجح بلا عمليات.
        await mongoose.connection.db.collection("txn_capability_probe").insertOne({ probe: true, at: new Date() }, { session });
      });
      txnSupportCache = true;
      console.log("[wallet] وضع المعاملات: مفعّل (Replica Set) — العمليات المالية داخل withTransaction");
    } finally { await session.endSession(); }
    // إزالة مستند الفحص (خارج المعاملة) — المجموعة نفسها بلا فهرس ولا أثر تشغيلي
    await mongoose.connection.db.collection("txn_capability_probe").deleteMany({}).catch(() => { });
  } catch (e) {
    txnSupportCache = false;
    console.log(`[wallet] وضع المعاملات: غير مدعوم (${e.codeName || e.message}) — نمط Saga فاشل بأمان مع عكس موثق`);
  }
  return txnSupportCache;
}

/** تشغيل تدفق مالي: داخل معاملة واحدة إن توفر الدعم، وإلا Saga بمرور session=null */
export async function runFinancialOperation(ops) {
  if (await transactionsSupported()) {
    const session = await mongoose.startSession();
    try {
      let result;
      // ملاحظة: عمليات الإطار لا تُنفذ ضمن الجلسة — الجلسة للعمليات المالية فقط
      await session.withTransaction(async () => { result = await ops(session); });
      return result;
    } finally { await session.endSession(); }
  }
  return ops(null);
}

export async function getOrCreateUserWallet(user) {
  return ensureUserWallet(user._id, user.role);
}

// ضمان وجود محفظة مستخدم قبل الإضافة إليها (تُنشأ تلقائيًا عند أول ائتمان — لا يفسَّر غيابها كرصيد غير كافٍ)
// ملاحظة حرجة للمعاملات: داخل withTransaction يجب تمرير الـ session — عزل اللقطة (Snapshot Isolation)
// يخفي أي محفظة أُنشئت خارج المعاملة أثناء تشغيلها، فيجب إنشاؤها/قراءتها داخل الجلسة نفسها.
export async function ensureUserWallet(userId, role, session = null) {
  const key = walletKeyFor(userId);
  let w = session ? await Wallet.findOne({ key }).session(session) : await Wallet.findOne({ key });
  if (!w) {
    try {
      const created = session
        ? await Wallet.create([{ key, userId, ownerRole: role }], { session })
        : await Wallet.create({ key, userId, ownerRole: role });
      w = Array.isArray(created) ? created[0] : created;
    }
    catch (e) {
      if (e.code === 11000) w = session ? await Wallet.findOne({ key }).session(session) : await Wallet.findOne({ key });
      else throw e;
    }
  }
  return w;
}

export async function getPlatformWallet(session = null) {
  let w = session ? await Wallet.findOne({ key: PLATFORM_KEY }).session(session) : await Wallet.findOne({ key: PLATFORM_KEY });
  if (!w) {
    try {
      const created = session
        ? await Wallet.create([{ key: PLATFORM_KEY, userId: null, ownerRole: "platform" }], { session })
        : await Wallet.create({ key: PLATFORM_KEY, userId: null, ownerRole: "platform" });
      w = Array.isArray(created) ? created[0] : created;
    }
    catch (e) {
      if (e.code === 11000) w = session ? await Wallet.findOne({ key: PLATFORM_KEY }).session(session) : await Wallet.findOne({ key: PLATFORM_KEY });
      else throw e;
    }
  }
  return w;
}

async function findByKey(key, session) {
  if (!key) throw new WalletConflictError("عملية مالية بلا مفتاح تكرار");
  const q = WalletTransaction.findOne({ idempotencyKey: key });
  return session ? q.session(session) : q;
}

async function replay(txn, expected, session) {
  if (txn.ownerKey !== expected.walletKey || txn.bucket !== expected.bucket || txn.direction !== expected.direction || txn.amountPiast !== expected.amountPiast)
    throw new WalletConflictError("مفتاح التكرار مستخدم لعملية مالية مختلفة");
  const q = Wallet.findOne({ key: expected.walletKey });
  return { wallet: session ? await q.session(session) : await q, txn, replayed: true };
}

// رقم محاولة دفع الطلب = عدد مرات عكس دفعه. محاولة لم تُعكس تحتفظ بمفتاحها فيُرفض خصم ثانٍ
async function paymentAttempt(orderId, patientId, session) {
  const q = WalletTransaction.countDocuments({ ownerKey: walletKeyFor(patientId), relatedOrder: orderId, type: "reversal", direction: "credit" });
  return session ? q.session(session) : q;
}

/**
 * تحويل ذري واحد على دلو محدد + سجل دفتر مقابل.
 * session != null → داخل معاملة: أي فشل يلغي العملية كلها تلقائيًا (لا حاجة لعكس يدوي).
 * session == null  → Saga: فشل تسجيل الدفتر يُعكس فورًا بعملية عكس موثقة ثم يفشل النداء.
 */
export async function applyAndLedger({ walletKey, bucket, direction, amountPiast, type, description, idempotencyKey, related = {}, createdBy, metadata, resumable = false, once = false }, session = null) {
  const field = bucketField(bucket);
  if (!field || !(amountPiast > 0)) throw new WalletConflictError("عملية مالية غير صحيحة");

  // عملية بمفتاح ثابت سبق تسجيلها: لا نلمس الرصيد مرة ثانية (تسمح باستكمال تدفق انقطع في منتصفه)
  if (resumable || once) {
    const done = await findByKey(idempotencyKey, session);
    if (done) return replay(done, { walletKey, bucket, direction, amountPiast }, session);
  }

  const cond = { key: walletKey, status: "active" };
  if (direction === "debit") cond[field] = { $gte: amountPiast }; // يمنع السالب ويمنع سحبين متزامنين يتجاوزان المتاح
  // once: الرصيد ومفتاح العملية يتغيران في تحديث ذري واحد — مستحيل التطبيق مرتين حتى بدون معاملات
  const change = { $inc: { [field]: direction === "debit" ? -amountPiast : amountPiast } };
  if (once) { cond.appliedKeys = { $ne: idempotencyKey }; change.$push = { appliedKeys: idempotencyKey }; }
  let wallet = await Wallet.findOneAndUpdate(
    cond,
    change,
    session ? { new: true, session, returnDocument: "after" } : { new: true, returnDocument: "after" }
  );
  // الرصيد طُبق سابقًا لكن سجل الدفتر لم يُكتب (تعطل بين الخطوتين): نستكمل السجل فقط
  let recovering = false;
  if (!wallet && once) {
    const q = Wallet.findOne({ key: walletKey, appliedKeys: idempotencyKey });
    wallet = session ? await q.session(session) : await q;
    recovering = Boolean(wallet);
  }
  if (!wallet) {
    const cur = await Wallet.findOne({ key: walletKey }).select(field);
    const availablePiast = cur ? cur[field] : 0;
    throw new InsufficientFundsError("الرصيد غير كافٍ لإتمام العملية", {
      neededPiast: amountPiast, availablePiast, missingPiast: Math.max(0, amountPiast - availablePiast)
    });
  }
  let balanceAfter = wallet[field];
  let balanceBefore = direction === "debit" ? balanceAfter + amountPiast : balanceAfter - amountPiast;
  if (recovering) { // الرصيد الحالي قد يكون تغير بعدها — "قبل" تُحسب من مجموع حركات الدفتر
    const rows = await WalletTransaction.find({ walletId: wallet._id, bucket }).session(session);
    balanceBefore = Math.max(0, rows.reduce((t, r) => t + (r.direction === "credit" ? r.amountPiast : -r.amountPiast), 0));
    balanceAfter = direction === "debit" ? Math.max(0, balanceBefore - amountPiast) : balanceBefore + amountPiast;
  }
  const entryData = {
    refNumber: null,
    idempotencyKey: idempotencyKey || null,
    walletId: wallet._id, ownerKey: wallet.key, ownerRole: wallet.ownerRole,
    direction, bucket, type, amountPiast, currency: wallet.currency,
    balanceBefore, balanceAfter,
    relatedOrder: related.order || null, relatedPayment: related.payment || null,
    relatedDeposit: related.deposit || null, relatedWithdrawal: related.withdrawal || null,
    description: String(description || "").slice(0, 500),
    createdBy: createdBy || { id: null, name: "system", role: "system" },
    metadata: metadata || null
  };
  try {
    entryData.refNumber = await nextRefNumber(); // داخل try: فشل العدّاد يُعالج كفشل تسجيل
    const txn = await WalletTransaction.create([entryData], session ? { session } : {});
    return { wallet, txn: Array.isArray(txn) ? txn[0] : txn };
  } catch (e) {
    if (session) throw e; // المعاملة ستُلغى كلها ذريًا — لا عكس يدوي
    if (once) {
      // لا عكس: المفتاح محفوظ مع الرصيد، وإعادة المحاولة تستكمل السجل بلا إضافة ثانية
      const done = e.code === 11000 ? await findByKey(idempotencyKey, null) : null;
      if (done) return replay(done, { walletKey, bucket, direction, amountPiast }, null);
      throw e;
    }
    // عكس فوري لأثر الرصيد (فشل تسجيل الحركة)
    await Wallet.findOneAndUpdate({ key: walletKey }, { $inc: { [field]: direction === "debit" ? amountPiast : -amountPiast } });
    if (e.code === 11000) {
      // مفتاح Idempotency مكرر: العملية مرفوضة — سجلها الأصلي موجود مسبقًا ولا يُكتب أي سجل إضافي
      // (كتابة عكس وحدها هنا كانت ستفسد تطابق الدفتر مع الأرصدة)
      throw e;
    }
    // فشل عابر: نحاول توثيق الحركة الأصلية (وقعت على الرصيد فعلًا) ثم عكسها — يبقي الدفتر
    // متسقًا مع الأرصدة (زوج كامل) ويوثق الحدث كاملًا للمراجعة.
    try {
      // الحركة المعكوسة تُوثق بلا مفتاح حتى لا يُظن لاحقًا أنها مطبقة
      entryData.refNumber = entryData.refNumber || await nextRefNumber();
      await WalletTransaction.create([{ ...entryData, idempotencyKey: null }]);
      await WalletTransaction.create({
        refNumber: await nextRefNumber(), idempotencyKey: null,
        walletId: wallet._id, ownerKey: wallet.key, ownerRole: wallet.ownerRole,
        direction: direction === "debit" ? "credit" : "debit", bucket,
        type: "reversal", amountPiast, currency: wallet.currency,
        balanceBefore: balanceAfter, balanceAfter: balanceBefore,
        description: `عكس تلقائي لعملية فشل تسجيلها أول مرة: ${String(description || "").slice(0, 200)}`,
        relatedOrder: entryData.relatedOrder, relatedDeposit: entryData.relatedDeposit, relatedWithdrawal: entryData.relatedWithdrawal,
        createdBy: { id: null, name: "system", role: "system" }
      });
    } catch (err) {
      // فشل التوثيق كليًا: الأرصدة سليمة (أُعيدت) — يبقى الحدث في سجلات الخادم للمراجعة اليدوية
      console.error("توثيق العملية الفاشلة لم يكتمل (الرصيد أُعيد بنجاح):", err.message);
    }
    throw e;
  }
}

/* ============ 1) شحن المحفظة — بعد تأكيد مالي حقيقي فقط ============ */
// آمن لإعادة الاستدعاء أي عدد من المرات: مفتاح ثابت لكل طلب شحن.
export async function creditDeposit({ depositRequest, confirmedBy, note }) {
  return runFinancialOperation(async (session) => {
    await ensureUserWallet(depositRequest.userId, "patient", session);
    // سجلات قديمة (مفاتيح عشوائية): شحن سُجل ولم يُعكس يعني أن الرصيد أُضيف بالفعل
    const find = WalletTransaction.find({ relatedDeposit: depositRequest._id, type: "deposit", direction: "credit" });
    const count = WalletTransaction.countDocuments({ relatedDeposit: depositRequest._id, type: "reversal", direction: "debit" });
    const credits = session ? await find.session(session) : await find;
    const reversals = session ? await count.session(session) : await count;
    if (credits.length > reversals) return { txn: credits[credits.length - 1], replayed: true };
    return applyAndLedger({
      walletKey: walletKeyFor(depositRequest.userId), bucket: "available", direction: "credit",
      amountPiast: depositRequest.amountPiast, type: "deposit",
      idempotencyKey: `deposit:${depositRequest.paymentRef}`, once: true,
      description: `شحن محفظة — مرجع الدفع ${depositRequest.paymentRef}${note ? ` (${note})` : ""}`,
      related: { deposit: depositRequest._id }, createdBy: confirmedBy,
      metadata: { paymentRef: depositRequest.paymentRef, providerRef: depositRequest.providerRef || null }
    }, session);
  });
}

/* ============ 2) الدفع من المحفظة + توزيع قيمة الطلب ============ */
// الحارس ضد التكرار: فهرس Payment.orderId الفريد — إنشاء الدفعة بعد توزيع المحفظة،
// وأي فشل لاحق يُعكس بالكامل فورًا (والطلب قابل للدفع مرة أخرى).
export async function payOrderFromWallet({ order, patient, actor }) {
  const priceP = toPiast(order.financial?.price ?? order.planSnapshot?.price ?? 0);
  const commissionP = toPiast(order.financial?.commissionAmount ?? 0);
  const doctorFeeP = toPiast(order.financial?.doctorFee ?? 0);
  const labNetP = toPiast(order.financial?.labNet ?? 0);
  if (priceP <= 0) throw new WalletConflictError("لا يوجد مبلغ مستحق على هذا الطلب");
  // تحقق حسابي صارم: مجموع التوزيع = المبلغ المدفوع بالضبط (لا فاقد ولا زيادة)
  if (commissionP + doctorFeeP + labNetP !== priceP)
    throw new WalletConflictError("توزيع مالي غير متسق — مجموع مستحق المعمل والأتعاب والعمولة لا يساوي قيمة الطلب");

  return runFinancialOperation(async (session) => {
    const n = await paymentAttempt(order._id, patient._id, session);
    // 1) خصم العميل (ذري بشرط كفاية الرصيد)
    const paid = await applyAndLedger({
      walletKey: walletKeyFor(patient._id), bucket: "available", direction: "debit",
      amountPiast: priceP, type: "payment",
      idempotencyKey: `orderpay:${String(order._id)}:${n}`,
      description: `دفع قيمة طلب باقة ${order.planSnapshot?.name || ""} — ${order.beneficiaryName || ""}`,
      related: { order: order._id }, createdBy: actor
    }, session);

    // في وضع المعاملات: أي فشل لاحق يُلغي الخصم نفسه (abort) — لا حاجة لعكس يدوي
    if (session) {
      if (labNetP > 0) {
        await ensureUserWallet(order.laboratoryId, "laboratory", session);
        await applyAndLedger({
          walletKey: walletKeyFor(order.laboratoryId), bucket: "pending", direction: "credit",
          amountPiast: labNetP, type: "earnings_hold",
          idempotencyKey: `orderpay:lab:${String(order._id)}:${n}`,
          description: `مستحقات معمل عن طلب باقة ${order.planSnapshot?.name || ""} — تُحرر بعد اكتمال الخدمة`,
          related: { order: order._id }, createdBy: actor
        }, session);
      }
      const platformHold = commissionP + doctorFeeP;
      if (platformHold > 0) {
        await getPlatformWallet(session);
        await applyAndLedger({
          walletKey: PLATFORM_KEY, bucket: "pending", direction: "credit",
          amountPiast: platformHold, type: "earnings_hold",
          idempotencyKey: `orderpay:plat:${String(order._id)}:${n}`,
          description: `حجز عمولة (${(commissionP / 100).toFixed(2)} ج)${doctorFeeP ? ` + أتعاب طبيب (${(doctorFeeP / 100).toFixed(2)} ج) حتى اعتماد المراجعة` : ""} — طلب ${order.planSnapshot?.name || ""}`,
          related: { order: order._id }, createdBy: actor,
          metadata: { commissionPiast: commissionP, doctorFeePiast: doctorFeeP }
        }, session);
      }
      return { priceP, labNetP, commissionP, doctorFeeP };
    }

    // وضع Saga: تتبع العمليات المطبقة وعكسها الموثق عند أي فشل
    const applied = [paid]; // خصم العميل جزء من العكس
    try {
      if (labNetP > 0) {
        await ensureUserWallet(order.laboratoryId, "laboratory", session);
        applied.push(await applyAndLedger({
          walletKey: walletKeyFor(order.laboratoryId), bucket: "pending", direction: "credit",
          amountPiast: labNetP, type: "earnings_hold",
          idempotencyKey: `orderpay:lab:${String(order._id)}:${n}`,
          description: `مستحقات معمل عن طلب باقة ${order.planSnapshot?.name || ""} — تُحرر بعد اكتمال الخدمة`,
          related: { order: order._id }, createdBy: actor
        }));
      }
      const platformHold = commissionP + doctorFeeP;
      if (platformHold > 0) {
        await getPlatformWallet(session);
        applied.push(await applyAndLedger({
          walletKey: PLATFORM_KEY, bucket: "pending", direction: "credit",
          amountPiast: platformHold, type: "earnings_hold",
          idempotencyKey: `orderpay:plat:${String(order._id)}:${n}`,
          description: `حجز عمولة (${(commissionP / 100).toFixed(2)} ج)${doctorFeeP ? ` + أتعاب طبيب (${(doctorFeeP / 100).toFixed(2)} ج) حتى اعتماد المراجعة` : ""} — طلب ${order.planSnapshot?.name || ""}`,
          related: { order: order._id }, createdBy: actor,
          metadata: { commissionPiast: commissionP, doctorFeePiast: doctorFeeP }
        }));
      }
    } catch (e) {
      await rollbackWalletOps(applied, `عكس توزيع فاشل للطلب ${String(order._id)}`);
      throw e;
    }
    return { priceP, labNetP, commissionP, doctorFeeP };
  });
}

/**
 * الدفع من المحفظة + إصدار الفاتورة وسجل الدفع — التدفق الكامل داخل معاملة واحدة
 * عند توفر الدعم (Replica Set)، وإلا Saga بنفس دلالات الأمان السابقة.
 */
export async function payOrderFromWalletWithInvoice({ order, patient, actor }) {
  return runFinancialOperation(async (session) => {
    const priceP = toPiast(order.financial?.price ?? order.planSnapshot?.price ?? 0);
    const commissionP = toPiast(order.financial?.commissionAmount ?? 0);
    const doctorFeeP = toPiast(order.financial?.doctorFee ?? 0);
    const labNetP = toPiast(order.financial?.labNet ?? 0);
    if (priceP <= 0) throw new WalletConflictError("لا يوجد مبلغ مستحق على هذا الطلب");
    if (commissionP + doctorFeeP + labNetP !== priceP)
      throw new WalletConflictError("توزيع مالي غير متسق — مجموع مستحق المعمل والأتعاب والعمولة لا يساوي قيمة الطلب");

    // 1) التوزيع المالي (خصم العميل + تجميع المستحقات)
    const n = await paymentAttempt(order._id, patient._id, session);
    const paid = await applyAndLedger({
      walletKey: walletKeyFor(patient._id), bucket: "available", direction: "debit",
      amountPiast: priceP, type: "payment",
      idempotencyKey: `orderpay:${String(order._id)}:${n}`,
      description: `دفع قيمة طلب باقة ${order.planSnapshot?.name || ""} — ${order.beneficiaryName || ""}`,
      related: { order: order._id }, createdBy: actor
    }, session);

    const applied = [paid];
    try {
      if (labNetP > 0) {
        await ensureUserWallet(order.laboratoryId, "laboratory", session);
        applied.push(await applyAndLedger({
          walletKey: walletKeyFor(order.laboratoryId), bucket: "pending", direction: "credit",
          amountPiast: labNetP, type: "earnings_hold",
          idempotencyKey: `orderpay:lab:${String(order._id)}:${n}`,
          description: `مستحقات معمل عن طلب باقة ${order.planSnapshot?.name || ""} — تُحرر بعد اكتمال الخدمة`,
          related: { order: order._id }, createdBy: actor
        }, session));
      }
      const platformHold = commissionP + doctorFeeP;
      if (platformHold > 0) {
        await getPlatformWallet(session);
        applied.push(await applyAndLedger({
          walletKey: PLATFORM_KEY, bucket: "pending", direction: "credit",
          amountPiast: platformHold, type: "earnings_hold",
          idempotencyKey: `orderpay:plat:${String(order._id)}:${n}`,
          description: `حجز عمولة (${(commissionP / 100).toFixed(2)} ج)${doctorFeeP ? ` + أتعاب طبيب (${(doctorFeeP / 100).toFixed(2)} ج) حتى اعتماد المراجعة` : ""} — طلب ${order.planSnapshot?.name || ""}`,
          related: { order: order._id }, createdBy: actor,
          metadata: { commissionPiast: commissionP, doctorFeePiast: doctorFeeP }
        }, session));
      }
    } catch (e) {
      if (session) throw e; // المعاملة ستُلغى ذريًا
      await rollbackWalletOps(applied, `عكس توزيع فاشل للطلب ${String(order._id)}`);
      throw e;
    }

    // 2) سجل الدفع + الفاتورة — الفهرس الفريد على الطلب هو الحارس النهائي ضد الدفع المزدوج
    const seq = await nextSeq(`invoice-${new Date().getFullYear()}`);
    const invoiceNo = `INV-${new Date().getFullYear()}-${String(seq).padStart(5, "0")}`;
    try {
      const created = await Payment.create([{
        orderId: order._id, patientId: order.patientId, amount: order.financial?.price ?? order.planSnapshot?.price ?? 0,
        method: "wallet", status: "confirmed", invoiceNo,
        recordedBy: actor?.id || patient._id, note: "دفع مسبق من محفظة العميل"
      }], session ? { session } : {});
      const payment = Array.isArray(created) ? created[0] : created;
      return { payment, distribution: { priceP, labNetP, commissionP, doctorFeeP } };
    } catch (e) {
      if (session) throw e;
      if (e.code === 11000) {
        // دفع متزامن فاز بالسباق — نعكس توزيع المحفظة كاملًا ونعيد رمز الخطأ ليعالجه النداء
        await rollbackWalletOps(applied, `عكس توزيع فاشل للطلب ${String(order._id)}`);
        const err = new WalletConflictError("تم دفع هذا الطلب للتو — لا يمكن دفعه مرتين");
        err.code = 11000;
        throw err;
      }
      await rollbackWalletOps(applied, `عكس توزيع فاشل للطلب ${String(order._id)}`);
      throw e;
    }
  });
}

/** عكس كامل لتوزيع دفع لم يكتمل (فشل تحديث حالة الطلب مثلًا) */
export async function reverseOrderPayment({ order, actor }) {
  const priceP = toPiast(order.financial?.price ?? 0);
  const commissionP = toPiast(order.financial?.commissionAmount ?? 0);
  const doctorFeeP = toPiast(order.financial?.doctorFee ?? 0);
  const labNetP = toPiast(order.financial?.labNet ?? 0);
  return runFinancialOperation(async (session) => {
    const n = await paymentAttempt(order._id, order.patientId, session);
    if (labNetP > 0) await applyAndLedger({
      walletKey: walletKeyFor(order.laboratoryId), bucket: "pending", direction: "debit",
      amountPiast: labNetP, type: "reversal", idempotencyKey: `orderpay-rev:lab:${String(order._id)}:${n}`, resumable: true,
      description: `عكس مستحقات معمل — فشل إتمام دفع الطلب`, related: { order: order._id }, createdBy: actor
    }, session);
    const platformHold = commissionP + doctorFeeP;
    if (platformHold > 0) await applyAndLedger({
      walletKey: PLATFORM_KEY, bucket: "pending", direction: "debit",
      amountPiast: platformHold, type: "reversal", idempotencyKey: `orderpay-rev:plat:${String(order._id)}:${n}`, resumable: true,
      description: `عكس حجز عمولة وأتعاب — فشل إتمام دفع الطلب`, related: { order: order._id }, createdBy: actor
    }, session);
    if (priceP > 0) await applyAndLedger({
      walletKey: walletKeyFor(order.patientId), bucket: "available", direction: "credit",
      amountPiast: priceP, type: "reversal", idempotencyKey: `orderpay-rev:${String(order._id)}:${n}`, resumable: true,
      description: `إعادة قيمة الطلب — فشل إتمام الدفع من المحفظة`, related: { order: order._id }, createdBy: actor
    }, session);
  });
}

/** عكس قائمة عمليات طُبقت (كل عملية بمعكوسها الموثق) — وضع Saga فقط */
async function rollbackWalletOps(ops, reason) {
  for (const { txn } of [...ops].reverse()) { // خصم العميل يُعاد أخيرًا
    try {
      await applyAndLedger({
        walletKey: txn.ownerKey, bucket: txn.bucket, direction: txn.direction === "debit" ? "credit" : "debit",
        amountPiast: txn.amountPiast, type: "reversal", idempotencyKey: `rollback:${txn.idempotencyKey}`, related: { order: txn.relatedOrder, withdrawal: txn.relatedWithdrawal },
        description: `${reason}`.slice(0, 500), createdBy: { id: null, name: "system", role: "system" }
      });
    } catch (e) { console.error("rollbackWalletOps:", e.message); }
  }
}

/* ============ 3) استرداد دفعة المحفظة (عكس مالي موثق) ============ */
// مسموح قبل تنفيذ الخدمة فقط — الحارس: تبديل حالة Payment (confirmed→refunded) ذري.
export async function refundWalletPayment({ order, actor, reason }) {
  const priceP = toPiast(order.financial?.price ?? 0);
  const commissionP = toPiast(order.financial?.commissionAmount ?? 0);
  const doctorFeeP = toPiast(order.financial?.doctorFee ?? 0);
  const labNetP = toPiast(order.financial?.labNet ?? 0);
  return runFinancialOperation(async (session) => {
    // بعد تحرير المستحقات يكون "المعلق" مال طلبات أخرى — لا استرداد تلقائي
    const q = WalletTransaction.findOne({ relatedOrder: order._id, type: "earnings_release" });
    if (session ? await q.session(session) : await q)
      throw new WalletConflictError("حُررت مستحقات هذا الطلب — الاسترداد يحتاج تسوية إدارية");
    if (labNetP > 0) await applyAndLedger({
      walletKey: walletKeyFor(order.laboratoryId), bucket: "pending", direction: "debit",
      amountPiast: labNetP, type: "reversal", idempotencyKey: `refund:lab:${String(order._id)}`, resumable: true,
      description: `عكس مستحقات معمل — استرداد طلب ${order.planSnapshot?.name || ""}`,
      related: { order: order._id }, createdBy: actor
    }, session);
    const platformHold = commissionP + doctorFeeP;
    if (platformHold > 0) await applyAndLedger({
      walletKey: PLATFORM_KEY, bucket: "pending", direction: "debit",
      amountPiast: platformHold, type: "reversal", idempotencyKey: `refund:plat:${String(order._id)}`, resumable: true,
      description: `عكس حجز عمولة وأتعاب — استرداد طلب ${order.planSnapshot?.name || ""}`,
      related: { order: order._id }, createdBy: actor
    }, session);
    await applyAndLedger({
      walletKey: walletKeyFor(order.patientId), bucket: "available", direction: "credit",
      amountPiast: priceP, type: "refund", idempotencyKey: `refund:${String(order._id)}`, resumable: true,
      description: `استرداد قيمة طلب باقة ${order.planSnapshot?.name || ""}${reason ? ` — ${String(reason).slice(0, 300)}` : ""}`,
      related: { order: order._id }, createdBy: actor
    }, session);
  });
}

/**
 * استرداد تلقائي موثق لطلب مدفوع من المحفظة أُلغي قبل تنفيذ الخدمة
 * (إلغاء العميل / رفض المعمل / عدم الحضور / إلغاء إداري).
 * حارس التكرار: تبديل حالة الدفعة confirmed→refunded ذريًا — لا استرداد مزدوج أبدًا.
 */
export async function autoRefundWalletOrder({ order, actor, reason }) {
  if (!order || order.paymentStatus !== "paid_by_wallet") return { refunded: false, skipped: true };
  const flip = await Payment.updateOne(
    { orderId: order._id, status: "confirmed", method: "wallet" },
    { status: "refunded", refundedAt: new Date(), refundedBy: actor?.id || null, refundNote: String(reason || "استرداد تلقائي موثق").slice(0, 500) }
  );
  if (flip.modifiedCount !== 1) return { refunded: false, skipped: true };
  try {
    await refundWalletPayment({ order, actor, reason });
  } catch (e) {
    // فشل عكس التوزيع: نعيد الدفعة لمؤكدة ويبقى الاسترداد مسؤولية الإدارة (موثق)
    await Payment.updateOne(
      { orderId: order._id, status: "refunded", method: "wallet" },
      { status: "confirmed", refundedAt: null, refundedBy: null, refundNote: "" }
    );
    console.error("autoRefundWalletOrder:", e.message);
    return { refunded: false, error: e.message };
  }
  await LabOrder.updateOne({ _id: order._id }, {
    paymentStatus: "refunded",
    $push: { events: { type: "payment_refunded", actorId: actor?.id || null, actorRole: actor?.role || "system", from: "paid_by_wallet", to: "refunded", note: `استرداد تلقائي موثق — ${String(reason || "").slice(0, 300)}`, at: new Date() } }
  });
  return { refunded: true };
}

/* ============ 4) تحرير المستحقات عند اكتمال الخدمة ============ */
// دورة الطلب نفسها تحرس الحدث: الطلب ينتقل attended→completed مرة واحدة فقط (تحديث شرطي)،
// لذلك مفاتيح التحرير ثابتة لكل طلب — لا يمكن تحرير نفس المستحق مرتين.
export async function releaseLabEarnings({ order, actor }) {
  const labNetP = toPiast(order.financial?.labNet ?? 0);
  if (labNetP <= 0) return null;
  const k = `release:lab:${String(order._id)}`;
  return runFinancialOperation(async (session) => {
    await applyAndLedger({
      walletKey: walletKeyFor(order.laboratoryId), bucket: "pending", direction: "debit",
      amountPiast: labNetP, type: "earnings_release", idempotencyKey: k, resumable: true,
      description: `تحرير مستحقات معمل من المعلق إلى المتاح — اكتمال طلب ${order.planSnapshot?.name || ""}`,
      related: { order: order._id }, createdBy: actor
    }, session);
    await applyAndLedger({
      walletKey: walletKeyFor(order.laboratoryId), bucket: "available", direction: "credit",
      amountPiast: labNetP, type: "earnings_release", idempotencyKey: `${k}:avail`, resumable: true,
      description: `صافي مستحق المعمل المتاح للسحب — طلب ${order.planSnapshot?.name || ""}`,
      related: { order: order._id }, createdBy: actor
    }, session);
    return true;
  });
}

export async function releaseDoctorAndCommission({ order, actor, doctorId }) {
  const commissionP = toPiast(order.financial?.commissionAmount ?? 0);
  const doctorFeeP = toPiast(order.financial?.doctorFee ?? 0);
  const k = String(order._id);
  return runFinancialOperation(async (session) => {
    // أتعاب الطبيب تُحوَّل من حجز المنصة إلى محفظة الطبيب الذي اعتمد المراجعة فعليًا
    if (doctorFeeP > 0 && doctorId) {
      await ensureUserWallet(doctorId, "doctor", session);
      await applyAndLedger({
        walletKey: PLATFORM_KEY, bucket: "pending", direction: "debit",
        amountPiast: doctorFeeP, type: "earnings_release", idempotencyKey: `release:doc:hold:${k}`, resumable: true,
        description: `تحرير أتعاب الطبيب من حجز المنصة — طلب ${order.planSnapshot?.name || ""}`,
        related: { order: order._id }, createdBy: actor
      }, session);
      await applyAndLedger({
        walletKey: walletKeyFor(doctorId), bucket: "available", direction: "credit",
        amountPiast: doctorFeeP, type: "earnings_release", idempotencyKey: `release:doc:avail:${k}`, resumable: true,
        description: `أتعاب مراجعة طبية معتمدة — طلب ${order.planSnapshot?.name || ""}`,
        related: { order: order._id }, createdBy: actor
      }, session);
    }
    // اعتراف بإيراد المنصة (العمولة فقط) — لا يُعد كامل المحصل إيرادًا للمنصة
    if (commissionP > 0) {
      await applyAndLedger({
        walletKey: PLATFORM_KEY, bucket: "pending", direction: "debit",
        amountPiast: commissionP, type: "earnings_release", idempotencyKey: `release:com:out:${k}`, resumable: true,
        description: `تحويل العمولة من الأموال المعلقة إلى إيراد المنصة — طلب ${order.planSnapshot?.name || ""}`,
        related: { order: order._id }, createdBy: actor
      }, session);
      await applyAndLedger({
        walletKey: PLATFORM_KEY, bucket: "available", direction: "credit",
        amountPiast: commissionP, type: "earnings_release", idempotencyKey: `release:com:in:${k}`, resumable: true,
        description: `إيراد عمولة منصة معترف به — طلب ${order.planSnapshot?.name || ""}`,
        related: { order: order._id }, createdBy: actor
      }, session);
    }
  });
}

/* ============ 5) تعديل إداري موثق (الطريق الوحيد لتغيير رصيد يدويًا) ============ */
export async function adminAdjustWallet({ targetUser, amountPiast, reason, actor, requestKey }) {
  const abs = Math.abs(amountPiast);
  if (!(abs > 0)) throw new WalletConflictError("المبلغ يجب أن يكون أكبر من صفر");
  return runFinancialOperation(async (session) => {
    await ensureUserWallet(targetUser._id, targetUser.role, session);
    return applyAndLedger({
      walletKey: walletKeyFor(targetUser._id), bucket: "available",
      direction: amountPiast > 0 ? "credit" : "debit",
      amountPiast: abs, type: "adjustment",
      idempotencyKey: requestKey ? `adjustment:${String(targetUser._id)}:${requestKey}` : uniq("adjustment"), once: Boolean(requestKey),
      description: `تعديل إداري موثق (${amountPiast > 0 ? "+" : "-"}${(abs / 100).toFixed(2)} ج): ${String(reason).slice(0, 400)}`,
      createdBy: actor, metadata: { reason: String(reason).slice(0, 500) }
    }, session);
  });
}

/* ============ 6) السحوبات والتسويات ============ */
// دورة حالة طلب السحب تحرس كل حدث (requested→paid/rejected تبديلًا ذريًا):
// التجميد مرة، والصرف مرة، والإرجاع مرة — مستحيل صرف نفس المستحق مرتين.
export async function holdWithdrawal({ user, amountPiast, withdrawalId, actor }) {
  return runFinancialOperation(async (session) => {
    const held = await applyAndLedger({
      walletKey: walletKeyFor(user._id), bucket: "available", direction: "debit",
      amountPiast, type: "withdrawal_hold", idempotencyKey: `wd:hold:av:${String(withdrawalId)}`,
      description: `تجميد مبلغ طلب سحب (${(amountPiast / 100).toFixed(2)} ج)`,
      related: { withdrawal: withdrawalId }, createdBy: actor
    }, session);
    try {
    await applyAndLedger({
      walletKey: walletKeyFor(user._id), bucket: "frozen", direction: "credit",
      amountPiast, type: "withdrawal_hold", idempotencyKey: `wd:hold:fz:${String(withdrawalId)}`,
      description: `طلب سحب قيد المراجعة (${(amountPiast / 100).toFixed(2)} ج)`,
      related: { withdrawal: withdrawalId }, createdBy: actor
    }, session);
    } catch (e) {
      if (!session) await rollbackWalletOps([held], "عكس تجميد سحب لم يكتمل");
      throw e;
    }
  });
}

export async function payoutWithdrawal({ user, amountPiast, withdrawalId, transferRef, actor }) {
  return runFinancialOperation((session) => applyAndLedger({
    walletKey: walletKeyFor(user._id), bucket: "frozen", direction: "debit",
    amountPiast, type: "withdrawal_payout", idempotencyKey: `wd:payout:${String(withdrawalId)}`,
    description: `صرف مستحقات بتحويل فعلي — مرجع التحويل ${String(transferRef).slice(0, 200)}`,
    related: { withdrawal: withdrawalId }, createdBy: actor,
    metadata: { transferRef: String(transferRef).slice(0, 200) }
  }, session));
}

export async function rejectWithdrawalRefund({ user, amountPiast, withdrawalId, reason, actor }) {
  return runFinancialOperation(async (session) => {
    await applyAndLedger({
      walletKey: walletKeyFor(user._id), bucket: "frozen", direction: "debit",
      amountPiast, type: "withdrawal_reject", idempotencyKey: `wd:reject:fz:${String(withdrawalId)}`, resumable: true,
      description: `رفض طلب سحب — ${String(reason || "").slice(0, 400)}`,
      related: { withdrawal: withdrawalId }, createdBy: actor
    }, session);
    await applyAndLedger({
      walletKey: walletKeyFor(user._id), bucket: "available", direction: "credit",
      amountPiast, type: "withdrawal_reject", idempotencyKey: `wd:reject:av:${String(withdrawalId)}`, resumable: true,
      description: `إرجاع مبلغ طلب السحب المرفوض إلى الرصيد المتاح (${(amountPiast / 100).toFixed(2)} ج)`,
      related: { withdrawal: withdrawalId }, createdBy: actor
    }, session);
  });
}

/* ============ 7) أداة المطابقة (Reconciliation) ============ */
// تقارن رصيد كل دلو في كل محفظة بإجمالي الحركات المسجلة في الدفتر — تكشف أي اختلاف فورًا.
export async function reconcileWallets() {
  const wallets = await Wallet.find().lean();
  const issues = [];
  for (const w of wallets) {
    const agg = await WalletTransaction.aggregate([
      { $match: { walletId: w._id } },
      { $group: { _id: "$bucket", delta: { $sum: { $cond: [{ $eq: ["$direction", "credit"] }, "$amountPiast", { $multiply: [-1, "$amountPiast"] }] } } } }
    ]);
    const ledger = Object.fromEntries(agg.map(a => [a._id, a.delta]));
    for (const [field, bucket] of [["availableBalance", "available"], ["pendingBalance", "pending"], ["frozenBalance", "frozen"]]) {
      const computed = ledger[bucket] || 0;
      if (computed !== (w[field] || 0)) {
        issues.push({
          walletKey: w.key, ownerRole: w.ownerRole, bucket,
          walletBalancePiast: w[field] || 0, ledgerBalancePiast: computed,
          diffPiast: (w[field] || 0) - computed
        });
      }
    }
  }
  return {
    ok: issues.length === 0,
    checkedWallets: wallets.length,
    checkedAt: new Date().toISOString(),
    issues,
    note: "مطابقة الأرصدة مع دفتر المعاملات (سجل إلحاقي): رصيد كل دلو يجب أن يساوي مجموع حركاته المسجلة — أي اختلاف يعني خطأً في السلامة المالية"
  };
}

export { InsufficientFundsError, WalletConflictError, toPiast };

/* نقل صافي المعمل المعلق عند تحويل طلب مدفوع من المحفظة إلى معمل آخر */
export async function transferPendingLabEarnings({ order, fromLabId, toLabId, actor, key }) {
  const amountPiast = toPiast(order.financial?.labNet ?? 0);
  if (order.paymentStatus !== "paid_by_wallet" || amountPiast <= 0) return;
  await ensureUserWallet(toLabId, "laboratory");
  await runFinancialOperation(async (session) => {
    const base = { bucket: "pending", amountPiast, resumable: true, related: { order: order._id }, createdBy: actor };
    await applyAndLedger({ ...base, walletKey: walletKeyFor(fromLabId), direction: "debit", type: "reversal", idempotencyKey: `${key}:out`, description: "نقل مستحق معلق: الطلب حُوّل لمعمل آخر" }, session);
    await applyAndLedger({ ...base, walletKey: walletKeyFor(toLabId), direction: "credit", type: "earnings_hold", idempotencyKey: `${key}:in`, description: "استلام مستحق معلق لطلب محوّل" }, session);
  });
}

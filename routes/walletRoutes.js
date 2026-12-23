import { Router } from "express";
import { protect, allowRoles } from "../middleware/auth.js";
import { wrap } from "../utils/asyncHandler.js";
import { attachIdParams } from "../utils/validate.js";
import { rateLimit } from "../utils/rateLimit.js";
import { uploadReceipt, verifyReceiptFile } from "../middleware/upload.js";
import {
  myWallet, myWalletTransactions, createDeposit, myDeposits, payOrderWithWallet,
  paymentChannels, createManualDeposit, depositReceipt,
  myEarningsWallet, requestWithdrawal, myWithdrawals, paymentWebhook
} from "../controllers/walletController.js";

const router = Router();
attachIdParams(router, ["id", "orderId", "resultId", "userId"]);

/* عمليات العميل المالية — حساسة: حدود معدل مخصصة */
router.use(protect);
router.get("/", wrap(myWallet));
router.get("/transactions", wrap(myWalletTransactions));
router.get("/channels", wrap(paymentChannels)); // قنوات الدفع اليدوي المفعّلة من الإعدادات
router.post("/deposits", allowRoles("patient"), rateLimit("wallet-deposit", 10, 60 * 60 * 1000), wrap(createDeposit));
router.get("/deposits", allowRoles("patient"), wrap(myDeposits));
// شحن يدوي موثق: إيصال + رقم تحويل (الإيصال يراه صاحبه والإدارة فقط)
router.post(
  "/deposits/manual",
  allowRoles("patient"),
  rateLimit("wallet-manual-deposit", 10, 60 * 60 * 1000),
  uploadReceipt,
  verifyReceiptFile,
  wrap(createManualDeposit)
);
router.get("/deposits/:id/receipt", wrap(depositReceipt)); // صاحب الطلب أو الأدمن فقط
router.post("/pay-order/:orderId", allowRoles("patient"), rateLimit("wallet-pay", 30, 60 * 1000), wrap(payOrderWithWallet));

/* محافظ المعامل والأطباء: المستحقات والسحب */
router.get("/earnings", allowRoles("laboratory", "doctor"), wrap(myEarningsWallet));
router.post("/withdrawals", allowRoles("patient", "laboratory", "doctor"), rateLimit("wallet-withdraw", 10, 60 * 60 * 1000), wrap(requestWithdrawal));
router.get("/withdrawals", allowRoles("patient", "laboratory", "doctor"), wrap(myWithdrawals));

/* Webhook بوابة الدفع — عام وموقّع بـ HMAC (بدون مصادقة مستخدم) */
// ملاحظة: يُركَّب قبل protect في server.js
export const webhookRouter = Router();
webhookRouter.post("/webhook", rateLimit("wallet-webhook", 60, 60 * 1000), wrap(paymentWebhook));

export default router;

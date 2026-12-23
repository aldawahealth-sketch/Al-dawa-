import { Router } from "express";
import { protect, allowRoles } from "../middleware/auth.js";
import { wrap } from "../utils/asyncHandler.js";
import { attachIdParams } from "../utils/validate.js";
import { overview, listUsers, createStaff, updateUserProfile, assignDoctor, setUserStatus, listCorrections, listOrders, interveneOrder, listComplaints, updateComplaint, reports, listLabs, listLabSlots } from "../controllers/adminController.js";
import { listMessages, updateMessage, listPlans, createPlan, updatePlan, deletePlan, listAudit } from "../controllers/adminExtraController.js";
import { getSettings, updateSettings, financialReport, settlements, refundPayment } from "../controllers/financialController.js";
import {
  adminListWallets, adminListTransactions, adminListDeposits, adminConfirmDeposit, adminFailDeposit,
  adminListWithdrawals, adminApproveWithdrawal, adminRejectWithdrawal, adminWalletAdjustment,
  adminReleaseOrderEarnings, adminWalletReport, adminWalletReconcile, adminUpdateChannels
} from "../controllers/walletController.js";

const router = Router();
attachIdParams(router, ["id", "patientId", "doctorId", "slotId", "orderId", "resultId", "laboratoryId", "userId", "beneficiaryId", "reviewId"]);
router.use(protect, allowRoles("admin"));
router.get("/overview", wrap(overview));
router.get("/users", wrap(listUsers));
router.post("/staff", wrap(createStaff));
router.patch("/users/:userId/profile", wrap(updateUserProfile));
router.patch("/users/:userId/status", wrap(setUserStatus));
router.patch("/patients/:patientId/assign-doctor", wrap(assignDoctor));
router.get("/messages", wrap(listMessages));
router.patch("/messages/:id", wrap(updateMessage));
router.get("/plans", wrap(listPlans));
router.post("/plans", wrap(createPlan));
router.patch("/plans/:id", wrap(updatePlan));
router.delete("/plans/:id", wrap(deletePlan));
router.get("/corrections", wrap(listCorrections));
/* المعامل والمواعيد (للتدخل الإداري) */
router.get("/labs", wrap(listLabs));
router.get("/labs/slots", wrap(listLabSlots));
/* إدارة الطلبات والتدخل الإداري الموثق */
router.get("/orders", wrap(listOrders));
router.patch("/orders/:orderId/intervene", wrap(interveneOrder));
/* الشكاوى */
router.get("/complaints", wrap(listComplaints));
router.patch("/complaints/:id", wrap(updateComplaint));
/* التقارير */
router.get("/reports", wrap(reports));
/* النظام المالي */
router.get("/financial/settings", wrap(getSettings));
router.patch("/financial/settings", wrap(updateSettings));
router.patch("/financial/channels", wrap(adminUpdateChannels)); // قنوات الدفع اليدوي (فودافون كاش/إنستاباي/بنكي)
router.get("/financial/report", wrap(financialReport));
router.get("/financial/settlements", wrap(settlements));
router.patch("/financial/payments/:orderId/refund", wrap(refundPayment));
/* إدارة المحافظ والسحوبات والتسويات (المرحلة المالية للمحفظة) */
router.get("/wallet/report", wrap(adminWalletReport));
router.get("/wallet/reconcile", wrap(adminWalletReconcile));
router.get("/wallet/wallets", wrap(adminListWallets));
router.get("/wallet/transactions", wrap(adminListTransactions));
router.get("/wallet/deposits", wrap(adminListDeposits));
router.post("/wallet/deposits/:id/confirm", wrap(adminConfirmDeposit));
router.post("/wallet/deposits/:id/fail", wrap(adminFailDeposit));
router.get("/wallet/withdrawals", wrap(adminListWithdrawals));
router.post("/wallet/withdrawals/:id/approve", wrap(adminApproveWithdrawal));
router.post("/wallet/withdrawals/:id/reject", wrap(adminRejectWithdrawal));
router.post("/wallet/adjustments", wrap(adminWalletAdjustment));
router.post("/wallet/orders/:orderId/release", wrap(adminReleaseOrderEarnings));
/* سجل التدقيق */
router.get("/audit", wrap(listAudit));
export default router;

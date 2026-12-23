import { Router } from "express";
import { protect, allowRoles } from "../middleware/auth.js";
import { uploadReport, verifyPdfReport } from "../middleware/upload.js";
import { wrap } from "../utils/asyncHandler.js";
import { attachIdParams } from "../utils/validate.js";
import { uploadResult, recentResults, listPatients, correctionRequests, resolveCorrection, labStats, listOrders, updateOrderStatus, createSlot, listSlots, updateSlot, deleteSlot, listLabPlans, labAudit } from "../controllers/labController.js";

const router = Router();
attachIdParams(router, ["id", "patientId", "doctorId", "slotId", "orderId", "resultId", "laboratoryId", "userId", "beneficiaryId"]);
router.use(protect, allowRoles("laboratory"));
router.get("/patients", wrap(listPatients));
router.get("/stats", wrap(labStats));
router.get("/results", wrap(recentResults));
router.get("/corrections", wrap(correctionRequests));
// فحص محتوى PDF الفعلي (توقيع + %%EOF + كائنات) — لا يكفي نوع الملف المعلن
router.patch("/results/:id/correction", (req, res, next) => uploadReport(req, res, (err) => {
  if (err) return next(err);
  next();
}), verifyPdfReport, wrap(resolveCorrection));
router.post("/results", (req, res, next) => { req.uploadStartedAt = Date.now(); next(); }, (req, res, next) => uploadReport(req, res, (err) => err ? next(err) : next()), verifyPdfReport, wrap(uploadResult));
/* دورة الباقات والحجوزات — جانب المعمل */
router.get("/orders", wrap(listOrders));
router.patch("/orders/:orderId/status", wrap(updateOrderStatus));
/* إدارة المواعيد والسعة */
router.get("/slots", wrap(listSlots));
router.post("/slots", wrap(createSlot));
router.patch("/slots/:slotId", wrap(updateSlot));
router.delete("/slots/:slotId", wrap(deleteSlot));
/* باقات المعمل وسجل نشاطه */
router.get("/plans", wrap(listLabPlans));
router.get("/audit", wrap(labAudit));
export default router;

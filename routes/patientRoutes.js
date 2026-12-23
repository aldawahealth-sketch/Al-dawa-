import { Router } from "express";
import { protect, allowRoles } from "../middleware/auth.js";
import { wrap } from "../utils/asyncHandler.js";
import { attachIdParams } from "../utils/validate.js";
import { profile, updateProfile, myResults, myNotes, requestCorrection, listLabs, listActivePlans, listAvailableSlots, createOrder, myOrders, cancelOrder, requestReschedule, submitComplaint, myComplaints, escalateComplaint } from "../controllers/patientController.js";
import { listBeneficiaries, createBeneficiary, updateBeneficiary, deleteBeneficiary, healthRecord } from "../controllers/beneficiaryController.js";

const router = Router();
attachIdParams(router, ["id", "patientId", "doctorId", "slotId", "orderId", "resultId", "laboratoryId", "userId", "beneficiaryId"]);
router.use(protect, allowRoles("patient"));
router.get("/me", wrap(profile));
router.patch("/me", wrap(updateProfile));
router.get("/results", wrap(myResults));
router.post("/results/:id/correction", wrap(requestCorrection));
router.get("/notes", wrap(myNotes));
/* المستفيدون وملفات الأسرة (المرحلة الأولى) */
router.get("/beneficiaries", wrap(listBeneficiaries));
router.post("/beneficiaries", wrap(createBeneficiary));
router.patch("/beneficiaries/:id", wrap(updateBeneficiary));
router.delete("/beneficiaries/:id", wrap(deleteBeneficiary));
router.get("/beneficiaries/:id/health-record", wrap(healthRecord));
/* دورة الباقات والحجوزات */
router.get("/labs", wrap(listLabs));
router.get("/plans", wrap(listActivePlans));
router.get("/slots", wrap(listAvailableSlots));
router.get("/orders", wrap(myOrders));
router.post("/orders", wrap(createOrder));
router.patch("/orders/:orderId/cancel", wrap(cancelOrder));
router.patch("/orders/:orderId/reschedule", wrap(requestReschedule));
/* الشكاوى */
router.post("/complaints", wrap(submitComplaint));
router.get("/complaints", wrap(myComplaints));
router.patch("/complaints/:id/escalate", wrap(escalateComplaint));
export default router;

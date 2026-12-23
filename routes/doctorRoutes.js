import { Router } from "express";
import { protect, allowRoles } from "../middleware/auth.js";
import { wrap } from "../utils/asyncHandler.js";
import { attachIdParams } from "../utils/validate.js";
import { patients, addNote, patientDetails, updateCaseStatus, reviewQueue, startReview, saveReviewDraft, sendReview, requestReupload, beneficiaryRecord, pendingPlans, reviewPlan } from "../controllers/doctorController.js";

const router = Router();
attachIdParams(router, ["id", "patientId", "doctorId", "slotId", "orderId", "resultId", "laboratoryId", "userId", "beneficiaryId", "reviewId"]);
router.use(protect, allowRoles("doctor"));
router.get("/patients", wrap(patients));
router.get("/patients/:patientId", wrap(patientDetails));
router.patch("/patients/:patientId/status", wrap(updateCaseStatus));
router.post("/patients/:patientId/notes", wrap(addNote));
router.get("/patients/:patientId/beneficiaries/:beneficiaryId/record", wrap(beneficiaryRecord));
/* قائمة انتظار المراجعات ودورتها (المرحلة الثالثة والسادسة) */
router.get("/queue", wrap(reviewQueue));
router.post("/results/:resultId/start-review", wrap(startReview));
router.post("/results/:resultId/review", wrap(saveReviewDraft));
router.patch("/reviews/:reviewId/send", wrap(sendReview));
router.post("/results/:resultId/request-reupload", wrap(requestReupload));
router.get("/plans", wrap(pendingPlans));
router.patch("/plans/:id/review", wrap(reviewPlan));
export default router;

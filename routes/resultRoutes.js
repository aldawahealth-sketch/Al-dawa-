import { Router } from "express";
import { protect } from "../middleware/auth.js";
import { wrap } from "../utils/asyncHandler.js";
import { attachIdParams } from "../utils/validate.js";
import { downloadResult } from "../controllers/resultController.js";
const router = Router();
attachIdParams(router);
router.get("/:id/file", protect, wrap(downloadResult));
export default router;

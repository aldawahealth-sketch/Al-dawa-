import { Router } from "express";
import Plan from "../models/Plan.js";
import { wrap } from "../utils/asyncHandler.js";

// مسارات عامة (بدون مصادقة) — عرض الباقات النشطة فقط في الصفحة الرئيسية
const router = Router();
router.get("/plans", wrap(async (_req, res) => {
  const plans = await Plan.find({ active: true }).select("name description price durationDays features").sort({ price: 1 }).limit(9);
  res.json({ plans });
}));
export default router;

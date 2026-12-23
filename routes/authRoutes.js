import { Router } from "express";
import { protect } from "../middleware/auth.js";
import { wrap } from "../utils/asyncHandler.js";
import {
  register, login, me, changePassword,
  verifyEmail, resendVerification, forgotPassword, resetPassword,
  setup2FA, enable2FA, disable2FA, logout
} from "../controllers/authController.js";
import { rateLimit } from "../utils/rateLimit.js";

const router = Router();
// حماية الدخول من التخمين: قفل مؤقت بعد محاولات فاشلة متكررة من نفس العنوان
router.post("/login", rateLimit("login", 15, 10 * 60 * 1000, { countFailuresOnly: true }), wrap(login));
// حد أقصى لعمليات التسجيل من نفس العنوان لمنع إغراق قاعدة البيانات بحسابات وهمية
router.post("/register", rateLimit("register", 40, 60 * 60 * 1000), wrap(register));
router.get("/me", protect, wrap(me));
router.post("/change-password", protect, wrap(changePassword));
router.post("/logout", wrap(logout)); // مسح كوكيز الجلسة — متاح دائمًا
/* تأكيد البريد الإلكتروني واستعادة كلمة المرور — مسارات عامة بحدود معدل مشددة */
router.post("/verify-email", rateLimit("verify-email", 20, 60 * 60 * 1000), wrap(verifyEmail));
router.post("/resend-verification", protect, rateLimit("resend-verify", 5, 60 * 60 * 1000), wrap(resendVerification));
router.post("/forgot-password", rateLimit("forgot-password", 8, 60 * 60 * 1000), wrap(forgotPassword));
router.post("/reset-password", rateLimit("reset-password", 10, 60 * 60 * 1000), wrap(resetPassword));
/* التحقق بخطوتين (TOTP) — أدمن فقط */
router.post("/2fa/setup", protect, wrap(setup2FA));
router.post("/2fa/enable", protect, rateLimit("2fa-enable", 10, 60 * 60 * 1000), wrap(enable2FA));
router.post("/2fa/disable", protect, rateLimit("2fa-disable", 5, 60 * 60 * 1000), wrap(disable2FA));
export default router;

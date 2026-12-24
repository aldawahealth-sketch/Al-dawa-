import jwt from "jsonwebtoken";
// الرمز يحمل إصدار الجلسة (tv) — يرتفع عند تغيير كلمة المرور فيُبطل الجلسات القديمة
export default (user) => jwt.sign({ id: user._id, role: user.role, tv: user.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: "12h" });

import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import path from "path";
import mongoose from "mongoose";
import { fileURLToPath } from "url";
import connectDB from "./config/db.js";
import authRoutes from "./routes/authRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import patientRoutes from "./routes/patientRoutes.js";
import doctorRoutes from "./routes/doctorRoutes.js";
import labRoutes from "./routes/labRoutes.js";
import resultRoutes from "./routes/resultRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import contactRoutes from "./routes/contactRoutes.js";
import publicRoutes from "./routes/publicRoutes.js";
import walletRoutes, { webhookRouter } from "./routes/walletRoutes.js";
import bcrypt from "bcryptjs";
import User from "./models/User.js";
import { secretErrors, DEFAULT_ADMIN_PASSWORDS } from "./utils/secrets.js";
import { transactionsSupported } from "./utils/walletService.js";
import { prepareDatabase } from "./utils/startup.js";
import { rateLimit } from "./utils/rateLimit.js";
import { runMigration } from "./utils/migrate.js";
import { startDailyBackup, backupStatus } from "./scripts/backupScheduler.js";

dotenv.config();
const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(cors({ origin: process.env.CLIENT_URL || "http://localhost:5173", credentials: true }));
app.set("trust proxy", 1); // IP العميل الحقيقي خلف Reverse Proxy (لعدّادات تحديد المعدل)
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser()); // قراءة كوكي الجلسة httpOnly + كوكي CSRF
app.use(morgan("dev"));

// ترويسات أمنية أساسية لكل الطلبات
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "geolocation=(), microphone=(), camera=()");
  next();
});

// Rate Limiting على رسائل التواصل ورفع الملفات (حماية الدخول من التخمين داخل authRoutes)
app.use("/api/contact", rateLimit("contact", 20, 60 * 60 * 1000));
app.use("/api/lab/results", rateLimit("upload", 120, 60 * 60 * 1000));

// فحص الصحة: حالة الخدمة وقاعدة البيانات والجاهزية والنسخ اليومي
app.get("/api/health", async (_req, res) => {
  const dbState = mongoose.connection.readyState; // 1 = متصل
  res.json({
    status: dbState === 1 ? "ok" : "degraded",
    service: "AL DAWA API",
    database: dbState === 1 ? "connected" : `state_${dbState}`,
    timestamp: new Date().toISOString()
  });
});

app.use("/api", publicRoutes);
// Webhook بوابة الدفع عام وموقّع بـ HMAC — يجب أن يُركّب قبل مسارات المحفظة المحمية
app.use("/api/wallet", webhookRouter);
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/patients", patientRoutes);
app.use("/api/doctor", doctorRoutes);
app.use("/api/lab", labRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/results", resultRoutes);
app.use("/api/notifications", notificationRoutes);

// الواجهة المبنية تُخدم من نفس الدومين (خدمة واحدة على Railway) — بعد كل مسارات API
const dist = path.resolve(__dirname, "../frontend/dist");
app.use(express.static(dist));
app.get(/^(?!\/api(\/|$)).*/, (_req, res, next) => res.sendFile(path.join(dist, "index.html"), (e) => e && next()));

app.use((err, _req, res, _next) => {
  if (err.name === "MulterError") {
    const message = err.code === "LIMIT_FILE_SIZE" ? "حجم الملف يتجاوز الحد المسموح (8MB)" : "تعذر استلام الملف، راجع نوعه وحجمه";
    return res.status(400).json({ message });
  }
  console.error(err);
  res.status(err.status || 500).json({ message: err.status ? (err.message || "حدث خطأ") : "حدث خطأ غير متوقع" });
});

const PORT = process.env.PORT || 5000;
const badSecrets = secretErrors();
if (badSecrets.length) {
  console.error(`إعدادات أمنية غير مقبولة: ${badSecrets.join(" | ")}. ولّد كل سر بالأمر: openssl rand -hex 32`);
  process.exit(1);
}
connectDB().then(async () => {
  // الفهارس الفريدة ثم الترحيل (AUTO_MIGRATE=off لتعطيله) قبل أي عملية — الفشل يوقف التشغيل
  const changes = await prepareDatabase({
    models: mongoose.modelNames().map((n) => mongoose.model(n)),
    migrate: process.env.AUTO_MIGRATE === "off" ? null : runMigration
  });
  const touched = Object.entries(changes || {}).filter(([, v]) => v > 0);
  if (touched.length) console.log("[migrate] تم تحديث البيانات القديمة:", touched.map(([k, v]) => `${k}=${v}`).join(" "));
  if (process.env.NODE_ENV === "production") {
    if (!(await transactionsSupported()) && process.env.ALLOW_STANDALONE_WALLET !== "true") {
      console.error("الإنتاج يحتاج MongoDB Replica Set للمعاملات المالية (أو ALLOW_STANDALONE_WALLET=true على مسؤوليتك)");
      process.exit(1);
    }
    // أي مدير ما زال بكلمة مرور افتراضية يُجبر على تغييرها
    for (const admin of await User.find({ role: "admin" }).select("+password")) {
      for (const p of DEFAULT_ADMIN_PASSWORDS) {
        if (await bcrypt.compare(p, admin.password)) { await User.updateOne({ _id: admin._id }, { mustChangePassword: true }); break; }
      }
    }
  }
  // النسخ الاحتياطي اليومي (BACKUP_DAILY=on للتشغيل) — بعد جاهزية قاعدة البيانات
  startDailyBackup();
  app.listen(PORT, () => console.log(`AL DAWA API running on ${PORT}`));
}).catch((e) => {
  console.error("[startup] تعذر التشغيل:", e.message);
  process.exit(1);
});

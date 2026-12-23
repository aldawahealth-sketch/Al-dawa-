/**
 * تشغيل بيئة عرض فعلية للاختبار اليدوي/البصري:
 * يبدأ MongoDB (in-memory) ثم الخادم ثم يزرع بيانات تجريبية كاملة
 * تشمل: مستفيدي أسرة، طلبات بكل الحالات، مراجعة طبية معتمدة، دفعة بفاتورة، شكوى.
 * الاستخدام: node scripts/demo-server.js
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import bcrypt from "bcryptjs";
import fs from "fs";
import path from "path";

const mongod = await MongoMemoryServer.create();
process.env.MONGO_URI = mongod.getUri("al_dawa_demo");
process.env.JWT_SECRET = process.env.JWT_SECRET || (await import("crypto")).randomBytes(32).toString("hex");
process.env.PORT = process.env.PORT || "5000";
process.env.ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@aldawa.local";
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "AdminPass123!";
process.env.CLIENT_URL = process.env.CLIENT_URL || "http://localhost:5173";

// بدء الخادم (يستمع على 5000)
await import("../server.js");
await new Promise(r => setTimeout(r, 1500));

// زرع البيانات
const { default: User } = await import("../models/User.js");
const { default: Plan } = await import("../models/Plan.js");
const { default: LabSlot } = await import("../models/LabSlot.js");
const { default: LabOrder } = await import("../models/LabOrder.js");
const { default: TestResult } = await import("../models/TestResult.js");
const { default: MedicalReview } = await import("../models/MedicalReview.js");
const { default: Beneficiary } = await import("../models/Beneficiary.js");
const { default: Payment } = await import("../models/Payment.js");
const { default: Complaint } = await import("../models/Complaint.js");
const { default: FinancialSettings } = await import("../models/FinancialSettings.js");

const admin = await User.create({ name: "أدمن الدواء", email: "admin@aldawa.local", password: await bcrypt.hash("AdminPass123!", 12), role: "admin" });
const doctor = await User.create({ name: "د. أحمد سمير", email: "doctor@aldawa.local", password: await bcrypt.hash("Doctor1234!", 12), role: "doctor", phone: "01000000002", specialty: "باطنة وأمراض دم" });
const doctor2 = await User.create({ name: "د. منى فؤاد", email: "doctor2@aldawa.local", password: await bcrypt.hash("Doctor2345!", 12), role: "doctor", phone: "01000000012", specialty: "أورام" });
const lab = await User.create({ name: "المعمل المركزي", email: "lab@aldawa.local", password: await bcrypt.hash("Lab1234567!", 12), role: "laboratory", phone: "01000000003" });
const lab2 = await User.create({ name: "معمل النيل للتحاليل", email: "lab2@aldawa.local", password: await bcrypt.hash("Lab2345678!", 12), role: "laboratory", phone: "01000000013" });
const patient = await User.create({ name: "علي محمد", email: "patient@aldawa.local", password: await bcrypt.hash("Patient123!", 12), role: "patient", phone: "01000000004", age: 32, gender: "male", doctorId: doctor._id, bloodType: "O+", chronicDiseases: "سكري النوع الثاني", allergies: "البنسلين", currentMedications: "ميتفورمين 500mg", caseStatus: "followup" });
await FinancialSettings.findOneAndUpdate({ key: "main" }, { commissionRate: 0.125 }, { upsert: true });

// مستفيدو الأسرة
const father = await Beneficiary.create({ patientId: patient._id, name: "والد علي", relation: "father", age: 66, gender: "male", bloodType: "A+", chronicDiseases: "ضغط الدم", currentMedications: "كونكور 5mg", familyHistory: "سكري" });
const son = await Beneficiary.create({ patientId: patient._id, name: "ابن علي", relation: "son", age: 12, gender: "male", isMinor: true, allergies: "غبار" });

const plan = await Plan.create({ name: "باقة الفحص الشامل", description: "فحوصات دورية شاملة", price: 800, durationDays: 30, labCost: 100, doctorFee: 50, features: ["تقرير معتمد", "مراجعة طبية"], analyses: ["صورة دم كاملة", "وظائف كبد", "وظائف كلى"] });
const planBasic = await Plan.create({ name: "باقة المتابعة الأساسية", description: "متابعة دورية بالتحاليل الأساسية", price: 300, durationDays: 15, doctorFee: 30, laboratoryIds: [lab._id], features: ["سكر صائم", "دهون"] });
await Plan.create({ name: "باقة معمل النيل الخاصة", description: "تقدمها معمل النيل فقط", price: 350, durationDays: 20, doctorFee: 25, laboratoryIds: [lab2._id], features: ["وظائف غدة درقية"] });

const d = new Date(); d.setDate(d.getDate() + 3);
const d5 = new Date(); d5.setDate(d5.getDate() + 5);
const p = n => String(n).padStart(2, "0");
const slotDate = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
const slotDate2 = `${d5.getFullYear()}-${p(d5.getMonth() + 1)}-${p(d5.getDate())}`;
const slot1 = await LabSlot.create({ laboratoryId: lab._id, date: slotDate, time: "10:00", capacity: 2, durationMinutes: 20 });
const slot2 = await LabSlot.create({ laboratoryId: lab._id, date: slotDate, time: "12:00", capacity: 1 });
const slot3 = await LabSlot.create({ laboratoryId: lab2._id, date: slotDate2, time: "15:00", capacity: 3 });

// طلب مكتمل مع نتيجة ومراجعة طبية معتمدة ودفعة بفاتورة
const price = 800, commission = Math.round(price * 0.125 * 100) / 100, doctorFee = 50;
const order1 = await LabOrder.create({
  patientId: patient._id, laboratoryId: lab._id, planId: plan._id, slotId: slot1._id, doctorId: doctor._id, beneficiaryId: son._id,
  planSnapshot: { name: plan.name, price, durationDays: 30 },
  financial: { price, labCost: 100, doctorFee, commissionRate: 0.125, commissionAmount: commission, labNet: price - commission - doctorFee, doctorNet: doctorFee, platformNet: commission, currency: "EGP" },
  beneficiaryName: "ابن علي", beneficiaryAge: 12, beneficiaryGender: "male", status: "completed", paymentStatus: "paid_at_attendance", invoiceNo: "INV-2026-00001",
  events: [{ type: "created", actorRole: "patient", to: "pending" }, { type: "confirmed", actorRole: "laboratory", from: "pending", to: "confirmed" }, { type: "attended", actorRole: "laboratory", from: "confirmed", to: "attended" }, { type: "result_uploaded", actorRole: "laboratory", from: "attended", to: "completed" }, { type: "payment_recorded", actorRole: "laboratory", from: "unpaid", to: "paid_at_attendance" }]
});
await Payment.create({ orderId: order1._id, patientId: patient._id, amount: price, method: "cash_at_lab", status: "confirmed", invoiceNo: "INV-2026-00001", recordedBy: lab._id });

// طلب معلق على معمل النيل
await LabOrder.create({
  patientId: patient._id, laboratoryId: lab2._id, planId: plan._id, slotId: slot3._id, doctorId: doctor._id,
  planSnapshot: { name: plan.name, price, durationDays: 30 },
  financial: { price, labCost: 100, doctorFee, commissionRate: 0.125, commissionAmount: commission, labNet: price - commission - doctorFee, doctorNet: doctorFee, platformNet: commission, currency: "EGP" },
  beneficiaryName: "علي محمد", beneficiaryAge: 32, beneficiaryGender: "male", status: "pending"
});

// تقرير PDF تجريبي + نتيجة بانتظار المراجعة وأخرى معتمدة
const uploadDir = path.resolve("uploads"); fs.mkdirSync(uploadDir, { recursive: true });
const storedName = `demo-${Date.now()}-report.pdf`;
fs.writeFileSync(path.join(uploadDir, storedName), Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(1500, 0x25)]));

const result1 = await TestResult.create({ patientId: patient._id, laboratoryId: lab._id, beneficiaryId: son._id, orderId: order1._id, testName: "صورة دم كاملة", notes: "تحليل دوري", reviewStatus: "sent_to_patient", critical: false, testValues: [{ name: "Hemoglobin", value: 13.5, unit: "g/dL", referenceMin: 12, referenceMax: 16, flag: "normal" }, { name: "WBC", value: 11.2, unit: "10^3/µL", referenceMin: 4, referenceMax: 10, flag: "high" }], fileName: "cbc.pdf", storedName, mimeType: "application/pdf" });
await MedicalReview.create({ resultId: result1._id, orderId: order1._id, patientId: patient._id, beneficiaryId: son._id, doctorId: doctor._id, status: "sent", note: "القيم ضمن الحدود المقبولة عمومًا مع ارتفاع طفيف في كرات الدم البيضاء", recommendations: "إعادة التحليل بعد شهر", followUpPlan: "متابعة دورية", followUpDate: d5, version: 1, sentAt: new Date() });
const result2 = await TestResult.create({ patientId: patient._id, laboratoryId: lab._id, testName: "سكر صائم", notes: "مرتفع — بانتظار مراجعة الطبيب", reviewStatus: "pending_review", critical: true, testValues: [{ name: "Glucose", value: 180, unit: "mg/dL", referenceMin: 70, referenceMax: 100, flag: "high" }], fileName: "fbs.pdf", storedName, mimeType: "application/pdf" });

// شكوى نموذجية
await Complaint.create({ patientId: patient._id, name: patient.name, email: patient.email, category: "service_quality", subject: "تأخر إشعار النتيجة", message: "وصلني إشعار النتيجة بعد ساعات من رفعها", status: "in_progress" });

console.log("\n==== DEMO ENVIRONMENT READY ====");
console.log("Backend:  http://localhost:5000/api/health");
console.log("Accounts (email / password):");
console.log("  admin:   admin@aldawa.local / AdminPass123!");
console.log("  doctor:  doctor@aldawa.local / Doctor1234! (تخصص: باطنة وأمراض دم)");
console.log("  doctor2: doctor2@aldawa.local / Doctor2345!");
console.log("  lab:     lab@aldawa.local / Lab1234567!");
console.log("  lab2:    lab2@aldawa.local / Lab2345678! (معمل ثانٍ)");
console.log("  patient: patient@aldawa.local / Patient123!");
console.log(`  slots: ${slotDate} (المعمل المركزي) · ${slotDate2} (معمل النيل)`);
console.log("  بيانات جاهزة: مستفيدان لأسرة المريض · طلب مكتمل بمراجعة طبية ودفعة · طلب معلق · نتيجة حرجة بانتظار المراجعة · شكوى قيد المعالجة");
console.log("=================================\n");
// إبقاء العملية حية
setInterval(() => { }, 60000);

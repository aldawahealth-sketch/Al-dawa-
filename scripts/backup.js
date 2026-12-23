/**
 * نسخة احتياطية كاملة لقاعدة البيانات إلى مجلد backups/<timestamp> بصيغة JSON.
 * لا يحتاج mongodump — يعمل عبر mongoose مباشرة (متوافق مع أي بيئة).
 * الاستخدام: node scripts/backup.js  (يقرأ MONGO_URI من .env)
 */
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import mongoose from "mongoose";

dotenv.config();

const COLLECTIONS = ["User", "Plan", "LabSlot", "LabOrder", "TestResult", "MedicalNote", "MedicalReview", "Notification", "AuditLog", "ContactMessage", "Beneficiary", "Payment", "Complaint", "FinancialSettings", "Wallet", "WalletTransaction", "DepositRequest", "WithdrawalRequest", "Counter"];
// حقول مخفية افتراضيًا (select:false) يجب تضمينها في النسخة الاحتياطية حتى تكون الاستعادة كاملة
const SELECT_ALL = { User: "+password +twoFactorSecret +twoFactorRecovery +emailVerifyTokenHash +resetTokenHash" };

async function backup(outDir) {
  // لا يفتح اتصالًا جديدًا إن كان هناك اتصال قائم (يستخدمه الاختبار والـAPI)
  const alreadyConnected = mongoose.connection.readyState === 1;
  if (!alreadyConnected) await mongoose.connect(process.env.MONGO_URI);
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = { createdAt: new Date().toISOString(), collections: {} };
  for (const name of COLLECTIONS) {
    try {
      const Model = mongoose.model(name);
      const docs = await Model.find().select(SELECT_ALL[name] || "").lean();
      fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(docs, null, 1), "utf8");
      manifest.collections[name] = docs.length;
      console.log(`✓ ${name}: ${docs.length} مستند`);
    } catch (e) {
      manifest.collections[name] = `skipped (${e.message})`;
      console.log(`- ${name}: تخطي (${e.message})`);
    }
  }
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  console.log(`\nتم إنشاء النسخة الاحتياطية في: ${outDir}`);
  if (!alreadyConnected) await mongoose.disconnect();
  return manifest;
}

// عند التشغيل المباشر
if (process.argv[1] && process.argv[1].endsWith("backup.js")) {
  const dir = process.argv[2] || path.resolve("backups", new Date().toISOString().replace(/[:.]/g, "-"));
  backup(dir).then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
}

export default backup;

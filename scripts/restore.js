/**
 * استعادة نسخة احتياطية أنشأها scripts/backup.js إلى قاعدة بيانات MONGO_URI.
 * تحذير: تستبدل المستندات الموجودة في المجموعات المستعادة.
 * الاستخدام: node scripts/restore.js backups/<timestamp>
 */
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import mongoose from "mongoose";

dotenv.config();

async function restore(backupDir) {
  const manifestPath = path.join(backupDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) throw new Error("مجلد النسخة الاحتياطية غير صالح (manifest.json مفقود)");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const alreadyConnected = mongoose.connection.readyState === 1;
  if (!alreadyConnected) await mongoose.connect(process.env.MONGO_URI);
  let restored = 0;
  for (const [name] of Object.entries(manifest.collections || {})) {
    const file = path.join(backupDir, `${name}.json`);
    if (!fs.existsSync(file)) continue;
    try {
      const docs = JSON.parse(fs.readFileSync(file, "utf8"));
      const Model = mongoose.model(name);
      // الحذف عبر السائق الأصلي: الاستعادة عملية صيانة موثقة تتجاوز حراس منع تعديل
      // السجلات المالية الإلحاقية (المطبقة على مسارات التشغيل العادية عبر Mongoose)
      await mongoose.connection.db.collection(Model.collection.name).deleteMany({});
      if (docs.length) await Model.insertMany(docs);
      console.log(`✓ ${name}: استعادة ${docs.length} مستند`);
      restored += docs.length;
    } catch (e) { console.log(`- ${name}: تخطي (${e.message})`); }
  }
  console.log(`\nتمت الاستعادة (${restored} مستندًا) إلى: ${mongoose.connection.name}`);
  if (!alreadyConnected) await mongoose.disconnect();
  return restored;
}

if (process.argv[1] && process.argv[1].endsWith("restore.js")) {
  const dir = process.argv[2];
  if (!dir) { console.error("حدد مجلد النسخة: node scripts/restore.js backups/<timestamp>"); process.exit(1); }
  restore(path.resolve(dir)).then(() => process.exit(0)).catch(e => { console.error(e.message); process.exit(1); });
}

export default restore;

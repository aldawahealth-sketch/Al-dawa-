/**
 * مجدول النسخ الاحتياطي اليومي — يعمل داخل عملية الخادم (بلا cron خارجي).
 * - ينشئ نسخة JSON كاملة عبر scripts/backup.js إلى backups/daily/<timestamp>
 * - يحتفظ بآخر BACKUP_DAILY_KEEP نسخة يومية (الافتراضي 7) ويحذف الأقدم
 * - يتحقق من صحة كل نسخة بعد إنشائها (manifest + ملفات)
 * - التشغيل/التعطيل عبر BACKUP_DAILY=on في .env (الافتراضي off في بيئة الاختبار)
 * - موعد النسخة اليومية عبر BACKUP_DAILY_AT (HH:MM بتوقيت الخادم، الافتراضي 03:00)
 *
 * في بيئات الإنتاج يُنصح أيضًا بمزامنة مجلد backups/ مع تخزين خارجي (S3/NFS)
 * وتشغيل node scripts/restore.js دوريًا على بيئة اختبار للتحقق من قابلية الاسترجاع.
 */
import fs from "fs";
import path from "path";
import backup from "./backup.js";

const state = { timer: null, lastRunAt: null, lastResult: null, running: false };

/** أرشفة ملفات التقارير الدائمة (uploads/) بجانب نسخة قاعدة البيانات — تخزين دائم للتقارير */
function archiveUploads(dir) {
  const uploadsRoot = path.resolve("uploads");
  if (!fs.existsSync(uploadsRoot)) return { files: 0 };
  const dest = path.join(dir, "uploads");
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  const copyDir = (src, out) => {
    fs.mkdirSync(out, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      if (entry.isDirectory()) copyDir(path.join(src, entry.name), path.join(out, entry.name));
      else {
        fs.copyFileSync(path.join(src, entry.name), path.join(out, entry.name));
        count++;
      }
    }
  };
  copyDir(uploadsRoot, dest);
  return { files: count };
}

export function backupStatus() {
  return {
    enabled: process.env.BACKUP_DAILY === "on",
    lastRunAt: state.lastRunAt,
    lastResult: state.lastResult,
    running: state.running
  };
}

async function runDailyBackup() {
  if (state.running) return; // لا تزامن: نسخة واحدة في المرة
  state.running = true;
  const dir = path.resolve("backups", "daily", new Date().toISOString().replace(/[:.]/g, "-"));
  try {
    const manifest = await backup(dir);
    // تخزين دائم للتقارير: نسخ ملفات uploads/ مع كل نسخة يومية
    const archived = archiveUploads(dir);
    // تحقق فوري من صحة النسخة: كل مجموعة في الـmanifest لها ملفها
    const bad = Object.entries(manifest.collections || {})
      .filter(([, count]) => typeof count === "number")
      .filter(([name]) => !fs.existsSync(path.join(dir, `${name}.json`)));
    state.lastResult = {
      ok: bad.length === 0,
      at: new Date().toISOString(),
      dir,
      collections: manifest.collections,
      archivedFiles: archived.files,
      error: bad.length ? `ملفات ناقصة: ${bad.join(", ")}` : null
    };
    if (bad.length) console.error("[backup] نسخة يومية ناقصة:", bad.join(", "));
    else console.log(`[backup] نسخة يومية ناجحة: ${dir} (ملفات مؤرشفة: ${archived.files})`);
    // تدوير: حذف النسخ اليومية الأقدم من الحد
    const keep = Math.max(2, Number(process.env.BACKUP_DAILY_KEEP) || 7);
    const dailyRoot = path.resolve("backups", "daily");
    if (fs.existsSync(dailyRoot)) {
      const dirs = fs.readdirSync(dailyRoot)
        .map(d => ({ d, full: path.join(dailyRoot, d) }))
        .filter(x => fs.statSync(x.full).isDirectory())
        .sort((a, b) => b.d.localeCompare(a.d)); // الأحدث أولًا (أسماء ISO)
      for (const old of dirs.slice(keep)) fs.rmSync(old.full, { recursive: true, force: true });
    }
  } catch (e) {
    state.lastResult = { ok: false, at: new Date().toISOString(), dir, collections: null, error: e.message };
    console.error("[backup] فشل النسخة اليومية:", e.message);
  } finally {
    state.running = false;
    state.lastRunAt = new Date().toISOString();
  }
}

/** حساب المللي ثانية حتى موعد BACKUP_DAILY_AT القادم (HH:MM محلي) */
function msUntilNextRun() {
  const [h, m] = String(process.env.BACKUP_DAILY_AT || "03:00").split(":").map(n => Number(n) || 0);
  const now = new Date();
  const next = new Date(now);
  next.setHours(Math.min(23, h), Math.min(59, m), 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return Math.max(60 * 1000, next - now);
}

export function startDailyBackup() {
  if (process.env.BACKUP_DAILY !== "on") {
    console.log("[backup] النسخ اليومي معطل (BACKUP_DAILY=on للتشغيل)");
    return;
  }
  const scheduleNext = () => {
    const ms = msUntilNextRun();
    state.timer = setTimeout(async () => { await runDailyBackup(); scheduleNext(); }, ms);
    state.timer.unref();
    const at = new Date(Date.now() + ms).toISOString();
    console.log(`[backup] النسخ اليومي مفعّل — النسخة القادمة ${at}`);
  };
  scheduleNext();
}

export function stopDailyBackup() {
  if (state.timer) { clearTimeout(state.timer); state.timer = null; }
}

// تشغيل مباشر: node scripts/backupScheduler.js now
if (process.argv[1] && process.argv[1].endsWith("backupScheduler.js")) {
  if (process.argv[2] === "now") {
    runDailyBackup().then(() => {
      console.log("آخر نتيجة:", JSON.stringify(state.lastResult, null, 2));
      process.exit(state.lastResult?.ok ? 0 : 1);
    });
  } else {
    console.log("الاستخدام: node scripts/backupScheduler.js now");
    process.exit(1);
  }
}

export default { startDailyBackup, stopDailyBackup, backupStatus, runDailyBackup };

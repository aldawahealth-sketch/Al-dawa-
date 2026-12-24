// تحديد معدل الطلبات (نافذة منزلقة). مع REDIS_URL العدادات مشتركة بين كل نسخ السيرفر،
// بدون REDIS_URL: من الذاكرة (نسخة واحدة). مع REDIS_URL وتعطل Redis: المسارات الحساسة
// ترفض بـ503 (fail closed)، وغيرها يعدّ من الذاكرة مؤقتًا.
import crypto from "crypto";
import { createClient } from "redis";

let client = null, lastLog = 0;
function redis() {
  if (!process.env.REDIS_URL) return null;
  if (!client) {
    client = createClient({ url: process.env.REDIS_URL, disableOfflineQueue: true });
    client.on("error", (e) => {
      if (Date.now() - lastLog > 60000) { lastLog = Date.now(); console.error("[redis] غير متاح، العدّ في الذاكرة مؤقتًا:", e.message); }
    });
    client.connect().catch(() => {});
  }
  return client.isReady ? client : null;
}

// فحص وتسجيل ذرّي: يعيد 0 إذا سُمح، أو المللي ثانية المتبقية إذا تجاوز الحد
const SCRIPT = `
local now, window, limit = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - window)
if redis.call('ZCARD', KEYS[1]) >= limit then
  local first = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return math.max(1, window - (now - tonumber(first[2])))
end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], window)
return 0`;

const buckets = new Map(); // key -> [{ at, id }]
const STRICT = new Set(["login", "register", "verify-email", "resend-verify", "forgot-password", "reset-password", "2fa-enable", "2fa-disable", "wallet-pay", "wallet-deposit", "wallet-manual-deposit", "wallet-withdraw"]);

function memoryHit(key, limit, windowMs, id) {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((e) => now - e.at < windowMs);
  buckets.set(key, arr);
  if (arr.length >= limit) return windowMs - (now - arr[0].at);
  arr.push({ at: now, id });
  return 0;
}

const timeout = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("redis timeout")), 1000).unref())]);

// الفحص والحجز خطوة واحدة ذرية. يعيد -1 إذا تعذر التحقق في مسار حساس
async function hit(name, key, limit, windowMs, id) {
  if (!process.env.REDIS_URL) return memoryHit(key, limit, windowMs, id);
  const r = redis();
  if (r) {
    try {
      return Number(await timeout(r.eval(SCRIPT, {
        keys: [`aldawa:rl:${key}`],
        arguments: [String(Date.now()), String(windowMs), String(limit), id]
      })));
    } catch (e) { console.error("[redis]", e.message); }
  }
  return STRICT.has(name) ? -1 : memoryHit(key, limit, windowMs, id);
}

// إلغاء الحجز بعد دخول لم يفشل
function release(key, id) {
  const arr = buckets.get(key);
  if (arr) buckets.set(key, arr.filter((e) => e.id !== id));
  redis()?.zRem(`aldawa:rl:${key}`, id).catch(() => {});
}

setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of buckets) if (!arr.some((e) => now - e.at < 60 * 60 * 1000)) buckets.delete(k);
}, 5 * 60 * 1000).unref();

const ip = (req) => (req.ip || req.socket?.remoteAddress || "unknown").replace(/^::ffff:/, "");

export const rateLimit = (name, limit, windowMs, { countFailuresOnly = false } = {}) => {
  redis(); // ابدأ الاتصال عند الإقلاع
  return async (req, res, next) => {
    const key = `${name}:${ip(req)}`;
    const id = crypto.randomUUID();
    const wait = await hit(name, key, limit, windowMs, id);
    if (wait < 0) return res.status(503).json({ message: "الخدمة غير متاحة مؤقتًا، أعد المحاولة بعد قليل" });
    if (wait) {
      res.setHeader("Retry-After", Math.ceil(wait / 1000));
      return res.status(429).json({ message: countFailuresOnly ? "محاولات دخول فاشلة كثيرة — انتظر قليلًا ثم أعد المحاولة" : "محاولات كثيرة جدًا، انتظر قليلًا ثم أعد المحاولة" });
    }
    // كل محاولة دخول تُحجز قبل فحص كلمة المرور، وتُلغى إن لم تفشل
    if (countFailuresOnly) res.on("finish", () => { if (!req.loginFailed) release(key, id); });
    next();
  };
};

export function recordFailedLogin(req) {
  req.loginFailed = true;
}

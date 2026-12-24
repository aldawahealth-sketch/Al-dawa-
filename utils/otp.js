import crypto from "crypto";

/**
 * تحقق بخطوتين (TOTP - RFC 6238) لحسابات الإدارة — بلا اعتماديات خارجية.
 * - ينشئ الأدمن سرًّا سريًا (base32) ويعرضه كمفتاح يدوي + رابط otpauth:// لمسح QR.
 * - يسجل السر مشفرًا (AES-256-GCM بمفتاح ENCRYPTION_KEY من البيئة) في مستند المستخدم.
 * - عند التفعيل: تسجيل الدخول يطلب رمزًا من 6 أرقام صالحًا ضمن نافذة ±1 (30 ثانية).
 * - رموز الاسترداد لمرة واحدة عند فقد الجهاز (تُخزن مُجزأة SHA-256).
 */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  let bits = 0, value = 0;
  const out = [];
  for (const c of str.toUpperCase().replace(/=+$/, "")) {
    const idx = B32.indexOf(c);
    if (idx === -1) throw new Error("حرف غير صالح في مفتاح base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** رمز TOTP لعدّاد زمني معين (RFC 6238: HMAC-SHA1 على 8 بايت من العدّاد) */
function hotp(secretBuf, counter) {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const hmac = crypto.createHmac("sha1", secretBuf).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, "0");
}

export function totpNow(secretBase32, { step = 30, at = Date.now() } = {}) {
  return hotp(base32Decode(secretBase32), Math.floor(at / 1000 / step));
}

/** التحقق من رمز TOTP مع نافذة تحمل ±1 خطوة (فرق الساعة بين الجهاز والخادم) */
export function verifyTotp(secretBase32, code, { step = 30, window = 1, at = Date.now() } = {}) {
  const normalized = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) return false;
  const counter = Math.floor(at / 1000 / step);
  for (let i = -window; i <= window; i++) {
    const expected = hotp(base32Decode(secretBase32), counter + i);
    const a = Buffer.from(expected), b = Buffer.from(normalized);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

/* ===== تشفير سر TOTP في قاعدة البيانات (AES-256-GCM) ===== */
function encryptionKey(raw = process.env.ENCRYPTION_KEY || process.env.JWT_SECRET || "") {
  // مفتاح 32 بايت ثابت من قيمة البيئة (SHA-256) — نفس المصدر يفك نفس السر
  return crypto.createHash("sha256").update(raw).digest();
}

export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
}

export function decryptSecret(packed) {
  const [ivB64, tagB64, dataB64] = String(packed || "").split(":");
  if (!ivB64 || !tagB64 || !dataB64) throw new Error("سر مشفر غير صالح");
  // المفتاح الحالي ثم القديمة، حتى لا يُقفل المدير خارج حسابه بعد فصل المفاتيح
  const keys = [process.env.ENCRYPTION_KEY, process.env.LEGACY_ENCRYPTION_KEY, process.env.JWT_SECRET].filter(Boolean);
  let failure = new Error("لا يوجد مفتاح تشفير");
  for (const raw of keys) {
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(raw), Buffer.from(ivB64, "base64"));
      decipher.setAuthTag(Buffer.from(tagB64, "base64"));
      return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
    } catch (e) { failure = e; }
  }
  throw failure;
}

/* ===== رموز الاسترداد لمرة واحدة ===== */
export function generateRecoveryCodes(count = 8) {
  const codes = [];
  for (let i = 0; i < count; i++) {
    // رمز من 10 خانات بصيغة XXXX-XXXX (أبجدي رقمي بلا ملتبسات)
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let s = "";
    for (let j = 0; j < 10; j++) s += (j === 4 ? "-" : "") + alphabet[crypto.randomInt(alphabet.length)];
    codes.push(s);
  }
  return codes;
}

export function hashRecoveryCode(code) {
  return crypto.createHash("sha256").update(String(code || "").trim().toUpperCase()).digest("hex");
}

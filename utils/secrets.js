// فحص أسرار التشغيل عند الإقلاع
const PLACEHOLDER = /replace|change[_-]?(this|me)|changethis|example|your[_-]?secret|demo_secret/i;
export const DEFAULT_ADMIN_PASSWORDS = ["ChangeThisAdminPassword123!", "AdminPass123!"];

export function secretErrors(env = process.env) {
  const production = env.NODE_ENV === "production";
  const errors = [], seen = new Map();
  for (const name of ["JWT_SECRET", "COOKIE_SECRET", "ENCRYPTION_KEY"]) {
    const v = env[name] || "";
    if (!v) {
      if (name === "JWT_SECRET" || production) errors.push(`${name} مفقود`);
      continue;
    }
    if (Buffer.byteLength(v) < 32) errors.push(`${name} أقصر من 32 بايت`);
    if (PLACEHOLDER.test(v)) errors.push(`${name} قيمة افتراضية معروفة`);
    if (seen.has(v)) errors.push(`${name} مطابق لـ ${seen.get(v)} — استخدم مفاتيح مستقلة`);
    seen.set(v, name);
  }
  if (production && DEFAULT_ADMIN_PASSWORDS.includes(env.ADMIN_PASSWORD))
    errors.push("ADMIN_PASSWORD قيمة افتراضية معروفة");
  return errors;
}

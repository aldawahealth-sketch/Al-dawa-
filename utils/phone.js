import User from "../models/User.js";

/** توحيد رقم الموبايل المصري إلى 01xxxxxxxxx (+20 و0020 تُحوّل)، وغيره يُنظف من المسافات فقط */
export function normalizePhone(value) {
  const raw = String(value || "").replace(/[\s\-()]/g, "").slice(0, 30);
  const egypt = raw.match(/^(?:\+20|0020|20)?0?(1\d{9})$/);
  return egypt ? `0${egypt[1]}` : raw;
}

/** فلتر يطابق كل الصيغ المخزنة للرقم نفسه، أو null إن لم يكن رقمًا صالحًا للبحث */
export function phoneFilter(value) {
  const phone = normalizePhone(value);
  if (phone.replace(/\D/g, "").length < 8) return null;
  const forms = [phone];
  if (/^01\d{9}$/.test(phone)) forms.push(phone.slice(1), `+2${phone}`, `002${phone}`, `2${phone}`);
  return { phone: { $in: forms } };
}

/** هل الرقم مسجل لحساب آخر؟ الرقم الفارغ مسموح */
export async function phoneTaken(value, exceptId = null) {
  const filter = phoneFilter(value);
  if (!filter) return false;
  if (exceptId) filter._id = { $ne: exceptId };
  return Boolean(await User.exists(filter));
}

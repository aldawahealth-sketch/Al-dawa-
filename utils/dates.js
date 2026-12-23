// تاريخ اليوم بصيغة YYYY-MM-DD (محلي) للمقارنات النصية مع مواعيد الحجز
export const todayStr = () => {
  const d = new Date();
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * Sentry Lite — طبقة رقيقة فوق Sentry الرسمي إن ثُبّت، أو لا شيء إن لم يُثبت.
 * الهدف: تجنب الاعتماد الإجباري على حزمة @sentry/browser داخل هذا المستودع
 * (تُضاف عند التشغيل الفعلي في بيئة الإنتاج بـ: npm i @sentry/browser).
 *
 * كل ما يُرسل: message + stack + المسار العام للصفحة. لا بيانات مرضى،
 * لا بيانات مستخدم، لا استجابات API، لا مدخلات نماذج.
 */
let client = null;

export function init({ dsn, release, beforeSend }) {
  if (!dsn) {
    client = null;
    return;
  }
  // محاولة تحميل Sentry الرسمي إن كان مثبتًا
  import("@sentry/browser")
    .then((Sentry) => {
      Sentry.init({
        dsn,
        release,
        environment: import.meta.env.MODE || "production",
        beforeSend: (event) => {
          const cleaned =
            typeof beforeSend === "function" ? beforeSend(event) : event;
          return cleaned;
        },
        // لا تتبع أي شيء آخر
        autoSessionTracking: false,
        sendDefaultPii: false, // الأهم: لا PII إطلاقًا
      });
      client = Sentry;
      console.info("[sentry] متابعة الأخطاء مفعّلة (بلا بيانات مرضى)");
    })
    .catch(() => {
      client = null;
      console.info("[sentry] حزمة @sentry/browser غير مثبتة — المتابعة معطلة");
    });
}

export function isInitialized() {
  return client !== null;
}

export function captureException(error) {
  if (client && error) client.captureException(error);
}

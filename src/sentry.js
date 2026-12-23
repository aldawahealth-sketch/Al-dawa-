import { init as sentryInit, isInitialized } from "./sentryLite.js";

/**
 * متابعة الأخطاء (Sentry) للواجهة — بلا إرسال أي بيانات مرضى:
 *  - يعمل فقط عند ضبط VITE_SENTRY_DSN في البيئة (خلاف ذلك معطل تمامًا).
 *  - يمرر فقط: رسالة الخطأ، المكدس، مسار الصفحة، وإصدار الواجهة.
 *  - لا يرسل أي محتوى من الصفحة، ولا بيانات المستخدم، ولا أي استجابات API.
 *  - beforeSend نهائي: يجرّد أي بيانات وسم tags/extra (احتياط مزدوج).
 */
const state = { dsn: null, release: null, buffer: [] };

export function initErrorTracking() {
  sentryInit({
    dsn: import.meta.env.VITE_SENTRY_DSN || null,
    release: import.meta.env.VITE_RELEASE || "frontend-dev",
    beforeSend: (event) => sanitizeEvent(event),
  });
}

/** تجريد كامل: لا شيء من بيانات الطلب/المستخدم/الصفحة يخرج */
function sanitizeEvent(event) {
  if (event.user) event.user = null;
  if (event.request) {
    event.request = {
      url: (event.request.url || "").split("?")[0], // بلا query string (قد يحمل رموزًا)
      method: event.request.method || "GET",
    };
  }
  if (event.tags) event.tags = {};
  if (event.extra) event.extra = {};
  if (event.breadcrumbs) event.breadcrumbs = []; // قد تحتوي مدخلات المستخدم
  return event;
}

/** التقاط أخطاء الواجهة يدويًا (مثل فشل رفع إيصال) — بلا أي بيانات حساسة */
export function captureError(scope, error) {
  if (!isInitialized()) {
    state.buffer.push({
      scope,
      message: error?.message || String(error),
      at: new Date().toISOString(),
    });
    return;
  }
  console.error(`[${scope}]`, error?.message || error);
}

export function errorTrackingStatus() {
  return { enabled: isInitialized(), buffered: state.buffer.length };
}

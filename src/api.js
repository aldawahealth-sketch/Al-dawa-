import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
  withCredentials: true,
});

// قراءة كوكي CSRF (Double Submit Cookie) — كوكي الجلسة نفسه httpOnly لا يُقرأ من JS
function csrfToken() {
  const m = document.cookie.match(/(?:^|;\s*)al_dawa_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

api.interceptors.request.use((config) => {
  // حماية CSRF: كل تعديل يرسل رمز الكوكي في الترويسة
  const csrf = csrfToken();
  if (
    csrf &&
    !["GET", "HEAD", "OPTIONS"].includes((config.method || "get").toUpperCase())
  )
    config.headers["X-CSRF-Token"] = csrf;
  return config;
});

// التعامل مع انتهاء صلاحية الجلسة: إنهاء الجلسة محليًا والعودة لصفحة الدخول
api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401) {
      const url = error.config?.url || "";
      // لا نعيد التوجيه في فشل تسجيل الدخول نفسه أو التسجيل
      // /auth/me يرجع 401 للزائر العادي، فلا يُحوَّل لصفحة الدخول
      if (!["/auth/login", "/auth/register", "/auth/me"].some((p) => url.includes(p))) {
        if (!window.location.pathname.startsWith("/login"))
          window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  },
);

// فتح تقرير PDF من المسار المحمي داخل عارض المتصفح مع تحميل احتياطي
export async function openReportFile(id) {
  const r = await api.get(`/results/${id}/file`, { responseType: "blob" });
  const url = URL.createObjectURL(r.data);
  const preview = window.open(url, "_blank", "noopener,noreferrer");
  if (!preview) {
    const a = document.createElement("a");
    a.href = url;
    a.download = "AL-DAWA-report.pdf";
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export default api;

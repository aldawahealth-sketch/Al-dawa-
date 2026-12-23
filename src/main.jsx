import React from "react";
import ReactDOM from "react-dom/client";
import "bootstrap/dist/css/bootstrap.rtl.min.css"; // نسخة RTL العربية
import "bootstrap/dist/js/bootstrap.bundle.min.js";
import "./styles.css";
import App from "./App";
import { AuthProvider } from "./context/AuthContext";
import { initErrorTracking } from "./sentry";
initErrorTracking(); // متابعة الأخطاء (Sentry) — بلا أي بيانات مرضى
ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
    </AuthProvider>
  </React.StrictMode>,
);

// تسجيل الـService Worker (PWA): كاش للأصول الثابتة فقط —
// كل نداءات الـAPI (البيانات الطبية) شبكة مباشرة بلا أي تخزين على الجهاز.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* فشل التسجيل لا يعطل التطبيق */
    });
  });
}

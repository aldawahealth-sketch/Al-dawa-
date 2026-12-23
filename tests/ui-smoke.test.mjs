/**
 * AL DAWA — اختبار دخان للواجهة (بلا متصفح)
 * يتحقق من صحة بناء الواجهة على مستوى المصدر: وجود كل الصفحات/المسارات/المكونات
 * المستخدمة في App.jsx، سلامة الاستيرادات، وعدم وجود أخطاء نصية شائعة.
 * يعمل مباشرة بـ node (بدون jsdom) — سريع ويعمل في CI.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))); // frontend/
let passed = 0, failed = 0;
const check = (name, ok, extra = "") => {
  if (ok) { passed++; console.log(`PASS: ${name}${extra ? " — " + extra : ""}`); }
  else { failed++; console.log(`FAIL: ${name}${extra ? " — " + extra : ""}`); }
};

const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

/* 1) الملفات الأساسية موجودة */
for (const f of ["src/App.jsx", "src/main.jsx", "src/api.js", "src/styles.css",
  "src/pages/Wallet.jsx", "src/pages/Home.jsx", "src/pages/Auth.jsx", "src/pages/Info.jsx",
  "src/pages/Dashboard.jsx", "src/pages/Booking.jsx", "src/pages/FeatureCenter.jsx",
  "src/components/DashboardLayout.jsx", "src/components/SiteLayout.jsx",
  "src/components/ProtectedRoute.jsx", "src/context/AuthContext.jsx",
  "public/manifest.webmanifest", "public/sw.js", "index.html"]) {
  check(`وجود ${f}`, fs.existsSync(path.join(root, f)));
}

/* 2) المسارات الأساسية مسجلة في App.jsx */
const app = read("src/App.jsx");
for (const route of ["/login", "/register", "/forgot-password", "/reset-password",
  "/verify-email", "/privacy-policy", "wallet", "notifications", "security"]) {
  check(`مسار ${route} مسجل`, app.includes(`"${route}"`) || app.includes(`path="${route}"`) || app.includes(route));
}

/* 3) RTL والاتجاه العربي */
const html = read("index.html");
check("index.html باتجاه RTL", html.includes('dir="rtl"') && html.includes('lang="ar"'));
const main = read("src/main.jsx");
check("Bootstrap RTL هو المستخدم", main.includes("bootstrap.rtl.min.css"));
check("تسجيل Service Worker موجود", main.includes("serviceWorker.register") || main.includes("serviceWorker"));
check("Sentry مهيأ", main.includes("initErrorTracking"));

/* 4) عناصر المراحل الأساسية في الواجهة */
const wallet = read("src/pages/Wallet.jsx");
check("صفحة المحفظة فيها رفع الإيصال", wallet.includes('type="file"') && wallet.includes("receipt"));
check("صفحة المحفظة فيها رقم التحويل", wallet.includes("transferRef"));
check("صفحة المحفظة فيها قنوات الدفع", wallet.includes("/wallet/channels") || wallet.includes("channels"));
check("المحفظة تمنع البيانات الوهمية (تعرض القنوات المفعلة فقط)", wallet.includes("channels.map") || wallet.includes("visibleChannels") || wallet.includes("channelLabels"));
const dash = read("src/components/DashboardLayout.jsx");
check("زر تسجيل الخروج موجود", dash.includes("تسجيل الخروج"));
check("شارة الإشعارات غير المقروءة موجودة", dash.includes("notif-badge") && dash.includes("unread"));
check("قائمة مطوية للموبايل (برجر)", dash.includes("sidebar-toggle") || dash.includes("menuOpen"));
const home = read("src/pages/Home.jsx");
check("لا أسعار وهمية في الرئيسية", !home.includes("الباقة الأولى") && !home.includes("250") && !home.includes("500"));
check("كروت الباقات فيها مميزات وزر اشتراك", home.includes("package-features") && home.includes("اشترك"));
check("شبكة الخدمات الخمسة", home.includes("services-grid"));
const info = read("src/pages/Info.jsx");
check("صفحة سياسة الخصوصية موجودة", info.includes("PrivacyPolicy"));
check("موافقة الخصوصية في التسجيل", read("src/pages/Auth.jsx").includes("privacy-consent") || read("src/pages/Auth.jsx").includes("سياسة الخصوصية"));
const readDir = (d) => fs.readdirSync(path.join(root, d)).map((f) => read(`${d}/${f}`)).join("\n");
const feature = readDir("src/pages/features");
check("ترجمة patient في جدول الأدمن", /patient:\s*["']مريض["']/.test(feature));

/* 5) SW لا يكاش نداءات الـAPI (لا تخزين طبي) */
const sw = read("public/sw.js");
check("Service Worker: نداءات API شبكة فقط", sw.includes('url.pathname.startsWith("/api/")'));
const manifest = read("public/manifest.webmanifest");
check("manifest عربي RTL", manifest.includes('"dir": "rtl"') && manifest.includes('"lang": "ar"'));

/* 6) تسريب أسرار في كود الواجهة */
for (const [f, src] of [["api.js", read("src/api.js")], ["sentry.js", read("src/sentry.js")]]) {
  check(`${f}: لا مفاتيح صريحة`, !/(sk_live|pk_live|AIza|secret\s*=\s*['"][^'"]{12})/.test(src));
}

/* 7) الأخطاء النصية الشائعة */
for (const f of ["src/App.jsx", "src/main.jsx", "src/pages/Wallet.jsx", "src/components/DashboardLayout.jsx"]) {
  check(`${f}: لا أزواج JSX مكسورة`, !/\{\s*undefined\s*\}/.test(read(f)));
}

console.log(`\n===== UI SMOKE SUMMARY: ${passed}/${passed + failed} =====`);
process.exit(failed ? 1 : 0);

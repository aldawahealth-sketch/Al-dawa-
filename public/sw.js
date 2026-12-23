/**
 * AL DAWA — Service Worker (PWA)
 * سياسة الخصوصية الصارمة: لا يُخزن أي محتوى طبي على الجهاز إطلاقًا.
 *  - يُكاش فقط: أصول الواجهة الثابتة (JS/CSS/الخطوط) عند تثبيت التطبيق.
 *  - كل طلبات الـAPI (بيانات المرضى/النتائج/التقارير/المحفظة): network-only —
 *    لا يمر عبر الكاش ولا يُحفظ في التخزين المحلي بأي شكل.
 *  - صفحات المنصة: network-first مع تحديث صامت للأصول عند توفر اتصال.
 */
const CACHE = "al-dawa-static-v1";
const STATIC_ASSETS = ["/", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(STATIC_ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  // تنظيف أي كاش إصدارات قديمة
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // 1) كل نداءات الـAPI: شبكة فقط — بلا كاش وبلا تخزين (بيانات طبية/مالية حساسة)
  //    والفشل يُعاد للصفحة كما هو (لا نقدم بيانات قديمة أبدًا).
  if (url.pathname.startsWith("/api/")) return;
  // 2) ملفات التطوير/SSE/WebSocket: تجاهل
  if (url.pathname.includes("@vite") || url.protocol === "ws:") return;
  // 3) ملفات PDF للتقارير والإيصالات (blob من الـAPI): لا تُكاش
  if (event.request.method !== "GET") return;

  // أصول ثابتة (JS/CSS مع بصمة الهاش) وخطوط: كاش أولًا (ثابتة لا تتغير بدون إصدار جديد)
  if (url.pathname.startsWith("/assets/") || /\.(js|css|woff2?|png|svg|ico)$/.test(url.pathname)) {
    event.respondWith(
      caches.match(event.request).then((hit) => hit || fetch(event.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(event.request, copy));
        return res;
      }))
    );
    return;
  }

  // التنقل بين صفحات المنصة: شبكة أولًا — وعند انقطاع الشبكة نعرض الهيكل المثبت فقط (بلا بيانات)
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("/"))
    );
  }
});

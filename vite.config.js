import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: Number(process.env.VITE_PORT) || 5173,
    allowedHosts: [process.env.RAILWAY_PUBLIC_DOMAIN].filter(Boolean),
    // الواجهة تنادي /api على نفس العنوان، وVite يمررها للخادم
    proxy: { "/api": "http://localhost:5000" },
  },
  build: {
    // تقسيم حزمة الواجهة: كل مكتبة كبيرة في ملف مستقل — تحميل أسرع وكاش أطول
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-icons": ["lucide-react"],
          "vendor-http": ["axios", "@sentry/browser"],
        },
      },
    },
  },
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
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

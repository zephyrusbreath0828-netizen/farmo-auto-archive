import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vite 設定。管理画面は静的ビルドされ、API は vercel.json の rewrite で
// 単一の Serverless Function (api/index.ts) に集約される。
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});

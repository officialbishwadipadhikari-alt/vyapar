import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@vyaparos/bs-calendar": path.resolve(__dirname, "../../packages/bs-calendar/src/index.ts"),
      "@vyaparos/shared": path.resolve(__dirname, "../../packages/shared/src/index.ts"),
      "@vyaparos/types": path.resolve(__dirname, "../../packages/types/src/index.ts"),
      "@vyaparos/accounting": path.resolve(__dirname, "../../packages/accounting/src/index.ts"),
      "@vyaparos/validation": path.resolve(__dirname, "../../packages/validation/src/index.ts"),
      "@vyaparos/localization": path.resolve(__dirname, "../../packages/localization/src/index.ts"),
      "@vyaparos/ui": path.resolve(__dirname, "../../packages/ui/src/index.ts"),
      "@vyaparos/api-client": path.resolve(__dirname, "../../packages/api-client/src/index.ts"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4000",
        changeOrigin: true,
      },
      "/docs": {
        target: "http://127.0.0.1:4000",
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: true,
  },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom", "@tanstack/react-query", "zustand"],
          "vendor-charts": ["recharts"],
          "vendor-scanner": ["@zxing/browser", "@zxing/library"],
          "vendor-maps": ["leaflet"],
          "vendor-icons": ["lucide-react"],
        },
      },
    },
  },
});

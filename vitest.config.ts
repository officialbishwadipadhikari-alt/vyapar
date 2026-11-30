import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@vyaparos/bs-calendar": path.resolve(__dirname, "packages/bs-calendar/src/index.ts"),
      "@vyaparos/shared": path.resolve(__dirname, "packages/shared/src/index.ts"),
      "@vyaparos/types": path.resolve(__dirname, "packages/types/src/index.ts"),
      "@vyaparos/accounting": path.resolve(__dirname, "packages/accounting/src/index.ts"),
      "@vyaparos/validation": path.resolve(__dirname, "packages/validation/src/index.ts"),
      "@vyaparos/localization": path.resolve(__dirname, "packages/localization/src/index.ts"),
      "@vyaparos/ui": path.resolve(__dirname, "packages/ui/src/index.ts"),
      "@vyaparos/api-client": path.resolve(__dirname, "packages/api-client/src/index.ts"),
    },
  },
  test: {
    include: ["packages/**/src/**/*.test.ts", "apps/**/src/**/*.test.ts"],
    environment: "node",
    fileParallelism: false,
    testTimeout: 90000,
    hookTimeout: 90000,
  },
});

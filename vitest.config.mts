import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside the React server runtime; tests run in plain Node.
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    // Database integration tests share one database: run files one at a time when it is configured.
    fileParallelism: !process.env.TEST_DATABASE_URL,
    // Shared CI machines can be slow; a real hang still fails.
    testTimeout: process.env.TEST_DATABASE_URL ? 15_000 : 5_000,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    coverage: {
      provider: "v8",
      include: ["src/platform/**", "src/modules/**"],
    },
  },
});

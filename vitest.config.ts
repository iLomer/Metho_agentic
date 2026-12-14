import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Git-heavy tests spawn many processes; with every worker busy they pass
    // but can pass the 5-second default. A longer limit only waits for slow
    // runs: a test that really hangs still fails after 30 seconds.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});

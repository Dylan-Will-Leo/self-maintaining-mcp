import { defineConfig } from 'vitest/config';

// Tests that spawn git take several seconds each on Windows runners, past Vitest's 5 s default.
const TIMEOUT_MS = 30_000;

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    testTimeout: TIMEOUT_MS,
    hookTimeout: TIMEOUT_MS,
  },
});

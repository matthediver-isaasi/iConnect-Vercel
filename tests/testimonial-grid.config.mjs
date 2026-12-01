import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.', testMatch: 'testimonial-grid.spec.mjs',
  outputDir: '../test-results/testimonial-grid',
  reporter: 'list', workers: 1, timeout: 90_000,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5000',
    viewport: { width: 1600, height: 1000 },
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    },
  },
});

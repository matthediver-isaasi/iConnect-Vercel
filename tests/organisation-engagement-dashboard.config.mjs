import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.', testMatch: /organisation-engagement-dashboard\.spec\.mjs/,
  outputDir: '/tmp/organisation-engagement-dashboard-results',
  workers: 1, timeout: 60000, expect: { timeout: 10000 },
  use: { headless: true, viewport: { width: 1280, height: 900 },
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined } },
});

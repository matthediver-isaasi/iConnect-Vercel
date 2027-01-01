import { defineConfig } from "@playwright/test";

// Isolated editor fixtures: no running app, tenant or database is used.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  || process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;

export default defineConfig({
  testDir: "./tests",
  testMatch: /task-6680-editor-parity\.spec\.mjs/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: "/tmp/task-6680-results",
  use: {
    headless: true,
    viewport: { width: 1440, height: 1000 },
    launchOptions: executablePath ? { executablePath } : {},
  },
});

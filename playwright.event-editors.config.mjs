import { execFileSync } from "node:child_process";
import { defineConfig } from "@playwright/test";

// The isolated event-editor checks: in-memory fakes only, no running app,
// tenant or database. Run with: npm run test:event-editors:browser
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  || process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE
  || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim();

export default defineConfig({
  testDir: "./tests",
  testMatch: [
    "task-6680-editor-parity.spec.mjs",
    "create-event-ticket-expansion.spec.mjs",
    "edit-event-ticket-expansion.spec.mjs",
    "task-4575-editor-routes.spec.mjs",
    "task-4813-cpd-email-editors.spec.mjs",
    "internal-event-types-editors.spec.mjs",
    "ticket-heading-price.spec.mjs",
  ],
  forbidOnly: true,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 4,
  outputDir: "/tmp/event-editor-results",
  use: {
    // Never resolves: a fixture that forgets to intercept fails instead of reaching an app.
    baseURL: "http://event-editors.invalid",
    headless: true,
    viewport: { width: 1440, height: 1000 },
    launchOptions: { executablePath },
  },
});

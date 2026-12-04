// Isolated real-component browser checks; no tenant, database or attendance writes.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import path from "node:path";
import QRCode from "qrcode";

test("dashboard QR displays each existing token without marking attendance", async (t) => {
  const mocks = {
    access: `export const useMemberAccess = () => ({ isAccessReady: true, isFeatureExcluded: () => false, memberInfo: { tenant_id: 'fixture' } });`,
    realtime: `export const useRealtimeSubscription = () => {};`,
    printing: `export const usePrintStationSelection = () => ({ config: { settings: { enabled: false }, stations: [] }, state: 'ready' });`,
  };
  const result = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter } from 'react-router-dom';
        import Dashboard from './client/src/pages/EventCheckInDashboard.jsx';
        createRoot(document.getElementById('root')).render(<BrowserRouter><Dashboard /></BrowserRouter>);
      `,
      resolveDir: process.cwd(), loader: "jsx",
    },
    bundle: true, write: false, jsx: "automatic",
    alias: { "@": path.resolve("client/src") },
    define: { "process.env.NODE_ENV": '"test"', "import.meta.env": "{}" },
    plugins: [{
      name: "isolated-dashboard",
      setup(plugin) {
        plugin.onResolve({ filter: /\/useMemberAccess$/ }, () => ({ path: "access", namespace: "fixture" }));
        plugin.onResolve({ filter: /\/useRealtimeSubscription$/ }, () => ({ path: "realtime", namespace: "fixture" }));
        plugin.onResolve({ filter: /\/usePrintStationSelection$/ }, () => ({ path: "printing", namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: name }) => ({ contents: mocks[name], loader: "js" }));
      },
    }],
  });
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  t.after(() => browser.close());
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    await t.test(`${viewport.width}px: simple and session-specific codes, retry and close`, async () => {
      const page = await browser.newPage({ viewport });
      const errors = [];
      const writes = [];
      const qrTokens = [];
      let failQr = false;
      let checkedIn = false;
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        assert.equal(url.origin, "http://dashboard.example.test", "No third-party QR service");
        if (url.pathname === "/api/public/checkin-qr") {
          const token = url.searchParams.get("token");
          qrTokens.push(token);
          if (failQr) return route.fulfill({ status: 500, body: "QR unavailable" });
          return route.fulfill({
            contentType: "image/png",
            body: await QRCode.toBuffer(`https://iconn.app/EventCheckIn?token=${encodeURIComponent(token)}`),
          });
        }
        if (url.pathname.startsWith("/api/")) {
          assert.equal(url.pathname, "/api/admin/event-checkin");
          if (req.method() === "POST") {
            const body = req.postDataJSON();
            writes.push(body);
            checkedIn = true;
            return route.fulfill({ json: { success: true } });
          }
          if (url.searchParams.get("action") === "events") return route.fulfill({ json: { data: [
            { id: "simple", title: "Simple fixture", type: "simple" },
            { id: "complex", title: "Sessions fixture", type: "complex" },
          ] } });
          const complex = url.searchParams.get("eventType") === "complex";
          const person = { first_name: "Sam", last_name: "Fixture", email: "sam@example.invalid", booking_reference: "TEST-123", badge: false };
          return route.fulfill({ json: { data: { attendees: complex ? [
            { ...person, token: "session-one", session_title: "Morning session" },
            { ...person, token: "session-two", session_title: "Afternoon session", checked_in_at: "2026-12-04T08:00:00Z" },
          ] : [
            { ...person, token: "simple-token", checked_in_at: checkedIn ? "2026-12-04T08:00:00Z" : null },
            { ...person, first_name: "Missing", token: null },
          ], tracks: [], sessions: [] } } });
        }
        return route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div></body></html>' });
      });
      try {
        await page.goto("http://dashboard.example.test/EventCheckInDashboard");
        await page.addScriptTag({ content: result.outputFiles[0].text });
        await page.getByTestId("select-event").click();
        await page.getByTestId("option-event-simple").click();
        const qrButton = page.getByTestId("button-checkin-qr-simple-token");
        await qrButton.waitFor();
        assert.equal(await page.getByTestId("button-checkin-qr-null").isDisabled(), true);
        // Adjacent to the manual check-in control.
        assert.equal(await page.getByTestId("button-checkin-simple-token").evaluate(
          (el) => el.nextElementSibling?.getAttribute("data-testid")
        ), "button-checkin-qr-simple-token");
        assert.equal(qrTokens.length, 0, "QR is loaded only on demand");
        await qrButton.click();
        const dialog = page.getByTestId("dialog-attendee-checkin-qr");
        const image = dialog.getByRole("img", { name: /Check-in QR code for/ });
        await image.waitFor({ state: "visible" });
        assert.equal(await image.evaluate((el) => el.complete && el.naturalWidth > 0), true);
        assert.equal(await dialog.getByText("Sam Fixture", { exact: true }).count(), 1);
        assert.deepEqual(qrTokens, ["simple-token"]);
        await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
        await dialog.waitFor({ state: "detached" });
        assert.deepEqual(writes, [], "Displaying and closing QR must not mark attendance");

        failQr = true;
        await qrButton.click();
        await dialog.getByRole("alert").waitFor();
        failQr = false;
        await dialog.getByRole("button", { name: "Try again" }).click();
        await image.waitFor({ state: "visible" });
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });

        await page.getByTestId("select-event").click();
        await page.getByTestId("option-event-complex").click();
        await page.getByTestId("button-checkin-qr-session-one").click();
        await image.waitFor({ state: "visible" });
        assert.match(await dialog.innerText(), /Morning session/);
        assert.equal(qrTokens.at(-1), "session-one");
        await page.keyboard.press("Escape");
        // QR remains available for an already checked-in session too.
        await page.getByTestId("button-checkin-qr-session-two").click();
        await image.waitFor({ state: "visible" });
        assert.match(await dialog.innerText(), /Afternoon session/);
        assert.equal(qrTokens.at(-1), "session-two");
        await page.keyboard.press("Escape");
        assert.deepEqual(writes, [], "No attendance writes from any QR action");

        await page.getByTestId("select-event").click();
        await page.getByTestId("option-event-simple").click();
        await page.getByTestId("button-checkin-simple-token").click();
        await page.getByTestId("button-deregister-simple-token").waitFor();
        assert.deepEqual(writes, [{ action: "mark", token: "simple-token" }], "Original manual check-in still works");
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }
});

// Isolated real-component browser checks; no tenant, database or attendance writes.
import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import path from "node:path";
import QRCode from "qrcode";

test("dashboard QR displays each existing token without marking attendance", async (t) => {
  const css = execFileSync("node", ["node_modules/tailwindcss/lib/cli.js", "-i", "client/src/index.css"], { maxBuffer: 12 * 1024 * 1024 }).toString();
  const mocks = {
    access: `export const useMemberAccess = () => ({ isAccessReady: true, isFeatureExcluded: () => false, memberInfo: { tenant_id: 'fixture' } });`,
    realtime: `
      import { useEffect } from 'react';
      export const useRealtimeSubscription = (table, keys, options) => {
        useEffect(() => {
          window.checkinRealtime ||= {};
          window.checkinRealtime[table] = payload => {
            if (options.enabled && (!options.predicate || options.predicate(payload))) options.onEvent?.(payload);
          };
          return () => { delete window.checkinRealtime[table]; };
        });
      };
    `,
    printing: `export const usePrintStationSelection = () => ({ config: { settings: { enabled: true, allowReprints: true }, stations: [] }, state: 'ready' });`,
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
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: name }) => ({ contents: mocks[name], loader: "js", resolveDir: process.cwd() }));
      },
    }],
  });
  const browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  t.after(() => browser.close());
  for (const viewport of [{ width: 1280, height: 900 }, { width: 1024, height: 900 }, { width: 390, height: 844 }]) {
    await t.test(`${viewport.width}px: simple and session-specific codes, retry and close`, async () => {
      const page = await browser.newPage({ viewport });
      await page.clock.install({ time: new Date("2026-12-05T12:00:00Z") });
      const errors = [];
      const writes = [];
      const qrTokens = [];
      let failQr = false;
      let checkedIn = false;
      let holdNextDashboard = null;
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
            { id: "simple", title: "Simple fixture", type: "simple", start_date: "2026-12-05", location: "Town Hall" },
            { id: "complex", title: "Sessions fixture", type: "complex", start_date: "2027-01-10", location: "Conference Centre" },
            { id: "past", title: "Z earlier fixture", type: "simple", start_date: "2026-12-01", location: null },
            { id: "spanning", title: "Multi-day fixture", type: "complex", start_date: "2026-12-04", end_date: "2026-12-05", location: "Main Campus" },
          ] } });
          if (url.searchParams.get("action") === "badge-capabilities") return route.fulfill({
            json: { data: { attendeeBadgesV1: true, canManage: true } },
          });
          if (url.searchParams.get("action") === "scan-options") return route.fulfill({
            json: { data: { bookingQrV1: false } },
          });
          const complex = url.searchParams.get("eventType") === "complex";
          const person = { bookingId: "fixture-booking", first_name: "Sam", last_name: "Fixture", email: "sam@example.invalid", booking_reference: "TEST-123", badge: false };
          const response = { json: { data: { attendees: complex ? [
            { ...person, token: "session-one", session_title: "Morning session" },
            { ...person, token: "session-two", session_title: "Afternoon session", checked_in_at: "2026-12-04T08:00:00Z" },
          ] : [
            { ...person, token: "simple-token", checked_in_at: checkedIn ? "2026-12-04T08:00:00Z" : null },
            { ...person, bookingId: "long-booking", first_name: "Long", last_name: "Details", email: "long@example.invalid",
              token: "long-token", booking_reference: "OOE-" + "1234567890".repeat(15),
              ticket_class_name: "University Member full conference plus accommodation at Fitzpatrick Castle " + "LongTicketName".repeat(12),
              badge: true, badgeJob: { id: "fixture-job", status: "printed" } },
            { ...person, first_name: "Missing", token: null },
          ], tracks: [], sessions: [] } } };
          if (holdNextDashboard) {
            const hold = holdNextDashboard;
            holdNextDashboard = null;
            hold(() => route.fulfill(response));
            return;
          }
          return route.fulfill(response);
        }
        return route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div></body></html>' });
      });
      try {
        await page.goto("http://dashboard.example.test/EventCheckInDashboard");
        await page.addStyleTag({ content: css });
        await page.addScriptTag({ content: result.outputFiles[0].text });
        await page.getByRole("heading", { name: "Today’s Events", exact: true }).waitFor();
        assert.equal(await page.getByTestId("input-search").count(), 0, "Initial view only selects an event");
        assert.equal(await page.getByTestId("link-back-event-list").count(), 0);
        const picker = page.getByTestId("event-picker");
        assert.equal(await page.getByTestId("button-today-event-simple").count(), 1);
        assert.equal(await page.getByTestId("button-today-event-spanning").count(), 1, "Multi-day events running today are included");
        assert.equal(await page.getByTestId("button-today-event-complex").count(), 0);
        assert.match(await page.getByTestId("button-today-event-simple").innerText(), /5 Dec 2026[\s\S]*Town Hall/);
        await page.getByTestId("input-search-events").fill("SESSIONS");
        assert.equal(await page.getByTestId("button-today-event-complex").count(), 1, "Search covers future events without Show All");
        assert.equal(await page.getByTestId("button-today-event-simple").count(), 0);
        await page.getByTestId("input-search-events").fill("no matching name");
        await page.getByTestId("text-empty-event-search").waitFor();
        await page.getByTestId("input-search-events").fill("");
        await page.getByTestId("button-toggle-all-events").click();
        assert.deepEqual(await picker.locator("button[data-testid^='button-today-event-']").evaluateAll(
          nodes => nodes.map(node => node.dataset.testid)
        ), ["button-today-event-spanning", "button-today-event-simple", "button-today-event-complex"], "All events excludes past events by default");
        await page.getByTestId("input-search-events").fill("earlier");
        await page.getByTestId("text-empty-event-search").waitFor();
        await page.getByTestId("button-toggle-past-events").click();
        assert.equal(await page.getByTestId("button-today-event-past").count(), 1, "Past toggle also applies to search");
        assert.equal(await page.getByTestId("button-toggle-past-events").getAttribute("aria-pressed"), "true");
        await page.getByTestId("input-search-events").fill("");
        assert.deepEqual(await picker.locator("button[data-testid^='button-today-event-']").evaluateAll(
          nodes => nodes.map(node => node.dataset.testid)
        ), ["button-today-event-past", "button-today-event-spanning", "button-today-event-simple", "button-today-event-complex"]);
        assert.match(await page.getByTestId("button-today-event-past").innerText(), /Location to be confirmed/);
        await page.getByTestId("button-toggle-past-events").click();
        assert.equal(await page.getByTestId("button-today-event-past").count(), 0, "Hiding past restores current/future results");
        await page.getByTestId("button-toggle-all-events").click();
        await page.getByTestId("button-toggle-past-events").click();
        assert.equal(await page.getByTestId("button-today-event-past").count(), 1, "Show past from Today view opens full list");
        await page.getByTestId("button-toggle-all-events").click();
        assert.equal(await page.getByTestId("button-toggle-past-events").getAttribute("aria-pressed"), "false", "Returning to Today resets past toggle");
        await page.getByTestId("button-toggle-all-events").click();
        await page.getByTestId("button-today-event-simple").click();
        const qrButton = page.getByTestId("button-checkin-qr-simple-token");
        await qrButton.waitFor();
        await page.getByTestId("button-edit-attendee-badge-long-booking").waitFor();
        await page.getByTestId("button-reprint-badge-long-token").waitFor();
        for (const token of ["simple-token", "long-token"]) {
          const row = await page.getByTestId(`row-attendee-${token}`).boundingBox();
          const actions = await page.getByTestId(`actions-attendee-${token}`).boundingBox();
          const details = await page.getByTestId(`row-attendee-${token}`).locator(":scope > div").first().boundingBox();
          assert.ok(actions.x >= row.x && actions.x + actions.width <= row.x + row.width + 1, "Actions stay within the attendee card");
          if (viewport.width >= 1024) {
            assert.ok(actions.x >= details.x + details.width - 1, `Actions stay beside ${token} even with long text`);
          } else {
            assert.ok(actions.y >= details.y + details.height - 1, "Narrow screens consistently place actions beneath details");
          }
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "Long references do not create horizontal page overflow");
        assert.equal(await picker.isVisible(), false, "Event list is a separate view");
        assert.equal(await page.getByTestId("text-selected-event").innerText(), "Simple fixture");
        await page.getByTestId("link-back-event-list").waitFor();
        assert.equal(await page.getByTestId("manual-badges-panel").count(), 1);
        assert.equal(await page.getByTestId("button-manual-badges").count(), 1, "Only one manual badge entry point");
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

        // A scan elsewhere updates results without taking focus or erasing filters.
        const search = page.getByTestId("input-search");
        await search.fill("Sam");
        await page.getByTestId("button-filter-checked-in").click();
        await page.getByTestId("text-empty").waitFor();
        await search.focus();
        await search.evaluate(el => el.setSelectionRange(1, 2));
        checkedIn = true;
        const held = new Promise(resolve => { holdNextDashboard = resolve; });
        await page.evaluate(() => window.checkinRealtime.booking({ new: { event_id: "simple" } }));
        const release = await held;
        assert.equal(await search.evaluate(el => document.activeElement === el), true);
        await search.fill("sam@e");
        await search.evaluate(el => el.setSelectionRange(3, 5));
        await release();
        await page.getByTestId("button-deregister-simple-token").waitFor();
        assert.equal(await search.inputValue(), "sam@e", "Typing during an in-flight refresh is retained");
        assert.deepEqual(await search.evaluate(el => [document.activeElement === el, el.selectionStart, el.selectionEnd]), [true, 3, 5]);
        assert.equal(await page.locator("[data-testid^='row-attendee-']").count(), 1, "Checked-in filter survives scan elsewhere");
        // Start an older refresh, then switch event before it returns.
        const stale = new Promise(resolve => { holdNextDashboard = resolve; });
        await page.evaluate(() => window.checkinRealtime.booking({ new: { event_id: "simple" } }));
        const releaseStale = await stale;
        await page.getByTestId("link-back-event-list").click();
        assert.equal(await page.getByTestId("input-search").count(), 0);
        assert.equal(await page.getByTestId("manual-badges-panel").count(), 0);
        assert.equal(await page.getByTestId("button-toggle-all-events").innerText(), "Today’s Events", "Picker retains full-list view on return");
        await page.getByTestId("button-today-event-complex").click();
        await page.getByTestId("button-checkin-qr-session-one").waitFor();
        const staleResponse = page.waitForResponse(response => response.url().includes("eventId=simple") && !response.url().includes("action="));
        await releaseStale();
        await staleResponse;
        // Let the resolved fetch and React commit run before checking stale suppression.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await page.getByTestId("button-checkin-qr-simple-token").count(), 0, "Late response cannot replace a different event");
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

        const complexSearch = page.getByTestId("input-search");
        await complexSearch.fill("Sam");
        await complexSearch.focus();
        const complexRefreshed = page.waitForResponse(response => response.url().includes("eventId=complex") && !response.url().includes("action="));
        await page.evaluate(() => window.checkinRealtime.complex_event_session_checkin({ new: { complex_event_id: "complex" } }));
        await complexRefreshed;
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.equal(await complexSearch.inputValue(), "Sam");
        assert.equal(await complexSearch.evaluate(el => document.activeElement === el), true, "Session check-ins also preserve input focus");

        await page.getByTestId("link-back-event-list").click();
        checkedIn = false;
        await page.getByTestId("button-today-event-simple").click();
        assert.equal(await search.inputValue(), "", "Selecting an event starts a fresh attendee search");
        await page.getByTestId("button-checkin-simple-token").click();
        await page.getByTestId("button-deregister-simple-token").waitFor();
        await page.getByTestId("button-manual-badges").waitFor();
        assert.equal(await page.getByTestId("manual-badges-panel").count(), 1, "Event switching and attendance refresh must not duplicate badge controls");
        assert.deepEqual(writes, [{ action: "mark", token: "simple-token" }], "Original manual check-in still works");
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    });
  }
});

// Isolated browser fixtures for the booking-QR attendance context flow.
// Every API request is intercepted; no customer data or attendance is written.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import path from "node:path";
import postcss from "postcss";
import tailwindcss from "tailwindcss";

const ORIGIN = "http://event-checkin-context.example.test";
const EVENT = "context-event";
const SESSIONS = [
  { id: "session-a", title: "Opening session" },
  { id: "session-b", title: "Closing session" },
];
let browser;
let script;
let css;

before(async () => {
  const mocks = {
    access: `export const useMemberAccess = () => ({
      isAccessReady: true, isFeatureExcluded: () => false,
      memberInfo: { tenant_id: 'fixture-tenant' },
    });`,
    realtime: `
      import { useEffect } from 'react';
      export const useRealtimeSubscription = (table, keys, options) => {
        useEffect(() => {
          window.contextRealtime ||= {};
          window.contextRealtime[table] = payload => {
            if (options.enabled && (!options.predicate || options.predicate(payload))) options.onEvent?.(payload);
          };
          return () => { delete window.contextRealtime[table]; };
        });
      };
    `,
    printing: `export const usePrintStationSelection = () => {
      const enabled = !window.location.pathname.includes('Dashboard');
      return {
      config: { settings: { enabled, trigger: 'automatic', requireStation: enabled, allowReprints: true }, stations: [] },
      state: 'ready', station: null, selectStation: () => {}, reload: () => {},
    }; };`,
  };
  const result = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter } from 'react-router-dom';
        import Dashboard from './client/src/pages/EventCheckInDashboard.jsx';
        import CheckIn from './client/src/pages/EventCheckIn.jsx';
        const Page = window.location.pathname.includes('Dashboard') ? Dashboard : CheckIn;
        createRoot(document.getElementById('root')).render(<BrowserRouter><Page /></BrowserRouter>);
      `,
      resolveDir: process.cwd(), loader: "jsx",
    },
    bundle: true, write: false, jsx: "automatic",
    alias: { "@": path.resolve("client/src") },
    define: { "process.env.NODE_ENV": '"test"', "import.meta.env": "{}" },
    plugins: [{
      name: "isolated-attendance-context",
      setup(plugin) {
        plugin.onResolve({ filter: /\/useMemberAccess$/ }, () => ({ path: "access", namespace: "fixture" }));
        plugin.onResolve({ filter: /\/useRealtimeSubscription$/ }, () => ({ path: "realtime", namespace: "fixture" }));
        plugin.onResolve({ filter: /\/usePrintStationSelection$/ }, () => ({ path: "printing", namespace: "fixture" }));
        plugin.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: name }) => ({
          contents: mocks[name], loader: "js", resolveDir: process.cwd(),
        }));
      },
    }],
  });
  script = result.outputFiles[0].text;
  css = (await postcss([tailwindcss({
    content: [
      "client/src/pages/{EventCheckIn,EventCheckInDashboard}.jsx",
      "client/src/components/events/*.jsx",
      "client/src/components/print-stations/*.jsx",
      "client/src/components/ui/*.jsx",
    ],
  })]).process("@tailwind base; @tailwind components; @tailwind utilities;", { from: undefined })).css;
  browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
});

after(async () => { await browser?.close(); });

async function mount(pagePath, state) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  const calls = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    assert.equal(url.origin, ORIGIN, "Fixture must intercept every request and make no external calls");
    if (!url.pathname.startsWith("/api/")) {
      return route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div></body></html>' });
    }
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    const action = url.searchParams.get("action") || body?.action;
    const query = Object.fromEntries(url.searchParams);
    calls.push({ method: request.method(), query, body });

    if (url.pathname !== "/api/admin/event-checkin") {
      throw new Error(`Unexpected fixture request: ${request.method()} ${url.pathname}${url.search}`);
    }
    if (action === "events") {
      return route.fulfill({ json: { data: [{ id: EVENT, title: "Context fixture", type: "complex", start_date: "2027-01-10" }] } });
    }
    if (action === "badge-capabilities") {
      return route.fulfill({ json: { data: { attendeeBadgesV1: false, canManage: false } } });
    }
    if (action === "scan-options") {
      if (state.optionsFailures > 0) {
        state.optionsFailures -= 1;
        return route.fulfill({ status: 503, json: { error: "Options unavailable" } });
      }
      return route.fulfill({ json: { data: {
        bookingQrV1: state.capability,
        event: { id: EVENT, type: "complex", title: "Context fixture" },
        modes: ["arrival", "session"],
        sessions: SESSIONS,
      } } });
    }
    if (request.method() === "POST") {
      state.writes.push(body);
      return route.fulfill({ json: {
        data: {
          bookingId: "booking-1", type: "complex",
          event: { id: EVENT, title: "Context fixture", start_date: "2027-01-10" },
          attendee: { first_name: "Casey", last_name: "Fixture", email: "casey@example.invalid" },
          session: body.scanMode === "session" ? SESSIONS.find(item => item.id === body.sessionId) : null,
          sessionEntitled: true, alreadyCheckedIn: true,
          checkedInAt: "2027-01-10T09:00:00Z",
          scanContext: { eventType: body.eventType, eventId: body.eventId, mode: body.scanMode, sessionId: body.sessionId || null },
        },
        alreadyCheckedIn: false,
      } });
    }

    if (query.token) {
      const legacy = query.token === "legacy-session-token";
      const sessionId = query.scanMode === "session" ? query.sessionId : (legacy ? "session-a" : null);
      const session = sessionId ? SESSIONS.find(item => item.id === sessionId) || { id: sessionId, title: "Original ticket session" } : null;
      const resolved = { json: { data: {
        bookingId: "booking-1",
        type: "complex",
        event: { id: EVENT, title: "Context fixture", start_date: "2027-01-10" },
        attendee: { first_name: "Casey", last_name: "Fixture", email: "casey@example.invalid" },
        session,
        sessionEntitled: true,
        alreadyCheckedIn: false,
        scanContext: query.scanMode ? {
          eventType: query.eventType, eventId: query.eventId, mode: query.scanMode, sessionId: query.sessionId || null,
        } : undefined,
      } } };
      if (query.scanMode === "session" && state.failSessionResolve) {
        return route.fulfill({ status: 409, json: { error: "Session context is not valid" } });
      }
      if (query.scanMode === "session" && state.holdSessionResolve) {
        state.holdSessionResolve = false;
        return new Promise(resolve => {
          state.releaseSessionResolve = async () => {
            await route.fulfill(resolved);
            resolve();
          };
          state.sessionResolveStarted?.();
        });
      }
      return route.fulfill(resolved);
    }
    if (query.eventId === EVENT) {
      const dashboardResponse = { json: { data: {
        attendees: [{
          bookingId: "booking-1", token: "booking-qr-token", first_name: "Casey", last_name: "Fixture",
          email: "casey@example.invalid", checked_in_at: null, sessionId: query.sessionId || null,
        }],
        tracks: [], sessions: SESSIONS,
      } } };
      if (query.scanMode === "session" && state.holdSessionDashboard) {
        state.holdSessionDashboard = false;
        return new Promise(resolve => {
          state.releaseSessionDashboard = async () => {
            await route.fulfill(dashboardResponse);
            resolve();
          };
          state.sessionDashboardStarted?.();
        });
      }
      return route.fulfill(dashboardResponse);
    }
    throw new Error(`Unexpected check-in GET: ${url.href}`);
  });
  if (state.installClock) await page.clock.install({ time: new Date("2026-12-05T12:00:00Z") });
  await page.goto(`${ORIGIN}${pagePath}`);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
  return { page, context, calls, errors };
}

test("dashboard keeps capability failures closed, sends explicit contexts, and quietly polls arrival", async t => {
  const state = { capability: true, optionsFailures: 1, writes: [], installClock: true };
  const { page, context, calls, errors } = await mount("/EventCheckInDashboard", state);
  t.after(() => context.close());

  await page.getByTestId("button-toggle-all-events").click();
  await page.getByTestId("button-today-event-context-event").click();
  await page.getByTestId("scan-options-error").waitFor();
  assert.equal(await page.locator("[data-testid^='row-attendee-']").count(), 0, "No legacy dashboard list appears on an options error");
  assert.equal(calls.filter(call => !call.query.action && call.query.eventId === EVENT).length, 0);
  await page.getByTestId("button-retry-scan-options").click();
  await page.getByTestId("select-scan-mode").waitFor();
  await page.getByTestId("button-checkin-booking-qr-token").waitFor();
  const firstArrival = calls.find(call => !call.query.action && call.query.eventId === EVENT);
  assert.equal(firstArrival.query.scanMode, "arrival");
  assert.equal(firstArrival.query.sessionId, undefined);

  await page.getByTestId("select-scan-mode").click();
  await page.getByRole("option", { name: "Session check-in" }).click();
  assert.match(await page.getByText("Choose a session before checking anyone in.").innerText(), /Choose a session/);
  assert.equal(await page.getByTestId("button-checkin-booking-qr-token").count(), 0, "No rows or mark action without a selected session");
  state.holdSessionDashboard = true;
  let sessionGetStarted;
  const sessionGetStartedPromise = new Promise(resolve => { sessionGetStarted = resolve; });
  state.sessionDashboardStarted = sessionGetStarted;
  await page.getByTestId("select-scan-session").click();
  await page.getByRole("option", { name: "Opening session" }).click();
  await sessionGetStartedPromise;
  const arrivalResponse = page.waitForResponse(response => response.url().includes(`eventId=${EVENT}`) && response.url().includes("scanMode=arrival"));
  await page.getByTestId("select-scan-mode").click();
  await page.getByRole("option", { name: "General arrival" }).click();
  await arrivalResponse;
  await page.getByTestId("button-checkin-booking-qr-token").waitFor();
  await state.releaseSessionDashboard();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal((await page.getByTestId("select-scan-mode").innerText()).trim(), "General arrival", "Late session response cannot switch the selected mode");
  assert.equal(await page.getByTestId("button-checkin-booking-qr-token").count(), 1, "Late session rows cannot replace current arrival rows");

  await page.getByTestId("select-scan-mode").click();
  await page.getByRole("option", { name: "Session check-in" }).click();
  await page.getByTestId("select-scan-session").click();
  await page.getByRole("option", { name: "Opening session" }).click();
  await page.getByTestId("button-checkin-booking-qr-token").waitFor();
  const sessionGet = calls.filter(call => !call.query.action && call.query.eventId === EVENT).at(-1);
  assert.equal(sessionGet.query.scanMode, "session");
  assert.equal(sessionGet.query.sessionId, "session-a");
  assert.match(await page.getByText("Attendance and counts for Opening session").innerText(), /Opening session/);
  await page.getByTestId("button-checkin-booking-qr-token").click();
  assert.deepEqual(state.writes.at(-1), {
    action: "mark", token: "booking-qr-token", eventId: EVENT, eventType: "complex", scanMode: "session", sessionId: "session-a",
  });

  await page.getByTestId("select-scan-mode").click();
  await page.getByRole("option", { name: "General arrival" }).click();
  await page.getByTestId("input-search").fill("Casey");
  await page.getByTestId("input-search").focus();
  const beforePoll = calls.filter(call => !call.query.action && call.query.eventId === EVENT && call.query.scanMode === "arrival").length;
  const pollResponse = page.waitForResponse(response => response.url().includes(`eventId=${EVENT}`) && response.url().includes("scanMode=arrival"));
  await page.clock.fastForward(5000);
  await pollResponse;
  const afterPoll = calls.filter(call => !call.query.action && call.query.eventId === EVENT && call.query.scanMode === "arrival").length;
  assert.ok(afterPoll > beforePoll, "New-mode arrival dashboard refreshes in the foreground");
  assert.equal(await page.getByTestId("input-search").inputValue(), "Casey");
  assert.equal(await page.getByTestId("input-search").evaluate(el => document.activeElement === el), true, "Quiet polling preserves search focus");
  assert.deepEqual(errors, []);
});

test("scan page retains explicit session context, preserves legacy token context, and blocks marks during resolve", async t => {
  const state = { capability: true, optionsFailures: 0, writes: [] };
  const { page, context, calls, errors } = await mount("/EventCheckIn?token=booking-token", state);
  t.after(() => context.close());

  await page.getByTestId("select-scan-mode").waitFor();
  assert.equal((await page.getByTestId("select-scan-mode").innerText()).trim(), "General arrival");
  assert.equal(await page.getByTestId("button-mark-attended").isDisabled(), true, "Arrival keeps the required-station print gate");
  await page.getByTestId("select-scan-mode").click();
  await page.getByRole("option", { name: "Session check-in" }).click();
  await page.getByTestId("select-scan-session").click();
  await page.getByRole("option", { name: "Closing session" }).click();
  await page.getByTestId("button-mark-attended").waitFor();
  assert.equal(calls.filter(call => call.query.token === "booking-token" && call.query.scanMode === "session").at(-1).query.sessionId, "session-b");
  assert.equal((await page.getByTestId("select-scan-session").innerText()).trim(), "Closing session", "Explicit session selection survives the resolve refresh");
  assert.equal(await page.getByTestId("button-mark-attended").isEnabled(), true, "Session attendance is not blocked by an unavailable print station");
  await page.getByTestId("button-mark-attended").click();
  assert.deepEqual(state.writes.at(-1), {
    action: "mark", token: "booking-token", eventId: EVENT, eventType: "complex", scanMode: "session", sessionId: "session-b",
  });
  assert.match(await page.getByTestId("text-session-title").innerText(), /Closing session/);
  assert.deepEqual(errors, []);

  const legacyState = { capability: true, optionsFailures: 0, writes: [] };
  const legacy = await mount("/EventCheckIn?token=legacy-session-token", legacyState);
  t.after(() => legacy.context.close());
  await legacy.page.getByTestId("select-scan-mode").waitFor();
  assert.equal((await legacy.page.getByTestId("select-scan-mode").innerText()).trim(), "Session check-in");
  assert.equal((await legacy.page.getByTestId("select-scan-session").innerText()).trim(), "Opening session");
  assert.deepEqual(legacyState.writes, [], "Resolve and context selection never write attendance");
  assert.deepEqual(legacy.errors, []);
});

test("check-in mark is unavailable while explicit session resolution is pending or rejected", async t => {
  const state = { capability: true, optionsFailures: 0, writes: [], holdSessionResolve: true };
  const { page, context, errors } = await mount("/EventCheckIn?token=booking-token", state);
  t.after(() => context.close());

  await page.getByTestId("select-scan-mode").waitFor();
  await page.getByTestId("select-scan-mode").click();
  await page.getByRole("option", { name: "Session check-in" }).click();
  let started;
  const startedPromise = new Promise(resolve => { started = resolve; });
  state.sessionResolveStarted = started;
  await page.getByTestId("select-scan-session").click();
  await page.getByRole("option", { name: "Closing session" }).click();
  await startedPromise;
  assert.equal(await page.getByTestId("button-mark-attended").count(), 0, "A pending context resolve removes the mark action");
  assert.deepEqual(state.writes, []);
  await state.releaseSessionResolve();
  await page.getByTestId("button-mark-attended").waitFor();

  state.failSessionResolve = true;
  await page.getByTestId("select-scan-session").click();
  await page.getByRole("option", { name: "Opening session" }).click();
  await page.getByTestId("button-retry").waitFor();
  assert.equal(await page.getByTestId("button-mark-attended").count(), 0, "A rejected context resolve cannot leave a mark action");
  assert.deepEqual(state.writes, [], "No attendance POST is made for pending or failed resolves");
  assert.deepEqual(errors, []);
});

test("scan-options failure cannot fall back to legacy check-in on the scan page", async t => {
  const state = { capability: true, optionsFailures: 1, writes: [] };
  const { page, context, errors } = await mount("/EventCheckIn?token=booking-token", state);
  t.after(() => context.close());

  await page.getByTestId("scan-options-error").waitFor();
  assert.equal(await page.getByTestId("button-mark-attended").isDisabled(), true);
  assert.deepEqual(state.writes, []);
  await page.getByTestId("button-retry-scan-options").click();
  await page.getByTestId("select-scan-mode").waitFor();
  assert.equal((await page.getByTestId("select-scan-mode").innerText()).trim(), "General arrival");
  assert.deepEqual(state.writes, []);
  assert.deepEqual(errors, []);
});

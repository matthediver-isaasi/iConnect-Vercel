// Actual History normalization, grouping, both card locations, timetable and PDF.
// Read-only synthetic APIs; unexpected traffic and all writes are rejected.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { PDFDocument } from "pdf-lib";
import { bundleBookingUi } from "./fixtures/bookingProgrammeBundle.mjs";
import { programmeTables, programmeDb, booking, tenant, eventId } from "./fixtures/bookingProgramme.mjs";
import { resolveBookingSessions } from "../api/_lib/complexTicketScope.js";

let browser, server, origin, payload, invoiceBytes;
const artifacts = "generated-artifacts/history-programme";
const simple = {
  id: "simple", event_id: eventId, is_one_off_event: true, total_cost: 15,
  status: "confirmed", booking_reference: "GROUP", booking_group_reference: "GROUP",
  attendee_first_name: "Simple", attendee_last_name: "Attendee", created_date: "2026-01-02",
  xero_invoice_id: "simple-invoice", xero_invoice_number: "SIMPLE-INV",
};
before(async () => {
  await mkdir(artifacts, { recursive: true });
  const invoice = await PDFDocument.create();
  invoice.addPage();
  invoiceBytes = Buffer.from(await invoice.save());
  const tables = programmeTables();
  const bookings = [
    booking("a"), booking("b"), booking("all", "cancelled", { status: "cancelled" }),
    booking("a-tue", "single", { booking_group_reference: "SINGLE" }),
    booking("duplicate", "namesake", { booking_group_reference: "NAMESAKE" }),
    booking("all", "cancelled-only", { booking_group_reference: "CANCELLED", status: "cancelled" }),
  ].map(b => ({ ...b, purchase_order_number: "PO-FORUM", xero_invoice_id: "forum-invoice", xero_invoice_number: "FORUM-INV" }));
  const scope = await resolveBookingSessions(programmeDb(tables), tenant, bookings, { programme: true });
  payload = { bookings, sessions: scope.sessions, programmes: scope.programmes,
    events: { [eventId]: tables.complex_event[0] } };
  const output = await bundleBookingUi({ history: true, browser: true });
  const css = execFileSync("node", ["node_modules/tailwindcss/lib/cli.js", "-i", "client/src/index.css"], { maxBuffer: 10 * 1024 * 1024 });
  server = createServer((req, res) => {
    if (req.url === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(output.outputFiles[0].text); }
    if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); return res.end(css); }
    if (req.url.startsWith("/api/")) { res.writeHead(500); return res.end("Unexpected request"); }
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    || execFileSync("which", ["chromium"], { encoding: "utf8" }).trim() });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});

async function open({ width = 1280, denied = false, data = payload, fail = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 950 }, acceptDownloads: true });
  const unexpected = [], errors = [];
  const state = { data, fail, calls: 0, release: null, hold: false, invoices: [] };
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(value => { globalThis.historyInvoiceDenied = value; }, denied);
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin || req.method() !== "GET") { unexpected.push(`${req.method()} ${url.pathname}`); return route.abort(); }
    const json = body => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/complex-event-bookings") {
      state.calls++;
      if (state.hold) await new Promise(resolve => { state.release = resolve; });
      return state.fail ? route.fulfill({ status: 503, body: "{}" }) : json(state.data);
    }
    if (url.pathname === "/api/fixture/bookings") return json([simple]);
    // Deliberate ID collision: complex cards must never resolve this regular event.
    if (url.pathname === "/api/fixture/events") return json([{ id: eventId, title: "Simple learning event" }]);
    if (url.pathname.startsWith("/api/fixture/")) return json([]);
    if (url.pathname === "/api/membership/member-history") return json([]);
    if (url.pathname === "/api/membership/historical-dd") return json({ payments: [] });
    if (url.pathname === "/api/membership/historical-invoices") return json({ records: [], total: 0, canAccessInvoices: !denied });
    if (url.pathname.startsWith("/api/booking-invoice/")) {
      state.invoices.push(url.pathname);
      return route.fulfill({ contentType: "application/pdf", body: invoiceBytes });
    }
    if (url.pathname.startsWith("/api/")) { unexpected.push(url.pathname); return route.abort(); }
    return route.continue();
  });
  await page.goto(`${origin}/history`);
  await page.getByText("Simple learning event", { exact: true }).waitFor();
  return { page, state, unexpected, errors };
}
const programmes = page => page.getByRole("region", { name: "Ticket programme", exact: true });
const combined = page => programmes(page).filter({ has: page.getByRole("heading", { name: "Combined ticket programme" }) });
async function expand(region) {
  for (const toggle of await region.locator('[data-testid^="schedule-day-toggle-"]').all()) {
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  }
}
async function verifyCombined(page) {
  const region = combined(page);
  await region.waitFor();
  await expand(region);
  assert.match(await region.textContent(), /Each attendee can access only/);
  assert.match(await region.textContent(), /Unscheduled Research/);
  assert.match(await region.textContent(), /General welcome/);
  assert.match(await region.textContent(), /Europe\/London/);
  assert.match(await region.textContent(), /12:30 AM/);
  assert.equal(await region.locator('[data-testid="session-card-shared"]').count(), 2);
  assert.equal(await region.locator('[data-testid="session-card-junction"]').count(), 1);
  assert.deepEqual(await region.locator('[data-testid^="track-header-"]').first().evaluate(el =>
    [...el.parentElement.children].map(item => item.dataset.testid).filter(Boolean)), ["track-header-b", "track-header-a"]);
  assert.doesNotMatch(await region.textContent(), /Unpurchased|Other Research ticket/);
  assert.equal(await region.locator('[data-testid="track-header-a"]').last().evaluate(el => el.style.color), "rgb(35, 69, 103)");
  return region;
}

for (const width of [1280, 390]) {
  test(`History overview and Standard Tickets retain scoped timetable and branded PDF at ${width}px`, async () => {
    const { page, unexpected, errors } = await open({ width, denied: true });
    try {
      for (const location of ["overview", "tickets"]) {
        if (location === "tickets") await page.getByTestId("tab-tickets").click();
        assert.equal(await programmes(page).count(), 4);
        const region = await verifyCombined(page);
        const single = programmes(page).filter({ has: page.getByRole("heading", { name: "Ticket programme", exact: true }) })
          .filter({ has: page.getByText("Local Tuesday", { exact: true }) });
        assert.equal(await single.count(), 1);
        assert.equal(await single.locator('[data-testid="track-header-b"]').count(), 0);
        assert.doesNotMatch(await single.textContent(), /Monday Research|Unscheduled Research|Other Research ticket/);
        const namesake = programmes(page).filter({ has: page.getByText("Other Research ticket", { exact: true }) });
        assert.equal(await namesake.locator('[data-testid="track-header-duplicate"]').count(), 1);
        assert.equal(await namesake.locator('[data-testid="track-header-a"]').count(), 0);
        assert.equal(await page.getByText("No programme is available for cancelled tickets.", { exact: true }).count(), 1);
        assert.equal(await page.locator('[data-testid^="button-view-invoice-"]').count(), 0);
        assert.match(await page.locator("body").textContent(), /PO-FORUM|FORUM-INV/);
        // Identical reference in regular and complex sources must remain separate.
        assert.equal(await page.getByText("Simple learning event", { exact: true }).count(), 1);
        assert.match(await page.locator("body").textContent(), /3 attendees • £75.00/);
        if (width < 600) {
          const scroll = region.getByRole("region", { name: "Programme tracks" }).last();
          assert.ok(await scroll.evaluate(el => el.scrollWidth > el.clientWidth));
          await region.getByRole("button", { name: "Scroll to next tracks" }).last().click();
          await page.waitForTimeout(400);
          assert.ok(await scroll.evaluate(el => el.scrollLeft > 0));
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "No page-wide overflow");
        await page.screenshot({ path: `${artifacts}/${location}-${width}.png`, fullPage: true });
        const pending = page.waitForEvent("download");
        await region.getByRole("button", { name: "Download PDF", exact: true }).click();
        const download = await pending;
        assert.match(download.suggestedFilename(), /Combined-ticket-programme-programme\.pdf$/);
        const path = `${artifacts}/${location}-${width}.pdf`;
        await download.saveAs(path);
        const pdf = await PDFDocument.load(await readFile(path));
        assert.ok(pdf.getPageCount() >= 2);
        const text = execFileSync("pdftotext", ["-layout", path, "-"], { encoding: "utf8" });
        for (const title of ["Monday Research", "Tuesday Research", "Tuesday Practice", "Shared panel", "Junction workshop", "General welcome", "Unscheduled Research", "Local Tuesday"]) assert.ok(text.includes(title), title);
        assert.doesNotMatch(text, /Unpurchased|Other Research ticket/);
        assert.match(text, /00:30/);
        assert.match(text, /Time to be confirmed/);
        const images = execFileSync("pdfimages", ["-list", path], { encoding: "utf8" });
        assert.match(images, /image/, "Existing tenant branding is embedded");
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(unexpected, []);
    } finally { await page.close(); }
  });
}

test("History programme handles incomplete, missing-event, empty and refresh-error states with safe retries", async () => {
  const { page, state, unexpected, errors } = await open();
  try {
    await verifyCombined(page);
    const refresh = async data => {
      state.data = data;
      await page.evaluate(() => globalThis.bookingFixtureQueryClient.invalidateQueries({ queryKey: ["history-complex-bookings"] }));
    };
    for (const data of [
      { ...payload, programmes: {} }, { ...payload, sessions: {} }, { ...payload, events: {} },
      { ...payload, programmes: Object.fromEntries(payload.bookings.map(b => [b.id, { status: "error" }])) },
    ]) {
      await refresh(data);
      const region = combined(page);
      await region.getByRole("alert").waitFor();
      assert.equal(await region.getByRole("button", { name: "Download PDF", exact: true }).count(), 0);
      assert.equal(await region.locator('[data-testid^="session-card-"]').count(), 0);
      state.data = payload;
      await region.getByRole("button", { name: "Retry programme" }).click();
      await verifyCombined(page);
    }
    state.fail = true;
    await refresh(payload);
    await combined(page).getByRole("alert").waitFor();
    assert.equal(await combined(page).locator('[data-testid^="session-card-"]').count(), 0);
    state.fail = false; state.hold = true;
    await combined(page).getByRole("button", { name: "Retry programme" }).click();
    await page.waitForFunction(() => globalThis.bookingFixtureQueryClient.isFetching({ queryKey: ["history-complex-bookings"] }) === 1);
    // While retrying stale failed data, never expose it as a valid programme.
    assert.equal(await combined(page).getByRole("button", { name: "Download PDF", exact: true }).count(), 0);
    state.hold = false; state.release();
    await verifyCombined(page);
    await refresh({ ...payload, sessions: Object.fromEntries(payload.bookings.map(b => [b.id, []])) });
    assert.match(await combined(page).textContent(), /No sessions are currently available/);
    assert.equal(await combined(page).getByRole("alert").count(), 0);
    assert.equal(await combined(page).getByRole("button", { name: "Download PDF", exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  } finally { await page.close(); }
});

test("History initial failure preserves simple cards and recovers only through the authenticated query", async () => {
  const { page, state, unexpected, errors } = await open({ fail: true });
  try {
    await page.getByTestId("history-error-tickets").waitFor();
    assert.equal(await programmes(page).count(), 0);
    assert.ok(await page.getByText("Simple learning event", { exact: true }).isVisible());
    state.fail = false;
    await page.getByTestId("history-error-tickets").getByRole("button", { name: "Retry", exact: true }).click();
    await verifyCombined(page);
    assert.ok(state.calls >= 2);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  } finally { await page.close(); }
});

test("History combines each ticket's track-and-day projection without widening its coverage", async () => {
  const data = { ...payload, bookings: payload.bookings.filter(b => ["single", "b", "cancelled"].includes(b.id))
    .map(b => ({ ...b, booking_group_reference: "MIXED-DAYS" })) };
  const { page, unexpected, errors } = await open({ data });
  try {
    for (const location of ["overview", "tickets"]) {
      if (location === "tickets") await page.getByTestId("tab-tickets").click();
      const region = combined(page);
      await region.waitFor();
      await expand(region);
      assert.equal(await region.locator('[data-testid^="schedule-day-toggle-"]').count(), 1);
      assert.match(await region.textContent(), /Tuesday, May 12, 2026/);
      assert.match(await region.textContent(), /12:30 AM/);
      assert.equal(await region.locator('[data-testid="session-card-shared"]').count(), 2);
      assert.equal(await region.locator('[data-testid="session-card-junction"]').count(), 1);
      assert.doesNotMatch(await region.textContent(), /Monday Research|Unscheduled Research|Unpurchased|Other Research ticket/);
      assert.ok(await region.getByRole("button", { name: "Download PDF", exact: true }).isEnabled());
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  } finally { await page.close(); }
});

test("History keeps search, pagination, references, PO details and invoice downloads separate from programmes", async () => {
  const extra = Array.from({ length: 8 }, (_, i) => ({
    ...payload.bookings.find(b => b.id === "single"), id: `extra-${i}`, booking_group_reference: `EXTRA-${i}`,
  }));
  const data = { ...payload, bookings: [...payload.bookings, ...extra],
    sessions: { ...payload.sessions, ...Object.fromEntries(extra.map(b => [b.id, payload.sessions.single])) },
    programmes: { ...payload.programmes, ...Object.fromEntries(extra.map(b => [b.id, payload.programmes.single])) } };
  const { page, state, unexpected, errors } = await open({ data, width: 390 });
  try {
    await page.getByTestId("tab-tickets").click();
    assert.equal(await programmes(page).count(), 9); // ten cards include one simple event
    await page.getByTestId("button-next-page").click();
    assert.equal(await programmes(page).count(), 3);
    await page.getByTestId("input-search").fill("EXTRA-7");
    await page.getByTestId("button-download-invoice-complex:EXTRA-7").waitFor();
    assert.equal(await programmes(page).count(), 1);
    const card = programmes(page).locator("..");
    assert.match(await card.textContent(), /PO-FORUM/);
    assert.match(await card.textContent(), /FORUM-INV/);
    const reference = card.getByRole("button", { name: "Booking Reference" });
    await reference.click();
    assert.equal(await reference.getAttribute("aria-expanded"), "true");
    assert.ok(await card.getByText("EXTRA-7", { exact: true }).isVisible());
    const pending = page.waitForEvent("download");
    await card.getByRole("button", { name: "Download", exact: true }).click();
    const download = await pending;
    assert.match(download.suggestedFilename(), /FORUM-INV.*\.pdf$/);
    assert.deepEqual(state.invoices, ["/api/booking-invoice/EXTRA-7"]);
    assert.ok(await card.getByRole("button", { name: "Download PDF", exact: true }).isEnabled());
    assert.equal(await reference.getAttribute("aria-expanded"), "true");
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  } finally { await page.close(); }
});

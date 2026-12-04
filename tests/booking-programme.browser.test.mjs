// Actual /Bookings component, timetable, CSS and PDF. Synthetic read-only APIs;
// all provider traffic, public-programme retrieval and mutations are rejected.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { PDFDocument } from "pdf-lib";
import { bundleBookingUi } from "./fixtures/bookingProgrammeBundle.mjs";
import { programmeTables, programmeDb, booking, tenant } from "./fixtures/bookingProgramme.mjs";
import { resolveBookingSessions } from "../api/_lib/complexTicketScope.js";

let browser, server, origin, payload;
const artifacts = "generated-artifacts/booking-programme";
const tables = programmeTables();
const simple = { id: "simple", event_id: "simple-event", member_id: "member", attendee_first_name: "Simple", attendee_last_name: "Attendee",
  status: "confirmed", booking_reference: "SIMPLE", booking_group_reference: "SIMPLE", created_date: "2026-01-02", total_cost: 15 };
before(async () => {
  await mkdir(artifacts, { recursive: true });
  const bookings = [booking("a"), booking("b"), booking("all", "cancelled", { status: "cancelled" }),
    booking("a-tue", "single", { booking_group_reference: "SINGLE" })];
  const result = await resolveBookingSessions(programmeDb(tables), tenant, bookings, { programme: true });
  payload = { bookings, sessions: result.sessions, programmes: result.programmes,
    events: { [tables.complex_event[0].id]: tables.complex_event[0] } };
  const output = await bundleBookingUi({ page: true, browser: true });
  const css = execFileSync("node", ["node_modules/tailwindcss/lib/cli.js", "-i", "client/src/index.css"], { maxBuffer: 10 * 1024 * 1024 });
  server = createServer((req, res) => {
    if (req.url === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); return res.end(output.outputFiles[0].text); }
    if (req.url === "/fixture.css") { res.setHeader("Content-Type", "text/css"); return res.end(css); }
    if (req.url.startsWith("/api/")) { res.writeHead(500); return res.end("Unexpected unmocked request"); }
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
async function open(viewport, { fail = false, programmeError = false } = {}) {
  const page = await browser.newPage({ viewport, acceptDownloads: true });
  const unexpected = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.install({ time: new Date("2026-01-10T12:00:00Z") });
  await page.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin || req.method() !== "GET") { unexpected.push(`${req.method()} ${url.pathname}`); return route.abort(); }
    const json = body => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/complex-event-bookings") return fail
      ? route.fulfill({ status: 503, body: "{}" })
      : json(programmeError ? { ...payload, sessions: {}, programmes: Object.fromEntries(payload.bookings.map(b => [b.id, { status: "error" }])) } : payload);
    if (url.pathname === "/api/fixture/bookings") return json([simple]);
    if (url.pathname === "/api/fixture/events") return json([{ id: "simple-event", title: "Simple learning event",
      start_date: "2026-06-01T09:00:00Z", status: "published" }]);
    if (url.pathname === "/api/fixture/settings") return json([]);
    if (["/api/booking-cancellation-requests", "/api/booking-transfer-requests"].includes(url.pathname)) return json({ requests: [] });
    if (url.pathname.startsWith("/api/")) { unexpected.push(url.pathname); return route.abort(); }
    return route.continue();
  });
  await page.goto(`${origin}/Bookings`);
  try { await page.getByText("Simple learning event", { exact: true }).waitFor({ timeout: 10000 }); }
  catch (cause) {
    console.error({ errors, unexpected, body: await page.locator("body").innerText() });
    await page.close();
    throw cause;
  }
  return { page, unexpected, errors };
}
for (const viewport of [{ width: 1280, height: 1000 }, { width: 390, height: 844 }]) {
  test(`/Bookings scoped timetable, navigation and branded PDF at ${viewport.width}px`, async () => {
    const { page, unexpected, errors } = await open(viewport);
    try {
      const programmes = page.getByRole("region", { name: "Ticket programme", exact: true });
      await programmes.first().waitFor();
      assert.equal(await programmes.count(), 2);
      const combined = programmes.filter({ has: page.getByRole("heading", { name: "Combined ticket programme" }) });
      assert.match(await combined.textContent(), /Each attendee can access only/);
      for (const toggle of await combined.locator('[data-testid^="schedule-day-toggle-"]').all()) await toggle.click();
      assert.equal(await combined.locator('[data-testid="session-card-shared"]').count(), 2);
      assert.equal(await combined.locator('[data-testid="track-header-hidden"]').count(), 0);
      assert.equal(await combined.locator('[data-testid="track-header-duplicate"]').count(), 0);
      assert.match(await combined.textContent(), /Unscheduled Research/);
      assert.match(await combined.textContent(), /General welcome/);
      assert.match(await combined.textContent(), /12:30 AM/);
      const single = programmes.filter({ has: page.getByRole("heading", { name: "Ticket programme", exact: true }) });
      assert.equal(await single.locator('[data-testid="track-header-a"]').count(), 1);
      assert.equal(await single.locator('[data-testid="track-header-b"]').count(), 0);
      assert.equal(await single.locator('[data-testid="session-card-a-mon"]').count(), 0);
      assert.doesNotMatch(await single.textContent(), /Monday Research|Unscheduled Research|Other Research ticket/);
      if (viewport.width < 600) {
        const region = combined.getByRole("region", { name: "Programme tracks" }).last();
        assert.ok(await region.evaluate(el => el.scrollWidth > el.clientWidth));
        const next = combined.getByRole("button", { name: "Scroll to next tracks" }).last();
        await next.click();
        await page.waitForTimeout(500);
        assert.ok(await region.evaluate(el => el.scrollLeft > 0));
        await region.focus();
        await page.keyboard.press("Home");
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "No page-wide horizontal overflow");
      await combined.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${artifacts}/bookings-${viewport.width}.png`, fullPage: true });
      const downloadPromise = page.waitForEvent("download");
      await combined.getByRole("button", { name: "Download PDF", exact: true }).click();
      const download = await downloadPromise;
      const path = `${artifacts}/programme-${viewport.width}.pdf`;
      await download.saveAs(path);
      assert.match(download.suggestedFilename(), /programme\.pdf$/);
      const pdf = await PDFDocument.load(await readFile(path));
      assert.ok(pdf.getPages().length >= 2);
      // Independently extract and rasterise the actual browser-generated bytes.
      const text = execFileSync("pdftotext", [path, "-"], { encoding: "utf8" });
      for (const title of ["Monday Research", "Tuesday Research", "Tuesday Practice", "Shared panel", "Junction workshop",
        "General welcome", "Unscheduled Research", "Local Tuesday"]) assert.ok(text.includes(title), title);
      assert.match(text, /00:30 - 01:30/);
      assert.match(text, /Tuesday,? 12 May 2026/);
      assert.match(text, /Combined ticket programme/);
      assert.doesNotMatch(text, /Unpurchased|Other Research ticket/);
      execFileSync("pdftoppm", ["-f", "1", "-singlefile", "-scale-to", "1400", "-png", path, `${artifacts}/pdf-${viewport.width}`]);
      const singleDownloadPromise = page.waitForEvent("download");
      await single.getByRole("button", { name: "Download PDF", exact: true }).click();
      const singleDownload = await singleDownloadPromise;
      const singlePath = `${artifacts}/single-${viewport.width}.pdf`;
      await singleDownload.saveAs(singlePath);
      const singleText = execFileSync("pdftotext", [singlePath, "-"], { encoding: "utf8" });
      for (const title of ["Tuesday Research", "Shared panel", "Junction workshop", "General welcome", "Local Tuesday"]) assert.ok(singleText.includes(title), title);
      assert.doesNotMatch(singleText, /Practice|Unpurchased|Monday Research|Unscheduled Research|Other Research ticket|Combined ticket programme/);
      const simpleCard = page.locator(".rounded-xl").filter({ hasText: "Simple learning event" });
      assert.equal(await simpleCard.getByRole("region", { name: "Ticket programme", exact: true }).count(), 0);
      // Existing attendee actions still open their existing UI; no writes.
      await page.locator('[data-testid^="button-cancel-ticket-"]').first().click();
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.locator('[data-testid^="button-transfer-ticket-"]').first().click();
      await page.getByRole("dialog", { name: "Transfer ticket fixture" }).waitFor();
      assert.deepEqual(errors, []);
      assert.deepEqual(unexpected, []);
    } finally { await page.close(); }
  });
}
test("failed programme and failed booking reads stay explicit and leave simple bookings intact", async () => {
  for (const mode of [{ fail: true }, { programmeError: true }]) {
    const { page, unexpected, errors } = await open({ width: 900, height: 800 }, mode);
    try {
      await page.getByRole("alert").first().waitFor();
      assert.equal(await page.getByRole("button", { name: "Download PDF", exact: true }).count(), 0);
      assert.equal(await page.locator('[data-testid^="session-card-"]').count(), 0);
      assert.ok(await page.getByText("Simple learning event", { exact: true }).isVisible());
      assert.deepEqual(errors, []);
      assert.deepEqual(unexpected, []);
    } finally { await page.close(); }
  }
});

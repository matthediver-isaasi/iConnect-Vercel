// Actual pages and Tailwind styles, synthetic read-only APIs. No tenant/provider
// requests or financial mutations are permitted by this fixture.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { expect } from "@playwright/test";

let browser, server, origin;
const longRef = `LONG-${"0123456789".repeat(45)}`;
const regular = [
  { id: "a", booking_reference: "ATTENDEE-A", booking_group_reference: longRef, xero_invoice_id: "invoice-a", xero_credit_note_id: "credit-a", xero_credit_note_number: "CN-123", purchase_order_number: "PO-123" },
  { id: "b", booking_reference: "ATTENDEE-B", booking_group_reference: longRef, purchase_order_number: "PO-123",
    xero_credit_note_id: "credit-a", xero_credit_note_number: "CN-123" },
  { id: "fallback-id", xero_invoice_id: "invoice-b", xero_invoice_number: "INV-123", po_to_follow: true },
].map((b, i) => ({ event_id: "event", member_id: "member", organization_id: "org", is_one_off_event: true,
  attendee_first_name: `Attendee ${i}`, attendee_last_name: "Fixture", status: "confirmed",
  created_date: `2026-01-0${i + 1}`, total_cost: 10, ...b }));
const complex = { bookings: [{ id: "complex", event_id: "multi", booking_reference: "MULTI-REF",
  booking_group_reference: "MULTI-GROUP", ticket_class_name: "Multi ticket", status: "confirmed",
  created_at: "2026-01-05", total_paid: 20, attendee_first_name: "Multi", attendee_last_name: "Fixture" }],
  events: { multi: { id: "multi", title: "Multi-session fixture", start_date: "2027-06-01" } }, sessions: {} };
const ledger = (id, ref, extra = {}) => ({ id, booking_reference: ref, created_at: "2026-01-04",
  organization_id: "org", type: "booking_usage", event_title: id, amount: 5, ...extra });
const data = {
  Booking: regular,
  Event: [{ id: "event", title: "Standard fixture", start_date: "2027-06-01" }],
  SystemSettings: [],
  ProgramTicketTransaction: [
    ledger("program-usage", "PROGRAM-USE", { transaction_type: "usage", quantity: 1, event_name: "Program usage" }),
    ledger("program-refund", "PROGRAM-REFUND", { transaction_type: "refund", quantity: 2, event_name: "Program refund" }),
    ledger("program-purchase", null, { transaction_type: "purchase", quantity: 3, program_name: "Purchased tickets", purchase_order_number: "PO-PROGRAM", xero_invoice_number: "INV-PROGRAM" }),
  ],
  TrainingFundTransaction: [ledger("fund", "FUND-REF"), ledger("missing", null)],
  TrainingFundPurchase: [],
  Voucher: [{ id: "voucher", owner_type: "member", owner_member_id: "member" }],
  VoucherTransaction: [ledger("voucher-usage", "VOUCHER-REF", { voucher_id: "voucher" })],
};
const stubs = {
  useMemberAccess: `export const useMemberAccess=()=>({memberInfo:{id:'member',organization_id:'org',page_tours_seen:{Bookings:true,History:true}},organizationInfo:{id:'org'},memberRole:{show_tours:false},isFeatureExcluded:()=>false});`,
  LayoutContext: `export const useLayoutContext=()=>({hasBanner:false});`,
  useTicketViewerKey: `export const useTicketViewerKey=()=>['tenant','member'];`,
  useHistoricalInvoices: `export const useHistoricalInvoices=()=>({data:{total:0,invoices:[]},isSuccess:true,isFetching:false});`,
  base44Client: `const read=async name=>{const r=await fetch('/api/fixture/'+name);if(!r.ok)throw Error(name);return r.json()};
    export const base44={entities:new Proxy({},{get:(_,name)=>({list:()=>read(name),filter:()=>read(name)})})};`,
};
for (const name of ["PageTour", "TourButton", "TransferTicketDialog", "BookingProgramme",
  "HistoricalDdPayments", "HistoricalInvoices", "HistoryMandateReplacement", "MemberMembershipInstalments", "MembershipPricingDisplay"]) {
  stubs[name] = `export default function Fixture(){return null};export const isMonthlyMembershipRecord=()=>false;`;
}
before(async () => {
  const output = await build({
    stdin: { contents: `
      import React from 'react';import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import {MemoryRouter} from 'react-router-dom';
      import Bookings from './client/src/pages/Bookings.jsx';
      import History from './client/src/pages/History.jsx';
      import BookingReference from './client/src/components/booking/BookingReference.jsx';
      const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
      window.refreshFixture=()=>client.invalidateQueries();
      const page=location.pathname==='/history'?<History/>:location.pathname==='/component'
        ?<><BookingReference value={null}/><BookingReference value=""/><BookingReference value="   "/><BookingReference value="EXACT  VALUE"/></>:<Bookings/>;
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider>);
    `, loader: "jsx", resolveDir: process.cwd() },
    bundle: true, write: false, jsx: "automatic", format: "iife",
    define: { "process.env.NODE_ENV": '"test"' },
    alias: { "@": `${process.cwd()}/client/src` },
    plugins: [{ name: "isolated-pages", setup(builder) {
      builder.onResolve({ filter: new RegExp(`(?:^|/)(${Object.keys(stubs).join("|")})(?:\\.[jt]sx?)?$`) },
        args => ({ path: args.path.split("/").at(-1).replace(/\.[jt]sx?$/, ""), namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: stubs[args.path], loader: "jsx" }));
    } }],
  });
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
  browser = await chromium.launch({ headless: true, executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim() });
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
});
async function open(path, mobile = false) {
  const page = await browser.newPage({ viewport: { width: mobile ? 320 : 1280, height: 900 }, hasTouch: mobile });
  const unexpected = [], errors = [], reads = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin || req.method() !== "GET") { unexpected.push(`${req.method()} ${url.pathname}`); return route.abort(); }
    const json = body => route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/fixture/")) {
      const name = url.pathname.split("/").at(-1);
      if (name in data) return json(data[name]);
    }
    if (url.pathname === "/api/complex-event-bookings") return json(complex);
    if (url.pathname === "/api/membership/member-history") return json([]);
    if (["/api/booking-cancellation-requests", "/api/booking-transfer-requests"].includes(url.pathname)) return json({ requests: [] });
    if (/^\/api\/booking-(invoice|credit-note)\//.test(url.pathname)) {
      reads.push(url.pathname);
      return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\n%%EOF" });
    }
    if (url.pathname.startsWith("/api/")) { unexpected.push(url.pathname); return route.abort(); }
    return route.continue();
  });
  await page.goto(`${origin}${path}`);
  await page.getByRole("button", { name: "Booking Reference", exact: true }).first().waitFor();
  return { page, unexpected, errors, reads };
}
const triggers = page => page.getByRole("button", { name: "Booking Reference", exact: true });
async function reveal(page, value, touch = false) {
  const button = triggers(page);
  for (let i = 0; i < await button.count(); i++) {
    const trigger = button.nth(i);
    const root = trigger.locator("..");
    if (await trigger.getAttribute("aria-expanded") === "true") {
      if ((await root.innerText()).includes(value)) return trigger;
      continue;
    }
    if (touch) await trigger.tap(); else await trigger.click();
    if ((await root.innerText()).includes(value)) return trigger;
    await trigger.click();
  }
  throw Error(`No reference ${value}`);
}
test("missing references render nothing; keyboard toggles full selectable values and reports state", async () => {
  const { page, unexpected, errors } = await open("/component");
  try {
    await expect(triggers(page)).toHaveCount(1);
    const trigger = triggers(page);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("EXACT  VALUE", { exact: true })).not.toBeVisible();
    await page.keyboard.press("Tab");
    await expect(trigger).toBeFocused();
    assert.notEqual(await trigger.evaluate(el => getComputedStyle(el).boxShadow), "none");
    await page.keyboard.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    const value = page.getByText("EXACT  VALUE", { exact: true });
    await expect(value).toBeVisible();
    assert.equal(await value.evaluate(el => { const range = document.createRange(); range.selectNodeContents(el); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); return sel.toString(); }), "EXACT  VALUE");
    await page.keyboard.press("Space");
    await expect(value).not.toBeVisible();
    assert.deepEqual(unexpected, []); assert.deepEqual(errors, []);
  } finally { await page.close(); }
});
for (const mobile of [false, true]) {
  for (const path of ["/bookings", "/history"]) {
    test(`${path} conceals independent standard/multi references, keeps search/actions and wraps at ${mobile ? 320 : 1280}px`, async () => {
      const { page, unexpected, errors, reads } = await open(path, mobile);
      try {
        const expectedCount = path === "/history" ? 7 : 3;
        await expect(triggers(page)).toHaveCount(expectedCount);
        for (const ref of [longRef, "MULTI-GROUP", "fallback-id", "PROGRAM-USE", "PROGRAM-REFUND", "FUND-REF", "VOUCHER-REF"]) {
          await expect(page.getByText(ref, { exact: true })).not.toBeVisible();
        }
        await expect(page.getByText("INV-123", { exact: false }).first()).toBeVisible();
        await expect(page.getByText("PO-123", { exact: false }).first()).toBeVisible();
        const collapsedWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        const trigger = await reveal(page, longRef, mobile);
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        const value = page.getByText(longRef, { exact: true });
        assert.equal(await value.textContent(), longRef);
        assert.equal(await value.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), collapsedWidth,
          "revealing the reference must not widen the page");
        assert.equal(await value.evaluate(el => el.getBoundingClientRect().right <= innerWidth), true,
          "the reference itself must fit the viewport");
        await page.evaluate(() => window.refreshFixture());
        await expect(value).toBeVisible();
        await expect(triggers(page).locator('..').locator('button[aria-expanded="true"]')).toHaveCount(1);
        const search = page.getByTestId(path === "/history" ? "input-search" : "input-search-bookings");
        await search.fill(longRef.slice(10, 30));
        await expect(triggers(page)).toHaveCount(1);
        await expect(value).toBeVisible();
        await search.fill("");
        await expect(triggers(page)).toHaveCount(expectedCount);
        const multi = await reveal(page, "MULTI-GROUP", mobile);
        await expect(value).toBeVisible();
        await expect(multi).toHaveAttribute("aria-expanded", "true");
        await multi.click();
        await trigger.click();
        await expect(value).not.toBeVisible();
        await multi.click();
        await expect(value).not.toBeVisible();
        await multi.click();
        if (path === "/history") {
          for (const ref of ["PROGRAM-USE", "PROGRAM-REFUND", "FUND-REF", "VOUCHER-REF", "fallback-id"]) {
            await search.fill(ref);
            await expect(triggers(page)).toHaveCount(1);
            await expect(page.getByText(ref, { exact: true })).not.toBeVisible();
            const row = await reveal(page, ref, mobile);
            await expect(page.getByText(ref, { exact: true })).toBeVisible();
            await row.click();
          }
          await search.fill("");
          for (const tab of [/^Standard Tickets/, /^Program Tickets/, /^Training Fund/, /^Vouchers/]) {
            await page.getByRole("tab", { name: tab }).click();
            await expect(triggers(page).first()).toHaveAttribute("aria-expanded", "false");
            await triggers(page).first().click();
            await expect(triggers(page).first()).toHaveAttribute("aria-expanded", "true");
          }
          await page.getByRole("tab", { name: "All", exact: true }).click();
        } else {
          await expect(page.getByText("CN-123", { exact: false })).toBeVisible();
          await page.getByPlaceholder("Enter PO number").fill("DRAFT-PO");
          await expect(page.getByPlaceholder("Enter PO number")).toHaveValue("DRAFT-PO");
          await page.getByTestId("button-toggle-sort").click();
          await expect(triggers(page)).toHaveCount(expectedCount);
        }
        // Exercise existing invoice endpoint selection, entirely within fixtures.
        await page.getByTestId(`button-view-invoice-${longRef}`).click();
        await expect.poll(() => reads.length).toBe(1);
        assert.equal(reads[0], `/api/booking-invoice/${encodeURIComponent(longRef)}`);
        await expect(page.getByRole("dialog")).toBeVisible();
        await expect(page.getByRole("dialog")).not.toContainText(longRef);
        await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        let downloadPromise = page.waitForEvent("download");
        await page.getByTestId(`button-download-invoice-${longRef}`).click();
        await downloadPromise;
        assert.equal(reads.at(-1), `/api/booking-invoice/${encodeURIComponent(longRef)}`);
        if (path === "/bookings") {
          await page.getByTestId(`button-view-credit-note-${longRef}`).click();
          await expect(page.getByRole("dialog")).toContainText("CN-123");
          assert.equal(reads.at(-1), `/api/booking-credit-note/${encodeURIComponent(longRef)}`);
          await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
          await expect(page.getByRole("dialog")).toHaveCount(0);
          downloadPromise = page.waitForEvent("download");
          await page.getByTestId(`button-download-credit-note-${longRef}`).click();
          assert.equal((await downloadPromise).suggestedFilename(), "credit-note-CN-123.pdf");
          assert.equal(reads.at(-1), `/api/booking-credit-note/${encodeURIComponent(longRef)}`);
        }
        assert.deepEqual(unexpected, []); assert.deepEqual(errors, []);
      } finally { await page.close(); }
    });
  }
}

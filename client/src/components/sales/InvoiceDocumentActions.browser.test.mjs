import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";
import { PDFDocument } from "pdf-lib";

const document = await PDFDocument.create();
document.addPage().drawText("Issued invoice fixture INV-101", { x: 40, y: 700 });
const pdf = Buffer.from(await document.save());
const issued = { id: "link-current", invoiceId: "provider-current", invoiceNumber: "INV-101", provider: "quickbooks", status: "unpaid" };
const previous = { id: "link-history", invoiceId: "provider-history", invoiceNumber: "OLD-22", provider: "xero", status: "paid", invoiceUrl: "https://accounting.example.test/invoice" };

// Real shared panels, document actions, modal and schedule hook. No real login,
// tenant, database, provider or financial writes: all network access is intercepted.
test("Sales invoice previews and downloads use authenticated PDFs across shared/history/scheduled panels", async () => {
  const bundle = await build({
    stdin: { contents: `
      import React,{useState} from "react";
      import {createRoot} from "react-dom/client";
      import {MemoryRouter} from "react-router-dom";
      import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
      import Panel from "./client/src/components/sales/InvoiceStatusPanel.jsx";
      const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
      function Fixture(){
        const [state,setState]=useState({saleId:"sale-fixture",invoice:${JSON.stringify(issued)},invoices:[${JSON.stringify(previous)}],
          permissions:{canViewInvoice:true,canCreateInvoice:false,canRetryInvoice:false}});
        window.fixture = value => setState(old=>({...old,...value}));
        window.changeScope = (tenant,generation=0) => {window.tenant=tenant;window.generation=generation;setState(old=>({...old}));};
        return <Panel {...state} onCreate={async()=>setState(old=>({...old,invoice:${JSON.stringify(issued)}}))}
          onRetry={async()=>setState(old=>({...old,invoice:${JSON.stringify(issued)}}))} onRefresh={async()=>{}} />;
      }
      createRoot(document.getElementById("root")).render(<QueryClientProvider client={client}><MemoryRouter><Fixture/></MemoryRouter></QueryClientProvider>);
    `, resolveDir: process.cwd(), loader: "jsx" },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { "@": `${process.cwd()}/client/src`, "@shared": `${process.cwd()}/shared` },
    plugins: [{ name: "isolated-viewer", setup(builder) {
      builder.onResolve({ filter: /useSalesSettings$/ }, () => ({ path: "scope", namespace: "fixture" }));
      builder.onResolve({ filter: /base44Client$/ }, () => ({ path: "tenant", namespace: "fixture" }));
      builder.onResolve({ filter: /viewerProtectedWorkGate$/ }, () => ({ path: "gate", namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
        contents: path === "tenant" ? `export const getActiveTenantId=()=>window.tenant||"tenant-fixture";`
          : path === "gate" ? `export const getViewerProtectedWorkGeneration=()=>window.generation||0;export const isViewerProtectedWorkPaused=()=>false;`
            : `export const useSalesSettingsScope=()=>({scopeKey:JSON.stringify([window.tenant,window.generation]),ready:true,tenant:window.tenant||"tenant-fixture",generation:window.generation||0});
              export async function salesSettingsRequest(path,options={}){const response=await fetch(path,{credentials:"include",...options});if(!response.ok)throw new Error("Failed schedules");return response.json();}`,
        loader: "js",
      }));
    } }],
  });
  const browser = await chromium.launch({
    headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
  });
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    const errors = [], calls = [], unexpected = [];
    let failPdf = false, delayPdf = null, malformed = false;
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      // Chromium's built-in PDF viewer loads browser-owned resources; these
      // are not application/provider network calls.
      if (["chrome:", "chrome-extension:", "blob:", "data:"].includes(url.protocol)) return route.continue();
      if (url.origin === "http://invoice.fixture.invalid" && url.pathname === "/") {
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><html><body><main id="root"></main></body></html>' });
      }
      if (url.pathname !== "/api/sales/accounting/sale-fixture" || request.method() !== "GET") {
        unexpected.push(request.url()); return route.abort();
      }
      const action = url.searchParams.get("action");
      calls.push({ action, link: url.searchParams.get("invoiceLinkId"), headers: request.headers() });
      if (action === "schedules") return route.fulfill({ json: { schedules: [
        { id: "group-issued", status: "invoiced", snapshot: { name: "Issued deposit", grossMinor: 100 }, invoice: issued },
        { id: "group-pending", status: "pending", snapshot: { name: "Future balance", grossMinor: 100 } },
        { id: "group-zero", status: "no_invoice_required", snapshot: { name: "Included", grossMinor: 0 } },
      ] } });
      if (action !== "pdf") { unexpected.push(request.url()); return route.abort(); }
      if (delayPdf) await delayPdf;
      if (failPdf) return route.fulfill({ status: 409, json: { error: "The original accounting connection cannot be verified for this invoice. Please contact an administrator." } });
      return route.fulfill({ contentType: "application/pdf", headers: {
        "Content-Disposition": `attachment; filename="invoice-${url.searchParams.get("invoiceLinkId")}.pdf"`,
      }, body: malformed ? Buffer.from("<html>not a PDF</html>") : pdf });
    });
    await page.goto("http://invoice.fixture.invalid");
    await page.addScriptTag({ content: `
      window.created=[];window.revoked=[];
      const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
      URL.createObjectURL=blob=>{const url=create(blob);window.created.push(url);return url;};
      URL.revokeObjectURL=url=>{window.revoked.push(url);revoke(url);};
    ` });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const previews = () => page.getByRole("button", { name: "Preview invoice", exact: true });
    const downloads = () => page.getByRole("button", { name: "Download PDF", exact: true });
    await previews().first().waitFor();
    assert.equal(await previews().count(), 2); // No public URL needed for current invoice.
    assert.equal(await page.getByRole("button", { name: "Create invoice", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Refresh status", exact: true }).count(), 1);
    await previews().first().click();
    const dialog = page.getByRole("dialog", { name: "Invoice INV-101", exact: true });
    await dialog.waitFor();
    const src = await dialog.locator("iframe[title='Invoice INV-101']").getAttribute("src");
    assert.match(src, /^blob:/);
    assert.equal(calls.at(-1).headers["x-tenant-id"], "tenant-fixture");
    assert.equal(calls.at(-1).link, "link-current");
    const modalDownload = page.waitForEvent("download");
    await dialog.getByRole("link", { name: "Download", exact: true }).click();
    const savedPreview = await modalDownload;
    assert.equal(savedPreview.suggestedFilename(), "invoice-link-current.pdf");
    assert.deepEqual(await readFile(await savedPreview.path()), pdf);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await page.evaluate(url => window.revoked.includes(url), src));

    const downloadEvent = page.waitForEvent("download");
    await downloads().nth(1).click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), "invoice-link-history.pdf");
    assert.deepEqual(await readFile(await download.path()), pdf);
    assert.equal(calls.at(-1).link, "link-history");
    assert.equal(page.url(), "http://invoice.fixture.invalid/");

    failPdf = true;
    await previews().first().click();
    await page.getByRole("alert").filter({ hasText: "original accounting connection" }).waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
    failPdf = false; malformed = true;
    await previews().first().click();
    await page.getByRole("alert").filter({ hasText: "document is unavailable" }).waitFor();
    malformed = false;
    await page.evaluate(() => window.fixture({ permissions: { canViewInvoice: false } }));
    await previews().first().waitFor({ state: "hidden" });
    assert.equal(await downloads().count(), 0);

    // Uncreated, pending and failed states stay document-free, then the shared
    // panel receives refreshed linkage after both manual creation and retry.
    for (const state of ["uncreated", "pending", "failed"]) {
      await page.evaluate(state => window.fixture({
        invoice: state === "uncreated" ? null : { status: state === "pending" ? "creating" : "failed" },
        invoices: [], permissions: { canViewInvoice: true, canCreateInvoice: state === "uncreated", canRetryInvoice: state === "failed" },
      }), state);
      await page.waitForFunction(() => !Array.from(document.querySelectorAll("button")).some(button => button.textContent === "Preview invoice"));
      assert.equal(await previews().count(), 0);
      if (state !== "pending") {
        await page.getByRole("button", { name: state === "uncreated" ? "Create invoice" : "Retry invoice creation", exact: true }).click();
        await previews().first().waitFor();
      }
    }

    await page.evaluate(() => window.fixture({ scheduledBilling: true, permissions: { canViewInvoice: true } }));
    await page.getByRole("heading", { name: "Issued deposit", exact: true }).waitFor();
    assert.equal(await previews().count(), 1);
    assert.equal(await downloads().count(), 1);
    await previews().first().click();
    await page.getByRole("dialog", { name: "Invoice INV-101", exact: true }).waitFor();
    assert.equal(calls.at(-1).link, "link-current");
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).focus();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });

    // A response crossing a tenant/session boundary cannot open a preview.
    let release;
    delayPdf = new Promise(resolve => { release = resolve; });
    const before = calls.length;
    await previews().first().click();
    await page.getByRole("status").filter({ hasText: "Loading invoice PDF" }).waitFor();
    await page.waitForFunction(before => window.document.querySelector("button:disabled") != null, before);
    await page.evaluate(() => window.changeScope("new-tenant", 1));
    release(); delayPdf = null;
    await page.waitForTimeout(100);
    assert.ok(calls.length >= before);
    assert.equal(await page.getByRole("dialog").count(), 0);
    await page.evaluate(() => window.fixture({ permissions: { canViewInvoice: false } }));
    await previews().first().waitFor({ state: "hidden" });
    const resources = await page.evaluate(() => ({ created: window.created, revoked: window.revoked }));
    assert.ok(resources.created.every(url => resources.revoked.includes(url)));
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  } finally { await browser.close(); }
});

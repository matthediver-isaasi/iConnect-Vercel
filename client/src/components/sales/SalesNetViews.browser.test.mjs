import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import { chromium } from "playwright";
import { buildSalesReport, buildSalesDashboard, parseSalesReportQuery } from "../../../../api/_lib/salesReports.js";

test("real dashboard payload and pipeline views show net values, responsive context and keyboard links", async () => {
  const opportunity = { id: "opportunity", name: "Annual professional training partnership", currency: "GBP",
    value_minor: 12000, stage_id: "open", organization_id: "org", expected_close_date: "2026-12-02" };
  const data = {
    opportunities: [
      opportunity,
      { id: "opp-eur", name: "European sponsor", currency: "EUR", value_minor: 25000, stage_id: "qualified", organization_id: "org", expected_close_date: "2026-12-05" },
      { id: "opp-gbp", name: "UK sponsor", currency: "GBP", value_minor: 15000, stage_id: "qualified", organization_id: "org", expected_close_date: "2026-12-06" },
      { id: "opp-missing", name: "Missing net value", currency: "GBP", value_minor: null, stage_id: "negotiation", organization_id: "org", expected_close_date: "2026-12-08" },
      { id: "opp-won", name: "Closed sponsorship", currency: "GBP", value_minor: 40000, stage_id: "won", organization_id: "org", expected_close_date: "2026-12-10" },
      { id: "opp-archived", name: "Archived deal", currency: "GBP", value_minor: 99000, stage_id: "open", organization_id: "org", archived_at: "2026-11-30T12:00:00Z" },
    ],
    stages: [
      { id: "open", name: "Open", position: 1, color: "#3b82f6", probability: 25, is_active: true },
      { id: "qualified", name: "Qualified", position: 2, color: "#8b5cf6", probability: 50, is_active: true },
      { id: "proposal", name: "Proposal", position: 3, color: "#f59e0b", probability: 70, is_active: true },
      { id: "negotiation", name: "Negotiation", position: 4, color: "#10b981", probability: 85, is_active: true },
      { id: "won", name: "Won", position: 5, color: "#22c55e", probability: 100, is_won: true, is_active: true },
      { id: "retired", name: "Retired", position: 0, color: "#94a3b8", probability: 0, is_active: false },
    ],
    organisations: [{ id: "org", name: "An organisation with a very long name for narrow screen verification" }],
    quotes: Array.from({ length: 10 }, (_, i) => ({ id: `q/${i}`, opportunity_id: i === 0 ? opportunity.id : null, current_version: 1, quote_number: i === 1 ? null : `P-${i}` })),
    versions: Array.from({ length: 10 }, (_, i) => ({ id: `v-${i}`, quote_id: `q/${i}`, version_number: 1,
      status: ["issued", "sent", "accepted"][i % 3], net_minor: i === 1 ? null : i === 2 ? 0 : 10000,
      tax_minor: 2000, gross_minor: 12000, currency: i === 2 ? "EUR" : "GBP",
      issued_at: i === 1 ? null : "2026-11-26T12:00:00Z" })),
    sales: [],
  };
  const filters = parseSalesReportQuery({ view: "dashboard", expectedCloseFrom: "2026-01-01" });
  const dashboard = buildSalesDashboard(data, buildSalesReport(data, filters), filters);
  const archiveData = {
    stages: [
      { id: "open", name: "Open", position: 1, color: "#3b82f6", probability: 25, is_active: true },
      { id: "qualified", name: "Qualified", position: 2, color: "#8b5cf6", probability: 50, is_active: true },
    ],
    opportunities: [
      { id: "opp-active", name: "Active opp", currency: "GBP", value_minor: 10000, stage_id: "open", organization_id: "org" },
      { id: "opp-archived", name: "Archived opp", currency: "GBP", value_minor: 5000, stage_id: "open", organization_id: "org", archived_at: "2026-11-30T12:00:00Z" },
    ],
    quotes: [
      { id: "active", quote_number: "ACTIVE-100" },
      { id: "archived", quote_number: "ARCHIVED-50", archived_at: "2026-11-30T12:00:00Z" },
      { id: "archived-missing", quote_number: "ARCHIVED-MISSING", archived_at: "2026-11-30T12:00:00Z" },
    ],
    versions: [
      { id: "active-v", quote_id: "active", version_number: 1, status: "issued", currency: "GBP", net_minor: 10000, tax_minor: 2000, gross_minor: 12000 },
      { id: "archived-v", quote_id: "archived", version_number: 1, status: "sent", currency: "GBP", net_minor: 5000, tax_minor: 1000, gross_minor: 6000 },
      { id: "archived-missing-v", quote_id: "archived-missing", version_number: 1, status: "accepted", currency: "GBP", net_minor: null, tax_minor: 0, gross_minor: 6000 },
    ],
  };
  const archivePayload = source => buildSalesDashboard(source, buildSalesReport(source, filters), filters);
  const paths = ["SalesReportingWorkspace", "OutstandingProposalSummary", "OpportunitiesWorkspace", "SalesRecentActivity"].map(name => `client/src/components/sales/${name}.jsx`);
  const sources = await Promise.all(paths.map(path => readFile(path, "utf8")));
  const css = await postcss([tailwindcss({
    content: [{ raw: sources.join("\n"), extension: "jsx" }],
    theme: { extend: { colors: { border: "#dbe2ea", input: "#dbe2ea", background: "#fff", foreground: "#182334", card: "#fff", primary: "#245ad2", secondary: "#e8eef6", muted: "#e8eef6", accent: "#e8eef6" } } },
  })]).process("@tailwind base; @tailwind components; @tailwind utilities;", { from: undefined });
  const bundle = await build({
    stdin: { contents: `
      import React from "react"; import {createRoot} from "react-dom/client";
      import {BrowserRouter} from "react-router-dom"; import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
      import {SalesDashboard} from "./client/src/components/sales/SalesReportingWorkspace.jsx";
      import {OpportunitiesList} from "./client/src/components/sales/OpportunitiesWorkspace.jsx";
      const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{gcTime:0}}});
      createRoot(document.getElementById("root")).render(<QueryClientProvider client={client}><BrowserRouter>
      {location.pathname==="/sales/pipeline"?<OpportunitiesList destination="pipeline"/>:<SalesDashboard/>}
      </BrowserRouter></QueryClientProvider>);`, resolveDir: process.cwd(), loader: "jsx" },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { "@": `${process.cwd()}/client/src`, "@shared": `${process.cwd()}/shared` },
    plugins: [{ name: "isolate-unrelated-sales-dependencies", setup(builder) {
      builder.onResolve({ filter: /useSalesSettings$/ }, () => ({ path: "naming", namespace: "fixture" }));
      builder.onResolve({ filter: /^(?:@\/|\.\/)/ }, args => {
        if (!args.importer.endsWith("/OpportunitiesWorkspace.jsx") || args.path.includes("/ui/") || args.path.endsWith("salesNetMoney.mjs")) return;
        return { path: args.path, namespace: "opportunity-dependency" };
      });
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: 'export const useQuoteNaming=()=>({singular:"Training Proposal",plural:"Training Proposals",slug:"training-proposals"});',
      }));
      builder.onLoad({ filter: /.*/, namespace: "opportunity-dependency" }, ({ path }) => {
        // Only unrelated page dependencies are replaced; list, cards, money,
        // router, query state and shared UI are the production implementations.
        const declaration = [...sources[2].matchAll(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g)].find(match => match[2] === path)?.[1] || "";
        const named = declaration.match(/\{([^}]+)\}/)?.[1].split(",").map(name => name.trim()).filter(Boolean) || [];
        return { contents: `export default ()=>null;\n${named.map(name => `export const ${name}=${name === "useMemberAccess" ? '()=>({memberInfo:{id:"fixture",tenant_id:"fixture"}})' : name === "useToast" ? '()=>({toast:()=>{}})' : name === "DEFAULT_TASK_CHOICE" ? '"standard"' : '()=>null'};`).join("\n")}` };
      });
    } }],
  });
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  await mkdir("generated-artifacts/sales-net", { recursive: true });
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const requests = [];
      let dashboardPayload = dashboard;
      await page.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.pathname === "/api/sales/reports") return route.fulfill({ json: url.searchParams.get("view") === "task-progress"
          ? { items: [], total: 0, page: 1, pages: 1, summary: {} } : dashboardPayload });
        if (url.pathname === "/api/opportunities" && url.searchParams.get("stageTotals") === "only") {
          return route.fulfill({ json: { stageTotals: [{ stageId: "open", count: 4, currencies: [
            { currency: "EUR", count: 1, unavailableCount: 0, unavailable: false, valueMinor: 0 },
            { currency: "GBP", count: 3, unavailableCount: 1, unavailable: true, valueMinor: null },
          ] }] } });
        }
        if (url.pathname === "/api/opportunities") {
          requests.push(url);
          return route.fulfill({ json: { items: [
            { ...opportunity, netValueMinor: 10000, netValueSource: "proposal" },
            { ...opportunity, id: "manual", name: "Manual estimate", netValueMinor: 5000, netValueSource: "manual" },
            { ...opportunity, id: "missing", name: "Missing evidence", netValueMinor: null, netValueSource: "unavailable" },
            { ...opportunity, id: "zero", name: "Free proposal", currency: "EUR", netValueMinor: 0, netValueSource: "proposal" },
          ], total: 4 } });
        }
        if (url.pathname === "/api/opportunity-settings") return route.fulfill({ json: { items: data.stages.filter(stage => stage.is_active !== false) } });
        if (route.request().resourceType() !== "document") throw Error(`Unexpected fixture request ${url.pathname}`);
        return route.fulfill({ contentType: "text/html", body: `<html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css.css}</style><div id="root" style="padding:16px"></div><script>${bundle.outputFiles[0].text}</script></html>` });
      });
      await page.goto("https://fixture.example.test/sales/dashboard");
      const row = page.getByRole("link").filter({ hasText: "P-0" });
      await row.waitFor();
      assert.match(await row.textContent(), /GBP.*100\.00 net/);
      assert.match(await row.textContent(), /Opportunity: Annual professional training partnership/);
      assert.match(await row.textContent(), /Issued: 26\/11\/2026/);
      assert.match(await page.textContent("#root"), /10 outstanding training proposals · Showing 8 of 10/);
      assert.match(await page.textContent("#root"), /EUR.*0\.00 net/s);
      assert.doesNotMatch(await page.textContent("#root"), /\[object Object\]|120\.00|Retired/);
      // Pipeline stages row: 4 cards with active stage dropdowns, multi-currency, unavailable evidence, and persistence.
      const stageSection = page.locator('section[aria-label="Pipeline stages"]');
      await stageSection.waitFor();
      const selects = stageSection.locator("select");
      assert.equal(await selects.count(), 4);
      assert.deepEqual(await selects.nth(0).locator("option").allTextContents(), ["Open", "Qualified", "Proposal", "Negotiation", "Won"]);
      assert.equal(await selects.nth(0).inputValue(), "open");
      assert.equal(await selects.nth(1).inputValue(), "qualified");
      assert.equal(await selects.nth(2).inputValue(), "proposal");
      assert.equal(await selects.nth(3).inputValue(), "negotiation");
      assert.match(await stageSection.textContent(), /GBP £100\.00 net/);
      assert.match(await stageSection.textContent(), /EUR €250\.00 net/);
      assert.match(await stageSection.textContent(), /GBP £150\.00 net/);
      assert.match(await stageSection.textContent(), /No value/);
      assert.match(await stageSection.textContent(), /Net unavailable/);
      // Pick "Won" in card 3 and verify it persists across reload.
      await selects.nth(2).selectOption("won");
      assert.match(await stageSection.textContent(), /GBP £400\.00 net/);
      await page.reload();
      await stageSection.waitFor();
      assert.equal(await selects.nth(2).inputValue(), "won");
      assert.match(await stageSection.textContent(), /GBP £400\.00 net/);
      await page.screenshot({ path: `generated-artifacts/sales-net/dashboard-${width}.png`, fullPage: true });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
        JSON.stringify(await page.locator("#root *").evaluateAll(nodes => nodes.filter(node => node.getBoundingClientRect().right > innerWidth).map(node => ({ tag: node.tagName, cls: node.className, width: node.getBoundingClientRect().width })).slice(0, 8))));
      await row.focus();
      assert.equal(await row.evaluate(node => document.activeElement === node), true);
      await page.keyboard.press("Enter");
      assert.equal(new URL(page.url()).pathname, "/sales/training-proposals/q%2F0");

      // Render the real corrected cohort: archived opportunities and proposals excluded, saved missing stages fall back cleanly.
      dashboardPayload = archivePayload(archiveData);
      await page.goto("https://fixture.example.test/sales/dashboard");
      await page.getByRole("link").filter({ hasText: "ACTIVE-100" }).waitFor();
      const assertOutstanding = async (count) =>
        assert.match(await page.textContent("#root"), new RegExp(`${count} outstanding training proposals`));
      // Saved "won"/"negotiation" are absent in this tenant's 2-stage pipeline, so cards fall back to Open, Qualified, empty, empty.
      assert.equal(await selects.nth(0).inputValue(), "open");
      assert.equal(await selects.nth(1).inputValue(), "qualified");
      assert.equal(await selects.nth(2).inputValue(), "");
      assert.equal(await selects.nth(3).inputValue(), "");
      assert.match(await stageSection.textContent(), /GBP £100\.00 net/);
      assert.match(await stageSection.textContent(), /1 opportunity/);
      assert.doesNotMatch(await stageSection.textContent(), /150\.00/);
      await assertOutstanding(1);
      assert.equal(await page.getByRole("link").filter({ hasText: "ARCHIVED" }).count(), 0);
      assert.doesNotMatch(await page.textContent("#root"), /Net unavailable|150\.00|120\.00/);
      await page.screenshot({ path: `generated-artifacts/sales-net/archive-excluded-${width}.png`, fullPage: true });

      const restored = structuredClone(archiveData);
      restored.quotes[1].archived_at = null;
      restored.opportunities[1].archived_at = null;
      dashboardPayload = archivePayload(restored);
      await page.reload();
      await page.getByRole("link").filter({ hasText: "ARCHIVED-50" }).waitFor();
      assert.match(await stageSection.textContent(), /GBP £150\.00 net/);
      assert.match(await stageSection.textContent(), /2 opportunities/);
      await assertOutstanding(2);
      assert.equal(await page.getByRole("link").filter({ hasText: "ARCHIVED-MISSING" }).count(), 0);

      restored.quotes[0].archived_at = "2026-11-30T12:00:00Z";
      restored.quotes[1].archived_at = "2026-11-30T12:00:00Z";
      dashboardPayload = archivePayload(restored);
      await page.reload();
      await page.getByText("No outstanding training proposals.", { exact: true }).waitFor();
      assert.match(await page.textContent("#root"), /0 outstanding training proposals/);
      assert.equal(await page.getByRole("link").filter({ hasText: /ACTIVE-100|ARCHIVED/ }).count(), 0);

      await page.goto("https://fixture.example.test/sales/pipeline");
      await page.getByText("GBP £100.00 net", { exact: true }).waitFor();
      assert.match(await page.textContent("#root"), /GBP.*50\.00 net estimate/);
      assert.match(await page.textContent("#root"), /Net unavailable/);
      assert.match(await page.textContent("#root"), /EUR.*0\.00 net/);
      await page.getByText("EUR €0.00 net · Net unavailable", { exact: true }).first().waitFor();
      await page.getByRole("button", { name: "Table view", exact: true }).click();
      await page.getByRole("columnheader", { name: "Net value (excluding tax)" }).waitFor();
      assert.match(await page.locator("tbody").textContent(), /GBP.*100\.00 net/);
      assert.doesNotMatch(await page.locator("tbody").textContent(), /120\.00/);
      assert.ok(requests.every(url => url.searchParams.get("moneyBasis") === "net"));
      await page.screenshot({ path: `generated-artifacts/sales-net/pipeline-table-${width}.png`, fullPage: true });
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

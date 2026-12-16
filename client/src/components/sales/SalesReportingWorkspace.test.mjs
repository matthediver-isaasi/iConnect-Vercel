import { test } from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import { build } from "esbuild";
import React, { act } from "react";
import { JSDOM } from "jsdom";
import { dashboardReportParams, formatDashboardDate, parseDashboardDate, validateExpectedCloseRange } from "./dashboardDates.mjs";
import {
  PIPELINE_STAGE_CARDS_STORAGE_KEY, readSavedPipelineStageIds, resolveSelectedStageIds, writeSavedPipelineStageIds,
} from "./dashboardPipelineStages.mjs";

test("pipeline stage card selection defaults, persists, and falls back safely", () => {
  const stages = [
    { stageId: "s1", name: "Lead" },
    { stageId: "s2", name: "Qualified" },
    { stageId: "s3", name: "Proposal" },
    { stageId: "s4", name: "Negotiation" },
    { stageId: "s5", name: "Won" },
  ];
  assert.deepEqual(resolveSelectedStageIds([], stages), ["s1", "s2", "s3", "s4"]);
  assert.deepEqual(resolveSelectedStageIds(["s5", "s2", "s4", "s1"], stages), ["s5", "s2", "s4", "s1"]);
  // Deactivated stage in slot 2 falls back to first unused active stage in pipeline order.
  assert.deepEqual(resolveSelectedStageIds(["s1", "s2", "deactivated", "s4"], stages), ["s1", "s2", "s3", "s4"]);
  // Foreign tenant saved IDs fall back to the first four active stages.
  assert.deepEqual(resolveSelectedStageIds(["other-1", "other-2", "other-3", "other-4"], stages), ["s1", "s2", "s3", "s4"]);
  // Fewer than four active stages leave trailing slots empty rather than duplicating.
  assert.deepEqual(resolveSelectedStageIds([], stages.slice(0, 2)), ["s1", "s2", "", ""]);
  assert.deepEqual(resolveSelectedStageIds(["s1", "deactivated"], stages.slice(0, 2)), ["s1", "s2", "", ""]);
  assert.deepEqual(resolveSelectedStageIds([], []), ["", "", "", ""]);
  // Storage helper round-trips and tolerates corrupt values.
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  writeSavedPipelineStageIds(["s3", "s1", "s5", "s2"], storage);
  assert.deepEqual(readSavedPipelineStageIds(storage), ["s3", "s1", "s5", "s2"]);
  store.set(PIPELINE_STAGE_CARDS_STORAGE_KEY, "{not-json");
  assert.deepEqual(readSavedPipelineStageIds(storage), []);
});

test("dashboard calendar dates use DD/MM/YYYY without timezone shifts", () => {
  for (const timezone of ["America/Los_Angeles", "Pacific/Auckland"]) {
    const previous = process.env.TZ;
    process.env.TZ = timezone;
    assert.equal(formatDashboardDate("2026-01-02"), "02/01/2026");
    assert.equal(formatDashboardDate("2026-01-02T00:00:00Z"), "02/01/2026");
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("range validation is strict, inclusive and allows individual bounds", () => {
  assert.equal(parseDashboardDate("29/02/2024"), "2024-02-29");
  for (const value of ["29/02/2025", "31/04/2026", "2/01/2026", "01/13/2026", "2026-01-02", " 02/01/2026", "00/01/2026"]) {
    assert.equal(parseDashboardDate(value), null, value);
  }
  assert.ok(validateExpectedCloseRange("03/01/2026", "02/01/2026").error);
  assert.deepEqual(validateExpectedCloseRange("02/01/2026", "02/01/2026"), { expectedCloseFrom: "2026-01-02", expectedCloseTo: "2026-01-02" });
  assert.deepEqual(validateExpectedCloseRange("", "02/01/2026"), { expectedCloseFrom: "", expectedCloseTo: "2026-01-02" });
  assert.equal(dashboardReportParams({ expectedCloseSort: "desc", expectedCloseFrom: "", expectedCloseTo: "2026-01-02" }).toString(), "view=dashboard&expectedCloseSort=desc&expectedCloseTo=2026-01-02");
});

test("dashboard controls apply ranges, retain applied bounds on sort, clear and recover from empty/error states", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/sales/dashboard" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.localStorage = dom.window.localStorage;
  Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true });
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("react-dom/client");
  const result = await build({ entryPoints: ["client/src/components/sales/SalesReportingWorkspace.jsx"], bundle: true, write: false, platform: "node", format: "cjs", packages: "external", jsx: "automatic", alias: { "@": `${process.cwd()}/client/src`, "@shared": `${process.cwd()}/shared` },
    plugins: [{
      name: "quote-naming-fixture",
      setup(builder) {
        builder.onResolve({ filter: /hooks\/useSalesSettings$/ }, () => ({ path: "naming", namespace: "fixture" }));
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: 'export const useQuoteNaming = () => ({ singular: "Training Proposal", plural: "Training Proposals", slug: "training-proposals" });',
        }));
      },
    }],
  });
  const mod = new Module(`${process.cwd()}/sales-dashboard-fixture.cjs`);
  mod.paths = Module._nodeModulePaths(process.cwd());
  mod._compile(result.outputFiles[0].text, `${process.cwd()}/sales-dashboard-fixture.cjs`);
  const { MemoryRouter } = mod.require("react-router-dom");
  const { QueryClient, QueryClientProvider } = mod.require("@tanstack/react-query");
  const requests = [];
  const progressRequests = [];
  let fail = false;
  let emptyActivity = false;
  globalThis.fetch = async (url) => {
    const params = new URL(url, "http://localhost").searchParams;
    if (params.get("view") === "task-progress") {
      progressRequests.push(params);
      return { ok: true, status: 200, json: async () => ({
        items: [{ id: "progress-1", name: "Independent opportunity", status: "available",
          totalTasks: 5, openTasks: 3, overdueTasks: 1, completedTasks: 2, completionPercent: 40 }],
        total: 1, page: 1, pageSize: 10, pages: 1,
        summary: { opportunityCount: 1, totalTasks: 5, openTasks: 3, overdueTasks: 1, completionPercent: 40 },
      }) };
    }
    requests.push(new URL(url, "http://localhost").searchParams);
    return { ok: !fail, status: fail ? 503 : 200, json: async () => fail ? { message: "Reporting unavailable" } : {
      summary: { currency: "GBP", pipelineValue: 1234, weightedPipeline: 600, openOpportunities: 3,
        wonValue: 2000, wonCount: 1, lostValue: null, lostCount: 2,
        issuedValue: 3000, issuedCount: 1, sentValue: 4000, sentCount: 2,
        acceptedValue: 0, acceptedCount: 0, convertedValue: 5000, convertedCount: 1 },
      byCurrency: [{ currency: "GBP", pipelineValue: 1234 }],
      pipelineStages: [
        { stageId: "s-lead", name: "Lead", color: "#3b82f6", count: 2, currencies: [{ currency: "GBP", count: 2, unavailableCount: 0, unavailable: false, valueMinor: 3000 }] },
        { stageId: "s-qual", name: "Qualified", color: "#8b5cf6", count: 3, currencies: [
          { currency: "EUR", count: 1, unavailableCount: 0, unavailable: false, valueMinor: 4000 },
          { currency: "GBP", count: 2, unavailableCount: 1, unavailable: true, valueMinor: null },
        ] },
        { stageId: "s-empty", name: "Proposal Sent", color: "#f59e0b", count: 0, currencies: [] },
        { stageId: "s-neg", name: "Negotiation", color: "#10b981", count: 1, currencies: [{ currency: "GBP", count: 1, unavailableCount: 0, unavailable: false, valueMinor: 5000 }] },
        { stageId: "s-won", name: "Closed Won", color: "#22c55e", count: 1, currencies: [{ currency: "GBP", count: 1, unavailableCount: 0, unavailable: false, valueMinor: 9000 }] },
      ],
      expectedCloses: requests.length === 1 ? [{ id: "close-1", name: "Training renewal", expectedCloseDate: "2026-01-02" }] : [],
      expectedClosesTotal: requests.length === 1 ? 13 : 0,
      recentActivity: emptyActivity ? [] : [{ id: "activity-1", description: "Proposal sent", quoteId: "quote/19", quoteNumber: "P-19", opportunityName: "Training renewal", organizationName: "Example Organisation", actorName: "Alex Smith", date: "2026-01-01T00:00:00Z" },
        { id: "activity-2", description: "Stage moved: Open → Won", opportunityId: "opp/2", opportunityName: "Renewal", actorName: "Name unavailable", date: "2025-12-31T00:00:00Z" }],
      outstandingQuotes: Array.from({ length: 11 }, (_, i) => ({
        id: `version-${i}`, quoteId: `quote/${18 + i}`, quoteNumber: i === 1 ? null : `P-${18 + i}`,
        opportunityName: i === 1 ? null : "Annual training partnership with a very long opportunity name",
        organisationName: i === 1 ? null : "Example British Organisation with a long customer name",
        status: ["issued", "sent", "accepted"][i % 3],
        netMinor: i === 0 ? 10000 : i === 1 ? null : 0, taxMinor: i === 0 ? 2000 : 0,
        grossMinor: i === 0 ? 12000 : 0, currency: i === 2 ? "EUR" : "GBP",
        date: i === 1 ? null : "2026-01-02T00:00:00Z",
      })),
    } };
  };
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const root = createRoot(document.getElementById("root"));
  const settle = async (action = () => {}) => act(async () => { action(); await new Promise((resolve) => setTimeout(resolve, 50)); });
  const input = (id, value) => {
    const element = document.getElementById(id);
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(element, value);
    element.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  };
  const click = (text) => [...document.querySelectorAll("button")].find((button) => button.textContent === text).click();
  try {
    await settle(() => root.render(React.createElement(QueryClientProvider, { client: cache }, React.createElement(MemoryRouter, null, React.createElement(mod.exports.SalesDashboard)))));
    await settle();
    const sections = () => [...document.querySelectorAll("section[aria-label]")];
    const cards = (section) => [...section.children[1].children];
    assert.deepEqual(sections().map(section => section.getAttribute("aria-label")), ["Opportunities", "Pipeline stages"]);
    const oppValues = ["GBP £12.34 net", "GBP £6.00 net", "GBP £20.00 net", "Net unavailable"];
    cards(sections()[0]).forEach((card, index) => assert.ok(card.textContent.includes(oppValues[index]), card.textContent));
    assert.match(cards(sections()[0])[0].textContent, /3 opportunities/);
    const stageSelects = () => [...sections()[1].querySelectorAll("select")];
    assert.equal(stageSelects().length, 4);
    assert.deepEqual(stageSelects().map(select => select.value), ["s-lead", "s-qual", "s-empty", "s-neg"]);
    assert.deepEqual([...stageSelects()[0].options].map(option => option.textContent), ["Lead", "Qualified", "Proposal Sent", "Negotiation", "Closed Won"]);
    assert.match(cards(sections()[1])[0].textContent, /GBP £30\.00 net/);
    assert.match(cards(sections()[1])[0].textContent, /2 opportunities/);
    assert.match(cards(sections()[1])[1].textContent, /EUR €40\.00 net/);
    assert.match(cards(sections()[1])[1].textContent, /GBP · Net unavailable/);
    assert.match(cards(sections()[1])[1].textContent, /3 opportunities/);
    assert.match(cards(sections()[1])[2].textContent, /No value/);
    assert.match(cards(sections()[1])[2].textContent, /0 opportunities/);
    assert.match(cards(sections()[1])[3].textContent, /GBP £50\.00 net/);
    assert.match(cards(sections()[1])[3].textContent, /1 opportunity/);
    await settle(() => {
      const select = stageSelects()[2];
      select.value = "s-won";
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    assert.equal(stageSelects()[2].value, "s-won");
    assert.match(cards(sections()[1])[2].textContent, /GBP £90\.00 net/);
    assert.deepEqual(JSON.parse(dom.window.localStorage.getItem(PIPELINE_STAGE_CARDS_STORAGE_KEY)), ["s-lead", "s-qual", "s-won", "s-neg"]);
    assert.doesNotMatch(document.body.textContent, /Pipeline by currency|By currency/);
    assert.match(document.body.textContent, /Showing 1 of 13/);
    assert.match(document.body.textContent, /02\/01\/2026/);
    assert.match(document.body.textContent, /01\/01\/2026/);
    assert.match(document.body.textContent, /Outstanding Training Proposals/);
    assert.match(document.body.textContent, /Training Proposal sent/);
    const activityLink = [...document.querySelectorAll("a")].find(node => node.textContent.includes("Training Proposal sent"));
    assert.equal(activityLink.getAttribute("href"), "/sales/training-proposals/quote%2F19");
    for (const value of ["P-19", "Example Organisation", "Recorded by: Alex Smith", "Training renewal", "01/01/2026"]) assert.ok(activityLink.textContent.includes(value), value);
    const stageLink = [...document.querySelectorAll("a")].find(node => node.textContent.includes("Stage moved"));
    assert.equal(stageLink.getAttribute("href"), "/sales/opportunities/opp%2F2");
    assert.match(stageLink.textContent, /Name unavailable/);
    const quoteLink = [...document.querySelectorAll("a")].find(node => node.textContent.includes("P-18"));
    assert.equal(quoteLink.getAttribute("href"), "/sales/training-proposals/quote%2F18");
    for (const value of ["Example British Organisation", "Opportunity: Annual training", "Issued", "GBP", "100.00 net", "Issued: 02/01/2026"]) assert.ok(quoteLink.textContent.includes(value), value);
    for (const value of ["11 outstanding training proposals", "Showing 8 of 11", "Organisation not recorded", "reference not recorded", "Net unavailable", "EUR", "0.00 net", "Issued date not recorded"]) assert.ok(document.body.textContent.includes(value), value);
    assert.doesNotMatch(document.body.textContent, /\[object Object\]|120\.00|version-1/);
    assert.equal([...document.querySelectorAll("a")].find(node => node.textContent === "View all training proposals").getAttribute("href"), "/sales/training-proposals");
    assert.equal([...document.querySelectorAll("a")].filter(node => node.textContent.includes("Issued:")).length, 7);
    quoteLink.focus();
    assert.equal(document.activeElement, quoteLink);
    assert.ok(document.body.textContent.indexOf("Expected closes") < document.body.textContent.indexOf("Recent activity"));
    const expectedCard = document.getElementById("expected-close-sort").closest("form").parentElement.parentElement;
    assert.match(expectedCard.parentElement.textContent, /Recent activity/);
    assert.equal(document.getElementById("expected-close-from").type, "text");
    await settle(() => input("expected-close-from", "31/02/2026"));
    await settle(() => click("Apply"));
    assert.match(document.body.textContent, /Enter valid dates/);
    assert.equal(requests.length, 1);
    await settle(() => { input("expected-close-from", "02/01/2026"); input("expected-close-to", "09/01/2026"); });
    await settle(() => click("Apply"));
    await settle();
    assert.equal(requests.at(-1).get("expectedCloseFrom"), "2026-01-02");
    assert.equal(requests.at(-1).get("expectedCloseTo"), "2026-01-09");
    assert.match(document.body.textContent, /No expected closes match this range/);
    await settle(() => input("expected-close-from", "04/01/2026"));
    await settle(() => {
      const sort = document.getElementById("expected-close-sort");
      sort.value = "desc";
      sort.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    await settle();
    assert.equal(requests.at(-1).get("expectedCloseSort"), "desc");
    assert.equal(requests.at(-1).get("expectedCloseFrom"), "2026-01-02", "sort uses applied, not draft range");
    fail = true;
    await settle(() => click("Clear"));
    await settle();
    assert.equal(requests.at(-1).has("expectedCloseFrom"), false);
    assert.equal(requests.at(-1).has("expectedCloseTo"), false);
    assert.equal(requests.at(-1).get("expectedCloseSort"), "desc");
    assert.match(document.body.textContent, /Reporting unavailable/);
    assert.match(document.body.textContent, /Retry activity/);
    assert.equal(document.getElementById("expected-close-from").value, "");
    fail = false;
    emptyActivity = true;
    await settle(() => click("Retry"));
    await settle();
    assert.doesNotMatch(document.body.textContent, /Reporting unavailable/);
    assert.match(document.body.textContent, /Applied range: Today onwards/);
    assert.match(document.body.textContent, /No sales milestones yet/);
    assert.match(document.body.textContent, /sent training proposals and recorded outcomes/);
    assert.equal(progressRequests.length, 1, "expected-close controls never filter or refetch task totals");
    assert.match(document.body.textContent, /Independent opportunity/);
    assert.match(document.body.textContent, /Weighted completion40%/);
    const multiSummary = { currency: null, openOpportunities: 3, wonCount: 2, lostCount: 0,
      issuedCount: 2, sentCount: 2, acceptedCount: 0, convertedCount: 2 };
    const currencyRow = (currency, scale) => ({ currency, pipelineValue: 100 * scale, weightedPipeline: 50 * scale,
      openCount: scale, wonValue: 200 * scale, wonCount: 1, lostValue: 0, lostCount: 0,
      issuedValue: 300 * scale, issuedCount: 1, sentValue: null, sentCount: 1,
      acceptedValue: 0, acceptedCount: 0, convertedValue: 400 * scale, convertedCount: 1 });
    const setMoney = (summary, byCurrency, pipelineStages) => cache.setQueriesData({ queryKey: ["sales-reports", "dashboard"] },
      previous => ({ ...previous, summary, byCurrency, ...(pipelineStages !== undefined ? { pipelineStages } : {}) }));
    await settle(() => setMoney(multiSummary, [currencyRow("GBP", 1), currencyRow("USD", 2)]));
    assert.deepEqual(sections().map(section => section.getAttribute("aria-label")), ["Opportunities", "Pipeline stages"]);
    const multiValues = [
      ["GBP £1.00 net", "USD $2.00 net", "1 opportunity", "2 opportunities", "3 opportunities"],
      ["GBP £0.50 net", "USD $1.00 net"],
      ["GBP £2.00 net", "USD $4.00 net", "2 opportunities"],
      ["GBP £0.00 net", "USD $0.00 net", "0 opportunities"],
    ];
    cards(sections()[0]).forEach((card, index) => {
      for (const value of multiValues[index]) assert.ok(card.textContent.includes(value), card.textContent);
    });
    // Deactivating the saved "s-won" stage falls back to the first unused active stage ("s-empty").
    await settle(() => setMoney(multiSummary, [currencyRow("GBP", 1), currencyRow("USD", 2)], [
      { stageId: "s-lead", name: "Lead", count: 2, currencies: [{ currency: "GBP", count: 2, unavailableCount: 0, unavailable: false, valueMinor: 3000 }] },
      { stageId: "s-qual", name: "Qualified", count: 1, currencies: [{ currency: "GBP", count: 1, unavailableCount: 0, unavailable: false, valueMinor: 1000 }] },
      { stageId: "s-empty", name: "Proposal Sent", count: 0, currencies: [] },
      { stageId: "s-neg", name: "Negotiation", count: 1, currencies: [{ currency: "GBP", count: 1, unavailableCount: 0, unavailable: false, valueMinor: 5000 }] },
    ]));
    assert.deepEqual(stageSelects().map(select => select.value), ["s-lead", "s-qual", "s-empty", "s-neg"]);
    // Fewer than four active stages render cleanly without inventing values.
    await settle(() => setMoney(multiSummary, [currencyRow("GBP", 1)], [
      { stageId: "s-lead", name: "Lead", count: 2, currencies: [{ currency: "GBP", count: 2, unavailableCount: 0, unavailable: false, valueMinor: 3000 }] },
      { stageId: "s-qual", name: "Qualified", count: 1, currencies: [{ currency: "GBP", count: 1, unavailableCount: 0, unavailable: false, valueMinor: 1000 }] },
    ]));
    assert.deepEqual(stageSelects().map(select => select.value), ["s-lead", "s-qual", "", ""]);
    assert.match(cards(sections()[1])[2].textContent, /Select a stage to view totals/);
    assert.doesNotMatch(document.body.textContent, /Pipeline by currency|By currency/);
    assert.ok(sections()[1].nextElementSibling.contains(document.getElementById("expected-close-sort")), "activity grid immediately follows KPI rows");
    for (const title of ["Expected closes", "Recent activity", "Recent wins", "Independent opportunity", "Outstanding Training Proposals"]) {
      assert.ok(document.body.textContent.includes(title), title);
    }
    await settle(() => setMoney({ currency: null }, [], []));
    for (const card of cards(sections()[0])) assert.match(card.textContent, /Net unavailable/);
    for (const card of cards(sections()[1])) assert.match(card.textContent, /No active pipeline stages/);
    assert.doesNotMatch(document.body.textContent, /Pipeline by currency|By currency/);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    dom.window.close();
  }
});

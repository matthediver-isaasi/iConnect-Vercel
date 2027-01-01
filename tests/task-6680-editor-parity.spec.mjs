import { test, expect } from "./helpers/editorFakeGuard.mjs";
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";

// The real CreateEvent and EditEvent pages, with every entity and fetch held in
// browser memory. Nothing reaches an application API or database.
const stubs = {
  "@/api/base44Client": `export const base44 = window.__parity.base44;
    export const getActiveTenantId = () => "tenant"; export const subscribeToActiveTenantId = () => () => {};`,
  "@/hooks/useMemberGroupSettings": `export const useMemberGroupSettings = () => ({ ticketTypeName: "Standard Ticket", featureName: "Groups" });`,
  "@/hooks/useMemberAccess": `const access = { memberInfo: { id: "m1", tenant_id: "tenant" }, isAdmin: true,
    isAccessReady: true, isFeatureExcluded: () => false };
    export const useMemberAccess = () => access;`,
  "@/hooks/useServerAdminAuth": `export const useServerAdminAuth = () => ({ isAdmin: true });`,
};
function resolveSource(base) {
  return [base, ...[".jsx", ".js", ".mjs", ".ts", ".tsx", "/index.jsx", "/index.js", "/index.ts"].map(ext => base + ext)]
    .find(file => fs.existsSync(file) && fs.statSync(file).isFile()) || base;
}

let script;
let css;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  const cssPath = `/tmp/task-6680-${process.pid}.css`;
  execFileSync("node_modules/.bin/tailwindcss", ["-i", "client/src/index.css", "-o", cssPath], { stdio: "ignore" });
  css = fs.readFileSync(cssPath, "utf8");
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "jsx", contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { BrowserRouter } from "react-router-dom";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import CreateEvent from "./client/src/pages/CreateEvent.jsx";
        import EditEvent from "./client/src/pages/EditEvent.jsx";
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        createRoot(document.getElementById("root")).render(
          <QueryClientProvider client={client}><BrowserRouter>
            {window.location.pathname === "/EditEvent" ? <EditEvent /> : <CreateEvent />}
          </BrowserRouter></QueryClientProvider>);
      `,
    },
    bundle: true, write: false, outfile: "task-6680.js", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"', "import.meta.env.DEV": "false" },
    plugins: [{
      name: "parity-fixture",
      setup(api) {
        api.onResolve({ filter: /^@\// }, args => stubs[args.path]
          ? { path: args.path, namespace: "parity" }
          : { path: resolveSource(path.resolve("client/src", args.path.slice(2))) });
        api.onResolve({ filter: /^@shared\// }, args => ({ path: resolveSource(path.resolve("shared", args.path.slice(8))) }));
        api.onLoad({ filter: /.*/, namespace: "parity" }, args => ({ contents: stubs[args.path], loader: "jsx", resolveDir: process.cwd() }));
        api.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "css" }));
      },
    }],
  });
  script = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
});

const ORIGIN = "http://parity.test";

/** Loads an editor. `store` carries saved records from one load to the next. */
async function open(page, url, store = {}, { donations = true, missing = [] } = {}) {
  const errors = [];
  const navigations = [];
  page.removeAllListeners("pageerror");
  page.on("pageerror", error => errors.push(error.message));
  await page.unrouteAll();
  let loaded = false;
  await page.route("**/*", route => {
    const request = route.request();
    if (request.isNavigationRequest()) {
      // Record, but do not follow, the editor's own post-save navigation.
      if (loaded) { navigations.push(request.url().replace(ORIGIN, "")); return route.abort("aborted"); }
      loaded = true;
      return route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div></body></html>' });
    }
    return route.abort("blockedbyclient");
  });
  await page.goto(ORIGIN + url);
  await page.addStyleTag({ content: css });
  await page.evaluate(({ store, donations, missing }) => {
    const state = { event: store.event || null, assignments: store.assignments || [], writes: [], requests: [] };
    const clone = value => structuredClone(value);
    const empty = async () => [];
    const records = {
      SystemSettings: [{ id: "s1", setting_key: "event_donation_enabled", setting_value: String(donations) }],
      EventSponsor: [{ id: "sponsor-1", name: "Acme Sponsors" }],
    };
    state.base44 = {
      entities: new Proxy({}, {
        get: (_, name) => {
          const list = async () => clone(records[name] || []);
          const generic = {
            list, listAll: list, filter: empty, get: async () => null,
            create: async body => ({ id: `${String(name)}-1`, ...clone(body) }),
            update: async (_id, body) => clone(body), delete: async () => ({}),
          };
          if (name === "Event") return {
            ...generic,
            get: async () => clone(state.event),
            create: async body => {
              state.event = { ...clone(body), id: "created-event" };
              state.writes.push({ kind: "create", body: clone(body) });
              return clone(state.event);
            },
            update: async (_id, body) => {
              state.event = { ...state.event, ...clone(body) };
              state.writes.push({ kind: "update", body: clone(body) });
              return clone(state.event);
            },
          };
          if (name === "EventSponsorAssignment") return {
            ...generic,
            listAll: async () => clone(state.assignments),
            create: async body => { state.assignments.push({ id: `a${state.assignments.length}`, ...clone(body) }); return body; },
          };
          return generic;
        },
      }),
      functions: { invoke: async () => ({ data: { success: true } }) },
      integrations: { Core: { UploadFile: async () => ({ file_url: "" }) } },
    };
    state.base44 = window.__guardBase44(state.base44);
    window.__parity = state;
    window.fetch = async (input) => {
      const url = String(input);
      state.requests.push(url);
      let body = [];
      if (url.includes("get-current-tenant")) body = { tenant: { slug: "fixture" } };
      else if (url.includes("package-access")) body = { missing };
      else if (url.includes("event-registration-communication")) body = { categories: [], category_ids: [] };
      else if (url.includes("check-event-slug")) body = { available: true };
      else if (url.includes("clash")) body = { hasClashes: false, clashes: [] };
      else if (url.includes("speaker-award-grants")) body = { grants: [] };
      else if (url.includes("event-cpd")) body = { rules: [], badges: [], templates: [] };
      return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    };
    window.__guardFakes();
  }, { store, donations, missing });
  await page.addScriptTag({ content: script });
  await expect(page.getByTestId("event-editor-title")).toBeVisible();
  return { errors, navigations };
}

const tab = (page, id) => page.getByTestId(`button-tab-${id}`);
// The editor's own tabs (the link preview has a tab list of its own).
const editorTabs = page => page.locator('[data-testid^="button-tab-"]');
const tabNames = page => editorTabs(page).evaluateAll(
  tabs => tabs.map(node => node.getAttribute("data-testid").replace("button-tab-", "")),
);
const writes = page => page.evaluate(() => window.__parity.writes);
const storeOf = page => page.evaluate(() => ({ event: window.__parity.event, assignments: window.__parity.assignments }));

const ALL_TABS = ["details", "cpd", "tickets", "donations", "location", "emails", "surveys", "awards", "budget", "funnel", "sharing"];

// Headings and field labels in each panel, in document order.
const outline = page => page.getByRole("tabpanel", { includeHidden: true }).evaluateAll((panels, ids) => Object.fromEntries(
  panels.filter(panel => ids.includes(panel.id.split("-content-")[1])).map(panel => [
    panel.id.split("-content-")[1],
    [...panel.querySelectorAll("label, .text-lg")].map(node => node.textContent.trim().replace(/\s*\*$/, "")).filter(Boolean),
  ]),
), ALL_TABS);

const savedEvent = {
  id: "saved-event", title: "Saved event", status: "published", event_state: "active",
  start_date: "2099-06-10T09:00:00.000Z", end_date: "2099-06-10T10:00:00.000Z", timezone: "Europe/London",
  is_unlimited_registration: true, capacity_mode: "total",
  pricing_config: { ticket_classes: [{
    id: "t1", name: "Standard Ticket", price: 50, is_free: false, visibility_mode: "members_only",
    role_ids: [], member_group_ids: [], offer_type: "none", is_unlimited_tickets: true, is_default: true,
  }] },
};

function expectSameOrder(create, edit) {
  for (const id of ["details", "cpd", "tickets", "donations", "location", "emails"]) {
    if (!edit[id]) continue;
    const shared = new Set(create[id].filter(text => edit[id].includes(text)));
    const first = list => list.filter((text, index) => shared.has(text) && list.indexOf(text) === index);
    expect(shared.size, `${id} has comparable sections`).toBeGreaterThan(0);
    expect(first(create[id]), `${id} order`).toEqual(first(edit[id]));
  }
}

test("both editors show the same tabs and section order", async ({ page }) => {
  const results = [];
  for (const url of ["/CreateEvent", "/EditEvent?id=saved-event"]) {
    const { errors } = await open(page, url, url.startsWith("/Edit") ? { event: savedEvent } : {});
    await expect.poll(() => tabNames(page)).toEqual(ALL_TABS);
    await expect(page.getByText("Donation Configuration")).toBeAttached();
    const names = await editorTabs(page).allInnerTexts();
    results.push({ outline: await outline(page), names: names.map(n => n.replace(/\s*\(available after saving\)/, "").trim()) });
    // Programme events have no Tickets tab.
    await page.getByTestId("switch-program-toggle").click();
    await expect(tab(page, "tickets")).toHaveCount(0);
    expect(errors).toEqual([]);
  }
  expect(results[0].names).toEqual(results[1].names);
  expectSameOrder(results[0].outline, results[1].outline);
  // Every Edit heading or label in these tabs exists on Create, bar controls that need a saved event.
  const createOnlyMissing = results[1].outline.details.filter(text => !results[0].outline.details.includes(text));
  expect(createOnlyMissing.filter(text => !/Timezone/.test(text))).toEqual([]);
});

test("donation, package and group rules hide the same tabs on both pages", async ({ page }) => {
  const group = { ...savedEvent, member_group_id: "g1" };
  const cases = [
    [{ donations: false, missing: ["event-funnels"] }, "/CreateEvent", "/EditEvent?id=saved-event", savedEvent,
      ALL_TABS.filter(id => id !== "donations" && id !== "funnel")],
    [{}, "/CreateEvent?group_event=1&group_id=g1", "/EditEvent?id=saved-event&group_event=1&group_id=g1", group,
      ALL_TABS.filter(id => id !== "budget" && id !== "funnel")],
  ];
  for (const [options, createUrl, editUrl, event, expected] of cases) {
    await open(page, createUrl, {}, options);
    await expect.poll(() => tabNames(page)).toEqual(expected);
    await open(page, editUrl, { event }, options);
    await expect.poll(() => tabNames(page)).toEqual(expected);
  }
});

test("saved-event tabs are marked, explain themselves and request nothing", async ({ page }) => {
  const { errors } = await open(page, "/CreateEvent");
  for (const id of ["surveys", "awards", "budget", "funnel", "sharing"]) {
    await expect(tab(page, id)).toContainText("available after saving");
    await tab(page, id).click();
    await expect(page.getByTestId(`after-saving-${id}`)).toBeVisible();
  }
  await tab(page, "location").click();
  await expect(page.getByTestId("after-saving-zoom-link")).toBeVisible();
  await expect(page.getByText("Save the event first, then set up badge printing here.")).toBeVisible();
  await tab(page, "emails").click();
  await expect(page.getByTestId("after-saving-email-actions")).toBeVisible();
  const requests = await page.evaluate(() => window.__parity.requests);
  expect(requests.filter(url => /event_id=|eventId=|survey|award|budget|funnel/.test(url))).toEqual([]);
  expect(errors).toEqual([]);
});

test("validation takes the user to the tab with the problem", async ({ page }) => {
  await open(page, "/CreateEvent");
  await page.getByTestId("input-title").fill("Needs a price");
  await page.getByTestId("radio-timing-tbc").click();
  await page.getByTestId("button-create-event").click();
  await expect(page.getByRole("dialog")).toContainText("Enter a price");
  await page.getByRole("button", { name: "I'll Fix These" }).click();
  await expect(tab(page, "tickets")).toHaveAttribute("data-state", "active");
  expect(await writes(page)).toEqual([]);

  await open(page, "/EditEvent?id=saved-event", { event: savedEvent });
  await page.getByTestId("input-title").fill("");
  await tab(page, "location").click();
  await page.getByTestId("button-save-event").click();
  await expect(tab(page, "details")).toHaveAttribute("data-state", "active");
  expect(await writes(page)).toEqual([]);
});

test("settings entered across tabs are saved on create and open in Edit on the same tab", async ({ page }) => {
  const { errors, navigations } = await open(page, "/CreateEvent?training=0");
  await page.getByTestId("input-title").fill("Parity event");
  await page.getByTestId("radio-timing-tbc").click();
  await page.getByTestId("input-xero-account-code").fill("4100");
  await page.getByTestId("button-toggle-sponsors-section").click();
  await page.getByTestId("button-select-sponsors").click();
  await page.getByRole("dialog").getByText("Acme Sponsors").click();
  await page.getByTestId("button-confirm-sponsor-modal").click();

  await tab(page, "tickets").click();
  await page.getByRole("tabpanel", { name: "Tickets" }).getByText("Standard Ticket", { exact: true }).click();
  await page.locator('[data-testid^="input-ticket-price-"]').fill("50");
  await page.locator('[data-testid^="switch-early-bird-"]').click();
  await page.locator('[data-testid^="input-early-bird-price-"]').fill("40");
  await page.locator('[data-testid^="input-early-bird-deadline-"]').fill("2099-01-02T10:00");

  await tab(page, "donations").click();
  await page.getByTestId("switch-event-donation").click();
  await page.getByTestId("textarea-donation-message").fill("Please give");

  await tab(page, "location").click();
  await page.getByTestId("switch-qr-on-confirmation").click();
  await tab(page, "details").click();
  await expect(page.getByTestId("input-title")).toHaveValue("Parity event");
  await expect(page.getByTestId("input-xero-account-code")).toHaveValue("4100");

  await tab(page, "donations").click();
  await page.getByTestId("button-create-event").click();
  await expect.poll(() => navigations).toHaveLength(1);
  expect(navigations[0]).toBe("/EditEvent?training=0&id=created-event&tab=donations");
  const [{ body }] = await writes(page);
  expect(body).toMatchObject({ xero_account_code: "4100", qr_on_confirmation: true,
    donation_config: { enabled: true, custom_message: "Please give" } });
  expect(body.pricing_config.ticket_classes[0]).toMatchObject({
    early_bird_enabled: true, early_bird_price: 40, early_bird_deadline: "2099-01-02T10:00" });
  const store = await storeOf(page);
  expect(store.assignments).toMatchObject([{ event_id: "created-event", event_type: "simple", sponsor_id: "sponsor-1" }]);
  expect(errors).toEqual([]);

  await open(page, navigations[0], store);
  await expect(tab(page, "donations")).toHaveAttribute("data-state", "active");
  await expect(page.getByTestId("textarea-donation-message")).toHaveValue("Please give");
  await tab(page, "details").click();
  await expect(page.getByTestId("input-xero-account-code")).toHaveValue("4100");
  await expect(page.getByTestId("button-toggle-sponsors-section")).toContainText("1");
  await tab(page, "location").click();
  await expect(page.getByTestId("switch-qr-on-confirmation")).toBeChecked();
  await tab(page, "tickets").click();
  await expect(page.locator('[data-testid^="input-early-bird-price-"]')).toHaveValue("40");
});

// The ticket heading's badge ("Early Bird £40"), not the settings below it.
const ticketsPanel = page => page.getByRole("tabpanel", { name: "Tickets" });
const earlyBirdLabel = page => ticketsPanel(page).getByText(/Early Bird £/);
// Create starts with the ticket collapsed; Edit opens the first saved ticket.
const openTicket = async (page, { collapsed }) => {
  await tab(page, "tickets").click();
  if (collapsed) await ticketsPanel(page).getByText("Standard Ticket", { exact: true }).click();
  await expect(page.locator('[data-testid^="input-ticket-name-"]')).toBeVisible();
};

const earlyBirdTicket = { ...savedEvent.pricing_config.ticket_classes[0],
  early_bird_enabled: true, early_bird_price: 40, early_bird_deadline: "2099-01-02T10:00" };
const earlyBirdEvent = { ...savedEvent, pricing_config: { ticket_classes: [earlyBirdTicket] } };

for (const [name, url, store] of [
  ["Create Event", "/CreateEvent", {}],
  ["Edit Event", "/EditEvent?id=saved-event", { event: earlyBirdEvent }],
]) {
  test(`${name} drops the early bird heading label when the ticket is marked Free`, async ({ page }) => {
    const { errors } = await open(page, url, store);
    await openTicket(page, { collapsed: !store.event });
    if (!store.event) {
      await page.locator('[data-testid^="input-ticket-price-"]').fill("50");
      await page.locator('[data-testid^="switch-early-bird-"]').click();
      await page.locator('[data-testid^="input-early-bird-price-"]').fill("40");
      await page.locator('[data-testid^="input-early-bird-deadline-"]').fill("2099-01-02T10:00");
    }
    await expect(earlyBirdLabel(page)).toHaveText("Early Bird £40");

    const free = page.locator('[data-testid^="switch-free-"]');
    await free.click();
    await expect(free).toBeChecked();
    await expect(earlyBirdLabel(page)).toHaveCount(0);
    // The early bird values are still held, so only the Free flag hid the label.
    await free.click();
    await expect(earlyBirdLabel(page)).toHaveText("Early Bird £40");
    expect(errors).toEqual([]);
  });
}

test("group events show no early bird heading label", async ({ page }) => {
  // A new group ticket cannot be given early bird pricing at all.
  const created = await open(page, "/CreateEvent?group_event=1&group_id=g1");
  await openTicket(page, { collapsed: true });
  await expect(page.locator('[data-testid^="switch-early-bird-"]')).toHaveCount(0);
  await expect(earlyBirdLabel(page)).toHaveCount(0);
  expect(created.errors).toEqual([]);

  // A saved group event can still hold early bird data on a priced ticket.
  const event = { ...earlyBirdEvent, member_group_id: "g1" };
  for (const url of ["/EditEvent?id=saved-event", "/EditEvent?id=saved-event&group_event=1&group_id=g1"]) {
    const edited = await open(page, url, { event });
    await openTicket(page, { collapsed: false });
    await expect(earlyBirdLabel(page)).toHaveCount(0);
    expect(edited.errors).toEqual([]);
  }
});

for (const [label, viewport] of [["desktop", { width: 1440, height: 1000 }], ["narrow", { width: 390, height: 844 }]]) {
  test(`${label} pages share one frame without sideways scrolling`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const frames = [];
    for (const [name, url] of [["create", "/CreateEvent"], ["edit", "/EditEvent?id=saved-event"]]) {
      await open(page, url, name === "edit" ? { event: savedEvent } : {});
      await expect(tab(page, "sharing")).toBeVisible();
      for (const id of ["details", "location"]) {
        await tab(page, id).click();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${name} ${id}`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `/tmp/task-6680-${label}-${name}-${id}.png` });
      }
      const box = await page.locator("form").boundingBox();
      frames.push([Math.round(box.x), Math.round(box.width)]);
    }
    expect(frames[0]).toEqual(frames[1]);
  });
}

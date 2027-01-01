import { test, expect } from "./helpers/editorFakeGuard.mjs";
import { build } from "esbuild";
import path from "node:path";
import fs from "node:fs";

/*
 * The price in each ticket heading, on the simple and multi-session event
 * editors. Each screen writes its own, so each is checked here. The real pages
 * run with every entity and fetch held in browser memory.
 */
const stubs = {
  "@/api/base44Client": `export const base44 = window.__headings.base44;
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
test.beforeAll(async () => {
  test.setTimeout(120_000);
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "jsx", contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { BrowserRouter } from "react-router-dom";
        import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
        import CreateEvent from "./client/src/pages/CreateEvent.jsx";
        import EditEvent from "./client/src/pages/EditEvent.jsx";
        import CreateComplexEvent from "./client/src/pages/CreateComplexEvent.jsx";
        const pages = { "/CreateEvent": CreateEvent, "/EditEvent": EditEvent, "/CreateComplexEvent": CreateComplexEvent };
        const Editor = pages[window.location.pathname];
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        createRoot(document.getElementById("root")).render(
          <QueryClientProvider client={client}><BrowserRouter><Editor /></BrowserRouter></QueryClientProvider>);
      `,
    },
    bundle: true, write: false, outfile: "ticket-headings.js", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"', "import.meta.env.DEV": "false" },
    plugins: [{
      name: "heading-fixture",
      setup(api) {
        api.onResolve({ filter: /^@\// }, args => stubs[args.path]
          ? { path: args.path, namespace: "headings" }
          : { path: resolveSource(path.resolve("client/src", args.path.slice(2))) });
        api.onResolve({ filter: /^@shared\// }, args => ({ path: resolveSource(path.resolve("shared", args.path.slice(8))) }));
        api.onLoad({ filter: /.*/, namespace: "headings" }, args => ({ contents: stubs[args.path], loader: "jsx", resolveDir: process.cwd() }));
        api.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "css" }));
      },
    }],
  });
  script = bundle.outputFiles.find(file => file.path.endsWith(".js")).text;
});

const ORIGIN = "http://ticket-headings.test";

async function open(page, url, { event = null, tickets = [] } = {}) {
  await page.route("**/*", route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: "text/html", body: '<html><body><div id="root"></div></body></html>' })
    : route.abort("blockedbyclient"));
  await page.goto(ORIGIN + url);
  await page.evaluate(({ event, tickets }) => {
    const clone = value => structuredClone(value);
    const empty = async () => [];
    window.__headings = {};
    window.__headings.base44 = window.__guardBase44({
      entities: new Proxy({}, {
        get: (_, name) => ({
          list: name === "ComplexEventTicketClass" ? async () => clone(tickets) : empty,
          listAll: empty, filter: empty,
          get: async () => (name === "Event" || name === "ComplexEvent" ? clone(event) : null),
          create: async body => clone(body), update: async (_id, body) => clone(body), delete: async () => ({}),
        }),
      }),
      functions: { invoke: async () => ({ data: { success: true } }) },
      integrations: { Core: { UploadFile: async () => ({ file_url: "" }) } },
    });
    window.fetch = async input => {
      const url = String(input);
      let body = [];
      if (url.includes("get-current-tenant")) body = { tenant: { slug: "fixture" } };
      else if (url.includes("package-access")) body = { missing: [] };
      else if (url.includes("event-registration-communication")) body = { categories: [], category_ids: [] };
      else if (url.includes("check-event-slug")) body = { available: true };
      else if (url.includes("clash")) body = { hasClashes: false, clashes: [] };
      else if (url.includes("speaker-award-grants")) body = { grants: [] };
      else if (url.includes("event-cpd")) body = { rules: [], badges: [], templates: [] };
      return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    };
    window.__guardFakes();
  }, { event, tickets });
  await page.addScriptTag({ content: script });
}

const ticket = {
  id: "t1", name: "Standard Ticket", price: 50, is_free: false, visibility_mode: "members_only",
  role_ids: [], member_group_ids: [], offer_type: "none", is_unlimited_tickets: true, is_default: true,
};
const savedEvent = {
  id: "saved-event", title: "Saved event", status: "published", event_state: "active",
  start_date: "2099-06-10T09:00:00.000Z", end_date: "2099-06-10T10:00:00.000Z", timezone: "Europe/London",
  is_unlimited_registration: true, capacity_mode: "total",
};

const heading = page => page.locator('[data-testid^="ticket-heading-price-"]');
const freeSwitch = page => page.locator('[data-testid^="switch-free-"], [data-testid^="switch-ticket-free-"], [id^="ticket-free-"]');
const priceInput = page => page.locator('[data-testid^="input-ticket-price-"], [id^="ticket-price-"]');

const simple = {
  tab: "button-tab-tickets",
  // Create starts with its default ticket collapsed; Edit opens the first saved one.
  async newTicket(page) {
    await page.getByRole("tabpanel", { name: "Tickets" }).getByText("Standard Ticket", { exact: true }).click();
  },
  saved: (overrides, group) => ({
    event: { ...savedEvent, ...group, pricing_config: { ticket_classes: [{ ...ticket, ...overrides }] } },
  }),
};
const multiSession = {
  tab: "button-section-tickets",
  newTicket: page => page.getByTestId("button-add-ticket-class").click(),
  saved: (overrides, group) => ({
    event: { ...savedEvent, ...group, pricing_config: {} },
    tickets: [{ ...ticket, ...overrides }],
  }),
};

const GROUP = "group_event=1&group_id=g1";
const screens = [
  { name: "Create Event", url: "/CreateEvent", editor: simple },
  { name: "Edit Event", url: "/EditEvent?id=saved-event", editor: simple, edit: true },
  { name: "Create multi-session event", url: "/CreateComplexEvent", editor: multiSession },
  { name: "Edit multi-session event", url: "/CreateComplexEvent?id=saved-event", editor: multiSession, edit: true },
];

for (const { name, url, editor, edit } of screens) {
  const load = async (page, { target = url, overrides, group } = {}) => {
    await open(page, target, edit ? editor.saved(overrides, group) : {});
    await page.getByTestId(editor.tab).click();
    if (!edit) await editor.newTicket(page);
  };

  test(`${name}: paid ticket heading shows the pound price, and Free once marked free`, async ({ page }) => {
    await load(page);
    if (!edit) await priceInput(page).fill("50");
    await expect(heading(page)).toHaveText("£50");
    await freeSwitch(page).click();
    await expect(freeSwitch(page)).toBeChecked();
    await expect(heading(page)).toHaveText("Free");
  });

  if (edit) {
    // A stored price must not leak into the heading of a ticket saved as free.
    // Edit Event reads "free" from a zero price, not the saved flag, and the
    // editors zero the price when a ticket is marked free.
    for (const price of editor === simple ? [0] : [0, 50]) {
      test(`${name}: ticket saved free with price ${price} is headed Free`, async ({ page }) => {
        await load(page, { overrides: { is_free: true, price } });
        await expect(heading(page)).toHaveText("Free");
      });
    }
    // Group events are free whatever was stored, with or without the group in the address.
    for (const [how, target] of [["saved group", url], ["group address", `${url}&${GROUP}`]]) {
      test(`${name}: group event (${how}) heads a priced ticket Free`, async ({ page }) => {
        await load(page, { target, group: { member_group_id: "g1" } });
        await expect(heading(page)).toHaveText("Free");
      });
    }
  } else if (editor === multiSession) {
    // No ticket can be added here, so there is no heading to carry a price.
    test(`${name}: group event offers no ticket, so shows no ticket price`, async ({ page }) => {
      await open(page, `${url}?${GROUP}`);
      await page.getByTestId(editor.tab).click();
      await expect(page.getByText("No ticket classes yet")).toBeVisible();
      await expect(page.getByTestId("button-add-ticket-class")).toHaveCount(0);
      await expect(heading(page)).toHaveCount(0);
    });
  } else {
    test(`${name}: group event ticket is headed Free`, async ({ page }) => {
      await load(page, { target: `${url}?${GROUP}` });
      await expect(heading(page)).toHaveText("Free");
    });
  }
}

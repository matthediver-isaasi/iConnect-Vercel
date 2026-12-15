// Isolated real-component browser coverage. Every API response is a local
// fixture; no tenant session, hosted database, or external network is used.
// Run: node --test tests/event-announcements.browser.test.mjs
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import path from "node:path";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import loadTailwindConfig from "tailwindcss/loadConfig.js";

const origin = "http://localhost:4321";
const EVENT_A = "11111111-1111-4111-8111-111111111111";
const EVENT_B = "22222222-2222-4222-8222-222222222222";
const phone = { width: 390, height: 844 };
let browser;
let script;
let css;

before(async () => {
  const result = await build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter } from 'react-router-dom';
        import EventAnnouncements from './client/src/pages/EventAnnouncements.jsx';
        createRoot(document.getElementById('root')).render(
          <BrowserRouter><EventAnnouncements /></BrowserRouter>
        );
      `,
      resolveDir: process.cwd(),
      loader: "jsx",
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    alias: { "@": path.resolve("client/src") },
    define: { "process.env.NODE_ENV": '"test"', "import.meta.env": "{}" },
  });
  script = result.outputFiles[0].text;
  css = (await postcss([tailwindcss({
    ...loadTailwindConfig(path.resolve("tailwind.config.ts")),
    content: ["client/src/pages/EventAnnouncements.jsx", "client/src/components/ui/*.jsx"],
  })]).process(
    "@tailwind base; @tailwind components; @tailwind utilities; :root { --background: 0 0% 100%; --foreground: 222 47% 11%; --muted: 210 40% 96%; --muted-foreground: 215 16% 47%; --border: 214 32% 91%; --input: 214 32% 91%; --card: 0 0% 100%; --card-foreground: 222 47% 11%; --popover: 0 0% 100%; --popover-foreground: 222 47% 11%; --primary: 222 47% 11%; --primary-foreground: 0 0% 100%; --secondary: 210 40% 96%; --secondary-foreground: 222 47% 11%; --destructive: 0 72% 51%; --ring: 222 47% 11%; }",
    { from: undefined },
  )).css;
  browser = await chromium.launch({
    executablePath: execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
});

after(async () => { await browser?.close(); });

function fixture(overrides = {}) {
  return {
    capabilities: { canSend: true, eventAnnouncementsV1: true, pushRegistrationV1: true },
    events: [
      { id: EVENT_A, title: "Harbour Forum 2026", type: "simple", start_date: "2099-05-18T09:00:00Z", location: "Wellington" },
      { id: EVENT_B, title: "Research Assembly", type: "complex", start_date: "2099-06-02T10:00:00Z", location: "Auckland" },
    ],
    items: [],
    preview: { previewKey: "preview-key-fixture", eligibleDelegates: 42, optedInDevices: 31, expiresAt: new Date(Date.now() + 300000).toISOString() },
    publishFailuresRemaining: 0,
    publishStatus: 201,
    ...overrides,
  };
}

async function mount(t, state, url = `/EventAnnouncements?eventType=simple&eventId=${EVENT_A}`, viewport = phone) {
  const context = await browser.newContext({ viewport });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  const calls = [];
  await page.route("**/*", async route => {
    const request = route.request();
    const u = new URL(request.url());
    if (u.origin !== origin) throw new Error(`Unexpected external request: ${u.href}`);
    if (!u.pathname.startsWith("/api/")) {
      return route.fulfill({ contentType: "text/html", body: "<html><body><div id='root'></div></body></html>" });
    }
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    const action = u.searchParams.get("action") || body?.action;
    calls.push({ method: request.method(), path: u.pathname, action, query: Object.fromEntries(u.searchParams), body });
    if (u.pathname !== "/api/event-announcements") {
      return route.fulfill({ status: 404, json: { error: "Unexpected fixture endpoint" } });
    }
    if (request.method() === "GET") {
      if (action === "capabilities") return route.fulfill({ json: { data: state.capabilities } });
      if (action === "events") return route.fulfill({ json: { data: { events: state.events } } });
      if (action === "history") return route.fulfill({ json: { data: { items: state.items } } });
    }
    if (request.method() === "POST" && action === "preview") {
      if (state.previewHandler) return state.previewHandler(route, body);
      if (state.previewStatus) return route.fulfill({ status: state.previewStatus, json: { error: "Audience temporarily unavailable" } });
      return route.fulfill({ json: { data: state.preview } });
    }
    if (request.method() === "POST" && action === "publish") {
      if (state.publishFailuresRemaining > 0) {
        state.publishFailuresRemaining -= 1;
        return route.fulfill({ status: 503, json: { error: "Fixture network uncertainty", code: "TEMPORARY_FAILURE" } });
      }
      if (state.publishStatus !== 201) {
        return route.fulfill({ status: state.publishStatus, json: { error: "Fixture rejected publication" } });
      }
      state.items = [{
        id: "announcement-fixture",
        title: body.title,
        body: body.body,
        publishedAt: "2099-05-18T08:00:00Z",
        counts: state.capabilities.pushRegistrationV1
          ? { eligibleDelegates: 42, optedInDevices: 31, queued: 31, accepted: 29, failed: 2, cancelled: 1, read: 4, unknown: 0 }
          : { eligibleDelegates: state.preview.eligibleDelegates, optedInDevices: 0, queued: 0, accepted: 0, failed: 0, read: 0, unknown: 0 },
      }];
      return route.fulfill({ status: 201, json: { data: { announcementId: "announcement-fixture", counts: state.items[0].counts, replayed: false } } });
    }
    throw new Error(`Unexpected API fixture request: ${request.method()} ${u.href}`);
  });
  await page.goto(`${origin}${url}`);
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ content: script });
  await page.getByRole("heading", { name: "Announcements" }).waitFor();
  return { page, calls, context };
}

test("preview gates deliberate send; history separates inbox delegates from opted-in devices and provider states", async t => {
  const state = fixture();
  const { page, calls } = await mount(t, state);
  await page.getByLabel("Title", { exact: true }).fill("Room change");
  await page.getByLabel("Message", { exact: true }).fill("The afternoon session is now in Kauri Hall.");
  assert.equal(await page.getByRole("button", { name: "Send announcement" }).count(), 0);
  assert.equal(calls.some(call => call.action === "publish"), false);

  await page.getByLabel("Event", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Preview audience" }).click();
  await page.getByText("Audience preview").waitFor();
  assert.equal(await page.getByText("42", { exact: true }).count(), 1);
  assert.equal(await page.getByText("31", { exact: true }).count(), 1);
  const send = page.getByRole("button", { name: "Send announcement" });
  await send.waitFor();
  assert.equal(await send.isDisabled(), true, "review checkbox should be required");
  await page.getByLabel(/I reviewed the event/).check();
  await send.click();
  await page.getByText(/Published to eligible event inboxes/).waitFor();
  assert.equal(calls.filter(call => call.action === "publish").length, 1);
  assert.equal(await page.getByText("Push accepted", { exact: true }).count(), 1);
  assert.equal(await page.getByText("Cancelled", { exact: true }).count(), 1);
  assert.match(await page.getByText(/Push provider acceptance is not delivery/).innerText(), /failed counts may overlap accepted/);
  assert.match(await page.getByText(/Published to eligible event inboxes/).innerText(), /Provider acceptance, delivery and read status are separate/);
});

test("uncertain publish retries the exact stable publication id, message, and preview key; event switch stays locked", async t => {
  const state = fixture({ publishFailuresRemaining: 1 });
  const { page, calls } = await mount(t, state);
  await page.getByLabel("Title", { exact: true }).fill("Gate update");
  await page.getByLabel("Message", { exact: true }).fill("Please use the north entrance.");
  await page.getByRole("button", { name: "Preview audience" }).click();
  await page.getByLabel(/I reviewed the event/).check();
  await page.getByRole("button", { name: "Send announcement" }).click();
  await page.getByRole("button", { name: "Retry exact attempt" }).waitFor();
  assert.equal(await page.getByLabel("Title", { exact: true }).isDisabled(), true);
  assert.equal(await page.getByLabel("Event", { exact: true }).isDisabled(), true);
  state.events = [state.events[1]];
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByLabel("Event", { exact: true }).waitFor();
  assert.equal(await page.getByLabel("Event", { exact: true }).inputValue(), `simple:${EVENT_A}`);
  assert.equal(await page.getByRole("button", { name: "Retry exact attempt" }).count(), 1);
  await page.getByRole("button", { name: "Retry exact attempt" }).click();
  await page.getByText(/Published to eligible event inboxes/).waitFor();
  const publishes = calls.filter(call => call.action === "publish").map(call => call.body);
  assert.equal(publishes.length, 2);
  assert.equal(publishes[0].publicationId, publishes[1].publicationId);
  assert.equal(publishes[0].previewKey, publishes[1].previewKey);
  assert.equal(publishes[0].title, publishes[1].title);
  assert.equal(publishes[0].body, publishes[1].body);
  assert.match(publishes[0].publicationId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
});

test("390px layout fits viewport and captures only local fixture content", async t => {
  const { page } = await mount(t, fixture());
  await page.getByLabel("Title", { exact: true }).fill("Mobile check");
  const dimensions = await page.evaluate(() => ({
    width: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
  }));
  assert.equal(dimensions.width, 390);
  assert.ok(dimensions.documentWidth <= dimensions.width, `document overflowed: ${JSON.stringify(dimensions)}`);
  assert.ok(dimensions.bodyWidth <= dimensions.width, `body overflowed: ${JSON.stringify(dimensions)}`);
  await page.screenshot({ path: "/tmp/event-announcements-390.png", fullPage: true });
});

test("dedicated send permission denied gate", async t => {
  const state = fixture({ capabilities: { canSend: false, eventAnnouncementsV1: true, pushRegistrationV1: true } });
  const { page, calls } = await mount(t, state);
  await page.getByRole("alert").getByText(/Dedicated event-announcement sending permission is required/).waitFor();
  assert.equal(calls.some(call => call.action === "events"), false);
  assert.equal(await page.getByRole("button", { name: "Send announcement" }).count(), 0);
});

test("unsupported event announcement capability gate", async t => {
  const state = fixture({ capabilities: { canSend: true, eventAnnouncementsV1: false, pushRegistrationV1: true } });
  const { page, calls } = await mount(t, state);
  await page.getByRole("alert").getByText(/Event announcements are not enabled/).waitFor();
  assert.equal(calls.some(call => call.action === "events"), false);
  assert.equal(await page.getByRole("button", { name: "Send announcement" }).count(), 0);
});

async function compose(page) {
  await page.getByLabel("Title", { exact: true }).fill("Room update");
  await page.getByLabel("Message", { exact: true }).fill("Please use the main entrance.");
}

test("simple and complex confirmed audiences can publish inbox-only without device configuration", async t => {
  for (const [type, id] of [["simple", EVENT_A], ["complex", EVENT_B]]) {
    const state = fixture({ capabilities: { canSend: true, eventAnnouncementsV1: true, pushRegistrationV1: false },
      preview: { ...fixture().preview, previewKey: "inbox-only", eligibleDelegates: 12, optedInDevices: 0 } });
    const { page, calls } = await mount(t, state, `/EventAnnouncements?eventType=${type}&eventId=${id}`);
    await compose(page);
    await page.getByRole("button", { name: "Preview audience" }).click();
    await page.getByText("12", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Send announcement" }).isDisabled(), true);
    await page.getByLabel(/I reviewed the event/).check();
    await page.getByRole("button", { name: "Send announcement" }).click();
    await page.getByText(/Published to eligible event inboxes. No push notifications were queued/).waitFor();
    assert.equal(calls.find(c => c.action === "preview").body.eventId, id);
    assert.equal(calls.find(c => c.action === "publish").body.eventType, type);
    assert.equal(await page.getByText(/device notifications queued/).count(), 0);
  }
});

test("true zero explains confirmed attendee ownership without substituting registrants or devices", async t => {
  const state = fixture({ preview: { ...fixture().preview, previewKey: "empty", eligibleDelegates: 0, optedInDevices: 0 } });
  const { page } = await mount(t, state);
  await compose(page);
  await page.getByRole("button", { name: "Preview audience" }).click();
  await page.getByText(/No eligible delegates were found/).waitFor();
  assert.match(await page.getByText("Eligible delegates", { exact: true }).locator("..").innerText(), /^0\n/);
  assert.match(await page.getByText("Opted-in devices", { exact: true }).locator("..").innerText(), /^0\n/);
});

test("malformed and unavailable previews fail visibly and can be retried without a successful zero", async t => {
  const state = fixture();
  const { page, calls } = await mount(t, state);
  await compose(page);
  for (const preview of [
    { previewKey: "bad" },
    { ...fixture().preview, eligibleDelegates: -1 },
    { ...fixture().preview, optedInDevices: "0" },
    { ...fixture().preview, expiresAt: "invalid" },
    { ...fixture().preview, expiresAt: "2000-01-01" },
  ]) {
    state.preview = preview;
    await page.getByRole("button", { name: "Preview audience" }).click();
    await page.getByRole("alert").getByText(/incomplete or expired/).waitFor();
    assert.equal(await page.getByText("Audience preview", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Send announcement" }).count(), 0);
  }
  state.previewStatus = 503;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByRole("alert").getByText(/Audience temporarily unavailable/).waitFor();
  state.previewStatus = 0; state.preview = fixture().preview;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByText("Audience preview", { exact: true }).waitFor();
  assert.equal(calls.some(c => c.action === "publish"), false);
});

test("a delayed preview cannot restore counts after switching events, even back to the same event", async t => {
  let release, started;
  const pending = new Promise(resolve => { started = resolve; });
  const state = fixture({ previewHandler: async route => {
    started();
    await new Promise(resolve => { release = resolve; });
    await route.fulfill({ json: { data: fixture().preview } });
  } });
  const { page } = await mount(t, state);
  await compose(page);
  await page.getByRole("button", { name: "Preview audience" }).click();
  await pending;
  await page.getByLabel("Event", { exact: true }).selectOption(`complex:${EVENT_B}`);
  await page.getByLabel("Event", { exact: true }).selectOption(`simple:${EVENT_A}`);
  release();
  await page.getByRole("button", { name: "Preview audience" }).waitFor();
  await page.waitForTimeout(150);
  assert.equal(await page.getByText("Audience preview", { exact: true }).count(), 0);
  assert.equal(await page.getByText("42", { exact: true }).count(), 0);
});

test("expiry removes send authority and permission revocation denies publication", async t => {
  const state = fixture();
  const { page, calls } = await mount(t, state);
  await compose(page);
  state.preview.expiresAt = new Date(Date.now() + 2000).toISOString();
  await page.getByRole("button", { name: "Preview audience" }).click();
  await page.getByLabel(/I reviewed the event/).check();
  await page.getByText(/The audience preview expired/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Send announcement" }).count(), 0);
  state.preview.expiresAt = fixture().preview.expiresAt;
  await page.getByRole("button", { name: "Preview audience" }).click();
  await page.getByLabel(/I reviewed the event/).check();
  state.publishStatus = 403;
  await page.getByRole("button", { name: "Send announcement" }).click();
  await page.getByRole("alert").getByText(/Dedicated event-announcement sending permission/).waitFor();
  assert.equal(calls.filter(c => c.action === "publish").length, 1);
});

import assert from "node:assert/strict";
import { after, test } from "node:test";
import Module from "node:module";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://tenant.example.test/" });
for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "Event", "MouseEvent"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import("react")).default;
const { act } = React;
const { createRoot } = await import("react-dom/client");
after(() => dom.window.close());

const bundle = await build({
  entryPoints: ["client/src/components/events/AttendeeBadgeTools.jsx"],
  bundle: true, write: false, packages: "external", platform: "node", format: "cjs", jsx: "automatic",
  plugins: [{
    name: "badge-tools-fixture",
    setup(builder) {
      builder.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: args.path, external: true }));
      builder.onResolve({ filter: /^@\// }, args => ({ path: args.path, namespace: "fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        if (args.path === "@/lib/queryClient") return { contents: `
          export const apiRequest = (...args) => globalThis.badgeFixture.request(...args);
        ` };
        if (args.path === "@/lib/printStations") return { contents: `
          export const checkinPrintApi = { job: async id => ({ id, status: "DONE" }) };
          export const isJobPending = () => false;
          export const normalizePrintJob = job => job;
        ` };
        if (args.path.startsWith("@/components/ui/")) {
          const name = args.path.split("/").at(-1);
          if (name === "dialog") return { contents: `
            import React from "react";
            export const Dialog = ({open, children}) => open ? React.createElement(React.Fragment, null, children) : null;
            export const DialogContent = ({children}) => React.createElement("div", null, children);
            export const DialogDescription = ({children}) => React.createElement("p", null, children);
            export const DialogFooter = ({children}) => React.createElement("div", null, children);
            export const DialogHeader = ({children}) => React.createElement("div", null, children);
            export const DialogTitle = ({children}) => React.createElement("h2", null, children);
          ` };
          if (name === "button") return { contents: `import React from "react"; export const Button = ({children, ...props}) => React.createElement("button", props, children);` };
          if (name === "input") return { contents: `import React from "react"; export const Input = props => React.createElement("input", props);` };
          if (name === "label") return { contents: `import React from "react"; export const Label = ({children, ...props}) => React.createElement("label", props, children);` };
          if (name === "badge") return { contents: `import React from "react"; export const Badge = ({children, ...props}) => React.createElement("span", props, children);` };
          if (name === "card") return { contents: `import React from "react"; export const Card = ({children, ...props}) => React.createElement("section", props, children); export const CardContent = ({children}) => React.createElement("div", null, children); export const CardHeader = ({children}) => React.createElement("header", null, children); export const CardTitle = ({children}) => React.createElement("h2", null, children);` };
        }
        if (args.path === "lucide-react") return { contents: `
          import React from "react";
          const Icon = props => React.createElement("span", props);
          export const AlertCircle=Icon, Clock3=Icon, FilePlus2=Icon, Loader2=Icon, Pencil=Icon, Printer=Icon, RotateCcw=Icon, Save=Icon, ShieldCheck=Icon, Eye=Icon;
        `, resolveDir: process.cwd() };
        return { errors: [{ text: `Unexpected fixture import: ${args.path}` }] };
      });
    },
  }],
});
const compiled = new Module(`${process.cwd()}/attendee-badge-tools-fixture.cjs`);
compiled.filename = `${process.cwd()}/attendee-badge-tools-fixture.cjs`;
compiled.paths = Module._nodeModulePaths(process.cwd());
compiled._compile(bundle.outputFiles[0].text, compiled.filename);
const { AttendeeBadgeEditor, ManualBadgeManager } = compiled.exports;

const original = {
  kind: "booking", id: "booking-1", version: "v-7", fields: {
    first_name: "Ada", last_name: "Lovelace", job_title: "Analyst", organisation: "Engine House",
  }, editable: { first_name: true, last_name: true, job_title: true, organisation: true },
  crm: { state: "linked", syncAllowed: true },
};
async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(AttendeeBadgeEditor, {
    open: true, onOpenChange() {}, tenantId: "tenant-1", eventId: "event-1", eventType: "simple",
    attendee: { bookingId: "booking-1" }, stationId: "station-1", stations: [{ id: "station-1", name: "Desk" }],
  })));
  await act(async () => new Promise(resolve => setTimeout(resolve, 0)));
  return { host, cleanup: async () => { await act(async () => root.unmount()); host.remove(); } };
}
async function mountManual() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(ManualBadgeManager, {
    tenantId: "tenant-1", eventId: "event-1", eventType: "simple",
    stations: [{ id: "station-1", name: "Registration desk" }], defaultStationId: "station-1",
  })));
  return { host, cleanup: async () => { await act(async () => root.unmount()); host.remove(); } };
}
const click = async (host, selector) => act(async () => host.querySelector(selector).click());
const setInput = async (input, value) => act(async () => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(input, value);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  input.dispatchEvent(new window.Event("change", { bubbles: true }));
});
const settle = async () => act(async () => new Promise(resolve => setTimeout(resolve, 0)));

test("attendee correction submits only changed editable fields with opaque version and UUID", async () => {
  const calls = [];
  let detailReads = 0;
  globalThis.badgeFixture = { request: async (method, url, body) => {
    calls.push({ method, url, body });
    if (method === "GET") {
      detailReads++;
      return { data: detailReads === 1 ? original : { ...original, version: "v-8", fields: { ...original.fields, organisation: "" } } };
    }
    return { data: { badge: { ...original, version: "v-8", fields: { ...original.fields, organisation: "" } }, print: { outcome: "not_requested" } } };
  } };
  const { host, cleanup } = await mount();
  try {
    assert.equal(host.querySelector('[data-testid="badge-field-first_name"]').value, "Ada");
    const organisation = host.querySelector('[data-testid="badge-field-organisation"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(organisation, "");
      organisation.dispatchEvent(new window.Event("input", { bubbles: true }));
      organisation.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await act(async () => host.querySelector('[data-testid="button-save-attendee"]').click());
    const submitted = calls.find(call => call.method === "POST").body;
    assert.equal(submitted.action, "badge-save");
    assert.equal(submitted.version, "v-7");
    assert.deepEqual(submitted.fields, { organisation: "" });
    assert.match(submitted.requestId, /^[0-9a-f-]{36}$/i);
    assert.equal("token" in submitted, false);
    assert.equal(host.querySelector('[data-testid="badge-field-organisation"]').value, "");
    assert.equal(detailReads, 2);
  } finally { await cleanup(); }
});

test("Save and Reprint links the chosen station while reporting saved-but-print-failed separately", async () => {
  const calls = [];
  let detailReads = 0;
  globalThis.badgeFixture = { request: async (method, url, body) => {
    calls.push({ method, url, body });
    if (method === "GET") {
      detailReads++;
      return { data: detailReads === 1 ? original : { ...original, version: "v-8", fields: { ...original.fields, job_title: "Director" } } };
    }
    return { data: { badge: { ...original, version: "v-8", fields: { ...original.fields, job_title: "Director" } },
      print: { outcome: "error", message: "Station is offline" } } };
  } };
  const { host, cleanup } = await mount();
  try {
    const title = host.querySelector('[data-testid="badge-field-job_title"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(title, "Director");
      title.dispatchEvent(new window.Event("input", { bubbles: true }));
      title.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
    await act(async () => host.querySelector('[data-testid="button-save-reprint-attendee"]').click());
    const submitted = calls.find(call => call.method === "POST").body;
    assert.equal(submitted.printAfterSave, true);
    assert.equal(submitted.printStationId, "station-1");
    assert.deepEqual(submitted.fields, { job_title: "Director" });
    assert.match(host.textContent, /Changes saved\. Badge was not queued: Station is offline/);
    assert.equal(host.querySelector('[data-testid="badge-field-job_title"]').value, "Director");
    assert.equal(detailReads, 2);
  } finally { await cleanup(); }
});

test("version conflict exposes Reload latest and reinitializes the form from the updated version", async () => {
  const calls = [];
  let reads = 0;
  globalThis.badgeFixture = { request: async (method, url, body) => {
    calls.push({ method, url, body });
    if (method === "GET") {
      reads++;
      return { data: reads === 1 ? original : { ...original, version: "v-9", fields: { ...original.fields, job_title: "Principal" } } };
    }
    throw Object.assign(new Error("Conflict"), { status: 409, code: "BADGE_VERSION_CONFLICT" });
  } };
  const { host, cleanup } = await mount();
  try {
    await setInput(host.querySelector('[data-testid="badge-field-job_title"]'), "Director");
    await click(host, '[data-testid="button-save-attendee"]');
    assert.ok(host.querySelector('[data-testid="button-reload-latest-attendee"]'));
    assert.match(host.textContent, /Reload the latest version/);
    await click(host, '[data-testid="button-reload-latest-attendee"]');
    await settle();
    assert.equal(host.querySelector('[data-testid="badge-field-job_title"]').value, "Principal");
    assert.equal(host.querySelector('[data-testid="button-reload-latest-attendee"]'), null);
    assert.equal(reads, 2);
  } finally { await cleanup(); }
});

test("manual badge create recovers a 5xx with the identical body, then lists, edits, previews and prints without admission actions", async () => {
  const calls = [];
  let createAttempts = 0;
  let savedBadge = null;
  let historyReads = 0;
  const created = {
    kind: "manual_badge", id: "manual-1", version: "manual-v1",
    fields: { first_name: "Rae", last_name: "Chen", job_title: "", organisation: "Studio North" },
    editable: { first_name: true, last_name: true, job_title: true, organisation: true, "registration.designation": false },
    createdAt: "2027-04-02T09:00:00.000Z", createdBy: "N. Ellis",
    crm: { state: "none", syncAllowed: false },
  };
  globalThis.badgeFixture = { request: async (method, url, body) => {
    calls.push({ method, url, body });
    const action = method === "GET" ? new URL(url, "https://tenant.example.test").searchParams.get("action") : body.action;
    if (action === "badge-manual-list") return { data: { badges: savedBadge ? [savedBadge] : [], nextBefore: null } };
    if (action === "badge-form") return { data: {
      template: { id: "template-1", name: "Conference badge", version: "v3" },
      notes: ["No admission QR code."],
      fields: [
        { key: "first_name", label: "First name", editable: true, required: true },
        { key: "last_name", label: "Last name", editable: true, required: false },
        { key: "organisation", label: "Organisation", editable: true, required: false },
        { key: "registration.designation", label: "Designation", editable: false, required: false },
      ],
    } };
    if (action === "badge-manual-create") {
      createAttempts++;
      if (createAttempts === 1) throw Object.assign(new Error("Gateway timed out"), { status: 503 });
      if (createAttempts === 2) throw new Error("Network connection lost");
      savedBadge = created;
      return { data: { badge: created, requestId: body.requestId, print: { outcome: "not_requested" } } };
    }
    if (action === "badge-details") return { data: savedBadge || created };
    if (action === "badge-history") {
      historyReads++;
      const params = new URL(url, "https://tenant.example.test").searchParams;
      if (params.has("before")) return { data: { entries: [{ id: "audit-2", action: "amended", actor: "N. Ellis", details: { changes: { organisation: { before: "Studio North", after: "Studio East" } } }, created_at: "2027-04-02T10:00:00Z" }], jobs: [], nextBefore: null, nextJobBefore: "job-1" } };
      if (params.has("jobBefore")) return { data: { entries: [], jobs: [{ id: "job-2", status: "DONE" }], nextBefore: "audit-1", nextJobBefore: null } };
      return { data: {
        entries: [{ id: "audit-1", action: "created", actor: "N. Ellis", details: { fields: { first_name: "Rae" } }, created_at: created.createdAt }],
        jobs: [{ id: "job-1", status: "DONE", createdAt: created.createdAt }],
        nextBefore: "audit-1", nextJobBefore: "job-1",
      } };
    }
    if (action === "badge-save") {
      savedBadge = { ...created, version: "manual-v2", fields: { ...created.fields, organisation: body.fields.organisation } };
      return { data: { badge: savedBadge, requestId: body.requestId, print: { outcome: "not_requested" } } };
    }
    if (action === "badge-preview") return { data: {
      previewKey: "receipt-1", expiresAt: "2027-04-02T10:05:00Z",
      badge: { imageDataUrl: "data:image/png;base64,AA==", printerOutputImageDataUrl: null, widthMm: 90, heightMm: 55, outputMode: "complete" },
      existingJob: null,
    } };
    if (action === "badge-print") return { data: { job: { id: "job-new", status: "QUEUED" }, created: true } };
    throw new Error(`Unexpected action: ${action}`);
  } };
  const { host, cleanup } = await mountManual();
  try {
    await click(host, '[data-testid="button-manual-badges"]');
    await settle();
    await click(host, '[data-testid="button-create-manual-badge"]');
    await settle();
    await setInput(host.querySelector('[data-testid="manual-field-first_name"]'), "Rae");
    await setInput(host.querySelector('[data-testid="manual-field-last_name"]'), "Chen");
    await setInput(host.querySelector('[data-testid="manual-field-organisation"]'), "Studio North");
    assert.equal(host.querySelector('[data-testid="manual-field-registration.designation"]').readOnly, true);
    await click(host, '[data-testid="button-save-manual-badge"]');
    await settle();
    assert.match(host.textContent, /uncertain/i);
    assert.ok(host.querySelector('[data-testid="button-retry-manual-request"]'));
    await click(host, '[data-testid="button-save-manual-badge"]');
    assert.equal(createAttempts, 1, "a fresh mutation is blocked while the original outcome is uncertain");
    await click(host, '[data-testid="button-retry-manual-request"]');
    await settle();
    assert.equal(createAttempts, 2);
    assert.ok(host.querySelector('[data-testid="button-retry-manual-request"]'));
    await click(host, '[data-testid="button-retry-manual-request"]');
    await settle();
    const creates = calls.filter(call => call.body?.action === "badge-manual-create");
    assert.equal(creates.length, 3);
    assert.deepEqual(creates[0].body, creates[1].body);
    assert.deepEqual(creates[1].body, creates[2].body);
    assert.match(creates[0].body.requestId, /^[0-9a-f-]{36}$/i);
    assert.equal(creates[0].body.printStationId, "station-1");
    assert.equal("token" in creates[0].body, false);
    assert.equal("registration.designation" in creates[0].body.fields, false);
    assert.match(host.textContent, /Created by N\. Ellis/);
    assert.match(host.textContent, /First name/);
    assert.match(host.textContent, /Rae/);
    await click(host, '[data-testid="button-load-more-history"]');
    await settle();
    assert.match(host.textContent, /Studio North/);
    assert.match(host.textContent, /Studio East/);
    const entryPage = calls.find(call => call.method === "GET" && new URL(call.url, "https://tenant.example.test").searchParams.has("before"));
    assert.equal(new URL(entryPage.url, "https://tenant.example.test").searchParams.get("before"), "audit-1");
    await click(host, '[data-testid="button-load-more-print-jobs"]');
    await settle();
    const jobPage = calls.find(call => call.method === "GET" && new URL(call.url, "https://tenant.example.test").searchParams.has("jobBefore"));
    assert.equal(new URL(jobPage.url, "https://tenant.example.test").searchParams.get("jobBefore"), "job-1");
    await click(host, '[data-testid="button-edit-manual-badge"]');
    await setInput(host.querySelector('[data-testid="manual-field-organisation"]'), "Studio East");
    await click(host, '[data-testid="button-save-manual-badge"]');
    await settle();
    const edit = calls.find(call => call.body?.action === "badge-save");
    assert.equal(edit.body.kind, "manual_badge");
    assert.equal(edit.body.id, "manual-1");
    assert.deepEqual(edit.body.fields, { organisation: "Studio East" });
    await click(host, '[data-testid="button-manual-back"]');
    await settle();
    assert.match(host.textContent, /Studio East/);
    await click(host, '[data-testid="button-open-manual-manual-1"]');
    await settle();
    await click(host, '[data-testid="button-preview-manual-current"]');
    await settle();
    assert.match(host.textContent, /Preview only — nothing has been queued/);
    await click(host, '[data-testid="button-confirm-manual-print"]');
    await settle();
    const print = calls.find(call => call.body?.action === "badge-print");
    assert.equal(print.body.previewKey, "receipt-1");
    assert.equal(print.body.mode, "current");
    assert.equal(print.body.printStationId, "station-1");
    assert.equal("token" in print.body, false);
    assert.equal(historyReads >= 2, true);
    assert.equal(calls.some(call => ["mark", "undo"].includes(call.body?.action)), false);
    assert.equal(calls.every(call => !call.body || !("token" in call.body)), true);
  } finally { await cleanup(); }
});

import test, { after } from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import { JSDOM } from "jsdom";
import { bundleBookingUi } from "../../../../tests/fixtures/bookingProgrammeBundle.mjs";
import { programmeTables, programmeDb, booking, tenant } from "../../../../tests/fixtures/bookingProgramme.mjs";
import { resolveBookingSessions } from "../../../../api/_lib/complexTicketScope.js";
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://fixture.example.invalid/Bookings" });
for (const key of ["window", "document", "navigator", "HTMLElement", "Node", "Event", "MouseEvent", "MutationObserver", "DocumentFragment", "getComputedStyle"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? dom.window : dom.window[key] });
}
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import("react")).default;
const { createRoot } = await import("react-dom/client");
const { act } = React;
const bundle = await bundleBookingUi();
const compiled = new Module(`${process.cwd()}/booking-programme-ui-fixture.cjs`);
compiled.paths = Module._nodeModulePaths(process.cwd());
compiled._compile(bundle.outputFiles[0].text, compiled.filename = `${process.cwd()}/booking-programme-ui-fixture.cjs`);
const Programme = compiled.exports.default;
after(() => dom.window.close());
async function mount(extra = {}) {
  const tables = programmeTables(), bookings = [booking("a-tue"), booking("b")];
  const scoped = await resolveBookingSessions(programmeDb(tables), tenant, bookings, { programme: true });
  const props = { event: tables.complex_event[0], bookings: bookings.map(b => ({ ...b, _sessions: scoped.sessions[b.id], _programme: scoped.programmes[b.id] })), ...extra };
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(Programme, props)));
  return { host, props, render: async changes => act(async () => root.render(React.createElement(Programme, { ...props, ...changes }))),
    close: async () => { await act(async () => root.unmount()); host.remove(); } };
}
test("mounted timetable uses actual projected columns, combined wording, local times and PDF button", async () => {
  const view = await mount();
  try {
    assert.match(view.host.textContent, /Combined ticket programme/);
    assert.match(view.host.textContent, /Each attendee can access only/);
    assert.equal(view.host.querySelector('[data-testid="track-header-hidden"]'), null);
    assert.equal(view.host.querySelectorAll('[data-testid="session-card-shared"]').length, 2);
    assert.equal(view.host.querySelectorAll('[data-testid^="track-header-"]').length, 2);
    assert.match(view.host.textContent, /Tuesday, May 12, 2026/);
    assert.match(view.host.textContent, /12:30 AM/);
    assert.ok(view.host.querySelector('[data-testid="button-download-schedule-pdf"]'));
    assert.ok(view.host.querySelector('[role="region"][tabindex="0"]'));
    assert.equal(view.host.querySelector('[data-testid^="button-see-tickets-"]'), null);
  } finally { await view.close(); }
});
test("all-days tickets keep untimed sessions visible alongside the timetable and the PDF inputs", async () => {
  const tables = programmeTables(), bookings = [booking("a")];
  const scoped = await resolveBookingSessions(programmeDb(tables), tenant, bookings, { programme: true });
  const view = await mount({ bookings: bookings.map(b => ({ ...b, _sessions: scoped.sessions[b.id], _programme: scoped.programmes[b.id] })) });
  try {
    assert.match(view.host.textContent, /Time to be confirmed/);
    assert.match(view.host.textContent, /Unscheduled Research/);
    assert.equal(view.host.querySelectorAll('[data-testid^="schedule-day-"]').length > 0, true);
    assert.equal(view.host.querySelector('[data-testid="schedule-day-toggle-0"]').getAttribute("aria-expanded"), "false");
    await act(async () => view.host.querySelector('[data-testid="schedule-day-toggle-0"]').click());
    assert.equal(view.host.querySelector('[data-testid="schedule-day-toggle-0"]').getAttribute("aria-expanded"), "true");
    assert.match(view.host.textContent, /Unscheduled Research/);
  } finally { await view.close(); }
});
test("loading, failed scope, empty scope and cancelled scope are distinct; retry never fetches public programme", async () => {
  let retries = 0;
  const view = await mount({ loading: true, onRetry: () => retries++ });
  try {
    assert.match(view.host.querySelector('[role="status"]').textContent, /Loading ticket programme/);
    await view.render({ loading: false, failed: true, onRetry: () => retries++ });
    assert.match(view.host.querySelector('[role="alert"]').textContent, /could not be loaded completely/);
    await act(async () => view.host.querySelector("button").click());
    assert.equal(retries, 1);
    assert.equal(view.host.querySelector('[data-testid="button-download-schedule-pdf"]'), null);
    await view.render({ loading: false, bookings: [{ ...view.props.bookings[0], _sessions: [] }] });
    assert.match(view.host.textContent, /No sessions are currently available/);
    assert.equal(view.host.querySelector('[role="alert"]'), null);
    await view.render({ loading: false, bookings: view.props.bookings.map(b => ({ ...b, status: "cancelled" })) });
    assert.match(view.host.textContent, /cancelled tickets/);
    await view.render({ loading: false, bookings: [{ ...view.props.bookings[0], _programme: { status: "error" } }] });
    assert.ok(view.host.querySelector('[role="alert"]'));
  } finally { await view.close(); }
});

test("duplicate names are rendered as separate canonical columns; a single ticket cannot add its namesake", async () => {
  const tables = programmeTables(), bookings = [booking("a-tue"), booking("duplicate")];
  const scoped = await resolveBookingSessions(programmeDb(tables), tenant, bookings, { programme: true });
  const rows = bookings.map(b => ({ ...b, _sessions: scoped.sessions[b.id], _programme: scoped.programmes[b.id] }));
  const view = await mount({ bookings: rows });
  try {
    assert.equal(view.host.querySelector('[data-testid="track-header-a"]').textContent, "Research");
    assert.equal(view.host.querySelector('[data-testid="track-header-duplicate"]').textContent, "Research");
    assert.equal(view.host.querySelectorAll('[data-testid="session-card-duplicate"]').length, 1);
    await view.render({ bookings: [rows[0]] });
    assert.equal(view.host.querySelector('[data-testid="track-header-duplicate"]'), null);
    assert.equal(view.host.querySelector('[data-testid="session-card-duplicate"]'), null);
  } finally { await view.close(); }
});

test("a programme containing only untimed sessions stays visible and downloadable", async () => {
  const view = await mount({ bookings: [{ ...booking("a"), _sessions: [
    { id: "untimed", title: "Unscheduled only", start_time: null, display_track_ids: ["a"] },
  ], _programme: { status: "ready", timezone: "Europe/London", tracks: [{ id: "a", name: "Research" }] } }] });
  try {
    assert.match(view.host.textContent, /Unscheduled only/);
    assert.match(view.host.textContent, /Time to be confirmed/);
    assert.equal(view.host.querySelector('[data-testid="button-download-schedule-pdf"]').disabled, false);
    assert.equal(view.host.querySelector('[data-testid^="schedule-day-"]'), null);
  } finally { await view.close(); }
});

import test from "node:test";
import assert from "node:assert/strict";
import { resolveBookingSessions } from "./complexTicketScope.js";
import { programmeTables, programmeDb, booking, tenant, eventId } from "../../tests/fixtures/bookingProgramme.mjs";
import { buildBookingProgramme } from "../../client/src/components/booking/bookingProgramme.mjs";
import { buildSchedulePdfModel, renderSchedulePdf } from "../../client/src/components/events/schedulePdf.mjs";
import { jsPDF } from "jspdf";
const load = (bookings, tables = programmeTables(), options) =>
  resolveBookingSessions(programmeDb(tables, options), tenant, bookings, { programme: true });
const cards = (bookings, result) => bookings.map(b => ({ ...b, _sessions: result.sessions[b.id], _programme: result.programmes[b.id] }));

test("tracks AND local days; direct + junction IDs; shared sessions project only purchased columns", async () => {
  const result = await load([booking("a-tue")]);
  assert.deepEqual(result.sessions["a-tue"].map(s => s.id).sort(), ["a-tue", "shared", "junction", "general", "midnight"].sort());
  assert.deepEqual(result.programmes["a-tue"].tracks.map(t => t.id), ["a"]);
  const shared = result.sessions["a-tue"].find(s => s.id === "shared");
  assert.deepEqual(shared.track_ids.sort(), ["a", "b", "hidden"]);
  assert.deepEqual(shared.display_track_ids, ["a"]);
  assert.equal(result.programmes["a-tue"].timezone, "Europe/London");
});

test("combined programmes deduplicate, merge only entitled assignments and ignore cancelled tickets", async () => {
  const bookings = [booking("a"), booking("b"), booking("all", "cancelled", { status: "cancelled" })];
  const model = buildBookingProgramme(cards(bookings, await load(bookings)));
  assert.equal(model.combined, true);
  assert.equal(model.incomplete, false);
  assert.deepEqual(model.eventTracks.map(t => t.id), ["b", "a"]);
  assert.equal(model.sessions.filter(s => s.id === "shared").length, 1);
  assert.deepEqual(model.sessions.find(s => s.id === "shared").track_keys.sort(), ["a", "b"]);
  assert.ok(model.sessions.some(s => s.id === "untimed"));
  assert.ok(model.sessions.some(s => s.id === "general" && s.track_keys.length === 0));
  assert.ok(!model.sessions.some(s => ["duplicate", "hidden"].includes(s.id)));
});

test("duplicate track names remain different columns and never widen coverage", async () => {
  const bookings = [booking("a"), booking("duplicate")];
  const model = buildBookingProgramme(cards(bookings, await load(bookings)));
  assert.deepEqual(model.eventTracks.map(t => t.id), ["a", "duplicate"]);
  assert.deepEqual(model.sessions.find(s => s.id === "duplicate").track_keys, ["duplicate"]);
  assert.deepEqual(model.sessions.find(s => s.id === "a-tue").track_keys, ["a"]);
});

test("all-track, day-limited, legacy ticketless, empty scopes, missing and wrong-event tickets", async () => {
  const tables = programmeTables();
  tables.complex_event_ticket_class.push({ id: "wrong-event", tenant_id: tenant, complex_event_id: "other", all_tracks: true });
  const bookings = ["all", "all-tue", "empty", "no-days", "missing", "wrong-event", null].map(id => booking(id));
  const result = await load(bookings, tables);
  assert.equal(result.sessions.all.length, tables.complex_event_session.length);
  assert.equal(result.sessions.legacy.length, tables.complex_event_session.length);
  assert.ok(!result.sessions["all-tue"].some(s => ["a-mon", "untimed"].includes(s.id)));
  for (const key of ["empty", "no-days", "missing", "wrong-event"]) assert.deepEqual(result.sessions[key], []);
  assert.equal(result.programmes.missing.status, "unavailable");
  assert.equal(result.programmes.empty.status, "ready");
});

test("read failures are not authoritative empty programmes, even junction/timezone/track reads", async () => {
  for (const fail of ["complex_event_session", "complex_event_session_track", "complex_event", "complex_event_ticket_class", "complex_event_track"]) {
    await assert.rejects(load([booking("a")], programmeTables(), { fail }), error => /scope|Read failed/.test(error.message));
  }
  const good = buildBookingProgramme([{ ...booking("a"), _sessions: [], _programme: { status: "ready", tracks: [], timezone: "Europe/London" } }]);
  assert.equal(good.incomplete, false);
  assert.equal(buildBookingProgramme([booking("a")]).incomplete, true);
});

test("legacy missing day columns retry without widening track coverage; paged sessions are complete", async () => {
  const tables = programmeTables();
  for (let i = 0; i < 505; i++) tables.complex_event_session.push({
    id: `page-${String(i).padStart(4, "0")}`, tenant_id: tenant, complex_event_id: eventId,
    complex_event_track_id: "a", title: `Paged ${i}`, start_time: "2026-05-12T09:00:00Z",
  });
  const result = await load([booking("a-tue")], tables, { missingDays: true });
  assert.equal(result.sessions["a-tue"].filter(s => s.id.startsWith("page-")).length, 505);
  assert.ok(result.sessions["a-tue"].some(s => s.id === "a-mon"));
  assert.ok(!result.sessions["a-tue"].some(s => s.id === "hidden"));
});

test("tenant isolation prevents foreign sessions/tickets/tracks from expanding a programme", async () => {
  const tables = programmeTables();
  tables.complex_event_session.push({ ...tables.complex_event_session[0], id: "foreign-session", tenant_id: "foreign" });
  tables.complex_event_ticket_class.push({ id: "foreign-ticket", tenant_id: "foreign", complex_event_id: eventId, all_tracks: true });
  const result = await load([booking("a"), booking("foreign-ticket")], tables);
  assert.ok(!result.sessions.a.some(s => s.id === "foreign-session"));
  assert.deepEqual(result.sessions["foreign-ticket"], []);
});

test("PDF uses exactly the combined scoped inputs, IDs, order, colours and event-local dates", async () => {
  const tables = programmeTables(), bookings = [booking("a"), booking("b")];
  const model = buildBookingProgramme(cards(bookings, await load(bookings, tables)));
  const input = { ...model, event: tables.complex_event[0],
    trackColorMap: Object.fromEntries(model.eventTracks.map(t => [t.id, { accent: t.colour }])) };
  const pdf = buildSchedulePdfModel(input);
  assert.deepEqual(pdf.tracks.map(t => t.key), ["b", "a", null]);
  assert.deepEqual(pdf.tracks.map(t => t.color), ["#287048", "#234567", "#64748b"]);
  assert.equal(pdf.days.flatMap(d => d.sessions).length, model.sessions.length);
  const midnight = pdf.days.find(d => d.sessions.some(s => s.title === "Local Tuesday"));
  assert.equal(midnight.label, "Tuesday, 12 May 2026");
  assert.equal(midnight.sessions.find(s => s.title === "Local Tuesday").time, "00:30 - 01:30");
  assert.ok(pdf.days.some(d => d.label === "Date to be confirmed" && d.sessions.some(s => s.title === "Unscheduled Research")));
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const drawn = [], original = doc.text.bind(doc);
  doc.text = (value, ...args) => { drawn.push(value); return original(value, ...args); };
  renderSchedulePdf(doc, pdf);
  assert.doesNotMatch(drawn.join(" "), /Unpurchased|Other Research ticket/);
  for (const s of model.sessions) assert.ok(drawn.includes(s.title), s.title);
});

test("a session with duration but no end time retains its authored layout and PDF duration", async () => {
  const tables = programmeTables(), bookings = [booking("a-tue")];
  Object.assign(tables.complex_event_session.find(s => s.id === "a-tue"), { end_time: null, duration_minutes: 90 });
  const result = await load(bookings, tables);
  assert.equal(result.sessions["a-tue"].find(s => s.id === "a-tue").duration_minutes, 90);
  const model = buildBookingProgramme(cards(bookings, result));
  const pdf = buildSchedulePdfModel({ ...model, event: tables.complex_event[0], trackColorMap: { a: {} } });
  assert.equal(pdf.days[0].sessions.find(s => s.title === "Tuesday Research").time, "10:00 - 11:30");
});

test("grouping never projects another ticket's track onto a day that ticket does not cover", async () => {
  const tables = programmeTables();
  Object.assign(tables.complex_event_ticket_class.find(t => t.id === "b"), { all_days: false, valid_days: ["2026-05-11"] });
  const bookings = [booking("a-tue"), booking("b")];
  const model = buildBookingProgramme(cards(bookings, await load(bookings, tables)));
  assert.deepEqual(model.sessions.find(s => s.id === "shared").track_keys, ["a"]);
  assert.ok(!model.eventTracks.some(t => t.id === "b"));
});

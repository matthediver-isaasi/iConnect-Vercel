import test from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";
import { build } from "esbuild";
import { programmeDb, programmeTables, booking, tenant } from "../../tests/fixtures/bookingProgramme.mjs";
const bundle = await build({
  entryPoints: ["api/complex-event-bookings/index.js"], bundle: true, write: false, platform: "node", format: "cjs",
  plugins: [{ name: "booking-programme-api-boundaries", setup(builder) {
    builder.onResolve({ filter: /\/(?:database|session)\.js$/ }, args => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({
      contents: args.path.endsWith("database.js")
        ? "export const supabase = {from: (...args) => globalThis.bookingApiFixture.db.from(...args)};"
        : "export const getSessionMember = async () => globalThis.bookingApiFixture.member;",
    }));
  } }],
});
const module = new Module(`${process.cwd()}/booking-programme-api-fixture.cjs`);
module._compile(bundle.outputFiles[0].text, module.filename = `${process.cwd()}/booking-programme-api-fixture.cjs`);
const handler = module.exports.default;
async function request(options = {}) {
  const tables = programmeTables();
  tables.complex_event_booking = [
    booking("a-tue", "mine", { xero_invoice_error: "PRIVATE PROVIDER ERROR" }),
    booking("b", "attendee", { member_id: "other", attendee_email: "MEMBER@example.invalid" }),
    booking("all", "foreign-tenant", { tenant_id: "foreign" }),
    booking("all", "foreign-member", { member_id: "other" }),
  ];
  globalThis.bookingApiFixture = { db: programmeDb(tables, options), member: options.unauthenticated ? null
    : { id: "member", tenant_id: tenant, email: "member@example.invalid" } };
  const result = { headers: {}, code: 200 };
  const res = { setHeader(k, v) { result.headers[k] = v; }, status(code) { result.code = code; return this; },
    json(body) { result.body = body; return result; } };
  const original = console.error;
  try { console.error = () => {}; await handler({ method: "GET", headers: {} }, res); }
  finally { console.error = original; }
  return result;
}
test("authenticated bookings stay member/attendee + tenant scoped and include minimal programme metadata", async () => {
  const response = await request();
  assert.equal(response.code, 200);
  assert.match(response.headers["Cache-Control"], /no-store/);
  assert.deepEqual(response.body.bookings.map(b => b.id).sort(), ["attendee", "mine"]);
  assert.equal(response.body.events["programme-event"].timezone, "Europe/London");
  assert.equal(response.body.programmes.mine.status, "ready");
  assert.deepEqual(response.body.programmes.mine.tracks.map(t => t.id), ["a"]);
  assert.doesNotMatch(JSON.stringify(response.body), /PRIVATE PROVIDER ERROR/);
  assert.ok(!response.body.sessions.mine.some(s => ["a-mon", "b-tue", "untimed", "hidden", "duplicate"].includes(s.id)));
});
test("programme read failure is explicit while payment/attendee booking data is retained", async () => {
  const response = await request({ fail: "complex_event_session_track" });
  assert.equal(response.code, 200);
  assert.equal(response.body.bookings.length, 2);
  assert.deepEqual(response.body.sessions, {});
  assert.equal(response.body.programmes.mine.status, "error");
});
test("booking query errors and unauthenticated reads do not return a successful empty list", async () => {
  assert.equal((await request({ unauthenticated: true })).code, 401);
  assert.equal((await request({ fail: "complex_event_booking" })).code, 500);
});

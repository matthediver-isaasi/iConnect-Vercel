import test from "node:test";
import assert from "node:assert/strict";
import { findHandler } from "./vercel-api-adapter";

test("public article password verification resolves as an exact handler", async () => {
  const result = await findHandler("/api/public/article-preview");
  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, {});
});

test("form editor metadata resolves independently of public form reads", async () => {
  const result = await findHandler("/api/forms/8b6f44d3-83f8-449e-9496-b10b1dc28e5f/editor-metadata");
  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, { formId: "8b6f44d3-83f8-449e-9496-b10b1dc28e5f" });
});

test("publication imports resolve to the exact handler rather than a brief-id route", async () => {
  const result = await findHandler("/api/article-briefs/publication-import");
  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, {});
});

test("booking credit reconciliation endpoints are discoverable as distinct exact routes", async () => {
  const admin = await findHandler("/api/reports/reconcile-booking-credits");
  const cron = await findHandler("/api/cron/reconcile-booking-credits");
  assert.equal(typeof admin?.handler, "function");
  assert.equal(typeof cron?.handler, "function");
  assert.deepEqual(admin?.params, {});
  assert.deepEqual(cron?.params, {});
  assert.notEqual(admin?.handler, cron?.handler);
});

test("role settings replacement is registered separately from duplication", async () => {
  const copy = await findHandler("/api/admin/roles/copy-settings");
  const duplicate = await findHandler("/api/admin/roles/duplicate");
  assert.equal(typeof copy?.handler, "function");
  assert.equal(typeof duplicate?.handler, "function");
  assert.notEqual(copy?.handler, duplicate?.handler);
  assert.deepEqual(copy?.params, {});
});

test("catch-all API routes expose Vercel-compatible detail parameters", async () => {
  const result = await findHandler("/api/sales/quotes/quote-id");

  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, { path: "quote-id" });
});

test("catch-all API routes consume all nested action segments", async () => {
  const result = await findHandler("/api/sales/quotes/quote-id/issue");

  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, { path: "quote-id/issue" });
});

test("event click endpoints are discoverable through the Vercel API adapter", async () => {
  const ingestion = await findHandler("/api/public/event-click");
  const counts = await findHandler("/api/admin/events/click-counts");

  assert.equal(typeof ingestion?.handler, "function");
  assert.deepEqual(ingestion?.params, {});
  assert.equal(typeof counts?.handler, "function");
  assert.deepEqual(counts?.params, {});
});

test("Department current-set prefill is discoverable through the Vercel API adapter", async () => {
  const result = await findHandler("/api/public/form/current-set");
  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, {});
});

test("form communication discovery uses its exact route rather than the public form slug route", async () => {
  const result = await findHandler("/api/public/form/communication-categories");
  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, {});
});

test("historical Direct Debit endpoint is discoverable through the Vercel API adapter", async () => {
  const result = await findHandler("/api/membership/historical-dd");
  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, {});
});

test("historical Direct Debit invoice endpoint is discoverable through the Vercel API adapter", async () => {
  const result = await findHandler("/api/membership/historical-dd-invoice");
  assert.equal(typeof result?.handler, "function");
  assert.deepEqual(result?.params, {});
});

for (const entity of ["Event", "ComplexEvent"]) {
  test(`generic ${entity} collection and record handlers are available in development`, async () => {
    const collection = await findHandler(`/api/entities/${entity}`);
    const record = await findHandler(`/api/entities/${entity}/event-id`);

    assert.equal(typeof collection?.handler, "function");
    assert.deepEqual(collection?.params, { entity });
    assert.equal(typeof record?.handler, "function");
    assert.deepEqual(record?.params, { entity, id: "event-id" });
    assert.notEqual(collection?.handler, record?.handler);
  });
}

test("consolidated awards and projects routers resolve collection, static, and nested paths in development", async () => {
  const awardsRoot = await findHandler("/api/awards");
  const awardsRounds = await findHandler("/api/awards/rounds");
  assert.equal(typeof awardsRoot?.handler, "function");
  assert.deepEqual(awardsRoot?.params, {});
  assert.equal(awardsRounds?.handler, awardsRoot?.handler);
  assert.deepEqual(awardsRounds?.params, { __awardsPath: "rounds" });

  const boards = await findHandler("/api/projects/boards");
  const confirm = await findHandler("/api/projects/cards/c-1/attachments/confirm");
  const convert = await findHandler("/api/projects/cards/c-1/checklists/cl-1/items/it-1/convert");
  assert.equal(typeof boards?.handler, "function");
  assert.deepEqual(boards?.params, { __projectsPath: "boards" });
  assert.equal(confirm?.handler, boards?.handler);
  assert.deepEqual(confirm?.params, { __projectsPath: "cards/c-1/attachments/confirm" });
  assert.equal(convert?.handler, boards?.handler);
  assert.deepEqual(convert?.params, { __projectsPath: "cards/c-1/checklists/cl-1/items/it-1/convert" });
});

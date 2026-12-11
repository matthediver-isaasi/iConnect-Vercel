import assert from "node:assert/strict";
import test from "node:test";
import { readFile, writeFile, unlink, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

import {
  clampCardFieldsToColumns,
  groupCardFieldsByColumn,
  normalizeCardColumns,
  resolveFieldColumnIndex,
} from "../lib/layoutColumns.js";

// Exercise the page's actual query function with the real admin helper and SDK.
// All HTTP is replaced locally: these tests never contact an application or DB.
const source = await readFile(new URL("./OrganisationGroups.jsx", import.meta.url), "utf8");
const detailSource = await readFile(
  new URL("../components/OrganisationGroupDetailView.jsx", import.meta.url), "utf8",
);
const queryBody = source.match(
  /queryKey: \["organisation-groups-orgs"\],[\s\S]*?queryFn: \(\) => ([^\n]+),/,
)?.[1];
assert.ok(queryBody, "Organisation Groups organisation query must be present");

const bundle = await build({
  entryPoints: [resolve("client/src/lib/adminOrgList.js")],
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  packages: "external",
});
const outputPath = resolve("tmp", `organisation-groups-query-${process.pid}.mjs`);
await mkdir(resolve("tmp"), { recursive: true });
await writeFile(outputPath, bundle.outputFiles[0].text);
let adminList;
try {
  adminList = await import(pathToFileURL(outputPath).href);
} finally {
  await unlink(outputPath);
}
const query = new Function(
  "listAllOrganizationsForAdmin",
  `return () => ${queryBody};`,
)(adminList.listAllOrganizationsForAdmin);

const groupId = "fixture-imported-group";
const orgs = [
  ...Array.from({ length: 14 }, (_, i) => ({
    id: `live-${i}`, name: `Live ${i}`, application_status: "Live",
  })),
  ...Array.from({ length: 6 }, (_, i) => ({
    id: `null-${i}`, name: `No status ${i}`, application_status: null,
  })),
  { id: "atu", name: "ATU", application_status: "Full application received" },
  { id: "nci", name: "NCI", application_status: "Verified" },
].map(org => ({ ...org, organization_group_id: groupId }));

function installFetch(t, rows, { failOffset = null } = {}) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (input, options) => {
    const url = new URL(input, "https://fixture.invalid");
    assert.equal(url.pathname, "/api/entities/Organization");
    assert.equal(options.credentials, "include");
    const params = url.searchParams;
    const offset = Number(params.get("offset") || 0);
    requests.push(params);
    if (offset === failOffset) {
      return new Response(JSON.stringify({ error: "Fixture page failed" }), { status: 500 });
    }
    const visible = params.get("skipDirectoryFilters") === "true"
      ? rows : rows.filter(org => org.application_status === "Live");
    return Response.json(visible.slice(offset, offset + Number(params.get("limit") || 1000)));
  });
  return requests;
}

test("group query requests all 22 assigned organisations, not just the 14 Live directory entries", async t => {
  const requests = installFetch(t, orgs);
  const result = await query();
  assert.equal(result.length, 22);
  assert.equal(result.filter(org => org.application_status === null).length, 6);
  assert.deepEqual(result.filter(org => ["atu", "nci"].includes(org.id)).map(org => org.id), ["atu", "nci"]);
  assert.equal(requests[0].get("skipDirectoryFilters"), "true");
  assert.equal(requests[0].get("limit"), "1000");
  assert.deepEqual(JSON.parse(requests[0].get("sort")), { name: "asc", id: "asc" });
  // Both list counts and the detail receive this same query result.
  const countBody = source.match(/const orgsByGroup = useMemo\(\(\) => \{([\s\S]*?)\}, \[orgs\]\);/)?.[1];
  assert.ok(countBody);
  assert.equal(new Function("orgs", countBody)(result)[groupId].length, 22);
  const detailRows = detailSource.match(/const memberOrgs = ([^\n]+);/)?.[1];
  assert.ok(detailRows);
  assert.equal(new Function("orgs", "groupId", `return ${detailRows};`)(result, groupId).length, 22);
  assert.match(source, /<OrganisationGroupDetailView[\s\S]*?orgs=\{orgs\}/);
});

test("group query delegates pagination to listAll and preserves bypass and stable sort on every page", async t => {
  const rows = Array.from({ length: 1022 }, (_, i) => ({
    id: String(i).padStart(4, "0"), name: "Duplicate name", organization_group_id: groupId,
  }));
  const requests = installFetch(t, rows);
  const result = await query();
  assert.equal(result.length, 1022);
  assert.equal(new Set(result.map(org => org.id)).size, 1022);
  assert.deepEqual(requests.map(params => Number(params.get("offset") || 0)), [0, 1000]);
  for (const params of requests) {
    assert.equal(params.get("skipDirectoryFilters"), "true");
    assert.equal(params.get("limit"), "1000");
    assert.deepEqual(JSON.parse(params.get("sort")), { name: "asc", id: "asc" });
  }
});

test("a later page failure rejects instead of displaying a silently truncated group", async t => {
  installFetch(t, Array.from({ length: 1001 }, (_, i) => ({ id: String(i) })), { failOffset: 1000 });
  await assert.rejects(query(), /Fixture page failed/);
});

test("Organisation Groups dialog, detail view, schema, and migration expose core invoicing_email", async () => {
  assert.match(source, /invoicing_email:\s*form\.invoicing_email\.trim\(\)\s*\|\|\s*null/);
  assert.match(source, /data-testid="input-group-invoicing-email"/);
  assert.match(detailSource, /invoicing_email:\s*group\?\.invoicing_email\s*\|\|\s*''/);
  assert.match(detailSource, /invoicing_email:\s*formData\.invoicing_email\?\.trim\(\)\s*\|\|\s*null/);
  assert.match(detailSource, /fieldKey === 'invoicing_email' \? 'email' : 'text'/);

  const schema = JSON.parse(await readFile(resolve("schema/OrganizationGroup.json"), "utf8"));
  assert.ok(schema.properties?.invoicing_email, "OrganizationGroup schema must declare invoicing_email");
  const migration = await readFile(resolve("supabase/migrations/202801050001_organization_group_invoicing_email.sql"), "utf8");
  assert.match(migration, /ALTER TABLE public\.organization_group[\s\S]*ADD COLUMN IF NOT EXISTS invoicing_email text/i);
});

test("groupCardFieldsByColumn places fields in exact columns and vertical order for 1, 2, and 3 columns", () => {
  const oneCol = groupCardFieldsByColumn({
    id: "card-1",
    columns: 1,
    fields: [
      { id: "core:name", columnIndex: 0 },
      { id: "core:description", columnIndex: 0 },
    ],
  });
  assert.equal(oneCol.length, 1);
  assert.deepEqual(oneCol[0].map(f => f.id), ["core:name", "core:description"]);

  // Uneven 2-column card: 3 fields stacked in col 0, 1 field in col 1.
  const twoColUneven = groupCardFieldsByColumn({
    id: "card-2",
    columns: 2,
    fields: [
      { id: "f1", columnIndex: 0 },
      { id: "f2", columnIndex: 0 },
      { id: "f3", columnIndex: 0 },
      { id: "f4", columnIndex: 1 },
    ],
  });
  assert.equal(twoColUneven.length, 2);
  assert.deepEqual(twoColUneven[0].map(f => f.id), ["f1", "f2", "f3"]);
  assert.deepEqual(twoColUneven[1].map(f => f.id), ["f4"]);

  // 3-column card with an empty middle column preserves column 2 placement.
  const threeColWithEmpty = groupCardFieldsByColumn({
    id: "card-3",
    columns: 3,
    fields: [
      { id: "left-1", columnIndex: 0 },
      { id: "right-1", columnIndex: 2 },
      { id: "left-2", columnIndex: 0 },
      { id: "right-2", columnIndex: 2 },
    ],
  });
  assert.equal(threeColWithEmpty.length, 3);
  assert.deepEqual(threeColWithEmpty[0].map(f => f.id), ["left-1", "left-2"]);
  assert.deepEqual(threeColWithEmpty[1].map(f => f.id), []);
  assert.deepEqual(threeColWithEmpty[2].map(f => f.id), ["right-1", "right-2"]);
});

test("groupCardFieldsByColumn falls back to modulo distribution when columnIndex is missing", () => {
  const buckets = groupCardFieldsByColumn({
    id: "legacy-card",
    columns: 3,
    fields: [
      { id: "a" },
      { id: "b" },
      { id: "c" },
      { id: "d" },
      { id: "e" },
    ],
  });
  assert.deepEqual(buckets[0].map(f => f.id), ["a", "d"]);
  assert.deepEqual(buckets[1].map(f => f.id), ["b", "e"]);
  assert.deepEqual(buckets[2].map(f => f.id), ["c"]);
});

test("out-of-range columnIndex values clamp safely on render and when reducing card columns", () => {
  assert.equal(normalizeCardColumns(undefined), 1);
  assert.equal(normalizeCardColumns(0), 1);
  assert.equal(normalizeCardColumns(-2), 1);
  assert.equal(normalizeCardColumns("2"), 2);
  assert.equal(normalizeCardColumns(5), 3);

  assert.equal(resolveFieldColumnIndex({ columnIndex: 2 }, 0, 2), 1);
  assert.equal(resolveFieldColumnIndex({ columnIndex: -1 }, 0, 2), 0);

  const cardWithStrandedFields = {
    id: "card-stranded",
    title: "Details",
    columns: 2,
    fields: [
      { id: "f0", columnIndex: 0 },
      { id: "f1", columnIndex: 1 },
      { id: "f2", columnIndex: 2 },
      { id: "fneg", columnIndex: -1 },
    ],
  };

  // Rendering a previously saved layout with out-of-range columnIndex keeps every field visible.
  const buckets = groupCardFieldsByColumn(cardWithStrandedFields);
  assert.equal(buckets.length, 2);
  assert.deepEqual(buckets[0].map(f => f.id), ["f0", "fneg"]);
  assert.deepEqual(buckets[1].map(f => f.id), ["f1", "f2"]);

  // Reducing a 3-column card to 2 columns clamps column 2 fields into column 1.
  const threeColCard = {
    id: "card-shrink",
    title: "Shrink",
    columns: 3,
    fields: [
      { id: "a", columnIndex: 0 },
      { id: "b", columnIndex: 1 },
      { id: "c", columnIndex: 2 },
    ],
  };
  const shrunkToTwo = clampCardFieldsToColumns(threeColCard, 2);
  assert.equal(shrunkToTwo.columns, 2);
  assert.deepEqual(shrunkToTwo.fields.map(f => [f.id, f.columnIndex]), [
    ["a", 0],
    ["b", 1],
    ["c", 1],
  ]);

  const shrunkToOne = clampCardFieldsToColumns(shrunkToTwo, 1);
  assert.equal(shrunkToOne.columns, 1);
  assert.deepEqual(shrunkToOne.fields.map(f => [f.id, f.columnIndex]), [
    ["a", 0],
    ["b", 0],
    ["c", 0],
  ]);
});

test("OrganisationGroupDetailView, useGroupDetailLayout, and OrgDetailLayoutEditor wire column bucketing and clamping", async () => {
  const hookSource = await readFile(new URL("../hooks/useGroupDetailLayout.js", import.meta.url), "utf8");
  const editorSource = await readFile(new URL("../components/OrgDetailLayoutEditor.jsx", import.meta.url), "utf8");

  // Group detail view renders per-column containers using groupCardFieldsByColumn while preserving hidden/locked checks.
  assert.match(detailSource, /const columnBuckets = groupCardFieldsByColumn\(card\);/);
  assert.match(detailSource, /columnBuckets\.map\(\(colFields, colIndex\) =>/);
  assert.match(detailSource, /colFields\.map\(renderField\)/);
  assert.match(detailSource, /if \(hiddenCards\.has\(card\.id\)\) return null;/);
  assert.match(detailSource, /if \(hiddenFields\.has\(field\.id\)\) return null;/);
  assert.match(detailSource, /const isFieldLocked = isCardLocked \|\| lockedFields\.has\(field\.id\);/);

  // Hook clamps saved layouts on load.
  assert.match(hookSource, /migrateLayoutWithColumnIndex[\s\S]*clampCardFieldsToColumns\(card\)/);

  // Shared layout editor clamps field columnIndex when column count changes.
  assert.match(editorSource, /updates\.columns !== undefined[\s\S]*clampCardFieldsToColumns\(nextCard, updates\.columns\)/);
});
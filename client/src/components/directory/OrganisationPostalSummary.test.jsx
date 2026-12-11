import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import OrganisationPostalSummary, {
  buildOrganisationPostalSummary,
  ORGANISATION_POSTAL_ORDER_KEY,
  placeOrganisationPostalSummary,
} from "./OrganisationPostalSummary.jsx";

const values = (...entries) => entries.map(([field_id, value]) => ({ field_id, value }));

test("uses stable visible organisation field metadata to build a postal block", () => {
  const summary = buildOrganisationPostalSummary([
    { id: "county", name: "county", label: "Area", _visBack: true },
    { id: "line", name: "address_line_1", label: "Office", _visBack: true },
    { id: "town", name: "post_town", label: "Place", _visBack: true },
    { id: "postcode", name: "postcode", label: "Code", _visBack: true },
  ], values(
    ["county", "South Yorkshire"],
    ["line", "Gawber Road"],
    ["town", "Barnsley"],
    ["postcode", "S75 2EP"],
  ));
  assert.deepEqual(summary, {
    fieldIds: ["county", "line", "town", "postcode"],
    lines: ["Gawber Road", "Barnsley", "South Yorkshire", "S75 2EP"],
  });
  const html = renderToStaticMarkup(<OrganisationPostalSummary summary={summary} />);
  assert.match(html, /data-testid="organisation-postal-address"/);
  assert.match(html, /Postal address[\s\S]*Gawber Road[\s\S]*Barnsley[\s\S]*S75 2EP/);
});

test("does not infer an address from editable labels, region alone, or hidden fields", () => {
  assert.equal(buildOrganisationPostalSummary([
    { id: "department", name: "department_notes", label: "Address line 1", _visBack: true },
    { id: "region", name: "region", label: "Region", _visBack: true },
    { id: "hidden", name: "postcode", label: "Postcode", _visBack: false },
  ], values(
    ["department", "Department address"],
    ["region", "Yorkshire and the Humber"],
    ["hidden", "S75 2EP"],
  )), null);
});

test("formats an authorised structured address including internal region while excluding standalone region fields", () => {
  const summary = buildOrganisationPostalSummary([
    { id: "address", name: "postal_address", _visBack: true },
    { id: "region", name: "region", _visBack: true },
    { id: "org_region", name: "org_region", _visBack: true },
    { id: "phone", name: "phone", _visBack: true },
  ], values(
    ["address", JSON.stringify({
      line_1: "10 High Street",
      post_town: "Leeds",
      region: "West Yorkshire",
      postcode: "LS1 1AA",
      country: "United Kingdom",
    })],
    ["region", "Overseas"],
    ["org_region", "Yorkshire and the Humber"],
    ["phone", "01234 567890"],
  ));
  assert.deepEqual(summary.fieldIds, ["address"]);
  assert.deepEqual(summary.lines, [
    "10 High Street", "Leeds", "West Yorkshire", "LS1 1AA", "United Kingdom",
  ]);
});

test("places the postal block before the first related source without label inference", () => {
  const sources = [
    { key: "object-field:office", object_label: "Office" },
    { key: "object-field:department-name", object_label: "Department" },
    { key: "object-field:department-phone", relationship_label: "Departments" },
  ];
  assert.deepEqual(placeOrganisationPostalSummary([
    "org_member_count",
    "object-field:office",
    "custom:region",
    "object-field:department-name",
    "custom:address",
    "custom:postcode",
    "object-field:department-phone",
    "org_members_list",
  ], sources, { fieldIds: ["address", "postcode"], lines: ["One Road"] }), [
    "org_member_count",
    ORGANISATION_POSTAL_ORDER_KEY,
    "object-field:office",
    "custom:region",
    "object-field:department-name",
    "object-field:department-phone",
    "org_members_list",
  ]);
});

test("merges structured and scalar address components in postal order without duplicates", () => {
  const summary = buildOrganisationPostalSummary([
    { id: "address", name: "address", _visBack: true },
    { id: "county", name: "address_county", _visBack: true },
    { id: "postcode", name: "postcode", _visBack: true },
  ], values(
    ["address", {
      line1: "1 Main Street",
      city: "Sheffield",
      postcode: "S1 1AA",
      country: "United Kingdom",
    }],
    ["county", "South Yorkshire"],
    ["postcode", "S1 1AA"],
  ));
  assert.deepEqual(summary.lines, [
    "1 Main Street",
    "Sheffield",
    "South Yorkshire",
    "S1 1AA",
    "United Kingdom",
  ]);
});

test("ignores deprecated single-line core invoicing_address and builds postal block from standard address fields only", () => {
  const summary = buildOrganisationPostalSummary([
    { id: "line1", name: "org_address_line_1", _visBack: true },
    { id: "line2", name: "org_address_line_2", _visBack: true },
    { id: "town", name: "org_town_city", _visBack: true },
    { id: "county", name: "org_county", _visBack: true },
    { id: "postcode", name: "org_postcode", _visBack: true },
    { id: "country", name: "org_country", _visBack: true },
    { id: "region", name: "region", _visBack: true },
  ], values(
    ["line1", "Wellhouse Lane"],
    ["line2", "High Barnet"],
    ["town", "Greater London"],
    ["county", "Hertfordshire"],
    ["postcode", "EN5 3DJ"],
    ["country", "United Kingdom"],
    ["region", "North Thames"],
  ), "Wellhouse Lane, High Barnet, Greater London, Hertfordshire, EN5 3DJ, United Kingdom");
  assert.deepEqual(summary, {
    fieldIds: ["line1", "line2", "town", "county", "postcode", "country"],
    lines: [
      "Wellhouse Lane",
      "High Barnet",
      "Greater London",
      "Hertfordshire",
      "EN5 3DJ",
      "United Kingdom",
    ],
  });
  assert.equal(
    buildOrganisationPostalSummary([], [], "Wellhouse Lane, High Barnet, EN5 3DJ"),
    null,
  );
});

test("excludes standalone region and org_region fields while keeping state and org_state in postal block", () => {
  const fields = [
    { id: "line1", name: "address_line_1", label: "Address Line 1", _visBack: true },
    { id: "city", name: "city", label: "City", _visBack: true },
    { id: "state", name: "state", label: "State", _visBack: true },
    { id: "org_state", name: "org_state", label: "Org State", _visBack: true },
    { id: "region", name: "region", label: "Region", _visBack: true },
    { id: "org_region", name: "org_region", label: "Membership Region", _visBack: true },
    { id: "postcode", name: "zip_code", label: "ZIP", _visBack: true },
  ];
  const summary = buildOrganisationPostalSummary(fields, values(
    ["line1", "100 Main Street"],
    ["city", "Austin"],
    ["state", "Texas"],
    ["org_state", "Texas"],
    ["region", "Overseas"],
    ["org_region", "Yorkshire and the Humber"],
    ["postcode", "78701"],
  ));
  assert.deepEqual(summary, {
    fieldIds: ["line1", "city", "state", "org_state", "postcode"],
    lines: ["100 Main Street", "Austin", "Texas", "78701"],
  });
  assert.deepEqual(placeOrganisationPostalSummary([
    "custom:line1",
    "custom:city",
    "custom:state",
    "custom:org_state",
    "custom:region",
    "custom:org_region",
    "custom:postcode",
  ], [], summary), [
    ORGANISATION_POSTAL_ORDER_KEY,
    "custom:region",
    "custom:org_region",
  ]);
});

test("does not show a hidden or absent core address", () => {
  assert.equal(buildOrganisationPostalSummary([], [], undefined), null);
  assert.equal(buildOrganisationPostalSummary([], [], null), null);
  assert.equal(buildOrganisationPostalSummary([], [], {}), null);
});

test("combines org_-prefixed organisation address fields in standard postal order", () => {
  const summary = buildOrganisationPostalSummary([
    { id: "country", name: "org_country", label: "Country", _visBack: true },
    { id: "postcode", name: "org_postcode", label: "Postcode", _visBack: true },
    { id: "county", name: "org_county", label: "County", _visBack: true },
    { id: "town", name: "org_town_city", label: "Town / City", _visBack: true },
    { id: "line3", name: "org_address_line_3", label: "Address Line 3", _visBack: true },
    { id: "line2", name: "org_address_line_2", label: "Address Line 2", _visBack: true },
    { id: "line1", name: "org_address_line_1", label: "Address Line 1", _visBack: true },
    { id: "notes", name: "org_notes", label: "Address", _visBack: true },
  ], values(
    ["country", "United Kingdom"],
    ["postcode", "NW1 2BU"],
    ["county", "Greater London"],
    ["town", "London"],
    ["line3", "Bloomsbury"],
    ["line2", "235 Euston Road"],
    ["line1", "University College Hospital"],
    ["notes", "Not an address field"],
  ));
  assert.deepEqual(summary, {
    fieldIds: ["country", "postcode", "county", "town", "line3", "line2", "line1"],
    lines: [
      "University College Hospital",
      "235 Euston Road",
      "Bloomsbury",
      "London",
      "Greater London",
      "NW1 2BU",
      "United Kingdom",
    ],
  });
});

test("does not create a postal block from org_country or org_county alone without an anchor", () => {
  assert.equal(buildOrganisationPostalSummary([
    { id: "country", name: "org_country", label: "Country", _visBack: true },
    { id: "county", name: "org_county", label: "County", _visBack: true },
    { id: "town", name: "org_town_city", label: "Town / City", _visBack: true },
    { id: "hidden", name: "org_address_line_1", label: "Address Line 1", _visBack: false },
    { id: "other", name: "org_custom_notes", label: "Address Line 1", _visBack: true },
  ], values(
    ["country", "United Kingdom"],
    ["county", "West Yorkshire"],
    ["town", "Leeds"],
    ["hidden", "10 High Street"],
    ["other", "Should not infer from label"],
  )), null);
});

test("absorbs blank visible companion address fields when a postal block is built", () => {
  const summary = buildOrganisationPostalSummary([
    { id: "line1", name: "org_address_line_1", label: "Address Line 1", _visBack: true },
    { id: "line2", name: "org_address_line_2", label: "Address Line 2", _visBack: true },
    { id: "line3", name: "org_address_line_3", label: "Address Line 3", _visBack: true },
    { id: "town", name: "org_town_city", label: "Town / City", _visBack: true },
    { id: "postcode", name: "org_postcode", label: "Postcode", _visBack: true },
    { id: "hidden_country", name: "org_country", label: "Country", _visBack: false },
    { id: "label_only", name: "department_notes", label: "Address Line 1", _visBack: true },
  ], values(
    ["line1", "10 High Street"],
    ["line2", ""],
    ["town", "Leeds"],
    ["postcode", "LS1 1AA"],
    ["hidden_country", "United Kingdom"],
    ["label_only", "Keep separate"],
  ));
  assert.deepEqual(summary, {
    fieldIds: ["line1", "line2", "line3", "town", "postcode"],
    lines: ["10 High Street", "Leeds", "LS1 1AA"],
  });
});

test("places dynamic directory postal summary at the first address field without related sources", () => {
  const fields = [
    { id: "sector", name: "sector", label: "Sector", _visBack: true },
    { id: "line1", name: "org_address_line_1", label: "Address Line 1", _visBack: true },
    { id: "line2", name: "org_address_line_2", label: "Address Line 2", _visBack: true },
    { id: "postcode", name: "org_postcode", label: "Postcode", _visBack: true },
    { id: "website_note", name: "notes", label: "Notes", _visBack: true },
  ];
  const summary = buildOrganisationPostalSummary(fields, values(
    ["sector", "Healthcare"],
    ["line1", "Gawber Road"],
    ["line2", ""],
    ["postcode", "S75 2EP"],
    ["notes", "Regional hub"],
  ));
  const placed = placeOrganisationPostalSummary([
    "org_phone",
    "custom:sector",
    "custom:line1",
    "custom:line2",
    "custom:postcode",
    "custom:website_note",
    "org_members_list",
  ], [], summary);
  assert.deepEqual(placed, [
    "org_phone",
    "custom:sector",
    ORGANISATION_POSTAL_ORDER_KEY,
    "custom:website_note",
    "org_members_list",
  ]);
});

test("OrganisationDirectory, DynamicDirectoryView and DirectoryGuestDetailDialog wire OrganisationPostalSummary without exposing invoicing_address", () => {
  const orgDirectory = readFileSync(
    new URL("../../pages/OrganisationDirectory.jsx", import.meta.url),
    "utf8",
  );
  const dynamicView = readFileSync(
    new URL("../../pages/DynamicDirectoryView.jsx", import.meta.url),
    "utf8",
  );
  const guestDialog = readFileSync(
    new URL("./DirectoryGuestDetailDialog.jsx", import.meta.url),
    "utf8",
  );
  for (const source of [orgDirectory, dynamicView, guestDialog]) {
    assert.match(source, /buildOrganisationPostalSummary/);
    assert.match(source, /placeOrganisationPostalSummary/);
    assert.match(source, /ORGANISATION_POSTAL_ORDER_KEY/);
    assert.match(source, /<OrganisationPostalSummary\b/);
    assert.doesNotMatch(source, /invoicing_address/);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MemberActivitySummaryCard, {
  EMPTY_TIMESTAMP_LABEL,
  formatActivityDate,
  formatActivityTimestamp,
} from "./MemberActivitySummaryCard.jsx";

test("renders Member Since alongside all four engagement timestamps when populated", () => {
  const html = renderToStaticMarkup(
    <MemberActivitySummaryCard
      member={{
        created_on: "2024-03-15T00:00:00.000Z",
        last_login: "2026-12-18T09:30:00.000Z",
        last_activity: "2026-12-18T10:15:00.000Z",
        last_mobile_login: "2026-12-17T18:45:00.000Z",
        last_mobile_activity: "2026-12-18T11:05:00.000Z",
      }}
      memberLabel="Member"
      dateFormat="dd MMM yyyy"
    />
  );

  assert.match(html, /Member Since/);
  assert.match(html, /Last Login/);
  assert.match(html, /Last Activity/);
  assert.match(html, /Last Mobile App Login/);
  assert.match(html, /Last Mobile Activity/);
  assert.match(html, /data-testid="text-member-created-date"/);
  assert.match(html, /data-testid="text-member-last-login"/);
  assert.match(html, /data-testid="text-member-last-activity"/);
  assert.match(html, /data-testid="text-member-last-mobile-login"/);
  assert.match(html, /data-testid="text-member-last-mobile-activity"/);
  assert.doesNotMatch(html, new RegExp(EMPTY_TIMESTAMP_LABEL));
  assert.match(html, /15 Mar 2024/);
});

test("renders clear Not recorded fallback for missing, null, or invalid timestamps", () => {
  const html = renderToStaticMarkup(
    <MemberActivitySummaryCard
      member={{
        created_on: null,
        last_login: null,
        last_activity: undefined,
        last_mobile_login: "",
        last_mobile_activity: "not-a-date",
      }}
      memberLabel="Contact"
    />
  );

  assert.match(html, /Contact Since/);
  const matches = html.match(new RegExp(EMPTY_TIMESTAMP_LABEL, "g")) || [];
  assert.equal(matches.length, 5);
  assert.equal(formatActivityTimestamp(null), EMPTY_TIMESTAMP_LABEL);
  assert.equal(formatActivityTimestamp("invalid"), EMPTY_TIMESTAMP_LABEL);
  assert.equal(formatActivityDate(null), EMPTY_TIMESTAMP_LABEL);
  assert.equal(formatActivityDate("2024-03-15", "dd MMM yyyy", () => "-"), EMPTY_TIMESTAMP_LABEL);
});

test("both MemberDetail and MemberDetailView render MemberActivitySummaryCard on the Activity tab", () => {
  const pageSrc = fs.readFileSync(new URL("../pages/MemberDetail.jsx", import.meta.url), "utf8");
  const viewSrc = fs.readFileSync(new URL("./MemberDetailView.jsx", import.meta.url), "utf8");
  assert.match(pageSrc, /import MemberActivitySummaryCard from "@\/components\/MemberActivitySummaryCard"/);
  assert.match(pageSrc, /<MemberActivitySummaryCard[\s\S]*?member=\{member\}/);
  assert.match(viewSrc, /import MemberActivitySummaryCard from "@\/components\/MemberActivitySummaryCard"/);
  assert.match(viewSrc, /<MemberActivitySummaryCard[\s\S]*?member=\{member\}/);
});

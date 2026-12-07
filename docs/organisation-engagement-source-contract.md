# CRM Organisation Engagement Dashboard

## Release boundary

This is an existing-data-first tab inside the CRM organisation record, not a new
application or a replacement for the standalone Organisation Engagement Report.
It neither changes that report's permissions/cohort settings nor treats its
`member.last_activity` field as login history. No telemetry, backfill, background
job, provider operation, live migration installation or live tenant configuration
change is part of this release. The EMS extension prepares a separately approved
indexed read function; it is not installed by this work.

## Access and scope

`GET /api/crm/organisation-engagement` requires authenticated tenant context,
`hasAdminAccess`, and the existing `admin.role-management`, `crm.organisations`
and `crm.members` authorities. All capability checks reuse the existing CRM
checker, including canonical hierarchy, legacy aliases, database overlay and
the caller's per-member exclusions. Report-only access is insufficient.
The selected organisation is independently looked up inside the session tenant.
Every member detail must belong to the selected organisation and disabled filter.

Source capabilities are intersected, never added: event reporting/event details,
member groups, articles, speakers and award management. Restrictions prevent
the corresponding queries, not just links. These are tenant-administrator
surfaces; this endpoint does not add a group-admin, ordinary-member or public
access path. Responses contain names and required dates/counts, not member
emails, addresses, credential records, private award text or judging material.
All responses are private/no-store and vary by cookie and bearer authorization.

Affiliation is **current direct `member.organization_id` linkage**. Deleted/
anonymised records are excluded using the existing anonymisation email marker
before counting or response pagination. This is not a historical membership
snapshot: retained source events belonging to currently linked people are
included even when they predate today's affiliation. Former members cannot be
inferred from booking organisations, purchaser links or email-domain similarity.
Disabling an account never deletes its stored evidence.

## Source contracts

### EMS communications: recipient evidence, not campaign counters

The independent `view=communications` endpoint requires the same CRM/admin
authority plus canonical `communication.management` access, including parent,
overlay, legacy and per-member exclusions. The permission check precedes the
read RPC. It returns only communication name/subject, dates and counts; no
recipient addresses or identity maps. Campaign-detail links are deliberately
omitted (the editor is a separate permission). Restricted/missing/failed EMS
does not affect the other categories.

**Evidence inspected:** the accepted-send writers in `campaignBulkDrain.js`
and `campaignService.js` persist recipient `sent_at`, provider message ID and
`sent` status after acceptance; `api/webhooks/mailgun.js` retains recipient-bound
`email_event` and recipient open/unsubscribe timestamps; `mailgunEventSync.js`
also retains provider-open timestamps/counts. `api/email-campaigns/unsubscribe.js`
retains the unsubscribe timestamp on the exact campaign recipient, including
one-click submissions. Inbox-only publication is separate from email acceptance.
No sending, tracking, webhook or consent writer is changed.

- **Count grain:** one existing `email_campaign_recipient.id` per accepted
  delivery, not member count or `email_campaign` global counters. Acceptance
  evidence is a recipient send timestamp, nonblank provider message ID,
  retained sent/delivered/opened/clicked/bounced/complained status, or
  tenant/campaign/recipient-bound accepted or subsequent provider delivery/open/
  click/bounce/complaint evidence. A later status does not erase positive
  acceptance. Pending/processing without evidence, failed-before-send,
  cancellation and consent exclusions without acceptance, and inbox-only rows
  do not count. Accepted means submitted/accepted, **not confirmed delivery**.
- **Opened:** a boolean per accepted recipient from retained `opened_at`,
  positive `open_count`/opened status when no date exists, or an exact
  recipient-bound opened event. Repeated webhooks/pixel opens never multiply
  the unique count. Clicks alone are not opens. Tracked signals can be automated
  or privacy-proxied and are not proof of human reading.
- **Opt-outs:** a boolean per accepted recipient from `unsubscribed_at` or
  exact tenant/campaign/recipient-bound `unsubscribed` events. Timestamped
  evidence predating its send is excluded. Complaints, bounces, present-day
  preferences and unsubscribed status alone are not opt-outs. The
  `email_unsubscribe` table is a mutable current-preference upsert keyed by
  address/type/category, not an immutable consent-event ledger: its campaign
  attribution can be replaced while its original timestamp remains. It is
  deliberately not read to infer historical opt-outs. Missing attribution is
  not invented, and retained figures are **not a complete consent history**.
- **Identity:** explicit recipient member IDs take precedence, including a
  conflicting ID outside the selected organisation. Only rows with no member
  ID may fall back to trim/lower normalized email, and only when exactly one
  member identity exists in that tenant (ambiguity checks include disabled,
  deleted and non-selected people). No domain matching. Tenant-owned campaigns
  and current direct affiliation are mandatory. Deleted/anonymised records are
  excluded via retained flags when present and the existing deleted-address
  marker. Include-disabled and member focus affect all communications counts.
  Event-registration filtering remains **Members-list-only**.
- **Send cohorts:** a reliable send date is recipient `sent_at`, otherwise the
  earliest exact recipient-bound `accepted` event timestamp. Campaign creation,
  campaign-wide start and open dates are never substituted. Rows lacking either
  date remain in all-time totals/history with a disclosed undated count, outside
  dated summaries and comparisons. The history date is the latest selected
  recipient send in that campaign/cohort. Mixed dated/undated coverage is
  disclosed globally. Opens and attributable opt-outs recorded to the request's
  as-of time belong to the original send cohort even if they happened after
  the selected period; older cohorts have had longer to accumulate signals.
- **Comparisons:** selected date ranges use the complete inclusive UTC-day
  period versus the immediately preceding equal-length range. All-time totals
  remain all-time; only their separately labelled comparison uses the last 90
  **complete** UTC days, ending yesterday, versus the preceding 90 days.
  Each metric shows current, prior and signed absolute change. Percentage
  change is `(current-prior)/prior*100`, rounded to one decimal, only when that
  metric's baseline is nonzero. A zero-send baseline says “No previous sends”;
  unavailable evidence has no numeric totals or comparison.

**Bounded read / release gate:** prepared migration
`supabase/migrations/20261207120000_organisation_communications_read.sql`
adds only three supporting indexes and a stable, invoker-rights JSON read
function. It accepts explicit tenant/organisation/member/disabled/date scope;
it rechecks eligible membership inside SQL, aggregates inside PostgreSQL in
one snapshot and returns at most 50 campaign rows, exact campaign total and
full-result summary/comparison cohorts. Ordering is latest selected send
descending, null last, then campaign UUID ascending, including equal dates.
There is no duplicate tracking ledger or application-side recipient-history
materialization. Browser history paging calls this endpoint only; it never
recomputes the other dashboard sources.

Execution is revoked from PUBLIC/anon/authenticated and granted only to
service_role; the API is responsible for the intersected administrator/CRM/EMS
authorization before using that trusted role. Existing source SELECT privileges
are required. The function itself does not confer or widen table privileges.
Its three indexes target normalized member identity, legacy recipient identity
and tenant/campaign/recipient event lookup; existing recipient member/campaign
indexes are reused. Index creation may lock tables, so inspect size and plan
an approved maintenance/concurrent-index strategy before live installation.
Do not add this migration to routine merge setup or install it on a live
tenant without separate approval. Missing function/table/column errors return
`not_recorded` with this setup explanation, not successful zeros; other failures
return `error` and support retry.

**DEST installation:** owner-approved installation completed on 2026-12-07
with Manual Member Meetings as managed migration `20261207184928`
(`member_meetings_and_organisation_communications`). All three reporting
indexes are valid and ready; the read function matches source and is executable
only by the service role among application roles. No tracking or customer data
was backfilled. Do not replay the source migration or install it through merge
setup. Matching application deployment and authenticated tenant acceptance
remain separate. See [installation evidence](crm-meetings-communications-dest-installation.md).

**Verification boundary:** `organisationCommunications.postgres.test.mjs`
executes the real migration/read function twice in disposable PostgreSQL,
tests service/browser grants, more than 1,000 recipients, 104 campaigns,
deterministic ties, full totals, UTC boundaries and evidence/identity exclusions.
`api/crm/organisation-communications.test.mjs` checks request scope, canonical
permission gates, independent failures and comparison windows. The extended
mounted Playwright fixtures cover real components/API with a synthetic RPC
boundary for pagination, filter changes, stale responses, unavailable/retry
states, narrow layouts and accessibility. Fixture verification is not a
signed-in hosted check or live tenant/provider evidence verification.

```sh
node scripts/run-isolated-tests.mjs --allow-local-postgres node --test api/_lib/organisationCommunications.postgres.test.mjs api/crm/organisation-communications.test.mjs
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$(which chromium)" npx playwright test --config=tests/organisation-engagement-dashboard.config.mjs
```

### Date filtering and members without event registrations

Resources are bounded by the selected UTC date range in the database query
(`viewed_at >= start midnight` and `< midnight after end`) and checked again
before details and counts are produced. Academic-year boundaries apply to
Events, Contributions, Speaking, Recognition and Resources, including member
focus and subsequent detail pages. Dated cards display the resolved UTC period.
Accounts, latest platform activity and Groups remain explicitly labelled
current snapshots; the standalone engagement report is unchanged.

The sixth Events statistic, **Members with no registrations**, counts selected,
currently linked members without a confirmed, attributable simple or complex
event registration in the selected event-start-date period. Cancelled bookings
do not count as registrations. This means no matching retained registration,
not proof of never participating historically. Disabled accounts follow the
existing include-disabled option.

Clicking it toggles `eventRegistration=none` on
`GET /api/crm/organisation-engagement` (default `all`). The Members list is
filtered before server-side sorting and pagination; participation cards retain
organisation totals, as stated in the filter banner. Clearing the filter
restores the list. A date/account change clears the filter and member focus.
Unknown filter values return 400; unavailable/restricted event evidence cannot
be treated as an empty registration set and returns 503 for this filter.

Regression coverage includes current/previous academic-year boundaries for
simple/complex events, published articles, speaking, all retained award types,
and recorded resource views; resource page 2 and member focus; pre-pagination
member filtering; disabled accounts; and source-access failures. Browser
fixtures use synthetic evidence and are not signed-in hosted verification.

| Category | Identity and count unit | Date / filtering | Coverage and limits |
| --- | --- | --- | --- |
| Accounts | Unique eligible member ID; enabled is `login_enabled !== false`, not paid/current membership | Current snapshot; date filter does not apply | Include-disabled changes registered/enabled/disabled denominators and all member-derived sources consistently |
| Platform activity | Member's `last_activity` displayed literally | Latest stored timestamp only, never used to reconstruct activity during a period | No timestamp means not recorded, not never active |
| Successful logins | Existing `member_lifecycle_login_evidence`, tenant ID + member ID; sources validated by `assessLifecycleLogins` | Each `occurred_at` in inclusive UTC date range; latest login is all-time recorded evidence | Forward evidence cannot certify complete capture or historical absence; no global identity/credential timestamp is queried |
| Login percentage | Distinct selected members with at least one recorded login in period / all selected members | Uses event rows, not the latest member activity | Null percentage for empty denominator; never-logged-in is unknown, not zero. Missing login table is not-recorded; other query failures are errors |
| Event registration | One **confirmed booking** in `booking` / `complex_event_booking`; attendee matched using unique normalized exact tenant member email | Parent event `start_date` in UTC; draft/cancelled/deleted events excluded | `member_id` may be purchaser, so never proves attendee identity. Unmatched/ambiguous attendee identities and nonconfirmed/cancelled bookings are excluded |
| Attendance | At most one confirmed attendance per counted registration | Same event date as registration, for comparable totals | Durable provider-neutral outcomes must belong to the booking type and an enabled target for that event; any attended target confirms mixed attendance. Manual check-ins require unreversed recorded timestamps; complex check-ins also require session/event ownership. Pending/unmatched/no outcomes remain unconfirmed |
| CoPs | Distinct member/group pair, selected explicit existing `classification_id`; represented groups and distinct participants/leaders | Current active-group/unexpired-assignment snapshot, independent of date filter | Leadership is exact membership of the group's configured `leadership_roles`. Duplicate assignments/roles do not inflate participant totals. Missing mapping is not-configured, not zero |
| Articles | Distinct published `blog_post` and distinct member contributors from `blog_post_author` | `published_date`, not creation/import date | Primary `author_id` fallback only when there are **no** author-list rows (including guest rows). Duplicate author rows never double-count the article |
| Other contributions | No verified adapter | None | Job profiles/other contribution attribution remains unsupported and explained, never inferred from title/name |
| Speaking | Explicit `speaker.member_id`; distinct member + event/agenda/session assignment | Parent event `start_date`; draft/cancelled/deleted events excluded | Multiple speaker IDs for one member deduplicate. Simple-event agenda assignments suppress that member's event-wide count; training uses agenda assignment. Complex events use session assignments exclusively: there is no parent speaker-list column. An assignment is not proof of delivery; external speakers are not matched by name/email |
| Legacy recognition | Existing organisation/offline/engagement award assignments plus explicit `speaker_award_history.member_id` | Assignment `assigned_date`; speaker `awarded_at` | Labels remain legacy recognition/speaker awards, **not competition wins**; revoked speaker recognition excluded. Organisation-only recognition is independent of disabled-member filter and absent from member drill-down |
| Competition wins / shortlists | Unsupported typed recipient projection | None | Existing publication functions return authorised display text, not a verified typed recipient + outcome-date contract. Applicant IDs cannot be assumed to be recipients. This tab never queries outcome/assessment/shortlist tables, guesses names, or exposes unpublished decisions. Publication/retraction/currentness logic remains owned by Awards |
| Downloads | No verified individual-download source | None | Explicit downloads-not-recorded state; resource views are not downloads and are not counted |

### Periods and settings

Dashboard settings use the existing tenant `system_settings` store under the
dedicated `crm_organisation_engagement` key. The standalone report's
`org_engagement_report_types` key is not read or written. Generic entity CRUD
cannot create, mutate, rename into/out of, or delete the dashboard settings key.
Dedicated writes require the above administrative authority, group capability,
JSON and a same-origin request-intent header.

Settings pin existing classification IDs, not names. Their annual `MM-DD`
boundary is explicitly configured; there is no assumed academic start month.
29 February is disallowed because it cannot define a contiguous annual boundary
in every year. End is the day before the following start. Current and previous
academic years are disabled with a setup explanation until configured.
All-time remains safe before setup. Custom dates validate real Gregorian dates
and chronological order. All date-only bounds are inclusive UTC days; source
timestamps are converted to UTC before comparison.

Saves use a deterministic singleton ID on first insert, then compare-and-swap
the stored value with a revision; stale/concurrent saves conflict rather than
silently overwrite. Malformed/duplicate saved settings fail explicitly.

### Retrieval and UI states

Reads are ordered in windows of 500, below the standard PostgREST cap. Referenced
identities use batches of 100. Composite attendance sources use their full stable
key. A source exceeding 50,000 records, returning duplicate page identities or
failing at any stage is an error, not a partial successful total. Response tables
page at 50 rows. Category member names come only from the selected eligible
member set. Filtering is performed before response counts and pagination.

Loading, verified empty, not configured, not recorded, restricted and failed-load
states are separate. Category failures preserve independent successful categories
but remove the failed category's metrics; per-member event counts become null,
not zero. Query identity includes tenant, viewer, organisation, disabled filter,
period, member focus and page. Filter changes remove member focus; identity/org
changes remount the panel. There are no previous-data placeholders. Retry
buttons rerun the failed scope. Underlying records open separately to preserve
the organisation context.

## Verification and remaining evidence gaps

The isolated API tests and browser fixtures exercise synthetic records only.
They do **not** establish installed live schema, production availability,
tenant-wide completeness of login capture, historical affiliation coverage or
accuracy of imported attendance/awards. A fixture passing is not authority to
apply a migration, change tenant settings, amend decisions or enable tracking.

The browser suite mounts both the new panel and the actual
`OrganisationDetailView`, with unrelated CRM services and identity resolution
replaced by isolated fixtures. Dashboard requests use the real handler and source
adapters against the in-memory database. It checks member role-filter/action
preservation, period configuration, member/category pagination, organisation
switches, failed-source retry, truthful timestamps, narrow overflow and
accessibility (including contrast within the new panel). This is not a signed-in
live-tenant verification.

The source fixture projects selected columns. For complex-event parents it also
validates column names against the checked-in entity schema, rejecting unknown
columns. A combined simple-event/complex-session speaker regression checks that
an unsupported parent field cannot hide valid speaking results.

The running application's unauthenticated root currently displays
`Public API Error (404): Tenant not found`; it does not reach the protected CRM
tab. Application startup itself succeeds. Do not change live tenant setup as
part of dashboard verification.

The existing `client/src/lib/eventRegistrationAttendance.test.mjs` regression
has a separate test-harness failure: its VM evaluation references
`registrationGroupMatches` without supplying that helper. The pure attendance
classification cases pass; the failure is not a change to the attendance report.
The report and its production code are unchanged by this release.

Commands:

```sh
node scripts/run-isolated-tests.mjs node --test api/crm/organisation-engagement.test.mjs
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="$(which chromium)" npx playwright test --config=tests/organisation-engagement-dashboard.config.mjs
```

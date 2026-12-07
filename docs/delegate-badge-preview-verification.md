# Delegate rendered badge preview: verification and rollout

**Updated:** 7 December 2026

**Scope:** backend source, deterministic synthetic checks and exact separate-mobile
handoff. No deployment, native integration/build or live operational test writes.

## HTTP 400 investigation: 7 December 2026

### Incident evidence and its limits

Reported request (bodyless, existing bearer session, no `eventId`):

```http
GET /api/mobile/conference?action=badge-preview&eventType=complex&bookingId=<selected booking UUID>
Authorization: Bearer <existing opaque session>
```

- Reported incident: **2026-12-07T08:48:27.476Z**.
- Reported Vercel request ID:
  `arn1::iad1::wpt28-1796633306949-dcbb56fc1bc0`.
- At **2026-12-07T09:01:58.671Z**, read-only Vercel API resolution of both
  `dev.iconn.app` and the previously identified deployment returned HTTP 200:
  **READY `dpl_3XUqSAf7RgDzD9XD3RG5rLVYbtmV`**,
  project `prj_iPFlb9rOOVNVtbobMRR1vyV934lf`,
  branch `mobapp`, commit `7e8cfafe738eb8af1cb21247fc4aa43226ff0bf6`.
  This supersedes the **current-alias** observation in the historical 6 December
  section below, not that section's account of what was observed then.
- Public Git source retrieved at that exact commit matches the workspace
  byte-for-byte for the endpoint handler, badge preview service, Conference
  service and `vercel.json`. The action has its own dispatch/allowlist, forwards
  `bookingId`, and validates `conferenceScope(eventType, bookingId)`. Agenda
  independently validates `conferenceScope(eventType, eventId)`.
- **The incident runtime deployment and rejecting branch are not independently
  request-correlated.** Current alias metadata plus source is not a historical
  request trace. The supplied deployment is the incident candidate, not proof
  of which runtime code handled this request.
- Historical Observability access was already known to return 403 despite
  working metadata access. No unchanged denied queries were repeated; no live
  stream was substituted. The connected Better Stack source was previously
  found not to expose this Vercel telemetry.
- A redacted matching dashboard entry was requested. It was not available
  during this investigation. The **actual server response error text/envelope,
  internal query shape, Conference request ID and rejecting branch remain
  unavailable**. The mobile `response-json` stage does not establish a JSON
  parsing failure; `CONFERENCE_INVALID_REQUEST` is its HTTP 400 classification.

The current source has these distinct 400 branches; none is established as
the incident branch:

| Server error text | Branch |
|---|---|
| `Invalid badge request` | Badge allowlist rejects extra keys or non-string/repeated query values |
| `Valid event type and identifier required` | Badge scope rejects missing/invalid type or booking UUID; agenda uses the same message for its separate event scope |
| `Unknown conference action` | Action dispatch did not produce a recognized result |

To close correlation, obtain the matching dashboard request entry with timestamp,
hostname, method/path, deployment ID/source, HTTP status, redacted server
`error`/`code`, and `X-Conference-Request-Id` if captured. Include a validation
branch only if the log actually records it. Redact authorization/cookies,
attendee/booking identifiers, query values, images and admission codes. Do not
enable body/header dumps to obtain evidence.

### New isolated HTTP evidence

`api/_lib/delegateBadgeHttp.test.mjs` feeds **raw HTTP/1.1 GET bytes** through
Node's real HTTP parser over an in-memory duplex, Express URL/query parsing,
the exported existing `adaptRequest`, and the actual Conference endpoint.
It does not listen on a port, contact a provider or relax the isolation guard.
`getBearerToken`, `getSession`, durable member revocation fences,
`getSessionMember`, role authorization and final session revalidation run for
real. No `readSession`, `readMember`, `readUser` or resolved viewer is injected.
Only the database provider is replaced with synthetic rows, and operational
preparation helpers are forbidden. Rendering uses the shared real PNG renderer
in-process, as in the existing badge suite.

This proves the **repository's development HTTP adapter** with production auth
and handler logic. It is not Vercel's hosted query adapter, an authenticated
hosted request, or evidence about the native application.

Both simple and complex exact requests return the existing `200 data.status=ready`
envelope without `eventId`. Coverage also includes:

- missing, empty, malformed and repeated scope fields; repeated action, unknown
  actions and undocumented assertions;
- agenda's separate required `eventId`, including duplicate rejection;
- preparation-required and not-configured 200 states, and renderer-unavailable
  503, rather than relabeling them invalid requests;
- absent/unknown/expired/revoked bearer sessions and non-bearer session rows;
- foreign tenant/registration, purchaser-only, cancelled/transferred,
  role-excluded and online registrations;
- real session expiry/deletion/generation revocation during rendering, with no
  image disclosed after revalidation fails;
- private/no-store headers and unchanged operational fixture tables.

All provider mutation methods are absent except **synthetic session cleanup**
for the existing auth expiry/revocation behavior. That cleanup is recorded
separately; simulated concurrent auth changes are not preview operations.
No QR issuance/preparation, print, attendance, booking, payment, configuration
or external write is permitted. This is not a claim that auth never deletes
an expired session.

**Result:** credential-free named suite, **135 passed, 0 failed, 0 skipped**:

```sh
env -i PATH="$PATH" node scripts/run-regression-suite.mjs delegate-badge-preview
```

No rejection was reproduced for a valid request, so **no speculative validation
or dispatch repair was made**. The only runtime-file change exports the existing
development adapter function for this regression; behavior and mobile contract
are unchanged. Shared synthetic badge fixtures were extracted for both test
layers. The earlier 128-test result below remains historical.

### Hosted verification remains separate and unperformed

No approved existing delegate session/registration was supplied for this work.
No session impersonation, session-table search, live record creation, QR
preparation, development deployment or production release was attempted.
**Authenticated hosted preview and native/device behavior are not verified.**
No runtime branch can be blamed on the basis of these synthetic results.

The local workflow was restarted successfully after the adapter export. An
unauthenticated local API capture returned `401 AUTHENTICATION_REQUIRED`.
That is only local startup/auth-boundary evidence, not hosted acceptance.

An authorized owner can run the following procedure in their existing approved
delegate harness without passing any credential to chat:

1. Re-resolve `dev.iconn.app` and record its deployment ID and source commit
   immediately before the request. Do not deploy to make it match this work;
   any development release needs separate explicit approval and target checks.
2. Choose an existing owned confirmed complex registration, keeping its actual
   UUID private. Send exactly the GET shown above using the harness's existing
   bearer and tenant-routing **headers**, with no body, `eventId`, extra query
   parameters or redirects. Compare an existing simple registration using
   `eventType=simple` and its own booking ID.
3. Record only UTC start/end, host, verified deployment/source, event type,
   HTTP status, safe server error/code or data status/code,
   `X-Vercel-Id`, `X-Conference-Request-Id`, Cache-Control and Vary.
   Do not log the request Authorization, booking UUID, full response or image.
4. For ready, validate the existing envelope/binding and decode/scan in memory
   offline as described below, then discard image/QR buffers immediately.
   For missing readiness/configuration/preparation, record that exact outcome
   and stop; never prepare/configure/create solely to produce a ready case.
5. Re-resolve the alias afterward to detect movement. Compare the safe request
   IDs with a dashboard entry. If it moved, report the runtime revision as
   unconfirmed unless the dashboard identifies it.
6. Do not manufacture denied live cases by cancelling, transferring or revoking
   a registration. Use synthetic denial/race evidence above. If no approved
   existing session/case is available, retain the explicit hosted-verification gap.

## Schema determination

Before implementation, inspected the existing settings/template loaders and
the existing `202712020001_print_stations.sql` /
`202712010001_badge_templates.sql` definitions. They already provide event-level
`default_template_id`, current published versions and private embedded assets.
The selected approach needs **no schema extension and no migration**.

After implementation, confirmed metadata read-only against the verified existing
`iconn-multi-tenant` Supabase project `lvmzliemqnieeoruhkik`:

- `event_badge_print_settings`: event/tenant binding, enabled flag and default template.
- `badge_template`: current version and archive flag.
- `badge_template_version`: version, definition, hash and render-version fields.
- `badge_template_asset`: hash, MIME, dimensions, byte size and embedded content.
- Aggregate-only counts: **2 published templates, 4 published versions, 2 assets**.

No customer badge content, attendee details, tokens or credentials were read
for these checks. No schema/data changes, station configuration, attendance,
jobs, reprints, emails, bookings, payments or QR preparation were performed.
The existing destination is shared infrastructure; a preview is not isolation.

## Implementation contract

Exact requests, typed discriminated responses and HTTP/status meanings:
[mobile/DELEGATE-BADGE-PREVIEW.md](../mobile/DELEGATE-BADGE-PREVIEW.md) and
[types.ts](../mobile/contracts/delegate-badge-preview-v1/types.ts).

Home and agenda advertise the additive protocol capability without reading
templates or importing the optional badge graph. Literal true means protocol
support, not that every event has an eligible template or available renderer.
Old clients keep their existing response fields. No badge-specific dependency
is added to home/agenda runtime work.

The only accepted request scope is event type + booking ID. Tenant, current
viewer and event are derived server-side. Complex programme coverage is resolved
with the same strict tracks-and-days logic as Conference. Booking QR readiness
is checked before reading the optional complex booking identity table.

Missing persisted identity yields preparation-required; only the existing
explicit idempotent prepare-ticket action may create it. Rendering never calls
that action or any issuance helper. The badge QR's scan-decoded value equals
Conference's raw booking `qr.payload`, not a URL wrapper/session identity.

## Tested safety and limits

The focused named suite includes Conference, booking QR, renderer/flow, staff
preview dispatch/template API and allocation regressions:

**Result:** 128 passed, 0 failed. The separate credential-free worker run passed
both checks (2 passed, 0 failed). No skipped checks in either run.
The focused suite also verifies the actual Supabase query builder with a
synthetic fetch transport, including correct query-stage abort propagation.

```sh
node scripts/run-regression-suite.mjs delegate-badge-preview
```

The general test boundary intentionally rejects arbitrary worker threads.
Worker tests run separately with an **empty environment**, importing only the
renderer/worker and no database/session/operational services:

```sh
env -i PATH="$PATH" node --test scripts/delegate-badge-worker.test.mjs
```

The new endpoint tests use mocked authentication and a database adapter with no
mutation methods. The real production read-only wrapper is additionally tested
against mutation spies: inserts, updates, upserts, deletes, QR preparation,
attendance, jobs, emails, bookings and payments all throw before reaching a
provider. Shared rendering runs for real; `jsqr` is a **root dev-only** decoder,
not a native dependency. No tests contact live attendee records.

| Area | Evidence |
|---|---|
| Simple/complex and multiple owned bookings | PNG scan decoding equals each exact persisted synthetic booking identity |
| Complete versus variable-only | Preprinted blue branding pixel exists in full preview; physical output differs |
| Conditional layouts | One applicable admission QR succeeds; conflicting/missing visible QRs are ambiguous |
| Private assets | Real PNG bytes render; corrupt hash/body fails closed |
| Missing config | No station fallback; missing/deleted/unpublished/archived defaults do not render |
| Ownership/access | Purchaser-only, foreign event, cancelled, revoked and absent session are denied |
| Races | Transfer/cancellation/QR/access/template/config/allocation changes discard rendered bytes |
| Preparation | Missing QR is explicit; legacy complex session tokens are never read; existing Conference preparation regression remains unchanged |
| Privacy | No-store on success/error; no raw payload, email projection, printer, receipt or job metadata |
| Image/resource failure | Invalid PNG, oversized output, source pixel bomb and deadline return no image |
| Worker bounds | Real worker outputs PNG; overload rejected; blocked worker terminated and slot reused |
| Client fixtures | Checked-in simple/complex PNGs independently scan; base64 envelopes match PNG bytes |
| Optional failure | Badge action unavailable does not participate in normal home/agenda requests |

Production constants are enforced at 150 DPI, unchanged physical dimensions,
1,800 px/edge, 3,200,000 pixels, 2,097,152 decoded PNG bytes and 2,796,204 encoded
characters. Render input is limited to 8 MiB JSON / 6 MiB asset bytes; assets
also retain shared 2 MiB each, 8 million pixels each and 16 million aggregate.
Small asset metadata is checked before loading content; actual decoded image
metadata and hash are checked independently. At the schema's 300 mm maximum,
150 DPI gives 1,772 px per edge, inside the delivery limit.

The render worker deadline is **5 seconds**, its JavaScript old-generation heap
limit **128 MiB** (not a bound on native libvips memory), and concurrency **one
per Node process**. Worker environment and inherited Node arguments are empty.
The action deadline is **20 seconds**, within the existing **60-second** Vercel
budget; aborted reads and a final abort check fence late publication. Auth's
existing bounded lookups and module startup occur before the action deadline.
The worker is terminated in all outcomes; there is no persistent image cache.

Freshness is a random, non-secret UUID, not a print receipt or image access key.
Generation time is recorded after successful final checks; expiry is exactly
60 seconds later. No cache/public URL is created. Mobile must discard on access/
identity/focus/background loss even before expiry; TTL is not access authority.

## Fixtures

`mobile/contracts/delegate-badge-preview-v1/` contains:

- `simple.png`, `complex.png`: complete synthetic badges, safe to open.
- `simple-ready.json`, `complex-ready.json`: exact success envelopes and the same PNG bytes.
- `outcomes.json`: all non-ready states and representative HTTP error envelopes.
- `types.ts`: ready/status/error contract.

The success fixtures have fixed **historical** timestamps, intentionally expired.
Tests or mobile development may inject a fake clock; never treat these as live
admission. The tokens are synthetic and do not identify any real booking.
To deliberately regenerate after an approved contract change:

```sh
UPDATE_DELEGATE_BADGE_FIXTURES=1 node scripts/run-isolated-tests.mjs \
  node --test api/_lib/delegateBadgePreview.test.mjs
```

Normal test runs only read the checked-in fixture files.

## Development origin and observed hosting evidence

The retained Conference handoffs identify **https://dev.iconn.app** as the
development API origin. Read-only Vercel inspection at approximately **22:38 UTC,
6 December 2026** resolved that actual hostname to:

- READY deployment `dpl_ABR2MYstvb2zQuNjMHJ1SEu2hpBD`
- project `prj_iPFlb9rOOVNVtbobMRR1vyV934lf`, name `vite-migrate-replit-6`
- branch `mobapp`, source `22d88119cf2c30c35b4f626b301abd869bde48bd`

That available source revision has no badge-preview dispatch or
delegateBadgePreviewV1 discovery. An actual **unauthenticated**, read-only GET to
the badge URL on that hostname returned **401 AUTHENTICATION_REQUIRED** with
private/no-store and the expected Vary headers. This proves the auth boundary
only: an old endpoint can reject before reaching an unknown action.

**The new capability is source-complete here, not verified as deployed.**
No deployment was initiated. A READY old deployment is not feature readiness.
No authenticated hosted badge request or device test was performed.

The local application workflow starts and its Conference URL also returns the
expected unauthenticated 401. A local root-page screenshot showed a development
runtime overlay (`Maximum call stack size exceeded`); earlier logs also showed
tenant-not-found errors for the unmapped preview hostname. This backend task
does not change frontend application code or resolve that browser problem.
No signed-in local UI verification is claimed.

The retained **staff-only** `mobile/src/config.ts`, `mobile/eas.json` and
`mobile/.env.example` currently default to **https://iconn.app**, not the
development host. This does not establish the separate active delegate project's
current build-time override. Its owner must use that project's existing verified
environment configuration, not copy or silently replace this repository's
staff production configuration. No native source/config/dependencies changed.

## Read-only hosted acceptance after separately approved rollout

1. Verify the actual development alias resolves to the approved matching source,
   including the worker's traced shared renderer files and native sharp runtime.
2. Using an existing authorized delegate session in the existing configured app
   or approved harness, GET home/agenda. Require literal delegateBadgePreviewV1
   and bookingQrV1 true; do not infer them from a READY deployment or source.
3. Select an **existing own confirmed booking** and GET badge-preview using only
   event type and booking ID. Use existing tenant-routing/auth headers. Do not
   create records, change templates/stations or grant desk permission.
4. If preparation-required or no applicable template, record the unavailable
   state. Do not POST prepare-ticket, configure a template or create a booking
   solely for this read-only verification.
5. For an existing ready simple/complex case, check returned binding, authored
   proportions/static branding, byte/pixel limits and expiry in memory.
   Independently scan the image **offline** and compare with the existing
   Conference booking ticket payload; do not send it to a scanner/mark endpoint.
6. Use already-existing denied scenarios if available; never cancel/transfer/
   revoke a live ticket just to manufacture a test. Keep synthetic race evidence
   separate from hosted acceptance.
7. Confirm network/request logs contain no image/QR/bearer/payload dumps and
   no operational write calls. Dispose of images immediately after the check.
8. The separate mobile owner must then verify one-step Back, contain fitting,
   old-server fallback, lifecycle cleanup, expired/image/network retry, late-
   response fencing and unchanged-image UP NEXT renewal on physical devices.

If a pre-existing case or approved authenticated session is unavailable, report
that exact gap. Do not manufacture a live registration or claim native success.

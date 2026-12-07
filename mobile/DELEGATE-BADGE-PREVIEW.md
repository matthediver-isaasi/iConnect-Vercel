# Delegate rendered badge preview V1

**Contract:** `delegateBadgePreviewV1`, additive boolean on Conference home and
agenda. Require literal `true`; missing/false means use the existing QR ticket.
This is a backend and handoff delivery, not a second native screen.
Canonical types: [types.ts](contracts/delegate-badge-preview-v1/types.ts).

## Request and outcomes

Use the existing configured API origin and opaque bearer session, including the
existing tenant-routing header when using a shared development host:

```http
GET /api/mobile/conference?action=badge-preview&eventType=simple&bookingId=20000000-0000-4000-8000-000000000001
Authorization: Bearer <existing opaque session>
```

Only `action`, `eventType` and `bookingId` are accepted. Repeated parameters,
eventId, station, session, QR, member, tenant and email assertions are rejected.
The server derives the event from the owned booking. No desk grant is required.
Ordinary home/agenda requests do not read badge configuration or load rendering.

For complex registrations use the same bodyless GET with `eventType=complex`
and the selected **booking UUID**. Do not add agenda's `eventId`.
An HTTP 400 classified as `CONFERENCE_INVALID_REQUEST` (including at a mobile
`response-json` stage) does not identify a JSON decoding failure or a specific
server branch. Capture the safe error envelope and request IDs, not bearer,
booking, image or QR content. See the 7 December investigation in the
[verification record](../docs/delegate-badge-preview-verification.md) for
isolated HTTP evidence and the still-separate hosted correlation gap.

All responses have `Cache-Control: private, no-store, must-revalidate` and
`Vary: Cookie, Authorization, Host`. Do not log response images or admission QR.

| HTTP | Envelope | Meaning |
|---|---|---|
| 200 | `{data:{status:"ready",…}}` | Complete current event-design PNG |
| 200 | `not_configured / BADGE_NOT_CONFIGURED` | No enabled authoritative published event default, missing/deleted/unpublished template |
| 200 | `disabled / BADGE_DISABLED` | Event settings disabled or registration badge explicitly false |
| 200 | `ambiguous / BADGE_AMBIGUOUS` | No single visible admission QR layout, or a different QR field is visible |
| 200 | `preparation_required / BADGE_PREPARATION_REQUIRED` | No persisted booking admission code; explicitly prepare ticket first |
| 200 | `unsupported / BADGE_QR_UNSUPPORTED` | booking-QR-v1 readiness absent |
| 503 | `unavailable / BADGE_RENDERER_UNAVAILABLE` | Optional renderer/read failure |
| 503 | `unavailable / BADGE_TEMPLATE_INVALID` | Invalid published definition, missing/corrupt asset |
| 503 | `unavailable / BADGE_LIMIT_EXCEEDED` | Resource or output bound exceeded |
| 503 | `unavailable / BADGE_RENDER_TIMEOUT` | Rendering deadline exceeded |
| 503 | `{error,code:"BADGE_RENDERER_UNAVAILABLE"}` | Optional badge module cannot load |
| 400 | `{error,code:"CONFERENCE_INVALID_REQUEST"}` | Invalid or extra request parameters |
| 401 | `{error,code:"AUTHENTICATION_REQUIRED"}` | Session absent/revoked |
| 403 | `{error,code:"CONFERENCE_ACCESS_FORBIDDEN"}` | Current access denied |
| 404 | `{error,code:"CONFERENCE_NOT_FOUND"}` | Missing/foreign/purchaser-only/cancelled registration or event |
| 409 | `{error,code:"CONFERENCE_TICKET_INELIGIBLE"}` | Online event or event QR disabled |
| 409 | `{error,code:"BADGE_PREVIEW_CHANGED"}` | Binding, entitlement, details, QR or template changed while rendering; retry |
| 503 | `{error,code:"CONFERENCE_UNAVAILABLE"}` | Eligibility cannot be verified |

Every data status includes `delegateBadgePreviewV1:true`, `eventType`, `eventId`,
`bookingId`; non-ready states include `code` and no image. `ready` adds:

```text
template: { id, version }                 // current published event default
image: { mimeType:"image/png", base64, pixelWidth, pixelHeight,
         widthMm, heightMm, aspectRatio } // aspectRatio = widthMm / heightMm
generatedAt, expiresAt                   // ISO UTC, 60-second lifetime
freshnessId                              // random non-secret comparison ID
```

The QR encodes exactly the raw persisted Conference booking ticket `qr.payload`,
not the staff web check-in URL and never a placeholder or legacy session token.
Only the existing explicit POST `prepare-ticket` may prepare missing identities.
Then fetch again. Do not auto-prepare in a refresh loop.

## Authoritative design and security

Use `event_badge_print_settings.default_template_id` and that template's current
published version. Station-specific designs do not establish an event design;
archived templates are not-configured.
no station is selected/read. Settings `enabled:false` disables this preview.
Station requirements, automatic/manual triggers and copies have no effect here.
Shared renderer conditions resolve against current attendee data. Exactly one
visible `qr_code` QR is required; conflicting/missing/conditional-hidden QRs
return ambiguous rather than silently producing an unusable admission badge.
Preprinted/static layers are included via `target:"preview"`, even when physical
printer output is variable-only. Geometry and branding are not approximated.
This is a current event preview, **not a retained printed station/job snapshot**.

Ownership, confirmed status, tenant/event identity, current My Tickets access,
and complex programme tracks/days are verified before rendering and again before
returning bytes. A changed authorized snapshot is discarded. Purchaser member
IDs never authorize another attendee. No supplied identity assertion is accepted.
This GET cannot create QRs, attendance, print jobs/receipts/audits, emails, bookings
or payments. It uses no public storage, image URL, persistent cache or remote fetch.
No printer/receipt/raw payload/contact projection is returned.

## Limits

150 DPI; physical dimensions unchanged. At most 1,800 px per edge and 3,200,000
pixels; PNG at most 2,097,152 decoded bytes / 2,796,204 base64 characters.
Render input at most 8 MiB JSON and 6 MiB total embedded asset bytes; each
asset retains the shared 2 MiB limit, max 8 million source pixels per image,
16 million source pixels total. Rendering runs in a terminable worker with a
5-second deadline and a 128 MiB JavaScript heap limit. One render per process
at a time; excess concurrent requests return renderer-unavailable.
The whole badge action has a 20-second response deadline (hosting budget 60s).
Failures never invalidate tickets or block normal home/agenda.

## Required mobile lifecycle

The existing separate delegate ticket page owns integration. Preserve its booking
selection, session allocation, one-step Back and existing visual theme. Show the
full image with **contain** fitting at authored aspect ratio, never crop/stretch.
Do not add Print, Reprint, Mark attended or station controls.

Keep base64/decoded image in memory only; disable disk/network image caching.
Scope it by environment origin + account + tenant + event type/id + booking ID.
Fence each request with a generation and abort on replacement; validate all
returned binding/dimensions/MIME/limits and expiry before installation. A late
response cannot restore an image after cleanup. Do not forward bearer to image
URLs; this contract has none.

Clear image and increment generation on background, focus loss, logout, identity/
tenant/environment/booking changes or access loss. Revalidate on foreground/focus.
During routine UP NEXT refresh keep the unchanged, still-authorized and unexpired
image while renewing; do not blank it just because home refreshed. On expiry hide
it until a successful authorized refresh. Use server time/receipt elapsed time,
not an uncorrected device wall clock; do not extend TTL on failed requests.

Show loading initially, retry for transient failures, and an image-decode error
with retry. Clear immediately on 401/403/404/409; never retain after eligibility
loss. A network/503 refresh may retain an authorized image only until its existing
expiry. Background cleanup always wins over renewal.

For old servers or disabled/not-configured/ambiguous/unsupported/unavailable badge
states offer the existing valid QR ticket, clearly labelled **“QR ticket — full
event badge unavailable”**. Keep agenda and session allocations usable. Never call
an invented native card the printed badge. A preparation-required state may offer
the existing explicit ticket-preparation action, then retry this GET.

## Fixtures, verification and rollout

See `contracts/delegate-badge-preview-v1/` for typed envelopes and synthetic
fixtures, and `docs/delegate-badge-preview-verification.md` for evidence and
read-only hosted verification instructions. Source capability is not hosted
readiness, physical-device acceptance or deployment approval.

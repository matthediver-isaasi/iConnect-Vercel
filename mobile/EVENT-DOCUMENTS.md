# Mobile handoff: event documents on the agenda

**Source inspection:** 6 December 2026.
**Scope:** Existing event-level public documents, for simple and complex events.
**Implementation status:** Existing API contract; no backend change or migration
was made for this handoff. Availability on the configured hosted environment
must be checked separately. This is unrelated to push notifications.

## Requests

After the authenticated agenda has established the selected event, use its
`data.event.id` and `data.event.type`:

| Event type | Method | Relative URL |
|---|---|---|
| `simple` | GET | `/api/public/event?id=<eventId>` |
| `complex` | GET | `/api/public/complex-event?id=<eventId>` |

These are **public event-detail endpoints**, not mobile conference actions.
They do not require a bearer token to retrieve document metadata. Continue
using the existing authenticated conference API for delegate agenda eligibility,
session allocation, tickets and QR codes. Never derive those from public tickets.

### Tenant context

Unlike `/api/mobile/conference`, these public endpoints resolve the tenant from
the request host or the existing public `tenant`/`domain` parameters, not the
mobile bearer session.

When using the shared configured API origin `https://dev.iconn.app`, include
`tenant=<currentTenantSlug>` from the application's established tenant context:

```http
GET /api/public/event?id=<eventId>&tenant=<currentTenantSlug>
GET /api/public/complex-event?id=<eventId>&tenant=<currentTenantSlug>
```

For example, the BNMS tenant parameter is `tenant=bnms`. Do not hard-code one
tenant throughout the app. On a tenant-specific wildcard host, the host's
tenant is authoritative; parameters cannot switch it to a different tenant.
Prefer the ID parameter: `slug` is also interpreted by the tenant resolver.

The tenant parameter selects **public metadata**, not authenticated ownership.
No member ID, email, booking ID or staff permission is needed for these documents.

## Exact existing response fields

Both public endpoints return a **top-level object**, not `{ "data": ... }`.
Other event fields are omitted from this illustrative, non-live example:

```json
{
  "id": "<selected-event-id>",
  "title": "Example conference",
  "documents_section_title": "Programmes",
  "attached_documents": [
    {
      "id": "<authored-document-id>",
      "label": "Conference programme",
      "url": "https://example.invalid/programme.pdf",
      "file_name": "programme.pdf",
      "mime_type": "application/pdf",
      "size": 245760
    }
  ]
}
```

```ts
type EventDocument = {
  id?: string;
  label?: string | null;
  url: string;
  file_name?: string | null;
  mime_type?: string | null;
  size?: number | null; // bytes
};

type PublicEventDocuments = {
  id: string;
  documents_section_title: string | null;
  attached_documents: EventDocument[];
};
```

The API returns the stored document objects without normalising their fields;
be tolerant of missing optional properties in older entries. Non-array stored
document collections are returned as `[]`. The section title is nullable.
There is no document-specific capability/version flag or pagination.

The current private
`GET /api/mobile/conference?action=agenda&eventType=…&eventId=…` response does
**not** expose these fields. Do not wait for them on `data.event`, invent a
`documentsV1` flag, or call `prepare-ticket` to load documents.

## Native presentation

1. Load documents independently from agenda/ticket/speaker rendering. Their
   request must not block or replace an otherwise working agenda.
2. Preserve the array's authored order. This is one collection for the whole
   parent event, not a session-to-document allocation list. Do not duplicate it
   on every session card or filter it by selected ticket/track.
3. Use the trimmed `documents_section_title`, falling back to `Documents`.
4. Omit null/malformed entries and entries without a usable URL. Show a label
   using `label || file_name || "Document"`. Use `id || url` for identity.
5. Show file type and formatted byte size when available. Never render labels
   or filenames as HTML.
6. Detect PDFs using `mime_type` case-insensitively. Open them in the app's
   supported document/browser viewer, with an external-viewer fallback. Open
   other types through a supported browser/platform handler; do not assume
   every upload is a PDF.
7. Resolve relative URLs against the configured API origin; accept only
   HTTP(S) destinations. Do not attach the API bearer token to document URLs,
   external viewers, third-party hosts or redirects.
8. Hide the section after a successful response with no valid documents.
   A request failure is not an authoritative empty collection: retain the
   agenda and offer a document retry/unavailable state.

The exact placement within the agenda is owned by the mobile project. Keep
the existing sponsors/tickets/speakers arrangement intact.

## Lifecycle, errors and privacy

- Key requests/cache by environment, tenant, event type and event ID.
- Ignore late responses after the user changes event or tenant.
- Refetch on agenda refresh/re-entry so edited titles, ordering and removals
  become visible. Do not claim realtime document subscriptions exist.
- Public endpoints return `404` for missing tenant/event and events not allowed
  by their public-detail status rules; they can also return server errors.
  Do not reinterpret a document lookup failure as loss of delegate registration.
- Simple public detail currently allows published, TBC, immediate and draft
  statuses; complex detail allows published, TBC and draft. Do not reimplement
  these lists in mobile or bypass them with an entity/admin endpoint.
- These existing uploads are **public assets**, already displayed on the public
  event pages. This handoff does not make them attendee-private, introduce
  signed downloads, or expose the separate resource library.
- No upload/edit/delete controls, migrations, secrets, Expo setup, native
  signing changes or backend deployment are required by this existing contract.
  Shipping mobile UI remains the separate mobile project's responsibility.

## Acceptance checks

- Simple and complex events show the same labels, files and order as the web.
- Custom/blank headings, multiple documents, no documents and optional missing
  metadata behave correctly.
- PDF and non-PDF opening, broken links and unsupported file handlers fail
  gracefully without affecting the agenda.
- Switching tenant/event cannot display a previous event's late response.
- Shared-origin tenant resolution works without a tenant-specific hard-code.
- Ticket selection does not change the event-wide documents.
- Removing/reordering/renaming an existing document is reflected on refresh.
- No bearer token is sent to document hosts.

## Source references

- `client/src/components/events/EventDocumentsManager.jsx`: authored object
  shape, labels, ordering and public-upload behaviour.
- `client/src/components/events/PublicDocumentsSection.jsx`: existing web
  heading, label and PDF-viewer behaviour.
- `api/public/event.js`, `api/public/complex-event.js`: public request and
  top-level response contracts.
- `api/_lib/tenantResolver.js`: public tenant resolution.
- `api/_lib/conferenceService.js`: current authenticated agenda projection,
  which does not include event documents.

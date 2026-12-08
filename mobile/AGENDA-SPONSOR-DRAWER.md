# Mobile handoff: Agenda sponsor detail drawer

**Status:** contract confirmed and **already live on `dev.iconn.app`**. No backend code change, database migration, or deployment is required.

## Endpoint and response contract

Use the existing public, tenant-scoped endpoint already called by the mobile agenda screen:

```http
GET /api/public/event-sponsors?event_id=<eventId>&event_type=<simple|complex>&tenant=<tenantSlug>
```

- `event_id` (required): event UUID.
- `event_type` (optional, defaults to `simple`): `simple` or `complex`.
- `tenant` (optional when resolved by host): tenant slug.
- Authentication: none required (unauthenticated public endpoint).

### Response shape (unchanged)

```ts
type EventSponsorsResponse = {
  sponsors: EventSponsor[];
  categories: EventSponsorCategory[];
  assignments: EventSponsorAssignment[];
};

type EventSponsor = {
  id: string;                 // UUID, non-null
  name: string;               // non-null
  logo_url: string | null;
  website_url: string | null; // may omit http(s):// scheme; normalize before opening
  description: string | null; // plain text
};

type EventSponsorCategory = {
  id: string;                        // UUID, non-null
  name: string;                      // non-null
  display_order: number | null;      // ascending display order
  legacy_category_id: string | null; // optional alias for older assignment references
};

type EventSponsorAssignment = {
  sponsor_id: string;                // UUID, non-null -> matches sponsors[].id
  category_id: string | null;        // matches categories[].id or categories[].legacy_category_id
  sponsorship_detail: string | null; // plain text (e.g. "Lunch", "Exhibition")
};
```

When an event has no sponsor assignments, the endpoint returns:

```json
{ "sponsors": [], "categories": [], "assignments": [] }
```

## Confirmed backend rules

1. **No additional fields exist:** The backend does not store contact name/email/phone, stand/booth number or location, tagline, social links, or sponsor documents/links. Do not expect or request extra fields.
2. **Plain text only:** Both `sponsors[].description` and `assignments[].sponsorship_detail` are authored via plain text inputs in the admin UI (no rich-text editor) and rendered as plain text on web. Render both directly as plain text — do not run an HTML or Markdown parser. Preserve line breaks (`\n`) if present.
3. **Website URL normalization:** `sponsors[].website_url` is stored as entered by staff and can omit the URL scheme (e.g. `www.example.com`). Before showing or opening the website CTA:
   - Trim whitespace; treat empty string as absent.
   - If the value has no scheme (`!/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(url)`), prepend `https://`.
   - Parse and allow only `http:` and `https:` protocols (ignore/hide non-HTTP schemes such as `javascript:` or malformed URLs).
4. **Category resolution:** Resolve each `assignment.category_id` against `categories[].id`, with fallback to `categories[].legacy_category_id`. If `category_id` is `null` or unmatched, treat the assignment as uncategorised (omit the category pill in the drawer; in grouped lists, fall back to "Other Sponsors" when categorised sponsors exist).
5. **Multiple assignments per sponsor:** The database currently enforces `UNIQUE (tenant_id, event_id, event_type, sponsor_id)`, so a sponsor has at most one row in `assignments[]` per event today. Still, keep the flat agenda carousel/sticky logo deduplicated by `sponsor.id` and collect all matching rows in the drawer via `assignments.filter(a => a.sponsor_id === sponsor.id)` so mobile stays forward-compatible if multi-category assignments are ever enabled.
6. **Public / privacy boundary:** Every returned field is safe for unauthenticated, tenant-scoped public display. Internal fields (`tenant_id`, `organization_id`, `created_at`, billing/sales/staff data) are never returned.

## Drawer behaviour and layout guidance

Match the pull-up sheet pattern used for the speaker profile drawer:

- **Trigger:** Tapping a sponsor card in the agenda carousel or the sticky sponsor logo opens the sponsor detail drawer instead of launching the external browser directly.
- **Header:**
  - Sponsor logo (`logo_url`) in a contained frame (`resizeMode="contain"`), with a neutral fallback placeholder/initials if `logo_url` is null or fails to load.
  - Sponsor `name`.
  - Category badge(s) resolved from the sponsor's matching `assignments[]` rows (ordered by `categories[].display_order` ascending, then `name`).
- **Event sponsorship details:**
  - For each matching assignment with a non-empty `sponsorship_detail` (trimmed), display the sponsorship detail (paired with its category name when multiple assignments exist).
  - Hide this section when no assignment has a non-empty `sponsorship_detail`.
- **About / description:**
  - Display the full `sponsors[].description` (untruncated, scrollable inside the sheet) when non-empty.
  - Hide this section when `description` is null or blank.
- **Website action:**
  - Render a primary external-link button (e.g. "Visit website") when `website_url` normalizes to a valid `http:`/`https:` URL.
  - Hide the button when `website_url` is null, blank, or invalid.
- **Minimal-data state:** A sponsor with only `name` (no logo, no category, no `sponsorship_detail`, no `description`, no `website_url`) must still open cleanly without empty section headers or broken links.

## Sanitised example

```json
{
  "sponsors": [
    {
      "id": "11111111-1111-4111-8111-111111111111",
      "name": "Acme Diagnostics",
      "logo_url": "https://cdn.example.com/sponsors/acme.png",
      "website_url": "www.acme-diagnostics.example",
      "description": "Supporting clinical imaging teams across the UK with diagnostic software and training."
    }
  ],
  "categories": [
    {
      "id": "22222222-2222-4222-8222-222222222222",
      "name": "Gold Sponsor",
      "display_order": 1,
      "legacy_category_id": null
    }
  ],
  "assignments": [
    {
      "sponsor_id": "11111111-1111-4111-8111-111111111111",
      "category_id": "22222222-2222-4222-8222-222222222222",
      "sponsorship_detail": "Networking lunch sponsor"
    }
  ]
}
```

## Verification checklist for mobile

- Tapping a sponsor card or sticky sponsor logo opens the pull-up drawer rather than navigating directly to the website.
- `website_url` without a scheme (e.g. `www.acme-diagnostics.example`) opens as `https://www.acme-diagnostics.example`; invalid or non-`http(s)` URLs do not render a broken button.
- `description` and `sponsorship_detail` render as plain text without HTML parsing, and optional fields collapse cleanly when `null` or empty.
- Category resolves via `categories[].id` or `legacy_category_id`, and uncategorised sponsors open cleanly without a category badge.
- Multiple assignments for one `sponsor_id` (unit-test fixture) all render in the drawer while the agenda carousel stays deduplicated by `sponsor.id`.

# Mobile agent handoff: Event Announcements Rich Content (Cover Image, Links & File Attachments)

**Status:** backend and web composer implemented in source (`api/_lib/eventAnnouncements.js`, `api/_lib/eventAnnouncementsApi.js`, `client/src/pages/EventAnnouncements.jsx`). Install migration `supabase/migrations/202801150002_event_announcement_rich_content.sql` and deploy the matching backend before live mobile testing.

This extends the existing foreground inbox contract in `mobile/EVENT-ANNOUNCEMENTS.md`. `shared/announcementInbox.js` already passes through additive fields on `items`, so no changes to the polling controller are required.

---

## 1. Capability gating

Check `GET /api/mobile/announcements?action=capabilities`:

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "user-id" },
    "eventAnnouncementsV1": true,
    "pushRegistrationV1": false,
    "announcementRichContentV1": true,
    "foregroundInbox": {
      "transport": "polling",
      "pollIntervalSeconds": 20,
      "backgroundPolling": false
    }
  }
}
```

- When `announcementRichContentV1 === true`, `action=list` and `action=detail` include additive `coverImage`, `links`, and `attachments` fields on every announcement object.
- When `announcementRichContentV1` is `false` or absent (older backend), treat `coverImage` as `null` and `links` / `attachments` as `[]` and render plain title/body exactly as before.

---

## 2. Additive fields on `action=list` and `action=detail`

Both `GET /api/mobile/announcements?action=list` (`data.items[]`) and `GET /api/mobile/announcements?action=detail` (`data.announcement`) include:

```ts
export type AnnouncementCoverImage = {
  /** Short-lived (~15 min) signed HTTPS URL from private storage. Never cache permanently. */
  url: string;
  fileName: string;
  mimeType: string;
};

export type AnnouncementLink = {
  /** Organiser-provided button/link label (1–80 chars). */
  label: string;
  /** Validated http(s) URL. */
  url: string;
};

export type AnnouncementAttachment = {
  /** Attachment UUID — pass to action=attachment-download to mint a signed download URL. */
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

// Additive properties on Announcement:
export type RichAnnouncement = Announcement & {
  coverImage?: AnnouncementCoverImage | null;
  links?: AnnouncementLink[];
  attachments?: AnnouncementAttachment[];
};
```

**Important storage & caching rule:**
- Cover image URLs are short-lived signed URLs (~15 minutes) pointing to private tenant storage. Always use the fresh `coverImage.url` returned by `action=detail` when opening an announcement (and do not persist signed URLs across sessions or logout).

---

## 3. Downloading a file attachment

```http
GET /api/mobile/announcements?action=attachment-download&announcementId=<uuid>&attachmentId=<uuid>
Authorization: Bearer <token>
```

The server re-verifies tenant scope and confirmed-booking eligibility for the parent event before minting a 60-second signed download URL.

Response (`200 OK`):

```json
{
  "data": {
    "scope": { "tenantId": "tenant-uuid", "userId": "user-id" },
    "announcementId": "<announcement-uuid>",
    "attachmentId": "<attachment-uuid>",
    "fileName": "programme.pdf",
    "mimeType": "application/pdf",
    "sizeBytes": 120450,
    "downloadUrl": "https://.../storage/v1/object/sign/private-uploads/...",
    "expiresInSeconds": 60
  }
}
```

Open `downloadUrl` via the native browser/in-app document viewer or share/save sheet (matching the existing Member Groups `resource-download` flow). Always verify `response.data.scope` matches the active authenticated scope before opening `downloadUrl`.

---

## 4. Recommended Mobile UX Specification

1. **Announcements list card (`action=list`):**
   - If `item.coverImage?.url` is present, display a clean rounded cover image banner (16:9 or ~140–160pt height, `resizeMode="cover"`). If the image fails to load (e.g. expired signed URL after long idle), hide the image frame gracefully or refresh the feed.
   - Show compact subtle metadata badges when `(item.links?.length || 0) > 0` or `(item.attachments?.length || 0) > 0` (e.g. link icon + count, paperclip icon + count) so delegates can see at a glance that the announcement includes resources.

2. **Announcement detail screen (`action=detail`):**
   - Preserve the existing detail-first read flow (`GET action=detail` -> verify scope -> `POST action=read` -> refresh inbox).
   - Render `announcement.coverImage?.url` as a full-width hero image above the title (with graceful fallback if null).
   - Render `announcement.title` and `announcement.body` as plain text (unchanged).
   - **Links section** (render only when `links.length > 0`):
     - Render each `{ label, url }` as a tappable link row/button with an external-link icon; tapping opens `url` via `Linking.openURL` / in-app browser (only `http:` / `https:`).
   - **Attachments section** (render only when `attachments.length > 0`):
     - Render each `{ id, fileName, mimeType, sizeBytes }` as a file row showing filename, formatted size, and a download/open icon.
     - Tapping calls `GET /api/mobile/announcements?action=attachment-download&announcementId=<id>&attachmentId=<att.id>`, shows a brief per-row spinner, verifies `scope`, and opens `downloadUrl`.

3. **Error handling for attachment download:**
   - `401`: route to re-authentication (same as existing inbox).
   - `403` / `404`: show a brief inline notice (*"This attachment is no longer available"*) without crashing the detail screen.
   - `503` / network failure: show a retryable toast/banner.

---

## 5. QA Checklist for Mobile Agent

- [ ] Plain text announcements (no cover image, no links, no attachments) render identically to v1.
- [ ] Announcements with a cover image show the cover banner on both the inbox list card and detail view.
- [ ] Tapping a link attachment opens the target `https://` URL cleanly.
- [ ] Tapping a file attachment fetches a fresh 60-second signed URL via `action=attachment-download` and opens/downloads the file.
- [ ] Scope mismatch, logout, or tenant switch clears all cached announcements and signed URLs immediately.
- [ ] Older backends without `announcementRichContentV1: true` continue to render inbox announcements cleanly without errors.

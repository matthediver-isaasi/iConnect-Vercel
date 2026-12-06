# Mobile handoff: event chat avatars

**Status:** backend and web source implemented. No database migration is
required; existing DEST profile columns were verified. Deploy the matching
backend before expecting populated fields. Native implementation and publishing
belong to the separate mobile project. This is not authenticated deployed-response
or device verification.

## Existing endpoints, additive response fields

Continue using the configured API origin and authenticated bearer session with
`/api/event-messaging`. There is no new profile lookup endpoint and no new
permission. Continue requiring `eventMessagingV1 === true` and the existing
staff/delegate eligibility checks.

The following actions add the nullable fields below:

| Method/action | Added fields inside `data` |
|---|---|
| GET `messages` | `messages[].sender.avatarUrl`, `thread.member.avatarUrl`, `thread.lastMessage.sender.avatarUrl` when present |
| GET `threads` (staff) | `threads[].member.avatarUrl`, `threads[].lastMessage.sender.avatarUrl` when present |
| GET `own-thread` (delegate) | `thread.member.avatarUrl`, `thread.lastMessage.sender.avatarUrl` when the thread exists |
| POST `send` | `message.sender.avatarUrl`, also on idempotent replays |

These content responses also add `data.messageAvatarsV1: boolean`:
- `true`: the backend supports and completed the avatar lookup. A person may
  still have `avatarUrl: null`.
- `false`: optional profile enrichment was unavailable/timed out. Messages,
  read state and confirmed sends remain valid; show initials.
- absent: older backend. Show initials; do not block chat or fabricate URLs.

The flag is on content responses, **not** the capabilities response.
Summary, read acknowledgements, saved answers and realtime-token are unchanged.

```ts
type ChatSender = {
  id: string; // Existing opaque actor key, not an image path or session token.
  role: "staff" | "delegate";
  name: string;
  avatarUrl?: string | null;
};
type ChatThreadMember = {
  id: string;
  name: string;
  avatarUrl?: string | null;
};
```

Illustrative excerpt only; not live identities, image links or message data:

```json
{
  "data": {
    "messageAvatarsV1": true,
    "messages": [
      {
        "sender": {
          "id": "<opaque-staff-key>",
          "role": "staff",
          "name": "<staff display name>",
          "avatarUrl": "<HTTPS image URL or root-relative path>"
        }
      },
      {
        "sender": {
          "id": "<opaque-attendee-key>",
          "role": "delegate",
          "name": "<attendee display name>",
          "avatarUrl": null
        }
      }
    ]
  }
}
```

## Native implementation

1. Add a small, fixed-size circular avatar next to **each** message, both staff
   and attendee. Web uses 32px. Preserve the mobile app's existing own/other
   alignment rather than changing ownership rules based on role.
2. Read the avatar from **that message's** `sender.avatarUrl`. Never put the
   thread attendee photo beside staff messages or reuse the first staff
   member's photo for other responders.
3. Keep `sender.name` visible. Use initials from that name when the URL is
   absent/null, unsupported, or the image fails to load. Reserve the same
   dimensions so image loading cannot shift the chat.
4. Root-relative paths must resolve against the **configured API origin**,
   not an Expo development host. Preserve valid absolute HTTP(S) image URLs.
   Reject protocol-relative URLs, embedded credentials, backslashes, control
   characters and unsupported schemes. Do not use a third-party avatar service.
5. Treat images as decorative when the visible sender name already identifies
   the person. Reset image-error state if the URL changes.
6. Do not attach the chat bearer token or cookies to arbitrary image hosts.
   The server returns existing display URLs; it does not mint private-file
   access. Failed/expired images use initials, not a private-file signing call.
7. Optionally show `thread.member.avatarUrl` in the conversation header/list.
   `thread.lastMessage.sender.avatarUrl` is the last responder's photo, which
   may be a different person.
8. Keep existing ids-only realtime subscriptions. On a signal, normal message
   reads deliver updated avatars. There is no profile-photo realtime signal.
   A local pending send may show initials until its confirmed response arrives.
9. Merge by message id/sequence as before, retaining refreshed sender fields.
   Scope any cached avatar data to the authenticated viewer, tenant and API
   environment; clear it on logout or scope change. Do not log image URLs,
   message bodies or bearer tokens.

## Identity and rollout notes

- Attendees and member-role staff use their tenant-scoped member profile photo.
- Team staff use their unified identity avatar only after an active membership
  link to this tenant is verified. Legacy team ids need an explicit identity
  link. A unique explicitly linked member photo can provide a fallback.
- No matching by email, display name, ticket purchaser or organisation occurs.
- Missing/inactive/foreign/ambiguous links return null as appropriate. Do not
  override this by searching other profiles in the native client.
- Images reflect **current profile photos**, including on old messages; stored
  sender ids and display-name snapshots remain unchanged.
- Choosing a saved answer still sends as the actual responding staff member;
  never use the answer creator's photo as sender identity.

## Acceptance checks

- Staff and attendee messages show their own images; several staff responders
  retain distinct photos/names.
- Missing, broken and expired images show initials without broken-image icons
  or layout jumps.
- Existing message history, new sends, replayed sends and live refresh use the
  same fields. Optional avatar failure never causes a confirmed message to be
  resent with a new clientMessageId.
- Relative paths work on the configured environment; switching environments or
  tenants does not retain another tenant's photos.
- Older backends without these fields still support chat normally.

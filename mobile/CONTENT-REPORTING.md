# iConnect Aire: app changes before store submission (hand-off)

| Change | App work needed |
|---|---|
| Members-only group cards (below) | Yes |
| Report buttons (below) | Yes |
| Refused offensive content (below) | Yes |
| Support, privacy and terms links (below) | Yes |
| Connection chat privacy wording (below) | Only if the app has its own copy of the wording |
| Team-login fixes for Directories, Learning and other modules | None, server only |
| Web AI service now needs sign-in | None, unless the app calls `/api/integrations/invoke-llm`; if it does, send the usual bearer token |

## Members-only group cards

**Problem:** tapping some Member Group cards opens the group and immediately returns with "This group is no longer available". The group exists; it is listed but only its members may open it.

`GET /api/mobile/member-groups?action=list` now returns `canOpen` on each card (needs the website release).

- `canOpen: false`: keep the card in the list, make it non-tappable (including its name and image) and show a disabled "Available to group members" button. Do not call `detail`.
- `canOpen: true`: as now.
- Field absent (older server): as now.
- A `404` `MEMBER_GROUPS_NOT_FOUND` can still happen (group closed or changed since the list loaded); keep the current handling and refresh the list.

## Support, privacy and terms links

Open in the system browser. They work without signing in, once the website release is live.

| Link | Address |
|---|---|
| Support | `https://www.isaasi.co.uk/aire/support` |
| Privacy policy | `https://www.isaasi.co.uk/aire/privacy` |
| Terms and conditions | `https://www.isaasi.co.uk/aire/terms` |

- Put all three in the app's menu or settings.
- On the sign-in screen add: "By signing in you agree to the Terms and Conditions and Privacy Policy", with both as links. Apple expects apps with user content to have terms that rule out objectionable content.
- Use the support and privacy addresses in App Store Connect.

## Connection chat privacy wording

Show `data.privacyNotice` from `connection-messages` exactly as returned. It now says messages are automatically checked for offensive content. Remove any hard-coded "private" wording.

# "Report" for posts and messages

## Why

Apple App Review Guideline 1.2 expects apps with user-written content to let people **report** it and **block** abusive users. Blocking exists already for member connections. This adds reporting. The server side is built; the app needs the buttons and the sheet.

The server changes need releasing to the environment the app uses. No database change.

## Where the Report control goes

| Screen | Show "Report" on | Do not show on |
|---|---|---|
| Member group forum thread | Every post, including the first | n/a |
| Member connection chat | The other member's messages | Your own messages |
| Event chat (Help / Desk) | Messages from the other side: delegate view reports `staff` messages, staff view reports `delegate` messages | Messages from your own side |

Use a long press **and** a visible "…" menu on each message or post, so a reviewer can find it.

On the connection chat, keep **Block** (and Unblock in the blocked list) easy to find: the conversation header menu, shown when `connection.canBlock` is true. After a successful report there, offer "Block this member".

## Only show it when the server supports it

Show the control only when the response you already load has `reportingV1: true`:

- forum: `GET /api/mobile/member-groups?action=forum-posts…` → `data.reportingV1`
- connection chat: `GET /api/mobile/member-groups?action=connection-messages…` → `data.reportingV1`
- event chat: `GET /api/event-messaging?action=capabilities` → `data.reportingV1` (also require `eventMessagingV1`)

## The report sheet

Title "Report". One required reason, one optional comment (1,000 characters maximum), Cancel and **Send report**.

| `reason` | Label |
|---|---|
| `harassment` | Harassment or bullying |
| `hate` | Hate speech or discrimination |
| `sexual` | Sexual or explicit content |
| `spam` | Spam or scam |
| `other` | Something else |

Under the form: "This sends the message and your comments to the iConnect support team." (say "post" for forum posts). This matters in connection chats, which are otherwise private.

## Requests

All are `POST`, `Content-Type: application/json`, with the usual `Authorization: Bearer <token>`. Send only ids and the person's choice. The server reads the content itself.

### Forum post

`POST /api/mobile/member-groups`

```json
{ "action": "report-forum-post", "groupId": "uuid", "threadId": "uuid", "postId": "uuid",
  "reason": "harassment", "details": "optional" }
```

`postId` is `records[].id` from `forum-posts`.

### Connection message

`POST /api/mobile/member-groups`

```json
{ "action": "report-connection-message", "groupId": "uuid", "connectionId": "uuid", "messageId": "uuid",
  "reason": "spam", "details": "optional" }
```

`messageId` is `records[].id` from `connection-messages`. It still works after blocking or disconnecting (archived chats), so keep Report there.

### Event chat message

`POST /api/event-messaging`

```json
{ "action": "report", "view": "delegate", "eventType": "simple", "eventId": "uuid",
  "threadId": "uuid", "messageId": "uuid", "sequence": 12,
  "reason": "other", "details": "optional" }
```

`messageId` and `sequence` are the message's `id` and `sequence`. Both must match.

## Responses

Success is `200`:

```json
{ "data": { "reported": true, "reference": "REPORT-1A2B3C4D" } }
```

The member-group endpoints also return `memberGroupsV1` and `groupId`. Show: "Thank you. Your report has been sent. Reference REPORT-1A2B3C4D."

| Status | Meaning | App behaviour |
|---|---|---|
| 400 | Missing reason, bad id or comment too long | Show `error`, keep the sheet open |
| 401 | Session expired | Usual sign-in flow |
| 403 | No access (including a staff member viewing as a member) | Show `error` |
| 404 | Message or post no longer available, or it is your own | Show `error`, refresh the list |
| 429 | Too many reports in an hour | Show `error` |
| 503 | Not sent | Keep what was typed, offer Retry, show the hello@isaasi.co.uk address |

Never show success unless the response says `reported: true`.

## What happens to a report

It is emailed to hello@isaasi.co.uk with the organisation, the reporter, the author and the reported text. Nothing is stored in the app or the database, and reported content is not hidden automatically. The automatic check above does not replace reporting; if the checking service is unavailable, content is accepted. Someone at isaasi must act on each one, promptly (Apple expects about 24 hours), with the organisation.

## Automatic offensive-content check

The server now checks new forum threads and replies, connection messages and event chat messages before saving them. A refused item returns `400`:

| Endpoint | `code` |
|---|---|
| `/api/mobile/member-groups` (`create-forum-thread`, `reply-forum-thread`, `send-connection-message`) | `MEMBER_GROUPS_CONTENT_BLOCKED` |
| `/api/event-messaging` (`send`) | `EVENT_MESSAGING_CONTENT_BLOCKED` |

Show the `error` text from the response, keep what the person typed so they can reword it, and do not show the message as sent or offer a plain "Retry" (the same text will be refused again). In event chat, use a new `clientMessageId` for the reworded message.

## Test before submitting

1. Each of the three places: send a report and confirm the email arrives.
2. Your own messages have no Report control.
3. Aeroplane mode: an error, no success message, text kept.
4. Block a member, then report a message from the archived chat.
5. Send something clearly abusive in each place: it is refused and the text stays in the box.

## Suggested App Review note

> iConnect Aire is used by verified members of organisations. Posts and messages are automatically checked for offensive content before they are saved. In a member group forum or a chat, long-press a post or message (or use its "…" menu) and choose Report. In a member connection chat, the conversation menu also offers Block. Reports are reviewed by our support team at hello@isaasi.co.uk.

Give the reviewer a demo account that is in a group with a forum, an existing connection with messages, and an event chat.

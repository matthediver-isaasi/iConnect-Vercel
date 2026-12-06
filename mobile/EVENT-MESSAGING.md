# Event messaging: shared web and mobile contract

**Status: backend and web inbox implemented and locally tested.
The migration was installed and verified on DEST on 2026-12-06
(managed version `20261206025138`, `event_messaging`).
Matching backend/web deployment and authenticated live verification remain separate.
Require literal
`eventMessagingV1 === true` from capabilities.**

## Purpose and permissions

One private conversation per **tenant + event type + event + member**, shared
between the delegate and event staff. Multiple tickets do not create multiple
threads. No assignments, email notifications, push notifications, attachments,
message editing or deletion in this first version.

Use the existing API origin and authenticated bearer session. Do not send
member/tenant IDs or responder names as assertions of identity.

Every request uses `/api/event-messaging`. Successful responses wrap `data`.
GET parameters use query strings; POST parameters use JSON. Except capabilities,
always supply `view: "staff" | "delegate"`, `eventType: "simple" | "complex"`,
and `eventId` (the parent event UUID, not a track/session/booking ID).

Staff: active tenant team accounts, or users with verified existing Check-In
Desk access. Any authorised staff member can reply, with their name captured by
the server. Ordinary delegates cannot list threads, view counts or reply as staff.
`canStaff` grants messaging access only: retain the existing Check-In Desk gate
for scanning/admission routes. Do not turn this capability into check-in authority.
Delegates: an authenticated member profile, Conference/My Tickets access and
their own confirmed attendee registration in the event. Purchaser-only access
is insufficient. Eligibility is rechecked on every request and token renewal.

Dual staff/delegate accounts may return both flags true. For staff-only session
shapes, the server resolves an explicit active `tenant_membership.member_id`
link from the freshly verified staff identity in the current tenant. It still
checks member login/lifecycle, portal/organisation access and My Tickets access.
It does not match arbitrary emails, create members or grant every staff account
delegate access. Each delegate event action still requires an own confirmed
attendee booking. Refresh capabilities after deploying the backend correction;
the mobile client must not override a false flag.

## Actions

| Method | Action | View | Additional input | `data` |
|---|---|---|---|---|
| GET | `capabilities` | none | none | `{eventMessagingV1,canStaff,canDelegate}` |
| GET | `events` | staff | no event scope required | Check-in event-picker row shape, including online/non-QR events |
| GET | `summary` | staff | event scope | `{unansweredCount,unreadCount}` |
| GET | `threads` | staff | optional `cursor`, `search` | `{threads,nextCursor,summary}` |
| GET | `own-thread` | delegate | event scope | `{thread: Thread|null}`; never creates a thread |
| GET | `messages` | either | `threadId`, optional `cursor` OR `afterSequence` | `{thread,messages,nextCursor,nextAfterSequence}` |
| POST | `send` | either | `text`, `clientMessageId`; staff must supply `threadId`, delegate may supply it after first send | `{message,threadId,replayed}` |
| POST | `read` | either | `threadId`, `throughSequence` | `{readThrough}` |
| GET | `realtime-token` | either | event scope | Realtime session below |

Delegate first send atomically creates/reuses their event/member thread.
Do not POST merely because Help was opened. `own-thread` initially returns null.

## Types

For the additive avatar fields and native rendering checklist, see
[`EVENT-MESSAGING-AVATARS.md`](EVENT-MESSAGING-AVATARS.md).
No avatar migration is needed; the matching backend must be deployed separately.

```ts
type Message = {
  id: string;
  threadId: string;
  sequence: number; // Monotonic within this thread; not a global sequence.
  clientMessageId: string;
  text: string;
  sender: {
    id: string; // Stable opaque actor key; never a bearer/session token.
    role: "delegate" | "staff";
    name: string;
    avatarUrl?: string | null;
  };
  createdAt: string; // UTC ISO timestamp.
};
type Thread = {
  id: string;
  eventId: string;
  eventType: "simple" | "complex";
  member: {id: string; name: string; avatarUrl?: string | null};
  lastSequence: number;
  lastMessageAt: string | null;
  lastMessage: Message | null;
  needsReply: boolean;
  resolution?: {
    throughSequence: number;
    endedAt: string;
    endedBy: { id: string; name: string };
  } | null;
  unread: boolean; // For this signed-in staff/delegate identity, not global.
};
type Summary = {
  unansweredCount: number; // Latest delegate turn has neither a staff reply nor manual resolution.
  unreadCount: number; // Threads unread by this staff identity.
};
```

The server attributes responder names and identity; ignore any corresponding
client-supplied values. Render message text as native Text, never arbitrary HTML.

## Sending, history and read state

- Text is required, trimmed, maximum 4,000 characters.
- Generate a UUID `clientMessageId` for each intended message. Retrying a failed
  or uncertain send must reuse that UUID and the same text. Never generate a new
  UUID just because the request timed out. Reusing one with different text is 409.
- Deduplicate displayed messages by `id`. Sending returns the persisted message;
  do not rely on receiving a realtime signal to acknowledge a send.
- Initial `messages` returns the newest 50 messages in chronological order.
  Follow opaque `nextCursor` backwards to prepend older history.
- Live catch-up uses `afterSequence=<highest received sequence>`. Results are
  chronological. If `nextAfterSequence` is non-null, request the next page with
  that sequence until null; then wait for signals/polling. Never skip to a thread
  header's newer sequence when those messages have not actually been received.
- Mark read only while the thread is visible and the app foregrounded. Supply
  the highest message sequence actually received/displayed. Read markers only
  move forwards; a delayed read cannot clear a newer message.
- Opening/reading does **not** answer a chat. Only a staff response removes it
  from `unansweredCount`; a new delegate message makes it unanswered again.
- Each staff identity has its own unread state. Another staff member reading a
  thread does not clear your highlight. A colleague's reply names that colleague.

## Live subscription

`realtime-token` returns:

```ts
type RealtimeSession = {
  supabaseUrl: string;
  apiKey: string; // Public anon key, not a service credential.
  accessToken: string; // Dedicated, five-minute, event/view-scoped socket JWT.
  expiresAt: string;
  refreshAfterSeconds: number;
  subscription: {
    schema: "public";
    table: "event_messaging_signal";
    event: "INSERT";
    filter: string;
  };
};
```

Create a **dedicated** Supabase client with session persistence/auto-refresh off;
use `client.realtime.setAuth(accessToken)` and the returned subscription. Do not
replace the app's main Supabase/auth session. Renew through the authenticated API
at `refreshAfterSeconds`; discard tokens on logout, tenant/event/view change or
access denial. A token can read only ids-only wake-ups, never chat bodies.

After the separate End chat migration/backend rollout, wake-ups may also have
`kind: "resolved"`. Reconcile on every scoped signal, not only message/read
signals, so a web staff closure updates mobile counts immediately. Always use
the server's `needsReply` and `summary.unansweredCount`; a delegate can be the
last sender even after staff deliberately ended that turn without replying.
New delegate messages reopen Needs reply automatically. The optional
`thread.resolution` describes only the current resolved turn; a new message
returns null. No native End chat control is required by this web change.

On every signal, refetch the thread list/summary and catch up the open thread
through the HTTPS API. Reconcile immediately on SUBSCRIBED/reconnect and on
foregrounding. Debounce bursts. Keep 30-second reconciliation even when live,
and five-second foreground polling if live is unavailable. Back off on network
failure, show reconnecting rather than falsely claiming live, and stop on 401/403.
Do not poll hidden/background screens. Preserve draft text, keyboard focus,
selection and scroll position during refreshes; scroll down automatically only
when already near the bottom or after the user sends.

## Native placement

**Check-In Desk:** show a compact Events Messaging card **above the checked-in
count**, using the selected event's `summary.unansweredCount`. Tapping opens the
staff thread list, then the conversation and reply composer. Highlight unread
threads separately from unanswered threads. Zero is valid only after a successful
summary read; an error is not zero.

**Conference agenda:** put **Help** next to **Back** at the bottom. Open the
delegate view for that agenda's parent event. Fetch `own-thread`; start an empty
conversation locally if null, then send only when the delegate submits text.
Subscribe while visible for staff responses. Display the staff responder's name.

Opening a conversation is not evidence that every downloaded message is visible.
Only advance the read marker through the last received message when the chat is
foregrounded and the newest messages are on screen. Reading older history must
not silently acknowledge a new message below the scroll position.

## Errors and rollout

401 sign-in required; 403 access revoked/not permitted; 404 missing/foreign thread
or event; 409 conflicting send UUID; 429 rate limited; 503 schema not installed,
temporary verification failure or realtime not configured. Retry safely; never
erase a draft or label a failed send as sent.

Missing capability means an older backend. False means schema not installed:
hide new entry points, retain all existing check-in/Conference functionality.
Realtime may separately return 503; use polling, with a visible reconnecting
state, rather than presenting polling as a live subscription.

This document does not authorise database installation, deployment, native
signing, TestFlight/Play builds or publication.

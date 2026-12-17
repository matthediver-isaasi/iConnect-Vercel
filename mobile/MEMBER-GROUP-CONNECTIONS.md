# Mobile agent handoff: Member Group Connections & 1-to-1 Chat

**Status:** backend implemented in source (`api/_lib/memberGroupConnections.js`, `api/_lib/mobileMemberGroupsService.js`, `api/mobile/member-groups/index.js`). Install migration `supabase/migrations/202801150001_member_group_connections.sql` and deploy the matching main-app backend before live mobile testing.

All endpoints live on the existing `/api/mobile/member-groups` route using the existing `Authorization: Bearer <token>` session. Connections and 1-to-1 chats are **scoped per Member Group** and respect active group membership and `access_closes_at`.

---

## 1. Capability gating (fail closed)

Only render the "Connect with" member-card icon, connection notification banner, and Connections / 1-to-1 Chat UI when:

```ts
const connectionsAvailable =
  detail.connectionsV1 === true &&
  detail.sections?.connections?.available === true &&
  detail.sections?.connections?.locked === false;
```

- If `connectionsV1` is missing or `false`: the backend does not have the connections tables installed yet — hide all connection/chat UI cleanly.
- If `sections.connections.locked === true`: the viewer is not currently a joined active member of the group — hide the Connect icon and notification banner until they join.

---

## 2. Additive fields on existing endpoints

### `GET /api/mobile/member-groups?action=detail&groupId=<uuid>`

```ts
export type ConnectionsSectionSummary = {
  available: boolean;
  locked: boolean;
  /** Number of pending incoming connection requests awaiting this member's decision. */
  pendingIncomingCount: number;
  /** Total accepted connections in this group. */
  connectedCount: number;
  /** Number of accepted conversations with unread messages from the other member. */
  unreadConversationCount: number;
};

// Additive fields on detail response `data`:
// - data.connectionsV1?: boolean
// - data.sections.connections?: ConnectionsSectionSummary
```

Use `sections.connections.pendingIncomingCount > 0` to display the **connection notification banner** on the Group page immediately when the member opens the group, and `unreadConversationCount` to badge the **Messages / Connections** entry point.

### `GET /api/mobile/member-groups?action=members&groupId=<uuid>`

Each item in `data.records[]` now includes:

```ts
export type ConnectionStatus =
  | 'none'
  | 'pending_outgoing'
  | 'pending_incoming'
  | 'connected';

export type MemberGroupMemberCard = {
  // Existing fields remain unchanged:
  id: string;
  displayName: string;
  isAnonymized: boolean;
  groupRole: string | null;
  isLeader: boolean;
  profilePhotoUrl: string | null;
  jobTitle: string | null;
  organizationName: string | null;

  // Additive fields:
  isSelf: boolean;
  /** True when viewer is joined, not self, and connectionStatus === 'none'. */
  canConnect?: boolean;
  connectionStatus?: ConnectionStatus;
  connectionId?: string | null;
};
```

Note: Directory-hidden members (`isAnonymized: true`) **are connectable** (`canConnect: true` when `connectionStatus === 'none'`). Always render their `displayName` as returned by the server without attempting to uncover hidden profile fields.

---

## 3. New GET actions (`/api/mobile/member-groups`)

### 3.1 Pending incoming connection notifications

```http
GET /api/mobile/member-groups?action=connection-requests&groupId=<uuid>&page=1&pageSize=24
Authorization: Bearer <token>
```

```ts
export type ConnectionRequestItem = {
  id: string; // connectionId
  requestedAt: string; // ISO-8601 UTC
  requester: {
    id: string;
    displayName: string;
    isAnonymized: boolean;
    groupRole: string | null;
    isLeader: boolean;
    profilePhotoUrl: string | null;
    jobTitle: string | null;
    organizationName: string | null;
  };
};

export type ListConnectionRequestsResponse = {
  memberGroupsV1: true;
  connectionsV1: true;
  serverTime: string;
  groupId: string;
  records: ConnectionRequestItem[];
  pagination: Pagination;
};
```

### 3.2 Accepted connections (1-to-1 conversations list)

```http
GET /api/mobile/member-groups?action=connections&groupId=<uuid>&page=1&pageSize=24
Authorization: Bearer <token>
```

Ordered by most recent message (`lastMessageAt DESC NULLS LAST`), then `connectedAt DESC`.

```ts
export type GroupConnectionConversation = {
  id: string; // connectionId
  connectedAt: string;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  hasUnread: boolean;
  otherMember: {
    id: string;
    displayName: string;
    isAnonymized: boolean;
    groupRole: string | null;
    isLeader: boolean;
    profilePhotoUrl: string | null;
    jobTitle: string | null;
    organizationName: string | null;
  };
};

export type ListConnectionsResponse = {
  memberGroupsV1: true;
  connectionsV1: true;
  serverTime: string;
  groupId: string;
  records: GroupConnectionConversation[];
  pagination: Pagination;
};
```

### 3.3 Conversation messages (auto-marks as read)

```http
GET /api/mobile/member-groups?action=connection-messages&groupId=<uuid>&connectionId=<uuid>&page=1&pageSize=30
Authorization: Bearer <token>
```

Ordered chronologically (`createdAt ASC, id ASC`) so it renders directly like the group forum conversation view. Calling this endpoint automatically marks the conversation as read for the signed-in member.

```ts
export type GroupConnectionMessage = {
  id: string;
  connectionId: string;
  senderMemberId: string;
  isMine: boolean;
  senderDisplayName: string;
  content: string;
  createdAt: string;
};

export type ListConnectionMessagesResponse = {
  memberGroupsV1: true;
  connectionsV1: true;
  serverTime: string;
  groupId: string;
  /** Calm, server-supplied privacy notice to render at the top of the 1-to-1 thread. */
  privacyNotice?: string;
  connection: {
    id: string;
    connectedAt: string;
    otherMember: GroupConnectionConversation['otherMember'];
  };
  records: GroupConnectionMessage[];
  pagination: Pagination;
};
```

> **Privacy & storage note:** Message bodies (`content`) and conversation previews (`last_message_preview`) are encrypted at rest at the application layer (AES-256-GCM) before storage in Postgres, and staff masquerading/impersonation sessions are blocked from reading or sending 1-to-1 connection messages. Render `privacyNotice` calmly at the top of the conversation screen (non-intrusive muted info banner).

---

## 4. New POST actions (`/api/mobile/member-groups`)

### 4.1 Request connection ("Connect with" icon on member card)

```http
POST /api/mobile/member-groups
Authorization: Bearer <token>
Content-Type: application/json

{
  "action": "request-connection",
  "groupId": "<group-uuid>",
  "targetMemberId": "<member-uuid>"
}
```

Response (`200 OK`):

```json
{
  "data": {
    "memberGroupsV1": true,
    "connectionsV1": true,
    "serverTime": "2027-01-10T10:00:00.000Z",
    "groupId": "<group-uuid>",
    "connectionId": "<connection-uuid>",
    "targetMemberId": "<member-uuid>",
    "connectionStatus": "pending_outgoing"
  }
}
```

Note: `connectionStatus` may return `"connected"` immediately if the target member had already sent a request to the viewer (mutual auto-accept).

### 4.2 Accept or silently reject a connection request

```http
POST /api/mobile/member-groups
Authorization: Bearer <token>
Content-Type: application/json

{
  "action": "respond-connection",
  "groupId": "<group-uuid>",
  "connectionId": "<connection-uuid>",
  "decision": "accept"
}
```

- `decision: "accept"` -> returns `connectionStatus: "connected"`. Both members can now chat.
- `decision: "reject"` -> **silent rejection**: returns `connectionStatus: "none"`. The notification disappears for the recipient immediately; the sender continues to see `"pending_outgoing"` and is never told they were rejected.

### 4.3 Send a 1-to-1 chat message

```http
POST /api/mobile/member-groups
Authorization: Bearer <token>
Content-Type: application/json

{
  "action": "send-connection-message",
  "groupId": "<group-uuid>",
  "connectionId": "<connection-uuid>",
  "content": "Hi! Would love to catch up after the keynote."
}
```

- `content`: trimmed plain text, 1–3500 characters (encrypted at rest before storage).
- Response (`200 OK`) returns `data.message` (`GroupConnectionMessage`) so the client can append it immediately.

---

## 5. Recommended Mobile UX Specification

1. **Member card icon (Group -> Members tab):**
   - Hide when `isSelf === true` or `!connectionsAvailable`.
   - `connectionStatus === 'none'` (`canConnect === true`): render a compact **"Connect"** icon button (e.g. `UserPlus` / handshake icon). Tap calls `POST action=request-connection` and updates the card state from `data.connectionStatus` (`pending_outgoing` or `connected`).
   - `connectionStatus === 'pending_outgoing'`: render a subtle muted **"Pending"** pill/icon (non-interactive).
   - `connectionStatus === 'pending_incoming'`: render an accent **"Respond"** pill/icon that opens the incoming request sheet (or lets them Accept / Ignore right away).
   - `connectionStatus === 'connected'`: render a **"Message"** chat icon button that navigates straight into the 1-to-1 chat screen for `connectionId`.

2. **Connection notification banner (Group page):**
   - Whenever `sections.connections.pendingIncomingCount > 0`, show a prominent dismissible/expandable notification banner near the top of the Group page (e.g. *"1 new connection request"* / *"3 connection requests"*).
   - Tapping it opens the **Connection Requests** list (`action=connection-requests`) where each row shows the requester's avatar, `displayName`, role/org (when visible), and two buttons:
     - **Accept** (`decision: "accept"`) -> moves them into Connections and offers a quick *"Message"* CTA.
     - **Ignore** / **Decline** (`decision: "reject"`) -> silently removes the card from the list and decrements `pendingIncomingCount`. (Never label or imply that the other person will be notified.)

3. **Connections & 1-to-1 Chat (same conversation format as Group Forum):**
   - Show a **Connections** / **Messages** section on the Group page (badged with `unreadConversationCount` when `> 0`) listing accepted connections (`action=connections`) with `otherMember`, `lastMessagePreview`, timestamp, and unread dot (`hasUnread`).
   - Tapping a connected member opens the **1-to-1 Conversation** screen (`action=connection-messages`), using the same message list + composer layout as the Group Forum thread view, polling/refreshing on focus and appending new messages via `POST action=send-connection-message`.

4. **Error handling:**
   - `403 MEMBER_GROUPS_ACTION_FORBIDDEN`: viewer is not joined or connection is not accepted — refresh `action=detail`.
   - `404 MEMBER_GROUPS_NOT_FOUND`: group closed (`accessClosesAt`) or other member left the group — show a brief notice and navigate back cleanly.
   - `409 MEMBER_GROUPS_CONFLICT`: request was already acted on — refresh `action=connection-requests` and `action=detail`.
   - `503 MEMBER_GROUPS_UNAVAILABLE`: transient error — show retry state without losing composer draft.

---

## 6. QA Checklist for Mobile Agent

- [ ] Member cards show no Connect icon on the signed-in member's own card (`isSelf: true`) or for non-joined viewers.
- [ ] Tapping the Connect icon sends a request and flips the card to **Pending**; tapping again is disabled.
- [ ] Recipient sees the connection notification banner on the Group page (`pendingIncomingCount`) and can open the request list.
- [ ] Accepting connects both members; both cards now show a **Message** icon and both appear in **Connections**.
- [ ] Silently rejecting removes the notification for the recipient immediately while the sender still sees **Pending**.
- [ ] Directory-hidden (`isAnonymized: true`) members can be connected with and messaged while keeping their server-provided `displayName`.
- [ ] Sending messages in 1-to-1 chat updates the conversation immediately, sets `hasUnread: true` for the other member, and clears `hasUnread` when the other member opens the chat.

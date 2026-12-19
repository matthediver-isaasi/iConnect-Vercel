# Mobile Event Registration — Backend Contract & Full-Native App Handoff

## Overview

This document specifies the complete backend contract for **full-native mobile event registration** across all three iConnect event types **plus** Event Funnels, using **native Stripe PaymentSheet** (`@stripe/stripe-react-native`) for card/Apple Pay payments alongside Free, Voucher, Training Fund, Discount Code, Waiting List, and Invoice/PO registration flows.

| Event type | `eventKind` | Underlying model | Registration engine |
| --- | --- | --- | --- |
| **Simple Events** | `"simple"` | `event` (`is_complex=false`, `is_training=false`) | `/api/functions/createStripePaymentIntent` + `/api/functions/createBooking` |
| **Training Events** | `"training"` | `event` (`is_complex=false`, `is_training=true`, with `event_agenda_item` agenda) | `/api/functions/createStripePaymentIntent` + `/api/functions/createBooking` |
| **Complex Events** | `"complex"` | `complex_event` (multi-day/multi-track, ticket classes, tracks, sessions, add-ons) | `/api/public/complex-event-payment-intent` + `/api/public/complex-event-booking` |
| **Event Funnels** | Any of the above when `funnel.routed === true` | `event_funnel` (multi-step journeys, upsell offers, staged checkout) | `/api/event-funnels/{entry,start,journey,offer,checkout}` |

Member Group events (`member_group_id != null`) are automatically included in `/api/mobile/events` when either `group_event_public === true` or the signed-in member belongs to that group, and use the exact same registration flow for their `eventKind`.

**No new database migration is required** for this feature. Backend deployment exposes `/api/mobile/events`, registers `events` in `/api/auth/mobile-access` (`permissions.events` / `destinations.events` / `navigation`), and adds unified-identity `tenant_user` linked-member fallback in `loadPrivateTicketViewer`.

---

## Recommended 3-Phase Mobile Build Plan

All backend endpoints are live in one bundle, so the mobile team can build and ship in **three incremental milestones** that reuse a single shared native checkout + Stripe PaymentSheet component:

1. **Phase 1 — Events Catalogue + Simple & Training Event Registration**
   - Events tab (`navigation` key `"events"`), search/filter (`upcoming`/`past`, `simple`/`training`/`complex`), Event Detail screen, Training Agenda preview, Clash Check, Waiting List, Free / Voucher / Invoice-PO / Native Stripe PaymentSheet checkout, Confirmation screen (which deep-links straight into **Conference / My Tickets**).
2. **Phase 2 — Complex Event Registration**
   - Ticket class picker showing track/day coverage (`allTracks`, `linkedTrackIds`, `allDays`, `validDays`), Tracks & Sessions preview, Discount Code validation, Multi-delegate registration (honoring `event.membersCanRegisterOthers`), reusing the exact same Phase 1 PaymentSheet & confirmation UI.
3. **Phase 3 — Event Funnels (Full Native)**
   - Triggered automatically whenever `detail.event.registrationMode === "funnel"` OR a selected ticket has `ticket.routesToFunnel === true`.
   - Step-by-step native funnel journey (`start` → `journey` (`read`/`change`/`answers`/`release`) → `offer` → `checkout` (`summary`/`quote`/`discount`/`prepare`/`payment` → PaymentSheet → `status`)).

---

## Authentication & Headers

Every endpoint below accepts the standard mobile bearer session:

```http
Authorization: Bearer <session_token>
Content-Type: application/json
```

- Works for both standard `member` sessions and unified-identity `tenant_user` sessions (linked member is resolved automatically).
- Do **not** send a browser `Origin` or `Sec-Fetch-Site: cross-site` header from React Native — `event-funnels` enforces same-origin JSON only when a browser `Origin` header is present.
- Gate the Events destination using `GET /api/auth/mobile-access` (`navigation.items` contains `key: "events"`, or `destinations.events === true`).

---

## Unified Discovery & Registration Context API (`/api/mobile/events`)

### 1. Capabilities & Payment Policy

`GET /api/mobile/events?action=capabilities`

```json
{
  "data": {
    "scope": { "tenantId": "<uuid>", "userId": "<uuid>", "memberId": "<uuid>" },
    "eventsRegistrationV1": true,
    "supportedEventKinds": ["simple", "training", "complex"],
    "eventFunnelsV1": true,
    "stripe": {
      "configured": true,
      "publishableKey": "pk_live_...",
      "mode": "live"
    },
    "paymentPolicy": {
      "cardEnabled": true,
      "invoicePoEnabled": true,
      "vouchersEnabled": true,
      "trainingFundsEnabled": true
    }
  }
}
```

Use `stripe.publishableKey` to initialize `<StripeProvider publishableKey={...} merchantIdentifier="merchant.com.iconnect.mobile">` (for Apple Pay + PaymentSheet).

---

### 2. List Events (Unified Catalogue)

`GET /api/mobile/events?action=list&timeframe=upcoming&eventKind=all&page=1&pageSize=20&q=`

Query parameters:
- `timeframe`: `"upcoming"` (default) | `"past"` | `"all"`
- `eventKind`: `"all"` (default) | `"simple"` | `"training"` | `"complex"`
- `eventType`: optional substring filter on `event_type`
- `q`: optional search query (matches title, summary, location, memberGroupName)
- `page` (default `1`), `pageSize` (default `20`, max `50`)

```json
{
  "data": {
    "scope": { "tenantId": "...", "userId": "...", "memberId": "..." },
    "items": [
      {
        "id": "<uuid>",
        "eventKind": "complex",
        "slug": "congress-2027",
        "title": "Annual Congress 2027",
        "summary": "3-day conference",
        "startDate": "2027-03-01T08:00:00.000Z",
        "endDate": "2027-03-03T18:00:00.000Z",
        "timezone": "Europe/London",
        "location": "Manchester Central",
        "isOnline": false,
        "imageUrl": "https://...",
        "eventType": "Conference",
        "isFeatured": true,
        "status": "published",
        "eventState": "active",
        "registrationClosesAt": null,
        "registrationMode": "direct",
        "waitingListEnabled": false,
        "cheapestPrice": 299,
        "isFree": false,
        "currency": "GBP",
        "isUnlimitedRegistration": false,
        "availableSeats": 42,
        "showSeatCount": true,
        "alreadyRegistered": false,
        "myBookingCount": 0,
        "memberGroupId": null,
        "memberGroupName": null,
        "trackCount": 4,
        "sessionCount": 28
      }
    ],
    "pagination": {
      "page": 1,
      "pageSize": 20,
      "total": 1,
      "totalPages": 1,
      "hasMore": false
    },
    "appliedFilters": {
      "timeframe": "upcoming",
      "eventKind": "all",
      "eventType": null,
      "q": ""
    }
  }
}
```

**`registrationMode` values:**
- `"direct"` — normal native registration (Phase 1 or Phase 2)
- `"funnel"` — event routes into an Event Funnel (Phase 3)
- `"waiting_list"` — waiting list entries only (no payment required)
- `"external_cta"` — open `ctaOverrideUrl` in in-app browser with `ctaButtonLabel`
- `"closed"` — registration closed (read-only detail)
- `"replacement"` — show `bookingReplacementTitle` / `bookingReplacementMessage`

---

### 3. Event Detail & Registration Context

`GET /api/mobile/events?action=detail&eventKind=simple|training|complex&id=<uuid>`

Returns everything needed to render the event detail screen and prefill the registration form in **one round-trip**:

```json
{
  "data": {
    "scope": { "tenantId": "...", "userId": "...", "memberId": "..." },
    "event": {
      "id": "<uuid>",
      "eventKind": "complex",
      "title": "Annual Congress 2027",
      "description": "<p>HTML description...</p>",
      "startDate": "2027-03-01T08:00:00.000Z",
      "endDate": "2027-03-03T18:00:00.000Z",
      "timezone": "Europe/London",
      "location": "Manchester Central",
      "registrationMode": "direct",
      "waitingListEnabled": false,
      "membersCanRegisterOthers": true,
      "allowPublicInvoicePo": true,
      "memberGroupId": null,
      "memberGroupName": null,
      "isMemberOfGroup": true
    },
    "tickets": [
      {
        "id": "<ticket-id>",
        "name": "Full Conference Pass",
        "description": "Access to all tracks & days",
        "price": 299,
        "currency": "GBP",
        "isFree": false,
        "earlyBirdEnabled": true,
        "earlyBirdPrice": 249,
        "earlyBirdDeadline": "2027-01-31T23:59:59.000Z",
        "isGroupTicket": false,
        "groupSize": 1,
        "availableCount": 42,
        "isUnlimitedTickets": false,
        "isClosed": false,
        "allTracks": true,
        "linkedTrackIds": [],
        "allDays": true,
        "validDays": [],
        "routesToFunnel": false,
        "confirmation": null,
        "memberPolicy": { "required": false }
      }
    ],
    "tracks": [],
    "sessions": [],
    "agendaItems": [],
    "funnel": {
      "routed": false,
      "routingMode": "none",
      "versionId": null,
      "routedTicketIds": []
    },
    "prefill": {
      "firstName": "Jane",
      "lastName": "Doe",
      "email": "jane@example.org",
      "jobTitle": "Director",
      "mobile": "+44 7700 900000",
      "organizationId": "<uuid-or-null>",
      "organizationName": "Acme Health"
    },
    "credits": {
      "vouchers": [
        {
          "id": "<uuid>",
          "code": "VOUCH50",
          "name": "Member Credit",
          "remainingAmount": 50,
          "currency": "GBP",
          "voucherType": "standard",
          "expiresAt": "2027-12-31T00:00:00.000Z"
        }
      ],
      "voucherCount": 1,
      "trainingFund": {
        "available": true,
        "remainingBalance": 500,
        "currency": "GBP",
        "organizationId": "<uuid>",
        "organizationName": "Acme Health"
      }
    },
    "existingBookings": [],
    "waitingList": {
      "isOnWaitingList": false,
      "entryId": null,
      "status": null
    },
    "consent": {
      "required": true,
      "version": "v2",
      "text": "By registering you agree to the Code of Conduct..."
    }
  }
}
```

**Important UI rules:**
- If `event.membersCanRegisterOthers === false`, lock the attendee form to the signed-in member only (1 attendee, prefilled with `prefill.email`, no "Add another attendee" button).
- If `consent.required === true`, require an explicit unchecked-by-default checkbox before submitting, and send `code_of_conduct_accepted: true` and `code_of_conduct_version: consent.version` in PaymentIntent and Booking payloads.
- Show the Training Fund input **only** when `credits.trainingFund?.available === true` and `credits.trainingFund.remainingBalance > 0`, and cap the user's entered amount at `Math.min(credits.trainingFund.remainingBalance, orderTotal)`. When the member has no organisation, `credits.trainingFund` is `null`; when their organisation has £0 balance, their role is not permitted by `training_fund_allowed_role_ids`, or tenant policy disables training funds, `available` is `false` and `remainingBalance` is `0`.
- If a ticket has `confirmation` (non-null `{ explainer, positiveLabel, negativeLabel }`), present the confirmation prompt before allowing selection.
- If `ticket.routesToFunnel === true` (or `funnel.routed && funnel.routingMode === "event"`), launch **Phase 3 (Event Funnel)** instead of direct booking.

---

## Shared Pre-Checkout Utilities

### Clash Check (Optional Warning Before Checkout)
`POST /api/events/check-clashes`
```json
{
  "event_id": "<uuid>",
  "event_type": "simple",
  "attendee_emails": ["jane@example.org"]
}
```
Returns any overlapping confirmed bookings so the app can show a non-blocking warning banner before payment.

### Waiting List (When `event.waitingListEnabled === true`)
`POST /api/member/event-waiting-list`
```json
{
  "action": "join",
  "event_id": "<uuid>",
  "event_type": "simple"
}
```
Actions: `"join"` | `"remove"` | `"status"`.

---

## Phase 1: Simple & Training Event Registration

Applies when `eventKind` is `"simple"` or `"training"` and `routesToFunnel === false`.

### Step 1 (Paid Card Bookings Only): Create Stripe PaymentIntent
`POST /api/functions/createStripePaymentIntent`
```json
{
  "amount": 15000,
  "currency": "gbp",
  "metadata": {
    "event_id": "<uuid>",
    "ticket_class_id": "<ticket-id>",
    "attendee_count": 1,
    "purchaser_email": "jane@example.org"
  },
  "selected_voucher_ids": [],
  "training_fund_amount": 0,
  "discount_code": null,
  "code_of_conduct_accepted": true,
  "code_of_conduct_version": "v2"
}
```
**Response:** `{ clientSecret, paymentIntentId, publishableKey, amount }`
- Present Stripe PaymentSheet using `clientSecret` and `publishableKey` (see Native Stripe PaymentSheet section below).
- Skip Step 1 when total payable is `0` (free ticket or 100% covered by voucher/discount) OR when paying by `invoice_po`.

### Step 2: Finalize Booking
`POST /api/functions/createBooking`
```json
{
  "event_id": "<uuid>",
  "ticket_class_id": "<ticket-id>",
  "payment_method": "card",
  "payment_intent_id": "pi_...",
  "selected_voucher_ids": [],
  "training_fund_amount": 0,
  "discount_code": null,
  "code_of_conduct_accepted": true,
  "code_of_conduct_version": "v2",
  "purchase_order_number": null,
  "billing_address": null,
  "attendees": [
    {
      "first_name": "Jane",
      "last_name": "Doe",
      "email": "jane@example.org",
      "job_title": "Director",
      "organisation_name": "Acme Health",
      "dietary_requirements": "",
      "allergies": "",
      "accessibility_requirements": "",
      "custom_answers": {}
    }
  ]
}
```
- `payment_method`: `"free"` | `"card"` | `"invoice_po"` | `"voucher"`
- For `"invoice_po"`, include `billing_address` (`{ line1, city, postcode, country }`, defaulting missing country to `"United Kingdom"`) and optional `purchase_order_number`.
- **On success:** Show booking reference(s) and navigate to **Conference / My Tickets** (refreshing `/api/mobile/conference`).

---

## Phase 2: Complex Event Registration

Applies when `eventKind === "complex"` and `routesToFunnel === false`.

### Step 1 (Optional): Validate Discount Code
`POST /api/public/complex-event-validate-discount`
```json
{
  "event_id": "<uuid>",
  "discount_code": "EARLY20",
  "items": [{ "ticket_class_id": "<uuid>", "quantity": 1 }]
}
```

### Step 2 (Paid Card Bookings Only): Create Stripe PaymentIntent
`POST /api/public/complex-event-payment-intent`
```json
{
  "booking_contract_version": 2,
  "event_id": "<uuid>",
  "items": [
    { "ticket_class_id": "<uuid>", "quantity": 1 }
  ],
  "purchaser_email": "jane@example.org",
  "discount_code": null,
  "selected_voucher_ids": [],
  "training_fund_amount": 0,
  "code_of_conduct_accepted": true,
  "code_of_conduct_version": "v2"
}
```
**Response:** `{ clientSecret, paymentIntentId, publishableKey, amount, currency, breakdown }`
- Present Stripe PaymentSheet with `clientSecret`.

### Step 3: Finalize Complex Event Booking
`POST /api/public/complex-event-booking`
```json
{
  "booking_contract_version": 2,
  "event_id": "<uuid>",
  "payment_method": "card",
  "payment_intent_id": "pi_...",
  "purchaser_email": "jane@example.org",
  "discount_code": null,
  "selected_voucher_ids": [],
  "training_fund_amount": 0,
  "code_of_conduct_accepted": true,
  "code_of_conduct_version": "v2",
  "purchase_order_number": null,
  "billing_address": null,
  "attendees": [
    {
      "ticket_class_id": "<uuid>",
      "first_name": "Jane",
      "last_name": "Doe",
      "email": "jane@example.org",
      "job_title": "Director",
      "organisation_name": "Acme Health",
      "custom_answers": {}
    }
  ]
}
```
- **On success:** Show booking reference(s) and offer a direct button to open the event in **Conference** (where sessions, personal agenda, and delegate QR badge are immediately available).

---

## Phase 3: Event Funnels (Full Native Flow)

Triggered whenever `detail.event.registrationMode === "funnel"` OR the selected ticket has `routesToFunnel === true`.

All funnel endpoints accept `Authorization: Bearer <token>` and `Content-Type: application/json`.

### Step 1: Confirm Entry (if not already obtained from `/api/mobile/events?action=detail`)
`GET /api/event-funnels/entry?eventKind=simple|complex&eventId=<uuid>&ticketId=<optional>`

### Step 2: Start Funnel Reservation Session
`POST /api/event-funnels/start`
```json
{
  "eventKind": "complex",
  "eventId": "<uuid>",
  "ticketId": "<ticket-id>",
  "quantity": 1
}
```
**Response (`200 OK`):** Returns the initial funnel `snapshot` containing:
- `session`: `{ id, revision, expiresAt, state }` — persist `session.id` locally so the user can resume if the app backgrounds!
- `graph`: `{ nodes, edges }` — the directed journey steps (source ticket, offer/upsell nodes, checkout)
- `route`: `{ route, currentNodeId, retainedNodeIds }`
- `holds`: currently reserved ticket lines with `price_snapshot` (unit price, currency, tax, paymentMethods)
- `settled`: any lines already paid in an earlier checkout step of this journey

### Step 3: Navigate Journey, Offers & Attendee Answers
- **Read current snapshot:**
  `POST /api/event-funnels/journey` → `{ "action": "read", "sessionId": "<uuid>" }`
- **Load an offer / upsell node's details:**
  `GET /api/event-funnels/offer?sessionId=<uuid>&nodeId=<node-id>`
- **Accept / decline an offer or change quantities:**
  `POST /api/event-funnels/journey` → `{ "action": "change", "sessionId": "<uuid>", "command": { ... } }`
- **Save attendee details / custom answers for a node:**
  `POST /api/event-funnels/journey`
  ```json
  {
    "action": "answers",
    "sessionId": "<uuid>",
    "nodeId": "<node-id>",
    "expectedRevision": 2,
    "answers": {
      "attendees": [{ "first_name": "Jane", "last_name": "Doe", "email": "jane@example.org" }]
    }
  }
  ```
- **User explicitly cancels & leaves checkout (releases held seats immediately):**
  `POST /api/event-funnels/journey` → `{ "action": "release", "sessionId": "<uuid>" }`

### Step 4: Funnel Checkout (`POST /api/event-funnels/checkout`)

Execute in order:
1. **Summary:** `{ "action": "summary", "sessionId": "<uuid>" }` — returns available payment methods, vouchers, training funds, and lines.
2. **Apply discount (optional):** `{ "action": "discount", "sessionId": "<uuid>", "command": { "code": "EARLY20" } }`
3. **Quote:** `{ "action": "quote", "sessionId": "<uuid>", "command": { "paymentMethod": "card", "selectedVoucherIds": [], "trainingFundMinor": 0 } }` — returns exact `payableMinor` (in minor currency units, e.g. pence).
4. **Prepare frozen order:**
   ```json
   {
     "action": "prepare",
     "sessionId": "<uuid>",
     "command": {
       "paymentMethod": "card",
       "expectedPayableMinor": 29900,
       "selectedVoucherIds": [],
       "trainingFundMinor": 0,
       "codeOfConductAccepted": true,
       "codeOfConductVersion": "v2",
       "billingAddress": null,
       "purchaseOrderNumber": null
     }
   }
   ```
   Returns `{ "order": { "id": "<order-uuid>", "state": "...", "payableMinor": 29900, "currency": "GBP", ... } }`.
5. **Ensure Payment:**
   ```json
   {
     "action": "payment",
     "sessionId": "<uuid>",
     "orderId": "<order-uuid>"
   }
   ```
   Returns `{ "orderId": "<order-uuid>", "state": "...", "clientSecret": "pi_..._secret_...", "publishableKey": "pk_..." }`.
   - If `clientSecret` is present, open **Stripe PaymentSheet**!
   - If `state` is already `"confirmed"` or `"succeeded"` (e.g. free, 100% voucher, or Invoice/PO), proceed straight to confirmation.
6. **Reconcile / Poll Status (after PaymentSheet resolves or on app resume):**
   ```json
   {
     "action": "status",
     "sessionId": "<uuid>",
     "orderId": "<order-uuid>"
   }
   ```
   Poll every 2 seconds (up to ~20 seconds) until `state` reaches `"confirmed"` (success) or `"failed"` / `"cancelled"`.
7. **Cancel unpaid order (optional):**
   `{ "action": "cancel", "sessionId": "<uuid>", "orderId": "<order-uuid>" }`

---

## Native Stripe PaymentSheet Integration Guide

Install `@stripe/stripe-react-native` and wrap the registration navigator in `<StripeProvider>`.

```tsx
import { useStripe } from '@stripe/stripe-react-native';

const { initPaymentSheet, presentPaymentSheet } = useStripe();

async function collectCardPayment({ clientSecret, merchantDisplayName, prefill }) {
  const { error: initError } = await initPaymentSheet({
    paymentIntentClientSecret: clientSecret,
    merchantDisplayName,
    applePay: { merchantCountryCode: 'GB' },
    defaultBillingDetails: {
      name: `${prefill.firstName} ${prefill.lastName}`.trim(),
      email: prefill.email,
    },
    allowsDelayedPaymentMethods: false,
  });
  if (initError) throw new Error(initError.message);

  const { error: presentError } = await presentPaymentSheet();
  if (presentError) {
    if (presentError.code === 'Canceled') return { cancelled: true };
    throw new Error(presentError.message);
  }
  return { cancelled: false };
}
```

### Critical Reliability Rules
1. **Never double-charge on network drop:**
   - For Simple/Complex events, if `presentPaymentSheet` succeeded and `createBooking` / `complex-event-booking` times out, **retry the booking call with the same `payment_intent_id`** — never create a second PaymentIntent.
   - For Event Funnels, always call `checkout` with `action: "status"` using the saved `(sessionId, orderId)` on resume or retry rather than starting a new funnel session.
2. **Zero-payable bookings:** When vouchers/discounts reduce the total to `0`, skip `initPaymentSheet`/`presentPaymentSheet` and go straight to booking confirmation / `prepare` → `payment` → `status`.
3. **Invoice/PO country default:** Match web behavior by defaulting an empty billing country to `"United Kingdom"`, while keeping any already-saved member country unchanged.

---

## Error Codes & Edge Cases

| HTTP | Code / Situation | Mobile UI handling |
| --- | --- | --- |
| `401` | `AUTHENTICATION_REQUIRED` | Hand off to existing auth re-login flow |
| `403` | `MOBILE_EVENTS_ACCESS_FORBIDDEN` / `MOBILE_DESTINATION_DISABLED` | Hide Events destination; never sign out the whole app |
| `409` | `REVISION_CONFLICT` (Event Funnel) | Call `journey` `action: "read"` to refresh the snapshot & revision, then let the user retry |
| `409` | `CHECKOUT_NOT_READY` | Show a friendly "Registration checkout is temporarily unavailable" message |
| `409` | Capacity sold out / waiting list only | Refresh event detail; offer Waiting List if enabled |
| `429` | `RATE_LIMITED` | Respect `Retry-After` header and disable double-taps on submit buttons |

---

## Acceptance Checklist

- [ ] Events tab appears when enabled in Mobile App Navigation and permitted by `events.browse-events` RBAC; hidden when disabled.
- [ ] Catalogue shows Simple, Training, Complex, and member's own Member Group events; hides other groups' private events; displays "Registered" badge for existing bookings.
- [ ] Simple & Training event registration completes end-to-end for Free, Voucher, Invoice/PO, and Native Stripe PaymentSheet (including Apple Pay) and immediately appears in **Conference / My Tickets**.
- [ ] Complex event registration displays ticket class track/day scope, enforces `membersCanRegisterOthers`, validates discounts, and completes end-to-end via PaymentSheet or Invoice/PO.
- [ ] Event Funnel events automatically route into the native funnel flow (`start` → `journey` → `offer` → `checkout` → PaymentSheet → `status`) and recover cleanly if the app backgrounds mid-payment.
- [ ] Unified-identity `tenant_user` sessions with a linked member work identically to standard `member` sessions.

# Mobile Learning (LMS Learner Experience) — Backend Contract & App Handoff

## Overview

This document specifies the complete backend contract for bringing the **LMS Learner Experience** into the iConnect mobile app. All course authoring, administration, and marking remain in the web app only — mobile is strictly the learner experience:

- **Course Catalogue** — browse, search, and filter published courses visible to the member, with enrolment & pricing status.
- **Course Detail & Enrolment** — inspect syllabus, tutor profile, learning objectives, prerequisites, and CPD points; **Free self-enrolment** OR **Native Stripe PaymentSheet** (`@stripe/stripe-react-native`) for paid courses.
- **My Learning Dashboard** — active enrolments with progress %, resume button, completed courses, earned CPD points, and issued certificates.
- **Course Player** — server-enforced module/lesson outline with sequential locking, drip unlock schedules, rich content blocks (rich text, downloadable files, embedded links, **Mux signed HLS video** with resume position & watched-segment tracking), and lesson completion.
- **Quizzes & Assignments** — take auto-graded quizzes and submit assignments (with text answers and attachments), view attempt history, scores, and marker feedback.
- **Certificates** — view, save, and share issued PDF completion certificates directly in-app.
- **Learning Push Notifications (`topics.learning`)** — receive APNs alerts when drip lessons/modules unlock or when an instructor marks an assessment, deep-linking directly into the course/lesson.

---

## Rollout Status

- **Core LMS schema:** All 21 `lms_*` / `video_*` tables are **already live** on shared DEST (`lvmzliemqnieeoruhkik`). **No migration is required for the core learner experience.**
- **Learning Push Notifications migration:** `supabase/migrations/202801150018_mobile_push_learning.sql` is **already live** on shared DEST (`lvmzliemqnieeoruhkik`, installed 2026-12-21 as managed `20261221120432` / `mobile_push_learning`), adding `mobile_push_preference.learning`, expanding `mobile_push_cursor` (`learning_drip`, `learning_assessment`), and expanding `mobile_push_delivery` (`learning`).
- **Backend deployment:** Deploying the backend exposes `/api/mobile/learning`, registers `"learning"` in `/api/auth/mobile-access` (`permissions.learning`, `destinations.learning`, `navigation`), and adds the `"learning"` topic to `/api/mobile/notifications` and `/api/cron/mobile-push-notifications`.

---

## Authentication & Navigation Gating

Every request to `/api/mobile/learning` requires the standard mobile bearer session:

```http
Authorization: Bearer <session_token>
Content-Type: application/json
```

- Works for both standard `member` sessions and unified-identity `tenant_user` sessions (linked member is resolved automatically).
- **Navigation gate:** Check `GET /api/auth/mobile-access` — show the **Learning** tab/destination when `navigation.items` contains `key: "learning"` (or `destinations.learning === true`).
- Live RBAC respects `learning.catalogue` and `learning.my-learning` exclusions; individual sub-tabs should be shown based on `capabilities.permissions.canAccessCatalogue` and `capabilities.permissions.canAccessMyLearning`.

---

## Recommended 3-Phase Mobile Build Plan

1. **Phase 1 — Catalogue, My Learning & Enrolment (Free + Native Stripe PaymentSheet)**
   - Learning tab with two top segments: **My Learning** (`action=my-learning`) and **Catalogue** (`action=catalogue`).
   - Course Detail screen (`action=course-detail`) with Free Enrol (`action=enrol`) and Paid Checkout (`action=checkout-initiate` → `@stripe/stripe-react-native` PaymentSheet → `action=checkout-confirm`).
2. **Phase 2 — Course Player & Mux Signed HLS Video**
   - Outline drawer/sheet (`action=player-outline`) respecting server-computed lock states (`locked`, `drip_locked`, `unlocks_at`, `sequential_locked`).
   - Lesson screen (`action=player-lesson`) rendering text, images, downloadable files, and native HLS video (`expo-video` or `react-native-video`) using `video_playback.hlsUrl` + periodic `action=video-progress` heartbeats (every ~15s and on pause/unmount) + `action=complete-lesson`.
3. **Phase 3 — Quizzes, Assignments, Certificates & Push Deep Links**
   - Native quiz/assignment runner (`action=assessment` → `action=submit-assessment`) with score/feedback review.
   - In-app PDF certificate viewer & share sheet (`action=certificate` or `action=certificate&format=base64`).
   - Handle `kind: "learning"` APNs taps (`drip_unlock` / `assessment_marked`) to deep-link straight into `(courseId, lessonId)`.

---

## API Reference (`/api/mobile/learning`)

### 1. Capabilities & Stripe Key

`GET /api/mobile/learning?action=capabilities`

```json
{
  "data": {
    "scope": { "tenantId": "<uuid>", "userId": "<uuid>", "memberId": "<uuid>" },
    "learningV1": true,
    "paidCheckoutMode": "stripe_payment_sheet",
    "permissions": {
      "canAccessCatalogue": true,
      "canAccessMyLearning": true,
      "canEnrol": true
    },
    "stripe": {
      "configured": true,
      "publishableKey": "pk_live_...",
      "mode": "live"
    }
  }
}
```

`scope.userId` is the login's `user.id`. `scope.memberId` is sent for member logins only; team (administrator) logins omit it, even when a linked member record is used for learning.

Use `stripe.publishableKey` with `<StripeProvider>` (reusing the same PaymentSheet component as Mobile Event Registration).

---

### 2. Course Catalogue

`GET /api/mobile/learning?action=catalogue&search=<text>&category=<name>`

- Returns `{ data: { scope, courses: [...], categories: [...] } }`.
- Each course includes `id`, `title`, `slug`, `description`, `banner_image_url`, `category`, `estimated_duration_minutes`, `cpd_points`, `enrolment_mode`, `pricing` (`applicable_minor`, `currency`, `is_free`, `pricing_tier`), and the viewer's `enrolment` / `access` summary.

---

### 3. Course Detail

`GET /api/mobile/learning?action=course-detail&courseId=<uuid>` (or `&slug=<slug>`)

- Returns full course metadata, `learning_objectives`, tutor profile (`tutor_name`, `tutor_title`, `tutor_bio`, `tutor_avatar_url`), module/lesson syllabus preview, prerequisite status, pricing breakdown, and whether the learner can enrol, pay, or resume.

---

### 4. My Learning Dashboard

`GET /api/mobile/learning?action=my-learning`

- Returns the learner's active enrolments (with `progress_percent`, `completed_lessons`, `total_lessons`, `resume_lesson_id`, `expires_at`), completed courses, earned `cpd_points`, and issued `completions[]` (each carrying `completion_id` and `certificate_issued` for PDF download).

---

### 5. Free Self-Enrolment

`POST /api/mobile/learning`

```json
{
  "action": "enrol",
  "courseId": "<uuid>"
}
```

- Enforces prerequisites, role/group restrictions, and free-course eligibility server-side. Returns the newly created/active `enrolment`.

---

### 6. Paid Course Checkout (Native Stripe PaymentSheet)

**Step A — Initiate PaymentIntent:**

`POST /api/mobile/learning`

```json
{
  "action": "checkout-initiate",
  "courseId": "<uuid>"
}
```

Returns `{ data: { ok: true, order_id, payment_intent_id, client_secret, publishable_key, amount_minor, currency, mode, ... } }`.

1. Call `initPaymentSheet({ paymentIntentClientSecret: data.client_secret, merchantDisplayName: tenantName, applePay: { merchantCountryCode: 'GB' } })`.
2. Call `presentPaymentSheet()`.

**Step B — Confirm Enrolment after PaymentSheet succeeds:**

`POST /api/mobile/learning`

```json
{
  "action": "checkout-confirm",
  "courseId": "<uuid>",
  "orderId": "<uuid>",
  "paymentIntentId": "pi_..."
}
```

- Verifies the PaymentIntent directly with Stripe, activates the enrolment, and triggers idempotent Xero/QuickBooks invoice sync in the background. Safe to retry if the app loses connectivity right after payment.

---

### 7. Course Player Outline

`GET /api/mobile/learning?action=player-outline&courseId=<uuid>&lessonId=<optional-uuid>`

- Returns the full course tree (`modules[]` → `lessons[]`), each with server-computed lock state (`is_locked`, `lock_reason`, `unlocks_at`, `is_completed`), overall enrolment progress, and (when `lessonId` is supplied or auto-selected) the active lesson payload.

---

### 8. Load Lesson & Hosted Mux Video Playback

`GET /api/mobile/learning?action=player-lesson&courseId=<uuid>&lessonId=<uuid>`

- Returns the lesson's ordered `blocks[]` (rich text, video, file download, link, embedded assessment) plus `completion_requirements` and current `progress`.
- **Hosted Mux video blocks** automatically include:
  ```json
  "video_playback": {
    "playbackId": "abc123...",
    "hlsUrl": "https://stream.mux.com/abc123....m3u8?token=<signed_jwt>",
    "tokens": { "playback": "...", "thumbnail": "...", "storyboard": "..." },
    "thumbnailUrl": "https://image.mux.com/abc123.../thumbnail.jpg?token=...",
    "expiresAt": "2026-12-21T12:00:00.000Z",
    "ttlSeconds": 3600
  }
  ```
- Pass `video_playback.hlsUrl` directly to `expo-video` or `react-native-video`.
- **Token refresh for long lessons:** If a learner pauses for >50 minutes and returns, call:
  `GET /api/mobile/learning?action=video-playback-token&videoId=<video_asset_uuid>`
  to get a fresh signed `hlsUrl` and `tokens` (`allowDownload` is always `false` — do not offer offline video saving).

---

### 9. Record Video Watch Progress

`POST /api/mobile/learning`

```json
{
  "action": "video-progress",
  "courseId": "<uuid>",
  "lessonId": "<uuid>",
  "lessonBlockId": "<uuid>",
  "segments": [[0, 15.2], [15.2, 30.0]],
  "resumePositionSeconds": 30.0,
  "durationSeconds": 180
}
```

- Send every ~15 seconds during playback, on pause, and on screen exit.
- Server merges watched intervals idempotently, persists `resumePositionSeconds`, and returns updated `watched_percent` and whether the video completion threshold has been met.

---

### 10. Complete / Uncomplete a Lesson

`POST /api/mobile/learning`

```json
{
  "action": "complete-lesson",
  "courseId": "<uuid>",
  "lessonId": "<uuid>",
  "completed": true
}
```

- Server enforces required video watch thresholds and required assessments before allowing completion. When the final requirement is met, the server automatically evaluates course completion, awards CPD points, and issues the PDF certificate.

---

### 11. Quizzes & Assignments

**Load assessment & attempt history:**

`GET /api/mobile/learning?action=assessment&assessmentId=<uuid>`

- Returns sanitized questions (correct answers withheld), `max_attempts`, `passing_score_percent`, `time_limit_minutes`, `remaining_attempts`, and prior `attempts[]` (with scores and marker feedback).

**Submit an attempt:**

`POST /api/mobile/learning`

```json
{
  "action": "submit-assessment",
  "assessmentId": "<uuid>",
  "answers": {
    "<questionId>": "option_a"
  },
  "submission_text": "Optional assignment response",
  "attachments": []
}
```

- Auto-grades objective questions immediately and returns the graded attempt (`score_percent`, `passed`, `status`), or marks manual-marking assignments as `submitted` pending instructor review.

---

### 12. Download Completion Certificate

- **Raw PDF binary (for native PDF viewer / file download):**  
  `GET /api/mobile/learning?action=certificate&completionId=<uuid>` (`&inline=true` optional)  
  Returns `Content-Type: application/pdf`.
- **Base64 JSON (convenient for `expo-file-system` + `expo-sharing`):**  
  `GET /api/mobile/learning?action=certificate&completionId=<uuid>&format=base64`  
  Returns `{ data: { filename, contentType: "application/pdf", pdfBase64 } }`.

---

## Learning Push Notifications (`topics.learning`)

- **Settings toggle:** `topics.learning` is exposed in `GET /api/mobile/notifications?action=capabilities` (`supportedTopics` + `availableTopics.learning`), `action=preferences`, and `action=update-preferences`.
- **APNs Payload:**

```json
{
  "aps": {
    "alert": {
      "title": "Week 2: Ethics",
      "subtitle": "Learning · Clinical Leadership",
      "body": "New course content is now available in your learning dashboard."
    },
    "sound": "default"
  },
  "kind": "learning",
  "version": 1,
  "eventType": "drip_unlock",
  "courseId": "<uuid>",
  "lessonId": "<uuid>"
}
```

For marked assessments, `eventType` is `"assessment_marked"` and the payload also includes `assessmentId` and `attemptId`.

**Deep-link routing on tap:**
- `eventType === "drip_unlock"` → open Course Player for `(courseId, lessonId)` (or course outline if `lessonId` is absent).
- `eventType === "assessment_marked"` → open Assessment results screen for `assessmentId` (inside `courseId` / `lessonId`).

---

## Error Codes

| HTTP | `error.code` | Meaning |
| --- | --- | --- |
| `400` | `MOBILE_LEARNING_INVALID_REQUEST` | Invalid UUID or missing required field |
| `401` | `AUTHENTICATION_REQUIRED` | Missing/expired bearer session |
| `403` | `MOBILE_DESTINATION_DISABLED` | Admin disabled `learning` in Mobile App Navigation |
| `403` | `MOBILE_LEARNING_ACCESS_FORBIDDEN` | Role excludes both `learning.catalogue` and `learning.my-learning` |
| `403` | `MOBILE_LEARNING_MEMBER_REQUIRED` | Action requires a linked member account |
| `404` | `MOBILE_LEARNING_NOT_FOUND` | Course, lesson, video, assessment, or certificate not found |
| `409` | `MOBILE_LEARNING_CONFLICT` | Video still processing, lesson locked, or max attempts reached |
| `503` | `STRIPE_NOT_CONFIGURED` | Tenant has not configured Stripe for Learning |
| `503` | `MOBILE_LEARNING_UNAVAILABLE` | Transient database error — retry |

---

## QA Checklist

- [ ] Learning tab appears/hides dynamically from `/api/auth/mobile-access` (`destinations.learning`).
- [ ] Catalogue search and category filter match the web app's `/learning/catalogue`.
- [ ] Free self-enrolment immediately unlocks the Course Player and appears under My Learning.
- [ ] Paid course checkout completes cleanly via native Stripe PaymentSheet (`checkout-initiate` → PaymentSheet → `checkout-confirm`) and activates enrolment.
- [ ] Mux signed HLS video streams smoothly, resumes from `resumePositionSeconds`, and satisfies watch-threshold completion via `video-progress`.
- [ ] Locked sequential / drip lessons display clear lock messaging (`unlocks_at`) and cannot be bypassed.
- [ ] Quizzes auto-grade immediately; manual assignments show pending status and trigger a `kind: "learning"` (`assessment_marked`) push when graded.
- [ ] Completed courses display CPD points and open/share the issued PDF certificate.

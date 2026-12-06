---
name: Survey event assignments
description: Durable decisions for event-assigned surveys — exclusive assignment links, context-scoped dedupe, DB-boundary archive-not-delete.
---

# Survey event assignments — durable decisions

## Native mobile questionnaire direction
The owner requested native iOS/Android survey controls to replace the embedded
web questionnaire as the intended mobile experience.
The owner subsequently chose to complete the shared contract first, rather than
release a limited responder based only on portable field encodings.

**Why:** The mobile handoff explicitly asks for native rendering while retaining
the website's published schema, eligibility, privacy and response behaviour.

**How to apply:** Do not treat the existing WebView bridge or session-feedback
availability as native-renderer parity. Identify unsupported questions and
web-only dependencies explicitly; do not silently skip controls or fall back
to an embedded questionnaire without approval. Backend/shared work must not
change Expo configuration, push setup, signing or start a native build.
Assess complete configuration and dependencies, not just control types; retain
server-owned session eligibility, immutable published-schema acceptance and
privacy-safe retry recovery before enabling a native responder.

## Mobile session feedback intent
The owner wants an event survey assignment to support a multi-select of related
complex-event sessions, with a feedback icon on the corresponding mobile agenda
cards that opens the survey for completion.
The owner explicitly selected separate responses per session: reusing one
questionnaire across sessions must not make an answer for one session count as
completion for another.

**Why:** The owner requested session-relevant feedback from within the agenda,
reusing the existing surveys rather than building a separate rating system.

**How to apply:** Scope session feedback attribution, duplicate-response
protection and completion to the selected session as well as its assignment.
Preserve existing event-wide survey semantics, anonymity and response history;
do not retroactively attribute older event-wide responses to sessions.

Use independent assignment contexts for selected sessions rather than adding
session identity to every legacy completion/invitation mechanism.

**Why:** Existing deduplication, anonymous completion and reporting already
isolate assignment contexts. Reusing that boundary avoids retroactive identity
or attribution changes; session links must not enter event-wide certificate
and campaign invitation selection accidentally.

**How to apply:** Preserve session-labelled independent response scopes and
explicitly exclude session feedback from parent-event invitation discovery.

## Session feedback timing and attendance
Session-linked surveys must be viewable before the session finishes, but no
answer entry or submission is allowed until it has ended. Survey assignment
setup must separately offer whether verified session attendance is required
for submission.

**Why:** The owner approved the session-feedback design and added these two
requirements. Some tenants scan only event arrival, so session check-in cannot
be mandatory for every tenant.

**How to apply:** Separate permission to view from permission to answer/submit.
Use server-authoritative session end timing and recheck at submission, alongside
existing publication, response windows and duplicate protection. Default the
new attendance restriction off to preserve existing behaviour; when explicitly
enabled, require canonical attendance for that exact session, not event arrival
alone. Do not infer attendance from ticket ownership or mobile UI state.
Keep attendance eligibility separate from anonymous answer reporting.

## Administrator preview identity
Survey preview authority must come from the verified administrator context for
the survey's tenant, independently of whether that administrator has a member record.
An ordinary signed-in member or an authentication query flag is not preview authority.

**Why:** Team administrators without a resolved member were treated as public
respondents on event-linked survey previews and saw a misleading inactive-form message.

**How to apply:** Preserve event-assignment links for respondents, tenant and
role checks for preview, and published-snapshot validation. Do not change
survey lifecycle settings merely to make an administrator preview load.

## Lifecycle review scope and link protection
The owner requires a cross-platform lifecycle audit and validation of the proposed approach before replacing the existing implementation. Survey lifecycle and event attachment must remain separate; routine administrative actions must not silently prevent invited recipients from responding.

**Why:** Event assignment badges can imply availability even when the underlying survey is unavailable, and overlapping controls confuse administrators.

**How to apply:** Preserve historical responses and event associations, assess known invitation/link dependencies, and require consistent two-stage impact acknowledgement for disruptive changes across all entry points. Do not treat absent delivery evidence as proof that no link was shared. This is a generic platform requirement, not BNMS-specific.

The approved lifecycle separates working-copy edits from live availability: routine editing must not withdraw a published survey, and publishing changes must not silently reopen a paused or closed survey.

**Why:** Administrators may edit a survey after invitation links have been distributed; earlier edit-to-draft behaviour interrupted invited respondents.

**How to apply:** Keep explicit lifecycle actions separate from snapshot publication. Restoring access must still respect the original assignment windows, invitation expiry and completion/eligibility rules.

## Dormant ordinary-form controls
Preserve saved ordinary-form options when switching modes, but survey response limits and event attribution must use published survey settings and the resolved assignment, not the ordinary global email limit or single-event link.

**Why:** A global email limit can incorrectly prevent the same respondent answering a reusable survey for different events; silently clearing settings makes switching back destructive.

**How to apply:** Hide the conflicting ordinary controls in survey mode and enforce the separation server-side. Version notices must distinguish the assignment's recorded reference from the version actually served; do not introduce version pinning or republish assignments as a UI fix.

## Survey identity is independent of delivery domain
Match a validated campaign survey to generated invitations by assignment ID, not full URL.

**Why:** Preview campaign lookup and canonical invitation generation can legitimately resolve different domains for the same assignment.

**How to apply:** Retain tenant/event scoping, publication and availability validation before matching. Do not change canonical invitation hosts merely to make comparisons pass.

## Audience participation is not invitation eligibility
Survey audiences require an explicit assignment even when only one exists.
Closed and archived assignments may still be targeted using trustworthy historical
participation evidence; do not reuse invitation open-window checks for audiences.

**Why:** survey follow-ups often happen after closure, and a reusable survey's
current event or publication policy cannot redefine historical participation.

**How to apply:** retain the selected assignment and validate its event, tenant,
and historical identity policies. Fail closed when evidence is unavailable; never
infer anonymous respondents from answer content or purchaser profiles.

Enhanced-anonymous completion records prove participation positively, not complete
attribution of every historical response. Public anonymous submissions may have no
known email, and the ledger deduplicates recipients without linking answers.

**Why:** a nonempty ledger (or even equal aggregate counts) cannot prove that all
respondents are identified. Using it as a complete exclusion set can email an
anonymous respondent as a nonrespondent.

**How to apply:** allow Responded from trustworthy ledger identities, but make
No response explicitly unsupported for populated anonymous history without a
trustworthy completeness guarantee. Keep support status response-filter-specific.

- **Reusable campaign survey links resolve at send time, not when a template
  is saved.** `{{event_survey_url}}` and `[[event.survey_url]]` use explicit
  `email_campaign.event_survey_context` (`event_type`, `event_id`,
  `assignment_id`), or the canonical automated `event_email.event_id` plus
  `event_survey_assignment_id`. Never infer an event from recipient booking
  history. Exactly one active assignment can be automatic; multiple require
  selection on the campaign/email configuration, not the shared template.
  **Why:** persisted recipients, scheduling and retries outlive authoring;
  assignments/forms can close, be archived or change publication state.
  **How to apply:** reuse `campaignEventSurvey.js` before generic placeholder
  substitution/link tracking and revalidate during delivery. Use existing
  assignment tokens and the trusted tenant URL helper, never Origin, minted
  tokens, frozen template URLs or relaxed access checks. Validation currently
  requires the assignment to be open even when scheduling for a future date.
  The additive columns live in
  `migrations/20260901_campaign_event_survey_context.sql`; its destination-only
  runner is `scripts/apply-campaign-event-survey-context.mjs`.

- **Assignment links are exclusive.** While a survey has any ACTIVE event
  assignment, the plain slug URL neither serves nor accepts responses.
  **Why:** respondent dedupe is scoped per response context (per-assignment
  vs per-form); coexisting paths would let a respondent double-submit by
  switching URLs. **How to apply:** any new survey entry point must carry an
  assignment token or re-check the active-assignment block.
- **Dedupe is context-scoped but race-safe with the existing unique index:**
  same respondent + same context hash to the same key, so no index change is
  needed when adding a new scope component.
- **Archive-not-delete is enforced at the DB boundary,** not just the API: a
  BEFORE DELETE guard trigger on the assignment table rejects deletes when
  responses exist, which also blocks the form→assignment FK cascade — so
  deleting a survey form with responded assignments fails and historic
  attribution survives. Response-less assignments still cascade cleanly.
  A rollback-only transactional verify script proves this against the real DB.
- **Replacing a SECURITY DEFINER function must re-issue its REVOKE/GRANT
  lockdown in the same migration** — CREATE OR REPLACE keeps grants on an
  existing deployment but defaults to PUBLIC-executable on a fresh one.
  Code review rejects the omission.

- **Certificate survey links are not assignment tokens.** A CPD certificate
  send creates/reuses one service-only entitlement per tenant, booking source,
  booking and assignment, plus a new hashed-only credential per actual send.
  Each credential is bound to a pending certificate delivery claim; the
  accepted delivery ledger row itself authorizes redemption, with no second
  activation write that could fail after provider acceptance. Pending,
  unknown and failed deliveries stay inactive; failed credentials may also
  be revoked. Preview never mints either.
  An answered entitlement cannot be reopened on resend. The URL credential
  lives in a fragment, is stripped synchronously in the HTML head before app
  analytics, and is passed to the assignment GET in a header and to survey
  submission in the body, never a route path or query. Keep the plain
  assignment/slug member-only policy unchanged; only the invitation-bearing
  assignment route can bypass it. The service-only SQL RPC locks entitlement
  and booking, rechecks confirmed attendee/email/event, current publication
  and response window, inserts response and completion in one transaction.
  The entitlement keeps a service-only response_id FK so staff can reconcile
  completion, but report routes never expose or join it: anonymous survey
  results remain redacted in their reporting rows. See
  `supabase/migrations/20261121_certificate_survey_grants.sql` and the
  dry-run-by-default pinned DEST runner
  `scripts/apply-certificate-survey-grants.mjs`.

## Campaign invitations share entitlement, not certificate delivery provenance
Campaign survey placeholders must generate attendee-authorised links, not plain
assignment URLs. Real and source-recipient test sends share the attendee's
booking/assignment entitlement but keep separate campaign delivery evidence.

**Why:** Rendering a populated survey list with ordinary assignment URLs passed
HTML tests but forced logged-out attendees to sign in. A source recipient gives
personalisation context, not access authority by itself.

**How to apply:** Verify generated-link redemption and submission, not just HTML.
Only accepted delivery authorises a credential. Never fabricate certificate
delivery for a campaign. Keep invitation fragments out of click-tracking URLs,
and disable provider tracking for invitation-bearing messages.

## Invitation prefill must not use purchaser identity
Booking member/organisation references can identify the purchaser, not the
attendee. A survey grant alone cannot authorize loading that purchaser's profile.

**Why:** Extending invitation prefill through ordinary member-ID queries could
expose someone else's details for multi-attendee bookings.

**How to apply:** Populate published field IDs from verified attendee booking
values; preserve drafts/edits and redact mapped identity fields in anonymous
responses. Member/custom/relationship enrichment requires a separately
authoritative attendee association. Do not infer historical prefill source from
the current editable form.

## Explicit attendee profile confirmation
Invitation profile enrichment requires an explicit matching authenticated
attendee confirmation, never a historical email-to-member lookup. Keep that
association service-only and return only published field-ID values.

**Why:** purchaser IDs do not establish attendee identity; a once-valid
confirmation can become stale during concurrent booking or account changes,
including change-and-revert operations.

**How to apply:** serialize confirmation with current authority and use monotonic
revision fences, not just equality checks on email or a booking fingerprint.
Invalidate stale associations and require reconfirmation. The mounted form may
retain its original schema through transition state: refresh invitation metadata
separately, without replacing answers or mixing different published versions.

## Invitation provenance and prior participation
Each invitation sender keeps its own delivery evidence; a credential is usable only once its own delivery is accepted, and one sender's delivery must never stand in for another's. A new sender kind must be recognised at every database redemption point, not only in JS.

**Why:** a kind known only to JS mints links that fail at submission, or lets a UUID from one ledger authorise another.

"Already responded" must consider every response route, not just invitation completion: invitation responses use a booking-scoped respondent key that never collides with an ordinary-link response. form_submission has no member column; identified responses carry the normalised respondent email.

**Why:** checking only invitation completion let an attendee who answered via the member link receive a fresh link and answer twice.

**How to apply:** resends are explicit admin choices based on any earlier accepted send, never automatic; preview never mints links.

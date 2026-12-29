/**
 * iConnect Email Placeholder Inventory
 *
 * Single source of truth that documents every placeholder token supported
 * across iConnect email channels (workflows, contracts, due diligence,
 * form submissions, meetings/bookings, event confirmations/reminders,
 * footer/socials).
 *
 * This module is documentation-only. Substitution logic still lives in:
 *   - api/_lib/emailService.js                  (replacePlaceholders, footer/socials)
 *   - api/_lib/workflows.js                     (workflow email actions, set_password_url)
 *   - server/workflowEngine.ts                  (TS workflow runner)
 *   - api/_lib/eventConfirmationEmail.js        (event confirmation emails)
 *   - api/cron/send-event-reminders.js          (event reminders)
 *   - api/cron/send-contract-reminders.js       (contract reminders)
 *   - api/cron/send-contract-timeout-notifications.js
 *   - api/due-diligence/_stageActions.js        (DD stage actions, contract requests)
 *   - api/due-diligence/test-fire-reminder.js
 *   - api/due-diligence/test-fire-timeout.js
 *   - api/dd-meeting-requests/{resend,add-alternative}.js
 *   - api/forms/send-submission-email.js        (form submission emails)
 *   - api/functions/[functionName].js           (member/team invites)
 *   - api/pending-purchase-orders/index.js      (PO reminder emails)
 *   - api/_lib/membershipFeeTokenEmail.js       (membership fee-link emails)
 *   - api/_lib/membershipReminders.js           (membership renewal reminders)
 *   - api/_lib/transactionalPreferences.js      (final-envelope preference links)
 *
 * Two syntaxes are supported by the engine:
 *   - {{token}}   — form-field / workflow-time substitutions
 *   - [[token]]   — core database lookups (member.*, organization.*, etc.)
 *
 * Many tokens are accepted in BOTH syntaxes — both forms are listed when that
 * is the case. New tokens should be added here and kept in sync with the
 * substitution code paths.
 */
import { EVENT_CPD_EMAIL_PLACEHOLDERS } from '../../../shared/eventCpdEmailPlaceholders.js';

export const PLACEHOLDER_SYNTAX = {
  CURLY: 'curly',
  BRACKET: 'bracket',
};

export const PLACEHOLDER_CATEGORIES = [
  'CPD certificate email',
  'Member',
  'Organisation',
  'Contracts',
  'Due Diligence',
  'Meetings & Bookings',
  'Event Confirmation & Reminder',
  'Form Submissions',
  'Article Briefs',
  'Membership Fees',
  'Member Groups & Vacancies',
  'Workflow Triggers & Invites',
  'System & Links',
  'Footer & Socials',
];

export const PLACEHOLDER_CONTEXTS = [
  'CPD certificate emails',
  'Workflow Emails',
  'Contract Send / Reminders',
  'DD Stage Actions',
  'DD Reminders & Timeouts',
  'Meeting Booking Invitations',
  'Booking Confirmations',
  'Event Confirmations',
  'Event Reminders',
  'Form Submission Emails',
  'Member / Team Invites',
  'Purchase Order Reminders',
  'Article Brief Forms',
  'Membership Fee Link',
  'Membership Renewal Reminders',
  'Vacancy Application Decisions',
  'Transactional Emails',
  'Email Campaigns',
  'Email Footer (all emails)',
];

const entry = (
  token,
  syntax,
  category,
  description,
  contexts,
  source,
  extras = {},
) => ({
  token,
  syntax,
  category,
  description,
  contexts,
  source,
  prerequisites: extras.prerequisites || null,
  notes: extras.notes || null,
});

const BASE_EMAIL_PLACEHOLDERS = [
  entry(
    '{{event_sponsors}}', PLACEHOLDER_SYNTAX.CURLY, 'Event Confirmation & Reminder',
    'Public sponsor logos and names for the selected event, rendered as an email table.',
    ['Email Campaigns', 'Event Confirmations', 'Event Reminders'], 'Campaign event context / automatic event email context',
    { prerequisites: 'Select a campaign event. Event confirmations and reminders use their own event. No survey required.',
      notes: 'Body block only: insert in its own paragraph, never in subjects, button URLs, hrefs or inline text. Alias: [[event.sponsors]]. Resolves at send time; hidden sponsors or no sponsors produce no heading or content.' },
  ),
  entry(
    '[[event.sponsors]]', PLACEHOLDER_SYNTAX.BRACKET, 'Event Confirmation & Reminder',
    'Alias of {{event_sponsors}}: public sponsor logos and names, not a URL.',
    ['Email Campaigns', 'Event Confirmations', 'Event Reminders'], 'Campaign / event context',
    { notes: 'Standalone body paragraph only. Not supported in subjects or link attributes. No survey required.' },
  ),
  entry(
    '{{event_survey_url}}', PLACEHOLDER_SYNTAX.CURLY, 'System & Links',
    'Survey assignment URL for the event selected on this campaign. Reuse the same template for different events.',
    ['Email Campaigns', 'Event Confirmations', 'Event Reminders'], 'Campaign / event email survey settings',
    { prerequisites: 'Select a campaign event and, when it has multiple surveys, a specific assignment. The assignment must be open and the survey active and published.',
      notes: 'Use as a button URL, link href, body text or subject. Alias: [[event.survey_url]]. Login and survey access restrictions still apply. Never inferred from recipient booking history.' },
  ),
  entry(
    '[[event.survey_url]]', PLACEHOLDER_SYNTAX.BRACKET, 'System & Links',
    'Alias of {{event_survey_url}}; resolves from campaign event survey settings, not the template.',
    ['Email Campaigns', 'Event Confirmations', 'Event Reminders'], 'Campaign / event email survey settings',
  ),
  // --- Member ---
  entry(
    '[[member.id]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Internal member record ID for the recipient (or trigger member).',
    ['Workflow Emails', 'Form Submission Emails', 'Member / Team Invites'],
    'api/_lib/emailService.js (replacePlaceholders), api/forms/send-submission-email.js',
  ),
  entry(
    '[[member.full_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Member full name (first + last).',
    ['Workflow Emails', 'Form Submission Emails', 'Member / Team Invites'],
    'api/_lib/emailService.js, api/forms/send-submission-email.js, api/functions/[functionName].js',
  ),
  entry(
    '[[member.first_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Member first name. Also resolved from booking.attendee_first_name in event emails.',
    ['Workflow Emails', 'Form Submission Emails', 'Event Confirmations', 'Event Reminders', 'Member / Team Invites'],
    'api/_lib/emailService.js, api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[member.last_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Member last name.',
    ['Workflow Emails', 'Form Submission Emails', 'Event Confirmations', 'Event Reminders', 'Member / Team Invites'],
    'api/_lib/emailService.js, api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[member.email]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Member email address.',
    ['Workflow Emails', 'Form Submission Emails', 'Event Confirmations', 'Event Reminders', 'Member / Team Invites'],
    'api/_lib/emailService.js, api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[member.phone]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Member phone number.',
    ['Workflow Emails', 'Form Submission Emails'],
    'api/_lib/emailService.js (entityType=member direct lookup)',
  ),
  entry(
    '[[member_full_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Inviter full name in member/team invite emails (alias of [[member.full_name]]).',
    ['Member / Team Invites'],
    'api/functions/[functionName].js (member invite handler)',
  ),
  entry(
    '[[member_first_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Inviter first name in member/team invite emails.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '[[member_last_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Inviter last name in member/team invite emails.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '[[member_email]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Member',
    'Inviter email in member/team invite emails.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '{{first_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'Recipient first name. Resolved from member or DD/contract recipient.',
    ['Workflow Emails', 'DD Stage Actions', 'DD Reminders & Timeouts'],
    'api/_lib/workflows.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{last_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'Recipient last name.',
    ['Workflow Emails', 'DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{full_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'Recipient full name.',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'Generic recipient name (member or organisation, depending on context).',
    ['Workflow Emails', 'DD Stage Actions'],
    'api/_lib/workflows.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'Recipient email address.',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{member_first_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'New member first name (DD-created member emails).',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{member_last_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'New member last name (DD-created member emails).',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{member_email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'New member email (DD-created member emails).',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{member.first_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member',
    'Workflow placeholder resolved against the member entity.',
    ['Workflow Emails'],
    'api/_lib/workflows.js (replacePlaceholders entityType=member)',
  ),

  // --- Organisation ---
  entry(
    '[[organization.id]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Organisation',
    'Organisation record ID.',
    ['Workflow Emails', 'Form Submission Emails', 'Member / Team Invites'],
    'api/_lib/emailService.js, api/forms/send-submission-email.js',
  ),
  entry(
    '[[organization.name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Organisation',
    'Organisation display name.',
    ['Workflow Emails', 'Contract Send / Reminders', 'DD Stage Actions', 'Form Submission Emails', 'Member / Team Invites'],
    'api/_lib/emailService.js, api/cron/send-contract-reminders.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[organization.invoicing_email]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Organisation',
    'Organisation invoicing/billing email address.',
    ['Workflow Emails', 'Form Submission Emails'],
    'api/_lib/emailService.js, api/forms/send-submission-email.js',
  ),
  entry(
    '[[organization.phone]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Organisation',
    'Organisation phone number.',
    ['Workflow Emails', 'Form Submission Emails'],
    'api/_lib/emailService.js, api/forms/send-submission-email.js',
  ),
  entry(
    '[[organization_id]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Organisation',
    'Organisation ID alias used by member-invite handler.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '[[organization_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Organisation',
    'Organisation name alias used by member-invite handler.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '{{organization.name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Organisation',
    'Workflow placeholder resolved against the organisation entity.',
    ['Workflow Emails'],
    'api/_lib/workflows.js (replacePlaceholders entityType=organization)',
  ),
  entry(
    '{{organization_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Organisation',
    'Organisation name in DD-created member emails and member invites.',
    ['DD Stage Actions', 'Member / Team Invites'],
    'api/due-diligence/_stageActions.js, api/functions/[functionName].js',
  ),
  entry(
    '{{organization_id}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Organisation',
    'Organisation ID for member-invite emails.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '[[tenant.name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Organisation',
    'Workspace (iConnect site) display name.',
    ['Contract Send / Reminders', 'DD Stage Actions'],
    'api/cron/send-contract-reminders.js, api/cron/send-contract-timeout-notifications.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{tenant_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Organisation',
    'Workspace display name (curly alias). Also resolves in booking confirmations.',
    ['DD Stage Actions', 'Booking Confirmations'],
    'api/due-diligence/_stageActions.js',
  ),

  // --- Contracts ---
  entry(
    '[[contract.name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Contracts',
    'Name of the contract / form being signed.',
    ['Contract Send / Reminders'],
    'api/cron/send-contract-reminders.js, api/cron/send-contract-timeout-notifications.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{contract_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Contract name (curly alias).',
    ['Contract Send / Reminders'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[signer.name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Contracts',
    'Full name of the contract signer.',
    ['Contract Send / Reminders'],
    'api/cron/send-contract-reminders.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[signer.first_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Contracts',
    'First name of the contract signer.',
    ['Contract Send / Reminders'],
    'api/cron/send-contract-reminders.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[signer.last_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Contracts',
    'Last name of the contract signer.',
    ['Contract Send / Reminders'],
    'api/cron/send-contract-reminders.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[signer.email]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Contracts',
    'Email of the contract signer.',
    ['Contract Send / Reminders'],
    'api/cron/send-contract-reminders.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{signer_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Full signer name (curly alias).',
    ['Contract Send / Reminders'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{signer_first_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Signer first name (curly alias).',
    ['Contract Send / Reminders'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{signer_last_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Signer last name (curly alias).',
    ['Contract Send / Reminders'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{signer_email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Signer email (curly alias).',
    ['Contract Send / Reminders'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{sign_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Direct URL to the contract signing page for the recipient.',
    ['Contract Send / Reminders'],
    'api/due-diligence/_stageActions.js, api/cron/send-contract-reminders.js',
  ),
  entry(
    '{{signing_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Alias of {{sign_url}}.',
    ['Contract Send / Reminders'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{days_remaining}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Days remaining until the contract expiry deadline.',
    ['Contract Send / Reminders'],
    'api/cron/send-contract-reminders.js, api/cron/send-contract-timeout-notifications.js',
  ),
  entry(
    '{{days_since_sent}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Contracts',
    'Days since the contract invitation was sent.',
    ['Contract Send / Reminders'],
    'api/cron/send-contract-reminders.js',
  ),
  entry(
    '[[applicant.name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Contracts',
    'Applicant full name in contract timeout notifications.',
    ['Contract Send / Reminders'],
    'api/cron/send-contract-timeout-notifications.js',
  ),

  // --- Due Diligence ---
  entry(
    '{{due_diligence_status}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Current DD workflow status (e.g. submitted, in_review, approved).',
    ['DD Stage Actions', 'DD Reminders & Timeouts'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS / DD pipeline',
  ),
  entry(
    '{{due_diligence_stage}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Name of the current DD stage.',
    ['DD Stage Actions'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{due_diligence_score}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Computed DD score for the application.',
    ['DD Stage Actions'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{due_diligence_risk_level}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Calculated DD risk level (Low/Medium/High).',
    ['DD Stage Actions'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{due_diligence_form_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Name of the DD form/application.',
    ['DD Stage Actions'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{due_diligence_reviewer}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Name of the DD reviewer.',
    ['DD Stage Actions'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{due_diligence_review_date}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Date the DD review was completed.',
    ['DD Stage Actions'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{custom_message}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Free-text custom message entered when triggering a DD stage action (when prompt_custom_message is enabled).',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{dd_owner}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Display name of the DD owner (or default fallback).',
    ['DD Stage Actions', 'Contract Send / Reminders'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{dd_owner_email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Email address of the DD owner.',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[dd_owner]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Due Diligence',
    'DD owner display name (bracket alias).',
    ['Contract Send / Reminders', 'DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{recipient_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Recipient full name for DD-triggered emails.',
    ['DD Stage Actions', 'Meeting Booking Invitations'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{recipient_first_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Recipient first name.',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{recipient_last_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Recipient last name.',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{recipient_email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Recipient email address.',
    ['DD Stage Actions', 'Meeting Booking Invitations'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[recipient.name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Due Diligence',
    'Recipient full name (bracket alias).',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[recipient.first_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Due Diligence',
    'Recipient first name (bracket alias).',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[recipient.last_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Due Diligence',
    'Recipient last name (bracket alias).',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '[[recipient.email]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Due Diligence',
    'Recipient email (bracket alias).',
    ['DD Stage Actions'],
    'api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{submission.id}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Internal ID of the DD application submission.',
    ['DD Stage Actions', 'Form Submission Emails'],
    'api/forms/send-submission-email.js',
  ),
  entry(
    '{{submission.application_uid}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Public application UID for the DD submission.',
    ['DD Stage Actions', 'Form Submission Emails'],
    'api/forms/send-submission-email.js',
  ),
  entry(
    '{{submission.workflow_status}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Workflow status string for the submission.',
    ['DD Stage Actions', 'Form Submission Emails'],
    'api/forms/send-submission-email.js',
  ),
  entry(
    '{{submission.due_diligence_score}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Computed DD score on the submission record.',
    ['DD Stage Actions', 'Form Submission Emails'],
    'api/forms/send-submission-email.js',
  ),
  entry(
    '{{submission.risk_level}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Due Diligence',
    'Computed risk level on the submission record.',
    ['DD Stage Actions', 'Form Submission Emails'],
    'api/forms/send-submission-email.js',
  ),

  // --- Meetings & Bookings ---
  entry(
    '{{recipient_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Invitee name in meeting-booking invitation emails.',
    ['Meeting Booking Invitations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS / dd-meeting-requests',
    { notes: 'Same token reused from DD stage actions.' },
  ),
  entry(
    '{{recipient_email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Invitee email in meeting-booking invitation emails.',
    ['Meeting Booking Invitations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{meeting_type}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Name of the meeting type / template.',
    ['Meeting Booking Invitations', 'Booking Confirmations'],
    'api/dd-meeting-requests/{resend,add-alternative}.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{duration}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Meeting duration (e.g. "30 minutes").',
    ['Meeting Booking Invitations', 'Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{agent_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Host / booking agent display name.',
    ['Meeting Booking Invitations', 'Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{booking_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Plain URL to the public booking page for this meeting type.',
    ['Meeting Booking Invitations'],
    'api/dd-meeting-requests/{resend,add-alternative}.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{booking_link}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Pre-rendered HTML anchor ("Book a meeting") pointing at the booking URL.',
    ['Meeting Booking Invitations'],
    'api/dd-meeting-requests/{resend,add-alternative}.js, api/due-diligence/_stageActions.js',
  ),
  entry(
    '{{attendee_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Confirmed attendee full name.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{attendee_email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Confirmed attendee email address.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{attendee_notes}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Notes the attendee submitted with the booking.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{meeting_title}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Title of the booked meeting.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{meeting_date}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Localised meeting date (e.g. "Monday, 3 March 2026").',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{meeting_time}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Meeting start time.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{meeting_end_time}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Meeting end time.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{meeting_timezone}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Timezone the meeting times are expressed in.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
  ),
  entry(
    '{{zoom_join_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Zoom meeting join URL.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
    { prerequisites: 'Meeting type integrated with Zoom.' },
  ),
  entry(
    '{{zoom_password}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Zoom meeting password.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
    { prerequisites: 'Zoom meeting created with password.' },
  ),
  entry(
    '{{teams_join_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Microsoft Teams meeting join URL.',
    ['Booking Confirmations'],
    'EmailTemplateManagement PLACEHOLDER_GROUPS',
    { prerequisites: 'Meeting type integrated with Microsoft Teams.' },
  ),
  entry(
    '{{meeting_join_details}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Meetings & Bookings',
    'Smart "how to join" block resolved from the booking\'s meeting type. ' +
      'Renders the Zoom link + passcode, Teams link, or a friendly phone / ' +
      'in-person fallback message — so the template author does not need ' +
      'conditional logic. Use this instead of {{zoom_join_url}} / ' +
      '{{zoom_password}} / {{teams_join_url}} in DD booking confirmation emails.',
    ['Booking Confirmations'],
    'api/public/book/[slug].js (buildMeetingJoinDetails)',
  ),

  // --- Event Confirmation & Reminder ---
  entry(
    '[[attendee.first_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Attendee first name on the booking.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[attendee.last_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Attendee last name.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[attendee.email]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Attendee email address.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[event.name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Event name (alias of [[event.title]]).',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[event.title]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Event title.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[event.date]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Localised event start date.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[event.location]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Event location, or "Online Event" for online events.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[booking.id]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Internal booking record ID.',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '[[booking.reference]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Human-friendly booking reference.',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '[[booking.booking_reference]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Alias of [[booking.reference]].',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '{{booking_id}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Event Confirmation & Reminder',
    'Booking ID (curly form). Use in form links (…&booking_id={{booking_id}}) so the form opens with the attendee\'s booking; links to the event\'s booking-prefill forms on your own site get it automatically.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '{{booking_reference}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Event Confirmation & Reminder',
    'Booking reference (curly form).',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '[[booking.ticket_class]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Ticket class name (defaults to "Standard").',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '[[booking.ticket_price]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Per-ticket price formatted in GBP, or "Free".',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '[[booking.total_cost]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Total booking cost formatted in GBP, or "Free".',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '[[booking.offer_discount_description]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Description of the discount/offer applied to the booking.',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '[[booking.offer_discount_amount]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Saving amount from the applied discount/offer.',
    ['Event Confirmations'],
    'api/_lib/eventConfirmationEmail.js',
  ),
  entry(
    '[[booking.track_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Comma-separated list of track names the attendee is registered for.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[track_name]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Alias of [[booking.track_name]].',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
  ),
  entry(
    '[[zoom_link]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Zoom join link for the event (online events only).',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
    { prerequisites: 'Event configured as online with Zoom.' },
  ),
  entry(
    '[[session_schedule]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Pre-rendered HTML schedule of the attendee\u2019s sessions.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
    { prerequisites: 'Event has tracks/sessions.' },
  ),
  entry(
    '[[session_zoom_links]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Event Confirmation & Reminder',
    'Pre-rendered HTML list of per-session Zoom links.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
    { prerequisites: 'Sessions have individual Zoom links.' },
  ),
  entry(
    '{{agenda_schedule}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Event Confirmation & Reminder',
    'Pre-rendered HTML table of the event\u2019s agenda items (dates, types, descriptions, locations/join links). Blank when the event has no agenda.',
    ['Event Confirmations', 'Event Reminders'],
    'api/_lib/trainingAgenda.js (applyAgendaPlaceholders) via api/_lib/eventConfirmationEmail.js, api/cron/send-event-reminders.js',
    { notes: 'Also accepted as [[agenda_schedule]]. Works for any regular (non-complex) event; wrap optional content in {{#agenda_schedule}}...{{/agenda_schedule}} to hide it when no agenda exists.' },
  ),
  entry(
    '{{agenda_line_date}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Event Confirmation & Reminder',
    'Formatted date/time span of the agenda line a reminder is bound to.',
    ['Event Reminders'],
    'api/_lib/trainingAgenda.js via api/cron/send-event-reminders.js',
    { prerequisites: 'Reminder scheduled against a specific agenda line.', notes: 'Also accepted as [[agenda_line_date]].' },
  ),
  entry(
    '{{agenda_line_type}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Event Confirmation & Reminder',
    'Type of the agenda line a reminder is bound to (e.g. In person, Online).',
    ['Event Reminders'],
    'api/_lib/trainingAgenda.js via api/cron/send-event-reminders.js',
    { prerequisites: 'Reminder scheduled against a specific agenda line.', notes: 'Also accepted as [[agenda_line_type]].' },
  ),
  entry(
    '{{agenda_line_description}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Event Confirmation & Reminder',
    'Description of the agenda line a reminder is bound to.',
    ['Event Reminders'],
    'api/_lib/trainingAgenda.js via api/cron/send-event-reminders.js',
    { prerequisites: 'Reminder scheduled against a specific agenda line.', notes: 'Also accepted as [[agenda_line_description]].' },
  ),
  entry(
    '{{agenda_line_detail}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Event Confirmation & Reminder',
    'Location, join link or learning-platform link for the agenda line a reminder is bound to.',
    ['Event Reminders'],
    'api/_lib/trainingAgenda.js via api/cron/send-event-reminders.js',
    { prerequisites: 'Reminder scheduled against a specific agenda line.', notes: 'Also accepted as [[agenda_line_detail]].' },
  ),

  // --- Form Submissions ---
  entry(
    '{{<field_id>}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Form Submissions',
    'Resolves to the value submitted for the form field whose ID (UUID) is between the braces.',
    ['Form Submission Emails', 'Workflow Emails'],
    'api/forms/send-submission-email.js, api/_lib/workflows.js (resolveFieldIdPlaceholder)',
    { notes: 'Replace <field_id> with the actual field UUID, e.g. {{4a53827a-d7f0-4e81-b0db-5671f537550a}}.' },
  ),
  entry(
    '{{<field_label>}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Form Submissions',
    'Resolves to the value of the field whose label matches the token (case-sensitive).',
    ['Form Submission Emails'],
    'api/forms/send-submission-email.js',
    { notes: 'Replace <field_label> with the form field\u2019s label.' },
  ),
  entry(
    '{{record.<field>}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Form Submissions',
    'Generic record-scoped lookup against the trigger entity (workflow context).',
    ['Workflow Emails'],
    'api/_lib/emailService.js (replacePlaceholders entityType=record)',
  ),
  entry(
    '[[record.<field>]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Form Submissions',
    'Generic record-scoped DB lookup against the trigger entity.',
    ['Workflow Emails'],
    'api/_lib/emailService.js (replacePlaceholders entityType=record)',
  ),

  // --- Workflow Triggers & Invites ---
  entry(
    '{{invite_link}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Workflow Triggers & Invites',
    'Member/team signup link for invite emails.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '{{inviter_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Workflow Triggers & Invites',
    'Display name of the inviting member.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '{{invitee_email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Workflow Triggers & Invites',
    'Email of the invitee.',
    ['Member / Team Invites'],
    'api/functions/[functionName].js',
  ),
  entry(
    '[[job_posting.status]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'Workflow Triggers & Invites',
    'Status of the job posting entity (workflow context only).',
    ['Workflow Emails'],
    'api/_lib/workflows.js (job_posting field mappings)',
  ),
  entry(
    '{{current_date}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Workflow Triggers & Invites',
    'Date when the workflow runs. Used as a workflow action value (set_field source) and form field source.',
    ['Workflow Emails'],
    'api/_lib/workflows.js, api/forms/process-application.js',
    { notes: 'Used as a value source in workflows; not generally substituted into email body text.' },
  ),
  entry(
    '{{current_datetime}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Workflow Triggers & Invites',
    'Date and time when the workflow runs (workflow action value).',
    ['Workflow Emails'],
    'api/_lib/workflows.js',
  ),

  // --- System & Links ---
  entry(
    '{{set_password_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'System & Links',
    'Generates a one-time password-setup link for the recipient member and replaces the placeholder with an HTML "Set your password" anchor.',
    ['Workflow Emails', 'Form Submission Emails', 'DD Stage Actions'],
    'api/_lib/workflows.js (processSpecialPlaceholders), server/workflowEngine.ts, api/forms/send-submission-email.js',
    {
      prerequisites: 'Recipient must be a member record (not a free-text email). Whitespace and casing are tolerated, e.g. {{ set_password_url }}, {{SET_PASSWORD_URL}}.',
    },
  ),
  entry(
    '[[set_password_url]]',
    PLACEHOLDER_SYNTAX.BRACKET,
    'System & Links',
    'Bracket alias of {{set_password_url}} \u2014 same generation logic.',
    ['Workflow Emails', 'Form Submission Emails'],
    'api/_lib/workflows.js (processSpecialPlaceholders)',
  ),
  entry(
    '{{communication_preferences_link}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'System & Links',
    'HTML link to the recipient\u2019s communication-preferences page. In transactional email it is resolved only at the final delivery boundary.',
    ['Workflow Emails', 'DD Stage Actions', 'Transactional Emails'],
    'api/_lib/transactionalPreferences.js, api/_lib/emailService.js',
    {
      prerequisites: 'A transactional message must have one verified member addressee in the workspace and no CC or BCC recipients.',
      notes: 'The final transport derives identity from the actual envelope recipient, not template or workflow context. If the recipient is not uniquely verified, identity is unavailable, or the message has multiple To/CC/BCC recipients, no personal signed URL is emitted; a non-clickable safe fallback is rendered.',
    },
  ),
  entry(
    '{{communication_preferences_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'System & Links',
    'Plain URL to the recipient\u2019s communication-preferences page, subject to the same final-envelope checks as {{communication_preferences_link}}.',
    ['Workflow Emails', 'DD Stage Actions', 'Transactional Emails'],
    'api/_lib/transactionalPreferences.js, api/_lib/emailService.js',
    {
      prerequisites: 'A transactional message must have one verified member addressee in the workspace and no CC or BCC recipients.',
      notes: 'No personal signed URL is emitted when recipient identity cannot be verified safely; the placeholder becomes a non-clickable fallback.',
    },
  ),
  entry(
    '{{unsubscribe_link}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'System & Links',
    'Unsubscribe-link alias. Campaign delivery keeps its campaign-specific tracked unsubscribe link; transactional delivery resolves it to the verified recipient\u2019s communication-preferences page.',
    ['Transactional Emails', 'Email Campaigns'],
    'api/_lib/transactionalPreferences.js, api/_lib/emailService.js, api/_lib/campaignService.js',
    {
      prerequisites: 'For transactional delivery: exactly one verified member addressee in the workspace and no CC or BCC recipients.',
      notes: 'Transactional resolution happens at the final transport boundary. Multi-recipient messages and unavailable or ambiguous identities receive a non-clickable safe fallback, never a personal signed link. Campaign substitution and one-click List-Unsubscribe headers are unchanged.',
    },
  ),
  entry(
    '{{unsubscribe_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'System & Links',
    'Plain-URL alias of {{unsubscribe_link}}. Campaigns retain their tracked campaign URL; transactional delivery uses the verified recipient\u2019s communication-preferences URL.',
    ['Transactional Emails', 'Email Campaigns'],
    'api/_lib/transactionalPreferences.js, api/_lib/emailService.js, api/_lib/campaignService.js',
    {
      prerequisites: 'For transactional delivery: exactly one verified member addressee in the workspace and no CC or BCC recipients.',
      notes: 'No personal signed URL is emitted for multiple To recipients, any CC/BCC recipient, or an unavailable/ambiguous workspace member identity. Those cases render a non-clickable safe fallback. Campaign behavior is unchanged.',
    },
  ),
  entry(
    '{{timestamp}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'System & Links',
    'ISO timestamp emitted by the email engine for diagnostic / audit purposes.',
    ['Workflow Emails'],
    'api/_lib/emailService.js',
  ),

  // --- Footer & Socials ---
  entry(
    '{{linkedin_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Footer & Socials',
    'Workspace LinkedIn profile URL configured under Social Icons.',
    ['Email Footer (all emails)'],
    'api/_lib/emailService.js (replaceSocialPlaceholdersInFooter)',
    { prerequisites: 'Workspace must have LinkedIn URL set in social_icons_config.' },
  ),
  entry(
    '{{twitter_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Footer & Socials',
    'Workspace Twitter / X profile URL.',
    ['Email Footer (all emails)'],
    'api/_lib/emailService.js',
    { prerequisites: 'Workspace must have Twitter URL set in social_icons_config.' },
  ),
  entry(
    '{{facebook_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Footer & Socials',
    'Workspace Facebook page URL.',
    ['Email Footer (all emails)'],
    'api/_lib/emailService.js',
    { prerequisites: 'Workspace must have Facebook URL set in social_icons_config.' },
  ),
  entry(
    '{{instagram_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Footer & Socials',
    'Workspace Instagram profile URL.',
    ['Email Footer (all emails)'],
    'api/_lib/emailService.js',
    { prerequisites: 'Workspace must have Instagram URL set in social_icons_config.' },
  ),
  entry(
    '{{youtube_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Footer & Socials',
    'Workspace YouTube channel URL.',
    ['Email Footer (all emails)'],
    'api/_lib/emailService.js',
    { prerequisites: 'Workspace must have YouTube URL set in social_icons_config.' },
  ),

  // --- Article Briefs ---
  entry(
    '{{brief.title}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Title of the article brief whose copyright / case-study form is being sent.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-copyright-form.js, send-case-study-form.js',
  ),
  entry(
    '{{writer.first_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'First name of the writer assigned to the brief (internal member or external writer).',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-copyright-form.js',
  ),
  entry(
    '{{writer.last_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Last name of the writer assigned to the brief.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-copyright-form.js',
  ),
  entry(
    '{{writer.full_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Full name of the writer assigned to the brief.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-copyright-form.js',
  ),
  entry(
    '{{writer.email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Email of the writer assigned to the brief.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-copyright-form.js',
  ),
  entry(
    '{{provider.first_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'First name of the case-study provider (interviewee/external source).',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-case-study-form.js',
  ),
  entry(
    '{{provider.last_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Last name of the case-study provider.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-case-study-form.js',
  ),
  entry(
    '{{provider.full_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Full name of the case-study provider.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-case-study-form.js',
  ),
  entry(
    '{{provider.email}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Email of the case-study provider.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-case-study-form.js',
  ),
  entry(
    '{{form_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Public URL to the copyright-assignment / permission form for the recipient. Pre-filled with the brief, recipient, and (for case studies) the upload URL.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-copyright-form.js, send-case-study-form.js',
  ),
  entry(
    '{{upload_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Article Briefs',
    'Public URL where the case-study provider uploads supporting assets. Only populated on the case-study form.',
    ['Article Brief Forms'],
    'api/article-briefs/[briefId]/send-case-study-form.js',
  ),

  // --- Membership Fees (fee-link email per tier and renewal reminders) ---
  entry(
    '{{payment_link}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'HTML anchor pointing at the personalised payment / submit-PO page. It is required in a selected fee-link email template and optional in a membership renewal reminder template.',
    ['Membership Fee Link', 'Membership Renewal Reminders'],
    'api/_lib/membershipFeeTokenEmail.js, api/_lib/membershipReminders.js',
    {
      prerequisites: 'Renewal reminders create a link only for an eligible upfront, non-recurring renewal after its separately configured renewal window opens.',
      notes: 'If a linked reminder becomes due before renewal opens, delivery is deferred until the opening date. Active monthly card or Direct Debit renewals and already-paid successors do not receive a payment-link reminder. Reminder templates without this token remain informational and follow their existing schedule.',
    },
  ),
  entry(
    '{{recipient_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Display name addressed in the salutation. Falls back to the organisation name (or workspace name if missing).',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{organisation_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Name of the organisation being invoiced. {{organization_name}} is also accepted as a US-spelling alias.',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{organization_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'US-spelling alias of {{organisation_name}}.',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{membership_year}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Membership year label the fee covers (e.g. "2026" or "2026/2027").',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{tier_label}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Tier band label resolved for the organisation (e.g. "Small School").',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{final_cost}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Net membership fee for the period, pre-formatted with the workspace currency symbol (e.g. "£249.00").',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{currency}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'ISO currency code used for the fee (e.g. "GBP", "USD", "EUR").',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{vat_amount}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'VAT/tax amount applied on top of the net fee, pre-formatted with the currency symbol. Empty string when no VAT applies.',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{total_with_vat}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Total payable including VAT, pre-formatted with the currency symbol. Empty string when no VAT applies (use {{final_cost}} instead).',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{po_number}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Existing Purchase Order number on file for this membership year. Empty string when no PO is on file yet.',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{expires_at}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Human-readable expiry date of the payment link (e.g. "4 May 2026").',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{xero_invoice_number}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Xero invoice number when an invoice has been pre-created for this fee (e.g. cron-scheduled renewals). Empty string for ad-hoc fee emails without a Xero invoice.',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{xero_online_invoice_url}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Xero "View online invoice" URL for the pre-created invoice. Empty string when the invoice has no online URL or none was created.',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{invoice_description}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'The tier config\'s "Description for invoice" text (with {year} substituted), matching the fee line on the Xero/QBO invoice. Empty string when no description is configured.',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),
  entry(
    '{{tenant_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Membership Fees',
    'Name of the membership organisation issuing the fee (your workspace).',
    ['Membership Fee Link'],
    'api/_lib/membershipFeeTokenEmail.js',
  ),

  // --- Member Groups & Vacancies ---
  entry(
    '{{member_group_name}}',
    PLACEHOLDER_SYNTAX.CURLY,
    'Member Groups & Vacancies',
    'The name of the member group associated with a vacancy application. Resolves to the group\'s display name in approval and decline decision emails sent to applicants.',
    ['Vacancy Application Decisions'],
    'api/admin/email-placeholder-samples.js, api/_lib/emailService.js',
  ),
];

// The send-time CPD renderer and the manual template picker use this shared
// whitelist. Keep existing inventory entries (and their other email contexts)
// while merging CPD metadata, then append only the tokens not already listed.
const cpdByToken = new Map(EVENT_CPD_EMAIL_PLACEHOLDERS.map((p) => [p.token, p]));
const baseTokens = new Set(BASE_EMAIL_PLACEHOLDERS.map((p) => p.token));
export const EMAIL_PLACEHOLDERS = [
  ...BASE_EMAIL_PLACEHOLDERS.map((p) => {
    const cpd = cpdByToken.get(p.token);
    return cpd ? {
      ...p,
      description: `${p.description} In manual CPD certificate emails: ${cpd.description}`,
      contexts: [...new Set([...p.contexts, 'CPD certificate emails'])],
      source: `${p.source}; api/_lib/eventCpdEmail.js`,
    } : p;
  }),
  ...EVENT_CPD_EMAIL_PLACEHOLDERS.filter((p) => !baseTokens.has(p.token)).map((p) =>
    entry(p.token, PLACEHOLDER_SYNTAX.CURLY, 'CPD certificate email', p.description,
      ['CPD certificate emails'], 'shared/eventCpdEmailPlaceholders.js / api/_lib/eventCpdEmail.js',
      p.token === '{{event_survey_list}}'
        ? { notes: 'Body block only, not a URL or button href. Previews retain the literal token and never expose attendee bearer links.' }
        : {}),
  ),
];

// Produce a short, human-readable label for a placeholder token, suitable for
// a chip/label in the email builder (e.g. '[[member.first_name]]' →
// 'Member · First name'). Falls back to a humanised token when the token is not
// in the inventory.
export function placeholderFriendlyLabel(token, preferCpd = false) {
  if (!token) return '';
  const cpd = cpdByToken.get(token);
  if (preferCpd && cpd) return `CPD certificate email · ${cpd.label}`;
  const found = EMAIL_PLACEHOLDERS.find((p) => p.token === token);
  if (cpd && found?.category === 'CPD certificate email') return `CPD certificate email · ${cpd.label}`;
  const inner = String(token).replace(/^[\[{]+/, '').replace(/[\]}]+$/, '');
  const field = inner.split('.').pop().replace(/_/g, ' ').trim();
  const humanField = field ? field.charAt(0).toUpperCase() + field.slice(1) : token;
  if (found) return `${found.category} · ${humanField}`;
  return humanField;
}

export function groupPlaceholdersByCategory(placeholders = EMAIL_PLACEHOLDERS) {
  const grouped = new Map();
  for (const cat of PLACEHOLDER_CATEGORIES) grouped.set(cat, []);
  for (const p of placeholders) {
    if (!grouped.has(p.category)) grouped.set(p.category, []);
    grouped.get(p.category).push(p);
  }
  return Array.from(grouped.entries())
    .filter(([, items]) => items.length > 0)
    .map(([category, items]) => ({ category, items }));
}

// The visual builder presents the full CPD set together, including tokens
// already used by other contexts, without duplicating options in the dropdown.
export function groupBuilderPlaceholders() {
  const cpdItems = EVENT_CPD_EMAIL_PLACEHOLDERS.map(({ token }) =>
    EMAIL_PLACEHOLDERS.find((p) => p.token === token));
  return [
    { category: 'CPD certificate email', items: cpdItems },
    ...groupPlaceholdersByCategory(EMAIL_PLACEHOLDERS.filter((p) => !cpdByToken.has(p.token))),
  ];
}

export function filterPlaceholders(placeholders, { search = '', categories = [], contexts = [], syntax = null } = {}) {
  const q = search.trim().toLowerCase();
  return placeholders.filter((p) => {
    if (categories.length && !categories.includes(p.category)) return false;
    if (syntax && p.syntax !== syntax) return false;
    if (contexts.length && !contexts.some((c) => p.contexts.includes(c))) return false;
    if (q) {
      const hay = [
        p.token,
        p.description,
        p.category,
        p.source,
        p.notes || '',
        p.prerequisites || '',
        ...p.contexts,
      ]
        .join(' \u2022 ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

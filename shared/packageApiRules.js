/**
 * Which package feature each API request needs (package Stage 3).
 *
 * First matching rule wins. A rule's answer is:
 *   'feature-key'        the tenant needs that feature
 *   ['a', 'b']           the tenant needs all of them
 *   { any: ['a', 'b'] }  one of them is enough
 *   ALWAYS               never blocked by a package
 *
 * ALWAYS covers what every level includes, and money or bookings already
 * committed: payment webhooks and returns, collections, invoices, issued
 * certificates and existing tickets must keep working after a downgrade.
 *
 * A new endpoint that matches no rule fails api/_lib/packageGate.test.mjs.
 */
export const ALWAYS = 'always';

const rule = (needs, ...patterns) => patterns.map((p) => [new RegExp(`^(?:${p})(?:/|$)`), needs]);

// Commitments already made, and platform plumbing.
const COMMITMENT_RULES = rule(ALWAYS,
    'webhooks', 'cron', 'platform', 'health',
    'booking-invoice', 'booking-credit-note', 'membership-invoice', 'training-fund-invoice',
    'form-submission-invoice', 'my-tickets', 'booking-cancellation-requests', 'booking-transfer-requests',
    'complex-event-bookings/update-po',
    'public/(?:pending-po|checkin-qr|membership-invoice-pdf|event-waiting-list-removal|group-booking|dd-invitations|award-certificate|sales-ticket-registration|form-payment|form-payment-providers)',
    'public/fundraising/confirm-donation', 'speaker-awards/certificate', 'reports/attendee-cpd-certificate',
    'membership/(?:dd-self-service|mandate-replacement|historical-invoice|historical-invoices|historical-dd|historical-dd-invoice|monthly-recovery|direct-debit|member-history|payment-plan)',
    'admin/(?:dd-cancellation-requests|gocardless-dd|gocardless-mandate-discovery|stripe-membership-webhooks|event-invoice-diagnose|event-invoice-retry|event-funnel-invoice-issues|membership-invoice-retry|membership-payment-reconcile|form-invoice-settlement|pending-scheduled-jobs)',
    'admin/members/[^/]+/gocardless-mandate', 'event-funnels/(?:reversals|invoices)',
    // The booking page asks "is there a funnel?" (answered "no" without the
    // package), and existing orders must still be read, paid, checked and
    // cancelled. The handlers refuse new purchases themselves.
    'event-funnels/(?:entry|journey|checkout)',
    'xero/(?:callback|disconnect)', 'quickbooks/(?:callback|disconnect)',
    // Zoho sync is to be retired and is not sold.
    'zoho-crm', 'zoho-campaigns', 'admin/zoho-crm-sync', 'stage-zoho-crm-actions');

// What an organisation paused for non-payment can still change: signing in,
// paying, and the commitments above.
const WHILE_PAUSED = rule(ALWAYS,
  'auth', 'tenant', 'public/signup-start', 'public/signup-verify',
  // Support and help stay reachable whatever the billing state.
  'admin/(?:plan-checkout|billing-manage|package-request|portal-session|launch-workshop|platform-support)', 'help', 'entities/booking');

export function allowedWhilePaused(path) {
  const clean = String(path || '').replace(/^\/+|\/+$/g, '').replace(/^api\//, '').toLowerCase();
  return [...COMMITMENT_RULES, ...WHILE_PAUSED].some(([pattern]) => pattern.test(clean));
}

export const API_RULES = [
  ...COMMITMENT_RULES,

  // ---- Membership ----
  ...rule('membership', 'membership', 'forms/membership-payment', 'public/membership-fees',
    'admin/(?:member-lifecycle|membership-change-policy|membership-joining-journey|membership-renewal-journey|membership-payment-report|nmc-membership-report)',
    'reports/complimentary-memberships'),

  // ---- Directories ----
  ...rule('directories', 'organisation-directory', 'directory-carousel', 'dynamic-directory',
    'public/dynamic-directory', 'public/organisations', 'public/organisation-field-values'),

  // ---- Forms, surveys, due diligence, AI journey ----
  ...rule('ai-tools', 'forms/ai-journey'),
  ...rule('surveys', 'forms/publish-survey', 'surveys', 'public/survey-assignment', 'reports/(?:survey-report|registrant-survey-email)'),
  ...rule('due-diligence', 'due-diligence', 'dd-meeting-requests', 'stage-email-actions', 'stage-field-mapping-actions',
    'stage-meeting-requests', 'stage-member-actions', 'reports/(?:dd-forms|due-diligence-stats)'),
  ...rule('forms', 'forms', 'contracts', 'public/(?:form|forms|form-[^/]+|alternative-signer)',
    'admin/(?:form-[^/]+|manual-form-submission|update-submission-field)', 'reports/form-conversion-report'),

  // ---- Events ----
  ...rule('enhanced-events', 'complex-events', 'complex-event-sessions', 'complex-event-bookings',
    'public/(?:complex-event[^/]*)', 'reports/session-intentions'),
  ...rule('check-in-badge-printing', 'admin/event-checkin', 'badge-templates', 'badge-instructions', 'print-stations', 'print-hub'),
  ...rule('conference-app', 'event-announcements', 'event-messaging', 'mobile/(?:conference|announcements)'),
  ...rule(['surveys', 'conference-app'], 'mobile/survey-attempt'),
  ...rule('learning-cpd', 'lms', 'videos', 'cpd-certificate-templates', 'mobile/learning',
    'admin/(?:event-cpd-[^/]+|manual-cpd-awards|member-cpd-points)',
    'members/[^/]+/(?:cpd-certificate|cpd-points|learning)'),
  ...rule('event-funnels', 'event-funnels'),
  ...rule('standard-events', 'events', 'event-emails', 'booking/list-unused', 'event-invoice-address',
    'member/event-waiting-list', 'mobile/events', 'admin/(?:events|event-registration-communication|event-registration-member|event-waiting-list|public-ticket-members|public-invoice-po-billing)',
    'public/(?:event|events|event-agenda|event-agenda-summaries|event-click|event-registration-associations|event-registration-consent|event-sponsors|event-waiting-list|check-event-slug)',
    'reports/(?:event-budget-report|event-budget-report-cost-lines|event-registration-report|event-speakers)',
    'resources/check-event-access'),

  // ---- Integrations ----
  ...rule('integrations', 'zoom', 'teams', 'xero', 'quickbooks', 'admin/(?:integrations|xero-status|quickbooks-test-connection)'),

  // ---- Engagement ----
  ...rule('project-boards', 'projects'),
  ...rule(['member-groups', 'project-boards'], 'member-group-projects'),
  ...rule({ any: ['member-groups', 'conference-app'] }, 'mobile/member-groups', 'member-groups/forums', 'forum'),
  ...rule('member-groups', 'member-groups', 'member-group-events', 'member-group-guests', 'member-group-invites', 'member-campaigns',
    'public/(?:member-group-content|member-group-invites|member-group-members|member-groups|guest-approval)',
    'admin/member-group-classification-report'),
  ...rule('email-campaigns', 'email-campaigns', 'audience-lists', 'workflows', 'functions/execute-workflow',
    'admin/communications', 'admin/external-subscribers'),
  ...rule('job-boards', 'member/job-alerts', 'mobile/job-board', 'public/job-postings', 'admin/(?:job-alerts|job-feed)'),
  ...rule('fundraising', 'fundraising', 'public/fundraising'),
  ...rule('speakers-sponsors', 'speaker-awards', 'public/speakers', 'admin/(?:speakers|speaker-[^/]+)',
    'members/[^/]+/(?:speaker-awards|speaker-certificate)', 'members/me/speaker-awards',
    'reports/(?:speaker-awards-reprocess|speaker-certificate)'),
  ...rule('membership-badges', 'my-badges', 'admin/members/[^/]+/badges'),
  ...rule('meeting-booking', 'booking', 'booking-agents', 'availability-profiles', 'meeting-templates',
    'agent-meeting-templates', 'public/book'),

  // ---- Professional ----
  ...rule('awards-judging', 'awards', 'judging', 'public/(?:awards|awards-event)'),
  ...rule('sales', 'sales', 'opportunities', 'opportunity-settings', 'public/(?:sales-quote|sales-quote-entry|event-allocation)',
    'reports/proposal-reservation-attendees'),
  ...rule('advanced-crm', 'custom-objects', 'internal-reports', 'public/custom-object-report', 'crm/organisation-engagement',
    'reports/engagement-report', 'storage/custom-object-upload-url'),
  ...rule('publications', 'article-briefs', 'external-writers', 'public/case-study-upload'),
  ...rule('ai-tools', 'ai-compositions', 'ai-reports', 'member-ai', 'admin/(?:ai-design-studio|member-ai-settings)'),

  // ---- Content and website ----
  ...rule('news-resources-blogs', 'articles', 'article-follows', 'resources', 'galleries', 'mobile/(?:news|blogs|resources)',
    'public/(?:article|article-comments|article-preview|article-reactions|articles|article-settings|categories|comment-reactions|galleries|gallery-directory|gallery|news|news-post|resource|resources|resource-categories|resource-author-settings)',
    'reports/(?:article-view-counts|article-views-stats|resource-views-stats)'),
  ...rule('directories', 'mobile/directories'),
  ...rule('website-builder', 'canvas', 'canvas-design', 'canvas-page-audits', 'canvas-symbols', 'canvas-templates',
    'canvas-versions', 'cms-popups', 'wall-of-fame', 'tenant-canvas-theme', 'unfurl-preview', 'redirects/settings',
    'public/(?:wall-of-fame|canvas-symbols|card-decks|banners|microsites)',
    'admin/(?:accessibility-audits|canvas-[^/]+|cms-popups|microsites|page-management-meta)'),

  // ---- Included in every level ----
  ...rule(ALWAYS,
    'entities', // checked per entity below
    'auth', 'tenant', 'dashboard', 'functions', 'storage', 'support', 'help', 'integrations', 'imports', 'outlook',
    'communication', 'email-templates', 'email-preferences', 'track', 'bookmarks', 'crm', 'members', 'roles',
    'redirects', 'render', 'og-image', 'invoicing-address', 'pending-purchase-orders', 'debug-workflows', 'dry-run-email',
    'biography-helper-settings', 'member-affiliations', 'member-affiliation-settings', 'member-record-preferences',
    'my-member-field-permissions', 'my-organization', 'my-organization-field-permissions',
    'mobile/(?:about-me|inbox|notifications)',
    'public/(?:address-lookup|ai-help-persona|aire-support|bespoke-enquiry|button-styles|case-studies|check-member-email|communication-categories|custom-field|favicon|favicon-url|manifest|robots\\.txt|sitemap\\.xml|cookie-consent|google-fonts|gsf-map|homepage-route|installed-fonts|launch-workshop|navigation-items|organisation|organisation-groups|package-levels|page|platform-defaults|portal-branding|prerender|role|roles|search|signup-start|signup-verify|social-icon|subscribe|system-settings|team-invites|tenant-branding|tenant-redirect|typography-styles)',
    'admin/(?:platform-support|backfill-[^/]+|cookie-consent|email-placeholder-[^/]+|fix-blog-handles|init-[^/]+|launch-workshop|member-notes|members|migrate-fundraising-registration|mobile-navigation|onboarding|onboarding-checklist|organisation-details|organisation-groups|organisations|organization-notes|organizations|outlook-sync-settings|package-request|payment-attention|billing-manage|plan-checkout|plan-usage|portal-session|relationship-display-labels|roles|sample-content|scheduled-task-logs|stripe-payout-report|seed-[^/]+|settings|tenant|tenant-branding|training-fund-transactions|voucher-[^/]+|wp-sync-settings)',
    'reports/(?:activity-stats|application-funnel-stats|decisions-stats|export|member-org-type-stats|member-stats|new-org-stats|org-type-stats|public-invoice-po|reconcile-booking-credits|verification-stats)',
    'member'),
];

/** Generic data access: the entity decides. Entities not listed are always available. */
const entityRules = {
  membership: 'MembershipTierConfig MembershipTierBand MemberMembershipHistory MemberMembershipInvoicing',
  directories: 'DynamicDirectory',
  forms: 'Form FormSubmission FormSubmissionEmail FormSubmissionSavedView ContractDocument ContractSigner ContractReminder',
  surveys: 'SurveyVersion SurveyAnswer',
  'due-diligence': 'FormDueDiligenceConfig FormSubmissionDueDiligence',
  'standard-events': 'Event EventAgendaItem EventCostLine',
  'enhanced-events': 'ComplexEvent ComplexEventTrack ComplexEventSession ComplexEventTicketClass ComplexEventBooking ComplexEventSessionCheckin',
  'job-boards': 'JobPosting',
  'news-resources-blogs': 'BlogPost ArticleCategory NewsPost Resource ResourceCategory ResourceFolder ResourceAuthorSettings ArticleComment ArticleReaction ArticleView CommentReaction Gallery GalleryPhoto',
  'website-builder': 'IEditPage IEditPageElement IEditPageFolder IEditElementTemplate PageBanner Floater CardDeck Microsite RedirectMapping WallOfFameSection WallOfFameCategory WallOfFamePerson',
  'member-groups': 'MemberGroup MemberGroupAssignment MemberGroupActivity MemberGroupClassification MemberGroupGuest MemberGroupSponsorCategory MemberGroupSponsorAssignment Vacancy VacancyApplication VacancyAward VacancyDecline VacancyDecisionEmail',
  'membership-badges': 'Award AwardClassification Badge AwardSublevel OfflineAward OfflineAwardAssignment EngagementAward EngagementAwardAssignment OrganisationAward OrganisationAwardAssignment',
  'email-campaigns': 'Workflow WorkflowLog',
  'speakers-sponsors': 'Speaker',
  'learning-cpd': 'CpdCertificateTemplate CpdCertificatePlaceholder',
  publications: 'GuestWriter',
};

export const ENTITY_FEATURES = Object.fromEntries(Object.entries(entityRules)
  .flatMap(([feature, names]) => names.split(' ').map((name) => [name.toLowerCase(), feature])));

// Existing tickets stay readable and cancellable whatever the package.
const COMMITTED_ENTITIES = new Set(['booking']);

/**
 * @param path API path without the leading /api/ and without a query string
 * @returns a rule answer, or null when no rule covers the path
 */
export function apiRequirement(path) {
  const clean = String(path || '').replace(/^\/+|\/+$/g, '').replace(/^api\//, '');
  const [first, entity] = clean.split('/');
  if (first === 'entities' && entity) {
    const name = entity.toLowerCase();
    if (COMMITTED_ENTITIES.has(name)) return ALWAYS;
    return ENTITY_FEATURES[name] || ALWAYS;
  }
  const match = API_RULES.find(([pattern]) => pattern.test(clean));
  return match ? match[1] : null;
}

/** Is the requirement met by these features? */
export function isSatisfied(needs, features) {
  if (!needs || needs === ALWAYS) return true;
  if (typeof needs === 'string') return features.includes(needs);
  if (Array.isArray(needs)) return needs.every((key) => features.includes(key));
  return needs.any.some((key) => features.includes(key));
}

const writes = new Set(['POST', 'PUT', 'PATCH']);

/**
 * Finer rules that depend on what is being saved, on top of the path rule.
 * Returns a list of extra requirements.
 */
export function bodyRequirements(path, req) {
  const clean = String(path || '').replace(/^\/+|\/+$/g, '');
  const body = req?.body;
  if (!writes.has(req?.method) || !body || typeof body !== 'object') return [];
  const rows = Array.isArray(body) ? body : [body];
  // Multi-Day events, including switching a standard event to Multi-Day.
  if (/^entities\/event(\/|$)/i.test(clean) && rows.some((row) => row?.is_training === true)) return ['enhanced-events'];
  // Surveys attached to sessions.
  if (/^surveys\/event-assignments/.test(clean) && body.session_ids !== undefined) return ['enhanced-events'];
  // The conference app's personal agenda is for Multi-Session events.
  if (/^mobile\/conference(\/|$)/.test(clean) && body.action === 'set-session-intention') return ['enhanced-events'];
  return [];
}

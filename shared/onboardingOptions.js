/** What the setup wizard may offer, by the package feature each choice needs. */
/** Organisation types. They only choose the sample content; nothing is restricted. */
export const ONBOARDING_PERSONAS = [
  { code: 'professional_body', label: 'Professional body or institute', text: 'Professional membership and chartered bodies' },
  { code: 'trade_association', label: 'Trade or industry association', text: 'Industry networks and representative bodies' },
  { code: 'learned_society', label: 'Learned or specialist society', text: 'Scientific, academic and specialist societies' },
  { code: 'charity', label: 'Charity or non-profit', text: 'Charities, foundations and voluntary organisations' },
  { code: 'education', label: 'Education or training provider', text: 'Education and professional development' },
  { code: 'accreditation_body', label: 'Accreditation or certification body', text: 'Professional standards and qualifications' },
  { code: 'alumni', label: 'Alumni network', text: 'Former students and alumni communities' },
  { code: 'club_community', label: 'Club or community group', text: 'Social, sports and faith-based communities' },
  { code: 'other', label: 'Other organisation', text: 'An organisation not listed above' },
];

// Codes saved by the earlier wizard.
const RENAMED_PERSONAS = { gym: 'club_community', faith_community: 'club_community', club_society: 'club_community' };
export const normalizePersona = (code) => RENAMED_PERSONAS[code] || code;

export const MAX_PRIORITIES = 3;

/**
 * What an organisation can choose to try first. `table` (with optional `match`)
 * is how the dashboard checklist knows it has been done; without one the item is
 * a shortcut and is not counted.
 */
const priority = (group, code, feature, label, link, table, match) => ({ group, code, feature, label, link, table, match });
// Shown only once the organisation asks to see everything.
const extra = (...args) => ({ ...priority(...args), more: true });

export const ONBOARDING_PRIORITIES = [
  priority('Membership', 'membership', 'membership', 'Set up joining and renewals', '/MembershipTierManagement', 'membership_tier_config'),
  priority('Membership', 'directory', 'directories', 'Publish a member directory', '/MemberDirectorySettings'),
  priority('Website and content', 'website', 'website-builder', 'Build your website', '/IEditPageManagement', 'i_edit_page'),
  priority('Website and content', 'content', 'news-resources-blogs', 'Publish news and resources', '/ResourceManagement', 'resource', { is_sample: false }),
  priority('Website and content', 'forms', 'forms', 'Collect information with forms', '/FormManagement', 'form'),
  priority('Events and conferences', 'events', 'standard-events', 'Run an event', '/CreateEvent', 'event', { is_sample: false }),
  priority('Events and conferences', 'conferences', 'enhanced-events', 'Run a conference or training programme', '/CreateComplexEvent', 'event', { is_complex: true }),
  priority('Events and conferences', 'check-in', 'check-in-badge-printing', 'Check in attendees and print badges', '/EventCheckInDashboard'),
  priority('Events and conferences', 'conference-app', 'conference-app', 'Use the mobile conference app', '/EventAnnouncements'),
  priority('Community', 'email', 'email-campaigns', 'Email your members', '/CommunicationsManagement', 'email_campaign'),
  priority('Community', 'groups', 'member-groups', 'Start member groups and forums', '/MemberGroupManagement', 'member_group'),
  priority('Community', 'jobs', 'job-boards', 'Open a job or volunteer board', '/JobPostingManagement', 'job_posting'),
  priority('Community', 'surveys', 'surveys', 'Survey your members', '/SurveyReports'),
  priority('Community', 'fundraising', 'fundraising', 'Raise funds', '/FundraisingManagement', 'fundraising_campaign', { is_sample: false }),
  priority('Learning and recognition', 'learning', 'learning-cpd', 'Offer courses and CPD', '/learning/overview', 'lms_course'),
  priority('Learning and recognition', 'awards', 'awards-judging', 'Run awards and judging', '/awards', 'awards_programme'),
  priority('Operations', 'projects', 'project-boards', 'Organise work on project boards', '/ProjectBoards', 'project_board'),
  priority('Operations', 'sales', 'sales', 'Manage sales and proposals', '/sales/dashboard', 'opportunity'),
  extra('Membership', 'badges', 'membership-badges', 'Award membership badges', '/BadgeManagement', 'badge'),
  extra('Events and conferences', 'speakers-sponsors', 'speakers-sponsors', 'Manage speakers and sponsors', '/SpeakerManagement', 'speaker'),
  extra('Website and content', 'publications', 'publications', 'Work with guest writers', '/ExternalWriters', 'guest_writer'),
  extra('Operations', 'meetings', 'meeting-booking', 'Offer meeting bookings', '/booking-agents'),
  extra('Operations', 'due-diligence', 'due-diligence', 'Run due diligence reviews', '/DueDiligenceDashboard'),
  extra('Operations', 'custom-records', 'advanced-crm', 'Build custom records and reports', '/CustomObjectsAdmin', 'custom_object_definition'),
];

export const ONBOARDING_INTEGRATIONS = [
  { code: 'gocardless', label: 'Direct Debit (GoCardless)', feature: 'membership' },
  { code: 'stripe', label: 'Stripe (payments)', feature: 'foundation' },
  { code: 'xero', label: 'Xero (accounting)', feature: 'integrations' },
  { code: 'quickbooks', label: 'QuickBooks (accounting)', feature: 'integrations' },
  { code: 'zoom', label: 'Zoom (online events)', feature: 'integrations' },
];

/** `access` null (could not be read) offers everything. */
export const isOffered = (access, feature) => !access || feature === 'foundation' || access.features.includes(feature);

/** The saved choices that still exist and are in the package, at most three. */
export const offeredPriorities = (codes, access) => [...new Set(Array.isArray(codes) ? codes : [])]
  .map((code) => ONBOARDING_PRIORITIES.find((item) => item.code === code))
  .filter((item) => item && isOffered(access, item.feature))
  .slice(0, MAX_PRIORITIES);

/** Drop saved choices the package does not include. */
export function filterOnboarding(payload, access) {
  if (!access) return payload;
  const next = { ...payload };
  const allowed = (list, code) => {
    const item = list.find((entry) => entry.code === code);
    return !item || isOffered(access, item.feature);
  };
  delete next.modules; // replaced by priorities
  if (Array.isArray(next.priorities)) {
    next.priorities = offeredPriorities(next.priorities, access).map((item) => item.code);
  }
  if (next.integration_intent) {
    next.integration_intent = Object.fromEntries(Object.entries(next.integration_intent)
      .filter(([code]) => allowed(ONBOARDING_INTEGRATIONS, code)));
  }
  if (!access.customDomain) delete next.custom_domain;
  return next;
}

/*
 * The guided workspace shown after onboarding. `checks` are alternatives: any one
 * real record completes the task. Sample rows are always excluded, and nothing
 * here may match a record that provisioning creates on its own.
 */
const notSample = { is_sample: false };
const task = (label, checks) => ({ label, checks });

export const GUIDE_PRIORITY_TASKS = {
  membership: task('Create your first membership type', [{ table: 'membership_tier_config' }]),
  directory: task('Configure your member directory', [
    { table: 'system_settings', match: { setting_key: 'member_directory_display' } },
    { table: 'dynamic_directory' },
  ]),
  website: task('Create your first website page', [{ table: 'i_edit_page' }]),
  content: task('Publish your first resource or article', [
    { table: 'resource', match: notSample }, { table: 'blog_post', match: notSample },
  ]),
  forms: task('Create your first form', [{ table: 'form' }]),
  events: task('Create your first event', [{ table: 'event', match: notSample }, { table: 'complex_event' }]),
  conferences: task('Create your first conference', [{ table: 'complex_event' }, { table: 'event', match: { is_complex: true, ...notSample } }]),
  'check-in': task('Check in your first attendee', [{ table: 'booking', notNull: 'checked_in_at' }, { table: 'complex_event_session_checkin' }]),
  'conference-app': task('Post your first conference announcement', [{ table: 'event_announcement' }]),
  email: task('Create your first email campaign', [{ table: 'email_campaign' }]),
  groups: task('Create your first member group', [{ table: 'member_group' }]),
  jobs: task('Post your first opportunity on the job board', [{ table: 'job_posting' }]),
  surveys: task('Create your first survey', [{ table: 'form', match: { form_type: 'survey' } }]),
  fundraising: task('Create your first fundraising campaign', [{ table: 'fundraising_campaign', match: notSample }]),
  learning: task('Create your first course', [{ table: 'lms_course' }]),
  awards: task('Create your first awards programme', [{ table: 'awards_programme' }]),
  projects: task('Create your first project board', [{ table: 'project_board' }]),
  sales: task('Create your first opportunity', [{ table: 'opportunity' }]),
  badges: task('Create your first badge', [{ table: 'badge' }]),
  'speakers-sponsors': task('Add your first speaker', [{ table: 'speaker' }]),
  publications: task('Add your first guest writer', [{ table: 'guest_writer' }]),
  meetings: task('Set up your first meeting type', [{ table: 'meeting_template' }]),
  'due-diligence': task('Set up your first due diligence review', [{ table: 'form_due_diligence_config' }]),
  'custom-records': task('Create your first custom record type', [{ table: 'custom_object_definition' }]),
};

const PERSONA_DEFAULTS = {
  professional_body: ['membership', 'events', 'directory'],
  trade_association: ['membership', 'directory', 'events'],
  learned_society: ['events', 'membership', 'content'],
  charity: ['events', 'content', 'email'],
  education: ['learning', 'events', 'content'],
  accreditation_body: ['membership', 'directory', 'content'],
  alumni: ['directory', 'events', 'email'],
  club_community: ['events', 'groups', 'membership'],
  other: ['membership', 'events', 'website'],
};
// Used when the package does not include a default above.
const FALLBACK_DEFAULTS = ['events', 'content', 'website', 'email', 'groups', 'forms'];

/** The chosen priorities, topped up to three with defaults for the organisation type. */
export function guidePriorities(payload, access) {
  const chosen = offeredPriorities(payload?.priorities, access).map((item) => item.code);
  const persona = PERSONA_DEFAULTS[normalizePersona(payload?.persona)] || PERSONA_DEFAULTS.other;
  return [...new Set([...chosen, ...persona, ...FALLBACK_DEFAULTS])]
    .map((code) => ONBOARDING_PRIORITIES.find((item) => item.code === code))
    .filter((item) => item && GUIDE_PRIORITY_TASKS[item.code] && isOffered(access, item.feature))
    .slice(0, MAX_PRIORITIES)
    .map((item) => ({ ...item, ...GUIDE_PRIORITY_TASKS[item.code], chosen: chosen.includes(item.code) }));
}

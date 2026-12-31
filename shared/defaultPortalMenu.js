/**
 * The signed-in menu every new workspace starts with. It is owned by the
 * platform, not copied from any organisation. The app hides what a workspace's
 * plan or a person's role does not allow, so it lists every feature.
 *
 * A link is [title, page or path, permission]; a group is
 * [title, icon, permission, links].
 */
const link = (title, url, featureId, icon = null) => ({ title, url, featureId, icon });
const group = (title, icon, featureId, links) => ({ title, url: '', icon, featureId, links });

const MEMBER = [
  link('My Profile', 'About-me', 'user.about-me', 'AtSign'),
  link('My Organisation', 'MyOrganisation', 'page_user_MyOrganisation', 'Building'),
  group('Finance', 'Wallet', 'page_user_Finance', [
    link('Balances', 'Balances', 'commerce.balances'),
    link('Bookings', 'Bookings', 'commerce.bookings'),
    link('Transactions', 'History', 'commerce.history'),
  ]),
  group('Learning', 'GraduationCap', 'page_user_Learning', [
    link('Course Catalogue', 'courses', 'learning.catalogue'),
    link('My Learning', 'my-learning', 'learning.my-learning'),
    link('My CPD points', 'cpdpoints', 'cpd.member_cpd'),
  ]),
  link('My Groups', 'MemberGroups', 'membership.member-group-access', 'Users'),
  group('Jobs', 'Briefcase', 'page_user_Jobs', [
    link('Job Board', 'JobBoard', 'jobs.job-board'),
    link('My Job Postings', 'MyJobPostings', 'page_user_MyJobPostings'),
  ]),
  link('Volunteering', 'VolunteerBoard', 'jobs.volunteer-board', 'Heart'),
  group('Team', 'Users', 'page_user_Team', [
    link('My Team', 'Team', 'membership.team'),
    link('Engagement', 'TeamEngagementReport', 'membership.team-engagement'),
  ]),
  group('Events', 'Calendar', 'page_user_Events', [
    link('Browse', 'Events', 'events.browse-events'),
    link('My tickets', 'MyTickets', 'events.my-tickets'),
  ]),
  link('News', 'News', 'content.news', 'Newspaper'),
  link('Blogs', 'Articles', 'page_user_Articles', 'PenLine'),
  link('Resources', 'Resources', 'page_user_Resources', 'FolderTree'),
  group('Directories', 'List', 'page_user_Directories', [
    link('Organisation Directory', 'OrganisationDirectory', 'page_user_OrganisationDirectory'),
    link('Member Directory', 'MemberDirectory', 'page_user_MemberDirectory'),
  ]),
  link('Support', 'Support', 'page_user_Support', 'HelpCircle'),
];

const ADMIN = [
  group('CRM', 'Database', 'page_admin_CRM', [
    link('Organisations', 'organisations', 'crm.organisations'),
    link('Members', 'members', 'crm.members'),
  ]),
  group('Membership', 'UserCheck', 'page_admin_Membership', [
    link('Membership Tiers', 'MembershipTierManagement', 'commerce.membership-setup'),
    link('Membership Settings', 'MembershipSettings', 'commerce.membership-settings'),
  ]),
  group('Settings', 'Settings', 'page_admin_Settings', [
    link('About Me page', 'PreferenceSettings', 'admin.preference-settings'),
    link('Organisation Fields', 'OrganisationPreferences', 'organisation.field-permissions'),
    link('Member Fields', 'MemberPreferences', 'membership.member-field-permissions'),
    link('Team', 'TeamSettings', 'system.team-settings'),
    link('News', 'NewsSettings', 'content.news-settings'),
    link('Blogs', 'ArticlesSettings', 'content.articles-settings'),
    link('Resources', 'ResourceSettings', 'content.resource-settings'),
    link('Categories', 'CategoryManagement', 'content.categories'),
    link('Tags', 'TagManagement', 'content.tags'),
    link('Floaters', 'FloaterManagement', 'site-builder.floaters'),
    link('Workflows', 'WorkflowManagement', 'communication.workflows'),
    link('30X Redirects', 'RedirectManagement', 'admin.redirect-management'),
  ]),
  group('Events', 'Calendar', 'page_admin_Events', [
    link('Settings', 'EventSettings', 'events.event-settings'),
    link('Zoom Management', 'ZoomWebinarProvisioning', 'events.zoom-webinars'),
    link('Speakers', 'SpeakerManagement', 'events.speakers'),
    link('Sponsors', 'SponsorManagement', 'events.sponsors'),
    link('Registration Report', 'EventRegistrationReport', 'events.event-report'),
    link('Event Check-In', 'EventCheckInDashboard', 'events.event-checkin'),
    link('Event Announcements', 'EventAnnouncements', 'events.announcements'),
    link('Events Messaging', 'EventsMessaging', 'events.event-checkin'),
  ]),
  group('Learning', 'GraduationCap', 'page_admin_Learning', [
    link('Overview', 'learning/overview', 'learning.overview'),
    link('Courses', 'learning/courses', 'learning.courses'),
    link('Learners', 'learning/learners', 'learning.learners'),
    link('Settings', 'learning/settings', 'learning.settings'),
    link('CPD Certificates', 'CPDCertificateTemplates', 'cpd.certificate-templates'),
  ]),
  link('Projects', 'ProjectBoards', 'projects.boards', 'Grid'),
  group('Sales', 'Target', 'page_admin_Sales', [
    link('Dashboard', 'sales/dashboard', 'sales.dashboard'),
    link('Pipeline', 'sales/pipeline', 'sales.pipeline'),
    link('Opportunities', 'sales/opportunities', 'sales.opportunities'),
    link('Quotes', 'sales/quotes', 'sales.quotes'),
    link('Catalogue', 'sales/catalogue', 'sales.catalogue-prices.manage'),
    link('Tasks', 'sales/tasks', 'sales.tasks'),
    link('Reports', 'sales/reports', 'sales.reports.view'),
    link('Settings', 'sales/settings', 'sales.settings'),
  ]),
  link('Fundraising', 'FundraisingManagement', 'fundraising.fundraising-management', 'Gift'),
  link('Resources', 'ResourceManagement', 'content.resource-management', 'FolderTree'),
  link('Guest Writers', 'GuestWriterManagement', 'content.guest-writers', 'Star'),
  group('Forms', 'Inbox', 'page_admin_FormsAdmin', [
    link('Manage', 'FormManagement', 'forms.form-management'),
    link('Submissions', 'FormSubmissions', 'forms.submissions'),
    link('Settings', 'FormSettings', 'forms.settings'),
  ]),
  group('Due Diligence', 'Shield', 'page_admin_DueDiligence', [
    link('Dashboard', 'DueDiligenceDashboard', 'forms.due-diligence-dashboard'),
    link('Configuration', 'DueDiligenceConfig', 'forms.due-diligence-config'),
  ]),
  group('Communications', 'Rss', 'page_admin_Communications', [
    link('Email templates', 'EmailTemplateManagement', 'communication.email-templates'),
    link('Comms Management', 'CommunicationsManagement', 'communication.management'),
  ]),
  group('Finance', 'Wallet', 'page_admin_Finance', [
    link('Discount codes', 'DiscountCodeManagement', 'events.discount-codes'),
    link('Training funds', 'TrainingFundManagement', 'commerce.training-fund-management'),
    link('Training vouchers', 'VoucherManagement', 'commerce.voucher-management'),
    link('Ticket sales', 'TicketSalesAnalytics', 'events.ticket-analytics'),
  ]),
  group('Directory Admin', 'BookOpen', 'page_admin_DirectoryAdmin', [
    link('Member Directory', 'MemberDirectorySettings', 'page_admin_MemberDirectorySettings'),
    link('Organisation Directory', 'OrganisationDirectorySettings', 'membership.organisation-directory-settings'),
  ]),
  group('Job Board', 'Briefcase', 'page_admin_JobBoardAdmin', [
    link('Manage Jobs', 'JobPostingManagement', 'page_admin_JobPostingManagement'),
    link('Job Board Settings', 'JobBoardSettings', 'page_admin_JobBoardSettings'),
  ]),
  link('Awards', 'AwardManagement', 'page_admin_AwardManagement', 'Trophy'),
  group('Member Groups', 'Sparkles', 'page_admin_MemberGroups', [
    link('Manage Groups', 'MemberGroupManagement', 'membership.member-groups'),
    link('Assignment Report', 'MemberGroupAssignmentReport', 'membership.member-group-assignment-report'),
    link('Guests', 'MemberGroupGuestManagement', 'membership.member-groups-guests'),
  ]),
  link('File Repository', 'FileManagement', 'content.files', 'Folder'),
  group('Role Management', 'Shield', 'page_admin_RoleManagement', [
    link('Manage Roles', 'RoleManagement', 'page_admin_RoleManagement'),
    link('Assign Roles', 'MemberRoleAssignment', 'page_admin_MemberRoleAssignment'),
    link('Member Report', 'MemberRoleReport', 'page_admin_MemberRoleReport'),
  ]),
  group('Page Builder', 'Layout', 'page_admin_PageBuilder', [
    link('Navigation', 'NavigationManagement', 'page_admin_NavigationManagement'),
    link('Pages', 'IEditPageManagement', 'page_admin_IEditPageManagement'),
    link('Fonts', 'InstalledFonts', 'page_admin_InstalledFonts'),
    link('Element Templates', 'IEditTemplateManagement', 'page_admin_IEditTemplateManagement'),
    link('Banners', 'PageBannerManagement', 'page_admin_PageBannerManagement'),
    link('Button Styles', 'ButtonElements', 'page_admin_ButtonElements'),
    link('Wall of Fame', 'WallOfFameManagement', 'page_admin_WallOfFameManagement'),
    link('Card Deck', 'CardDeckManagement', 'site-builder.card-decks'),
  ]),
  group('iConnect', 'Globe', 'page_admin_iConnectSystem', [
    link('Support Tickets', 'SupportManagement', 'page_admin_SupportManagement'),
    link('Portal Navigation', 'PortalMenuManagement', 'page_admin_PortalMenuManagement'),
    link('Team Invite Webhook', 'TeamInviteSettings', 'page_admin_TeamInviteSettings'),
    link('Member Handles', 'MemberHandleManagement', 'page_admin_MemberHandleManagement'),
    link('Data Export', 'DataExport', 'page_admin_DataExport'),
    link('Site Map', 'SiteMap', 'page_admin_SiteMap'),
    link('Tour Management', 'TourManagement', 'page_admin_TourManagement'),
    link('Page Visibility', 'PageVisibilitySettings', 'system.page-visibility'),
    link('Custom Fields', 'CustomFieldsAdmin', 'admin.custom-fields'),
    link('Dynamic Directories', 'DynamicDirectoryManagement', 'admin.dynamic-directories'),
  ]),
];

/** Sections in menu order; the offsets keep administrator entries after members'. */
export const DEFAULT_PORTAL_MENU = [
  { section: 'user', from: 0, entries: MEMBER },
  { section: 'admin', from: 10000, entries: ADMIN },
];

/** What the default Member role must not have: every administrator link. */
export const ADMIN_MENU_PERMISSIONS = Object.freeze([...new Set(
  ADMIN.flatMap((entry) => (entry.links || [entry]).map((item) => item.featureId)),
)]);

/** Rows for `portal_menu`: top-level rows first, each with the children that hang off it. */
export function buildDefaultPortalMenu(tenantId) {
  const row = (section, entry, order) => ({
    // The database requires an icon; links inside a group have none of their own.
    tenant_id: tenantId, section, title: entry.title, url: entry.url, icon: entry.icon || 'Menu',
    feature_id: entry.featureId, display_order: order, link_type: 'internal',
    open_in_new_tab: false, is_active: true, parent_id: null,
  });
  return DEFAULT_PORTAL_MENU.flatMap(({ section, from, entries }) => entries.map((entry, index) => ({
    ...row(section, entry, from + index),
    children: (entry.links || []).map((child, position) => row(section, child, position)),
  })));
}

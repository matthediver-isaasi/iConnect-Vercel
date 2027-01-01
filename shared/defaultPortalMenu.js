/**
 * The signed-in menu every new workspace starts with. It is owned by the
 * platform, not copied from any organisation. The app hides what a workspace's
 * plan or a person's role does not allow, so it lists every feature.
 *
 * A link is [title, page or path, permission]; a group is
 * [title, icon, key, sections].
 */

/**
 * Marks this layout. A menu with a top-level row whose feature id starts with it
 * gets the Member/Admin switch, subheadings and page finder; other menus don't.
 */
export const NAV_V2 = 'nav.v2.';
const link = (title, url, featureId, icon = null) => ({ title, url, featureId, icon });
/**
 * A group's `sections` are [subheading or null, links]. The database keeps one
 * level of links, so subheadings are shown from NAV_SUBHEADINGS, not stored.
 */
const group = (title, icon, key, sections) => ({
  title, url: '', icon, featureId: `${NAV_V2}${key}`,
  links: sections.flatMap(([heading, links]) => links.map((item) => ({ ...item, heading }))),
});

const MEMBER = [
  link('Home', 'Dashboard', 'nav.v2.home', 'Home'),
  group('Events', 'Calendar', 'events', [
    [null, [
      link('Browse events', 'Events', 'events.browse-events'),
      link('My tickets', 'MyTickets', 'events.my-tickets'),
    ]],
  ]),
  group('Learning & CPD', 'GraduationCap', 'learning', [
    [null, [
      link('Course catalogue', 'courses', 'learning.catalogue'),
      link('My learning', 'my-learning', 'learning.my-learning'),
      link('My CPD points', 'cpdpoints', 'cpd.member_cpd'),
    ]],
  ]),
  group('Community', 'Users', 'community', [
    [null, [
      link('My groups', 'MemberGroups', 'membership.member-group-access'),
      link('Member directory', 'MemberDirectory', 'page_user_MemberDirectory'),
      link('Organisation directory', 'OrganisationDirectory', 'page_user_OrganisationDirectory'),
    ]],
  ]),
  group('News & resources', 'Newspaper', 'news', [
    [null, [
      link('News', 'News', 'content.news'),
      link('Blogs', 'Articles', 'page_user_Articles'),
      link('Resources', 'Resources', 'page_user_Resources'),
    ]],
  ]),
  group('Careers & volunteering', 'Briefcase', 'careers', [
    [null, [
      link('Job board', 'JobBoard', 'jobs.job-board'),
      link('My job postings', 'MyJobPostings', 'page_user_MyJobPostings'),
      link('Volunteering', 'VolunteerBoard', 'jobs.volunteer-board'),
    ]],
  ]),
  group('My account', 'AtSign', 'account', [
    ['Profile & organisation', [
      link('My profile', 'About-me', 'user.about-me'),
      link('My organisation', 'MyOrganisation', 'page_user_MyOrganisation'),
      link('My team', 'Team', 'membership.team'),
      link('Team engagement', 'TeamEngagementReport', 'membership.team-engagement'),
    ]],
    ['Finance', [
      link('Balances', 'Balances', 'commerce.balances'),
      link('Bookings', 'Bookings', 'commerce.bookings'),
      link('Transactions', 'History', 'commerce.history'),
    ]],
  ]),
  link('Support', 'Support', 'page_user_Support', 'HelpCircle'),
];

const ADMIN = [
  group('People & membership', 'UserCheck', 'people', [
    ['Records', [
      link('Members', 'members', 'crm.members'),
      link('Organisations', 'organisations', 'crm.organisations'),
    ]],
    ['Membership', [
      link('Membership tiers', 'MembershipTierManagement', 'commerce.membership-setup'),
      link('Membership settings', 'MembershipSettings', 'commerce.membership-settings'),
    ]],
    ['Profiles & teams', [
      link('Profile page settings', 'PreferenceSettings', 'admin.preference-settings'),
      link('Member fields', 'MemberPreferences', 'membership.member-field-permissions'),
      link('Organisation fields', 'OrganisationPreferences', 'organisation.field-permissions'),
      link('Team settings', 'TeamSettings', 'system.team-settings'),
      link('Member handles', 'MemberHandleManagement', 'page_admin_MemberHandleManagement'),
    ]],
    ['Directories', [
      link('Member directory settings', 'MemberDirectorySettings', 'page_admin_MemberDirectorySettings'),
      link('Organisation directory settings', 'OrganisationDirectorySettings', 'membership.organisation-directory-settings'),
      link('Dynamic directories', 'DynamicDirectoryManagement', 'admin.dynamic-directories'),
    ]],
  ]),
  group('Events', 'Calendar', 'admin-events', [
    ['Delivery', [
      link('Speakers', 'SpeakerManagement', 'events.speakers'),
      link('Sponsors', 'SponsorManagement', 'events.sponsors'),
      link('Registration report', 'EventRegistrationReport', 'events.event-report'),
      link('Event check-in', 'EventCheckInDashboard', 'events.event-checkin'),
      link('Event messaging', 'EventsMessaging', 'events.event-checkin'),
      link('Event announcements', 'EventAnnouncements', 'events.announcements'),
    ]],
    ['Setup', [
      link('Zoom management', 'ZoomWebinarProvisioning', 'events.zoom-webinars'),
      link('Event settings', 'EventSettings', 'events.event-settings'),
    ]],
  ]),
  group('Learning & CPD', 'GraduationCap', 'admin-learning', [
    ['Learning management', [
      link('Learning overview', 'learning/overview', 'learning.overview'),
      link('Courses', 'learning/courses', 'learning.courses'),
      link('Learners', 'learning/learners', 'learning.learners'),
      link('CPD certificate templates', 'CPDCertificateTemplates', 'cpd.certificate-templates'),
      link('Learning settings', 'learning/settings', 'learning.settings'),
    ]],
  ]),
  group('Community & opportunities', 'Sparkles', 'opportunities', [
    ['Groups', [
      link('Manage groups', 'MemberGroupManagement', 'membership.member-groups'),
      link('Group assignment report', 'MemberGroupAssignmentReport', 'membership.member-group-assignment-report'),
      link('Group guests', 'MemberGroupGuestManagement', 'membership.member-groups-guests'),
    ]],
    ['Careers & recognition', [
      link('Manage jobs', 'JobPostingManagement', 'page_admin_JobPostingManagement'),
      link('Job board settings', 'JobBoardSettings', 'page_admin_JobBoardSettings'),
      link('Awards', 'AwardManagement', 'page_admin_AwardManagement'),
    ]],
  ]),
  group('Content & resources', 'FolderTree', 'content', [
    ['Content', [
      link('Manage resources', 'ResourceManagement', 'content.resource-management'),
      link('Guest writers', 'GuestWriterManagement', 'content.guest-writers'),
      link('File repository', 'FileManagement', 'content.files'),
    ]],
    ['Content settings', [
      link('News settings', 'NewsSettings', 'content.news-settings'),
      link('Blog settings', 'ArticlesSettings', 'content.articles-settings'),
      link('Resource settings', 'ResourceSettings', 'content.resource-settings'),
      link('Categories', 'CategoryManagement', 'content.categories'),
      link('Tags', 'TagManagement', 'content.tags'),
    ]],
  ]),
  group('Website & portal', 'Globe', 'website', [
    ['Website', [
      link('Pages', 'IEditPageManagement', 'page_admin_IEditPageManagement'),
      link('Website navigation', 'NavigationManagement', 'page_admin_NavigationManagement'),
      link('Redirects (30X)', 'RedirectManagement', 'admin.redirect-management'),
      link('Site map', 'SiteMap', 'page_admin_SiteMap'),
    ]],
    ['Design & elements', [
      link('Fonts', 'InstalledFonts', 'page_admin_InstalledFonts'),
      link('Element templates', 'IEditTemplateManagement', 'page_admin_IEditTemplateManagement'),
      link('Banners', 'PageBannerManagement', 'page_admin_PageBannerManagement'),
      link('Button styles', 'ButtonElements', 'page_admin_ButtonElements'),
      link('Wall of fame', 'WallOfFameManagement', 'page_admin_WallOfFameManagement'),
      link('Card deck', 'CardDeckManagement', 'site-builder.card-decks'),
      link('Floaters', 'FloaterManagement', 'site-builder.floaters'),
    ]],
    ['Member portal', [
      link('Portal navigation', 'PortalMenuManagement', 'page_admin_PortalMenuManagement'),
      link('Page visibility', 'PageVisibilitySettings', 'system.page-visibility'),
    ]],
  ]),
  group('Communications', 'Mail', 'communications', [
    ['Messaging', [
      link('Communications management', 'CommunicationsManagement', 'communication.management'),
      link('Email templates', 'EmailTemplateManagement', 'communication.email-templates'),
    ]],
  ]),
  group('Operations', 'Layers', 'operations', [
    ['Projects & automation', [
      link('Projects', 'ProjectBoards', 'projects.boards'),
      link('Workflows', 'WorkflowManagement', 'communication.workflows'),
    ]],
    ['Forms', [
      link('Manage forms', 'FormManagement', 'forms.form-management'),
      link('Form submissions', 'FormSubmissions', 'forms.submissions'),
      link('Form settings', 'FormSettings', 'forms.settings'),
    ]],
    ['Approvals', [
      link('Due diligence dashboard', 'DueDiligenceDashboard', 'forms.due-diligence-dashboard'),
      link('Due diligence configuration', 'DueDiligenceConfig', 'forms.due-diligence-config'),
    ]],
  ]),
  group('Sales & fundraising', 'Target', 'sales', [
    ['Sales', [
      link('Sales dashboard', 'sales/dashboard', 'sales.dashboard'),
      link('Pipeline', 'sales/pipeline', 'sales.pipeline'),
      link('Opportunities', 'sales/opportunities', 'sales.opportunities'),
      link('Quotes', 'sales/quotes', 'sales.quotes'),
      link('Catalogue', 'sales/catalogue', 'sales.catalogue-prices.manage'),
      link('Sales tasks', 'sales/tasks', 'sales.tasks'),
      link('Sales reports', 'sales/reports', 'sales.reports.view'),
      link('Sales settings', 'sales/settings', 'sales.settings'),
    ]],
    ['Fundraising', [
      link('Fundraising', 'FundraisingManagement', 'fundraising.fundraising-management'),
    ]],
  ]),
  group('Finance', 'Wallet', 'finance', [
    ['Finance management', [
      link('Discount codes', 'DiscountCodeManagement', 'events.discount-codes'),
      link('Training funds', 'TrainingFundManagement', 'commerce.training-fund-management'),
      link('Training vouchers', 'VoucherManagement', 'commerce.voucher-management'),
      link('Ticket sales', 'TicketSalesAnalytics', 'events.ticket-analytics'),
    ]],
  ]),
  group('System & access', 'Shield', 'system', [
    ['Access control', [
      link('Manage roles', 'RoleManagement', 'page_admin_RoleManagement'),
      link('Assign roles', 'MemberRoleAssignment', 'page_admin_MemberRoleAssignment'),
      link('Member role report', 'MemberRoleReport', 'page_admin_MemberRoleReport'),
    ]],
    ['Data & integrations', [
      link('Custom fields', 'CustomFieldsAdmin', 'admin.custom-fields'),
      link('Data export', 'DataExport', 'page_admin_DataExport'),
      link('Team invite webhook', 'TeamInviteSettings', 'page_admin_TeamInviteSettings'),
    ]],
    ['Support', [
      link('Support tickets', 'SupportManagement', 'page_admin_SupportManagement'),
    ]],
  ]),
];

/** Sections in menu order; the offsets keep administrator entries after members'. */
export const DEFAULT_PORTAL_MENU = [
  { section: 'user', from: 0, entries: MEMBER },
  { section: 'admin', from: 10000, entries: ADMIN },
];

/** Group feature id, then page, to the subheading shown above it. */
export const NAV_SUBHEADINGS = Object.freeze(Object.fromEntries([...MEMBER, ...ADMIN].filter((entry) => entry.links)
  .map((entry) => [entry.featureId, Object.fromEntries(entry.links.filter((item) => item.heading)
    .map((item) => [item.url.toLowerCase(), item.heading]))])));

/** What the default Member role must not have: every administrator link. */
export const ADMIN_MENU_PERMISSIONS = Object.freeze([...new Set([
  ...ADMIN.flatMap((entry) => (entry.links || [entry]).map((item) => item.featureId)),
  // The older tour editor has no menu link, but members must still not reach it.
  'page_admin_TourManagement',
])]);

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

/**
 * The one definitive list of sellable iConnect features (package Stage 1).
 *
 * This is DATA ONLY. Nothing reads it to allow or block anything yet: tenants
 * see and do exactly what they did before. Later stages use it.
 *
 * Rules:
 * - Every screen, permission, scheduled job, webhook and mobile area belongs to
 *   exactly one feature, or to `foundation`, or is listed as an exclusion.
 * - `scripts/featureCatalogueCoverage.test.mjs` fails when a new one is not.
 * - `key` is the stable identifier. Names, numbers and levels may change.
 * - `level` is the proposed STARTING allocation only; platform admins will edit
 *   the live allocation (Stage 2) and it must never be re-applied over edits.
 *
 * After editing: node scripts/build-feature-catalogue-doc.mjs
 */

export const CATALOGUE_VERSION = 1;

export const PACKAGE_LEVELS = [
  { key: 'core', name: 'Core' },
  { key: 'growth', name: 'Growth' },
  { key: 'pro', name: 'Pro' },
];

const words = (value) => value.trim().split(/\s+/);

const COST = {
  email: 'Email sending (Mailgun)',
  ai: 'AI model use',
  storage: 'File storage',
  payments: 'Payment provider fees (Stripe, GoCardless)',
  meetings: 'Zoom or Microsoft Teams licences',
  accounting: 'Accounting provider (Xero, QuickBooks)',
  push: 'Mobile push delivery',
};

const feature = (number, key, name, level, includes, extra = {}) => ({
  number, key, name, level, includes, requires: [], costs: [], ...extra,
});

export const FEATURES = [
  feature(0, 'foundation', 'Included in every level', 'core',
    'Member and organisation records, member portal and standard member mobile app, roles, custom fields, team, inbox, help and support, portal menus, imports and exports, file repository, and shared finance (discount codes, vouchers, training funds, balances, transaction history, purchase order, monthly finance and payment payout reports).',
    { alwaysIncluded: true, costs: [COST.email, COST.storage, COST.payments, COST.push] }),
  feature(1, 'membership', 'Membership joining, renewals and payments', 'core',
    'Membership structures, joining, renewals, changes, Direct Debit and card collection, payment reports and member lifecycle.',
    { costs: [COST.payments, COST.email] }),
  feature(2, 'directories', 'Member directories', 'core',
    'Member, organisation and custom directories and their settings.'),
  feature(3, 'website-builder', 'Website Builder', 'core',
    'Pages, footers, pop-ups, menus, microsites, styling, redirects and accessibility audits.',
    { costs: [COST.storage] }),
  feature(4, 'news-resources-blogs', 'News, Resources and Blogs', 'core',
    'News, articles and blogs, resources, photo galleries, categories and tags.',
    { costs: [COST.storage] }),
  feature(5, 'forms', 'Forms', 'core',
    'Form builder, embedded forms, submissions, exports and conversion reporting.',
    { costs: [COST.email, COST.storage] }),
  feature(6, 'surveys', 'Surveys', 'core',
    'Surveys built in the Forms builder, invitations and survey reports, including event-wide surveys.',
    { requires: ['forms'], costs: [COST.email] }),
  feature(7, 'project-boards', 'Project Boards', 'core',
    'Project boards, lists, cards, labels and attachments. Does not require Sales.',
    { costs: [COST.storage] }),
  feature(8, 'standard-events', 'Standard Events', 'core',
    'Single-session events, ticketing, bookings, waiting lists, cancellations, reminders and event reports.',
    { costs: [COST.email, COST.payments] }),
  feature(9, 'integrations', 'Accounting and Zoom integrations', 'core',
    'Accounting connections and Zoom (and Teams) meeting and webinar provisioning and attendance.',
    { costs: [COST.accounting, COST.meetings] }),
  feature(10, 'email-campaigns', 'Email campaigns and automated workflows', 'growth',
    'Email campaigns, audience lists, communications management and workflows.',
    { costs: [COST.email] }),
  feature(11, 'member-groups', 'Member Groups and Forum', 'growth',
    'Member groups, group spaces, group email and events, guests, reports and the forum.',
    { costs: [COST.email, COST.storage] }),
  feature(12, 'job-boards', 'Job and volunteer boards', 'growth',
    'Job board, job posting and payments, job feeds, job alerts and volunteer board.',
    { costs: [COST.email, COST.payments] }),
  feature(13, 'fundraising', 'Fundraising', 'growth',
    'Campaigns, donations and fundraiser pages.', { costs: [COST.payments] }),
  feature(14, 'speakers-sponsors', 'Speakers and Sponsors', 'growth',
    'Speaker and sponsor records and their use on events and member groups.',
    { costs: [COST.email, COST.storage] }),
  feature(15, 'membership-badges', 'Membership Badges', 'growth',
    'Badge library, manual and event-based badges, recognition awards (Award Management) and profile display. Separate from event name badges.'),
  feature(16, 'meeting-booking', 'Meeting Booking and Scheduling', 'growth',
    'Booking agents, availability and public booking links.', { costs: [COST.email, COST.meetings] }),
  feature(17, 'enhanced-events', 'Enhanced Events', 'pro',
    'Multi-Day events (including switching a standard event to multi-day) and Multi-Session events with tracks, sessions, session ticket classes and session surveys.',
    { requires: ['standard-events'], costs: [COST.meetings] }),
  feature(18, 'check-in-badge-printing', 'Check-In and Badge Printing', 'pro',
    'QR ticket scanning, web and staff-app check-in desk, manual attendance marking, print stations, print hub, badge templates and printing.',
    { requires: ['standard-events'] }),
  feature(19, 'conference-app', 'Mobile Conference App', 'pro',
    'Delegate event tools: tickets and QR, badge preview, agenda, personal agenda, speakers, sponsors, documents, session surveys, announcements, support chat, and event-linked groups with forum, connections and one-to-one chat.',
    { requires: ['standard-events'], costs: [COST.push, COST.storage] }),
  feature(20, 'due-diligence', 'Due Diligence', 'pro',
    'Due diligence dashboard, configuration, scoring, workflow, review and reports.',
    { requires: ['forms', 'meeting-booking'], costs: [COST.email] }),
  feature(21, 'learning-cpd', 'Learning and CPD', 'pro',
    'Online courses, assessments, learner progress, CPD points and certificates.',
    { costs: [COST.storage, 'Video hosting (Mux)', COST.email] }),
  feature(22, 'awards-judging', 'Awards and judging', 'pro',
    'Award programmes, applications, judging, results and certificates.',
    { costs: [COST.email, COST.storage] }),
  feature(23, 'sales', 'Sales and proposals', 'pro',
    'Pipeline, opportunities, quotes, catalogue, bundles, allocations, sales tasks and reports.',
    { costs: [COST.email, COST.payments, COST.accounting] }),
  feature(24, 'advanced-crm', 'Advanced CRM and custom records', 'pro',
    'Custom objects (Data Studio), shared and internal reports and the Organisation Engagement Report. Custom fields are not part of this: they are always included.'),
  feature(25, 'publications', 'Publications and external writers', 'pro',
    'Article briefs and external and guest writers.',
    { requires: ['news-resources-blogs'], costs: [COST.email] }),
  feature(26, 'ai-tools', 'AI search and reports', 'pro',
    'AI reports, AI page design and the member AI assistant. Usage limits apply (not yet set).',
    { costs: [COST.ai] }),
  feature(27, 'event-funnels', 'Event Funnels', 'pro',
    'Funnel designer and library: connected event and ticket offers, optional add-ons, one checkout, and funnel links on events. Without it, events take normal bookings.',
    { requires: ['standard-events'], costs: [COST.email, COST.payments] }),
];

/**
 * Permission ids (client/src/lib/roleAccessMap.ts: modules, pages, sub-features).
 * Nothing here moves anything in the permission tree.
 */
export const PERMISSIONS = {
  foundation: words(`
    organisation organisation.my-organisation organisation.field-permissions
    user.about-me user.about-me.edit-profile user.about-me.change-password
    user.about-me.communication-preferences user.about-me.additional-info
    user.about-me.engagement-stats user.about-me.professional-biography user.about-me.outlook
    events.event-details.use-vouchers events.event-details.use-training-fund
    events.pending-purchase-orders events.discount-codes events.public-invoice-po-report
    commerce.buy-tickets.use-vouchers commerce.buy-tickets.use-training-fund
    commerce.balances commerce.balances.training-fund-card commerce.balances.training-vouchers-card
    commerce.balances.program-tickets-card commerce.balances.vouchers-list commerce.balances.buy-funds
    commerce.balances.availability
    commerce.history commerce.history.access-invoices
    commerce.voucher-management commerce.monthly-finance-report commerce.stripe-payout-report
    commerce.training-fund-management
    membership.team membership.team.invite-member membership.team.login-access-toggle
    membership.team.edit-member membership.team.view-inactive-accounts membership.member-field-permissions
    membership.members-list membership.organisations-list membership.team-engagement
    content.files
    support.help support.docs support.management
    communication.inbox communication.email-templates communication.email-placeholders
    communication.preferences communication.preferences.edit-biography communication.preference-settings
    admin.role-management admin.member-role-assignment admin.member-role-assignment.edit-members
    admin.team-member-management admin.member-handle-management admin.custom-fields admin.data-export
    admin.preference-settings admin.roleaccessconfigmanagement
    crm.organisations crm.organisations.fund crm.organisation-groups
    crm.members crm.members.password_reset crm.members.masquerade
    system.role-access-config system.portal-navigation system.mobile-navigation
    system.portal-menu system.tours system.team-invite system.team-settings system.dashboard
    system.lmic-countries dashboard.view dashboard.shared-widgets.manage dashboard.personal-widgets.manage
    membership.my-organisation membership.organisation-preferences
  `),
  membership: words(`
    commerce.membership-payment-report commerce.gocardless-dd commerce.membership
    commerce.membership.submit-po commerce.membership.pay-online
    commerce.membership-setup commerce.membership-settings
    membership.nmc-membership-report
    crm.member-lifecycle crm.member-lifecycle.view crm.member-lifecycle.configure
    crm.member-lifecycle.review crm.member-lifecycle.archive crm.member-lifecycle.minimise
    crm.member-lifecycle.delete
  `),
  directories: words(`
    user.about-me.show-in-directory
    membership.member-directory membership.member-directory.show-disabled
    membership.member-directory.view-biography
    membership.organisation-directory membership.organisation-directory.edit-logo
    membership.member-directory-settings membership.organisation-directory-settings
    admin.dynamic-directories
    directory.alumni-directory directory.freelancer-directory directory.partner-directory
  `),
  'website-builder': words(`
    site-builder.pages site-builder.page-editor site-builder.popups site-builder.popup-editor
    site-builder.templates site-builder.banners site-builder.navigation site-builder.micro-sites
    site-builder.buttons site-builder.button-styles site-builder.wall-of-fame site-builder.fonts
    site-builder.floaters site-builder.floaters.display site-builder.card-decks
    site-builder.border-radius admin.canvas-links-manager
    admin.redirect-management admin.accessibility-audits
    system.page-visibility system.site-map
  `),
  'news-resources-blogs': words(`
    content.articles content.my-articles content.article-editor content.articles-settings
    content.articles.edit content.articles.delete content.articles.follow-author
    content.articles.author-takeover content.articles.comments content.articles.show-count
    content.news content.news-settings content.news-editor content.news-editor.seo-settings
    content.news.edit content.news.delete content.news.my-news
    content.resources content.resource-management content.resource-settings content.resources.show-count
    content.nmc-journal content.tags content.categories
    content.gallery content.gallery.directory content.gallery.manage content.gallery.upload
    content.gallery.delete
    system.news-ticker system.news-ticker.display
  `),
  forms: words(`
    forms.form-management forms.form-builder forms.submissions forms.settings forms.conversion-report
  `),
  surveys: words(`forms.survey-reports forms.survey-reports.response-detail`),
  'project-boards': words(`
    projects projects.boards projects.boards.create projects.boards.manage-members
    projects.board-view projects.board-view.create-lists projects.board-view.create-cards
    projects.board-view.assign-cards projects.board-view.manage-labels
  `),
  'standard-events': words(`
    user.my-bookings
    events.browse-events events.browse-events.search-filters events.browse-events.create
    events.browse-events.view-attendees events.browse-events.toggle-drafts
    events.event-details events.event-details.self-registration events.event-details.add-colleagues
    events.event-details.register-external events.event-details.available-seats
    events.my-tickets events.event-settings events.ticket-analytics events.event-report
    events.event-budget-report
    commerce.bookings commerce.bookings.access-invoices commerce.event-cancellations commerce.buy-tickets
  `),
  integrations: words(`events.zoom-webinars`),
  'email-campaigns': words(`
    communication.workflows communication.management communication.emailcampaigneditor
  `),
  'member-groups': words(`
    user.about-me.groups
    membership.member-groups membership.member-group-settings membership.member-group-access
    membership.member-group-email membership.member-group-projects membership.member-group-events
    membership.member-group-assignment-report membership.member-groups-invite-report
    membership.member-group-classification-report membership.member-groups-guests
    forum forum.browse forum.browse.search forum.threads forum.threads.create forum.threads.reply
    forum.threads.edit-own forum.threads.delete-own forum.threads.edit-any forum.threads.delete-any
    forum.threads.react forum.threads.report forum.threads.upload-media
    forum.moderation forum.moderation.pin-threads forum.moderation.lock-threads
    forum.moderation.move-threads forum.moderation.hide-posts forum.moderation.manage-reports
    forum.management forum.management.categories forum.management.moderation-log
  `),
  'job-boards': words(`
    jobs jobs.job-board jobs.post-job jobs.post-job.post-on-behalf jobs.my-postings
    jobs.my-postings.post-for-others jobs.job-management jobs.job-settings jobs.volunteer-board
  `),
  fundraising: words(`fundraising fundraising.fundraising-management`),
  'speakers-sponsors': words(`events.speakers events.sponsors`),
  'membership-badges': words(`
    user.about-me.membership-badges user.about-me.engagement-awards user.about-me.awards
    membership.awards admin.badges
  `),
  'meeting-booking': words(`
    calendar calendar.agents user.about-me.booking user.about-me.booking-availability
  `),
  'check-in-badge-printing': words(`
    events.event-checkin events.mobile-checkin-desk events.badge-templates events.print-stations
  `),
  'conference-app': words(`events.announcements`),
  'due-diligence': words(`
    forms.due-diligence-dashboard forms.due-diligence-dashboard.view-submissions
    forms.due-diligence-dashboard.review-submissions forms.due-diligence-config
    forms.due-diligence-config.edit-scoring forms.due-diligence-config.edit-workflow
    forms.review-submission
  `),
  'learning-cpd': words(`
    learning learning.overview learning.courses learning.courses.manage learning.courses.archive
    learning.learners learning.assessments learning.assessments.mark learning.settings
    learning.catalogue learning.my-learning
    cpd cpd.member_cpd cpd.certificate-templates cpd.points-corrections
  `),
  'awards-judging': words(`
    user.my-award-applications
    awards.management awards.management.configure awards.management.applications
    awards.management.assign awards.management.assess awards.management.moderate
    awards.management.approve awards.management.publish awards.management.communicate
    awards.management.report awards.management.identities awards.management.certificates
  `),
  sales: words(`
    sales sales.view sales.dashboard sales.pipeline sales.opportunities sales.opportunities.manage
    sales.owners.view-all sales.quotes sales.quotes.manage sales.accounting.manage
    sales.allocations.manage sales.products sales.catalogue-prices.manage sales.bundles sales.tasks
    sales.reports sales.reports.view sales.settings sales.settings.manage
  `),
  'advanced-crm': words(`
    admin.data-studio data.custom-objects.manage-data-model reports reports.org-engagement
  `),
  publications: words(`
    content.guest-writers content.briefs content.briefs.manage content.briefs.assign
    content.briefs.change-status content.briefs.upload-draft content.briefs.review-comments
    content.briefs.delete content.brief-settings publications publications.briefmanagement
  `),
  'ai-tools': words(`
    site-builder.ai-generate site-builder.ai-approve admin.ai-reports admin.ai-design-studio
    support.member-ai
  `),
};

/**
 * Permissions that are about members and the public using a feature. Every other
 * permission is staff managing it. The role screen's Use and Manage controls
 * follow this; it changes nothing about who can do what.
 */
export const USE_PERMISSIONS = words(`
  user.about-me user.about-me.edit-profile user.about-me.change-password
  user.about-me.communication-preferences user.about-me.additional-info user.about-me.engagement-stats
  user.about-me.professional-biography user.about-me.outlook user.about-me.show-in-directory
  user.about-me.groups user.about-me.membership-badges user.about-me.engagement-awards
  user.about-me.awards user.about-me.booking user.about-me.booking-availability
  user.my-bookings user.my-award-applications
  organisation.my-organisation membership.my-organisation membership.organisation-preferences
  membership.team membership.team.invite-member membership.team.login-access-toggle
  membership.team.edit-member membership.team.view-inactive-accounts
  support.help support.docs support.member-ai
  communication.inbox communication.preferences communication.preferences.edit-biography
  commerce.balances commerce.balances.training-fund-card commerce.balances.training-vouchers-card
  commerce.balances.program-tickets-card commerce.balances.vouchers-list commerce.balances.buy-funds
  commerce.history commerce.history.access-invoices
  commerce.buy-tickets commerce.buy-tickets.use-vouchers commerce.buy-tickets.use-training-fund
  commerce.bookings commerce.bookings.access-invoices
  commerce.membership commerce.membership.submit-po commerce.membership.pay-online
  membership.member-directory membership.member-directory.view-biography
  membership.organisation-directory
  directory.alumni-directory directory.freelancer-directory directory.partner-directory
  site-builder.floaters.display system.news-ticker.display
  content.articles content.my-articles content.article-editor content.articles.follow-author
  content.articles.comments content.articles.show-count content.news content.news.my-news
  content.resources content.resources.show-count content.nmc-journal
  content.gallery content.gallery.directory
  events.browse-events events.browse-events.search-filters
  events.event-details events.event-details.self-registration events.event-details.add-colleagues
  events.event-details.register-external events.event-details.available-seats
  events.event-details.use-vouchers events.event-details.use-training-fund events.my-tickets
  forum forum.browse forum.browse.search forum.threads forum.threads.create forum.threads.reply
  forum.threads.edit-own forum.threads.delete-own forum.threads.react forum.threads.report
  forum.threads.upload-media
  jobs jobs.job-board jobs.post-job jobs.post-job.post-on-behalf jobs.my-postings
  jobs.my-postings.post-for-others jobs.volunteer-board
  learning.catalogue learning.my-learning cpd.member_cpd
`);

/**
 * Module headings whose pages span several features. They are groupings, not
 * features. Blocking one in a role still blocks everything under it, as today.
 */
export const MIXED_PERMISSION_MODULES = words(`
  user events commerce membership content site-builder forms support communication admin crm system
`);

/** Permission ids that exist only as database role items, not in the code map. */
export const DATABASE_ONLY_PERMISSIONS = words(`
  directory.alumni-directory directory.freelancer-directory directory.partner-directory
  membership.members-list membership.organisations-list membership.team-engagement
  membership.my-organisation membership.organisation-preferences
`);

/**
 * Web routes from client/src/pages/index.jsx, matched without regard to case.
 * A route with a `?query` part is a variant of a screen, not a separate route.
 */
export const SCREENS = {
  foundation: words(`
    /AdminSetup /login /auth/login /admin/login /admin/setup-password
    /ResetPassword /reset-password /auth/reset-password
    /admin /admin/dashboard /admin/settings /admin/branding /admin/domains /DomainSettings
    /domain-settings /admin/team /admin/onboarding /admin/plan-usage /admin/launch-workshop /admin/organisation-details /admin/email-logs
    /admin/help /admin/help/:slug /admin/support /admin/support/:ticketId
    /admin/scheduled-tasks /admin/lmic-countries /admin/payment-attention
    /workspace-guide
    /Dashboard /about-me /AboutMe /Preferences /MyOrganisation /Inbox /email-preferences
    /Support /Help /help/:slug /search /:micrositePrefix/search /team-invite/:token
    /guest-approval/:token /Balances /History /Team
    /organisations /organisations/:id /OrganisationGroups /OrganisationGroups/:id
    /AdminMemberEdit /TeamMemberManagement /TeamSettings /TeamInviteSettings /TeamEngagementReport
    /RoleManagement /RoleAccessConfigManagement /MemberRoleAssignment /MemberRoleReport
    /PreferenceSettings /MemberPreferences /OrganisationPreferences /CustomFieldsAdmin
    /MemberHandleManagement /EmailTemplateManagement /EmailPlaceholders /PortalMenuManagement
    /PortalNavigationManagement /MobileNavigationManagement /TourManagement /SupportManagement
    /ImportManager /DataExport /FileManagement /ReportsDashboard /DiscountCodeManagement
    /VoucherManagement /TrainingFundManagement /PendingPurchaseOrdersReport /PublicInvoicePoReport
    /MonthlyFinanceReport /StripePayoutReport
  `),
  membership: words(`
    /MembershipTierManagement /MembershipSettings /MembershipPaymentReport /NMCMembershipReport
    /ComplimentaryMembershipReport /DirectDebitAdmin /MemberLifecycle /MembershipFees
    /membership-fees/:token /MembershipChange /dd-setup/:token /dd-migrate/:token
  `),
  directories: words(`
    /MemberDirectorySettings /OrganisationDirectorySettings /DynamicDirectoryManagement
    /MemberDirectory /OrganisationDirectory /OrganisationDirectory/members/:organizationId
    /directory/:slug /directory/:slug/members/:organizationId
  `),
  'website-builder': words(`
    /IEditPageManagement /IEditPageEditor /IEditTemplateManagement /CanvasPageEditor
    /CanvasFooterManagement /CanvasFooterEditor /PopupManagement /CanvasPopupEditor
    /CanvasLinksManager /MicrositeManagement /NavigationManagement /PageBannerManagement
    /PageVisibilitySettings /RedirectManagement /AccessibilityAudits /InstalledFonts
    /ButtonStyleManagement /ButtonElements /BorderRadiusSettings /FloaterManagement
    /CardDeckManagement /WallOfFameManagement
    / /home /:slug /:micrositePrefix/:slug /content /icontent /ViewPage /DynamicPage
    /PublicAbout /PublicContact /SiteMap
  `),
  'news-resources-blogs': words(`
    /ArticlesSettings /NewsEditor /NewsSettings /ResourceManagement /ResourceSettings
    /CategoryManagement /TagManagement /PhotoGalleries /news-preview/:id /ArticleView
    /PublicArticles /NewsView /PublicNews /Resources /PublicResources /galleries
    /GalleryDirectory /gallery/:slug /embed/resource/:identifier /Articles /ArticleEditor
    /article-preview/:id /News
  `),
  forms: words(`
    /FormManagement /FormBuilder /FormSettings /FormSubmissions /FormSubmission/:submissionId
    /FormConversionReport /FormView /forms/:slug /embed/form/:slug /embed/alternative-signer
  `),
  surveys: words(`/SurveyReports /survey/:token`),
  'project-boards': words(`/ProjectBoards /ProjectBoard/:id`),
  'standard-events': words(`
    /CreateEvent /EditEvent /EventSettings /EventRegistrationReport /EventBudgetReport
    /CancellationRequests /TicketSalesAnalytics /events/:eventSlug /EventDetails /PublicEvents
    /embed/event/:identifier /EventReservation /BuyProgramTickets /group-booking/:token
    /submit-po/:token /waitingList /waiting-list-removal/:token /MyTickets /MyBookings /Bookings /Events
  `),
  integrations: words(`/admin/integrations /ZoomWebinarProvisioning`),
  'email-campaigns': words(`/CommunicationsManagement /EmailCampaignEdit/:id /WorkflowManagement`),
  'member-groups': words(`
    /MemberGroupManagement /MemberGroupSettings /MemberGroupGuestManagement
    /MemberGroupAssignmentReport /MemberGroupInviteReport /MemberGroupClassificationReport
    /ForumManagement /MemberGroups /group-role-invite/:token /MemberGroupDetail /GroupProjects
    /GroupEvents /GroupEmail /Forum /ForumThread
  `),
  'job-boards': words(`
    /JobBoardSettings /JobPostingManagement /JobBoard /JobDetails /PostJob /JobPostSuccess
    /MyJobPostings /VolunteerBoard
  `),
  fundraising: words(`
    /FundraisingManagement /campaigns /CampaignEdit/:id /donate/:token /fundraise/:slug
    /fundraiser/login /fundraiser/dashboard
  `),
  'speakers-sponsors': words(`/SpeakerManagement /SponsorManagement`),
  'membership-badges': words(`/BadgeManagement /AwardManagement`),
  'meeting-booking': words(`/booking-agents /book/:slug`),
  'enhanced-events': words(`
    /CreateComplexEvent /CreateEvent?training=1 /session-events/:eventSlug /ComplexEventDetail
    /PublicComplexEvents
  `),
  'check-in-badge-printing': words(`
    /EventCheckInDashboard /EventCheckIn /BadgeTemplates /BadgeTemplates/:templateId /PrintStations
  `),
  'conference-app': words(`/EventAnnouncements /EventsMessaging`),
  'due-diligence': words(`
    /DueDiligenceDashboard /DueDiligenceConfig /DueDiligenceReports /ReviewSubmission
  `),
  'learning-cpd': words(`
    /learning /learning/overview /learning/courses /learning/courses/:courseId /learning/learners
    /learning/settings /CPDCertificateTemplates /CPDCertificateTemplates/:templateId /courses
    /courses/:slugOrId /my-learning /my-learning/courses/:courseId
    /my-learning/courses/:courseId/lessons/:lessonId /CpdPoints
  `),
  'awards-judging': words(`
    /award-applications /awards /award-application /award-certificate /judging
  `),
  sales: words(`
    /sales /sales/* /sales/:destination /sales/:destination/:id /sales/dashboard /sales/pipeline
    /sales/opportunities /sales/opportunities/:id /sales/quotes /sales/quotes/:id /sales/catalogue
    /sales/products /sales/bundles /sales/tasks /sales/reports /sales/settings
    /sales/allocations/:allocationId /quote/:token /sales-ticket-registration
  `),
  'advanced-crm': words(`
    /CustomObjectsAdmin /CustomObjectsAdmin/:objectId /CustomObjectsAdmin/:objectId/records
    /CustomObjectsAdmin/:objectId/records/new /CustomObjectsAdmin/:objectId/records/:recordId
    /CustomObjectsAdmin/:objectId/records/:recordId/edit /OrganisationEngagementReport
    /internal-reports/:objectId/:reportId /shared-reports/:token
  `),
  'event-funnels': words(`/EventFunnels`),
  publications: words(`
    /BriefManagement /BriefSettings /BriefDetail /ExternalWriters /external-writers
    /GuestWriterManagement
  `),
  'ai-tools': words(`/AIReports /admin/ai-design-studio`),
};

/** Routes built in index.jsx from a variable rather than written out. */
export const DYNAMIC_SCREENS = {
  '`/${alias}/author/:authorHandle`': 'news-resources-blogs',
  '`/${alias}/:authorHandle/:articleSlug`': 'news-resources-blogs',
  '`/${alias}/:id`': 'foundation', // member record under the tenant's word for "members"
  '`/${alias}`': 'foundation', // member list, same
  'route.path': 'membership', // Direct Debit and monthly card payment return pages
};

export const EXCLUDED_SCREENS = {
  'Demo and test pages': words(`
    /MemberDemo /BnmsMemberDemo /AespMemberDemo /UnpackedInternationalEmployability /testpage
    /sharon /ParamTest /CaseStudyUpload
  `),
  'Zoho sync (to be retired later)': words(`/admin/zoho-crm-sync`),
  'Signup and platform-owner pages (not sold to tenants)': words(`
    /signup /register /signup-verify /iconnect/launch-workshop /iconnect/yourmembership-alternative /yourmembership-alternative /iconnect/case-studies /iconnect/case-studies/:slug /case-studies/* /iconnect/book-demo /iconnect/privacy /aire/support /aire/privacy /aire/terms /iconnect/platform /iconnect/launch-partnership /iconnect/pricing /iconnect/solutions /iconnect/commercial /iconnect/signature /iconnect/bespoke /saas/* /platform /platform/setup /platform/login /platform/admin
  `),
  'Not-found catch-all': words(`/* *`),
};

/** Scheduled jobs (api/cron/*.js and vercel.json crons) and webhooks. */
export const JOBS = {
  foundation: words(`
    backup-database-to-r2 backup-storage-to-r2 recompute-tenant-storage refresh-dashboard-widgets
    run-import-jobs support-auto-close mobile-push-notifications reindex-member-content index-new-workspaces billing-trials
    reindex-help-articles sync-outlook-emails sync-mailgun-campaign-events close-voucher-month
    process-voucher-expiries reconcile-training-fund-purchases reconcile-booking-credits
    recover-booking-credit-invoices reconcile-accounting-requests send-po-reminders
    payment-attention-digest provision-sample-content
    webhook:mailgun webhook:stripe-plan
  `),
  membership: words(`
    process-membership-renewals process-automatic-memberships member-amendments member-lifecycle
    reconcile-membership-invoice-payments reconcile-gocardless gocardless-arrears
    gocardless-auto-retries reconcile-stripe-card-plans
    webhook:gocardless webhook:stripe-membership
  `),
  forms: words(`
    form-submission-alerts run-form-submission-export-jobs reconcile-form-payment
    reconcile-form-payments send-contract-reminders send-contract-timeout-notifications
  `),
  surveys: words(`native-survey-receipts`),
  'project-boards': words(`cleanup-project-activity-uploads`),
  'standard-events': words(`
    reconcile-event-invoices reconcile-public-ticket-members send-event-reminders
  `),
  integrations: words(`
    process-zoom-registrations zoom:attendance-auto-sync teams:attendance-auto-sync
    process-attendance-transitions
  `),
  'email-campaigns': words(`run-scheduled-workflows email-campaigns:process-scheduled`),
  'member-groups': words(`send-group-event-reminders`),
  'job-boards': words(`
    send-job-alerts sync-adzuna-job-feeds reconcile-job-posting-payments refresh-aesp-demo-jobs
  `),
  'speakers-sponsors': words(`process-zoom-speakers grant-speaker-awards`),
  'conference-app': words(`event-announcements`),
  'learning-cpd': words(`lms-drip-notifications webhook:mux`),
  'awards-judging': words(`awards`),
  sales: words(`sales-invoice-schedule`),
  // These finish money and bookings already committed, so they run whatever the package.
  'event-funnels': words(`event-funnel-recovery event-funnel-reversals`),
};

export const EXCLUDED_JOBS = {
  'Zoho sync (to be retired later)': words(`zoho-crm-reconcile zoho-crm-reconcile-outbound`),
};

/** Standard member app and staff app destinations (api/_lib/mobileNavigation.js). */
export const MOBILE_DESTINATION_FEATURES = {
  conference: 'conference-app',
  announcements: 'conference-app',
  member_groups: 'member-groups',
  about_me: 'foundation',
  inbox: 'foundation',
  news: 'news-resources-blogs',
  blogs: 'news-resources-blogs',
  resources: 'news-resources-blogs',
  job_board: 'job-boards',
  directories: 'directories',
  events: 'standard-events',
  learning: 'learning-cpd',
  checkin_desk: 'check-in-badge-printing',
};

/** Screens of the staff check-in app in mobile/src/screens. */
export const STAFF_APP_SCREENS = {
  LoginScreen: 'check-in-badge-printing',
  OrgSelectScreen: 'check-in-badge-printing',
  EventListScreen: 'check-in-badge-printing',
  SessionSelectScreen: 'check-in-badge-printing',
  StationSelectScreen: 'check-in-badge-printing',
  ScannerScreen: 'check-in-badge-printing',
};

/** Screens, permissions and areas that more than one feature relies on. */
export const SHARED_ITEMS = [
  ['Create and edit event screens (/CreateEvent, /EditEvent)', 'The screen is Standard Events. The Multi-Day option, including switching a standard event to multi-day, needs Enhanced Events.'],
  ['Event lists, event pages, tickets, registration reports and event permissions', 'Tagged Standard Events. Enhanced Events builds on them and requires Standard Events.'],
  ['Form builder, form list, settings and submissions', 'Tagged Forms. Surveys are built there, so Surveys requires Forms. Due Diligence submissions also use them.'],
  ['Events > Zoom Webinar Provisioning permission', 'Tagged Accounting and Zoom integrations, although it sits under Events in the menu.'],
  ['Event Check-In permission', 'Also controls Events Messaging (/EventsMessaging), which the agreed list puts in the Mobile Conference App. Stage 3 checks the Mobile Conference App package for messaging, leaving role permissions as they are.'],
  ['Event Registration Report permission', 'Also controls the Complimentary Membership Report, which belongs to Membership.'],
  ['About Me page', 'Always included. Its groups, badges, awards, booking and directory sections each follow their own feature.'],
  ['Event Funnels screen (/EventFunnels)', 'Uses the create-event permission, which belongs to Standard Events. The package decides whether the screen, its Event Settings section and the event Funnel tab appear.'],
  ['Event funnel checkouts already started', 'Payment, status, cancellation, invoices, refunds and recovery stay available without the package. New funnel journeys and purchases do not.'],
  ['Session surveys', 'Need both Surveys and Enhanced Events. Multi-Day events take event-wide surveys only.'],
  ['Personal agenda in the conference app', 'Applies to Multi-Session events, so needs Mobile Conference App and Enhanced Events.'],
  ['Event-linked groups in the conference app', 'Forum, connections and one-to-one chat work with the Mobile Conference App alone, without opening the wider Member Groups area.'],
  ['Project boards inside a member group (/GroupProjects)', 'Needs both Member Groups and Forum and Project Boards.'],
  ['Outlook email integration on About Me', 'Included in every level.'],
  ['Attendance-based badges without Check-In and Badge Printing', 'Online (Zoom or Teams) attendance counts. Marking in-person attendance needs Check-In and Badge Printing.'],
  ['Stripe, Mailgun and accounting plumbing', 'Shared by several features. Turning a feature off must never stop payments or invoices already committed.'],
];

/** What happens where one feature displays another's content (applied in Stage 3). */
export const CONTENT_BOUNDARY_RULES = [
  'Website Builder widgets (showcase, resources, event spotlight, featured job, form and their Canvas equivalents) need the feature that owns the content as well as Website Builder.',
  'If that feature is off, visitors see nothing in that spot and editors see a locked notice. The saved widget is kept.',
  'News, Resources and Blogs without Website Builder: the standard news, article and resource screens keep working; custom pages cannot be built.',
  'Website Builder without News, Resources and Blogs: pages work; news and resource widgets follow the rule above.',
];

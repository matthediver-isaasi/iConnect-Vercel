// Rebuild: node docs/package-features/build-package-feature-list.mjs
import { chromium } from '@playwright/test';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('./package-feature-list.pdf', import.meta.url));
const LEVELS = ['Core', 'Growth', 'Pro'];
const list = (s) => s.split(', ');

// level: index into LEVELS of the first level that includes the feature.
const groups = [
  { level: 0, title: 'Membership and directories', ids: [1, 2] },
  { level: 0, title: 'Website and content', ids: [3, 4] },
  { level: 0, title: 'Forms, surveys and projects', ids: [5, 6, 7] },
  { level: 0, title: 'Events and integrations', ids: [8, 9] },
  { level: 1, title: 'Communication and community', ids: [10, 11, 12] },
  { level: 1, title: 'Fundraising and event supporters', ids: [13, 14] },
  { level: 1, title: 'Recognition and scheduling', ids: [15, 16] },
  { level: 2, title: 'Advanced events', ids: [17, 18, 19] },
  { level: 2, title: 'Assessment, learning and awards', ids: [20, 21, 22] },
  { level: 2, title: 'Sales and relationship management', ids: [23, 24] },
  { level: 2, title: 'Publishing and AI', ids: [25, 26] },
];

const foundation = {
  id: 0,
  name: 'Included in every level',
  staff: list('/admin, /admin/dashboard, /admin/settings, /admin/branding, /admin/domains, /DomainSettings, /admin/team, /admin/onboarding, /admin/plan-usage, /admin/email-logs, /admin/scheduled-tasks, /admin/lmic-countries, /AdminSetup, /MembersList, /AdminMemberEdit, /organisations, /OrganisationGroups, /TeamMemberManagement, /TeamSettings, /TeamInviteSettings, /TeamEngagementReport, /RoleManagement, /RoleAccessConfigManagement, /MemberRoleAssignment, /MemberRoleReport, /PreferenceSettings, /MemberPreferences, /OrganisationPreferences, /CustomFieldsAdmin, /MemberHandleManagement, /EmailTemplateManagement, /EmailPlaceholders, /PortalMenuManagement, /PortalNavigationManagement, /TourManagement, /SupportManagement, /ImportManager, /DataExport, /FileManagement, /ReportsDashboard, /DiscountCodeManagement, /VoucherManagement, /TrainingFundManagement, /PendingPurchaseOrdersReport, /PublicInvoicePoReport, /MonthlyFinanceReport, /StripePayoutReport'),
  users: list('/login, /auth/login, /admin/login, /reset-password, /Dashboard, /about-me, /preferences, /MyOrganisation, /inbox, /email-preferences, /Support, /Help, /help/:slug, /search, /team-invite/:token, /guest-approval/:token ?, /Balances, /History'),
  both: ['/Team'],
  note: 'Member and organisation records, portal, roles, custom fields, shared finance.',
};

// Part of the foundation, so it is unnumbered and does not change the level counts.
const memberApp = {
  id: 0,
  name: 'Member mobile app (included in every level)',
  note: 'The standard app. The conference app is separate (19).',
  staff: ['/MobileNavigationManagement'],
  users: ['About Me', 'Inbox', 'Directories', 'News', 'Blogs', 'Resources', 'Events', 'Member Groups (Growth and Pro)', 'Job Board (Growth and Pro)', 'Learning (Pro)'],
  warning: 'The Users items are app areas taken from the app navigation settings and handover notes, not confirmed as released. The levels shown in brackets follow the matching features. Owner to confirm both.',
};

const features = [
  { id: 1, name: 'Membership joining, renewals and payments', line: 'Welcome new members, manage renewals and take membership payments, including by Direct Debit and card.',
    staff: list('/MembershipTierManagement, /MembershipSettings, /MembershipPaymentReport, /NMCMembershipReport, /ComplimentaryMembershipReport, /DirectDebitAdmin, /MemberLifecycle'),
    users: list('/MembershipFees, /membership-fees/:token, /MembershipChange, /dd-setup/:token, /dd-migrate/:token, /DirectDebitReturn, /MonthlyCardReturn') },
  { id: 2, name: 'Member directories', line: 'Help people find members and organisations through searchable directories that you configure.',
    staff: list('/MemberDirectorySettings, /OrganisationDirectorySettings, /DynamicDirectoryManagement'),
    users: list('/MemberDirectory, /OrganisationDirectory, /OrganisationDirectory/members/:id, /directory/:slug') },
  { id: 3, name: 'Website Builder', line: 'Build and manage your website’s pages, menus, pop-ups and microsites without writing code.',
    staff: list('/IEditPageManagement, /IEditPageEditor, /IEditTemplateManagement, /CanvasPageEditor, /CanvasFooterManagement, /CanvasFooterEditor, /PopupManagement, /CanvasPopupEditor, /CanvasLinksManager, /MicrositeManagement, /NavigationManagement, /PageBannerManagement, /PageVisibilitySettings, /RedirectManagement, /AccessibilityAudits, /InstalledFonts, /ButtonStyleManagement, /ButtonElements, /BorderRadiusSettings, /FloaterManagement, /CardDeckManagement, /WallOfFameManagement'),
    users: list('/, /home, /:slug, /:microsite/:slug, /content, /icontent, /ViewPage, /DynamicPage, /PublicAbout, /PublicContact, /SiteMap') },
  { id: 4, name: 'News, Resources and Blogs', line: 'Publish news, articles, resources and photo galleries for your members and the public.',
    staff: list('/ArticlesSettings, /NewsEditor, /NewsSettings, /ResourceManagement, /ResourceSettings, /CategoryManagement, /TagManagement, /PhotoGalleries, /news-preview/:id'),
    users: list('/ArticleView, /PublicArticles, /NewsView, /PublicNews, /Resources, /PublicResources, /galleries, /gallery/:slug, /embed/resource/:id'),
    both: list('/Articles, /ArticleEditor, /article-preview/:id, /News') },
  { id: 5, name: 'Forms', line: 'Create your own forms, share or embed them, and review every submission in one place.',
    staff: list('/FormManagement, /FormBuilder, /FormSettings, /FormSubmissions, /FormSubmission/:id, /FormConversionReport'),
    users: list('/FormView, /forms/:slug, /embed/form/:slug, /embed/alternative-signer') },
  { id: 6, name: 'Surveys', line: 'Ask for feedback with surveys made in the same builder as your forms, and report on the responses.',
    note: 'Built in the Forms builder.', staff: ['/SurveyReports'], users: ['/survey/:token'] },
  { id: 7, name: 'Project Boards', line: 'Organise work and tasks on shared boards so everyone can see what is happening.',
    both: list('/ProjectBoards, /ProjectBoard/:id') },
  { id: 8, name: 'Standard Events', line: 'Run single-session events with ticketing and online bookings.',
    staff: list('/CreateEvent, /EditEvent, /EventSettings, /EventFunnels, /EventRegistrationReport, /EventBudgetReport, /CancellationRequests, /TicketSalesAnalytics'),
    users: list('/events/:slug, /EventDetails, /PublicEvents, /embed/event/:id, /EventReservation, /BuyProgramTickets, /group-booking/:token, /submit-po/:token, /waitingList, /waiting-list-removal/:token, /MyTickets, /MyBookings, /Bookings ?'),
    both: ['/Events'] },
  { id: 9, name: 'Accounting and Zoom integrations', line: 'Connect your accounting software and Zoom to cut down on double entry and set-up work.',
    staff: list('/admin/integrations, /ZoomWebinarProvisioning') },
  { id: 10, name: 'Email campaigns and automated workflows', line: 'Send targeted email campaigns and let automated workflows handle routine follow-ups.',
    staff: list('/CommunicationsManagement, /EmailCampaignEdit/:id, /WorkflowManagement') },
  { id: 11, name: 'Member Groups and Forum', line: 'Give committees and communities their own group spaces and a forum for discussion.',
    staff: list('/MemberGroupManagement, /MemberGroupSettings, /MemberGroupGuestManagement, /MemberGroupAssignmentReport, /MemberGroupInviteReport, /MemberGroupClassificationReport, /ForumManagement'),
    users: list('/MemberGroups, /group-role-invite/:token'),
    both: list('/MemberGroupDetail, /GroupProjects, /GroupEvents, /GroupEmail, /Forum, /ForumThread') },
  { id: 12, name: 'Job and volunteer boards', line: 'Advertise jobs and volunteering opportunities to your community.',
    staff: list('/JobBoardSettings, /JobPostingManagement'),
    users: list('/JobBoard, /JobDetails, /PostJob, /JobPostSuccess, /MyJobPostings'), both: ['/VolunteerBoard'] },
  { id: 13, name: 'Fundraising', line: 'Run fundraising campaigns, accept donations and give fundraisers their own pages.',
    staff: list('/FundraisingManagement, /campaigns, /CampaignEdit/:id'),
    users: list('/donate/:token, /fundraise/:slug, /fundraiser/login, /fundraiser/dashboard') },
  { id: 14, name: 'Speakers and Sponsors', line: 'Keep your event speakers and sponsors organised in one place.',
    staff: list('/SpeakerManagement, /SponsorManagement') },
  { id: 15, name: 'Membership Badges', line: 'Recognise members with badges that appear on their profile.',
    staff: ['/BadgeManagement'], users: ['Badges shown on /about-me'] },
  { id: 16, name: 'Meeting Booking and Scheduling', line: 'Let people book meetings online through a shareable booking page.',
    staff: ['/booking-agents'], users: ['/book/:slug'] },
  { id: 17, name: 'Enhanced Events', line: 'Plan multi-day and multi-session events, with surveys for individual sessions.',
    note: 'Multi-Day and Multi-Session, with session surveys.',
    staff: list('/CreateComplexEvent, /CreateEvent?training=1'),
    users: list('/session-events/:slug, /ComplexEventDetail, /PublicComplexEvents') },
  { id: 18, name: 'Check-In and Badge Printing', line: 'Check delegates in by scanning QR codes and print badges at your print stations.',
    staff: [...list('/EventCheckInDashboard, /EventCheckIn, /BadgeTemplates, /PrintStations'), 'Staff app: sign-in', 'Staff app: organisation, event, session and station selection', 'Staff app: scanner'] },
  { id: 19, name: 'Mobile Conference App', line: 'A mobile companion for your conference, with announcements and event messaging from your team.',
    staff: list('/EventAnnouncements, /EventsMessaging'),
    users: list('Tickets, Badge preview, Agenda, Personal agenda, Speakers, Sponsors, Documents, Session surveys, Announcements, Support chat, Event groups, Forum, Connections'),
    warning: 'The Users items are app screens taken from handover notes. They are not confirmed as released. Owner to confirm before any of them is used as a sales claim.' },
  { id: 20, name: 'Due Diligence', line: 'Manage structured due diligence reviews of submissions, alongside Meeting Booking and Scheduling.',
    note: 'Requires Meeting Booking and Scheduling (16).',
    staff: list('/DueDiligenceDashboard, /DueDiligenceConfig, /DueDiligenceReports, /ReviewSubmission') },
  { id: 21, name: 'Learning and CPD', line: 'Offer online courses, follow learners’ progress and record CPD with certificates.',
    staff: list('/learning/overview, /learning/courses, /learning/courses/:id, /learning/learners, /learning/settings, /CPDCertificateTemplates'),
    users: list('/courses, /courses/:slug, /my-learning, /my-learning/courses/:id, /CpdPoints') },
  { id: 22, name: 'Awards and judging', line: 'Take award applications, organise judging and issue award certificates.',
    staff: list('/AwardManagement, /award-applications'),
    users: list('/awards, /award-application, /award-certificate, /judging') },
  { id: 23, name: 'Sales and proposals', line: 'Track opportunities through your pipeline and send quotes and proposals.',
    staff: list('/sales/dashboard, /sales/pipeline, /sales/opportunities, /sales/quotes, /sales/catalogue, /sales/products, /sales/bundles, /sales/tasks, /sales/reports, /sales/settings, /sales/allocations/:id'),
    users: list('/quote/:token, /sales-ticket-registration') },
  { id: 24, name: 'Advanced CRM and custom records', line: 'Record the information unique to your organisation and share reports from it.',
    staff: ['/CustomObjectsAdmin and its record pages', '/OrganisationEngagementReport', '/internal-reports/...'],
    users: ['/shared-reports/:token'] },
  { id: 25, name: 'Publications and external writers', line: 'Manage article briefs and work with external and guest writers.',
    staff: list('/BriefManagement, /BriefSettings, /external-writers, /GuestWriterManagement'), both: ['/BriefDetail ?'] },
  { id: 26, name: 'AI tools', line: 'Use AI to help with reporting and page design. Usage limits apply.',
    note: 'With usage limits (limits not yet set).', staff: list('/AIReports, /admin/ai-design-studio') },
];

const byId = new Map(features.map((f) => [f.id, f]));
const counts = LEVELS.map((_, i) => groups.filter((g) => g.level <= i).flatMap((g) => g.ids).length);
if (counts.join() !== '9,16,26' || groups.flatMap((g) => g.ids).some((id, i) => id !== i + 1 || !byId.has(id))) {
  throw new Error(`Feature structure is wrong: ${counts}`);
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const tick = '<svg class="tick" viewBox="0 0 16 16" aria-label="Included"><path d="M2.5 8.5l3.6 3.6 7.4-8"/></svg>';
const chips = (level) => LEVELS.slice(level).map((l) => `<i class="chip ${l}">${l}</i>`).join('');

const salesGroup = (g) => `<div class="group"><h3>${g.title}<span>${chips(g.level)}</span></h3>${g.ids.map((id) => {
  const f = byId.get(id);
  return `<div class="feature"><b>${id}</b><div><strong>${esc(f.name)}</strong><p>${f.line}</p></div></div>`;
}).join('')}</div>`;

const levelHeading = [
  ['Core', 'Features 1 to 9', 'The essentials for running your membership, website and events.'],
  ['Growth', 'Adds features 10 to 16', 'Everything in Core, plus more ways to engage your community.'],
  ['Pro', 'Adds features 17 to 26', 'Everything in Growth, plus the advanced tools.'],
];

const comparison = `<table class="compare"><thead><tr><th>Feature</th>${LEVELS.map((l) => `<th class="lv">${l}</th>`).join('')}</tr></thead><tbody>
<tr class="found"><td>Included in every level</td>${LEVELS.map(() => `<td class="lv">${tick}</td>`).join('')}</tr>
<tr class="found"><td>Member mobile app</td>${LEVELS.map(() => `<td class="lv">${tick}</td>`).join('')}</tr>
${features.map((f) => {
  const level = groups.find((g) => g.ids.includes(f.id)).level;
  const first = [1, 10, 17].indexOf(f.id);
  const band = first < 0 ? '' : `<tr class="band"><td colspan="4">${['In all three levels', 'Added in Growth', 'Added in Pro'][first]}</td></tr>`;
  return `${band}<tr><td><span class="n">${f.id}</span>${esc(f.name)}</td>${LEVELS.map((_, i) => `<td class="lv">${i >= level ? tick : '<span class="dash">–</span>'}</td>`).join('')}</tr>`;
}).join('')}
<tr class="total"><td>Numbered features</td>${counts.map((c) => `<td class="lv">${c}</td>`).join('')}</tr>
</tbody></table>`;

const pathItem = (p) => `<li>${esc(p).replace(/ \?$/, ' <em>?</em>').replace(/\/(?=:)/g, '<wbr>/')}</li>`;
const reference = (f) => {
  const level = f.id === 0 ? 0 : groups.find((g) => g.ids.includes(f.id)).level;
  const rows = [['Staff', f.staff], ['Users', f.users], ['Both', f.both]].filter(([, p]) => p);
  return `<table class="ref"><colgroup><col style="width:17mm"><col></colgroup><thead><tr><th colspan="2"><span class="n">${f === memberApp ? '' : f.id}</span>${esc(f.name)}<span class="lvls">${chips(level)}</span>${f.note ? `<small>${f.note}</small>` : ''}</th></tr></thead><tbody>
${rows.map(([who, paths]) => `<tr><td class="who ${who}">${who}</td><td><ul>${paths.map(pathItem).join('')}</ul></td></tr>`).join('')}
${f.warning ? `<tr><td class="who warn">Note</td><td class="warn">${f.warning}</td></tr>` : ''}</tbody></table>`;
};

const html = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Package feature list</title><style>
*{box-sizing:border-box;margin:0;padding:0}
body{font:10pt/1.4 "DejaVu Sans",Arial,sans-serif;color:#1d2939;-webkit-print-color-adjust:exact;print-color-adjust:exact}
section{break-before:page} section:first-of-type{break-before:auto}
h1{font-size:26pt;line-height:1.15;color:#101c3d} h2{font-size:16pt;color:#101c3d;margin:0 0 3mm}
.lead{font-size:11.5pt;color:#475467;margin:4mm 0 6mm}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}
.card{border:1px solid #d0d5dd;border-top:4px solid #2e5bd7;border-radius:6px;padding:4mm}
.card h2{margin:0} .card strong{display:block;margin:2mm 0;font-size:9.5pt} .card p{font-size:9pt;color:#475467}
.card.Growth{border-top-color:#0f8a6c} .card.Pro{border-top-color:#7a3db8}
.foundation{background:#f2f4f7;border-radius:6px;padding:5mm;margin-top:6mm}
.foundation ul{margin-left:5mm} .foundation li{margin-top:1.5mm}
.group{break-inside:avoid;margin-bottom:4.5mm}
h3{display:flex;justify-content:space-between;align-items:center;font-size:11.5pt;color:#101c3d;border-bottom:1.5px solid #101c3d;padding-bottom:1.5mm}
.chip{display:inline-block;font-style:normal;font-size:7.5pt;font-weight:bold;color:#fff;border-radius:8px;padding:0 2.2mm;margin-left:1.2mm;background:#2e5bd7}
.chip.Growth{background:#0f8a6c} .chip.Pro{background:#7a3db8}
.feature{display:flex;gap:3mm;padding:2.2mm 0;border-bottom:1px solid #eaecf0}
.feature>b{flex:0 0 7mm;color:#2e5bd7;font-size:12pt} .feature p{color:#475467}
table{width:100%;border-collapse:collapse;table-layout:fixed} tr{break-inside:avoid} thead{display:table-header-group}
.compare{font-size:9.2pt} .compare th,.compare td{border-bottom:1px solid #e4e7ec;padding:1.25mm 2.5mm;text-align:left}
.compare th{background:#101c3d;color:#fff;padding:2mm 2.5mm} .compare .lv{width:22mm;text-align:center}
.compare .band td{background:#e8edfb;font-weight:bold;font-size:8.5pt} .compare .found td{background:#f2f4f7;font-weight:bold}
.compare .total td{font-weight:bold;border-top:2px solid #101c3d}
.n{display:inline-block;min-width:7mm;color:#2e5bd7;font-weight:bold}
.tick{width:3.6mm;height:3.6mm;vertical-align:middle;fill:none;stroke:#0f8a6c;stroke-width:2.6} .dash{color:#98a2b3}
.draft{display:inline-block;background:#fef0c7;color:#7a2e0e;font-weight:bold;font-size:8.5pt;padding:1mm 3mm;border-radius:4px;margin-bottom:3mm}
.about{border:1px solid #fec84b;background:#fffaeb;border-radius:6px;padding:4mm;margin-bottom:5mm;font-size:9.2pt} .about p+p{margin-top:2mm}
.ref{break-inside:avoid;margin-bottom:4mm;font-size:8.3pt}
.ref th{text-align:left;background:#101c3d;color:#fff;padding:2mm 2.5mm;font-size:9.5pt}
.ref th .n{color:#b2c4ff} .ref th .lvls{float:right} .ref th small{display:block;font-weight:normal;font-size:8pt;color:#d0d5dd;padding-left:7mm}
.ref td{border:1px solid #d0d5dd;padding:1.8mm 2.5mm;vertical-align:top}
.ref .who{font-weight:bold;background:#eef4ff} .ref .who.Users{background:#ecfdf3} .ref .who.Both{background:#f4ebff}
.ref .warn{background:#fffaeb;color:#7a2e0e}
.ref ul{list-style:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.6mm 3mm}
.ref li{overflow-wrap:anywhere} .ref em{font-style:normal;font-weight:bold;background:#fec84b;border-radius:3px;padding:0 1.2mm}
</style></head><body>

<section>
<h1>One platform for your membership organisation</h1>
<p class="lead">Membership, website, events and community in one place. Choose the level that fits how you work today: Core, Growth or Pro.</p>
<div class="cards">${levelHeading.map(([name, what, text]) => `<div class="card ${name}"><h2>${name}</h2><strong>${what}</strong><p>${text}</p></div>`).join('')}</div>
<div class="foundation"><h2>Included in every level</h2><ul>
<li><b>Member and organisation records:</b> keep your core information together.</li>
<li><b>Member mobile app:</b> your members can reach your organisation from their phone.</li>
<li><b>Member portal:</b> a signed-in home for profiles, preferences, messages and help.</li>
<li><b>Roles and permissions:</b> decide who can see and do what.</li>
<li><b>Custom fields:</b> record the details that matter to your organisation.</li>
<li><b>Shared finance tools:</b> discount codes, vouchers, training funds and finance reports.</li>
</ul></div>
</section>

<section><h2>Core</h2><p class="lead">The essentials, included in all three levels.</p>${groups.filter((g) => g.level === 0).map(salesGroup).join('')}</section>
<section><h2>Added in Growth</h2><p class="lead">Everything in Core, plus features 10 to 16. Also included in Pro.</p>${groups.filter((g) => g.level === 1).map(salesGroup).join('')}</section>
<section><h2>Added in Pro</h2><p class="lead">Everything in Growth, plus features 17 to 26.</p>${groups.filter((g) => g.level === 2).map(salesGroup).join('')}</section>
<section><h2>Compare the levels</h2>${comparison}</section>

<section>
<span class="draft">INTERNAL WORKING REFERENCE · DRAFT</span>
<h2>Part 2: Page reference by feature</h2>
<div class="about">
<p>This draft was built from the application’s routes and menu permissions. <b>The pages have not been tested one by one.</b> It is for review before any package build, and is not for customers.</p>
<p><b>Staff</b> = used by the organisation’s administrators or team. <b>Users</b> = used by members or the public. <b>Both</b> = used by both.</p>
<p><em style="font-style:normal;font-weight:bold;background:#fec84b;border-radius:3px;padding:0 1.2mm">?</em> = not settled from routes and menu permissions; confirm before build.</p>
<p>Signup and platform-owner pages are not sold to tenants and are excluded.</p>
</div>
${[foundation, memberApp, ...features].map(reference).join('')}
</section>
</body></html>`;

const executablePath = execSync('which chromium').toString().trim();
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage();
await page.setContent(html);
await page.pdf({
  path: out,
  format: 'A4',
  margin: { top: '14mm', bottom: '16mm', left: '14mm', right: '14mm' },
  printBackground: true,
  displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate: '<div style="width:100%;font:7pt sans-serif;color:#667085;text-align:center">Package feature list · Working level names · <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
});
await browser.close();
console.log(out);

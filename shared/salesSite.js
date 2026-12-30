/**
 * The wording of the iconn.app sales page. The page and the copy sent to search
 * engines both read it, so they cannot drift apart. Prices, allowances, trial
 * length and plan features are not here: they come from platform admin.
 */
export const SALES_TITLE = 'iConnect — One platform. A stronger member community.';
export const SALES_DESCRIPTION = 'Membership, websites, events, communications and professional development in one connected workspace, built for professional bodies, associations and charities.';

export const HERO_TEXT = 'Bring membership, websites, events, communications and professional development together in one connected workspace. Built for professional bodies, associations and charities.';

export const AUDIENCES = ['Professional bodies', 'Trade associations', 'Learned societies', 'Charities & non-profits'];

// The Launch Partnership, on the front page and on its own page.
export const PARTNERSHIP_PATH = '/iconnect/launch-partnership';
export const PARTNERSHIP_TITLE = 'Launch Partnership | iConnect';

// The platform overview, on the front page and on its own page.
export const PLATFORM_PATH = '/iconnect/platform';
export const PLATFORM_TITLE = 'Platform | iConnect';
export const PLATFORM_HEADING = 'Everything you do. Better connected.';
export const PLATFORM_INTRO = 'Everything shares the same member records, so you can start with what you need and add more as you grow.';

export const FUNCTIONS = [
  { key: 'membership', title: 'Membership and renewals', text: 'Join, renew and pay online, by card or Direct Debit. Members renew with less effort, and your team spends far less time chasing payments.' },
  { key: 'directories', title: 'Member directories', text: 'Searchable directories of members and organisations. Members find and connect with each other, and you control what is shown.' },
  { key: 'website-builder', title: 'Website builder', text: 'Create pages, menus and microsites without a developer. Keep your website current yourself and give members one place to go.' },
  { key: 'news-resources-blogs', title: 'News, resources and blogs', text: 'Publish articles, documents and photo galleries. Members get useful content, and you show the value of belonging.' },
  { key: 'forms', title: 'Forms', text: 'Build application, enquiry and sign-up forms. Information arrives complete and in one place, with no retyping.' },
  { key: 'surveys', title: 'Surveys', text: 'Ask members what they think and see the results in reports. Members have a voice, and your decisions rest on evidence.' },
  { key: 'project-boards', title: 'Project boards', text: 'Plan work on boards with lists, cards and attachments. Your team can see who is doing what and keep projects moving.' },
  { key: 'standard-events', title: 'Events and ticketing', text: 'Sell tickets, take bookings and run waiting lists. Attendees book in minutes, and reminders and reports take care of themselves.' },
  { key: 'integrations', title: 'Accounting and meetings', text: 'Connect Xero or QuickBooks, plus Zoom or Teams. Invoices reach your accounts and online attendance is recorded, saving double entry.' },
  { key: 'email-campaigns', title: 'Email campaigns and workflows', text: 'Send the right message to the right audience and automate routine follow-ups. Members stay informed while your team saves hours.' },
  { key: 'member-groups', title: 'Member groups and forum', text: 'Give committees and interest groups their own space to talk, share and meet. Members build connections that keep them involved.' },
  { key: 'job-boards', title: 'Job and volunteer boards', text: 'Advertise roles and volunteering, with job alerts and paid postings. Members find opportunities, and you can earn income.' },
  { key: 'fundraising', title: 'Fundraising', text: 'Run campaigns, take donations and offer fundraiser pages. Supporters give easily, and you see progress towards each goal.' },
  { key: 'speakers-sponsors', title: 'Speakers and sponsors', text: 'Keep speaker and sponsor details once and reuse them across events and groups. Sponsors get visibility and you save preparation time.' },
  { key: 'membership-badges', title: 'Membership badges', text: 'Award badges and recognition that show on member profiles. Members can show their achievements and have a reason to stay engaged.' },
  { key: 'meeting-booking', title: 'Meeting booking', text: 'Share booking links that show real availability. People choose a time themselves, ending the back-and-forth emails.' },
  { key: 'enhanced-events', title: 'Multi-day conferences', text: 'Run tracks, sessions, session tickets and feedback. Delegates shape their own programme, and you manage it all in one place.' },
  { key: 'check-in-badge-printing', title: 'Check-in and badge printing', text: 'Scan QR tickets and print name badges on arrival. Queues stay short, and you know who attended.' },
  { key: 'conference-app', title: 'Mobile conference app', text: 'Put tickets, agenda, documents, announcements and chat on delegates’ phones. They stay informed and connected throughout your event.' },
  { key: 'due-diligence', title: 'Due diligence', text: 'Score, review and approve applications in a clear workflow. Decisions are consistent, with a record of how each was reached.' },
  { key: 'learning-cpd', title: 'Learning and CPD', text: 'Offer online courses and assessments, and record CPD points and certificates. Members develop professionally and keep proof of it.' },
  { key: 'awards-judging', title: 'Awards and judging', text: 'Collect entries, assign judges and publish results and certificates. Entrants get a smooth process, and judging is easier to run fairly.' },
  { key: 'sales', title: 'Sales and proposals', text: 'Track opportunities, send quotes and manage sponsorship packages. Your team can see what is coming and follow up in time.' },
  { key: 'advanced-crm', title: 'Custom records and reports', text: 'Record what is unique to your organisation and report on engagement. Spot who needs attention and act on it.' },
  { key: 'publications', title: 'Publications and writers', text: 'Brief external and guest writers and manage their contributions. Members enjoy more voices, with less editorial chasing.' },
  { key: 'ai-tools', title: 'AI search and reports', text: 'Ask questions in plain English, draft pages and help members find answers. Everyone gets to information faster. Usage limits apply.' },
  { key: 'event-funnels', title: 'Event Funnels', text: 'Offer related events and optional add-ons as guests book, then take it all through one checkout. Attendees get more from each visit, and you grow event income.' },
];

export const STEPS = [
  { title: 'Create your workspace', text: 'Enter your organisation details and get your own iConnect workspace.' },
  { title: 'Personalise your trial', text: 'Tell us what kind of organisation you are and what you want to achieve first.' },
  { title: 'Explore at your pace', text: 'Look through sample content suited to you and try the full platform.' },
];

// Where to write if the workshop booking page cannot take requests.
export const ENQUIRY_EMAIL = 'hello@isaasi.co.uk';

export const SELF_SERVICE = [
  'Create your workspace in minutes', 'Explore relevant sample content',
  'Configure the platform around your needs', 'Choose a subscription when you’re ready',
];

// The helpers below word what platform admin has published. `partnership` is
// `launchPartnership` from the public pricing feed, or null when none is.
const sentenceList = (items, joiner = 'and') =>
  (items.length > 1 ? `${items.slice(0, -1).join(', ')} ${joiner} ${items[items.length - 1]}` : items[0] || '');

export const workshopLength = (days) => (days === 0.5 ? 'half-day' : `${days}-day`);

export function durationText(packages) {
  const working = new Set(packages.map((p) => p.durationType === 'working'));
  if (working.size > 1) {
    return `${sentenceList(packages.map((p) => `${p.durationDays} ${p.durationType} days`), 'or')} target implementation`;
  }
  const days = [...new Set(packages.map((p) => p.durationDays))].sort((a, b) => a - b);
  return `${sentenceList(days.map(String), 'or')}${working.has(true) ? ' working' : ''}-day target implementation`;
}

export const annualOnly = (partnership) => partnership.packages.every((p) => p.annualBillingEligible);

export function deliveryText(partnership) {
  return sentenceList(partnership.workshop.deliveryOptions.map((o) => o.label.charAt(0).toLowerCase() + o.label.slice(1)), 'or');
}

// Owner-approved wording. Blank lines separate paragraphs.
const WORKSHOP_ANSWER = [
  'Our discovery workshop is an opportunity for us to get to know your organisation, understand your challenges and explore your ambitions.',
  'Together, we’ll review your existing systems, processes and ways of working, identify opportunities for improvement and explore how iConnect could help you achieve your strategic objectives.',
  'There’s no obligation and no hard sell — just an open, collaborative conversation focused on what’s right for your organisation.',
  'Workshops can take place at your premises, online or at a mutually agreed location.',
].join('\n\n');

export function partnershipFaqs(partnership) {
  if (!partnership) return [];
  const { name, includedServices } = partnership;
  return [
    { q: 'Can you migrate us from our existing membership system?', a: `Moving from your current systems is part of what the ${name} is for. What can be migrated, and how, is agreed with you before work begins.` },
    { q: 'Can you manage our entire implementation?', a: `Yes. With the ${name} we work alongside your team from discovery to go-live. Project scope and timescales are agreed with you before work begins.` },
    ...(includedServices.length ? [{ q: `What is included in the ${name}?`, a: `${includedServices.join('. ').replace(/\.\./g, '.')}.` }] : []),
    { q: 'What happens during the complimentary discovery workshop?', a: WORKSHOP_ANSWER },
    { q: 'How are implementation fees paid?', a: 'The project fee is a one-off, separate from your subscription, and paid in stages linked to project milestones. The stages for each package are shown with its details under annual pricing. Payment terms are agreed before work begins.' },
  ];
}

export const EVERY_PLAN = ['Member and organisation records', 'Member portal', 'Roles and permissions', 'Custom fields', 'Shared finance tools'];

/** `trial` is `{ days, plan, limits }` from platform admin, or null when not known. */
export function faqs(trial, partnership = null) {
  return [
    {
      q: trial ? `What does the ${trial.days}-day free trial include?` : 'What does the free trial include?',
      a: trial
        ? `You get access to iConnect ${trial.plan} for ${trial.days} days, so you can explore the platform before choosing a subscription. No payment details are required.${trial.limits ? ` ${trial.limits}` : ''}`
        : 'You can explore iConnect before choosing a subscription.',
    },
    { q: 'Do I need to choose a paid plan to start?', a: `No. Start the free ${trial?.plan ? `${trial.plan} ` : ''}trial and choose the subscription level that works for your organisation any time before the trial ends.` },
    { q: 'Who is iConnect designed for?', a: 'Professional membership bodies, trade associations, learned and specialist societies, charities and other organisations that serve a member community.' },
    { q: 'Can I connect my existing accounting software and Zoom?', a: 'Accounting and Zoom integrations are included in every plan. iConnect works with Xero or QuickBooks for accounting. You need your own account with each provider.' },
    ...partnershipFaqs(partnership),
    { q: 'Can I see a full list of features in each plan?', a: 'Yes. The full comparison is on our Pricing page, under the plans.', compare: true },
  ];
}

// The member app. Push alerts are sent to Apple devices only, so do not promise them on Android.
export const AIRE = {
  name: 'iConnect Aire',
  heading: 'Your organisation, in every member’s pocket.',
  text: 'iConnect Aire is the member app for iPhone and Android. Members sign in to reach your community on the go, with your organisation’s name and logo on screen.',
  features: [
    ['News, blogs and resources', 'Members keep up with what you publish, wherever they are.'],
    ['Member groups', 'Committees and interest groups stay in touch between meetings.'],
    ['Conference tools', 'Tickets, agenda, documents, announcements and chat for your events (Pro).'],
    ['Job board and directories', 'Members find opportunities and each other.'],
    ['Announcements', 'Important updates are easy to find. Push alerts are available on iPhone.'],
    ['Their own profile', 'Members view their details and choose a light or dark screen.'],
  ],
  note: 'The member app is included with Growth and Pro. What members see depends on your plan and how you set it up.',
};

// The page for commercial organisations. Owner-approved copy. Not linked or
// indexed until launch. Trial terms still come from platform admin.
export const COMMERCIAL_PATH = '/iconnect/commercial';

const COMMERCIAL_FUNCTIONS = [
  ['membership', 'Professional registration', 'Create a free, branded community for professionals, customers and partners. Capture the information you need and manage access from a single record.'],
  ['directories', 'Professional directories', 'Give professionals a searchable way to find peers, organisations and approved partners, with control over visibility.'],
  ['website-builder', 'Website builder', 'Build a branded customer hub, academy or microsite. Update pages, menus and content without relying on a developer.'],
  ['news-resources-blogs', 'News, resources and blogs', 'Publish technical guides, case studies, product updates and expert articles. Give your audience a reason to return.'],
  ['forms', 'Forms', 'Build enquiry, application and sign-up forms. Capture product interests and requests for demonstrations without rekeying information.'],
  ['surveys', 'Surveys', 'Gather customer feedback, evaluate training and uncover what professionals need next. View responses in connected reports.'],
  ['learning-cpd', 'Learning and CPD', 'Create online courses, assessments and certificates. Deliver professional education and record CPD where appropriate.'],
  ['standard-events', 'Events and ticketing', 'Run free or paid webinars, demonstrations, workshops and events. Manage bookings, reminders and waiting lists.'],
  ['email-campaigns', 'Email campaigns and workflows', 'Send relevant communications to different professional audiences and automate routine welcome messages and follow-ups.'],
  ['member-groups', 'Professional groups and forum', 'Create dedicated spaces for specialist interests, product user groups and partner networks to share knowledge and connect.'],
  ['speakers-sponsors', 'Speakers and sponsors', 'Manage expert speakers, industry partners and sponsors in one place. Reuse their details across events and groups.'],
  ['membership-badges', 'Recognition and badges', 'Recognise achievements, participation and learning milestones with badges displayed on professional profiles.'],
  ['meeting-booking', 'Meeting booking', 'Let customers book consultations, product demonstrations or meetings using booking links that show available times.'],
  ['enhanced-events', 'Multi-day conferences', 'Deliver conferences, customer summits and technical training days with tracks, sessions, agendas and feedback.'],
  ['check-in-badge-printing', 'Check-in and badge printing', 'Scan QR tickets, print delegate name badges and capture event attendance at the door.'],
  ['conference-app', 'Mobile conference app', 'Give attendees their tickets, agendas, documents, announcements and chat on their phones throughout an event.'],
  ['due-diligence', 'Application approvals', 'Review applications to professional or partner programmes using structured scoring, review and approval workflows.'],
  ['awards-judging', 'Awards and judging', 'Run professional excellence awards or partner recognition programmes, from submissions and judging to results and certificates.'],
  ['advanced-crm', 'Custom records and reports', 'Record sector-specific information and report on engagement, participation and activity to inform your next steps.'],
  ['publications', 'Publications and writers', 'Work with subject matter experts and guest contributors to manage articles, publications and technical content.'],
  ['ai-tools', 'AI search and reports', 'Ask questions in plain English, draft pages and help your community discover useful information. Usage limits apply.'],
  ['event-funnels', 'Event funnels', 'Offer related events or optional add-ons during booking, with a single checkout for paid activities.'],
].map(([key, title, text]) => ({ key, title, text }));

export const COMMERCIAL = {
  title: 'iConnect for commercial organisations | iConnect',
  description: 'Build lasting relationships with the professionals who buy, use and recommend your products and services, with a branded community, academy, events, resources and communications in one platform.',
  hero: {
    eyebrow: 'iConnect for commercial organisations',
    heading: ['Turn your customers', 'into a community.'],
    text: 'Build lasting relationships with the professionals who buy, use and recommend your products and services. Bring your branded customer community, professional academy, events, resources and communications together in one connected platform.',
  },
  audienceHeading: 'Built for businesses that supply professionals',
  audiences: ['Healthcare & dentistry', 'Veterinary', 'Engineering & technology', 'Professional services'],
  proposition: {
    heading: 'Go beyond the next sale.',
    text: 'Give professionals a reason to engage with your brand all year round. A free community can support commercial growth by creating genuine value for the people you want to reach.',
    points: [
      ['Build direct relationships', 'Create an ongoing connection with the professionals who use, recommend and buy your products or services.'],
      ['Become a trusted source', 'Deliver genuinely useful training, expertise, practical resources and professional experiences, not just another sales message.'],
      ['Understand engagement', 'See how your audience interacts with your content, events and learning, and use that insight to make better commercial decisions.'],
      ['Stay relevant between sales', 'Keep your brand present with relevant communications, meaningful professional communities and regular opportunities to learn.'],
    ],
  },
  platformIntro: 'Your community, education, events and communications all share the same professional records. Start with what you need and add more as you grow.',
  functions: COMMERCIAL_FUNCTIONS,
  aire: {
    name: AIRE.name,
    heading: 'Your brand, in every professional’s pocket.',
    text: 'iConnect Aire brings your professional community to iPhone and Android. Your customers and partners sign in to stay connected wherever they work, with your organisation’s name and logo on screen.',
    features: [
      ['News, blogs and resources', 'Keep technical advice, product insights and useful resources close at hand.'],
      ['Professional groups', 'Connect customers, specialist users and partners between events.'],
      ['Conference tools', 'Give attendees tickets, agendas, documents, announcements and chat (Pro).'],
      ['Directories', 'Help professionals discover relevant peers and organisations.'],
      ['Announcements', 'Share important updates. Push alerts are available on iPhone.'],
      ['Their own profile', 'Let professionals view their details and choose a light or dark screen.'],
    ],
    note: 'iConnect Aire is included with Growth and Pro. What your community sees depends on your plan and how you set it up.',
  },
  getStarted: {
    intro: 'Build your own professional community, or bring our experienced team into your project.',
    selfService: 'Explore iConnect with a personalised trial and create a customer or partner community at your own pace.',
    workshopTopics: 'your community, objectives, existing systems and launch plan',
  },
  // Replaces the published description and bullets; the name and enquiry link stay.
  signature: {
    description: 'Our flagship offering for ambitious commercial organisations looking to build a truly distinctive customer or partner experience. We combine the full power of iConnect with strategic consultancy, bespoke development and a technology partnership built around your business.',
    benefits: [
      'Everything in Pro', 'Strategic digital transformation consultancy', 'Dedicated end-to-end project management',
      'Bespoke functionality and module development', 'Custom API and third-party integrations', 'Complex data migration and systems consolidation',
      'Advanced business process automation', 'Tailored customer and partner community experiences', 'Bespoke reporting and business intelligence',
      'Organisational change and adoption support', 'Tailored implementation, training and enhanced support', 'Long-term strategic technology partnership',
    ],
  },
  final: { heading: 'Build relationships that go beyond the sale.', text: 'Bring your professional community together with iConnect.' },
};

/** As `faqs`. Answers only name the offers that are published. */
export function commercialFaqs(trial, partnership = null, bespoke = null) {
  return [
    { q: 'Does our community need to charge membership fees?', a: 'No. You can offer free professional registration and use your community to build relationships, support education and help customers get more from your products and services. Paid activities can also be offered where appropriate.' },
    { q: 'Can we use our own branding?', a: 'Yes. Configure your iConnect workspace around your organisation, with a branded website and an organisation-branded experience in iConnect Aire.' },
    { q: 'Can we run a professional academy as part of our community?', a: 'Yes. iConnect brings courses, assessments, learning records, CPD and certificates together with your events, resources and professional profiles. Availability depends on your plan and setup.' },
    { q: 'Can we connect our existing systems?', a: `iConnect supports integrations including Xero or QuickBooks, plus Zoom or Teams.${bespoke ? ` If your project requires other sales, marketing or business systems, we can explore those requirements through ${bespoke.name}.` : ''}` },
    {
      q: trial ? `What does the ${trial.days}-day free trial include?` : 'What does the free trial include?',
      a: trial
        ? `Explore iConnect ${trial.plan} for ${trial.days} days, without providing payment details.${trial.limits ? ` ${trial.limits}` : ''}`
        : 'You can explore iConnect before choosing a subscription.',
    },
    ...(partnership ? [{ q: 'Can your team manage our launch?', a: `Absolutely. We can help you plan, configure and launch through our Launch Partnership.${bespoke ? ` ${bespoke.name} is available for individually scoped, more complex digital transformation projects.` : ''}` }] : []),
  ];
}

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

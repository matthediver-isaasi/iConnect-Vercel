/**
 * The wording of the iconn.app sales page. The page and the copy sent to search
 * engines both read it, so they cannot drift apart. Prices, allowances, trial
 * length and plan features are not here: they come from platform admin.
 */
export const SALES_TITLE = 'iConnect — One platform. A stronger member community.';
export const SALES_DESCRIPTION = 'Membership, websites, events, communications and professional development in one connected workspace, built for professional bodies, associations and charities.';

export const HERO_TEXT = 'Bring membership, websites, events, communications and professional development together in one connected workspace. Built for professional bodies, associations and charities.';

export const AUDIENCES = ['Professional bodies', 'Trade associations', 'Learned societies', 'Charities & non-profits'];

export const OUTCOMES = [
  { key: 'membership', title: 'Grow and manage membership', text: 'Member and organisation records, joining, renewals, payments including Direct Debit, and directories.' },
  { key: 'website', title: 'Build your online presence', text: 'Your website and member portal, with news, resources, forms and surveys.' },
  { key: 'events', title: 'Deliver exceptional events', text: 'Ticketing, multi-session events, speakers and sponsors, check-in and badge printing.' },
  { key: 'community', title: 'Keep your community connected', text: 'Email campaigns, automated workflows, groups, forums, jobs, volunteering and fundraising.' },
  { key: 'learning', title: 'Support lifelong learning', text: 'Courses, CPD, awards, judging and due diligence.' },
  { key: 'operations', title: 'Make operations work smarter', text: 'Projects, meetings, sales, reporting, finance integrations, publishing, custom records and AI search (usage limits apply).' },
];

export const STEPS = [
  { title: 'Create your workspace', text: 'Enter your organisation details and get your own iConnect workspace.' },
  { title: 'Personalise your trial', text: 'Tell us what kind of organisation you are and what you want to achieve first.' },
  { title: 'Explore at your pace', text: 'Look through sample content suited to you and try the full platform.' },
];

// Where to write if the workshop booking page cannot take requests.
export const ENQUIRY_EMAIL = 'hello@iconn.app';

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

export function partnershipFaqs(partnership) {
  if (!partnership) return [];
  const { name, includedServices, workshop } = partnership;
  return [
    { q: 'Can you migrate us from our existing membership system?', a: `Moving from your current systems is part of what the ${name} is for. What can be migrated, and how, is agreed with you before work begins.` },
    { q: 'Can you manage our entire implementation?', a: `Yes. With the ${name} we work alongside your team from discovery to go-live. Project scope and timescales are agreed with you before work begins.` },
    { q: `What is included in the ${name}?`, a: `${includedServices.join('. ').replace(/\.\./g, '.')}.` },
    { q: 'What happens during the complimentary discovery workshop?', a: `${workshop.description} It can be held ${deliveryText(partnership)}.` },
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
    { q: 'Can I see a full list of features in each plan?', a: 'Yes. The full comparison opens on this page, under the plans.', compare: true },
  ];
}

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

export const EVERY_PLAN = ['Member and organisation records', 'Member portal', 'Roles and permissions', 'Custom fields', 'Shared finance tools'];

/** `trial` is `{ days, plan, limits }` from platform admin, or null when not known. */
export function faqs(trial) {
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
    { q: 'Can I see a full list of features in each plan?', a: 'Yes. The full comparison opens on this page, under the plans.', compare: true },
  ];
}

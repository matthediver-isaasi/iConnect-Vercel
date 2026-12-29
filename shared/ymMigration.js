/**
 * The YourMembership migration landing page: its wording, shared with the copy
 * sent to search engines, and its demo request. Only claim what iConnect does.
 */
import { EMAIL_PATTERN } from './launchWorkshop.js';

export const YM_PATH = '/iconnect/yourmembership-alternative';
export const YM_SHORT_PATH = '/yourmembership-alternative';
export const YM_SOURCE = 'YourMembership Migration';
export const YM_TITLE = 'YourMembership Alternative | Move to iConnect';
export const YM_DESCRIPTION = 'Discover a connected alternative to YourMembership. Explore integrated payments, member engagement, mobile apps and managed migration with iConnect from isaasi.';
// The banner pointing to that page from the sales and Solutions pages.
export const YM_BANNER = {
  heading: 'Thinking of moving from YourMembership?',
  text: 'See what a fresh start looks like, and how we’ll help you move.',
  button: 'Move beyond YourMembership',
};
export const YM_INDEPENDENCE = 'iConnect is independent of YourMembership. The name is referenced for migration information.';

// Public Mux playback ID of the migration film. The section stays hidden while empty.
export const YM_VIDEO_PLAYBACK_ID = 'OfFNKtP4yJYcG9Kbw01oI83th1cUQ5502Zy2g701jDuerM';
export const YM_HEADING = 'Move beyond YourMembership.';
export const YM_INTRO = 'Bring your membership, finance and member engagement together with iConnect from isaasi. A modern, connected platform built around the needs of your organisation today.';

export const YM_CONNECTED = [
  { title: 'Make Direct Debit part of membership', text: 'Connect GoCardless Direct Debit collections to your membership workflow. Reduce separate administration and keep renewal and payment activity connected.', tags: ['GoCardless', 'Membership renewals'] },
  { title: 'Connect your accounts and payments', text: 'Bring accounting and payment integrations closer to your member and sponsor relationships. Spend less time moving information between systems and more time delivering value.', tags: ['Xero', 'QuickBooks Online', 'GoCardless', 'Stripe'] },
  { title: 'See the whole member relationship', text: 'Bring member activity into one clearer view, helping your team understand how members engage, communicate more relevantly and follow up with confidence.', tags: ['Membership', 'Events', 'Learning', 'Communications'] },
];

export const YM_ENGAGEMENT = [
  { key: 'app', title: 'Put your organisation in members’ hands', note: 'Available with Growth', text: 'With the iConnect member app, your members can access their membership and engage with your organisation on the go.' },
  { key: 'conference', title: 'Bring conferences to life', note: 'Available with Pro', text: 'The conference app helps delegates discover sessions, build their personal agenda and connect with others throughout your events.' },
  { key: 'search', title: 'Help members find the value', note: 'Available with Pro', text: 'AI search within the member portal, alongside categories, tags and filters, makes resources and events easier to discover.' },
];

export const YM_CAPABILITIES = [
  ['Membership and community', ['Website and CRM', 'Membership joining and renewals', 'Communications', 'Member groups and forum']],
  ['Events and professional development', ['Events and conferences', 'Learning and CPD', 'Awards and judging', 'Surveys']],
  ['Operations and relationships', ['Sponsor management', 'Project management', 'Donations and fundraising', 'Finance and payments']],
];
export const YM_AVAILABILITY = 'Feature and integration availability varies by plan and agreed configuration.';

export const YM_EXPERIENCE = 'With more than 18 years supporting organisations using YourMembership, our team understands the work involved and can help you plan a successful transition.';
export const YM_STEPS = [
  ['Discover', 'Understand your organisation, priorities, existing systems and renewal date.'],
  ['Prepare', 'Agree your project scope, data cleansing, migration and transition plan.'],
  ['Implement', 'Configure your new platform, migrate agreed data and deliver any agreed development.'],
  ['Launch', 'Test, train your team and support your go-live.'],
];

const FIELDS = [
  ['fullName', 'full_name', 'Full name', 120, true],
  ['email', 'email', 'Work email', 200, true],
  ['organisationName', 'organisation_name', 'Organisation name', 200, true],
  ['telephone', 'telephone', 'Telephone', 40],
  ['renewalDate', 'renewal_date', 'Renewal date', 40],
  ['message', 'message', 'Your frustrations or objectives', 3000],
];

/** The demo request, or the first thing wrong with each field. */
export function readDemoRequest(body) {
  const values = {};
  const errors = {};
  for (const [key, column, label, max, required] of FIELDS) {
    const value = typeof body?.[key] === 'string' ? body[key].trim() : '';
    if (required && !value) errors[key] = `${label} is required`;
    else if (value.length > max) errors[key] = `${label} must be ${max} characters or fewer`;
    values[column] = value;
  }
  values.email = values.email.toLowerCase();
  if (!errors.email && !EMAIL_PATTERN.test(values.email)) errors.email = 'Enter a valid email address';
  return Object.keys(errors).length ? { errors } : { values };
}

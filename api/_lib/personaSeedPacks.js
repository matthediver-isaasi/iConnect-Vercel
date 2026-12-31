/**
 * Persona-specific sample content packs for the self-serve onboarding wizard.
 *
 * Each pack returns plain-data records that the seeder will insert with
 * is_sample=true so they can be wiped via the "Remove sample content" action.
 *
 * Keep packs small and obviously demo-flavoured — these exist to give a new
 * admin something concrete to look at on day one, not to build out a full site.
 */

import { ONBOARDING_PERSONAS, normalizePersona } from '../../shared/onboardingOptions.js';

export const PERSONAS = ONBOARDING_PERSONAS;

export function isValidPersona(code) {
  return PERSONAS.some(p => p.code === normalizePersona(code));
}

function plusDays(n) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  d.setUTCHours(18, 0, 0, 0);
  return d.toISOString();
}

const BASE = {
  members: [
    { first_name: 'Alex',   last_name: 'Sample',  email_suffix: 'alex.sample'   },
    { first_name: 'Jordan', last_name: 'Example', email_suffix: 'jordan.example' },
    { first_name: 'Sam',    last_name: 'Demo',    email_suffix: 'sam.demo'       },
  ],
};

const PACKS = {
  professional_body: {
    organization: { name: 'Sample Member Firm Ltd (demo)' },
    events: [
      { title: 'CPD Webinar: Industry Update (sample)', summary: 'Demo CPD session. Edit the details to match your programme.', starts_at: plusDays(10) },
    ],
    resources: [{ title: 'Code of conduct (sample)', description: 'Demo resource. Upload your real code of conduct here.' }],
    blog_posts: [{ title: 'Welcome to your member portal (sample)', summary: 'Demo announcement. Replace it with your launch message.' }],
  },
  trade_association: {
    organization: { name: 'Sample Member Company (demo)' },
    events: [
      { title: 'Industry Roundtable (sample)', summary: 'Demo networking event.', starts_at: plusDays(14) },
    ],
    resources: [{ title: 'Member benefits overview (sample)', description: 'Demo resource. List your real benefits here.' }],
    blog_posts: [{ title: 'Sector news roundup (sample)', summary: 'Demo article. Replace it with your first real post.' }],
  },
  learned_society: {
    organization: { name: 'Sample Research Institute (demo)' },
    events: [
      { title: 'Annual Scientific Meeting (sample)', summary: 'Demo meeting with talks and discussion.', starts_at: plusDays(30) },
      { title: 'Early Career Researcher Seminar (sample)', summary: 'Demo seminar for new members.', starts_at: plusDays(12) },
    ],
    resources: [{ title: 'Call for abstracts guidance (sample)', description: 'Demo resource. Replace it with your submission guidance.' }],
    blog_posts: [{ title: 'News from the society (sample)', summary: 'Demo article about research and member achievements.' }],
  },
  charity: {
    organization: { name: 'Sample Supporter Group (demo)' },
    events: [
      { title: 'Volunteer Onboarding (sample)', summary: 'Demo session for new volunteers.', starts_at: plusDays(5) },
    ],
    resources: [{ title: 'Volunteer handbook (sample)', description: 'Demo resource. Replace it with your real handbook.' }],
    blog_posts: [{ title: 'Thank you for joining (sample)', summary: 'Demo welcome post for new supporters.' }],
  },
  education: {
    organization: { name: 'Sample Learning Partner (demo)' },
    events: [
      { title: 'Professional Development Workshop (sample)', summary: 'Demo training day. Edit the details to match your courses.', starts_at: plusDays(14) },
    ],
    resources: [{ title: 'Course guide (sample)', description: 'Demo resource. Replace it with your real course guide.' }],
    blog_posts: [{ title: 'New learning opportunities (sample)', summary: 'Demo post announcing upcoming courses.' }],
  },
  accreditation_body: {
    organization: { name: 'Sample Accredited Provider (demo)' },
    events: [
      { title: 'Accreditation Briefing (sample)', summary: 'Demo session explaining standards and how to apply.', starts_at: plusDays(9) },
    ],
    resources: [{ title: 'Standards and assessment guide (sample)', description: 'Demo resource. Replace it with your real standards.' }],
    blog_posts: [{ title: 'Updates to our standards (sample)', summary: 'Demo article. Replace it with your first real update.' }],
  },
  alumni: {
    organization: { name: 'Sample Alumni Chapter (demo)' },
    events: [
      { title: 'Alumni Reunion (sample)', summary: 'Demo reunion event.', starts_at: plusDays(30) },
    ],
    resources: [{ title: 'Alumni benefits guide (sample)', description: 'Demo resource. Replace it with your real guide.' }],
    blog_posts: [{ title: 'Class notes (sample)', summary: 'Demo post. Replace it with real alumni stories.' }],
  },
  club_community: {
    organization: { name: 'Sample Club Branch (demo)' },
    events: [
      { title: 'Members Social (sample)', summary: 'Demo social event.', starts_at: plusDays(4) },
      { title: 'Weekly Get-together (sample)', summary: 'Demo regular session. Edit or delete it.', starts_at: plusDays(7) },
    ],
    resources: [{ title: 'Welcome pack (sample)', description: 'Demo resource. Replace it with your own information.' }],
    blog_posts: [{ title: 'Hello from the committee (sample)', summary: 'Demo update. Replace it with your real announcement.' }],
  },
  other: {
    organization: { name: 'Sample Organisation (demo)' },
    events: [
      { title: 'Kick-off Meeting (sample)', summary: 'Demo event. Edit it to match your first real event.', starts_at: plusDays(7) },
    ],
    resources: [{ title: 'Getting started guide (sample)', description: 'Demo resource. Replace it with your real document.' }],
    blog_posts: [{ title: 'Welcome (sample)', summary: 'Demo post. Replace it with your launch announcement.' }],
  },
};

export function getPersonaPack(code) {
  const pack = PACKS[normalizePersona(code)] || PACKS.other;
  return { ...pack, members: BASE.members };
}

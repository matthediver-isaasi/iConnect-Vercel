/** What search engines are sent for the front page of iconn.app, which belongs to no tenant. */
import { getHostFromRequest } from './tenantResolver.js';
import { CASE_STUDIES_DESCRIPTION, CASE_STUDIES_PATH, CASE_STUDIES_TITLE, caseStudyPath } from '../../shared/caseStudies.js';
import { isSalesDomain, SALES_ORIGIN } from '../../shared/salesHosts.js';
import {
  YM_AVAILABILITY, YM_BANNER, YM_CAPABILITIES, YM_CONNECTED, YM_DESCRIPTION, YM_ENGAGEMENT, YM_EXPERIENCE, YM_HEADING,
  YM_INDEPENDENCE, YM_INTRO, YM_PATH, YM_SHORT_PATH, YM_STEPS, YM_TITLE,
} from '../../shared/ymMigration.js';
import { AIRE_FAQS, AIRE_MEMBERSHIP_HELP, AIRE_SUPPORT_DESCRIPTION, AIRE_SUPPORT_INTRO, AIRE_SUPPORT_PATH, AIRE_SUPPORT_TITLE, AIRE_TECHNICAL_HELP } from '../../shared/aireSupport.js';
import { AIRE_PRIVACY, AIRE_TERMS } from '../../shared/aireLegal.js';
import { AIRE, AUDIENCES, faqs, partnershipFaqs, HERO_TEXT, FUNCTIONS, PLATFORM_HEADING, SALES_DESCRIPTION, SALES_TITLE, STEPS } from '../../shared/salesSite.js';

const HOSTS = new Set(['iconn.app', 'www.iconn.app']);
const escape = (value) => String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const block = (tag, text) => `<${tag}>${escape(text)}</${tag}>`;

const storyParts = (study) => [
  ...[['The challenge', study.challenge], ['The change', study.change], ['The impact', study.impact]].filter(([, x]) => x).map(([t, x]) => block('h3', t) + block('p', x)),
  ...(study.stats || []).map((s) => block('p', `${s.value} ${s.label}`)),
];

const requestPath = (req) => {
  const host = String(getHostFromRequest(req) || '').toLowerCase().split(':')[0];
  return HOSTS.has(host) || isSalesDomain(host) ? String(req.query?.path || '/').split('?')[0] : null;
};

export const isSalesPageRequest = (req) => /^(\/|\/iconnect\/?)$/.test(requestPath(req) ?? '');

export function isMigrationPageRequest(req) {
  const path = requestPath(req)?.replace(/\/$/, '');
  return path === YM_PATH || path === YM_SHORT_PATH;
}

const page = ({ title, description, url }, sections) => '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
  + `${block('title', title)}<meta name="description" content="${escape(description)}">`
  + `<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="canonical" href="${url}">`
  + `<meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}">`
  + '<meta property="og:image" content="https://iconn.app/og-image.png"></head>'
  + `<body><main>${sections.join('')}</main></body></html>`;

/** '' for the list, a slug for one story, null for any other page. */
export function caseStudyRequest(req) {
  const path = requestPath(req)?.replace(/\/$/, '');
  const match = path?.match(/^(?:\/iconnect)?\/case-studies(?:\/([a-z0-9-]+))?$/i);
  return match ? match[1] || '' : null;
}

/** `storyHtml` must already be sanitised. Returns null for an unpublished or unknown story. */
export function caseStudyPageHtml(studies, slug, storyHtml = () => '') {
  if (!slug) {
    return page({ title: CASE_STUDIES_TITLE, description: CASE_STUDIES_DESCRIPTION, url: `${SALES_ORIGIN}${CASE_STUDIES_PATH}` }, [
      block('h1', 'Real organisations. Real impact.'), block('p', CASE_STUDIES_DESCRIPTION),
      ...studies.map((s) => `<h2><a href="${SALES_ORIGIN}${caseStudyPath(s.slug)}">${escape(s.headline)}</a></h2>${block('p', `${s.organisationName}. ${s.summary}`)}${storyParts(s).join('')}`),
    ]);
  }
  const study = studies.find((s) => s.slug === slug);
  if (!study) return null;
  return page({ title: study.seoTitle || `${study.organisationName} case study | iConnect`, description: study.seoDescription || study.summary, url: `${SALES_ORIGIN}${caseStudyPath(study.slug)}` }, [
    block('h1', study.headline), block('p', study.organisationName), block('p', study.summary),
    ...[['The challenge', study.challenge], ['The change', study.change], ['The impact', study.impact]].filter(([, x]) => x).map(([t, x]) => block('h2', t) + block('p', x)),
    ...study.stats.map((s) => block('p', `${s.value} ${s.label}`)),
    storyHtml(study.storyHtml),
  ]);
}

export const isAireSupportRequest = (req) => requestPath(req)?.replace(/\/$/, '') === AIRE_SUPPORT_PATH;

export function aireSupportPageHtml() {
  return page({ title: AIRE_SUPPORT_TITLE, description: AIRE_SUPPORT_DESCRIPTION, url: `${SALES_ORIGIN}${AIRE_SUPPORT_PATH}` }, [
    block('h1', 'iConnect Aire Support'), block('p', AIRE_SUPPORT_INTRO),
    block('h2', 'Membership and account support'), ...AIRE_MEMBERSHIP_HELP.map((line) => block('p', line)),
    block('h2', 'Technical support'), block('p', AIRE_TECHNICAL_HELP),
    block('h2', 'Frequently asked questions'), ...AIRE_FAQS.map((f) => block('h3', f.q) + block('p', f.a)),
  ]);
}

export const aireLegalRequest = (req) => {
  const path = requestPath(req)?.replace(/\/$/, '');
  return [AIRE_PRIVACY, AIRE_TERMS].find((doc) => doc.path === path) || null;
};

export function aireLegalPageHtml(doc) {
  return page({ title: `${doc.title} | isaasi`, description: doc.description, url: `${SALES_ORIGIN}${doc.path}` }, [
    block('h1', doc.title),
    ...doc.sections.flatMap(([title, blocks]) => [block('h2', title),
      ...blocks.map((b) => (Array.isArray(b) ? `<ul>${b.map((item) => block('li', item)).join('')}</ul>` : block('p', b)))]),
  ]);
}

export function migrationPageHtml() {
  return page({ title: YM_TITLE, description: YM_DESCRIPTION, url: `${SALES_ORIGIN}${YM_PATH}` }, [
    block('h1', YM_HEADING), block('p', YM_INTRO),
    block('h2', 'More connected. Less complicated.'), ...YM_CONNECTED.map((c) => block('h3', c.title) + block('p', c.text)),
    block('h2', 'More member engagement.'), ...YM_ENGAGEMENT.map((c) => block('h3', c.title) + block('p', `${c.note}. ${c.text}`)),
    block('h2', 'Bring your whole organisation together.'),
    ...YM_CAPABILITIES.map(([title, items]) => block('h3', title) + `<ul>${items.map((i) => block('li', i)).join('')}</ul>`),
    block('p', YM_AVAILABILITY),
    block('h2', 'We know YM. We’ll help you move.'), block('p', YM_EXPERIENCE), ...YM_STEPS.map(([t, x]) => block('h3', t) + block('p', x)),
    block('h2', 'Book your iConnect demo. Plan your move.'), block('p', YM_INDEPENDENCE),
  ]);
}

export function salesPageHtml(partnership = null, bespoke = null) {
  const sections = [
    block('h1', 'One platform. A stronger member community.'), block('p', HERO_TEXT),
    `<p><a href="${SALES_ORIGIN}/signup">Start your free trial</a></p>`,
    block('h2', 'Built for member-led organisations'), `<ul>${AUDIENCES.map((a) => block('li', a)).join('')}</ul>`,
    block('h2', PLATFORM_HEADING), ...FUNCTIONS.map((o) => block('h3', o.title) + block('p', o.text)),
    block('h2', YM_BANNER.heading), block('p', YM_BANNER.text), `<p><a href="${SALES_ORIGIN}${YM_PATH}">${escape(YM_BANNER.button)}</a></p>`,
    block('h2', AIRE.heading), block('p', AIRE.text), ...AIRE.features.map(([t, x]) => block('h3', t) + block('p', x)),
    ...(partnership
      // With Signature published, the page shows its card here instead; it follows below.
      ? [block('h2', 'Get started your way.'), ...(bespoke ? [] : [block('h3', partnership.name), block('p', partnership.shortDescription),
        `<ul>${partnership.includedServices.map((s) => block('li', s)).join('')}</ul>`])]
      : [block('h2', 'Get started in three simple steps.'), ...STEPS.map((s) => block('h3', s.title) + block('p', s.text))]),
    ...(bespoke
      ? [block('h2', bespoke.name), block('p', `${bespoke.subtitle} ${bespoke.description}`),
        `<ul>${bespoke.benefits.map((b) => block('li', b)).join('')}</ul>`]
      : []),
    block('h2', 'Frequently asked questions'), ...[...faqs(null), ...partnershipFaqs(partnership)].map((f) => block('h3', f.q) + f.a.split('\n\n').map((p) => block('p', p)).join('')),
  ];
  return page({ title: SALES_TITLE, description: SALES_DESCRIPTION, url: `${SALES_ORIGIN}/` }, sections);
}

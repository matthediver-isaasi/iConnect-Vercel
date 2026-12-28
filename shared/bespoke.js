/** The Signature offering (called Bespoke in code and database) and its enquiry, shared by the sales page, platform admin and their APIs. */
import { EMAIL_PATTERN, MEMBER_COUNTS } from './launchWorkshop.js';

export const BESPOKE_PATH = '/iconnect/signature';
const OLD_PATHS = ['/saas/bespoke', '/iconnect/bespoke'];
export const SCOPE_NOTE = 'All deliverables and service arrangements are subject to an individually agreed project scope.';

const text = (value) => (typeof value === 'string' ? value.trim() : '');

export const offeringFromRow = (row) => ({
  published: row.published,
  name: row.name,
  subtitle: row.subtitle,
  priceHeading: row.price_heading,
  priceDescription: row.price_description,
  description: row.description,
  benefits: row.benefits || [],
  ctaText: row.cta_text,
  // Rows saved before the offering was renamed still hold an old address.
  ctaUrl: OLD_PATHS.includes(row.cta_url) ? BESPOKE_PATH : row.cta_url,
});

export const offeringToRow = (o) => ({
  published: o.published,
  name: o.name.trim(),
  subtitle: o.subtitle.trim(),
  price_heading: o.priceHeading.trim(),
  price_description: o.priceDescription.trim(),
  description: o.description.trim(),
  benefits: o.benefits.map((b) => b.trim()),
  cta_text: o.ctaText.trim(),
  cta_url: o.ctaUrl.trim(),
});

/** A page on this site, a secure web address or an email link. */
export const isDestination = (url) => /^(\/(?![\/\\])|https:\/\/|mailto:)\S*$/i.test(url);

const LIMITS = [['name', 'Offering name', 60], ['subtitle', 'Subtitle', 150], ['priceHeading', 'Pricing heading', 60],
  ['priceDescription', 'Pricing description', 150], ['description', 'Sales description', 600], ['ctaText', 'Button text', 60], ['ctaUrl', 'Button destination', 500]];

/** A message when the offering cannot be saved, otherwise ''. */
export function validateBespoke(offering) {
  if (typeof offering.published !== 'boolean') return 'Choose published or unpublished';
  for (const [key, label, max] of LIMITS) {
    if (typeof offering[key] !== 'string' || offering[key].length > max) return `${label} must be ${max} characters or fewer`;
  }
  const { benefits } = offering;
  if (!Array.isArray(benefits) || benefits.length > 12 || benefits.some((b) => !text(b) || b.length > 150)) {
    return 'List up to 12 benefits, each between 1 and 150 characters';
  }
  if (text(offering.ctaUrl) && !isDestination(text(offering.ctaUrl))) return 'The button destination must start with /, https:// or mailto:';
  if (!offering.published) return '';
  const missing = LIMITS.filter(([key]) => !text(offering[key])).map(([, label]) => label.toLowerCase());
  if (!benefits.length) missing.push('at least one benefit');
  return missing.length ? `Before publishing, add ${missing.join(', ')}` : '';
}

const FIELDS = [
  ['fullName', 'full_name', 'Full name', 120, true],
  ['jobTitle', 'job_title', 'Your role', 120],
  ['email', 'email', 'Work email', 200, true],
  ['organisationName', 'organisation_name', 'Organisation name', 200, true],
  ['telephone', 'telephone', 'Telephone', 40],
  ['website', 'website', 'Organisation website', 200],
  ['memberCount', 'member_count', 'Approximate member count', 40],
  ['currentSystem', 'current_system', 'Current system', 200],
  ['message', 'message', 'About your project', 3000, true],
];

/** The enquiry as stored, or the first thing wrong with each field. */
export function readEnquiry(body) {
  const values = {};
  const errors = {};
  for (const [key, column, label, max, required] of FIELDS) {
    const value = text(body?.[key]);
    if (required && !value) errors[key] = `${label} is required`;
    else if (value.length > max) errors[key] = `${label} must be ${max} characters or fewer`;
    values[column] = value;
  }
  values.email = values.email.toLowerCase();
  if (!errors.email && !EMAIL_PATTERN.test(values.email)) errors.email = 'Enter a valid email address';
  if (values.member_count && !MEMBER_COUNTS.includes(values.member_count)) errors.memberCount = 'Choose a member count range';
  return Object.keys(errors).length ? { errors } : { values };
}

/**
 * An organisation's own legal details, kept in tenant.settings.business_details.
 * Sales quotes print them and plan payment uses the name and address.
 */
import { COUNTRIES } from './countries.js';

export const DETAIL_FIELDS = [
  'registeredName', 'addressLine1', 'addressLine2', 'city', 'region', 'postcode', 'country',
  'companyNumber', 'vatNumber',
];
const MAX_LENGTH = 200;

/** Trimmed known fields, or `{ error }`. */
export function cleanDetails(input) {
  const details = {};
  for (const field of DETAIL_FIELDS) {
    const value = input?.[field];
    if (value != null && typeof value !== 'string') return { error: 'Details must be text.' };
    const text = (value || '').trim();
    if (text.length > MAX_LENGTH) return { error: `Each detail must be ${MAX_LENGTH} characters or fewer.` };
    if (text) details[field] = text;
  }
  if (details.country && !COUNTRIES.some((country) => country.code === details.country)) {
    return { error: 'Choose a country from the list.' };
  }
  return { details };
}

/** Enough to put on an invoice: a name and an address. Numbers depend on the organisation. */
export const hasDetails = (details) => Boolean(details?.registeredName && details.addressLine1 && details.country);

/** Lines for the foot of a document. Other saved text is kept as it is. */
export function detailLines(details) {
  if (!details || typeof details !== 'object') return [];
  const country = COUNTRIES.find((item) => item.code === details.country)?.name || details.country;
  const address = [details.addressLine1, details.addressLine2, details.city, details.region, details.postcode, country]
    .filter(Boolean).join(', ');
  const others = Object.entries(details)
    .filter(([key, value]) => !DETAIL_FIELDS.includes(key) && typeof value === 'string' && value.trim())
    .map(([, value]) => value);
  return [
    [details.registeredName, address].filter(Boolean).join(', '),
    [details.companyNumber && `Company number: ${details.companyNumber}`, details.vatNumber && `VAT/tax number: ${details.vatNumber}`]
      .filter(Boolean).join('  |  '),
    others.join('  |  '),
  ].filter(Boolean);
}

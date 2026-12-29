/** Launch Discovery Workshop rules shared by the booking page, platform admin and their APIs. */
export const WORKSHOP_PATH = '/iconnect/launch-workshop';

export const LOCATIONS = [
  { key: 'premises', label: 'At our premises', admin: 'At the customer’s premises' },
  { key: 'online', label: 'Online', admin: 'Online' },
  { key: 'venue', label: 'At a mutually agreed external venue', admin: 'At an agreed external venue' },
];
export const MEMBER_COUNTS = ['Under 250', '250 to 999', '1,000 to 4,999', '5,000 to 19,999', '20,000 or more'];
export const STATUSES = {
  pending_review: 'Pending review',
  awaiting_customer: 'Awaiting customer response',
  confirmed: 'Confirmed',
  completed: 'Completed',
  declined: 'Declined',
  cancelled: 'Cancelled',
};
export const OPEN_STATUSES = ['pending_review', 'awaiting_customer', 'confirmed'];
// One free workshop each: a declined or cancelled request can be made again.
export const BOOKED_STATUSES = [...OPEN_STATUSES, 'completed'];

export const venueNotice = (percent) => `The workshop itself is complimentary. If we meet at an agreed external venue, you will be responsible for ${percent}% of the meeting space cost, agreed with you in advance.`;

export const pounds = (minor) => new Intl.NumberFormat('en-GB', {
  style: 'currency', currency: 'GBP', minimumFractionDigits: minor % 100 ? 2 : 0,
}).format(minor / 100);

export const cancellationNotice = (days, feeMinor) =>
  `If a confirmed workshop is cancelled less than ${days} days before it starts, we reserve the right to charge ${pounds(feeMinor)} plus VAT.`;

/** The terms as a visitor reads and accepts them. */
export const renderTerms = (terms, { venueShare, noticeDays, feeMinor }) => String(terms || '')
  .replaceAll('{{venue_share}}', String(venueShare))
  .replaceAll('{{cancellation_days}}', String(noticeDays))
  .replaceAll('{{cancellation_fee}}', pounds(feeMinor));

/** "## " starts a heading; blank lines separate paragraphs. */
export const termsBlocks = (text) => String(text || '').split(/\n/).map((line) => line.trim()).filter(Boolean)
  .map((line) => (line.startsWith('## ') ? { heading: line.slice(3) } : { text: line }));

/** A date such as 2027-01-19 written out, without any time-zone shift. */
export const longDate = (day) => new Intl.DateTimeFormat('en-GB', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
}).format(new Date(`${String(day).slice(0, 10)}T12:00:00Z`)).replace(',', '');

/** One day, or both ends of a longer event. */
export const dateRange = (start, end) => (!end || end === start ? longDate(start) : `${longDate(start)} to ${longDate(end)}`);

/** Every day from start to end inclusive. */
export function daysBetween(start, end = start) {
  const days = [];
  for (let at = Date.parse(`${start}T12:00:00Z`); days.length < 62 && at <= Date.parse(`${end}T12:00:00Z`); at += 86_400_000) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

/** A UK wall-clock value such as 2027-01-19T09:30:00. */
export const longDateTime = (value) => `${longDate(value)} at ${String(value).slice(11, 16)}`;

export const durationLabel = (halfDays) => (!halfDays ? 'To be agreed'
  : halfDays === 1 ? 'Half a day' : `${halfDays / 2} day${halfDays === 2 ? '' : 's'}`);

export const EMAIL_PATTERN = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

const FIELDS = [
  ['fullName', 'full_name', 'Full name', 120, true],
  ['jobTitle', 'job_title', 'Your role', 120, true],
  ['email', 'email', 'Work email', 200, true],
  ['organisationName', 'organisation_name', 'Organisation name', 200, true],
  ['telephone', 'telephone', 'Telephone', 40],
  ['website', 'website', 'Organisation website', 200],
  ['currentSystem', 'current_system', 'Current system', 200],
  ['town', 'town', 'Town or postcode', 120],
  ['objectives', 'objectives', 'What you would like to achieve', 3000],
];

/** `{ errors }` by form field, or `{ values }` named as the database stores them. */
export function readRequest(body = {}) {
  const errors = {};
  const values = {};
  for (const [key, column, label, max, required] of FIELDS) {
    const value = typeof body[key] === 'string' ? body[key].trim() : '';
    if (required && !value) errors[key] = `${label} is required`;
    else if (value.length > max) errors[key] = `${label} must be ${max} characters or fewer`;
    values[column] = value;
  }
  if (!errors.email && !EMAIL_PATTERN.test(values.email)) errors.email = 'Enter a valid email address';
  values.email = values.email.toLowerCase();
  values.member_count = MEMBER_COUNTS.includes(body.memberCount) ? body.memberCount : '';
  values.location = body.location;
  if (!LOCATIONS.some((l) => l.key === body.location)) errors.location = 'Choose where you would prefer to meet';
  const day = body.preferredDate || '';
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) errors.preferredDate = 'Choose a date from the calendar';
  values.preferred_date = day;
  if (body.acceptTerms !== true) errors.acceptTerms = 'Please accept the terms and conditions';
  return Object.keys(errors).length ? { errors } : { values };
}

export const settingsFromRow = (row) => ({
  title: row.title,
  description: row.description,
  terms: row.terms,
  noticeDays: row.cancellation_notice_days,
  feeMinor: Number(row.cancellation_fee_minor),
  venueShare: row.venue_share_percent,
  notificationEmails: row.notification_emails || [],
  contactEmail: row.contact_email,
  privacyUrl: row.privacy_url,
  holdDays: row.hold_days,
  minNoticeDays: row.min_notice_days,
  capacity: row.capacity,
  defaultPlan: row.default_plan_code || '',
  revision: row.revision,
});

const between = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/** A message when the settings cannot be saved, otherwise ''. */
export function validateSettings(s) {
  const text = (value, max) => typeof value === 'string' && value.trim() && value.length <= max;
  if (!text(s.title, 150)) return 'Add a title of 150 characters or fewer';
  if (!text(s.description, 2000)) return 'Add a description of 2,000 characters or fewer';
  if (!text(s.terms, 20000)) return 'Add the terms and conditions';
  if (!between(s.noticeDays, 0, 365)) return 'The cancellation notice must be 0 to 365 days';
  if (!between(s.feeMinor, 0, 100_000_000)) return 'Enter a cancellation charge of zero or more';
  if (!between(s.venueShare, 0, 100)) return 'The venue contribution must be a whole percentage from 0 to 100';
  if (!Array.isArray(s.notificationEmails) || s.notificationEmails.length > 20
    || s.notificationEmails.some((e) => !EMAIL_PATTERN.test(e))) return 'Check the notification email addresses (20 at most)';
  if (!EMAIL_PATTERN.test(s.contactEmail || '')) return 'Enter a contact email address';
  if (typeof s.privacyUrl !== 'string' || (s.privacyUrl && !/^https:\/\/\S+$/.test(s.privacyUrl.trim()))) return 'The privacy notice link must start with https://';
  if (!between(s.holdDays, 0, 90)) return 'The hold period must be 0 to 90 days';
  if (!between(s.minNoticeDays, 0, 365)) return 'The advance booking notice must be 0 to 365 days';
  if (!between(s.capacity, 1, 20)) return 'Team capacity must be 1 to 20 workshops at once';
  if (!['', 'starter', 'growth', 'enterprise'].includes(s.defaultPlan ?? '')) return 'Choose the plan shown when none is chosen';
  return '';
}

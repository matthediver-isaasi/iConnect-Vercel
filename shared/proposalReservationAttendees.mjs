// Shared rules for staff adding named attendees to places reserved by a Sales proposal.
export const MAX_ATTENDEES_PER_REQUEST = 50;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const normalizeEmail = value => (typeof value === 'string' ? value.trim().toLowerCase() : '');
export const normalizeName = value => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '');
export const nameKey = (first, last) => `${normalizeName(first)}|${normalizeName(last)}`;

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Trimmed attendee details in the shape stored on the registration. */
export function cleanAttendee(row = {}) {
  return {
    first_name: text(row.first_name, 200), last_name: text(row.last_name, 200),
    email: normalizeEmail(row.email).slice(0, 254), job_title: text(row.job_title, 200),
    organization: text(row.organization, 200), phone: text(row.phone, 100),
  };
}

/** Field problems for one row. A completely blank row is ignored by callers. */
export function attendeeFieldErrors(row, { requireJobTitle = false } = {}) {
  const errors = [];
  if (!text(row.first_name, 201)) errors.push('Enter a first name');
  if (!text(row.last_name, 201)) errors.push('Enter a last name');
  if (!EMAIL.test(normalizeEmail(row.email))) errors.push('Enter a valid email');
  if (requireJobTitle && !text(row.job_title, 201)) errors.push('Enter a job title');
  return errors;
}

export const isBlankAttendee = row => !['first_name', 'last_name', 'email', 'job_title', 'organization', 'phone']
  .some(key => typeof row?.[key] === 'string' && row[key].trim());

/**
 * Duplicate findings for each row, against the list itself and against what
 * the event already holds. `blocking` prevents saving; `warnings` need an
 * explicit confirmation (same name, different email) or are informational.
 */
export function attendeeDuplicateFindings(rows, existing = {}) {
  const registrations = existing.registrations || [];
  const invitations = existing.invitations || [];
  const drafts = existing.drafts || [];
  const emailCounts = new Map();
  const nameCounts = new Map();
  for (const row of rows) {
    const email = normalizeEmail(row.email);
    if (email) emailCounts.set(email, (emailCounts.get(email) || 0) + 1);
    const key = nameKey(row.first_name, row.last_name);
    if (key !== '|') nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
  }
  return rows.map(row => {
    const email = normalizeEmail(row.email);
    const key = nameKey(row.first_name, row.last_name);
    const blocking = [];
    const warnings = [];
    if (email && emailCounts.get(email) > 1) blocking.push({ code: 'duplicate_in_list', message: 'This email appears more than once in this list' });
    const registered = email && registrations.find(item => normalizeEmail(item.email) === email);
    if (registered) {
      blocking.push({ code: 'already_registered', message: `Already registered for this event as ${registered.name || registered.email}${registered.ticket ? ` (${registered.ticket})` : ''}` });
    }
    const invited = email && invitations.find(item => normalizeEmail(item.email) === email);
    if (invited) blocking.push({ code: 'invited', message: 'Already has an open registration invitation for this event' });
    if (key !== '|' && nameCounts.get(key) > 1 && !(email && emailCounts.get(email) > 1)) {
      warnings.push({ code: 'name_in_list', message: 'The same name appears more than once in this list' });
    }
    const sameName = key !== '|' && !registered && registrations.find(item => nameKey(item.first_name, item.last_name) === key
      && normalizeEmail(item.email) !== email);
    if (sameName) {
      warnings.push({ code: 'name_match', confirm: true,
        message: `Someone with this name is already registered (${sameName.email || 'no email'})` });
    }
    const draft = email && drafts.find(item => normalizeEmail(item.email) === email);
    if (draft) warnings.push({ code: 'purchaser_draft', message: 'The booking organisation has started entering this person on their own registration page' });
    return { blocking, warnings };
  });
}

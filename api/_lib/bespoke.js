/** The Bespoke offering and its enquiries. Enquiry only: nothing here bills anyone or changes a tenant. */
import { createHash, randomUUID } from 'node:crypto';
import { offeringFromRow, offeringToRow, readEnquiry, validateBespoke } from '../../shared/bespoke.js';
import { readDemoRequest, YM_SOURCE } from '../../shared/ymMigration.js';
import { ENQUIRY_EMAIL } from '../../shared/salesSite.js';

const NOT_INSTALLED = new Set(['42P01', 'PGRST205']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class BespokeError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function check({ data, error }) {
  if (!error) return data;
  if (NOT_INSTALLED.has(error.code)) throw new BespokeError('The Signature database update has not been installed yet.', 503);
  throw error;
}

const readRow = async (db) => check(await db.from('bespoke_offering').select('*').eq('id', true).maybeSingle());

/** What visitors may see, or null. A failure here must never take the pricing feed with it. */
export async function loadPublicBespoke(db) {
  try {
    const row = await readRow(db);
    if (!row?.published) return null;
    const offering = offeringFromRow(row);
    if (validateBespoke(offering)) return null;
    const { published, ...visible } = offering;
    return visible;
  } catch (error) {
    if (error.status !== 503) console.error('[bespoke]', error.message);
    return null;
  }
}

/** For platform admin: the draft or published wording and the latest enquiries. */
export async function loadAdminBespoke(db) {
  try {
    const row = await readRow(db);
    if (!row) return { installed: false };
    const enquiries = check(await db.from('bespoke_enquiry')
      .select('id, reference, full_name, job_title, email, organisation_name, telephone, website, member_count, current_system, message, created_at')
      .order('created_at', { ascending: false }).limit(50));
    return { installed: true, offering: { ...offeringFromRow(row), revision: row.revision }, enquiries: enquiries || [] };
  } catch (error) {
    if (error.status !== 503) console.error('[bespoke]', error.message);
    return { installed: false, unreadable: error.status !== 503 };
  }
}

export async function saveBespoke(db, body, { by }) {
  const offering = body.offering || {};
  const problem = validateBespoke(offering);
  if (problem) throw new BespokeError(problem);
  if (!Number.isInteger(body.revision)) throw new BespokeError('Reload and try again.');
  const saved = check(await db.from('bespoke_offering')
    .update({ ...offeringToRow(offering), revision: body.revision + 1, updated_by_email: by, updated_at: new Date().toISOString() })
    .eq('id', true).eq('revision', body.revision).select('id'));
  if (!saved?.length) throw new BespokeError('Someone else changed this. Reload the page and try again.', 409);
}

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const paragraphs = (...lines) => lines.filter(Boolean).map((line) => `<p>${escape(line)}</p>`).join('');

// System mail: from the platform's own address, never a tenant's.
const send = async (email, message) => {
  try {
    await email({ ...message, systemEmail: true, skipFooter: true, disableTracking: true, resolveTransactionalPreferences: false });
  } catch (error) {
    console.error('[bespoke] email failed:', error.message);
  }
};

/** The workshop team handles these too, so its notification list is used. */
async function recipients(db) {
  const { data } = await db.from('launch_workshop_settings').select('notification_emails, contact_email').eq('id', true).maybeSingle();
  const contact = data?.contact_email || ENQUIRY_EMAIL;
  return { contact, team: data?.notification_emails?.length ? data.notification_emails : [contact] };
}

// Shared by both enquiry forms: retry safety, rate limits and storage.
async function store(db, values, body, { ip, salt, now, prefix }) {
  // A retry of the same submission is not a second enquiry.
  const replay = check(await db.from('bespoke_enquiry').select('reference').eq('submission_key', body.submissionKey).limit(1));
  if (replay?.length) return { reference: replay[0].reference, replay: true };

  const ipHash = ip ? createHash('sha256').update(`${salt}:${ip}`).digest('hex') : null;
  const recent = async (column, value, ms, max) => {
    const rows = check(await db.from('bespoke_enquiry').select('id').eq(column, value)
      .gt('created_at', new Date(now() - ms).toISOString()).limit(max));
    if ((rows || []).length >= max) throw new BespokeError('Too many enquiries. Please try again later.', 429);
  };
  if (ipHash) await recent('ip_hash', ipHash, 3_600_000, 5);
  await recent('email', values.email, 86_400_000, 3);

  const reference = `${prefix}-${randomUUID().slice(0, 8).toUpperCase()}`;
  check(await db.from('bespoke_enquiry').insert({ ...values, reference, submission_key: body.submissionKey, ip_hash: ipHash }));
  return { reference };
}

// A hidden field that people never see; only scripts fill it in.
function readForm(read, body) {
  if (body.company_url) throw new BespokeError('Your enquiry could not be sent.');
  const { values, errors } = read(body);
  if (errors) throw Object.assign(new BespokeError(Object.values(errors)[0]), { errors });
  if (!UUID.test(body.submissionKey || '')) throw new BespokeError('Reload the page and try again.');
  return values;
}

const DEMO_SOURCES = {
  yourmembership: { label: YM_SOURCE, prefix: 'YM', system: 'YourMembership' },
  'case-studies': { label: 'Case studies', prefix: 'CS', system: '' },
};

/**
 * A demo request from the migration or case studies pages. It is kept with the
 * Signature enquiries, its source marked by the reference prefix and first line.
 * It creates no workspace and confirms no appointment.
 */
export async function submitDemoRequest(db, body, { ip, email, salt = '', now = () => Date.now() }) {
  const source = DEMO_SOURCES[body.source] || DEMO_SOURCES.yourmembership;
  const { renewal_date: renewal, message, ...contactFields } = readForm(readDemoRequest, body);
  const about = [`Source: ${source.label}`, renewal && `Renewal date: ${renewal}`, message].filter(Boolean).join('\n');
  const saved = await store(db, { ...contactFields, message: about, current_system: source.system, job_title: '', website: '', member_count: '' },
    body, { ip, salt, now, prefix: source.prefix });
  if (saved.replay) return { reference: saved.reference };
  const { reference } = saved;

  const { contact, team } = await recipients(db);
  await send(email, {
    to: contactFields.email,
    replyTo: contact,
    subject: "We've received your iConnect demo request",
    html: paragraphs(
      'Thank you for asking to see iConnect.',
      'Our team will be in touch to arrange a suitable time. No appointment has been booked yet.',
      `Your reference: ${reference}`,
    ),
  });
  for (const to of team) {
    await send(email, {
      to,
      replyTo: contactFields.email,
      subject: `New demo request (${source.label}): ${contactFields.organisation_name}`.replace(/[\r\n]+/g, ' '),
      html: paragraphs(
        `Source: ${source.label}`,
        `Organisation: ${contactFields.organisation_name}`,
        `Name: ${contactFields.full_name}`,
        `Email: ${contactFields.email}`,
        contactFields.telephone && `Telephone: ${contactFields.telephone}`,
        renewal && `Renewal date: ${renewal}`,
        message && `Frustrations or objectives: ${message}`,
        `Reference: ${reference}`,
      ),
    });
  }
  return { reference };
}

export async function submitBespokeEnquiry(db, body, { ip, email, salt = '', now = () => Date.now() }) {
  const values = readForm(readEnquiry, body);
  const offering = await loadPublicBespoke(db);
  if (!offering) throw new BespokeError('Enquiries are not open at the moment.', 404);

  const saved = await store(db, values, body, { ip, salt, now, prefix: 'BE' });
  if (saved.replay) return { reference: saved.reference };
  const { reference } = saved;

  const { contact, team } = await recipients(db);
  await send(email, {
    to: values.email,
    replyTo: contact,
    subject: `We've received your iConnect ${offering.name} enquiry`,
    html: paragraphs(
      'Thank you for telling us about your project.',
      'Our team will be in touch to discuss your requirements.',
      `Your reference: ${reference}`,
    ),
  });
  for (const to of team) {
    await send(email, {
      to,
      replyTo: values.email,
      subject: `New ${offering.name} enquiry: ${values.organisation_name}`.replace(/[\r\n]+/g, ' '),
      html: paragraphs(
        `Interest: ${offering.name}`,
        `Organisation: ${values.organisation_name}`,
        `Name: ${values.full_name}${values.job_title ? `, ${values.job_title}` : ''}`,
        `Email: ${values.email}`,
        values.telephone && `Telephone: ${values.telephone}`,
        values.website && `Website: ${values.website}`,
        values.member_count && `Members: ${values.member_count}`,
        values.current_system && `Current system: ${values.current_system}`,
        `About the project: ${values.message}`,
        `Reference: ${reference}`,
      ),
    });
  }
  return { reference };
}

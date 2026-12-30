/**
 * The one answer to "is this sample content?", used by every outbound path.
 *
 * A sample record never causes an email, notification, payment request,
 * recurring instruction, accounting, CRM or meeting-provider transaction.
 * Real people keep receiving their own messages.
 *
 * Callers pass their own database: this module reaches none itself, so it is
 * safe inside read-only preview code.
 */
/**
 * The shape of a seeded sample address: a domain reserved for examples, so it
 * can never receive mail. Workspaces seeded earlier hold the tagged form.
 */
export const SEEDED_SAMPLE_ADDRESS = /(@sample\.example\.com|\+[0-9a-f]{8}@example\.invalid)$/i;
export const sampleAddress = (localPart) => `${localPart}@sample.example.com`;

/** Tables that carry an is_sample column; everything else uses the register. */
export const SAMPLE_FLAG_TABLES = new Set([
  'member', 'organization', 'event', 'blog_post', 'resource', 'fundraising_campaign', 'iedit_page',
]);

export const SAMPLE_REGISTER = 'sample_register';

// This installation may simply not have the table or column yet.
export const ABSENT = new Set(['42P01', '42703', 'PGRST204', 'PGRST205']);

export class SampleRecordError extends Error {
  constructor(action = 'sent or charged') {
    super(`This is sample content, so nothing was ${action}.`);
    this.name = 'SampleRecordError';
    this.code = 'SAMPLE_RECORD';
    this.status = 409;
    this.statusCode = 409;
  }
}

export async function isSampleRecord(db, table, id) {
  // An RPC-only client has no tables to mark.
  if (typeof db?.from !== 'function' || !table || !id) return false;
  const flagged = SAMPLE_FLAG_TABLES.has(table);
  const query = flagged
    ? db.from(table).select('is_sample').eq('id', id)
    : db.from(SAMPLE_REGISTER).select('ref').eq('kind', 'record').eq('source', table).eq('ref', String(id));
  const { data, error } = await query.maybeSingle();
  if (error) {
    if (ABSENT.has(error.code)) return false;
    throw new Error(`Sample content check failed: ${error.message}`);
  }
  const row = Array.isArray(data) ? data[0] : data;
  return flagged ? row?.is_sample === true : !!row;
}

/** True when any of the records a transaction is about is sample content. */
export async function isSampleSubject(db, { memberId, organizationId, eventId, complexEventId } = {}) {
  const checks = [['member', memberId], ['organization', organizationId], ['event', eventId],
    ['complex_event', complexEventId || eventId]];
  for (const [table, id] of checks) {
    if (id && await isSampleRecord(db, table, id)) return true;
  }
  return false;
}

export async function assertNotSample(db, subject, action) {
  if (await isSampleSubject(db, subject)) throw new SampleRecordError(action);
}

/** Ids from `rows` minus the sample ones; for schedulers that already hold ids. */
export async function sampleIdsAmong(db, table, ids) {
  const found = new Set();
  const list = [...new Set((ids || []).filter(Boolean))];
  if (!db || !list.length) return found;
  for (let i = 0; i < list.length; i += 200) {
    const { data, error } = await db.from(table).select('id').eq('is_sample', true).in('id', list.slice(i, i + 200));
    if (error) {
      if (ABSENT.has(error.code)) return found;
      throw new Error(`Sample content check failed: ${error.message}`);
    }
    for (const row of data || []) found.add(row.id);
  }
  return found;
}

const addressOf = (value) => String(value || '').match(/[^\s<>,;"']+@[^\s<>,;"']+/)?.[0]?.toLowerCase() || '';
const splitList = (value) => (Array.isArray(value) ? value : String(value || '').split(/,(?![^<]*>)/))
  .map((item) => String(item).trim()).filter(Boolean);
const likeLiteral = (value) => value.replace(/[\\%_]/g, '\\$&');

async function rows(query) {
  const { data, error } = await query;
  if (error) {
    if (ABSENT.has(error.code)) return [];
    throw new Error(error.message);
  }
  return data || [];
}

/**
 * Lower-cased addresses that belong only to sample records. An address a real
 * member also uses is theirs, and is never blocked.
 */
export async function sampleAddresses(db, tenantId, values) {
  const wanted = [...new Set((values || []).map(addressOf).filter(Boolean))];
  const blocked = new Set(wanted.filter((email) => SEEDED_SAMPLE_ADDRESS.test(email)));
  const rest = wanted.filter((email) => !blocked.has(email));
  if (!db || !rest.length) return blocked;
  try {
    const sampled = (table, columns) => {
      const query = db.from(table).select(columns).eq('is_sample', true);
      return tenantId ? query.eq('tenant_id', tenantId) : query.in(columns, rest);
    };
    const identities = new Set([
      ...await rows(sampled('member', 'email')),
      ...await rows(sampled('organization', 'email')),
      ...await rows(sampled('organization', 'invoicing_email')),
    ].flatMap((row) => Object.values(row).map(addressOf)));
    for (const email of rest.filter((address) => identities.has(address))) {
      let query = db.from('member').select('email, is_sample').ilike('email', likeLiteral(email));
      if (tenantId) query = query.eq('tenant_id', tenantId);
      if (!(await rows(query.limit(50))).some((row) => row.is_sample !== true)) blocked.add(email);
    }
  } catch (error) {
    // Never hold back real people's mail because this lookup failed; seeded
    // addresses are recognised by shape and stay blocked above.
    console.warn('[sampleGuard] sample recipient lookup failed:', error.message);
  }
  return blocked;
}

/**
 * Drop sample recipients from an envelope. `suppressed` means nobody real is
 * left to send to.
 */
export async function withoutSampleRecipients(db, tenantId, { to, cc, bcc }) {
  const blocked = await sampleAddresses(db, tenantId, [...splitList(to), ...splitList(cc), ...splitList(bcc)]);
  if (!blocked.size) return { to, cc, bcc, suppressed: false, removed: 0 };
  const keep = (value) => {
    if (!value) return value;
    const list = splitList(value).filter((item) => !blocked.has(addressOf(item)));
    return list.length ? list : undefined;
  };
  let next = { to: keep(to), cc: keep(cc), bcc: keep(bcc) };
  // A real person copied on a message to a sample record still gets nothing:
  // the message is about the sample record.
  return { ...next, suppressed: !next.to, removed: blocked.size };
}

export const SAMPLE_SUPPRESSED = Object.freeze({
  success: false, suppressed: true, sample: true, notSubmitted: true,
  code: 'SAMPLE_RECORD', error: 'Sample content: nothing was sent',
});

/** A seeded sample address, recognised without a lookup. */
export const isSeededSampleAddress = (value) => SEEDED_SAMPLE_ADDRESS.test(addressOf(value));

/**
 * Stop an accounting contact that is a sample record. Records are matched by id
 * or address; a name alone only when no genuine record has it too.
 */
export async function assertNotSampleContact(db, tenantId, { name, email, organizationId } = {}) {
  const blocked = () => { throw new SampleRecordError('sent to accounting'); };
  if (isSeededSampleAddress(email)) blocked();
  if (!db || !tenantId) return;
  let sample = false;
  try {
    if (organizationId && await isSampleRecord(db, 'organization', organizationId)) sample = true;
    else if (email && (await sampleAddresses(db, tenantId, [email])).size) sample = true;
    else if (name) sample = await isSampleOnlyName(db, tenantId, String(name).trim().toLowerCase());
  } catch (error) {
    // Seeded contacts are still caught by their address above.
    console.warn('[sampleGuard] sample contact lookup failed:', error.message);
  }
  if (sample) blocked();
}

async function isSampleOnlyName(db, tenantId, wanted) {
  const sampled = (table, columns) => rows(db.from(table).select(columns).eq('tenant_id', tenantId).eq('is_sample', true));
  const organisations = await sampled('organization', 'name');
  if (organisations.some((row) => row.name?.trim().toLowerCase() === wanted)) {
    const same = await rows(db.from('organization').select('name, is_sample').eq('tenant_id', tenantId)
      .ilike('name', likeLiteral(wanted)).limit(50));
    return !same.some((row) => row.is_sample !== true);
  }
  const fullName = (row) => `${row.first_name || ''} ${row.last_name || ''}`.trim().toLowerCase();
  const member = (await sampled('member', 'first_name, last_name')).find((row) => fullName(row) === wanted);
  if (!member) return false;
  const same = await rows(db.from('member').select('first_name, last_name, is_sample').eq('tenant_id', tenantId)
    .ilike('first_name', likeLiteral(member.first_name || '')).ilike('last_name', likeLiteral(member.last_name || '')).limit(50));
  return !same.some((row) => row.is_sample !== true);
}

/**
 * Whether a workflow's record is sample content. A member or organisation is
 * judged on itself: a real member of a sample organisation is still real.
 */
export async function isSampleWorkflowSubject(db, entityType, entityId, data = {}) {
  if (data?.is_sample === true) return true;
  if (SAMPLE_FLAG_TABLES.has(entityType)) return isSampleRecord(db, entityType, entityId);
  if (entityType === 'complex_event') return isSampleRecord(db, 'complex_event', entityId);
  if (data?.event_id && await isSampleSubject(db, { eventId: data.event_id })) return true;
  const memberId = data?.member_id || data?.created_member_id;
  if (memberId) return isSampleRecord(db, 'member', memberId);
  return isSampleSubject(db, { organizationId: data?.organization_id });
}

/** The billing owner of a membership transaction: the member, else the organisation. */
export async function isSampleOwner(db, { memberId, organizationId } = {}) {
  return memberId ? isSampleRecord(db, 'member', memberId)
    : isSampleRecord(db, 'organization', organizationId);
}

export async function assertNotSampleOwner(db, owner, action = 'charged') {
  if (await isSampleOwner(db, owner)) throw new SampleRecordError(action);
}

/** Whether a Zoom webinar or meeting row belongs to a sample event. */
export async function isSampleZoomSession(db, tenantId, column, id) {
  if (!db || !tenantId || !id) return false;
  try {
    return (await rows(db.from('event').select('id').eq('tenant_id', tenantId).eq(column, id)
      .eq('is_sample', true).limit(1))).length > 0;
  } catch (error) {
    console.warn('[sampleGuard] sample event lookup failed:', error.message);
    return false;
  }
}

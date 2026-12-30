import assert from 'node:assert/strict';
import test from 'node:test';
import { removeSampleContent, listSampleContent, SAMPLE_TYPES } from './sampleContent.js';
import { registerSamples, setSampleKept } from './sampleRegister.js';
import { isSampleWorkflowSubject, sampleAddresses, assertNotSampleContact } from './sampleGuard.js';
import { sendEmail } from './emailService.js';

const TENANT = 't1';
const OTHER = 't2';

/** In-memory stand-in for the parts of the query builder this code uses. */
function fakeDb(tables, { missing = [], unreadable = [], files = [] } = {}) {
  const log = { removedFiles: [] };
  const condition = (text) => {
    const [, column, operator, value] = text.match(/^([a-z_]+)\.(eq|is|not\.in)\.(.*)$/);
    if (operator === 'eq') return (row) => String(row[column]) === value;
    if (operator === 'is') return (row) => row[column] == null;
    const list = value.slice(1, -1).split(',');
    return (row) => row[column] != null && !list.includes(String(row[column]));
  };
  const from = (table) => {
    const filters = [];
    let action = 'select', payload, options, window = [0, 999], one = false;
    const run = () => {
      if (missing.includes(table)) return { data: null, error: { code: 'PGRST205', message: `no table ${table}` } };
      if (unreadable.includes(table)) return { data: null, error: { code: '42501', message: 'permission denied' } };
      const rows = tables[table] ||= [];
      if (action === 'upsert') {
        for (const item of payload) {
          const keys = options.onConflict.split(',');
          if (!rows.some((row) => keys.every((key) => row[key] === item[key]))) rows.push({ kept: false, ...item });
        }
        return { error: null };
      }
      const hits = rows.filter((row) => filters.every((filter) => filter(row)));
      if (action === 'delete') {
        tables[table] = rows.filter((row) => !hits.includes(row));
        return { count: hits.length, error: null };
      }
      if (action === 'update') {
        hits.forEach((row) => Object.assign(row, payload));
        return { error: null };
      }
      const page = hits.slice(window[0], window[1] + 1);
      return { data: one ? page[0] || null : page, error: null };
    };
    const query = {
      select: () => query,
      order: () => query,
      eq: (column, value) => { filters.push((row) => row[column] === value); return query; },
      neq: (column, value) => { filters.push((row) => row[column] !== value); return query; },
      in: (column, values) => { filters.push((row) => values.includes(row[column])); return query; },
      ilike: (column, value) => { filters.push((row) => String(row[column]).toLowerCase() === value.replace(/\\/g, '')); return query; },
      not: (column, operator, value) => {
        filters.push(operator === 'is' ? (row) => row[column] != null : condition(`${column}.not.in.${value}`));
        return query;
      },
      or: (text) => {
        const parts = text.split(/,(?![^(]*\))/).map(condition);
        filters.push((row) => parts.some((part) => part(row)));
        return query;
      },
      range: (first, last) => { window = [first, last]; return query; },
      limit: (count) => { window = [0, count - 1]; return query; },
      single: () => { one = true; return query; },
      maybeSingle: () => { one = true; return query; },
      delete: () => { action = 'delete'; return query; },
      update: (values) => { action = 'update'; payload = values; return query; },
      upsert: (values, opts) => { action = 'upsert'; payload = values; options = opts; return query; },
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    };
    return query;
  };
  return {
    tables, log, from,
    rpc: async (_name, { p_table, p_column, p_ids }) => ({
      data: (tables[p_table] || []).map((row) => row[p_column]).filter((id) => p_ids.includes(id)), error: null,
    }),
    storage: { from: () => ({ remove: async (paths) => {
      if (files.includes('fail')) return { error: new Error('storage down') };
      log.removedFiles.push(...paths);
      return { error: null };
    } }) },
  };
}

const sample = (id, extra) => ({ id, tenant_id: TENANT, is_sample: true, ...extra });

function workspace(extra = {}) {
  return {
    tenant: [{ id: TENANT, onboarding_data: { persona: 'charity', sample_snapshot: {
      org: { name: 'Sample Org' }, m1: { first_name: 'Alex' }, ev: { title: 'Sample Event' },
    } } }],
    organization: [sample('org', { name: 'Sample Org' })],
    member: [sample('m1', { first_name: 'Alex', last_name: 'Sample', organization_id: 'org', email: 'alex.sample+0000abcd@example.invalid', job_title: null, mobile: null, biography: null,
      email_suffix: null, role_id: null, profile_photo_url: null })],
    event: [sample('ev', { title: 'Sample Event' })],
    ...extra,
  };
}
// The snapshot only carries the fields it lists, so tests stay small.

test('removal uses the register, clears telemetry and keeps another tenant untouched', async () => {
  const db = fakeDb(workspace({
    event_card_click: [{ id: 'c', event_id: 'ev' }],
    member_bookmark: [{ id: 'b', member_id: 'm1', tenant_id: TENANT }],
    member_group_assignment: [{ id: 'g', member_id: 'm1', tenant_id: TENANT, assignment_source: 'automatic' }],
  }));
  db.tables.event.push({ id: 'other', tenant_id: OTHER, is_sample: true, title: 'Other tenant' });
  await registerSamples(db, TENANT, { records: [{ table: 'event', id: 'ev' }, { table: 'member', id: 'm1' }] });
  const result = await removeSampleContent(TENANT, { db });
  assert.deepEqual(result.kept, []);
  assert.deepEqual({ event: result.removed.event, member: result.removed.member, organization: result.removed.organization },
    { event: 1, member: 1, organization: 1 });
  assert.deepEqual(db.tables.event.map((row) => row.id), ['other']);
  for (const table of ['event_card_click', 'member_bookmark', 'member_group_assignment', 'sample_register']) {
    assert.deepEqual(db.tables[table], [], table);
  }
  const again = await removeSampleContent(TENANT, { db });
  assert.equal(again.success, true);
  assert.deepEqual(again.kept, []);
});

test('genuine links keep the sample item and are reported, past the 1,000-row page', async () => {
  const bookings = Array.from({ length: 1200 }, (_, i) => ({ id: `b${i}`, tenant_id: TENANT, event_id: 'ev' }));
  bookings.push({ id: 'last', tenant_id: TENANT, event_id: 'ev2' });
  const db = fakeDb(workspace({ booking: bookings }));
  db.tables.event.push(sample('ev2', { title: 'Second' }));
  db.tables.tenant[0].onboarding_data.sample_snapshot.ev2 = { title: 'Second' };
  const result = await removeSampleContent(TENANT, { db });
  assert.deepEqual(result.kept.filter((item) => item.type === 'event').map((item) => [item.id, item.reason]), [
    ['ev', 'in use by your workspace data (booking)'],
    ['ev2', 'in use by your workspace data (booking)'],
  ]);
  assert.equal(db.tables.booking.length, 1201);
});

test('unreadable tables are checked through the function; CRM links and edits are kept', async () => {
  const db = fakeDb(workspace({ event_announcement: [{ id: 'a', event_id: 'ev' }] }), { unreadable: ['event_announcement'] });
  db.tables.organization[0].zoho_crm_id = 'z1';
  db.tables.member[0].first_name = 'Renamed';
  const result = await removeSampleContent(TENANT, { db });
  const reasons = Object.fromEntries(result.kept.map((item) => [item.type, item.reason]));
  assert.equal(reasons.event, 'in use by your workspace data (event announcement)');
  assert.equal(reasons.member, 'edited since it was created');
  assert.equal(reasons.organization, 'linked to a CRM record');
});

test('"Keep this" survives removal, and keeps the organisation a kept member belongs to', async () => {
  const db = fakeDb(workspace());
  assert.equal(await setSampleKept(db, TENANT, { table: 'member', id: 'm1', kept: true }), 'saved');
  assert.equal(await setSampleKept(db, OTHER, { table: 'member', id: 'm1', kept: true }), 'not_found');
  const listed = await listSampleContent(TENANT, { db });
  assert.equal(listed.items.find((item) => item.id === 'm1').kept, true);
  const result = await removeSampleContent(TENANT, { db });
  assert.deepEqual(result.kept.map((item) => [item.id, item.reason]), [
    ['m1', 'you chose to keep it'], ['org', 'in use by your workspace data (member)'],
  ]);
  assert.equal(db.tables.member[0].is_sample, true);
});

test('before the migration, flagged content is still removed and keeping is unavailable', async () => {
  const db = fakeDb(workspace(), { missing: ['sample_register'] });
  assert.equal((await listSampleContent(TENANT, { db })).keepAvailable, false);
  assert.equal(await setSampleKept(db, TENANT, { table: 'member', id: 'm1', kept: true }), 'unavailable');
  assert.equal(await registerSamples(db, TENANT, { records: [{ table: 'member', id: 'm1' }] }), false);
  assert.equal((await removeSampleContent(TENANT, { db })).removed.member, 1);
});

test('registered tables without a flag use their own rule, otherwise are kept and reported', async () => {
  const db = fakeDb(workspace({ event_agenda_item: [{ id: 'ag', tenant_id: TENANT, event_id: 'ev' }],
    mystery: [{ id: 'x', tenant_id: TENANT }] }));
  await registerSamples(db, TENANT, { records: [{ table: 'event_agenda_item', id: 'ag' }, { table: 'mystery', id: 'x' }] });
  let result = await removeSampleContent(TENANT, { db });
  assert.ok(result.kept.some((item) => item.type === 'mystery' && item.reason === 'cannot be removed automatically'));
  assert.ok(result.kept.some((item) => item.id === 'ev'), 'an agenda item without a rule blocks its event');

  SAMPLE_TYPES.event_agenda_item = { order: 1, blocking: [] };
  try {
    result = await removeSampleContent(TENANT, { db });
    assert.equal(result.removed.event_agenda_item, 1);
    assert.equal(result.removed.event, 1);
    assert.equal(db.tables.mystery.length, 1);
  } finally {
    delete SAMPLE_TYPES.event_agenda_item;
  }
});

test('seeded files are deleted only when nothing else uses them, and can be retried', async () => {
  const tables = workspace({ i_edit_page_element: [{ id: 'p', tenant_id: TENANT, content: { src: 'https://x/shared.png' } }] });
  const failing = fakeDb(tables, { files: ['fail'] });
  await registerSamples(failing, TENANT, { assets: [{ bucket: 'b', path: 'seed/own.png' }, { bucket: 'b', path: 'shared.png' }] });
  let result = await removeSampleContent(TENANT, { db: failing });
  assert.deepEqual(result.kept.map((item) => item.reason).sort(), ['also used by other content', 'could not be deleted yet; try again']);
  const db = fakeDb(failing.tables);
  result = await removeSampleContent(TENANT, { db });
  assert.equal(result.removed.file, 1);
  assert.deepEqual(db.log.removedFiles, ['seed/own.png']);
});

test('only addresses that belong solely to sample records are blocked', async () => {
  const db = fakeDb({
    member: [
      sample('s1', { email: 'Edited@real.test' }), sample('s2', { email: 'shared@real.test' }),
      { id: 'g', tenant_id: TENANT, is_sample: false, email: 'shared@real.test' },
    ],
    organization: [sample('o', { name: 'Sample Org', email: 'desk@real.test', invoicing_email: null })],
  });
  const blocked = await sampleAddresses(db, TENANT, [
    'Ann <edited@real.test>', 'shared@real.test', 'desk@real.test', 'jordan.example+0123abcd@example.invalid', 'fixture@example.invalid',
    'priya.aldercombe@sample.example.com',
  ]);
  assert.deepEqual([...blocked].sort(), ['desk@real.test', 'edited@real.test', 'jordan.example+0123abcd@example.invalid', 'priya.aldercombe@sample.example.com']);
  await assert.rejects(assertNotSampleContact(db, TENANT, { name: 'Sample Org' }), { code: 'SAMPLE_RECORD' });
  await assertNotSampleContact(db, TENANT, { name: 'Real Org', email: 'shared@real.test' });
});

test('workflows judge a member on itself, and other records by what they are about', async () => {
  const db = fakeDb({ member: [sample('s', {}), { id: 'g', tenant_id: TENANT, is_sample: false }], organization: [sample('o', {})], event: [sample('e', {})] });
  assert.equal(await isSampleWorkflowSubject(db, 'member', 's', {}), true);
  assert.equal(await isSampleWorkflowSubject(db, 'member', 'g', { organization_id: 'o' }), false);
  assert.equal(await isSampleWorkflowSubject(db, 'booking', 'b', { event_id: 'e', member_id: 'g' }), true);
  assert.equal(await isSampleWorkflowSubject(db, 'form_submission', 'f', { member_id: 'g' }), false);
});

test('the email sender drops sample recipients and still delivers to real ones', async () => {
  const sent = [];
  const sampleDb = fakeDb({ member: [sample('s', { email: 'sample@real.test' })], organization: [] });
  const dependencies = {
    client: { messages: { create: async (_domain, message) => { sent.push(message); return { id: 'id' }; } } },
    sampleDb, getTenantEmailConfig: async () => null, getEmailFooter: async () => null,
    resolveTransactionalPreferenceTokens: async (value) => value,
  };
  const suppressed = await sendEmail({ to: 'sample@real.test', cc: 'staff@real.test', subject: 's', html: 'h', tenantId: TENANT }, dependencies);
  assert.equal(suppressed.success, false);
  assert.equal(suppressed.sample, true);
  assert.equal(sent.length, 0);
  const delivered = await sendEmail({ to: ['person@real.test', 'sample@real.test'], subject: 's', html: 'h', tenantId: TENANT }, dependencies);
  assert.equal(delivered.success, true);
  assert.deepEqual(sent[0].to, ['person@real.test']);
});

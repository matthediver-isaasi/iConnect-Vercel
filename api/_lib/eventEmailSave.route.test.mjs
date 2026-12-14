import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fakeClient } from '../../tests/fixtures/training-reminders.mjs';

const bundled = await build({
  entryPoints: ['api/event-emails/[eventId].js'], bundle: true, write: false,
  platform: 'node', format: 'esm',
  plugins: [{
    name: 'isolated-services',
    setup(builder) {
      builder.onResolve({ filter: /\/(database|tenantContext|campaignEventSurvey|scheduleReminders|eventFollowUps)\.js$/ },
        args => ({ path: args.path, namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
        contents: `
          export const supabase = { from: (...args) => globalThis.__emailSaveFixture.from(...args) };
          export const getTenantContext = async () => ({ isAuthenticated: true, tenantId: 'fixture-tenant' });
          export const hasAdminAccess = async () => true;
          export const usesEventSurvey = () => false;
          export const resolveEventEmailSurvey = async () => {};
          export const scheduleReminderEmails = async () => globalThis.__emailSaveFixture.schedule('simple');
          export const scheduleComplexEventReminderEmails = async () => globalThis.__emailSaveFixture.schedule('complex');
          export const scheduleEventFollowUps = async () => globalThis.__emailSaveFixture.schedule('follow_up');
        `,
      }));
    },
  }],
});
const { default: handler } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

for (const complex of [false, true]) {
  for (const editType of ['booking_confirmation', 'reminder', 'follow_up']) {
    test(`${complex ? 'complex' : 'simple'} event: ${editType} edit schedules only matching queue`, async () => {
      const rows = [
        { id: 'c', email_type: 'booking_confirmation', body: 'Old', is_enabled: true, is_complex_event: complex },
        { id: 'r', email_type: 'reminder', body: 'Reminder', timing_type: '1_day_before', is_enabled: true, is_complex_event: complex },
        { id: 'f', email_type: 'follow_up', body: 'Follow-up', follow_up_scope: 'event',
          follow_up_delay: 1, follow_up_unit: 'hours', is_enabled: true, is_complex_event: complex },
      ];
      const calls = [];
      globalThis.__emailSaveFixture = {
        from(table) {
          if (table === 'event' || table === 'complex_event') {
            return {
              select() { return this; },
              eq() { return this; },
              async maybeSingle() {
                return { data: table === (complex ? 'complex_event' : 'event') ? { id: 'event' } : null, error: null };
              },
            };
          }
          assert.equal(table, 'event_email');
          let id, patch;
          return {
            select() { return this; },
            eq(key, value) { if (key === 'id') id = value; return this; },
            update(value) { patch = value; return this; },
            async single() { return { data: { ...rows.find(row => row.id === id), ...patch }, error: null }; },
            then(resolve) { return Promise.resolve({ data: rows, error: null }).then(resolve); },
          };
        },
        schedule(kind) {
          calls.push(kind);
          return { requeued: 12, bookingsScheduled: 12, bookingsConsidered: 12, preserved: 0, cancelled: 0, skipped: [], schedulingFailures: [], error: null };
        },
      };
      let status, result;
      const response = { status(value) { status = value; return this; }, json(value) { result = value; } };
      const emails = rows.map(row => ({ ...row, body: row.email_type === editType ? 'Updated' : row.body }));
      try {
        await handler({ method: 'PUT', query: { eventId: 'event' }, body: { emails, is_complex_event: complex } }, response);
        assert.equal(status, 200);
        assert.equal(result.savedEmails.length, 3);
        assert.equal(result.savedEmails.find(row => row.email_type === editType).body, 'Updated');
        const expectedCalls = editType === 'booking_confirmation'
          ? []
          : editType === 'follow_up'
            ? ['follow_up']
            : [complex ? 'complex' : 'simple'];
        assert.deepEqual(calls, expectedCalls);
        assert.equal(result.schedulerError, null);
        assert.equal(result.requeued, expectedCalls.length ? 12 : 0);
        assert.equal(result.bookingsScheduled, expectedCalls.length ? 12 : 0);
      } finally {
        delete globalThis.__emailSaveFixture;
      }
    });
  }
}

test('whole audience request validates before any deletion or partial write', async () => {
  for (const complex of [false, true]) {
    for (const ticket_audience of [{ mode: 'selected', ticket_ids: [] }, { mode: 'selected', ticket_ids: ['foreign'] },
      { mode: 'selected', ticket_ids: ['A', 'deleted'] }, { mode: 'selected', ticket_ids: 'A' }, { mode: 'bogus' }]) {
      const data = {
        [complex ? 'complex_event' : 'event']: [{ id: 'event', tenant_id: 'fixture-tenant',
          pricing_config: { ticket_classes: [{ id: 'A' }] } }],
        complex_event_ticket_class: [{ id: 'A', complex_event_id: 'event' }, { id: 'foreign', complex_event_id: 'other' }],
        event_email: [{ id: 'existing', event_id: 'event', body: 'Keep history' }],
      };
      const db = fakeClient(data);
      let writes = 0;
      globalThis.__emailSaveFixture = { from(table) {
        const query = db.from(table);
        for (const op of ['update', 'insert', 'delete']) query[op] = () => { writes++; throw new Error('Write before validation'); };
        return query;
      } };
      let status, body;
      try {
        await handler({ method: 'PUT', query: { eventId: 'event' }, body: { is_complex_event: complex,
          emails: [{ id: 'new-all', isNew: true, email_type: 'reminder' },
            { id: 'bad', isNew: true, email_type: 'booking_confirmation', ticket_audience }] } },
        { status(n) { status = n; return this; }, json(value) { body = value; } });
        assert.equal(status, 400, JSON.stringify(body));
        assert.equal(writes, 0);
        assert.equal(data.event_email[0].body, 'Keep history');
      } finally { delete globalThis.__emailSaveFixture; }
    }
  }
});

test('audiences persist on the actual owned event model without scheduling', async () => {
  for (const complex of [false, true]) {
    const data = {
      [complex ? 'complex_event' : 'event']: [{ id: 'event', tenant_id: 'fixture-tenant',
        pricing_config: { ticket_classes: [{ id: 'A' }] } }],
      complex_event_ticket_class: [{ id: 'A', complex_event_id: 'event' }],
      event_email: [{ id: 'existing', event_id: 'event', email_type: 'booking_confirmation' }],
    };
    const db = fakeClient(data);
    globalThis.__emailSaveFixture = db;
    let status;
    try {
      await handler({ method: 'PUT', query: { eventId: 'event' }, body: {
        emails: [{ ...data.event_email[0], ticket_audience: { mode: 'selected', ticket_ids: ['A'] } }],
      } }, { status(n) { status = n; return this; }, json() {} });
      assert.equal(status, 200);
      assert.equal(data.event_email[0].is_complex_event, complex);
      assert.deepEqual(data.event_email[0].ticket_audience, { mode: 'selected', ticket_ids: ['A'] });
    } finally { delete globalThis.__emailSaveFixture; }
  }
});

test('adding a new enabled follow-up auto-queues follow-ups without calling reminder scheduler', async () => {
  const existing = [{ id: 'c', event_id: 'event', email_type: 'booking_confirmation', body: 'Keep', is_enabled: true, is_complex_event: false }];
  const calls = [];
  globalThis.__emailSaveFixture = {
    from(table) {
      if (table === 'event' || table === 'complex_event') {
        return {
          select() { return this; },
          eq() { return this; },
          async maybeSingle() { return { data: table === 'event' ? { id: 'event' } : null, error: null }; },
        };
      }
      assert.equal(table, 'event_email');
      let patch, id, inserted;
      return {
        select() { return this; },
        eq(key, value) { if (key === 'id') id = value; return this; },
        update(value) { patch = value; return this; },
        insert(value) { inserted = { id: 'new-f', ...value }; return this; },
        async single() { return { data: inserted || { ...existing.find(r => r.id === id), ...patch }, error: null }; },
        then(resolve) { return Promise.resolve({ data: existing, error: null }).then(resolve); },
      };
    },
    schedule(kind) {
      calls.push(kind);
      return { requeued: 52, bookingsScheduled: 52, bookingsConsidered: 52, preserved: 0, cancelled: 0, skipped: [], schedulingFailures: [], error: null };
    },
  };
  let status, result;
  try {
    await handler({
      method: 'PUT',
      query: { eventId: 'event' },
      body: {
        is_complex_event: false,
        emails: [
          existing[0],
          { id: 'tmp-1', isNew: true, email_type: 'follow_up', is_enabled: true, follow_up_scope: 'event', follow_up_delay: 10, follow_up_unit: 'minutes', subject: 'Feedback', body: '{{event_survey_url}}' },
        ],
      },
    }, { status(n) { status = n; return this; }, json(v) { result = v; } });
    assert.equal(status, 200);
    assert.deepEqual(calls, ['follow_up']);
    assert.equal(result.requeued, 52);
    assert.equal(result.bookingsScheduled, 52);
  } finally {
    delete globalThis.__emailSaveFixture;
  }
});

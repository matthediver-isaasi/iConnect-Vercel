import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const ALLOWED_COLUMNS = {
  complex_event_ticket_class: new Set([
    'id', 'tenant_id', 'complex_event_id', 'name', 'price', 'is_free',
    'visibility_mode', 'role_ids', 'role_match_only', 'display_order',
  ]),
};

function createMockDb(tables) {
  let seq = 1;
  return {
    from(table) {
      if (!tables[table]) tables[table] = [];
      const state = { filters: [], orders: [], limit: null, range: null, action: 'select', payload: null, selectError: null };

      const execute = () => {
        if (state.selectError) return { data: null, error: state.selectError };
        const rows = tables[table];
        if (state.action === 'insert') {
          const items = (Array.isArray(state.payload) ? state.payload : [state.payload]).map((item) => ({
            id: item.id || `id-${seq++}`,
            ...item,
          }));
          rows.push(...items);
          return { data: items, error: null };
        }
        let out = rows.filter((row) => state.filters.every((f) => {
          const v = row[f.col];
          if (f.op === 'eq') return v === f.val;
          if (f.op === 'neq') return v !== f.val;
          if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(v);
          return true;
        }));
        if (state.orders.length > 0) {
          out = out.slice().sort((a, b) => {
            for (const o of state.orders) {
              const av = a[o.col];
              const bv = b[o.col];
              if (av === bv) continue;
              const cmp = typeof av === 'number' && typeof bv === 'number'
                ? av - bv
                : String(av ?? '').localeCompare(String(bv ?? ''));
              return o.ascending ? cmp : -cmp;
            }
            return 0;
          });
        }
        if (state.range) out = out.slice(state.range[0], state.range[1] + 1);
        if (state.limit != null) out = out.slice(0, state.limit);
        return { data: out, error: null };
      };

      const q = {
        select(cols) {
          const allowed = ALLOWED_COLUMNS[table];
          if (allowed && typeof cols === 'string' && cols.trim() !== '*') {
            for (const rawCol of cols.split(',')) {
              const col = rawCol.trim();
              if (col && !allowed.has(col)) {
                state.selectError = { code: '42703', message: `column ${table}.${col} does not exist` };
              }
            }
          }
          return q;
        },
        eq(col, val) { state.filters.push({ op: 'eq', col, val }); return q; },
        neq(col, val) { state.filters.push({ op: 'neq', col, val }); return q; },
        in(col, val) { state.filters.push({ op: 'in', col, val }); return q; },
        order(col, opts = {}) { state.orders.push({ col, ascending: opts.ascending !== false }); return q; },
        range(from, to) { state.range = [from, to]; return q; },
        limit(n) { state.limit = n; return q; },
        insert(payload) { state.action = 'insert'; state.payload = payload; return q; },
        async single() {
          const r = execute();
          if (r.error) return r;
          if (!r.data[0]) return { data: null, error: { code: 'PGRST116', message: 'Not found' } };
          return { data: r.data[0], error: null };
        },
        async maybeSingle() {
          const r = execute();
          return r.error ? r : { data: r.data[0] || null, error: null };
        },
        then(resolve, reject) { return Promise.resolve(execute()).then(resolve, reject); },
      };
      return q;
    },
  };
}

async function loadHandler(db) {
  globalThis.__adminImportDb = db;
  const stubs = {
    '@supabase/supabase-js': 'export const createClient = () => globalThis.__adminImportDb;',
    'session.js': 'export const getSessionMember = async () => ({ id: "admin-1", role_id: "role-1" });',
    'roleVisibility.js': 'export const isResourceExcluded = () => false;',
    'eventConfirmationEmail.js': 'export const sendConfirmationEmailsFromTemplate = async () => [{ success: true }];',
    'groupAdminEventWrite.js': 'export const isGroupAdminForEventRequest = async () => false;',
    'database.js': 'export const supabase = null;',
  };
  const output = await build({
    stdin: { contents: 'export { default } from "./api/_routes/admin/events/[eventId]/attendees/import.js";', resolveDir: process.cwd() },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    define: {
      'process.env.SUPABASE_URL': '"https://fixture.invalid"',
      'process.env.SUPABASE_SERVICE_KEY': '"fixture-only"',
    },
    plugins: [{
      name: 'stub-import',
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          const key = stubs[args.path] ? args.path : args.path.split('/').at(-1);
          if (stubs[key]) return { path: key, namespace: 'stub' };
        });
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: stubs[args.path], loader: 'js' }));
      },
    }],
  });
  const mod = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
  return mod.default;
}

test('admin attendee import resolves complex_event, writes complex_event_booking, and deduplicates repeat imports', async () => {
  const tables = {
    role: [{ id: 'role-1', excluded_features: [] }],
    event: [],
    complex_event: [
      {
        id: '1f156788-0e2d-416c-bec4-b9bce231f59a',
        tenant_id: 'ff2df806-b321-4254-b651-3af11fccf1db',
        title: 'Annual Spring Meeting 2027',
        start_date: '2027-04-20T09:00:00Z',
        end_date: '2027-04-22T17:00:00Z',
        timezone: 'Europe/London',
      },
    ],
    complex_event_ticket_class: [
      { id: 'tc-1', complex_event_id: '1f156788-0e2d-416c-bec4-b9bce231f59a', name: 'Delegate Pass', price: 150, visibility_mode: 'public' },
    ],
    member: [
      { id: 'mem-1', tenant_id: 'ff2df806-b321-4254-b651-3af11fccf1db', email: 'sharon@onlinem.co.uk', first_name: 'Sharon', last_name: 'Smith', organization_id: 'org-1' },
    ],
    booking: [],
    complex_event_booking: [],
    event_email: [],
    scheduled_email: [],
  };

  try {
    const handler = await loadHandler(createMockDb(tables));
    const call = async (eventId, rows, extra = {}) => {
      const res = {
        statusCode: 200,
        setHeader() {},
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
      };
      await handler(
        { method: 'POST', headers: {}, query: { eventId }, body: { send_confirmations: false, rows, ...extra } },
        res,
      );
      return res;
    };

    // Import member + guest into complex_event (explicit ticket_class_id must validate against real columns)
    const resExplicitTc = await call(
      '1f156788-0e2d-416c-bec4-b9bce231f59a',
      [{ email: 'isaasitesting1@outlook.com', first_name: 'Test', last_name: 'Attendee' }],
      { ticket_class_id: 'tc-1' },
    );
    assert.equal(resExplicitTc.statusCode, 200);
    assert.deepEqual(resExplicitTc.body.results.registeredGuests, ['isaasitesting1@outlook.com']);

    // Invalid ticket_class_id for this event still returns 400
    const resBadTc = await call(
      '1f156788-0e2d-416c-bec4-b9bce231f59a',
      [{ email: 'other@outlook.com' }],
      { ticket_class_id: 'nonexistent-tc' },
    );
    assert.equal(resBadTc.statusCode, 400);
    assert.equal(resBadTc.body.error, 'Invalid ticket class for this event');

    // Import member + guest into complex_event (default ticket class lookup)
    const res1 = await call('1f156788-0e2d-416c-bec4-b9bce231f59a', [
      { email: 'sharon@onlinem.co.uk' },
      { email: 'guest@example.org', first_name: 'Guest', last_name: 'User', organization: 'External Org', job_title: 'Director' },
    ]);
    assert.equal(res1.statusCode, 200);
    assert.equal(res1.body.success, true);
    assert.deepEqual(res1.body.results.registeredMembers, ['sharon@onlinem.co.uk']);
    assert.deepEqual(res1.body.results.registeredGuests, ['guest@example.org']);
    assert.equal(tables.booking.length, 0);
    assert.equal(tables.complex_event_booking.length, 3);

    const memberBooking = tables.complex_event_booking.find((b) => b.attendee_email === 'sharon@onlinem.co.uk');
    assert.equal(memberBooking.event_name, 'Annual Spring Meeting 2027');
    assert.equal(memberBooking.ticket_class_id, 'tc-1');
    assert.equal(memberBooking.payment_method, 'admin_import');
    assert.equal(memberBooking.payment_status, 'free');
    assert.equal(memberBooking.is_guest_booking, undefined);
    assert.equal(memberBooking.is_one_off_event, undefined);

    const guestBooking = tables.complex_event_booking.find((b) => b.attendee_email === 'guest@example.org');
    assert.equal(guestBooking.attendee_organization, 'External Org');
    assert.equal(guestBooking.guest_organisation_name, undefined);

    // Repeat import deduplicates against complex_event_booking
    const res2 = await call('1f156788-0e2d-416c-bec4-b9bce231f59a', [{ email: 'sharon@onlinem.co.uk' }]);
    assert.equal(res2.statusCode, 200);
    assert.deepEqual(res2.body.results.alreadyRegistered, ['sharon@onlinem.co.uk']);
    assert.equal(tables.complex_event_booking.length, 3);

    // Unknown event still returns 404 Event not found
    const res3 = await call('00000000-0000-4000-8000-000000000000', [{ email: 'sharon@onlinem.co.uk' }]);
    assert.equal(res3.statusCode, 404);
    assert.equal(res3.body.error, 'Event not found');
  } finally {
    delete globalThis.__adminImportDb;
  }
});

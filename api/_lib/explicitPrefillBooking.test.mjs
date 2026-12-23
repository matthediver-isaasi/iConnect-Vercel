import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findExplicitPrefillBooking } from './explicitPrefillBooking.js';

function client(rows) {
  const reads = [];
  return {
    reads,
    from(table) {
      const filters = {};
      const q = {
        select: () => q,
        eq: (column, value) => { filters[column] = value; return q; },
        maybeSingle: async () => {
          reads.push([table, { ...filters }]);
          const entry = rows[table];
          if (entry instanceof Error) return { data: null, error: { code: entry.message } };
          const match = (entry || []).find(r => r.id === filters.id && r.tenant_id === filters.tenant_id);
          return { data: match || null, error: null };
        },
      };
      return q;
    },
  };
}

test('simple event bookings resolve from booking first', async () => {
  const c = client({ booking: [{ id: 'b1', tenant_id: 't', event_id: 'e' }] });
  const result = await findExplicitPrefillBooking(c, { tenantId: 't', bookingId: 'b1' });
  assert.equal(result.booking.id, 'b1');
  assert.equal(result.eventTable, 'event');
  assert.deepEqual(c.reads.map(([table]) => table), ['booking']);
});

test('multi-session event bookings resolve from complex_event_booking in the same tenant', async () => {
  const c = client({ booking: [], complex_event_booking: [{ id: 'cb1', tenant_id: 't', event_id: 'ce',
    attendee_email: 'a@example.test', attendee_organization: 'Org Ltd', member_id: null }] });
  const result = await findExplicitPrefillBooking(c, { tenantId: 't', bookingId: 'cb1' });
  assert.equal(result.eventTable, 'complex_event');
  assert.equal(result.booking.event_id, 'ce');
  assert.equal(result.booking.guest_organisation_name, 'Org Ltd');
  assert.equal(result.booking.is_guest_booking, true);
  assert.deepEqual(c.reads.map(([, f]) => f.tenant_id), ['t', 't']);
});

test('other tenants\' complex bookings are not found', async () => {
  const c = client({ booking: [], complex_event_booking: [{ id: 'cb1', tenant_id: 'other' }] });
  assert.deepEqual(await findExplicitPrefillBooking(c, { tenantId: 't', bookingId: 'cb1' }), { booking: null });
});

test('malformed ids are not found; other lookup errors are reported', async () => {
  assert.deepEqual(await findExplicitPrefillBooking(client({ booking: new Error('22P02') }), { tenantId: 't', bookingId: 'x' }), { booking: null });
  const failed = await findExplicitPrefillBooking(client({ booking: [], complex_event_booking: new Error('XX000') }), { tenantId: 't', bookingId: 'x' });
  assert.equal(failed.error.code, 'XX000');
});

test('public endpoint applies the shared whitelist and the booking\'s own event table', () => {
  const source = readFileSync(new URL('../_routes/public/form/prefill-booking.js', import.meta.url), 'utf8');
  assert.match(source, /findExplicitPrefillBooking\(supabase, \{ tenantId, bookingId: booking_id \}\)/);
  assert.match(source, /buildPrefillPayload\(supabase, tenantId, booking, eventTable\)/);
  assert.match(source, /for \(const field of WHITELISTED_BOOKING_FIELDS\)/);
  assert.match(source, /\.from\(eventTable\)\s*\.select\('title'\)/);
});

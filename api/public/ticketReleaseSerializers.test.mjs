import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const slot = '__ticketReleasePublicFixture';
const handlers = new Map();

async function handler(file) {
  if (!handlers.has(file)) {
    const result = await build({
      entryPoints: [fileURLToPath(new URL(file, import.meta.url))],
      bundle: true, write: false, platform: 'node', format: 'esm',
      plugins: [{
        name: 'ticket-release-fixture',
        setup(builder) {
          builder.onResolve({ filter: /\/tenantContext\.js$/ }, () => ({ path: 'tenant', namespace: 'tenant-fixture' }));
          builder.onLoad({ filter: /.*/, namespace: 'tenant-fixture' }, () => ({
            contents: 'export const hasAdminAccess = async () => false;',
          }));
          builder.onResolve({ filter: /\/session\.js$/ }, () => ({ path: 'session', namespace: 'session-fixture' }));
          builder.onLoad({ filter: /.*/, namespace: 'session-fixture' }, () => ({
            contents: 'export const getSession = async () => globalThis.__ticketAudienceSession || null;',
          }));
          builder.onResolve({ filter: /^@supabase\/supabase-js$|\/_lib\/(tenantResolver|eventCommercialCapacity)\.js$/ }, args => ({
            path: args.path, namespace: 'fixture',
          }));
          builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({
            loader: 'js',
            contents: args.path === '@supabase/supabase-js'
              ? `export const createClient = () => globalThis.${slot};`
              : args.path.endsWith('/tenantResolver.js')
                ? 'export const resolveTenantFromRequest = async () => ({ id: "tenant-a" });'
                : 'export const getEventCommercialCapacity = async () => new Map(); export const mergeTicketCommercialCapacity = () => ({ true_available: null });',
          }));
        },
      }],
    });
    handlers.set(file, (await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)).default);
  }
  return handlers.get(file);
}

function database(seed) {
  return {
    async rpc(name, args) {
      if (name === 'event_funnel_discovery_ready') return {data:true,error:null};
      if (name === 'event_funnel_inventory_projection') return { data: [], error: null };
      assert.equal(name, 'simple_event_capacity');
      const event = seed.event.find(row => row.id === args.p_event_id);
      const confirmed = (seed.booking || []).filter(row => row.status === 'confirmed').length;
      const commercial = event.fixture_commercial || 0;
      return {data: {total:event.total_capacity,confirmed,commercial_unused:commercial,
        used:confirmed+commercial,remaining:event.total_capacity === null ? null : Math.max(0,event.total_capacity-confirmed-commercial)}};
    },
    from(table) {
      let filters = [];
      let single = false;
      let fields = '*';
      const query = {
        select(value) { fields = value; return query; },
        eq(key, value) { filters.push(row => row[key] === value); return query; },
        in(key, values) { filters.push(row => values.includes(row[key])); return query; },
        or() { return query; },
        order() { return query; },
        single() { single = true; return query; },
        maybeSingle() { single = true; return query; },
        then(resolve, reject) {
          // Honor column projections so missing release columns fail the tests.
          const rows = (seed[table] || []).filter(row => filters.every(filter => filter(row))).map(row => (
            fields === '*' ? row : Object.fromEntries(fields.split(',').map(field => field.trim()).map(field => [field, row[field]]))
          ));
          return Promise.resolve({ data: single ? rows[0] || null : rows, count: rows.length, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

async function invoke(file, tickets, extraPricing = {}, eventOverrides = {}, viewer = null) {
  const event = {
    id: 'event-a', tenant_id: 'tenant-a', title: 'Event', slug: 'event-a',
    status: 'published', start_date: '2036-01-01T12:00:00Z', event_funnel_discoverable:true,
    pricing_config: { ticket_classes: tickets, ...extraPricing },
    ...eventOverrides,
  };
  globalThis[slot] = database({
    event: [event], complex_event: [event],
    complex_event_ticket_class: tickets.map(ticket => ({ ...ticket, tenant_id: 'tenant-a', complex_event_id: event.id })),
    member: viewer ? [viewer] : [],
    booking: [
      ...Array.from({length:event.fixture_confirmed || 0},()=>({status:'confirmed'})),
      ...Array.from({length:event.fixture_cancelled || 0},()=>({status:'cancelled'})),
    ],
  });
  globalThis.__ticketAudienceSession = viewer ? { data: { memberId: viewer.id } } : null;
  process.env.SUPABASE_URL = 'https://fixture.invalid';
  process.env.SUPABASE_SERVICE_KEY = 'fixture-key';
  const res = {
    statusCode: 200, setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await (await handler(file))({ method: 'GET', query: { id: event.id } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return Array.isArray(res.body) ? res.body[0] : res.body;
}

const release = { release_at: '2035-07-01T09:00:00.000Z', release_timezone: 'Europe/London' };
const scheduled = {
  id: 'scheduled', name: 'Scheduled', price: 75, visibility_mode: 'members_and_public',
  is_unlimited_tickets: true, ...release,
  early_bird_enabled: true, early_bird_price: 55, early_bird_deadline: '2035-08-01T00:00:00Z',
};

for (const file of ['../_routes/public/event.js','../_routes/public/events.js']) {
  test(`${file} returns derived aggregate event capacity without exposing bookings`, async () => {
    const capacity = {capacity_mode:'total',total_capacity:146,available_seats:999,
      fixture_confirmed:118,fixture_cancelled:19};
    const payload = await invoke(file,[scheduled],{},capacity);
    assert.equal(payload.available_seats,28);
    assert.equal(payload.total_capacity,146);
    assert.equal(payload.capacity_mode,'total');
    assert.equal(payload.is_unlimited_registration,false);
    assert.equal('bookings' in payload,false);
    assert.equal((await invoke(file,[scheduled],{},{...capacity,fixture_commercial:2})).available_seats,26);
    assert.equal((await invoke(file,[scheduled],{},{...capacity,total_capacity:100})).available_seats,0);
    assert.equal((await invoke(file,[scheduled],{},{...capacity,total_capacity:null})).available_seats,null);
    assert.equal((await invoke(file,[scheduled],{},{...capacity,capacity_mode:'legacy',available_seats:146})).available_seats,146);
  });
}

for (const file of ['../_routes/public/event.js', '../_routes/public/complex-event.js']) {
  for (const flag of [true, false, undefined, 'true']) {
    test(`${file} projects stored group audience strictly: ${String(flag)}`, async () => {
      const payload = await invoke(file, [scheduled], {}, { member_group_id: 'group-a', group_event_public: flag });
      assert.equal(payload.member_group_id, 'group-a');
      assert.equal(payload.group_event_public, flag === true);
    });
  }
}

for (const file of ['../_routes/public/event.js', '../_routes/public/events.js', '../_routes/public/complex-event.js', '../_routes/public/complex-events.js']) {
  test(`${file}: closed tickets disappear without creating a legacy free fallback`, async () => {
    const closed = {...scheduled,release_at:null,release_timezone:null,close_at:'2000-01-01T00:00:00Z',close_timezone:'UTC'};
    const payload = await invoke(file,[closed]);
    assert.deepEqual(payload.pricing_config.ticket_classes,[]);
    assert.equal(payload.pricing_config.ticket_classes_configured,true);
    assert.equal(payload.cheapest_price ?? null,null);
    const open = await invoke(file,[{...closed,close_at:'2099-01-01T00:00:00Z'}]);
    assert.equal(open.pricing_config.ticket_classes[0].close_at,'2099-01-01T00:00:00Z');
    assert.equal(open.pricing_config.ticket_classes[0].close_timezone,'UTC');
  });
  test(`${file} preserves future-release metadata and early bird prices without hiding upcoming tickets`, async () => {
    const payload = await invoke(file, [scheduled, { id: 'legacy', name: 'Legacy', price: 90, visibility_mode: 'public_only', is_unlimited_tickets: true }]);
    const tickets = payload.pricing_config.ticket_classes;
    assert.deepEqual(tickets.map(ticket => ticket.id), ['scheduled', 'legacy']);
    assert.equal(tickets[0].release_at, release.release_at);
    assert.equal(tickets[0].release_timezone, release.release_timezone);
    assert.equal(tickets[0].price, 75);
    assert.equal(tickets[0].early_bird_enabled, true);
    assert.equal(tickets[0].early_bird_price, 55);
    assert.equal(tickets[0].early_bird_deadline, scheduled.early_bird_deadline);
    assert.equal(tickets[1].release_at, null);
    assert.equal(tickets[1].release_timezone, null);
  });

  test(`${file} does not manufacture a ticket for empty pricing configuration`, async () => {
    const payload = await invoke(file, []);
    assert.equal(payload.pricing_config?.ticket_classes?.length || 0, 0);
  });

  test(`${file} keeps its existing audience visibility policy`, async () => {
    const payload = await invoke(file, [scheduled, { ...scheduled, id: 'members', visibility_mode: 'members_only' }]);
    const ids = payload.pricing_config.ticket_classes.map(ticket => ticket.id);
    // Complex detail deliberately returns all classes for downstream audience
    // handling; list endpoints and simple detail filter members-only classes.
    assert.deepEqual(ids, file === '../_routes/public/complex-event.js' ? ['scheduled', 'members'] : ['scheduled']);
  });
}

test('simple detail retains allowGuestsToViewAllTickets for scheduled members-only tickets', async () => {
  const payload = await invoke('../_routes/public/event.js', [{ ...scheduled, visibility_mode: 'members_only' }], { allowGuestsToViewAllTickets: true });
  assert.equal(payload.pricing_config.ticket_classes[0].release_at, release.release_at);
});

const listedMember = '11111111-1111-4111-8111-111111111111';
const privateTicket = {
  id: 'private', name: 'Private offer', price: 1, visibility_mode: 'members_only',
  audience_mode: 'selected_members', selected_member_ids: [listedMember],
  is_unlimited_tickets: true,
};
for (const file of ['../_routes/public/event.js', '../_routes/public/events.js', '../_routes/public/complex-event.js', '../_routes/public/complex-events.js']) {
  test(`${file}: private tickets never become guest teasers or affect cheapest price`, async () => {
    const payload = await invoke(file, [privateTicket, scheduled], { allowGuestsToViewAllTickets: true });
    assert.deepEqual(payload.pricing_config.ticket_classes.map(t => t.id), ['scheduled']);
    assert.ok(!JSON.stringify(payload).includes('selected_member_ids'));
    assert.ok(!JSON.stringify(payload).includes('Private offer'));
    if ('cheapest_price' in payload) assert.equal(payload.cheapest_price, 75);
  });
  test(`${file}: listed members receive only a redacted private ticket alongside eligible siblings`, async () => {
    const payload = await invoke(file, [privateTicket, scheduled], {}, {}, { id: listedMember, tenant_id: 'tenant-a' });
    assert.deepEqual(payload.pricing_config.ticket_classes.map(t => t.id), ['private', 'scheduled']);
    assert.equal(payload.pricing_config.ticket_classes[0].private_ticket_eligible, true);
    assert.equal(payload.pricing_config.ticket_classes[0].audience_mode, 'selected_members');
    assert.ok(!JSON.stringify(payload).includes('selected_member_ids'));
  });
  for (const member of [
    { id: '22222222-2222-4222-8222-222222222222', tenant_id: 'tenant-a' },
    { id: listedMember, tenant_id: 'tenant-b' },
  ]) {
    test(`${file}: nonlisted and cross-tenant sessions cannot retrieve a private ticket (${member.tenant_id})`, async () => {
      const payload = await invoke(file, [privateTicket, scheduled], {}, {}, member);
      assert.deepEqual(payload.pricing_config.ticket_classes.map(t => t.id), ['scheduled']);
    });
  }
  test(`${file}: empty private lists deny everybody`, async () => {
    const payload = await invoke(file, [{ ...privateTicket, selected_member_ids: [] }, scheduled], {}, {}, { id: listedMember, tenant_id: 'tenant-a' });
    assert.deepEqual(payload.pricing_config.ticket_classes.map(t => t.id), ['scheduled']);
  });
}

for (const file of ['../_routes/public/event.js', '../_routes/public/events.js']) {
  test(`${file}: hidden configured tickets cannot leak a legacy price fallback`, async () => {
    const payload = await invoke(file, [privateTicket], { ticket_price: 1, allowGuestsToViewAllTickets: true });
    assert.equal(payload.cheapest_price, null);
    assert.equal(payload.pricing_config.ticket_price, undefined);
    assert.deepEqual(payload.pricing_config.ticket_classes, []);
    assert.equal(payload.pricing_config.ticket_classes_configured, true);
  });
}
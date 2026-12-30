import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

/** In-memory stand-in for the parts of supabase-js the guide and sample removal use. */
function fakeDb(tables, { missing = [] } = {}) {
  const writes = [];
  const from = (name) => {
    const filters = [];
    let op = 'select';
    let payload;
    let options = {};
    let conflict;
    let single = false;
    const q = {
      select: (_columns, opts) => { options = { ...options, ...opts }; return q; },
      delete: (opts) => { op = 'delete'; options = opts; return q; },
      update: (value) => { op = 'update'; payload = value; return q; },
      upsert: (value, opts) => { op = 'upsert'; payload = [value].flat(); conflict = opts.onConflict.split(','); return q; },
      eq: (c, v) => { filters.push((r) => r[c] === v); return q; },
      match: (m) => { Object.entries(m).forEach(([c, v]) => filters.push((r) => r[c] === v)); return q; },
      neq: (c, v) => { filters.push((r) => r[c] !== v); return q; },
      in: (c, v) => { filters.push((r) => v.includes(r[c])); return q; },
      not: (c, op, v) => { filters.push(op === 'in' ? (r) => !v.slice(1, -1).split(',').includes(String(r[c])) : (r) => r[c] != null); return q; },
      or: () => q,
      order: () => q,
      limit: () => q,
      range: (first) => { if (first) filters.push(() => false); return q; },
      single: () => { single = true; return q; },
      maybeSingle: () => { single = true; return q; },
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    function run() {
      if (missing.includes(name)) return { data: null, count: null, error: { code: '42P01', message: 'missing' } };
      const rows = (tables[name] ||= []);
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === 'upsert') {
        for (const value of payload) {
          const existing = rows.find((r) => conflict.every((c) => r[c] === value[c]));
          if (existing) Object.assign(existing, value); else rows.push({ ...value });
        }
        writes.push({ op, name, payload });
        return { data: null, error: null };
      }
      if (op === 'update') {
        hit.forEach((r) => Object.assign(r, payload));
        return { data: null, error: null };
      }
      if (op === 'delete') {
        tables[name] = rows.filter((r) => !hit.includes(r));
        writes.push({ op, name, ids: hit.map((r) => r.id) });
        return { data: null, count: hit.length, error: null };
      }
      if (options.head) return { data: null, count: hit.length, error: null };
      const data = structuredClone(hit);
      return { data: single ? data[0] ?? null : data, error: null };
    }
    return q;
  };
  return { from, tables, writes };
}

const T = 'tenant-1';
let db;
let ctx;
let session;
mock.module('./database.js', { namedExports: { supabase: { from: (name) => db.from(name) } } });
mock.module('./tenantContext.js', {
  namedExports: {
    getTenantContext: async () => ctx,
    hasAdminAccess: async (c) => Boolean(c?.tenantUserId || c?.admin),
  },
});
mock.module('./session.js', { namedExports: { getSession: async () => session } });
mock.module('./onboardingSeeder.js', {
  namedExports: { runOnboardingSeeder: async () => ({ sample_content: { snapshot: { s1: { title: 'x' } } } }) },
});
mock.module('./billing.js', { namedExports: { loadTenantBilling: async () => null } });

const { loadGuide, updateGuide, previewOptions } = await import('./gettingStarted.js');
const { removeSampleContent, snapshotSamples } = await import('./sampleContent.js');
const { guidePriorities } = await import('../../shared/onboardingOptions.js');
const { getPersonaPack } = await import('./personaSeedPacks.js');
const { default: checklist } = await import('../_routes/admin/onboarding-checklist.js');
const { default: onboarding } = await import('../_routes/admin/onboarding.js');
const { openWorkspace } = await import('../../client/src/lib/openWorkspace.js');

async function call(handler, { method = 'GET', query = {}, body } = {}) {
  const res = {
    statusCode: 0,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  await handler({ method, query, body, headers: {} }, res);
  return res;
}

const enrolled = (over = {}) => ({
  id: T, logo_url: null, plan_code: 'pro',
  onboarding_status: 'complete',
  onboarding_data: { persona: 'professional_body', priorities: ['events'], getting_started: { enabled_at: '2027-01-01' } },
  ...over,
});
const world = (over = {}) => fakeDb({
  tenant: [enrolled()],
  role: [
    { id: 'member-role', tenant_id: T, excluded_features: ['admin'] },
    { id: 'admin-role', tenant_id: T, excluded_features: [] },
  ],
  ...over,
});
const task = (guide, key) => guide.tasks.find((t) => t.key === key);

describe('checklist', () => {
  it('has two ticked tasks, branding, the chosen priority and persona defaults', async () => {
    const guide = await loadGuide(world(), T, 'member:a');
    assert.deepEqual(guide.tasks.map((t) => t.key), [
      'create_workspace', 'personalise', 'branding',
      'priority_events', 'priority_membership', 'priority_directory',
    ]);
    assert.deepEqual(guide.progress, { done: 2, total: 6, outstanding: 4, skipped: 0 });
    assert.ok(guide.tasks.slice(2).every((t) => t.link.startsWith('/') && !t.done));
  });

  it('adds one task for services marked "connect now" and ticks it when all are on', async () => {
    db = world({ tenant: [enrolled({ onboarding_data: { integration_intent: { stripe: 'connect_now', zoom: 'maybe_later' }, getting_started: { enabled_at: 'x' } } })] });
    assert.equal((await loadGuide(db, T, 'a')).tasks.length, 7);
    db.tables.tenant_integrations = [{ id: 'i', tenant_id: T, integration_type: 'stripe', is_enabled: true }];
    assert.equal(task(await loadGuide(db, T, 'a'), 'connections').done, true);
  });

  it('keeps only tasks the package includes', () => {
    const items = guidePriorities({ persona: 'education', priorities: ['learning'] }, { features: ['standard-events'] });
    assert.deepEqual(items.map((i) => i.code), ['events']);
  });

  it('ignores sample rows and keeps a completion after the record is gone', async () => {
    db = world({ event: [{ id: 'e1', tenant_id: T, is_sample: true }] });
    assert.equal(task(await loadGuide(db, T, 'member:a'), 'priority_events').done, false);
    db.tables.event.push({ id: 'e2', tenant_id: T, is_sample: false });
    assert.equal(task(await loadGuide(db, T, 'member:a'), 'priority_events').done, true);
    db.tables.event = [];
    assert.equal(task(await loadGuide(db, T, 'member:b'), 'priority_events').done, true);
  });

  it('detects the former shortcuts', async () => {
    db = world({ tenant: [enrolled({ onboarding_data: { priorities: ['directory', 'surveys', 'check-in'], getting_started: { enabled_at: 'x' } } })] });
    db.tables.system_settings = [{ id: 's', tenant_id: T, setting_key: 'member_directory_display' }];
    db.tables.form = [{ id: 'f', tenant_id: T, form_type: 'survey' }];
    db.tables.booking = [{ id: 'b', tenant_id: T, checked_in_at: '2027-01-02' }];
    const guide = await loadGuide(db, T, 'member:a');
    for (const key of ['priority_directory', 'priority_surveys', 'priority_check-in']) assert.equal(task(guide, key).done, true, key);
  });

  it('is absent for established tenants and when its tables are not installed', async () => {
    assert.equal(await loadGuide(world({ tenant: [enrolled({ onboarding_data: {} })] }), T, 'a'), null);
    db = fakeDb({ tenant: [enrolled()] }, { missing: ['tenant_getting_started_task'] });
    assert.equal(await loadGuide(db, T, 'a'), null);
  });
});

describe('older dashboard card: invite your first real member', () => {
  const invited = async (tables) => {
    db = world({ tenant: [enrolled({ onboarding_data: {} })], ...tables });
    ctx = { tenantId: T, tenantUserId: 'u', isAuthenticated: true };
    const res = await call(checklist);
    return res.body.checklist.find((item) => item.key === 'invite_real_member').done;
  };
  const member = (id, over = {}) => ({ id, tenant_id: T, is_sample: false, email: `${id}@example.invalid`, ...over });
  const byMembership = { tenant_membership: [{ tenant_id: T, role: 'owner', member_id: 'admin' }] };
  const byEmail = { tenant_user: [{ tenant_id: T, role: 'owner', email: 'Admin@example.invalid' }] };

  for (const [name, owner] of [['owner membership', byMembership], ['owner email', byEmail]]) {
    it(`ignores the provisioned administrator, found by ${name}`, async () => {
      const seed = [member('admin'), member('sample', { is_sample: true })];
      assert.equal(await invited({ ...owner, member: seed }), false);
      assert.equal(await invited({ ...owner, member: [...seed, member('invited')] }), true);
      assert.equal(await invited({ ...owner, member: [member('invited')] }), true);
    });
  }
});

describe('skip, minimise, dismiss', () => {
  it('shares skips, keeps preferences per administrator and dismisses only when complete', async () => {
    db = world({ tenant: [enrolled({ logo_url: 'logo.png' })] });
    await assert.rejects(updateGuide(db, T, 'member:a', { action: 'dismiss' }), { status: 409 });
    await assert.rejects(updateGuide(db, T, 'member:a', { action: 'skip', taskKey: 'branding' }), { status: 400 });
    await updateGuide(db, T, 'member:a', { action: 'minimise', minimised: true });
    for (const key of ['priority_events', 'priority_membership', 'priority_directory']) {
      await updateGuide(db, T, 'member:a', { action: 'skip', taskKey: key });
    }
    const other = await loadGuide(db, T, 'member:b');
    assert.equal(other.complete, true);
    assert.equal(other.minimised, false);
    assert.equal(other.progress.skipped, 3);
    await updateGuide(db, T, 'member:a', { action: 'dismiss' });
    assert.equal((await loadGuide(db, T, 'member:a')).dismissed, true);
    assert.equal((await loadGuide(db, T, 'member:b')).dismissed, false);
  });
});

describe('endpoint boundaries', () => {
  const view = { query: { view: 'guide' } };
  it('refuses visitors and ordinary members, and hides the guide during a preview', async () => {
    db = world();
    ctx = { tenantId: null };
    assert.equal((await call(checklist, view)).statusCode, 401);
    ctx = { tenantId: T, memberId: 'm', isAuthenticated: true };
    assert.equal((await call(checklist, view)).statusCode, 403);
    ctx = { tenantId: T, memberId: 'm', isAuthenticated: true, admin: true };
    session = { data: { isMasquerading: true } };
    assert.deepEqual((await call(checklist, view)).body, { guide: null });
    assert.equal((await call(checklist, { method: 'POST', body: { action: 'minimise' } })).statusCode, 403);
    session = { data: {} };
    assert.equal((await call(checklist, view)).body.guide.tasks.length, 6);
    assert.deepEqual((await call(checklist)).body, { guided: true });
  });

  it('enrols only a tenant finishing its own wizard, ignoring client-supplied markers', async () => {
    ctx = { tenantId: T, tenantUserId: 'u', isAuthenticated: true };
    db = world({ tenant: [enrolled({ onboarding_status: 'pending', onboarding_data: {} })] });
    await call(onboarding, { method: 'PATCH', body: { getting_started: { enabled_at: 'forged' }, persona: 'charity' } });
    assert.equal(db.tables.tenant[0].onboarding_data.getting_started, undefined);
    assert.equal((await call(onboarding, { method: 'POST', body: {} })).body.guided, true);
    const saved = db.tables.tenant[0].onboarding_data;
    assert.ok(saved.getting_started.enabled_at);
    assert.deepEqual(saved.sample_snapshot, { s1: { title: 'x' } });

    db = world({ tenant: [enrolled({ onboarding_data: {} })] });
    const repeat = await call(onboarding, { method: 'POST', body: { getting_started: { enabled_at: 'forged' } } });
    assert.equal(repeat.body.guided, false);
    assert.deepEqual(db.tables.tenant[0].onboarding_data, {});
  });
});

describe('member preview', () => {
  it('offers a sample member with ordinary permissions, else real ordinary members', async () => {
    const person = (id, over) => ({ id, tenant_id: T, status: 'active', role_id: 'member-role', first_name: id, ...over });
    db = world({ member: [person('admin', { is_sample: true, role_id: 'admin-role' }), person('sam', { is_sample: true }), person('real', { is_sample: false })] });
    assert.equal((await previewOptions(db, T)).sample.id, 'sam');
    db.tables.member = db.tables.member.filter((m) => m.id !== 'sam' && m.id !== 'admin');
    db.tables.member.push(person('boss', { role_id: 'admin-role' }));
    const options = await previewOptions(db, T);
    assert.equal(options.sample, null);
    assert.deepEqual(options.members.map((m) => m.id), ['real']);
  });
});

describe('sample removal', () => {
  const pack = getPersonaPack('charity');
  const seeded = () => fakeDb({
    tenant: [{ id: T, onboarding_data: { persona: 'charity' } }],
    organization: [{ id: 'o1', tenant_id: T, is_sample: true, name: pack.organization.name }],
    member: pack.members.map((m, i) => ({
      id: `m${i}`, tenant_id: T, is_sample: true, organization_id: 'o1', first_name: m.first_name,
      last_name: m.last_name, email: `${m.email_suffix}+abc@example.invalid`,
    })),
    event: [{ id: 'e1', tenant_id: T, is_sample: true, title: pack.events[0].title, summary: pack.events[0].summary, status: 'published' }],
    resource: [{ id: 'r1', tenant_id: T, is_sample: true, title: pack.resources[0].title, description: pack.resources[0].description, resource_type: 'external_link', target_url: 'https://example.com' }],
    blog_post: [],
  });
  const record = async (database) => {
    database.tables.tenant[0].onboarding_data.sample_snapshot = await snapshotSamples(database, T);
  };

  for (const snapshot of [true, false]) {
    it(`removes untouched samples (${snapshot ? 'recorded' : 'older'} workspace)`, async () => {
      db = seeded();
      if (snapshot) await record(db);
      db.tables.event.push({ id: 'real', tenant_id: T, is_sample: false, title: 'Real' });
      const result = await removeSampleContent(T, { db });
      assert.deepEqual(result.kept, []);
      // Every sample type is counted; only these have anything here.
      assert.partialDeepStrictEqual(result.removed, { event: 1, blog_post: 0, resource: 1, member: 2, organization: 1 });
      assert.deepEqual(db.tables.event.map((e) => e.id), ['real']);
    });
  }

  it('keeps booked, edited and relied-upon samples and says why', async () => {
    db = seeded();
    await record(db);
    db.tables.booking = [{ id: 'b', event_id: 'e1' }];
    db.tables.resource[0].title = 'Our real handbook';
    db.tables.member.push({ id: 'real', tenant_id: T, is_sample: false, organization_id: 'o1' });
    const result = await removeSampleContent(T, { db });
    assert.deepEqual(result.kept.map((k) => [k.type, k.reason]), [
      ['event', 'in use by your workspace data (booking)'],
      ['resource', 'edited since it was created'],
      ['organization', 'in use by your workspace data (member)'],
    ]);
    assert.equal(result.removed.member, 2);
    assert.ok(db.tables.member.some((m) => m.id === 'real'));
  });

  it('deletes nothing when links cannot be checked', async () => {
    db = seeded();
    const from = db.from;
    db.from = (name) => (name === 'booking'
      ? { select: () => ({ in: () => ({ limit: async () => ({ error: { code: '57014' } }) }) }) }
      : from(name));
    await assert.rejects(removeSampleContent(T, { db }));
    assert.equal(db.writes.length, 0);
  });
});

describe('landing', () => {
  it('uses the portal access link and asks for the Dashboard', async () => {
    let url;
    await openWorkspace({
      fetchImpl: async () => ({ ok: true, json: async () => ({ success: true, redirectUrl: 'https://x.iconn.app/api/auth/portal-sso?token=t' }) }),
      navigate: (next) => { url = next; },
    });
    assert.equal(url, 'https://x.iconn.app/api/auth/portal-sso?token=t&landing=Dashboard');
    await assert.rejects(openWorkspace({ fetchImpl: async () => ({ ok: false, json: async () => ({ error: 'No portal access' }) }) }), /No portal access/);
  });
});

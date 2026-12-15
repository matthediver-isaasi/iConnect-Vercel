import test from 'node:test';
import assert from 'node:assert/strict';
import { bulkRecipientEligibility } from './campaignBulkEligibility.js';
import { finishPreparedCampaignBatch } from './campaignBulkDrain.js';
import { __setRoleAccessOverlayForTests } from './roleVisibility.js';
__setRoleAccessOverlayForTests([]);

function fixture({ delay = 0, broken = null, lifecycleMissing = false } = {}) {
  const campaign = { tenant_id: 'tenant', preparation_generation: 'generation', communication_category_id: 'category' };
  const entries = Array.from({ length: 100 }, (_, i) => ({ recipient: {
    id: `r${i}`, member_id: `m${i}`, email: `person${i}@example.invalid`,
  } }));
  const data = {
    campaign_preparation_recipient: entries.map(e => ({ generation: 'generation', recipient_id: e.recipient.id, recipient: {} })),
    member: entries.map(e => ({ tenant_id: 'tenant', id: e.recipient.member_id, email: e.recipient.email, login_enabled: true })),
    member_communication_preference: entries.map(e => ({ tenant_id: 'tenant', member_id: e.recipient.member_id, category_id: 'category', is_subscribed: true })),
    email_address_bounce: [], email_unsubscribe: [], communication_category: [],
  };
  let calls = 0;
  const selects = [];
  const lifecycleProbes = [];
  const db = {
    async rpc(name, args) {
      if (name === 'member_lifecycle_operational_ready') {
        lifecycleProbes.push(name);
        if (broken === 'lifecycle-ready') return { data: null, error: { code: '42501', message: 'permission denied' } };
        if (lifecycleMissing) return { data: null, error: { code: 'PGRST202', message: 'not found' } };
        return { data: true, error: null };
      }
      assert.equal(name, 'campaign_category_email_eligibility');
      calls++;
      if (broken === 'category-policy') return { error: { message: 'Unavailable' } };
      return { data: args.p_recipients.map((r, i) => ({ ordinal: i + 1,
        allowed: !(data.restrictedEmails || []).includes(r.email) })) };
    },
    from(table) {
    const filters = [];
    return {
      select(fields) { selects.push({ table, fields }); return this; },
      eq(k, v) { filters.push(r => r[k] === v); return this; },
      is(k, v) { filters.push(r => r[k] === v); return this; },
      in(k, values) { filters.push(r => values.includes(r[k])); return this; },
      filter(k, operator, pattern) { assert.equal(operator, 'imatch'); const regex = new RegExp(pattern, 'i'); filters.push(r => regex.test(r[k])); return this; },
      or() { return this; },
      async maybeSingle() { return { data: (data[table] || []).find(r => filters.every(f => f(r))) || null }; },
      async limit(cap) {
        calls++; if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        return table === broken ? { error: { code: 'test-failure' } } : { data: data[table].filter(r => filters.every(f => f(r))).slice(0, cap) };
      },
    };
  }};
  return { campaign, entries, data, db, calls: () => calls, selects, lifecycleProbes };
}

test('100 recipients use bounded reads including address lifecycle checks', async () => {
  const f = fixture();
  const states = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
  assert.equal(f.calls(), 16);
  assert.equal([...states.values()].filter(v => v === 'ready').length, 100);
});

for (const prepared of [true,false]) {
  test(`current organisation policy blocks email but preserves optional inbox, prepared=${prepared}`,async()=>{
    const f=fixture();
    if(!prepared) delete f.campaign.preparation_generation;
    f.data.restrictedEmails=[f.entries[0].recipient.email,f.entries[1].recipient.email];
    f.entries[1].recipient.member_id=null;
    let decisions=await bulkRecipientEligibility(f.db,f.entries,f.campaign,'tenant');
    assert.equal(decisions.get('r0'),'policy_blocked');
    assert.equal(decisions.get('r1'),'policy_blocked');
    assert.equal(decisions.get('r2'),'ready');
    f.campaign.deliver_to_inbox_when_opted_out=true;
    decisions=await bulkRecipientEligibility(f.db,f.entries,f.campaign,'tenant');
    assert.equal(decisions.get('r0'),'inbox_only');
    assert.equal(decisions.get('r1'),'policy_blocked');
    f.data.restrictedEmails=[];
    assert.equal((await bulkRecipientEligibility(f.db,f.entries,f.campaign,'tenant')).get('r0'),'ready');
  });
}

test('policy lookup failure never submits unverified addresses',async()=>{
  const f=fixture({broken:'category-policy'});
  await assert.rejects(bulkRecipientEligibility(f.db,f.entries,f.campaign,'tenant'),/could not be verified/);
});

test('final policy exclusion records a delivery cancellation, not an unsubscribe',async()=>{
  const f=fixture();f.data.restrictedEmails=[f.entries[0].recipient.email];
  const released=[];
  let submitted=0;
  await finishPreparedCampaignBatch({
    entries:f.entries.slice(0,1),
    revalidateBatch:entries=>bulkRecipientEligibility(f.db,entries,f.campaign,'tenant'),
    gate:async()=>({allowed:true}),
    release:async(entries,status,reason)=>released.push({status,reason}),
    submit:async()=>{submitted++;return {success:true};},
    persist:async()=>{},
  });
  assert.equal(submitted,0);
  assert.equal(released[0].status,'cancelled');
  assert.match(released[0].reason,/Category email delivery policy/);
});
test('archived shared addresses are suppressed even for external identities and consent bypass', async () => {
  const f = fixture();
  f.data.member[0].lifecycle_state = 'archived';
  f.entries[1].recipient.member_id = null;
  f.entries[1].recipient.email = f.entries[0].recipient.email;
  f.data.campaign_preparation_recipient.forEach(row => { row.recipient.bypass_opt_out = true; });
  const result = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
  assert.equal(result.get('r0'), 'cancelled');
  assert.equal(result.get('r1'), 'cancelled');
});

test('pre-migration bulk eligibility omits lifecycle_state, caches negative readiness, and fails closed on readiness errors', async () => {
  const f = fixture({ lifecycleMissing: true });
  f.data.member[0].communications_opted_out_all = true;
  const first = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
  assert.equal(first.get('r0'), 'unsubscribed');
  assert.equal(first.get('r1'), 'ready');
  assert.ok(f.selects.every(s => !String(s.fields || '').includes('lifecycle_state')),
    'must not query lifecycle_state before migration is installed');
  assert.equal(f.lifecycleProbes.length, 1);

  await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
  assert.equal(f.lifecycleProbes.length, 1, 'second batch reuses negative readiness cache');

  const broken = fixture({ broken: 'lifecycle-ready' });
  await assert.rejects(bulkRecipientEligibility(broken.db, broken.entries, broken.campaign, 'tenant'), /could not be verified/);
});

for (const reason of ['global','category']) for (const prepared of [true,false]) {
  test(`shared-address ${reason} exclusion wins over external identity, prepared=${prepared}`, async () => {
    const f=fixture();
    f.campaign.deliver_to_inbox_when_opted_out=true;
    if (!prepared) delete f.campaign.preparation_generation;
    f.entries[1].recipient.member_id=null;
    f.entries[1].recipient.email=' PERSON0@example.invalid ';
    f.data.campaign_preparation_recipient.forEach(r => {r.recipient.bypass_opt_out=true;});
    if(reason==='global') f.data.member[0].communications_opted_out_all=true;
    else f.data.member_communication_preference=f.data.member_communication_preference.filter(r=>r.member_id!=='m0');
    const result=await bulkRecipientEligibility(f.db,f.entries,f.campaign,'tenant');
    assert.equal(result.get('r0'),'inbox_only');
    assert.equal(result.get('r1'),'unsubscribed');
  });
}

for (const prepared of [true, false]) {
  test(`optional inbox enforces consent despite bypass, prepared=${prepared}`, async () => {
    const f = fixture();
    f.campaign.deliver_to_inbox_when_opted_out = true;
    f.campaign.ignore_opt_outs = true;
    if (!prepared) delete f.campaign.preparation_generation;
    f.data.campaign_preparation_recipient.forEach(r => { r.recipient.bypass_opt_out = true; });
    f.data.member[0].communications_opted_out_all = true;
    f.data.email_address_bounce.push({ tenant_id:'tenant',email:f.entries[0].recipient.email,resolved_at:null });
    f.data.email_unsubscribe.push(
      { tenant_id: 'tenant', email: f.entries[1].recipient.email, unsubscribe_type: 'all' },
      { tenant_id: 'tenant', email: f.entries[2].recipient.email, unsubscribe_type: 'category', communication_category_id: 'category' });
    f.data.member_communication_preference = f.data.member_communication_preference.filter(r => r.member_id !== 'm3');
    f.entries[4].recipient.member_id = null;
    f.data.email_unsubscribe.push({ tenant_id: 'tenant', email: f.entries[4].recipient.email, unsubscribe_type: 'all' });
    f.data.member[5].email = 'changed@example.invalid';
    f.data.member[5].communications_opted_out_all = true;
    const result = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
    for (const n of [0,1,2,3]) assert.equal(result.get(`r${n}`), 'inbox_only');
    assert.equal(result.get('r4'), 'unsubscribed', 'external contacts have no member inbox');
    assert.equal(result.get('r5'), 'unsubscribed', 'changed member address fails closed');
    assert.equal(result.get('r6'), 'ready');
    if (prepared) {
      f.data.campaign_preparation_recipient[6].recipient.inbox_only = true;
      const retry = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
      assert.equal(retry.get('r6'), 'inbox_only', 'prepared inbox-only work cannot become email');
    }
  });
}

test('job category campaigns require enabled tenant, current subscription and Job Board access', async () => {
  const f = fixture();
  f.data.communication_category = [{ id: 'category', tenant_id: 'tenant', system_key: 'job_postings' }];
  f.data.job_alert_settings = [{ tenant_id: 'tenant', enabled: true, category_id: 'category' }];
  f.data.role = [
    { id: 'allowed', tenant_id: 'tenant', excluded_features: [] },
    { id: 'denied', tenant_id: 'tenant', excluded_features: ['jobs'] },
  ];
  f.data.member.forEach((member, i) => { member.role_id = i === 0 ? 'denied' : 'allowed'; });
  f.data.member_communication_preference = f.data.member_communication_preference.filter(p => p.member_id !== 'm1');
  let result = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
  assert.equal(result.get('r0'), 'unsubscribed');
  assert.equal(result.get('r1'), 'unsubscribed');
  assert.equal(result.get('r2'), 'ready');
  assert.ok(f.calls() < 20, 'RBAC is resolved in bounded set reads');
  f.campaign.deliver_to_inbox_when_opted_out = true;
  result = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
  assert.equal(result.get('r0'), 'unsubscribed', 'inbox option does not bypass Job Board access');
  assert.equal(result.get('r1'), 'inbox_only', 'subscription exclusion affects email, not authorized inbox delivery');
  f.data.job_alert_settings[0].enabled = false;
  result = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
  assert.ok([...result.values()].every(value => value === 'unsubscribed'));
});

test('fresh opt-outs, missing members, changed emails, category consent and bounces are enforced', async () => {
  const f = fixture();
  f.data.member[0].communications_opted_out_all = true;
  f.data.member = f.data.member.filter(r => r.id !== 'm1');
  f.data.member[2].email = 'changed@example.invalid';
  f.data.member_communication_preference = f.data.member_communication_preference.filter(r => r.member_id !== 'm4');
  f.data.email_unsubscribe.push({ tenant_id: 'tenant', email: 'PERSON5@EXAMPLE.INVALID', unsubscribe_type: 'all' });
  f.data.email_address_bounce.push({ tenant_id: 'tenant', email: 'person6@example.invalid', resolved_at: null });
  const states = await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant');
  for (const id of ['r0', 'r1', 'r3', 'r4', 'r5']) assert.equal(states.get(id), 'unsubscribed');
  assert.equal(states.get('r6'), 'cancelled');
  assert.equal(states.get('r99'), 'ready');
  f.data.member[0].communications_opted_out_all = false;
  assert.equal((await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant')).get('r0'), 'ready');
});

test('consent bypass does not bypass hard-bounce suppression', async () => {
  const f = fixture();
  f.data.campaign_preparation_recipient[0].recipient.bypass_opt_out = true;
  f.data.member[0].communications_opted_out_all = true;
  assert.equal((await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant')).get('r0'), 'ready');
  f.data.email_address_bounce.push({ tenant_id: 'tenant', email: 'person0@example.invalid', resolved_at: null });
  assert.equal((await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant')).get('r0'), 'cancelled');
});

test('literal star addresses cannot match somebody else', async () => {
  const f = fixture();
  f.entries[0].recipient.email = 'a*b@example.invalid'; f.data.member[0].email = 'a*b@example.invalid';
  f.data.email_unsubscribe.push({ tenant_id: 'tenant', email: 'AXb@example.invalid', unsubscribe_type: 'all' });
  assert.equal((await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant')).get('r0'), 'ready');
  f.data.email_unsubscribe.push({ tenant_id: 'tenant', email: 'A*B@example.invalid', unsubscribe_type: 'all' });
  assert.equal((await bulkRecipientEligibility(f.db, f.entries, f.campaign, 'tenant')).get('r0'), 'unsubscribed');
});

for (const reason of ['read error', 'missing provenance', 'invalid provenance', 'overflow', 'tenant mismatch']) test(`fail closed on ${reason}`, async () => {
  const f = fixture({ broken: reason === 'read error' ? 'member' : null });
  if (reason === 'missing provenance') f.data.campaign_preparation_recipient.pop();
  if (reason === 'invalid provenance') f.data.campaign_preparation_recipient[0].recipient = null;
  if (reason === 'overflow') f.data.email_unsubscribe = Array.from({ length: 201 }, () => ({ tenant_id: 'tenant', email: 'person0@example.invalid', unsubscribe_type: 'all' }));
  await assert.rejects(bulkRecipientEligibility(f.db, f.entries, f.campaign, reason === 'tenant mismatch' ? 'other' : 'tenant'));
});

test('slow database reads still leave room to submit within the final 12-second budget', async () => {
  const f = fixture({ delay: 400 });
  let submissions = 0;
  const result = await finishPreparedCampaignBatch({
    entries: f.entries, deadline: Date.now() + 12000,
    revalidateBatch: entries => bulkRecipientEligibility(f.db, entries, f.campaign, 'tenant'),
    gate: async () => ({ allowed: true }), release: async () => assert.fail('Must make progress, not release everyone'),
    submit: async entries => { submissions++; assert.equal(entries.length, 100); return { success: true, messageId: 'fixture' }; },
    persist: async () => {},
  });
  assert.equal(submissions, 1);
  assert.equal(result.sent, 100);
});

test('pause after batch checking prevents submission', async () => {
  const f = fixture(); let released = 0;
  await finishPreparedCampaignBatch({
    entries: f.entries, deadline: Date.now() + 12000,
    revalidateBatch: entries => bulkRecipientEligibility(f.db, entries, f.campaign, 'tenant'),
    gate: async () => ({ allowed: false, paused: true }), release: async entries => { released += entries.length; },
    submit: async () => assert.fail('Paused campaign must not send'), persist: async () => assert.fail(),
  });
  assert.equal(released, 100);
});

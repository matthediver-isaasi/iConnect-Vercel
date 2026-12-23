import test from 'node:test';
import { FORM_RENEWAL_SIMULATION_AUTHORITY } from './formRenewalSimulationAuthority.js';
import assert from 'node:assert/strict';
import { loadFormMembershipRenewalContext } from './formMembershipRenewalContext.js';
import { resolveFormMembershipOrganizationId } from './formMembershipOwner.js';
import { bindFormPersonalPaymentOwner } from './formPersonalPaymentAuthority.js';
import { snapshotFormMembershipPayment, createReservedFormMembershipIntent,
  historyFromFormPaymentSnapshot, loadFormMembershipPaymentQuote } from './formMembershipPaymentQuote.js';
import { buildAgreementSnapshot, buildMonthlyBillingRequest, computeSubscriptionCollectionDate, resolveDdOffer } from './gocardlessDirectDebit.js';
import { previewFormMembershipRenewal } from './formMembershipRenewalDryRun.js';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { incentiveFieldsFromSavedQuote } from './membershipIncentiveSnapshot.js';
import { saveFormMembershipPaymentQuote } from './formMembershipPaymentQuote.js';

test('mapped personal renewal cannot fall through to organisation checkout', async () => {
  const result = await loadFormMembershipRenewalContext({}, {
    tenantId: 'tenant', memberId: 'member', organizationId: 'org',
    renewalSelection: { configId: 'personal' },
    simulate: () => { throw new Error('Must not price the organisation'); },
  });
  assert.equal(result.renewal.state, 'individual_term_required');
  assert.equal(result.simulation, null);
});

test('mapped form without a personal term quotes a first membership using saved schedule commencement', async () => {
  const f = fixture();
  f.tables.member_membership_history = [];
  f.options.renewalSelection = { configId: 'structure' };
  const result = await loadFormMembershipRenewalContext(f.db, f.options);
  assert.equal(result.renewal.state, 'joining');
  assert.equal(result.simulation.config.id, 'structure');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].options.configId, 'structure');
  assert.equal(f.calls[0].options.termStartDate, undefined);
  assert.equal(result.simulation.formRenewal, undefined);
  assert.equal(f.tables.member_membership_history.length, 0);
});

test('first membership remains blocked for an existing payment agreement or paused owner', async () => {
  for (const paused of [false, true]) {
    const f = fixture({ paused });
    f.tables.member_membership_history = [];
    f.options.renewalSelection = { configId: 'structure' };
    if (!paused) f.tables.membership_billing_agreements.push({
      id: 'agreement', tenant_id: 'tenant', member_id: 'member', status: 'pending',
    });
    const result = await loadFormMembershipRenewalContext(f.db, f.options);
    assert.equal(result.renewal.state, paused ? 'paused' : 'renewal_pending');
    assert.equal(result.simulation, null);
    assert.equal(f.calls.length, 0);
  }
});

test('first membership preserves pricing answers but saved schedule controls the class', async () => {
  const f = fixture();
  f.tables.member_membership_history = [];
  f.options.renewalSelection = { configId: 'structure', fieldId: 'class', value: 'Associate' };
  f.options.fieldOverrides = { class: 'Untrusted', other: 'Price input' };
  await loadFormMembershipRenewalContext(f.db, f.options);
  assert.deepEqual(f.calls[0].options.fieldOverrides, { class: 'Associate', other: 'Price input' });
});

test('first membership refuses failed or incorrectly scoped simulation', async () => {
  for (const simulation of [{ success: false }, { success: true, config: { id: 'other', structure_scope_type: 'member' } },
    { success: true, config: { id: 'structure', structure_scope_type: 'organization' } }]) {
    const f = fixture();
    f.tables.member_membership_history = [];
    f.options.renewalSelection = { configId: 'structure' };
    f.options.simulate = async () => simulation;
    const result = await loadFormMembershipRenewalContext(f.db, f.options);
    assert.equal(result.renewal.state, 'review_required');
    assert.equal(result.simulation, null);
  }
});

test('first membership quote preserves its purchased dates on confirmation without a predecessor election', async () => {
  const f = fixture();
  f.tables.member_membership_history = [];
  f.options.renewalSelection = { configId: 'structure' };
  const { simulation } = await loadFormMembershipRenewalContext(f.db, f.options);
  simulation.paymentSchedule = { term_start_date: '2027-01-01', term_end_date: '2027-12-31', status: 'scheduled' };
  const snapshot = snapshotFormMembershipPayment(simulation, []);
  const history = historyFromFormPaymentSnapshot(snapshot);
  assert.equal(history.term_start_date, '2027-01-01');
  assert.equal(history.term_end_date, '2027-12-31');
  assert.equal(history.membership_successor_election_id, undefined);
});

test('monthly providers consume the same server-selected first-membership quote rather than repricing', async () => {
  for (const filename of ['direct-debit.js', 'monthly-card.js']) {
    const source = readFileSync(new URL(`../_routes/membership/${filename}`, import.meta.url), 'utf8');
    const start = source.indexOf('  const simResult =');
    const end = source.indexOf('\n  if (!simResult.success)', start);
    const simulation = { success: true, config: { id: 'selected-schedule' }, totalWithVat: 71 };
    const context = vm.createContext({
      req: { membershipPaymentContext: { source: 'form-joining', simulation } },
      simulateMembershipForMember() { throw new Error('Must use saved selection'); },
    });
    const result = await vm.runInContext(`(async () => { ${source.slice(start, end)}; return simResult; })()`, context);
    assert.equal(result, simulation);
  }
});

function fixture({ paused = false, election = null, now = '2026-11-01T00:00:00Z' } = {}) {
  const config = { id: 'structure', tenant_id: 'tenant', start_mode: 'fixed_date',
    structure_scope_type: 'member', billing_period: 'annual', renewal_open_days: 60, renewal_grace_days: 7,
    pricing_model: 'flat', online_card_payment: true, dd_enabled: true,
    dd_policy_version: 1, dd_collection_end_policy: 'continue', dd_pricing_policy: 'fixed',
    dd_monthly_amount: 10, dd_instalment_count: 12, currency: 'GBP' };
  const predecessor = { id: 'prior', tenant_id: 'tenant', member_id: 'member',
    term_start_date: '2026-01-01', term_end_date: '2026-12-31', status: 'active', payment_status: 'paid',
    renewal_policy_snapshot: config };
  const tables = { member: [{ id: 'member', tenant_id: 'tenant', membership_paused: paused }],
    member_membership_history: [predecessor], membership_billing_agreements: [],
    membership_tier_config: [config], membership_successor_election: election ? [election] : [] };
  const db = {
    rpc: async () => ({ data: true }),
    from(table) {
      let rows = tables[table] || [];
      return {
        select() { return this; }, order() { return this; },
        eq(k, v) { rows = rows.filter(row => row[k] === v); return this; },
        in(k, values) { rows = rows.filter(row => values.includes(row[k])); return this; },
        async limit(count) { return { data: structuredClone(rows.slice(0, count)) }; },
        async range(first, last) { return { data: structuredClone(rows.slice(first, last + 1)) }; },
        async maybeSingle() { return { data: structuredClone(rows[0] || null) }; },
      };
    },
  };
  const calls = [];
  const simulate = async (tenant, owner, options) => {
    calls.push({ tenant, owner, options });
    return { success: true, config, annualCost: 120, finalCost: 120, totalWithVat: 120,
      currency: 'GBP', vatAmount: 0,
      membershipYear: { label: '2027', start: new Date('2027-01-01'), end: new Date('2027-12-31') } };
  };
  return { db, config, predecessor, calls, tables, options: { tenantId: 'tenant', memberId: 'member', simulate, now: new Date(now) } };
}

test('Former member receives a full-year restart quote after grace without changing historical evidence', async () => {
  const f = fixture({ now: '2027-01-20T12:00:00Z' });
  Object.assign(f.config, { start_mode: 'immediate', structure_field_id: 'class', structure_match_value: 'Full' });
  Object.assign(f.predecessor, { term_key: 'rolling:2026-01-01', membership_renewal_date: '2027-01-01',
    commitment_snapshot: { config: f.config, payment_frequency: 'upfront' } });
  f.tables.member[0].role_id = 'Former';
  f.tables.membership_post_grace_policy = [{ tenant_id: 'tenant', enabled: true }];
  const before = structuredClone(f.predecessor);
  f.options.simulate = async (tenant, member, options) => {
    assert.equal(options.source, 'post-grace-renewal');
    assert.equal(options.postGracePredecessorId, 'prior');
    assert.equal(options.termStartDate, '2027-01-20');
    return { success: true, config: f.config, finalCost: 120, totalWithVat: 120,
      membershipYear: { label: 'rolling:2027-01-20', start: '2027-01-20', end: '2028-01-19' } };
  };
  const result = await loadFormMembershipRenewalContext(f.db, f.options);
  assert.equal(result.renewal.state, 'post_grace_renewal');
  assert.equal(result.renewal.eligible, true);
  assert.equal(result.simulation.paymentSchedule.status, 'pending_payment_setup');
  assert.deepEqual(f.predecessor, before);
});

test('audited unpaid Direct Debit expiry enters the existing form renewal context before original term end', async () => {
  const f = fixture({now:'2026-11-24T12:00:00Z'});
  Object.assign(f.config,{start_mode:'immediate',structure_field_id:'class',structure_match_value:'Full'});
  Object.assign(f.predecessor,{status:'expired',payment_status:'unpaid',config_id:'structure',
    billing_agreement_id:'cancelled-dd',payment_grace_exit_id:'exit',
    term_start_date:'2026-10-01',term_end_date:'2027-09-30',
    term_key:'rolling:2026-10-01',membership_renewal_date:'2027-10-01',
    commitment_snapshot:{config:f.config,payment_frequency:'monthly'}});
  f.tables.membership_billing_agreements=[{id:'cancelled-dd',tenant_id:'tenant',member_id:'member',
    status:'payment_plan_cancelled'}];
  f.tables.membership_post_grace_policy=[{tenant_id:'tenant',enabled:true}];
  const originalRpc=f.db.rpc.bind(f.db);
  f.db.rpc=async(name,args)=>name==='membership_payment_grace_exit_evidence'
    ? {data:{id:'exit',tenant_id:'tenant',member_id:'member',history_id:'prior',agreement_id:'cancelled-dd',
      config_id:'structure',original_term_start_date:'2026-10-01',original_term_end_date:'2027-09-30',
      grace_expires_at:'2026-11-07T07:00:00Z',effective_at:'2026-11-24T11:00:00Z'}}
    : originalRpc(name,args);
  const before=structuredClone(f.predecessor);
  f.options.simulate=async(tenant,member,options)=>{
    assert.equal(options.source,'post-grace-renewal');
    assert.equal(options.postGracePredecessorId,'prior');
    return {success:true,config:f.config,finalCost:120,totalWithVat:120,
      membershipYear:{label:'new',start:new Date('2026-11-24'),end:new Date('2027-11-23')}};
  };
  const result=await loadFormMembershipRenewalContext(f.db,f.options);
  assert.equal(result.renewal.eligible,true);
  assert.equal(result.renewal.state,'post_grace_renewal');
  assert.equal(result.renewal.successorStart,'2026-11-24');
  assert.deepEqual(f.predecessor,before);
});

test('form class choice selects the next-term schedule without changing the predecessor', async () => {
  for (const [from, to] of [['Associate', 'Overseas associate'], ['Overseas associate', 'Associate']]) {
    const f = fixture();
    Object.assign(f.config, { structure_field_id: 'class', structure_match_value: from });
    const target = { ...f.config, id: 'target', structure_match_value: to };
    f.tables.membership_tier_config.push(target);
    const original = structuredClone(f.predecessor);
    f.options.renewalSelection = { fieldId: 'class', value: to, formId: 'form', paymentFieldId: 'payment' };
    f.options.simulate = async (tenant, owner, options) => {
      f.calls.push(options);
      return { success: true, config: target, finalCost: 90, totalWithVat: 90,
        membershipYear: { start: '2027-01-01', end: '2027-12-31' } };
    };
    const result = await loadFormMembershipRenewalContext(f.db, f.options);
    assert.equal(result.renewal.eligible, true);
    assert.equal(result.simulation.config.id, 'target');
    assert.equal(result.simulation.totalWithVat, 90);
    assert.equal(f.calls[0].termStartDate, '2027-01-01');
    assert.equal(f.calls[0][FORM_RENEWAL_SIMULATION_AUTHORITY].configId, 'target');
    assert.deepEqual(f.calls[0].fieldOverrides, { class: to });
    assert.deepEqual(result.simulation.formRenewal.selection, f.options.renewalSelection);
    assert.deepEqual(f.predecessor, original);
    const election = { id: 'reserved', tenant_id: 'tenant', member_id: 'member',
      previous_term_id: 'prior', status: 'reserved', origin: 'form', payment_method: 'upfront',
      term_start_date: '2027-01-01', term_end_date: '2027-12-31',
      quote: { payerMemberId: 'member', simulation: result.simulation } };
    f.tables.membership_successor_election.push(election);
    // Once reserved, answer edits must not reprice the provider's payment.
    f.options.renewalSelection.value = from;
    const resumed = await loadFormMembershipRenewalContext(f.db, f.options);
    assert.equal(resumed.renewal.state, 'renewal_pending');
    assert.equal(resumed.simulation.config.id, 'target');
    assert.equal(resumed.simulation.formRenewal.selection.value, to);
    assert.equal(f.calls.length, 1);
  }
});

test('ambiguous or missing class schedules never fall back to the old class', async () => {
  for (const copies of [0, 2]) {
    const f = fixture();
    Object.assign(f.config, { structure_field_id: 'class', structure_match_value: 'Associate' });
    for (let i = 0; i < copies; i++) f.tables.membership_tier_config.push({
      ...f.config, id: `target-${i}`, structure_match_value: 'Overseas associate',
    });
    f.options.renewalSelection = { fieldId: 'class', value: 'Overseas associate' };
    const result = await loadFormMembershipRenewalContext(f.db, f.options);
    assert.equal(result.renewal.eligible, false);
    assert.equal(result.simulation, null);
    assert.equal(f.calls.length, 0);
  }
});

test('explicit schedule selection uses its ID even when multiple schedules share the same class', async () => {
  const f = fixture();
  Object.assign(f.config, { structure_field_id: 'class', structure_match_value: 'Associate' });
  const target = { ...f.config, id: 'target', structure_match_value: 'Overseas associate' };
  f.tables.membership_tier_config.push(target, { ...target, id: 'another-overseas-schedule' });
  f.options.renewalSelection = { configId: 'target', fieldId: 'class', value: 'Overseas associate' };
  f.options.simulate = async (_tenant, _member, options) => {
    assert.equal(options.configId, 'target');
    assert.equal(options.termStartDate, '2027-01-01');
    return { success: true, config: target, finalCost: 75, totalWithVat: 75,
      membershipYear: { start: '2027-01-01', end: '2027-12-31' } };
  };
  const result = await loadFormMembershipRenewalContext(f.db, f.options);
  assert.equal(result.simulation.config.id, 'target');
  target.effective_to = '2026-12-31';
  const unavailable = await loadFormMembershipRenewalContext(f.db, f.options);
  assert.equal(unavailable.simulation, null);
  assert.equal(unavailable.renewal.eligible, false);
});

for (const method of ['monthly_card', 'direct_debit']) {
  test(`${method} form re-entry preserves pending election after successor history has started`, async () => {
    const f = fixture();
    const { simulation } = await loadFormMembershipRenewalContext(f.db, f.options);
    const election = { id: 'elected', tenant_id: 'tenant', member_id: 'member', previous_term_id: 'prior',
      status: 'reserved', origin: 'form', payment_method: method,
      term_start_date: '2027-01-01', term_end_date: '2027-12-31',
      quote: { payerMemberId: 'member', simulation } };
    f.tables.membership_successor_election.push(election);
    f.tables.member_membership_history.push({ id: 'next', tenant_id: 'tenant', member_id: 'member',
      term_start_date: '2027-01-01', term_end_date: '2027-12-31', status: 'pending_payment_setup',
      payment_status: 'unpaid', membership_successor_election_id: election.id, billing_agreement_id: 'agreement' });
    f.tables.membership_billing_agreements.push({ id: 'agreement', tenant_id: 'tenant', member_id: 'member',
      status: 'payment_setup_required', membership_successor_election_id: election.id });
    const api = readFileSync(new URL('../_routes/forms/membership-payment.js', import.meta.url), 'utf8');
    const start = api.indexOf('async function handlePost(');
    const handler = api.slice(start, api.indexOf('\nasync function ', start + 1)).replaceAll('import(', '__import(');
    for (const date of ['2027-01-01', '2027-01-12']) {
      const options = { ...f.options, now: new Date(date) };
      const restored = await loadFormMembershipRenewalContext(f.db, options);
      assert.equal(restored.election.id, election.id);
      assert.deepEqual(JSON.parse(JSON.stringify(restored.simulation)), JSON.parse(JSON.stringify(simulation)));
      assert.equal(restored.renewal.currentEnd, '2026-12-31');
      let routed = false;
      class Clock extends Date { constructor(value) { super(value ?? `${date}T12:00:00Z`); } }
      const sandbox = vm.createContext({ Date: Clock,
        bindFormPersonalPaymentOwner,
        resolveFormMembershipOrganizationId,
        supabase: f.db,
        beginRenewalProviderWork: async () => 'operation',
        finishRenewalProviderWork: async () => true,
        getMemberById: async () => ({ id: 'member', tenant_id: 'tenant', organization_id: 'affiliated-org' }),
        renewalContext: () => loadFormMembershipRenewalContext(f.db, options),
        resolveDirectDebitOption: async () => ({}), resolveCardMonthlyOption: async () => ({}),
        checkApproval: async () => ({ blocked: false }),
        reserveFormSuccessor: async context => {
          assert.equal(context.election.id, election.id); return context.election;
        },
        __import: async () => ({ default: async (req, res) => {
          routed = true;
          assert.equal(req.body.organizationId, undefined);
          assert.equal(req.membershipPaymentContext.electionId, election.id);
           assert.deepEqual(JSON.parse(JSON.stringify(req.membershipPaymentContext.simulation)), JSON.parse(JSON.stringify(simulation)));
          return res.json({ resumed: true });
        } }),
      });
      vm.runInContext(handler, sandbox);
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; } };
      await sandbox.handlePost({ body: { memberId: 'member', action:
        method === 'monthly_card' ? 'start_monthly_card' : 'start_direct_debit' } }, res, 'tenant');
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      assert.equal(routed, true);
    }
    f.tables.member[0].membership_paused = true;
    assert.equal((await loadFormMembershipRenewalContext(f.db,
      { ...f.options, now: new Date('2027-01-12') })).simulation, null);
  });
}

test('agent preview uses real successor pricing and collection builders without external effects', async () => {
  const f = fixture();
  const { simulation } = await loadFormMembershipRenewalContext(f.db, f.options);
  const input = { evidence: { tenantId: 'tenant', memberId: 'member', histories: [f.predecessor],
    agreements: [], successorConfig: f.config }, simulation, now: '2026-11-01' };
  const original = JSON.stringify(input);
  const upfront = previewFormMembershipRenewal({ ...input, method: 'upfront' });
  assert.equal(upfront.proposedEffects[1].amountMinor, 12000);
  assert.equal(upfront.proposedEffects[1].paymentTiming, 'immediate');
  assert.equal(upfront.successor.activation, 'scheduled');
  assert.equal(upfront.successor.end, '2027-12-31');
  const dd = previewFormMembershipRenewal({ ...input, method: 'direct_debit',
    providerEarliestChargeDate: '2026-11-05' });
  assert.equal(dd.proposedEffects[1].initialCollectionMinor, 0);
  assert.equal(dd.proposedEffects[1].settledPayment, false);
  assert.equal(dd.proposedEffects[2].requestedFirstDate, '2027-01-01');
  assert.equal(dd.proposedEffects[2].actualExpectedCollectionDate, null);
  assert.deepEqual(dd.executedEffects, []);
  const delayed = previewFormMembershipRenewal({ ...input, method: 'direct_debit',
    providerEarliestChargeDate: '2027-01-07' });
  assert.equal(delayed.proposedEffects[2].requestedFirstDate, '2027-01-07');
  assert.equal(JSON.stringify(input), original);
  assert.deepEqual(previewFormMembershipRenewal({ ...input, method: 'direct_debit',
    evidence: { ...input.evidence, paused: true } }).proposedEffects, []);
  const ddEvidence = structuredClone(input.evidence);
  ddEvidence.histories[0].billing_agreement_id = 'old-dd';
  ddEvidence.histories[0].payment_status = 'partially_paid';
  ddEvidence.agreements = [{ id: 'old-dd', tenant_id: 'tenant', member_id: 'member',
    status: 'active', provider: 'gocardless', metadata: { dd: {
      collection_policy: { version: 1, end_policy: 'continue', pricing_policy: 'fixed' },
    } } }];
  const reverse = previewFormMembershipRenewal({ ...input, evidence: ddEvidence, method: 'upfront' });
  assert.equal(reverse.assessment.state, 'continuing_arrangement');
  assert.equal(reverse.currentTerm.paymentStatus, 'partially_paid');
  assert.equal(reverse.currentTerm.existingAgreementPreserved, true);
  assert.equal(reverse.currentTerm.alterInstalments, false);
  assert.equal(reverse.proposedEffects[1].amountMinor, 12000);
});

test('60 days early resolves full successor year from saved policy and quotes full upfront price', async () => {
  const f = fixture();
  const before = structuredClone(f.predecessor);
  const { renewal, simulation } = await loadFormMembershipRenewalContext(f.db, f.options);
  assert.equal(renewal.state, 'eligible_renewal');
  assert.equal(renewal.successorStart, '2027-01-01');
  assert.equal(renewal.successorEnd, '2027-12-31');
  assert.equal(f.calls[0].options.asOfDate, '2027-01-01');
  assert.equal(simulation.totalWithVat, 120);
  assert.equal(simulation.paymentSchedule.status, 'scheduled');
  assert.deepEqual(f.predecessor, before);
  const frozen = snapshotFormMembershipPayment(simulation, []);
  assert.equal(frozen.simResult.paymentSchedule.term_start_date, '2027-01-01');
  assert.equal(frozen.simResult.totalWithVat, 120);
});

test('early DD authorization is mandate-only and collection lower bound follows successor, including delayed authorization', async () => {
  const f = fixture();
  const { simulation } = await loadFormMembershipRenewalContext(f.db, f.options);
  const snapshot = buildAgreementSnapshot({
    offer: resolveDdOffer(simulation), simResult: simulation, acceptedAt: '2026-11-01T00:00:00Z',
  });
  assert.equal(buildMonthlyBillingRequest({ snapshot }).paymentAmountMinor, undefined);
  assert.equal(snapshot.commitment.term_start_date, '2027-01-01');
  assert.equal(computeSubscriptionCollectionDate(snapshot, '2026-11-05', null, '2026-11-01').startDate, '2027-01-01');
  assert.equal(computeSubscriptionCollectionDate(snapshot, '2027-01-07', null, '2027-01-03').startDate, '2027-01-07');
  assert.equal(f.predecessor.payment_status, 'paid');
});

test('a reserved quote cannot resume a paused membership and is not repriced', async () => {
  const election = { id: 'election', tenant_id: 'tenant', member_id: 'member', previous_term_id: 'prior',
    status: 'reserved', payment_method: 'upfront', quote: { simulation: { totalWithVat: 123 } } };
  const f = fixture({ election });
  const pending = await loadFormMembershipRenewalContext(f.db, f.options);
  assert.equal(pending.renewal.state, 'renewal_pending');
  assert.equal(pending.simulation.totalWithVat, 123);
  assert.equal(f.calls.length, 0);
  const paused = fixture({ election, paused: true });
  assert.deepEqual(await loadFormMembershipRenewalContext(paused.db, paused.options),
    { renewal: { state: 'paused', eligible: false }, simulation: null });
});

test('early upfront intent takes the full successor amount immediately; callback-first recovery keeps saved dates', async () => {
  const f = fixture();
  const { simulation } = await loadFormMembershipRenewalContext(f.db, f.options);
  simulation.formRenewalElectionId = 'elected';
  const quote = snapshotFormMembershipPayment(simulation, []);
  quote.paymentIntentParams = { amount: 12000, currency: 'gbp',
    metadata: { tenant_id: 'tenant', member_id: 'member', membership_year: '2027' } };
  const reservation = { id: 'saved', tenant_id: 'tenant', member_id: 'member',
    created_at: '2026-11-01T00:00:00Z', quote };
  const bindings = [];
  const db = {
    rpc: async (name, args) => { bindings.push({ name, args }); return { data: true }; },
    from() { return { select() { return this; }, eq() { return this; },
      async maybeSingle() { return { data: reservation }; } }; },
  };
  let charged;
  const stripe = { accounts: { retrieve: async () => ({ id: 'acct_fixture' }) }, paymentIntents: { async create(params, options) {
    assert.equal(params.amount, 12000);
    assert.equal(params.capture_method, undefined, 'not a deferred/manual capture');
    assert.equal(options.idempotencyKey, 'membership-quote:saved');
    charged = { id: 'pi_saved', ...params };
    // Simulate the signed webhook arriving before the browser-side bind.
    const loaded = await loadFormMembershipPaymentQuote(db, charged);
    const history = historyFromFormPaymentSnapshot(loaded);
    assert.equal(history.term_start_date, '2027-01-01');
    assert.equal(history.term_end_date, '2027-12-31');
    assert.equal(history.status, 'scheduled');
    assert.equal(history.membership_successor_election_id, 'elected');
    assert.equal(history.total_with_vat, 120);
    return charged;
  } } };
  assert.equal((await createReservedFormMembershipIntent(db, stripe, reservation, '2026-11-01')).id, 'pi_saved');
  const intentBindings = bindings.filter(entry => entry.name === 'bind_form_membership_payment_quote');
  assert.equal(intentBindings.length, 2, 'webhook and response bind the same intent');
  assert.ok(intentBindings.every(entry => entry.args.p_payment_intent_id === 'pi_saved'));
  assert.equal(bindings[0].name, 'begin_membership_successor_provider_work');
  assert.equal(bindings.at(-1).name, 'finish_membership_successor_provider_work');
  assert.equal(f.predecessor.term_end_date, '2026-12-31');
});

test('actual form create request charges the full successor while current paid history remains unchanged', async () => {
  const f = fixture();
  const resolved = await loadFormMembershipRenewalContext(f.db, f.options);
  const before = structuredClone(f.predecessor);
  const api = readFileSync(new URL('../_routes/forms/membership-payment.js', import.meta.url), 'utf8');
  const start = api.indexOf('async function handlePost(');
  const handler = api.slice(start, api.indexOf('\nasync function ', start + 1)).replaceAll('import(', '__import(');
  let saved, charged;
  const stripe = { accounts: { retrieve: async () => ({ id: 'acct_fixture' }) }, paymentIntents: { async create(params, options) {
    charged = { params, options };
    return { id: 'pi_successor', client_secret: 'fixture-only' };
  } } };
  const db = { from: f.db.from.bind(f.db), async rpc(name, args) {
    if (name === 'begin_membership_successor_provider_work') return { data: 'operation' };
    if (name === 'finish_membership_successor_provider_work') return { data: true };
    if (name === 'save_elected_form_membership_quote') {
      saved = { id: 'quote', tenant_id: 'tenant', member_id: 'member',
        created_at: new Date().toISOString(), quote: args.p_quote };
      return { data: saved };
    }
    assert.equal(name, 'bind_form_membership_payment_quote');
    return { data: true };
  } };
  const credentials = {
    getStripeCredentials: async () => ({ secret_key: 'sk_test_fixture', publishable_key: 'pk_test_fixture' }),
    prepareRequiredStripeCustomer: async () => ({ ok: true, customer: { id: 'customer' } }),
  };
  const context = vm.createContext({
    resolveFormMembershipOrganizationId,
    console, Date, supabase: db, STRIPE_MIN_CENTS: { gbp: 30 },
    getMemberById: async () => ({ id: 'member', tenant_id: 'tenant', organization_id: 'affiliated-org' }),
    renewalContext: async () => resolved,
    snapshotFormMembershipPayment, saveFormMembershipPaymentQuote,
    createReservedFormMembershipIntent, incentiveFieldsFromSavedQuote,
    computeAddonTotals: () => ({ subtotal: 0, vat: 0, total: 0 }),
    isZeroDueMembership: sim => sim.totalWithVat === 0,
    checkApproval: async () => ({ blocked: false }),
    reserveFormSuccessor: async () => ({ id: 'election', quote: {
      payerMemberId: 'member', simulation: resolved.simulation, addonLines: [],
    } }),
    async __import(path) {
      if (path.includes('stripeCredentials')) return credentials;
      if (path === 'stripe') return { default: class { constructor() { return stripe; } } };
      if (path.includes('monthly-card')) return { annualPaymentBlockedByOpenPlan: async args => {
        assert.equal(args.yearLabel, '2027', 'old-term DD may not block the successor');
        return null;
      } };
      throw new Error(`Unexpected import ${path}`);
    },
  });
  vm.runInContext(handler, context);
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; } };
  await context.handlePost({ body: { action: 'create_payment', memberId: 'member',
    configId: 'browser-cannot-replace-successor', fieldOverrides: {} } }, response, 'tenant');
  assert.equal(response.statusCode, 200, JSON.stringify(response.body));
  assert.equal(charged.params.amount, 12000);
  assert.equal(charged.params.capture_method, undefined);
  assert.equal(saved.quote.simResult.paymentSchedule.term_start_date, '2027-01-01');
  assert.equal(saved.quote.simResult.paymentSchedule.term_end_date, '2027-12-31');
  assert.equal(saved.quote.simResult.paymentSchedule.status, 'scheduled');
  assert.deepEqual(f.predecessor, before);
});
test('confirmed-cancelled Direct Debit enters the restart context before term end without a grace exit', async () => {
  const f = fixture({now:'2026-11-25T12:00:00Z'});
  Object.assign(f.config,{start_mode:'immediate',structure_field_id:'class',structure_match_value:'Full'});
  Object.assign(f.predecessor,{status:'active',payment_status:'partial',config_id:'structure',
    billing_agreement_id:'cancelled-dd',term_start_date:'2026-10-01',term_end_date:'2027-09-30',
    term_key:'rolling:2026-10-01',membership_renewal_date:'2027-10-01',
    commitment_snapshot:{config:f.config,payment_frequency:'monthly'}});
  f.tables.membership_billing_agreements=[{id:'cancelled-dd',tenant_id:'tenant',member_id:'member',
    status:'payment_plan_cancelled',provider:'gocardless'}];
  f.tables.membership_post_grace_policy=[{tenant_id:'tenant',enabled:true}];
  const originalRpc=f.db.rpc.bind(f.db);
  let evidence=null;
  f.db.rpc=async(name,args)=>name==='membership_cancelled_dd_restart_evidence'
    ? {data:evidence} : originalRpc(name,args);
  f.options.simulate=async(tenant,member,options)=>{
    assert.equal(options.source,'post-grace-renewal');
    assert.equal(options.postGracePredecessorId,'prior');
    return {success:true,config:f.config,finalCost:120,totalWithVat:120,
      membershipYear:{label:'new',start:new Date('2026-11-25'),end:new Date('2027-11-24')}};
  };
  const before=structuredClone(f.predecessor);
  assert.notEqual((await loadFormMembershipRenewalContext(f.db,f.options)).renewal.state,'post_grace_renewal',
    'cancelled statuses without confirmed database evidence do not qualify');
  evidence={tenant_id:'tenant',member_id:'member',history_id:'prior',agreement_id:'cancelled-dd',plan_id:'plan',
    agreement_status:'payment_plan_cancelled',plan_status:'payment_plan_cancelled',mandate_status:'cancelled',supersession:null};
  const result=await loadFormMembershipRenewalContext(f.db,f.options);
  assert.equal(result.renewal.eligible,true);
  assert.equal(result.renewal.state,'post_grace_renewal');
  assert.equal(result.renewal.cancelledDirectDebit,true);
  assert.equal(result.renewal.successorStart,'2026-11-25');
  assert.deepEqual(f.predecessor,before,'the cancelled term and its debt are not changed');
});
test('confirmed-cancelled monthly card plan enters the restart context before term end', async () => {
  const f = fixture({now:'2026-11-25T12:00:00Z'});
  Object.assign(f.config,{start_mode:'immediate',structure_field_id:'class',structure_match_value:'Full'});
  Object.assign(f.predecessor,{status:'active',payment_status:'partial',config_id:'structure',
    billing_agreement_id:'cancelled-card',term_start_date:'2026-10-01',term_end_date:'2027-09-30',
    term_key:'rolling:2026-10-01',membership_renewal_date:'2027-10-01',
    commitment_snapshot:{config:f.config,payment_frequency:'monthly'}});
  f.tables.membership_billing_agreements=[{id:'cancelled-card',tenant_id:'tenant',member_id:'member',
    status:'payment_overdue',provider:'stripe',metadata:{card:{kind:'monthly_card'}}}];
  f.tables.membership_post_grace_policy=[{tenant_id:'tenant',enabled:true}];
  const originalRpc=f.db.rpc.bind(f.db);
  let evidence=null;
  f.db.rpc=async(name,args)=>name==='membership_cancelled_dd_restart_evidence'
    ? {data:evidence} : originalRpc(name,args);
  f.options.simulate=async(tenant,member,options)=>{
    assert.equal(options.source,'post-grace-renewal');
    return {success:true,config:f.config,finalCost:120,totalWithVat:120,
      membershipYear:{label:'new',start:new Date('2026-11-25'),end:new Date('2027-11-24')}};
  };
  const before=structuredClone(f.predecessor);
  assert.notEqual((await loadFormMembershipRenewalContext(f.db,f.options)).renewal.state,'post_grace_renewal',
    'an open card agreement without confirmed Stripe cancellation does not qualify');
  evidence={provider:'stripe',tenant_id:'tenant',member_id:'member',history_id:'prior',agreement_id:'cancelled-card',
    plan_id:'plan',agreement_status:'payment_overdue',plan_status:'payment_plan_cancelled',
    stripe_subscription_id:'sub_1',cancellation_confirmed_at:'2026-11-20T09:00:00Z',supersession:null};
  const result=await loadFormMembershipRenewalContext(f.db,f.options);
  assert.equal(result.renewal.eligible,true);
  assert.equal(result.renewal.state,'post_grace_renewal');
  assert.equal(result.renewal.cancelledCardPlan,true);
  assert.equal(result.renewal.successorStart,'2026-11-25');
  assert.deepEqual(f.predecessor,before,'the cancelled term and its debt are not changed');
});
test('Stripe-confirmed cancelled card plan restarts even while its active agreement makes ordinary renewal eligible', async () => {
  for (const endPolicy of ['continue', 'stop']) {
    const f = fixture({now:'2026-11-01T12:00:00Z'});
    Object.assign(f.config,{start_mode:'immediate',structure_field_id:'class',structure_match_value:'Full'});
    Object.assign(f.predecessor,{payment_status:'partial',billing_agreement_id:'card',
      commitment_snapshot:{config:f.config,payment_frequency:'monthly'}});
    // Stripe ended the subscription; the agreement is still 'active' with a valid saved policy.
    f.tables.membership_billing_agreements=[{id:'card',tenant_id:'tenant',member_id:'member',status:'active',
      provider:'stripe',metadata:{card:{kind:'monthly_card',
        collection_policy:{version:1,end_policy:endPolicy,pricing_policy:'fixed'}}}}];
    f.tables.membership_post_grace_policy=[{tenant_id:'tenant',enabled:true}];
    const originalRpc=f.db.rpc.bind(f.db);
    let evidence=null;
    f.db.rpc=async(name,args)=>name==='membership_cancelled_dd_restart_evidence'
      ? {data:evidence} : originalRpc(name,args);
    const ordinarySimulate=f.options.simulate;
    f.options.simulate=async(tenant,member,options)=>options.source==='post-grace-renewal'
      ? {success:true,config:f.config,finalCost:120,totalWithVat:120,
        membershipYear:{label:'new',start:new Date('2026-11-01'),end:new Date('2027-10-31')}}
      : ordinarySimulate(tenant,member,options);
    const before=structuredClone(f.predecessor);
    const ordinary=await loadFormMembershipRenewalContext(f.db,f.options);
    assert.equal(ordinary.renewal.eligible,true,`${endPolicy}: unconfirmed cancellation keeps ordinary renewal`);
    assert.notEqual(ordinary.renewal.state,'post_grace_renewal');
    assert.equal(ordinary.renewal.successorStart,'2027-01-01');
    evidence={provider:'stripe',tenant_id:'tenant',member_id:'member',history_id:'prior',agreement_id:'card',
      plan_id:'plan',agreement_status:'active',plan_status:'payment_plan_cancelled',
      stripe_subscription_id:'sub_1',cancellation_confirmed_at:'2026-10-20T09:00:00Z',supersession:null};
    const result=await loadFormMembershipRenewalContext(f.db,f.options);
    assert.equal(result.renewal.eligible,true,endPolicy);
    assert.equal(result.renewal.state,'post_grace_renewal',`${endPolicy}: restart replaces the next-term journey`);
    assert.equal(result.renewal.cancelledCardPlan,true);
    assert.equal(result.renewal.commencementBasis,'confirmed_payment');
    assert.equal(result.renewal.successorStart,'2026-11-01','payment-dated restart starts today');
    assert.deepEqual(f.predecessor,before,'the cancelled term and its debt are not changed');
  }
});

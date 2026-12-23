import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJoiningJourney } from './membershipJoiningJourney.js';
import { applyRenewalJourney } from './membershipRenewalJourney.js';
import { normalizeCanvasMembershipSummary } from '../../client/src/lib/canvasMembershipData.js';

const TENANT = 'tenant-1';
const FORM_ID = 'ab2d6278-686c-4604-be28-05d4bb328e03';
const OWNER = { id: 'member-1', tenant_id: TENANT, organization_id: null };

function createJoiningDb(overrides = {}) {
  const tables = {
    membership_joining_journey: [{ tenant_id: TENANT, form_id: FORM_ID, revision: 1 }],
    form: [{
      id: FORM_ID,
      tenant_id: TENANT,
      slug: 'getting-started-with-bnms',
      is_active: true,
      require_authentication: false,
      form_type: 'standard',
      ai_journey_settings: { enabled: true, default_mode: 'ai', allow_standard_fallback: true },
    }],
    ...overrides,
  };
  return {
    from(table) {
      const filters = [];
      let start = 0;
      let end = Infinity;
      const run = () => ({
        data: (tables[table] || []).filter((r) => filters.every((f) => f(r))).slice(start, end + 1),
        error: null,
      });
      const q = {
        select() { return q; },
        eq(k, v) { filters.push((r) => r[k] === v); return q; },
        is(k, v) { filters.push((r) => (r[k] ?? null) === v); return q; },
        in(k, v) { filters.push((r) => v.includes(r[k])); return q; },
        order() { return q; },
        range(a, b) { start = a; end = b; return q; },
        limit(n) { end = n - 1; return q; },
        maybeSingle() { const r = run(); return Promise.resolve({ ...r, data: r.data[0] || null }); },
        then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
      };
      return q;
    },
  };
}

test('joining journey appends &mode=ai when enabled, while checkout recovery strictly stays on standard form', async () => {
  const eligibleResult = await loadJoiningJourney(createJoiningDb(), { tenantId: TENANT, owner: OWNER });
  assert.equal(eligibleResult.eligible, true);
  assert.equal(eligibleResult.aiJourney, true);
  assert.equal(eligibleResult.entryHref, '/FormView?slug=getting-started-with-bnms&mode=ai');

  // Unfinished initial checkout recovery MUST NOT be routed into AI chat mode
  const recoveryResult = await loadJoiningJourney(
    createJoiningDb({
      membership_billing_agreements: [{
        id: 'agr-1',
        tenant_id: TENANT,
        member_id: OWNER.id,
        provider: 'stripe',
        status: 'payment_setup_required',
        stripe_checkout_session_id: 'cs_test_123',
      }],
    }),
    { tenantId: TENANT, owner: OWNER },
  );
  assert.equal(recoveryResult.eligible, false);
  assert.equal(recoveryResult.recovery, true);
  assert.equal(recoveryResult.aiJourney, undefined);
  assert.equal(recoveryResult.entryHref, '/FormView?slug=getting-started-with-bnms');
});

test('renewal journey appends &mode=ai for enabled questionnaire/post-grace forms while preserving same_schedule', async () => {
  const form = {
    id: FORM_ID,
    tenant_id: TENANT,
    slug: 'renewing-with-bnms',
    is_active: true,
    require_authentication: true,
    form_type: 'standard',
    ai_journey_settings: { enabled: true, default_mode: 'ai' },
  };
  const makeDb = (setting) => ({
    from(table) {
      const q = {
        select() { return q; },
        eq() { return q; },
        maybeSingle() {
          return Promise.resolve({
            data: table === 'form' ? form : table === 'membership_renewal_journey' ? setting : null,
            error: null,
          });
        },
      };
      return q;
    },
  });

  // Questionnaire mode with AI Journey enabled
  const qResult = await applyRenewalJourney(
    makeDb({ mode: 'questionnaire', form_id: FORM_ID, post_grace_form_id: null, revision: 1 }),
    TENANT,
    { eligible: true },
  );
  assert.equal(qResult.journeyMode, 'questionnaire');
  assert.equal(qResult.aiJourney, true);
  assert.equal(qResult.entryHref, '/FormView?slug=renewing-with-bnms&mode=ai');

  // same_schedule mode remains strictly unchanged
  const sameResult = await applyRenewalJourney(
    makeDb({ mode: 'same_schedule', form_id: FORM_ID, post_grace_form_id: null, revision: 1 }),
    TENANT,
    { eligible: true },
  );
  assert.equal(sameResult.entryHref, undefined);
  assert.equal(sameResult.aiJourney, undefined);

  // Post-grace restart with AI Journey enabled
  const postGraceResult = await applyRenewalJourney(
    makeDb({ mode: 'same_schedule', form_id: null, post_grace_form_id: FORM_ID, revision: 1 }),
    TENANT,
    { eligible: true, state: 'post_grace_renewal' },
  );
  assert.equal(postGraceResult.aiJourney, true);
  assert.equal(postGraceResult.entryHref, '/FormView?slug=renewing-with-bnms&mode=ai');
});

test('normalizeCanvasMembershipSummary accepts &mode=ai on joining/renewal and rejects it on paymentRecovery', () => {
  const normalized = normalizeCanvasMembershipSummary({
    joining: {
      eligible: true,
      aiJourney: true,
      entryHref: '/FormView?slug=getting-started-with-bnms&mode=ai',
    },
    renewal: {
      eligible: true,
      journeyMode: 'questionnaire',
      aiJourney: true,
      entryHref: '/FormView?slug=renewing-with-bnms&mode=ai',
    },
    paymentRecovery: {
      available: true,
      entryHref: '/FormView?slug=renewing-with-bnms&mode=ai',
    },
  });

  assert.equal(normalized.joining.entryHref, '/FormView?slug=getting-started-with-bnms&mode=ai');
  assert.equal(normalized.joining.aiJourney, true);
  assert.equal(normalized.renewal.entryHref, '/FormView?slug=renewing-with-bnms&mode=ai');
  assert.equal(normalized.renewal.aiJourney, true);
  // paymentRecovery must NEVER accept &mode=ai
  assert.equal(normalized.paymentRecovery.available, false);
  assert.equal(normalized.paymentRecovery.entryHref, '');
});

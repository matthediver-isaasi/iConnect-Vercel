import test from 'node:test';
import assert from 'node:assert/strict';
import { createFormAiJourneyHandler } from '../_routes/forms/ai-journey.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const ROOT_ID = '22222222-2222-4222-8222-222222222222';
const DEST_ID = '33333333-3333-4333-8333-333333333333';

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function makeGraph({ requireAuth = false, enabled = true } = {}) {
  const rootForm = {
    id: ROOT_ID,
    tenant_id: TENANT_ID,
    name: 'Membership Start',
    slug: 'membership-start',
    is_active: true,
    require_authentication: requireAuth,
    form_type: 'standard',
    ai_journey_settings: { enabled, default_mode: 'ai', allow_standard_fallback: true },
    fields: [
      { id: 'q_type', label: 'Membership type', type: 'radio', required: true, options: ['Full', 'Trainee'] },
    ],
    visibility_rules: [
      {
        id: 'r1',
        conditions: [{ field_id: 'q_type', operator: 'equals', value: 'Full' }],
        actions: [{ id: 'a1', action_type: 'open_form', destination_form_id: DEST_ID, mappings: [] }],
      },
    ],
  };

  const destForm = {
    id: DEST_ID,
    tenant_id: TENANT_ID,
    name: 'Full Application',
    slug: 'full-application',
    is_active: true,
    require_authentication: false,
    form_type: 'standard',
    fields: [
      { id: 'd_email', label: 'Email', type: 'email', required: true },
      { id: 'd_terms', label: 'Terms', type: 'terms_conditions', required: true },
    ],
    visibility_rules: [],
  };

  return {
    tenantId: TENANT_ID,
    rootFormId: ROOT_ID,
    rootForm,
    aiJourneySettings: rootForm.ai_journey_settings,
    isAuthenticated: true,
    formsById: new Map([[ROOT_ID, rootForm], [DEST_ID, destForm]]),
    edgesBySourceId: new Map([
      [ROOT_ID, [{
        actionId: 'a1',
        rule: rootForm.visibility_rules[0],
        targetFormId: DEST_ID,
        targetSlug: destForm.slug,
        targetName: destForm.name,
        requiresAuthentication: false,
        mappings: [],
      }]],
      [DEST_ID, []],
    ]),
    lmicCodes: [],
    activeConfigs: [],
  };
}

test('enforces root form require_authentication and tenant boundaries', async () => {
  const handler = createFormAiJourneyHandler({
    db: {},
    resolveTenantFromRequest: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => ({ isAuthenticated: false, tenantId: null }),
    loadFormJourneyGraph: async ({ isAuthenticated }) => (
      isAuthenticated
        ? { ok: true, graph: makeGraph({ requireAuth: true }) }
        : { ok: false, status: 401, error: 'Authentication required' }
    ),
  });

  const res = mockRes();
  await handler({ method: 'POST', body: { action: 'init', root_form_id: ROOT_ID } }, res);
  assert.equal(res.statusCode, 401);
  assert.match(res.body.error, /Authentication required/i);

  const mismatchHandler = createFormAiJourneyHandler({
    db: {},
    resolveTenantFromRequest: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => ({ tenantMismatch: true }),
  });
  const res2 = mockRes();
  await mismatchHandler({ method: 'POST', body: { action: 'init', root_form_id: ROOT_ID } }, res2);
  assert.equal(res2.statusCode, 401);
});

test('enforces durable rate limiting and returns 429 without calling LLM when denied', async () => {
  let llmCalled = false;
  const handler = createFormAiJourneyHandler({
    db: {},
    resolveTenantFromRequest: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => ({ isAuthenticated: false, tenantId: TENANT_ID }),
    resolveFormAccess: async () => ({ allowed: true }),
    loadFormJourneyGraph: async () => ({ ok: true, graph: makeGraph() }),
    getOpenAiClient: () => ({
      chat: {
        completions: {
          create: async () => { llmCalled = true; return {}; },
        },
      },
    }),
    reserveFormAiJourneyUsage: async () => ({
      allowed: false,
      status: 429,
      code: 'FORM_AI_JOURNEY_RATE_LIMITED',
      error: 'Hourly limit reached',
    }),
  });

  const res = mockRes();
  await handler({
    method: 'POST',
    body: { action: 'turn', root_form_id: ROOT_ID, message: 'I want to join as a Full member' },
    headers: {},
  }, res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.code, 'FORM_AI_JOURNEY_RATE_LIMITED');
  assert.equal(llmCalled, false);
});

test('destination access_policy denial returns 403 without exposing destination fields or quotes', async () => {
  const graph = makeGraph();
  graph.formsById.delete(DEST_ID);
  graph.edgesBySourceId.set(ROOT_ID, [{
    actionId: 'a1',
    rule: graph.rootForm.visibility_rules[0],
    targetFormId: DEST_ID,
    targetSlug: 'full-application',
    targetName: 'Full Application',
    requiresAuthentication: false,
    accessDenied: { allowed: false, status: 403, code: 'FORM_ACCESS_DENIED', error: 'Not permitted for your role' },
    mappings: [],
  }]);

  const handler = createFormAiJourneyHandler({
    db: {},
    resolveTenantFromRequest: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    resolveFormAccess: async () => ({ allowed: true }),
    loadFormJourneyGraph: async () => ({ ok: true, graph }),
  });

  const res = mockRes();
  await handler({
    method: 'POST',
    body: { action: 'evaluate', root_form_id: ROOT_ID, root_answers: { q_type: 'Full' } },
    headers: {},
  }, res);
  assert.equal(res.statusCode, 403);
});

test('conversational turn extracts validated answers, transitions across open_form, returns authoritative quote, and finalizes usage', async () => {
  const finishedStatuses = [];
  const handler = createFormAiJourneyHandler({
    db: {},
    resolveTenantFromRequest: async () => ({ id: TENANT_ID }),
    getTenantContext: async () => ({ isAuthenticated: true, tenantId: TENANT_ID }),
    getSessionMember: async () => ({ id: 'member-1' }),
    resolveFormAccess: async () => ({ allowed: true }),
    loadFormJourneyGraph: async () => ({ ok: true, graph: makeGraph() }),
    reserveFormAiJourneyUsage: async () => ({
      allowed: true,
      reservationId: 'res-123',
      usageTable: 'form_ai_journey',
      usageKind: 'form_ai_journey',
    }),
    finishFormAiJourneyUsage: async ({ status, inputTokens, outputTokens }) => {
      finishedStatuses.push({ status, inputTokens, outputTokens });
    },
    buildGraphRateCatalog: async () => [],
    resolveJourneyLiveQuote: async ({ form }) => (
      form.id === DEST_ID
        ? {
            matched: true,
            quote: {
              config_id: 'cfg-1',
              config_name: 'Full Membership',
              tier_label: 'Full',
              currency: 'GBP',
              total_with_vat: 150,
              is_free: false,
              direct_debit_allowed: true,
              direct_debit_offer: { monthly_amount: 12.5, currency: 'GBP' },
            },
            error: null,
          }
        : { matched: false, quote: null, error: null }
    ),
    getOpenAiClient: () => ({
      chat: {
        completions: {
          create: async () => ({
            choices: [{
              message: {
                content: JSON.stringify({
                  reply: 'Got it — Full membership!',
                  extracted_answers: { q_type: 'Full', d_terms: true },
                }),
              },
            }],
            usage: { prompt_tokens: 120, completion_tokens: 45 },
          }),
        },
      },
    }),
  });

  const res = mockRes();
  await handler({
    method: 'POST',
    body: { action: 'turn', root_form_id: ROOT_ID, message: 'I want Full membership' },
    headers: {},
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.transitioned, true);
  assert.equal(res.body.active_form.id, DEST_ID);
  assert.deepEqual(res.body.accepted_answers, { q_type: 'Full' });
  assert.equal(res.body.quote.total_with_vat, 150);
  assert.equal(res.body.quote.direct_debit_offer.monthly_amount, 12.5);
  assert.equal(res.body.next_field.id, 'd_email');
  assert.equal(finishedStatuses.length, 1);
  assert.equal(finishedStatuses[0].status, 'succeeded');
  assert.equal(finishedStatuses[0].inputTokens, 120);
});

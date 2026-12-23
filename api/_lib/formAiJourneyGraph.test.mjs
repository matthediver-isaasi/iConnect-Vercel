import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateFormGraphState,
  evaluateSetValueRules,
  loadFormJourneyGraph,
  resolveJourneyLiveQuote,
  validateExtractedAnswers,
} from './formAiJourneyGraph.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const ROOT_ID = '22222222-2222-4222-8222-222222222222';
const DEST_FULL_ID = '33333333-3333-4333-8333-333333333333';
const DEST_LMIC_ID = '44444444-4444-4444-8444-444444444444';
const DEST_AUTH_ID = '55555555-5555-4555-8555-555555555555';
const CONFIG_FULL_ID = '66666666-6666-4666-8666-666666666666';
const CONFIG_LMIC_ID = '77777777-7777-4777-8777-777777777777';

function createDb(forms) {
  return {
    from(table) {
      const filters = [];
      const q = {
        select() { return q; },
        eq(col, val) { filters.push((r) => r[col] === val); return q; },
        is(col, val) { filters.push((r) => (r[col] ?? null) === val); return q; },
        maybeSingle() {
          const rows = table === 'form'
            ? forms.filter((r) => filters.every((f) => f(r)))
            : [];
          return Promise.resolve({ data: rows[0] || null, error: null });
        },
      };
      return q;
    },
  };
}

function buildSampleForms() {
  const rootForm = {
    id: ROOT_ID,
    tenant_id: TENANT_ID,
    name: 'Getting Started with BNMS',
    slug: 'getting-started-with-bnms',
    is_active: true,
    require_authentication: false,
    form_type: 'standard',
    ai_journey_settings: { enabled: true, default_mode: 'ai', allow_standard_fallback: true },
    fields: [
      { id: 'f_role', label: 'What is your professional role?', type: 'radio', required: true, options: ['Full Member', 'Trainee', 'Existing Member'] },
      { id: 'f_country', label: 'Country of residence', type: 'country', required: true },
      { id: 'f_derived', label: 'Derived Route', type: 'hidden', required: false },
    ],
    visibility_rules: [
      {
        id: 'rule_set_value',
        conditions: [{ field_id: 'f_role', operator: 'equals', value: 'Full Member' }],
        actions: [{ id: 'act_set', action_type: 'set_value', target_field_id: 'f_derived', set_value_source: 'static', set_value: 'full_path' }],
      },
      {
        id: 'rule_lmic',
        logic: 'and',
        conditions: [
          { field_id: 'f_derived', operator: 'equals', value: 'full_path' },
          { field_id: 'f_country', operator: 'is_lmic', value: '' },
        ],
        actions: [{
          id: 'act_open_lmic',
          action_type: 'open_form',
          destination_form_id: DEST_LMIC_ID,
          mappings: [{ id: 'm1', source_field_id: 'f_country', target_field_id: 'd_country' }],
        }],
      },
      {
        id: 'rule_full',
        logic: 'and',
        conditions: [
          { field_id: 'f_derived', operator: 'equals', value: 'full_path' },
          { field_id: 'f_country', operator: 'is_not_lmic', value: '' },
        ],
        actions: [{
          id: 'act_open_full',
          action_type: 'open_form',
          destination_form_id: DEST_FULL_ID,
          mappings: [{ id: 'm2', source_field_id: 'f_country', target_field_id: 'd_country' }],
        }],
      },
      {
        id: 'rule_auth_only',
        conditions: [{ field_id: 'f_role', operator: 'equals', value: 'Existing Member' }],
        actions: [{
          id: 'act_open_auth',
          action_type: 'open_form',
          destination_form_id: DEST_AUTH_ID,
          mappings: [],
        }],
      },
    ],
  };

  const destFull = {
    id: DEST_FULL_ID,
    tenant_id: TENANT_ID,
    name: 'Full Member Application',
    slug: 'full-member-application',
    is_active: true,
    require_authentication: false,
    form_type: 'standard',
    fields: [
      { id: 'd_country', label: 'Country', type: 'country', required: true },
      { id: 'd_email', label: 'Email address', type: 'email', required: true },
      { id: 'd_org', label: 'Organisation', type: 'organization_dropdown', required: true },
      { id: 'd_terms', label: 'Terms and conditions', type: 'terms_conditions', required: true },
      { id: 'd_pay', label: 'Payment', type: 'payment', required: false, payment_providers: ['stripe', 'gocardless'] },
    ],
    visibility_rules: [
      {
        id: 'rule_tier_full',
        conditions: [{ field_id: 'd_country', operator: 'not_empty', value: '' }],
        actions: [{ id: 'act_tier_full', action_type: 'membership_structure', config_id: CONFIG_FULL_ID }],
      },
    ],
  };

  const destLmic = {
    id: DEST_LMIC_ID,
    tenant_id: TENANT_ID,
    name: 'LMIC Member Application',
    slug: 'lmic-member-application',
    is_active: true,
    require_authentication: false,
    form_type: 'standard',
    fields: [
      { id: 'd_country', label: 'Country', type: 'country', required: true },
      { id: 'd_email', label: 'Email address', type: 'email', required: true },
    ],
    visibility_rules: [
      {
        id: 'rule_tier_lmic',
        conditions: [{ field_id: 'd_country', operator: 'is_lmic', value: '' }],
        actions: [{ id: 'act_tier_lmic', action_type: 'membership_structure', config_id: CONFIG_LMIC_ID }],
      },
    ],
  };

  const destAuth = {
    id: DEST_AUTH_ID,
    tenant_id: TENANT_ID,
    name: 'Continuing Member Form',
    slug: 'continuing-member-form',
    is_active: true,
    require_authentication: true,
    form_type: 'standard',
    fields: [{ id: 'a_secret', label: 'Member-only field', type: 'text', required: true }],
    visibility_rules: [],
  };

  return [rootForm, destFull, destLmic, destAuth];
}

test('graph traversal evaluates set_value, LMIC country rules, and maps values to the exact destination form', async () => {
  const db = createDb(buildSampleForms());
  const loaded = await loadFormJourneyGraph({
    db,
    tenantId: TENANT_ID,
    rootFormId: ROOT_ID,
    isAuthenticated: false,
    loadLmicCodes: async () => ['IN', 'KE'],
    loadActiveConfigs: async () => [],
  });

  assert.equal(loaded.ok, true);
  // Auth-gated destination must NOT be loaded into formsById for anonymous users
  assert.equal(loaded.graph.formsById.has(DEST_AUTH_ID), false);

  // Non-LMIC country -> Full Member Application
  const ukState = evaluateFormGraphState({
    graph: loaded.graph,
    rootAnswers: { f_role: 'Full Member', f_country: 'United Kingdom' },
  });
  assert.equal(ukState.transitioned, true);
  assert.equal(ukState.activeFormId, DEST_FULL_ID);
  assert.equal(ukState.activeValues.d_country, 'United Kingdom');
  assert.equal(ukState.nextField.id, 'd_email');
  assert.equal(ukState.readyForPayment, false);

  // LMIC country (India) -> LMIC Member Application
  const indiaState = evaluateFormGraphState({
    graph: loaded.graph,
    rootAnswers: { f_role: 'Full Member', f_country: 'India' },
  });
  assert.equal(indiaState.transitioned, true);
  assert.equal(indiaState.activeFormId, DEST_LMIC_ID);
  assert.equal(indiaState.activeValues.d_country, 'India');

  // Auth-required destination stops cleanly and signals authRequiredForDestination
  const authState = evaluateFormGraphState({
    graph: loaded.graph,
    rootAnswers: { f_role: 'Existing Member' },
  });
  assert.equal(authState.transitioned, false);
  assert.equal(authState.authRequiredForDestination?.formId, DEST_AUTH_ID);
});

test('resolveJourneyLiveQuote derives annual, monthly DD, monthly card, and free rates strictly from active tier configs', async () => {
  const forms = buildSampleForms();
  const destFull = forms[1];
  const destLmic = forms[2];

  const quoteMock = async ({ configId }) => {
    if (configId === CONFIG_FULL_ID) {
      return {
        success: true,
        quote: {
          config_id: CONFIG_FULL_ID,
          config_name: 'BNMS Full Membership',
          tier_label: 'Full Member',
          currency: 'GBP',
          annual_cost: 120,
          final_cost: 120,
          vat_amount: 0,
          total_with_vat: 120,
          membership_year: '2026/27',
          direct_debit_allowed: true,
          direct_debit_offer: { monthlyAmountMinor: 1000, currency: 'GBP', instalmentCount: 12 },
          monthly_card_offer: { monthlyAmountMinor: 1050, currency: 'GBP' },
        },
      };
    }
    if (configId === CONFIG_LMIC_ID) {
      return {
        success: true,
        quote: {
          config_id: CONFIG_LMIC_ID,
          config_name: 'LMIC Complimentary',
          tier_label: 'LMIC Member',
          currency: 'GBP',
          annual_cost: 0,
          final_cost: 0,
          vat_amount: 0,
          total_with_vat: 0,
          membership_year: '2026/27',
          direct_debit_allowed: false,
          direct_debit_offer: null,
        },
      };
    }
    return { success: false, error: 'Not found' };
  };

  const fullQuote = await resolveJourneyLiveQuote({
    tenantId: TENANT_ID,
    form: destFull,
    formValues: { d_country: 'United Kingdom' },
    lmicCodes: ['IN'],
    quoteNewApplicant: quoteMock,
  });
  assert.equal(fullQuote.matched, true);
  assert.equal(fullQuote.quote.total_with_vat, 120);
  assert.equal(fullQuote.quote.is_free, false);
  assert.equal(fullQuote.quote.direct_debit_allowed, true);
  assert.equal(fullQuote.quote.direct_debit_offer.monthly_amount, 10);
  assert.equal(fullQuote.quote.monthly_card_offer.monthly_amount, 10.5);

  const lmicQuote = await resolveJourneyLiveQuote({
    tenantId: TENANT_ID,
    form: destLmic,
    formValues: { d_country: 'India' },
    lmicCodes: ['IN'],
    quoteNewApplicant: quoteMock,
  });
  assert.equal(lmicQuote.matched, true);
  assert.equal(lmicQuote.quote.total_with_vat, 0);
  assert.equal(lmicQuote.quote.is_free, true);
});

test('validateExtractedAnswers enforces option allowlists, country resolution, and blocks inline structured widgets and hidden fields', () => {
  const form = {
    fields: [
      { id: 'f_role', type: 'radio', options: ['Full Member', 'Trainee'] },
      { id: 'f_country', type: 'country' },
      { id: 'f_email', type: 'email' },
      { id: 'f_hidden', type: 'text' },
      { id: 'f_org', type: 'organization_dropdown' },
      { id: 'f_addr', type: 'address_lookup' },
      { id: 'f_file', type: 'file' },
      { id: 'f_terms', type: 'terms_conditions' },
      { id: 'f_comms', type: 'communication_preferences' },
      { id: 'f_rep', type: 'repeatable_rows' },
    ],
  };

  const { accepted, rejected } = validateExtractedAnswers({
    form,
    hiddenFieldIds: new Set(['f_hidden']),
    extracted: {
      f_role: 'trainee', // case-insensitive -> canonical 'Trainee'
      f_country: 'GB', // ISO-2 -> 'United Kingdom'
      f_email: 'applicant@example.org',
      f_hidden: 'should not be written',
      f_org: 'org-uuid-123',
      f_addr: { line1: '10 Downing St' },
      f_file: 'https://evil.example/doc.pdf',
      f_terms: true,
      f_comms: ['news'],
      f_rep: [{ col: 'x' }],
      f_unknown: 'nope',
    },
  });

  assert.deepEqual(accepted, {
    f_role: 'Trainee',
    f_country: 'United Kingdom',
    f_email: 'applicant@example.org',
  });
  assert.equal(rejected.length, 8);
  assert.ok(rejected.some((r) => r.fieldId === 'f_terms' && r.reason === 'inline_widget_required'));
  assert.ok(rejected.some((r) => r.fieldId === 'f_org' && r.reason === 'inline_widget_required'));
  assert.ok(rejected.some((r) => r.fieldId === 'f_hidden' && r.reason === 'unknown_or_hidden'));
});

test('empty destination defaults never clobber mapped transition values and non-numeric strings are rejected', async () => {
  const db = createDb(buildSampleForms());
  const loaded = await loadFormJourneyGraph({
    db,
    tenantId: TENANT_ID,
    rootFormId: ROOT_ID,
    isAuthenticated: false,
    loadLmicCodes: async () => ['IN', 'KE'],
    loadActiveConfigs: async () => [],
  });

  // Empty string / null from untouched destination defaults must NOT overwrite mapped d_country
  const state = evaluateFormGraphState({
    graph: loaded.graph,
    rootAnswers: { f_role: 'Full Member', f_country: 'United Kingdom' },
    destinationAnswers: { d_country: '', d_email: null },
  });
  assert.equal(state.activeFormId, DEST_FULL_ID);
  assert.equal(state.activeValues.d_country, 'United Kingdom');

  // Non-numeric strings must be rejected instead of coercing Number("") -> 0
  const { accepted, rejected } = validateExtractedAnswers({
    form: {
      fields: [
        { id: 'n_age', type: 'number' },
        { id: 'n_fee', type: 'currency' },
        { id: 'n_valid', type: 'number' },
      ],
    },
    hiddenFieldIds: new Set(),
    extracted: {
      n_age: 'N/A',
      n_fee: 'none',
      n_valid: '42',
    },
  });
  assert.deepEqual(accepted, { n_valid: 42 });
  assert.ok(rejected.some((r) => r.fieldId === 'n_age' && r.reason === 'invalid_number'));
  assert.ok(rejected.some((r) => r.fieldId === 'n_fee' && r.reason === 'invalid_number'));
});

test('destination access_policy denials block traversal without loading restricted destination forms', async () => {
  const db = createDb(buildSampleForms());
  const loaded = await loadFormJourneyGraph({
    db,
    tenantId: TENANT_ID,
    rootFormId: ROOT_ID,
    isAuthenticated: true,
    loadLmicCodes: async () => ['IN'],
    loadActiveConfigs: async () => [],
    checkFormAccess: async (form) => (
      form.id === DEST_FULL_ID
        ? { allowed: false, status: 403, reason: 'role_not_allowed', error: 'Access denied' }
        : { allowed: true }
    ),
  });

  assert.equal(loaded.ok, true);
  assert.equal(loaded.graph.formsById.has(DEST_FULL_ID), false);

  const state = evaluateFormGraphState({
    graph: loaded.graph,
    rootAnswers: { f_role: 'Full Member', f_country: 'United Kingdom' },
  });
  assert.equal(state.transitioned, false);
  assert.equal(state.accessDeniedForDestination?.allowed, false);
  assert.equal(state.accessDeniedForDestination?.status, 403);
});

test('evaluateSetValueRules converges multi-step static and field-copy rules deterministically', () => {
  const form = {
    fields: [
      { id: 'a', type: 'text' },
      { id: 'b', type: 'text' },
      { id: 'c', type: 'boolean' },
    ],
    visibility_rules: [
      {
        conditions: [{ field_id: 'a', operator: 'equals', value: 'yes' }],
        actions: [{ action_type: 'set_value', target_field_id: 'b', set_value_source: 'field', set_value_field_id: 'a' }],
      },
      {
        conditions: [{ field_id: 'b', operator: 'equals', value: 'yes' }],
        actions: [{ action_type: 'set_value', target_field_id: 'c', set_value_source: 'static', set_value: 'true' }],
      },
    ],
  };

  const result = evaluateSetValueRules(form, { a: 'yes' }, []);
  assert.equal(result.b, 'yes');
  assert.equal(result.c, true);

  // Regression: 2-letter non-country answers like "No" must never be expanded as ISO-2 "Norway"
  const nmcForm = {
    fields: [
      { id: 'f_country', type: 'country' },
      { id: 'f_nmc', type: 'select', options: ['Yes', 'No'] },
      { id: 'f_class', type: 'radio', options: ['Full', 'Full with NMC'] },
    ],
    visibility_rules: [
      {
        logic: 'and',
        conditions: [
          { field_id: 'f_country', operator: 'equals', value: 'United Kingdom' },
          { field_id: 'f_nmc', operator: 'equals', value: 'No' },
        ],
        actions: [
          { action_type: 'set_value', target_field_id: 'f_class', set_value_source: 'static', set_value: 'Full' },
        ],
      },
    ],
  };
  const nmcResult = evaluateSetValueRules(nmcForm, { f_country: 'GB', f_nmc: 'No' }, []);
  assert.equal(nmcResult.f_class, 'Full');
});

test('graph traversal permits due_diligence_required destination forms, treats organisation_dropdown as inline widget, seeds scalar defaults, and quotes date_membership_config_id', async () => {
  const DEST_DD_ID = '88888888-8888-4888-8888-888888888888';
  const DEST_STUDENT_ID = '99999999-9999-4999-8999-999999999999';
  const CONFIG_STUDENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const rootForm = {
    id: ROOT_ID,
    tenant_id: TENANT_ID,
    name: 'Getting Started with BNMS',
    slug: 'getting-started-with-bnms',
    is_active: true,
    require_authentication: false,
    form_type: 'standard',
    ai_journey_settings: { enabled: true, default_mode: 'ai', allow_standard_fallback: true },
    fields: [
      { id: 'q_path', label: 'Which applies?', type: 'radio', required: true, options: ['Trainee', 'Student'] },
    ],
    visibility_rules: [
      {
        id: 'r_trainee',
        conditions: [{ field_id: 'q_path', operator: 'equals', value: 'Trainee' }],
        actions: [{ id: 'a_trainee', action_type: 'open_form', destination_form_id: DEST_DD_ID, mappings: [] }],
      },
      {
        id: 'r_student',
        conditions: [{ field_id: 'q_path', operator: 'equals', value: 'Student' }],
        actions: [{ id: 'a_student', action_type: 'open_form', destination_form_id: DEST_STUDENT_ID, mappings: [] }],
      },
    ],
  };

  const traineeDest = {
    id: DEST_DD_ID,
    tenant_id: TENANT_ID,
    name: 'Trainee join',
    slug: 'trainee-join',
    is_active: true,
    require_authentication: false,
    form_type: 'standard',
    due_diligence_required: true,
    fields: [
      { id: 'f_org', label: 'Hospital', type: 'organisation_dropdown', required: true },
      { id: 'f_addr', label: 'Delivery address', type: 'address_lookup', required: true, default_value: 'true' },
      { id: 'f_class', label: 'Member class', type: 'radio', required: false, starts_hidden: true, default_value: 'Trainee', options: ['Trainee'] },
    ],
    visibility_rules: [],
  };

  const studentDest = {
    id: DEST_STUDENT_ID,
    tenant_id: TENANT_ID,
    name: 'Student join',
    slug: 'student-join',
    is_active: true,
    require_authentication: false,
    form_type: 'standard',
    due_diligence_required: true,
    date_membership_config_id: CONFIG_STUDENT_ID,
    fields: [{ id: 'f_email', label: 'Email', type: 'email', required: true }],
    visibility_rules: [],
  };

  const loaded = await loadFormJourneyGraph({
    db: createDb([rootForm, traineeDest, studentDest]),
    tenantId: TENANT_ID,
    rootFormId: ROOT_ID,
    isAuthenticated: false,
    loadLmicCodes: async () => [],
    loadActiveConfigs: async () => [],
  });

  assert.equal(loaded.ok, true);
  assert.equal(loaded.graph.formsById.has(DEST_DD_ID), true);
  assert.equal(loaded.graph.formsById.has(DEST_STUDENT_ID), true);

  const traineeState = evaluateFormGraphState({
    graph: loaded.graph,
    rootAnswers: { q_path: 'Trainee' },
  });
  assert.equal(traineeState.transitioned, true);
  assert.equal(traineeState.activeFormId, DEST_DD_ID);
  assert.equal(traineeState.activeValues.f_class, 'Trainee');
  // address_lookup default_value='true' must NOT be seeded as a completed answer
  assert.equal(traineeState.activeValues.f_addr, undefined);
  assert.ok(traineeState.missingRequiredFields.some((f) => f.id === 'f_addr'));

  const { rejected } = validateExtractedAnswers({
    form: traineeDest,
    hiddenFieldIds: new Set(['f_class']),
    extracted: { f_org: 'St Thomas Hospital' },
  });
  assert.ok(rejected.some((r) => r.fieldId === 'f_org' && r.reason === 'inline_widget_required'));

  const studentQuote = await resolveJourneyLiveQuote({
    tenantId: TENANT_ID,
    form: studentDest,
    formValues: {},
    lmicCodes: [],
    quoteNewApplicant: async ({ configId }) => ({
      success: configId === CONFIG_STUDENT_ID,
      quote: {
        config_id: CONFIG_STUDENT_ID,
        config_name: '2026-2027 Student',
        tier_label: 'Student',
        currency: 'GBP',
        annual_cost: 0,
        final_cost: 0,
        vat_amount: 0,
        total_with_vat: 0,
      },
    }),
  });
  assert.equal(studentQuote.matched, true);
  assert.equal(studentQuote.quote.total_with_vat, 0);
  assert.equal(studentQuote.quote.is_free, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isEnhancedAnonymousSettings, isEnhancedAnonymousSurvey,
  surveySettingsForSave,
  validateAnonymousCompletionConfiguration as validate,
} from './surveyCompletionPolicy.js';
import {
  validateSurveyCompletionUpdate, validateSurveyCompletionPublish,
} from '../api/_lib/surveyCompletionConfiguration.js';

test('save and pre-publish settings never request direct publication or mutate builder state', () => {
  const settings = { status: 'published', current_version: 2, response_identity: 'anonymous_dedupe', anonymous_completion_version: 1 };
  assert.deepEqual(surveySettingsForSave(settings), settings);
  assert.equal(settings.status, 'published');
  for (const status of ['draft', 'closed']) {
    assert.deepEqual(surveySettingsForSave({ ...settings, status }), { ...settings, status });
  }
  assert.deepEqual(surveySettingsForSave(), {});
});

const survey = () => ({
  id: 'form', tenant_id: 'tenant', form_type: 'survey',
  allow_save_continue_later: false,
  survey_settings: { response_identity: 'anonymous', anonymous_completion_version: 1 },
  fields: [{ id: 'quality', type: 'score', label: 'Quality' }],
});

test('only explicit numeric policy on anonymous Survey opts in; legacy and Standard unchanged', () => {
  assert.equal(isEnhancedAnonymousSurvey(survey()), true);
  for (const settings of [{}, { response_identity: 'anonymous' },
    { response_identity: 'anonymous_dedupe' }, { response_identity: 'identified', anonymous_completion_version: 1 },
    { response_identity: 'anonymous', anonymous_completion_version: '1' }]) {
    assert.equal(isEnhancedAnonymousSettings(settings), false);
  }
  assert.equal(isEnhancedAnonymousSurvey({ ...survey(), form_type: 'standard' }), false);
  assert.deepEqual(validate({ form_type: 'standard', is_application_form: true }), []);
  assert.deepEqual(validate({ form_type: 'survey', survey_settings: { response_identity: 'anonymous' }, prefill_source: 'member' }), []);
  assert.deepEqual(validate(survey()), []);
});

test('invalid contract and identity-dependent configurations produce actionable errors', () => {
  for (const patch of [
    { form_type: 'standard' }, { survey_settings: { anonymous_completion_version: 2 } },
    { survey_settings: { anonymous_completion_version: 1, response_identity: 'identified' } },
    { allow_save_continue_later: undefined }, { prefill_source: 'booking' },
    { field_mappings: [{}] }, { entity_pipelines: { members: [{}] } },
    { structured_actions: { actions: [{}] } }, { member_entity_action: 'upsert' },
    { is_application_form: true }, { is_contract: true }, { due_diligence_required: true },
    { prevent_duplicate_email_submission: true }, { allow_submitter_email_copy: true },
    { submission_emails: [{}] }, { communication_category_id: 'category' }, { redirect_url: '/thank-you' },
    { fields: [{ id: 'opaque', type: 'text', prefill_field: 'custom:secret' }] },
    { fields: [{ id: 'rows', type: 'repeatable_rows', repeatable_row: { children: [{ id: 'e', type: 'email' }] } }] },
    { fields: [{ id: 'group', type: 'grouped_question', sub_questions: [{ id: 'e', type: 'email' }] }] },
    { visibility_rules: [{ actions: [{ action_type: 'open_form', form_id: 'other' }] }] },
    { visibility_rules: [{ actions: [{ set_value_source: 'prefill' }] }] },
  ]) assert.ok(validate({ ...survey(), ...patch }).length, JSON.stringify(patch));
});

test('empty modern pipelines do not activate a stale legacy entity_action', () => {
  const emptyModern = {
    ...survey(),
    field_mappings: [],
    entity_pipelines: { members: [], organisations: [] },
    structured_actions: { version: 1, actions: [] },
    member_entity_action: 'none',
    organization_entity_action: 'none',
    additional_member_creations: [],
  };
  for (const entity_action of ['create', 'update', 'upsert']) {
    assert.deepEqual(validate({ ...emptyModern, entity_action }), []);
    for (const patch of [
      { entity_pipelines: null },
      { entity_pipelines: undefined },
      { entity_pipelines: { members: [{}], organisations: [] } },
      { entity_pipelines: { members: [], organisations: [{}] } },
      { field_mappings: [{ source_field_id: 'answer', target_field: 'email' }] },
      { structured_actions: { version: 1, actions: [{}] } },
      { member_entity_action: 'create' },
      { organization_entity_action: 'update' },
      { additional_member_creations: [{}] },
    ]) {
      assert.ok(validate({ ...emptyModern, entity_action, ...patch })
        .some(message => message.startsWith('Remove CRM field mappings')));
    }
  }
});

function dbFixture({ responses = [], version, failure = false } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      calls.push(table);
      return {
        select() { return this; },
        eq(key, value) { calls.push([key, value]); return this; },
        async limit() { return { data: responses, error: failure ? { message: 'down' } : null }; },
        async maybeSingle() { return { data: version, error: null }; },
      };
    },
  };
}

test('save locks privacy, duplicate policy and survey type once any response exists', async () => {
  for (const patch of [
    { form_type: 'standard', survey_settings: {} },
    { survey_settings: { response_identity: 'identified' } },
    { survey_settings: { response_identity: 'anonymous' } },
    { survey_settings: { ...survey().survey_settings, one_submission_per_respondent: true } },
  ]) {
    const db = dbFixture({ responses: [{ id: 'response' }] });
    assert.ok((await validateSurveyCompletionUpdate(db, survey(), { ...survey(), ...patch })).length);
    assert.ok(db.calls.some(call => Array.isArray(call) && call[0] === 'tenant_id' && call[1] === 'tenant'));
  }
  assert.deepEqual(await validateSurveyCompletionUpdate(dbFixture(), survey(),
    { ...survey(), survey_settings: { response_identity: 'identified' } }), []);
  await assert.rejects(validateSurveyCompletionUpdate(dbFixture({ failure: true }), survey(),
    { ...survey(), survey_settings: {} }), /Could not verify/);
});

test('all configuration changes are validated even when the response policy is unchanged', async () => {
  assert.ok((await validateSurveyCompletionUpdate(dbFixture(), survey(), { ...survey(), is_contract: true })).length);
  assert.deepEqual(await validateSurveyCompletionUpdate(dbFixture(), survey(), { ...survey(), name: 'Renamed' }), []);
});

test('publish checks policy against immutable response snapshot and fails closed', async () => {
  assert.deepEqual(await validateSurveyCompletionPublish(dbFixture(), survey()), []);
  const responses = [{ survey_version_id: 'version' }];
  assert.deepEqual(await validateSurveyCompletionPublish(dbFixture({
    responses, version: { survey_settings: survey().survey_settings },
  }), survey()), []);
  assert.ok((await validateSurveyCompletionPublish(dbFixture({
    responses, version: { survey_settings: { response_identity: 'anonymous' } },
  }), survey())).length);
  await assert.rejects(validateSurveyCompletionPublish(dbFixture({ failure: true }), survey()), /Could not verify/);
});
test('verified respondent identity is required only for enhanced anonymous surveys that prevent duplicates', async () => {
  const { requiresVerifiedRespondentIdentity: requires } = await import('./surveyCompletionPolicy.js');
  assert.equal(requires({ response_identity: 'anonymous_dedupe', anonymous_completion_version: 1 }), true);
  assert.equal(requires({ response_identity: 'anonymous', anonymous_completion_version: 1, one_submission_per_respondent: true }), true);
  assert.equal(requires({ response_identity: 'anonymous', anonymous_completion_version: 1 }), false);
  assert.equal(requires({ response_identity: 'anonymous', anonymous_completion_version: 1, one_submission_per_respondent: 'true' }), false);
  // Identified and legacy anonymous policies are unchanged.
  assert.equal(requires({ response_identity: 'identified', one_submission_per_respondent: true }), false);
  assert.equal(requires({ response_identity: 'anonymous_dedupe' }), false);
  assert.equal(requires({ response_identity: 'anonymous', one_submission_per_respondent: true }), false);
  assert.equal(requires(undefined), false);
  assert.equal(requires(null), false);
});

test('email field detection matches submission extraction and ignores non-input display blocks', async () => {
  const { isEmailCollectingField, surveyHasEmailField, surveyHasRequiredEmailField } = await import('./surveyCompletionPolicy.js');
  assert.equal(isEmailCollectingField({ id: 'f1', type: 'email', label: 'Contact' }), true);
  assert.equal(isEmailCollectingField({ id: 'f2', type: 'user_email', label: 'Account' }), true);
  assert.equal(isEmailCollectingField({ id: 'work_email', type: 'text', label: 'Work' }), true);
  assert.equal(isEmailCollectingField({ id: 'f3', type: 'text', label: 'Your E-mail Address' }), true);
  assert.equal(isEmailCollectingField({ id: 'h1', type: 'heading', label: 'Enter your email below' }), false);
  assert.equal(isEmailCollectingField({ id: 'p1', type: 'paragraph', label: 'Email instructions' }), false);
  assert.equal(isEmailCollectingField({ id: 'i1', type: 'instructions', label: 'Your email stays private' }), false);
  assert.equal(isEmailCollectingField({ id: 'q1', type: 'text', label: 'Feedback' }), false);

  assert.equal(surveyHasEmailField([{ id: 'q1', type: 'text', label: 'Feedback' }]), false);
  assert.equal(surveyHasEmailField([{ id: 'e1', type: 'email', label: 'Email', required: false }]), true);
  assert.equal(surveyHasRequiredEmailField([{ id: 'e1', type: 'email', label: 'Email', required: false }]), false);
  assert.equal(surveyHasRequiredEmailField([{ id: 'e1', type: 'email', label: 'Email', required: true }]), true);
});

test('surveySignInPolicy gates dedupe surveys without an email field and distinguishes anonymous vs identified', async () => {
  const { surveySignInPolicy, surveyDedupeAdminWarning } = await import('./surveyCompletionPolicy.js');
  const noEmail = [{ id: 'q1', type: 'text', label: 'Feedback' }];
  const optionalEmail = [...noEmail, { id: 'e1', type: 'email', label: 'Email', required: false }];
  const requiredEmail = [...noEmail, { id: 'e1', type: 'email', label: 'Email', required: true }];

  // Identified dedupe without email -> requires sign-in, NOT anonymous
  const identifiedNoEmail = surveySignInPolicy({ response_identity: 'identified', one_submission_per_respondent: true }, noEmail);
  assert.equal(identifiedNoEmail.requiresSignIn, true);
  assert.equal(identifiedNoEmail.anonymous, false);
  assert.equal(identifiedNoEmail.reason, 'dedupe_without_email');

  // Identified dedupe WITH email -> remains open to signed-out visitors
  const identifiedWithEmail = surveySignInPolicy({ response_identity: 'identified', one_submission_per_respondent: true }, optionalEmail);
  assert.equal(identifiedWithEmail.requiresSignIn, false);
  assert.equal(identifiedWithEmail.anonymous, false);

  // Legacy anonymous_dedupe without email -> requires sign-in, anonymous
  const legacyAnonNoEmail = surveySignInPolicy({ response_identity: 'anonymous_dedupe' }, noEmail);
  assert.equal(legacyAnonNoEmail.requiresSignIn, true);
  assert.equal(legacyAnonNoEmail.anonymous, true);

  // Legacy anonymous_dedupe WITH email -> remains open to signed-out visitors
  const legacyAnonWithEmail = surveySignInPolicy({ response_identity: 'anonymous_dedupe' }, requiredEmail);
  assert.equal(legacyAnonWithEmail.requiresSignIn, false);
  assert.equal(legacyAnonWithEmail.anonymous, true);

  // Enhanced anonymous dedupe -> always requires sign-in even if an email field were present
  const enhanced = surveySignInPolicy({ response_identity: 'anonymous_dedupe', anonymous_completion_version: 1 }, requiredEmail);
  assert.equal(enhanced.requiresSignIn, true);
  assert.equal(enhanced.anonymous, true);
  assert.equal(enhanced.verifiedOnly, true);

  // Non-dedupe surveys never require sign-in up front
  assert.equal(surveySignInPolicy({ response_identity: 'identified' }, noEmail).requiresSignIn, false);
  assert.equal(surveySignInPolicy({ response_identity: 'anonymous' }, noEmail).requiresSignIn, false);
  assert.equal(surveySignInPolicy({ response_identity: 'anonymous', anonymous_completion_version: 1 }, noEmail).requiresSignIn, false);

  // Admin warning helper
  const identifiedDedupe = { response_identity: 'identified', one_submission_per_respondent: true };
  assert.equal(surveyDedupeAdminWarning(identifiedDedupe, noEmail), 'missing_email');
  assert.equal(surveyDedupeAdminWarning(identifiedDedupe, optionalEmail), 'optional_email');
  assert.equal(surveyDedupeAdminWarning(identifiedDedupe, requiredEmail), null);
  assert.equal(surveyDedupeAdminWarning(identifiedDedupe, noEmail, { requireAuthentication: true }), null);
  assert.equal(surveyDedupeAdminWarning({ response_identity: 'anonymous_dedupe', anonymous_completion_version: 1 }, noEmail), null);
  assert.equal(surveyDedupeAdminWarning({ response_identity: 'identified' }, noEmail), null);
});

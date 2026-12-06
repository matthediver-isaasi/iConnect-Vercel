import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assessNativeSurvey, validateNativeSurvey, nativeDefaults, nativeSurveyState, NATIVE_TYPES,
  nativeFieldError, nativeSessionBoundary } from './nativeSurveyContract.js';
import { isFieldValueFilled } from '../client/src/lib/formFieldPrefill.js';
import { enhancedRequiredAnswerErrors } from '../api/_lib/surveyCompletionBoundary.js';
const fixture = JSON.parse(await readFile(new URL('../mobile/contracts/native-session-surveys-v2/fixtures.json', import.meta.url)));
const copy = value => structuredClone(value);
const persisted = JSON.parse(await readFile(new URL('../mobile/contracts/native-session-surveys-v2/persisted-defaults.json', import.meta.url)));
test('realistic persisted builder defaults remain a compatible two-question survey', () => {
  assert.deepEqual(assessNativeSurvey(persisted.internalForm, persisted.published).unsupported, []);
  assert.deepEqual(validateNativeSurvey(persisted.published, persisted.validAnswers).fieldErrors, []);
});
test('dormant defaults do not admit active processing, contracts, prefill or multi-column controls', () => {
  for (const patch of [
    { entity_pipelines: { members: [{ id: 'configured' }], organisations: [] } },
    { entity_pipelines: { members: [], organisations: [], future: true } },
    { entity_pipelines: null },
    { member_entity_action: 'update' },
    { structured_actions: { version: 1, actions: [{ type: 'configured' }] } },
    { structured_actions: { version: 2, actions: [] } },
    { contract_settings: { ...persisted.internalForm.contract_settings, signers: [{ id: 'configured' }] } },
    { contract_settings: { ...persisted.internalForm.contract_settings, future: true } },
    { is_contract: true },
    { submission_count: -1 },
    { submission_count: '0' },
    { deactivate_timezone: 'not-a-timezone' },
    { future_configuration: true },
  ]) assert.equal(assessNativeSurvey({ ...persisted.internalForm, ...patch }, persisted.published).compatible, false, JSON.stringify(patch));
  for (const patch of [{ column_index: 1 }, { column_index: '0' }, { score_min: 0 }, { weight: 2 },
    { score_style: 'unknown-future-style' }]) {
    const snapshot = copy(persisted.published);
    Object.assign(snapshot.fields[1], patch);
    assert.equal(assessNativeSurvey(persisted.internalForm, snapshot).compatible, false, JSON.stringify(patch));
  }
  const snapshot = copy(persisted.published);
  snapshot.survey_settings.invitation_prefill_config = { source: 'member' };
  assert.equal(assessNativeSurvey(persisted.internalForm, snapshot).compatible, false);
});
test('complete supported questionnaire, not just recognised type names, passes the versioned profile', () => {
  assert.equal(assessNativeSurvey(fixture.internalForm, fixture.published).compatible, true);
  assert.deepEqual([...new Set(fixture.published.fields.map(f => f.type))].sort(), [...NATIVE_TYPES].sort());
  assert.deepEqual(validateNativeSurvey(fixture.published, fixture.validAnswers).fieldErrors, []);
});
for (const item of fixture.rejectedConfigurations) test(`rejects ${item.name}`, () => {
  const form = { ...fixture.internalForm, ...item.formPatch }, snapshot = copy(fixture.published);
  if (item.fieldPatch) Object.assign(snapshot.fields[0], item.fieldPatch);
  const result = assessNativeSurvey(form, snapshot);
  assert.equal(result.compatible, false);
  assert.ok(result.unsupported.some(r => r.code === item.code));
});
test('unsupported transforms, conditional choices, submit rules, disabled states and unknown config are never ignored', () => {
  for (const config of [{ entity_action: 'create', entity_pipelines: {} }, { entity_action: 'future_action' }]) {
    assert.equal(assessNativeSurvey({ ...fixture.internalForm, ...config }, fixture.published).compatible, false);
  }
  for (const action_type of ['submit_control', 'set_value', 'conditional_options', 'enable', 'disable', 'open_form']) {
    const s = copy(fixture.published);
    s.visibility_rules[0].actions = [{ action_type }];
    assert.equal(assessNativeSurvey(fixture.internalForm, s).compatible, false);
  }
  for (const key of ['prefill_field', 'disabled', 'read_only', 'relationship_config', 'options_endpoint', 'future_new_setting']) {
    const s = copy(fixture.published); s.fields[0][key] = true;
    assert.equal(assessNativeSurvey(fixture.internalForm, s).compatible, false);
  }
});
test('web helper, portable validator and server required validator agree on false, whitespace and consent', () => {
  for (const [field, value, expected] of [
    [{ id: 'q', type: 'boolean', required: true }, false, true],
    [{ id: 'q', type: 'text', required: true }, ' \n\t', false],
    [{ id: 'q', type: 'terms_conditions', required: true }, false, false],
    [{ id: 'q', type: 'terms_conditions', required: true }, true, true],
  ]) {
    assert.equal(isFieldValueFilled(field, value), expected);
    assert.equal(nativeFieldError(field, value) === null, expected);
    assert.equal(enhancedRequiredAnswerErrors([field], { q: value }).length === 0, expected);
  }
});
test('all per-type limits and malformed answer types produce stable safe question errors', () => {
  const cases = [['email', 'bad'], ['url', 'javascript:alert(1)'], ['tel', '+123'],
    ['number', 2], ['percentage', '2.1.5'], ['currency', '2.123'], ['date', '2026-02-30'],
    ['time', '26:10'], ['boolean', 'false'], ['score', { score: 4, na: true }],
    ['checkbox', ['not-an-option']], ['list', ['a', 'a']], ['radio', 'not-an-option']];
  for (const [type, value] of cases) {
    const e = nativeFieldError({ id: 'q', type, options: ['a'] }, value);
    assert.equal(e.questionId, 'q', type); assert.equal(typeof e.code, 'string'); assert.ok(e.message);
    assert.ok(!e.message.includes('javascript'));
  }
});
test('shared page progression, default initialisation, hidden clearing and omission have one definition', () => {
  const d = nativeDefaults(fixture.published);
  assert.equal(d.boolean, false); assert.equal(d.terms, false);
  const high = validateNativeSurvey(fixture.published, fixture.validAnswers);
  assert.equal(high.answers.textarea, undefined);
  assert.deepEqual(high.visiblePageIds, ['main']);
  const low = { ...fixture.validAnswers, rating: { score: 2 } };
  assert.deepEqual(nativeSurveyState(fixture.published, low).visiblePageIds, ['main', 'improve']);
  assert.equal(validateNativeSurvey(fixture.published, low).answers.textarea, low.textarea);
  assert.equal(validateNativeSurvey(fixture.published, { ...low, text: '' }).canSubmit, false);
  assert.equal(validateNativeSurvey(fixture.published, { ...low, text: '' }, { pageId: 'improve' }).canContinue, true);
  assert.equal(validateNativeSurvey(fixture.published, { ...low, injected: 'x' }).fieldErrors[0].code, 'UNKNOWN_QUESTION');
});
test('hidden condition sources, invalid defaults, forged option structures, unknown nested dependencies fail closed', () => {
  for (const patch of [{ starts_hidden: true }, { default_value: { score: 99 } }, { id: '__proto__' }, { children: [{ type: 'file' }] }]) {
    const s = copy(fixture.published); Object.assign(s.fields[0], patch);
    assert.equal(assessNativeSurvey(fixture.internalForm, s).compatible, false);
  }
  const s = copy(fixture.published); s.fields[18].options = [{ value: 'a', label: 'A', dependency: 'profile' }];
  assert.equal(assessNativeSurvey(fixture.internalForm, s).compatible, false);
});
test('anonymous profile rejects identity dependencies, generic media and legacy anonymous policy', () => {
  const s = copy(fixture.published);
  s.survey_settings.response_identity = 'anonymous_dedupe';
  assert.equal(assessNativeSurvey(fixture.internalForm, s).compatible, false);
  s.survey_settings.anonymous_completion_version = 1;
  s.fields = s.fields.filter(f => !['email', 'tel'].includes(f.type));
  assert.equal(assessNativeSurvey(fixture.internalForm, s).compatible, true);
  s.fields[0].label = 'Your full name';
  assert.ok(assessNativeSurvey(fixture.internalForm, s).unsupported.some(r => r.code === 'ANONYMOUS_CONFIGURATION_UNSUPPORTED'));
});
test('global answering boundary fails closed and cannot be overridden by visibility or page controls', () => {
  for (const state of [undefined, {}, { canAnswer: true }, { canAnswer: false, canSubmit: true }]) {
    assert.equal(nativeSessionBoundary(state).submitDisabled, true);
  }
  assert.deepEqual(nativeSessionBoundary({ canAnswer: true, canSubmit: true }), { readOnly: false, submitDisabled: false });
});

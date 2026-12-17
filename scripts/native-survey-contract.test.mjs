import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { scoreSubmission, computeHiddenFieldIds } from '../api/_lib/surveyScoring.js';
import { enhancedAnonymousAnswers, enhancedRequiredAnswerErrors } from '../api/_lib/surveyCompletionBoundary.js';
import { validateAnonymousCompletionConfiguration } from '../shared/surveyCompletionPolicy.js';
import { prepareFormSubmissionValues } from '../client/src/lib/formSubmissionPayload.js';
import { isFieldValueFilled } from '../client/src/lib/formFieldPrefill.js';
import { sessionFeedbackState } from '../api/_lib/sessionSurveys.js';
import { respondentKeyInput } from '../api/_lib/surveyAssignment.js';
import { REPEATABLE_ROW_FIELD_TYPES } from '../shared/formRepeatableRows.js';

const directory = new URL('../mobile/contracts/native-session-surveys-v1/', import.meta.url);
const json = async name => JSON.parse(await readFile(new URL(name, directory), 'utf8'));
const [checklist, questionnaire, submission, anonymous, responses] = await Promise.all([
  'question-types.json', 'questionnaire-core.json', 'submission-core.json',
  'conditional-anonymous.json', 'responses.json',
].map(json));
const { form } = questionnaire;

test('synthetic full GET fixture uses actual public projection keys and stable associations', async () => {
  const source = await readFile(new URL('../api/_routes/public/survey-assignment/[token].js', import.meta.url), 'utf8');
  const projection = source.match(/const PUBLIC_FORM_FIELDS = \[([\s\S]*?)\];/);
  assert.ok(projection, 'Locate canonical response projection');
  const keys = new Set([...projection[1].matchAll(/'([^']+)'/g)].map(match => match[1]));
  for (const key of Object.keys(form)) assert.ok(keys.has(key), `Unexpected public form property: ${key}`);
  assert.equal(questionnaire.data, undefined);
  assert.equal(questionnaire.session.id, questionnaire.session_feedback.sessionId);
  assert.equal(submission.form_id, form.id);
  assert.equal(submission.assignment_token, questionnaire.assignment.token);
  const ids = form.fields.map(field => field.id);
  assert.equal(new Set(ids).size, ids.length);
  const pages = new Set(form.pages.map(page => page.id));
  for (const field of form.fields) assert.ok(!field.page_id || pages.has(field.page_id));
});

test('portable fixture exercises every documented type and every score style', () => {
  assert.deepEqual([...new Set(form.fields.map(field => field.type))].sort(), [...checklist.portable].sort());
  assert.deepEqual(form.fields.filter(field => field.type === 'score').map(field => field.score_style).sort(),
    [...checklist.scoreStyles].sort());
  const fieldIds = new Set(form.fields.map(field => field.id));
  for (const key of Object.keys(submission.submission_data)) assert.ok(fieldIds.has(key));
  assert.equal(submission.submission_data.q_intro, undefined);
  assert.equal(submission.submission_data.q_image, undefined);
});

test('native checklist accounts for every explicit current web control and repeatable alias', async () => {
  const renderer = await readFile(new URL('../client/src/components/forms/FormRenderer.jsx', import.meta.url), 'utf8');
  const actual = new Set([...renderer.matchAll(/^      case '([^']+)':/gm)].map(match => match[1]));
  actual.add('image_buttons');
  REPEATABLE_ROW_FIELD_TYPES.forEach(type => actual.add(type));
  const documented = new Set([...checklist.portable, ...checklist.blockedPendingDependencyOrSharedRuleContract]);
  for (const type of actual) assert.ok(documented.has(type), `Document web/native support for new type: ${type}`);
  for (const type of checklist.portable) assert.ok(actual.has(type), `Portable type is not in renderer: ${type}`);
  assert.equal(checklist.portable.includes('file'), false);
  assert.equal(checklist.portable.includes('signature'), false);
});

test('per-type primitive answers preserve current web encodings', () => {
  const values = submission.submission_data;
  for (const field of form.fields) {
    const value = values[field.id];
    if (['instructions', 'image'].includes(field.type)) { assert.equal(value, undefined); continue; }
    if (field.type === 'score') {
      assert.ok(value.na === true || Number.isInteger(value.score)); continue;
    }
    if (['boolean', 'terms_conditions'].includes(field.type)) {
      assert.equal(typeof value, 'boolean'); continue;
    }
    if (['list', 'checkbox'].includes(field.type)) {
      assert.ok(Array.isArray(value) && value.every(item => typeof item === 'string')); continue;
    }
    assert.equal(typeof value, 'string', field.type);
    if (['dropdown', 'select', 'radio'].includes(field.type)) {
      const choices = field.options.map(option => String(typeof option === 'object'
        ? option.value ?? option.id ?? '' : option));
      assert.ok(choices.includes(value));
    }
  }
  assert.match(values.q_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(values.q_time, /^\d{2}:\d{2}$/);
});

test('all-style fixture passes actual scoring with server-owned totals and NA exclusion', () => {
  const result = scoreSubmission(form, submission.submission_data);
  assert.deepEqual(result.errors, []);
  assert.equal(result.answers.length, 6);
  assert.equal(result.overallWeighted, 0.758333);
  assert.equal(result.overallUnweighted, 0.76);
  const na = result.answers.find(answer => answer.field_id === 'q_descriptive');
  assert.equal(na.is_na, true);
  assert.equal(na.included_in_overall, false);
});

test('conditional anonymous fixture has independent visibility, required checks and safe answers', () => {
  assert.deepEqual(validateAnonymousCompletionConfiguration({
    ...anonymous.form, allow_save_continue_later: false,
  }), []);
  for (const example of anonymous.examples) {
    const { fields, pages, visibility_rules: rules } = anonymous.form;
    const hidden = computeHiddenFieldIds(fields, pages, rules, example.submission_data);
    assert.deepEqual([...hidden].sort(), [...example.hiddenFieldIds].sort());
    assert.deepEqual(enhancedRequiredAnswerErrors(fields, example.submission_data, hidden), []);
    assert.deepEqual(enhancedAnonymousAnswers(fields, example.submission_data), example.submission_data);
    assert.deepEqual(scoreSubmission(anonymous.form, example.submission_data).errors, []);
  }
  assert.deepEqual(Object.keys(anonymous.submission).sort(),
    ['form_id', 'assignment_token', 'idempotency_key', 'submission_data'].sort());
});

test('documented required-field and score error examples match existing helpers', () => {
  const missing = enhancedRequiredAnswerErrors(anonymous.form.fields, { q_rating: { score: 2 } });
  const expected = responses.cases.find(example => example.name === 'anonymous-required-validation');
  assert.deepEqual(missing, expected.body.errors);
  const invalid = scoreSubmission(form, { ...submission.submission_data, q_stars: { score: 6 } });
  assert.deepEqual(invalid.errors, responses.cases.find(example => example.name === 'score-validation').body.details);
  // The v2 shared contract resolves the former false/whitespace discrepancy.
  assert.equal(isFieldValueFilled({ type: 'boolean', required: true }, false), true);
  assert.equal(isFieldValueFilled({ type: 'text', required: true }, '   '), false);
  assert.deepEqual(enhancedRequiredAnswerErrors([{ id: 'flag', type: 'boolean', required: true }], { flag: false }), []);
});

test('payload preparation strips display answers but does not silently drop hidden inputs', () => {
  const prepared = prepareFormSubmissionValues([
    { id: 'intro', type: 'instructions' }, { id: 'picture', type: 'image' },
    { id: 'conditional', type: 'text', starts_hidden: true },
  ], { intro: '<p>Changed display</p>', picture: 'not an answer', conditional: 'Retained answer' });
  assert.deepEqual(prepared, { conditional: 'Retained answer' });
});

test('session timing/attendance use authoritative state and contexts remain assignment-specific', () => {
  const assignment = { id: 'assignment-a', session_id: questionnaire.session.id,
    status: 'active', require_session_attendance: false };
  const session = { end_time: questionnaire.session_feedback.sessionEndsAt };
  const before = sessionFeedbackState(assignment, session, { now: new Date('2099-01-01T11:00:00Z') });
  assert.equal(before.canView, true);
  assert.equal(before.canAnswer, false);
  assert.equal(before.canSubmit, false);
  assert.equal(before.reason, 'SESSION_NOT_ENDED');
  const after = { now: new Date('2099-01-01T12:01:00Z') };
  assert.equal(sessionFeedbackState(assignment, session, after).canSubmit, true);
  const attendedOnly = { ...assignment, require_session_attendance: true };
  assert.equal(sessionFeedbackState(attendedOnly, session, after).reason, 'SESSION_ATTENDANCE_REQUIRED');
  assert.equal(sessionFeedbackState(attendedOnly, session, { ...after, attended: true }).canSubmit, true);
  assert.notEqual(respondentKeyInput('tenant', form.id, 'assignment-a', 'synthetic-principal'),
    respondentKeyInput('tenant', form.id, 'assignment-b', 'synthetic-principal'));
});

test('anonymous response fixtures reveal no answer IDs and error codes are source-backed', async () => {
  const sources = await Promise.all([
    '../api/_routes/public/form-submission.js', '../api/_lib/sessionSurveys.js', '../api/_lib/surveyAssignment.js',
  ].map(path => readFile(new URL(path, import.meta.url), 'utf8')));
  const code = sources.join('\n');
  for (const example of responses.cases) {
    assert.ok(Number.isInteger(example.status));
    if (example.body.code) assert.ok(code.includes(`'${example.body.code}'`), `Unknown error: ${example.body.code}`);
    if (example.name.startsWith('anonymous-') && example.status === 200) {
      assert.equal(example.body.accepted, true);
      for (const forbidden of ['id', 'submission_id', 'response_id', 'member_id', 'email']) {
        assert.equal(Object.hasOwn(example.body, forbidden), false);
      }
    }
  }
});

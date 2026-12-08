import test from 'node:test';
import assert from 'node:assert/strict';
import { createFormCopy } from './formDuplication.js';
import { validateFormMutationAccessSave } from './formMutationContract.js';

test('unsafe public member configuration copies as an editable draft without bypassing activation checks', () => {
  const original = {
    id: 'source', name: 'Associate join', slug: 'associate-join',
    is_active: true, require_authentication: false, mutation_access_policy: null,
    fields: [{ id: 'email', type: 'email' }],
    structured_actions: { actions: [{ operation: 'update', target: { kind: 'member' } }] },
    entity_pipelines: { members: [{
      id: 'member', uniqueness_key: 'email', mappings: [
        { source_field_id: 'email', target_type: 'core', target_field: 'email' },
      ],
    }], organisations: [] },
    created_at: 'old', archived_at: 'old', submission_count: 50,
  };
  assert.equal(validateFormMutationAccessSave({ form: original, isCreate: true }).ok, false);
  const copy = createFormCopy(original, 123);
  assert.equal(copy.is_active, false);
  assert.equal(copy.id, undefined);
  assert.equal(copy.archived_at, undefined);
  assert.equal(copy.created_at, undefined);
  assert.equal(copy.submission_count, 0);
  assert.equal(copy.slug, 'associate-join-copy-123');
  assert.deepEqual(copy.entity_pipelines, original.entity_pipelines);
  assert.deepEqual(copy.fields, original.fields);
  assert.equal(copy.require_authentication, false);
  assert.equal(original.is_active, true);
  assert.equal(validateFormMutationAccessSave({ form: copy, isCreate: true }).ok, true);
  assert.equal(validateFormMutationAccessSave({
    form: { ...copy, is_active: true }, previousForm: copy,
  }).ok, false, 'activating an unsafe copied contract must still be rejected');
});

test('duplicating an active published survey resets survey lifecycle and version to an unpublished draft', () => {
  const original = {
    id: 'survey-1',
    name: 'Away day survey',
    slug: 'away-day-survey',
    form_type: 'survey',
    is_active: true,
    require_authentication: true,
    survey_settings: {
      status: 'published',
      lifecycle_state: 'active',
      current_version: 2,
      has_unpublished_changes: true,
      published_at: '2026-12-01T10:00:00Z',
      response_identity: 'identified',
      anonymity_threshold: 3,
      one_submission_per_respondent: true,
      survey_audit_log: [{ action: 'publish' }],
    },
  };
  const copy = createFormCopy(original, 456);
  assert.equal(copy.is_active, false);
  assert.equal(copy.survey_settings.lifecycle_state, 'draft');
  assert.equal(copy.survey_settings.status, 'draft');
  assert.equal(copy.survey_settings.current_version, 0);
  assert.equal(copy.survey_settings.has_unpublished_changes, false);
  assert.equal(copy.survey_settings.published_at, undefined);
  assert.deepEqual(copy.survey_settings.survey_audit_log, []);
  assert.equal(copy.survey_settings.response_identity, 'identified');
  assert.equal(copy.survey_settings.anonymity_threshold, 3);
  assert.equal(copy.survey_settings.one_submission_per_respondent, true);
  assert.equal(original.survey_settings.lifecycle_state, 'active');
  assert.equal(original.survey_settings.current_version, 2);
});

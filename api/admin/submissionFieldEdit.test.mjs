import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import test from 'node:test';
import {
  effectiveSubmissionFieldEdit,
  normalizeSubmissionFieldIds,
  validateSubmissionFieldEditCandidates,
} from './_submissionFieldEdit.js';
import { validateFormNotListedText } from '../../shared/formNotListedChoice.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function relationshipValidator(validSelections) {
  return {
    async validateSubmission({ submissionData }) {
      if (submissionData.relationship
        && validSelections[submissionData.organisation] !== submissionData.relationship) {
        throw new Error('Invalid relationship selection');
      }
    },
  };
}

const form = {
  fields: [
    { id: 'organisation', type: 'organisation_dropdown' },
    {
      id: 'relationship',
      type: 'relationship_dropdown',
      parent_field_id: 'organisation',
    },
    { id: 'notes', type: 'text' },
  ],
};

test('relationship field edits validate the complete submission and reject forged IDs', async () => {
  const submissionData = effectiveSubmissionFieldEdit({
    organisation: 'org-1',
    relationship: 'related-1',
    notes: 'saved',
  }, 'relationship', 'forged-related-id');
  await assert.rejects(
    () => relationshipValidator({ 'org-1': 'related-1' })
      .validateSubmission({ form, submissionData }),
    /Invalid relationship selection/,
  );
});

test('organisation edits retain and validate an existing dependent relationship value', async () => {
  const submissionData = effectiveSubmissionFieldEdit({
    organisation: 'org-1',
    relationship: 'related-1',
    notes: 'saved',
  }, 'organisation', 'org-2');
  await assert.rejects(
    () => relationshipValidator({
        'org-1': 'related-1',
        'org-2': 'related-2',
      }).validateSubmission({ form, submissionData }),
    /Invalid relationship selection/,
  );
});

test('valid edits return all saved values with only the requested field changed', async () => {
  const updated = effectiveSubmissionFieldEdit({
    organisation: 'org-1',
    relationship: 'related-1',
    notes: 'before',
  }, 'notes', 'after');
  await relationshipValidator({ 'org-1': 'related-1' })
    .validateSubmission({ form, submissionData: updated });

  assert.deepEqual(updated, {
    organisation: 'org-1',
    relationship: 'related-1',
    notes: 'after',
  });
});

test('legacy name-keyed main and DD values are normalized before both validations', async () => {
  const legacyForm = {
    fields: [
      { id: 'organisation', name: 'Organisation', type: 'organisation_dropdown' },
      { id: 'relationship', name: 'Department', type: 'relationship_dropdown' },
      { id: 'notes', name: 'Notes', type: 'text' },
    ],
  };
  const validated = [];
  const result = await validateSubmissionFieldEditCandidates({
    relationshipService: {
      async validateSubmission({ submissionData }) {
        validated.push(submissionData);
      },
    },
    form: legacyForm,
    submissionData: {
      Organisation: 'org-legacy',
      Department: 'related-legacy',
      mainOnly: 'preserved',
    },
    originalFormValues: {
      Organisation: 'org-dd-legacy',
      Department: 'related-dd-legacy',
      ddOnly: 'preserved',
    },
    hasDueDiligenceRecord: true,
    fieldId: 'notes',
    value: 'edited',
  });

  assert.deepEqual(
    validated,
    [
      {
        organisation: 'org-legacy',
        relationship: 'related-legacy',
        notes: 'edited',
      },
      {
        organisation: 'org-dd-legacy',
        relationship: 'related-dd-legacy',
        notes: 'edited',
      },
    ],
  );
  assert.deepEqual(
    normalizeSubmissionFieldIds(legacyForm, result.updatedSubmissionData),
    {
      organisation: 'org-legacy',
      relationship: 'related-legacy',
      notes: 'edited',
    },
  );
  assert.equal(result.updatedSubmissionData.mainOnly, 'preserved');
  assert.equal(result.updatedOriginalValues.ddOnly, 'preserved');
});

test('divergent DD values must validate after the main candidate before persistence', async () => {
  const validated = [];
  const relationshipService = {
    async validateSubmission({ submissionData }) {
      validated.push(submissionData);
      if (submissionData.relationship === 'dd-unrelated') {
        throw new Error('Invalid relationship selection');
      }
    },
  };

  await assert.rejects(
    () => validateSubmissionFieldEditCandidates({
      relationshipService,
      form,
      submissionData: {
        organisation: 'org-1',
        relationship: 'related-1',
        mainOnly: 'keep-main',
      },
      originalFormValues: {
        organisation: 'org-1',
        relationship: 'dd-unrelated',
        ddOnly: 'keep-dd',
      },
      hasDueDiligenceRecord: true,
      fieldId: 'notes',
      value: 'edited',
    }),
    /Invalid relationship selection/,
  );
  assert.equal(validated.length, 2);
  assert.equal(validated[0].relationship, 'related-1');
  assert.equal(validated[1].relationship, 'dd-unrelated');
});

test('candidate persistence preserves unrelated main and DD stored keys', async () => {
  const result = await validateSubmissionFieldEditCandidates({
    relationshipService: relationshipValidator({ 'org-1': 'related-1' }),
    form,
    submissionData: {
      organisation: 'org-1', relationship: 'related-1', mainOnly: 'keep-main',
    },
    originalFormValues: {
      organisation: 'org-1', relationship: 'related-1', ddOnly: 'keep-dd',
    },
    hasDueDiligenceRecord: true,
    fieldId: 'notes',
    value: 'edited',
  });
  assert.equal(result.updatedSubmissionData.mainOnly, 'keep-main');
  assert.equal(result.updatedOriginalValues.ddOnly, 'keep-dd');
});

test('single-field validation preserves reserved not-listed metadata and clears only edited-away text', async () => {
  const notListedForm = {
    fields: [
      {
        id: 'organisation',
        type: 'organisation_dropdown',
        not_listed_choice: { enabled: true, label: 'Other organisation' },
      },
      { id: 'notes', type: 'text' },
    ],
  };
  const saved = {
    organisation: '__form_not_listed__',
    notes: 'before',
    __not_listed_choice_labels: { organisation: 'Original label' },
    __not_listed_choice_text: { organisation: 'Independent organisation' },
  };
  const validated = [];
  const result = await validateSubmissionFieldEditCandidates({
    relationshipService: {
      async validateSubmission({ submissionData }) {
        validated.push(submissionData);
      },
    },
    form: notListedForm,
    submissionData: saved,
    hasDueDiligenceRecord: false,
    fieldId: 'notes',
    value: 'after',
  });
  assert.deepEqual(validated[0].__not_listed_choice_text, {
    organisation: 'Independent organisation',
  });
  assert.deepEqual(validated[0].__not_listed_choice_labels, {
    organisation: 'Original label',
  });
  assert.equal(result.updatedSubmissionData.notes, 'after');

  const listed = effectiveSubmissionFieldEdit(saved, 'organisation', 'org-1');
  assert.equal(listed.__not_listed_choice_text, undefined);
  assert.deepEqual(listed.__not_listed_choice_labels, { organisation: 'Original label' });
});

test('unrelated admin edits tolerate trusted legacy missing text while correction requires and stores text', async () => {
  const legacyForm = {
    fields: [
      {
        id: 'organisation',
        type: 'organisation_dropdown',
        not_listed_choice: { enabled: true, label: 'Other organisation' },
      },
      { id: 'notes', type: 'text' },
    ],
  };
  const relationshipService = {
    async validateSubmission({ form, submissionData, allowMissingNotListedText }) {
      const result = validateFormNotListedText(form.fields, submissionData, {
        allowMissingText: allowMissingNotListedText,
      });
      if (!result.valid) throw new Error(result.error);
    },
  };
  const legacy = {
    organisation: '__form_not_listed__',
    notes: 'before',
  };
  const unrelated = await validateSubmissionFieldEditCandidates({
    relationshipService,
    form: legacyForm,
    submissionData: legacy,
    hasDueDiligenceRecord: false,
    fieldId: 'notes',
    value: 'after',
  });
  assert.equal(unrelated.updatedSubmissionData.notes, 'after');

  await assert.rejects(
    validateSubmissionFieldEditCandidates({
      relationshipService,
      form: legacyForm,
      submissionData: {
        ...legacy,
        __not_listed_choice_text: { organisation: '   ' },
      },
      hasDueDiligenceRecord: false,
      fieldId: 'notes',
      value: 'after',
    }),
    /Please specify the not-listed value/,
  );

  await assert.rejects(
    validateSubmissionFieldEditCandidates({
      relationshipService,
      form: legacyForm,
      submissionData: legacy,
      hasDueDiligenceRecord: false,
      fieldId: 'organisation',
      value: '__form_not_listed__',
    }),
    /Please specify the not-listed value/,
  );

  const corrected = await validateSubmissionFieldEditCandidates({
    relationshipService,
    form: legacyForm,
    submissionData: legacy,
    hasDueDiligenceRecord: false,
    fieldId: 'organisation',
    value: '__form_not_listed__',
    hasNotListedText: true,
    notListedText: 'Independent organisation',
  });
  assert.deepEqual(corrected.updatedSubmissionData.__not_listed_choice_text, {
    organisation: 'Independent organisation',
  });
});

test('future-only amendment validation rejects changed dates but preserves unchanged historical dates in both stores', async () => {
  const futureForm = {
    fields: [
      { id: 'start_date', type: 'date', future_only: true },
      {
        id: 'rows',
        type: 'repeatable_rows',
        children: [{ id: 'child_date', type: 'date', future_only: true }],
      },
      { id: 'notes', type: 'text' },
    ],
  };
  const oldAnswers = {
    start_date: '2020-01-01',
    rows: [{ _row_id: 'row-1', child_date: '2020-01-02' }],
    notes: 'before',
  };
  const validated = [];
  const relationshipService = {
    async validateSubmission({ submissionData }) {
      validated.push(submissionData);
    },
  };

  await assert.rejects(
    () => validateSubmissionFieldEditCandidates({
      relationshipService,
      form: futureForm,
      submissionData: { ...oldAnswers, start_date: '2099-01-01' },
      originalFormValues: { ...oldAnswers, start_date: '2099-01-01' },
      hasDueDiligenceRecord: true,
      fieldId: 'start_date',
      value: '2020-01-03',
    }),
    (error) => error.code === 'FUTURE_DATE_INVALID'
      && error.details?.[0]?.field_id === 'start_date',
  );
  assert.equal(validated.length, 0, 'invalid amendments must stop before relationship validation');

  const unchanged = await validateSubmissionFieldEditCandidates({
    relationshipService,
    form: futureForm,
    submissionData: oldAnswers,
    originalFormValues: {
      ...oldAnswers,
      rows: [{ _row_id: 'row-1', child_date: '2020-01-02' }],
    },
    hasDueDiligenceRecord: true,
    fieldId: 'notes',
    value: 'after',
  });
  assert.equal(validated.length, 2, 'both main and DD candidates are validated');
  assert.equal(unchanged.updatedSubmissionData.start_date, oldAnswers.start_date);
  assert.equal(unchanged.updatedOriginalValues.rows[0].child_date, '2020-01-02');
});

test('future-only amendment validation skips hidden dates and uses authoritative LMIC visibility options', async () => {
  const hiddenForm = {
    fields: [{
      id: 'hidden_date',
      type: 'date',
      future_only: true,
      starts_hidden: true,
    }],
  };
  const relationshipService = { async validateSubmission() {} };
  const hidden = await validateSubmissionFieldEditCandidates({
    relationshipService,
    form: hiddenForm,
    submissionData: { hidden_date: '2099-01-01' },
    originalFormValues: { hidden_date: '2099-01-01' },
    hasDueDiligenceRecord: true,
    fieldId: 'hidden_date',
    value: '2020-01-01',
  });
  assert.equal(hidden.updatedSubmissionData.hidden_date, '2020-01-01');

  const lmicForm = {
    fields: [
      { id: 'country', type: 'country' },
      { id: 'conditional_date', type: 'date', future_only: true, starts_hidden: true },
    ],
    visibility_rules: [{
      conditions: [{ field_id: 'country', operator: 'is_not_lmic' }],
      actions: [{
        action_type: 'visibility',
        field_states: { conditional_date: { visible: true } },
      }],
    }],
  };
  await assert.rejects(
    () => validateSubmissionFieldEditCandidates({
      relationshipService,
      form: lmicForm,
      submissionData: { country: 'US', conditional_date: '2099-01-01' },
      originalFormValues: { country: 'US', conditional_date: '2099-01-01' },
      hasDueDiligenceRecord: false,
      fieldId: 'conditional_date',
      value: '2020-01-01',
      visibilityOptions: { lmicCodes: ['BD'] },
    }),
    (error) => error.code === 'FUTURE_DATE_INVALID'
      && error.details?.[0]?.field_id === 'conditional_date',
  );
});

test('amendment validation applies month/year restrictions at a frozen UTC boundary while preserving unchanged historical answers', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: new Date('2024-02-29T23:59:59.999Z'),
  });
  const amendForm = {
    fields: [{
      id: 'rows',
      type: 'repeatable_rows',
      children: [
        {
          id: 'historical_month',
          type: 'date',
          date_precision: 'month',
          date_restriction: 'future',
        },
        {
          id: 'historical_year',
          type: 'date',
          date_precision: 'year',
          date_restriction: 'past',
        },
      ],
    }],
  };
  const oldAnswers = {
    rows: [{
      _row_id: 'row-1',
      historical_month: '2020-01',
      historical_year: '2999',
    }],
  };
  const relationshipService = { async validateSubmission() {} };

  await validateSubmissionFieldEditCandidates({
    relationshipService,
    form: amendForm,
    submissionData: oldAnswers,
    originalFormValues: oldAnswers,
    hasDueDiligenceRecord: true,
    fieldId: 'notes',
    value: 'edited',
  });

  await validateSubmissionFieldEditCandidates({
    relationshipService,
    form: amendForm,
    submissionData: oldAnswers,
    originalFormValues: oldAnswers,
    hasDueDiligenceRecord: false,
    fieldId: 'rows',
    value: [{
      _row_id: 'row-1',
      historical_month: '2020-01',
      historical_year: '2024',
    }],
  });

  await assert.rejects(
    () => validateSubmissionFieldEditCandidates({
      relationshipService,
      form: amendForm,
      submissionData: oldAnswers,
      originalFormValues: oldAnswers,
      hasDueDiligenceRecord: false,
      fieldId: 'rows',
      value: [{
        _row_id: 'row-1',
        historical_month: '2020-01',
        historical_year: '2025',
      }],
    }),
    (error) => error.code === 'FUTURE_DATE_INVALID'
      && error.details?.some(detail => detail.child_id === 'historical_year'),
  );
});

test('update endpoint fetches DD and validates both candidates before any write', () => {
  const source = readFileSync(path.join(here, '../_routes/admin/update-submission-field.js'), 'utf8');
  const accessCheck = source.indexOf("isResourceExcluded(exclusions, 'page_FormSubmissions')");
  const submissionRead = source.indexOf(".from('form_submission')");
  assert.ok(accessCheck > -1 && accessCheck < submissionRead, 'authorization must run before submission reads');
  assert.match(source, /if \(!context\.tenantUserId\)/);
  assert.match(source, /if \(!context\.roleId\)[\s\S]*?status\(403\)/);
  assert.match(
    source,
    /\.from\('role'\)[\s\S]*?\.eq\('id', context\.roleId\)[\s\S]*?\.eq\('tenant_id', context\.tenantId\)/,
  );
  assert.match(source, /context\.memberExcludedFeatures/);
  assert.match(
    source,
    /\.from\('form_submission'\)[\s\S]*?\.select\('id, form_id, submission_data'\)[\s\S]*?\.eq\('id', submission_id\)[\s\S]*?\.eq\('tenant_id', session\.tenant_id\)[\s\S]*?\.single\(\)/,
  );
  assert.match(source, /\.from\('form'\)[\s\S]*?\.eq\('tenant_id', session\.tenant_id\)/);
  assert.match(source, /createFormRelationshipService\(\{[\s\S]*?tenantId: session\.tenant_id/);
  assert.match(source, /validateSubmissionFieldEditCandidates\(/);
  assert.match(source, /notListedText: not_listed_text/);
  const ddFetch = source.indexOf(".from('form_submission_due_diligence')");
  const validation = source.indexOf('validateSubmissionFieldEditCandidates({');
  const firstUpdate = source.indexOf('.update({ submission_data:');
  assert.ok(ddFetch > -1 && ddFetch < validation, 'DD values must be fetched before validation');
  assert.ok(
    validation < firstUpdate,
    'both candidate validations must complete before the first write',
  );
  assert.match(source, /error instanceof FormRelationshipError && error\.status < 500/);
  assert.match(source, /status\(400\)\.json\(\{ error: error\.message \|\| 'Invalid form field value' \}\)/);
  assert.match(source, /status\(500\)\.json\(\{ error: 'Failed to validate submission' \}\)/);
  assert.match(
    source,
    /\.update\(\{ submission_data: updatedSubmissionData \}\)[\s\S]*?\.eq\('id', submission_id\)[\s\S]*?\.eq\('tenant_id', session\.tenant_id\)/,
  );
});
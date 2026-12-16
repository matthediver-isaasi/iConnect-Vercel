// Run: node --test client/src/lib/automaticMembership.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  operatorsForDataType,
  isNullaryOperator,
  isMultiValueOperator,
  normalizeConditionValue,
  buildFieldOptions,
  fieldOptionKey,
  eventRefKey,
  formatEventShortDate,
  formatEventOptionLabel,
  sortEventsAlphabetically,
  filterEventsByQuery,
  formatEventAttendanceSummary,
  blankFilterGroup,
  blankCondition,
  validateAutoConfig,
} from './automaticMembership.js';

// ── operatorsForDataType ──────────────────────────────────────────────────────

test('operatorsForDataType: canonical text operators', () => {
  const vals = operatorsForDataType('text').map((o) => o.value);
  assert.ok(vals.includes('contains'));
  assert.ok(vals.includes('equals'));
  assert.ok(vals.includes('not_equals'));
  assert.ok(vals.includes('is_empty'));
  assert.ok(vals.includes('is_not_empty'));
  // must NOT contain old invented codes
  assert.ok(!vals.includes('eq'), 'eq must not be present');
  assert.ok(!vals.includes('neq'), 'neq must not be present');
  assert.ok(!vals.includes('not_contains'), 'not_contains must not be present');
});

test('operatorsForDataType: canonical boolean operators — no value input needed', () => {
  const vals = operatorsForDataType('boolean').map((o) => o.value);
  assert.deepEqual(vals, ['is_true', 'is_false', 'is_empty', 'is_not_empty']);
});

test('operatorsForDataType: canonical number operators', () => {
  const vals = operatorsForDataType('number').map((o) => o.value);
  assert.ok(vals.includes('greater_than'));
  assert.ok(vals.includes('less_than'));
  assert.ok(vals.includes('equals'));
  assert.ok(vals.includes('not_equals'));
  // must NOT contain old invented codes
  assert.ok(!vals.includes('gt'), 'gt must not be present');
  assert.ok(!vals.includes('lt'), 'lt must not be present');
  assert.ok(!vals.includes('gte'), 'gte must not be present');
  assert.ok(!vals.includes('lte'), 'lte must not be present');
});

test('operatorsForDataType: canonical date operators', () => {
  const vals = operatorsForDataType('date').map((o) => o.value);
  assert.ok(vals.includes('before'));
  assert.ok(vals.includes('after'));
  assert.ok(vals.includes('equals'));
  assert.ok(!vals.includes('gt'), 'gt must not be present');
  assert.ok(!vals.includes('lt'), 'lt must not be present');
});

test('operatorsForDataType: canonical select operators', () => {
  const vals = operatorsForDataType('select').map((o) => o.value);
  assert.ok(vals.includes('equals'));
  assert.ok(vals.includes('is_one_of'));
  assert.ok(vals.includes('is_not_one_of'));
  assert.ok(!vals.includes('any_of'), 'any_of must not be present');
  assert.ok(!vals.includes('none_of'), 'none_of must not be present');
});

test('operatorsForDataType: multi_select uses containment operators', () => {
  assert.deepEqual(operatorsForDataType('multi_select').map((o) => o.value), [
    'is_one_of', 'is_not_one_of', 'is_empty', 'is_not_empty',
  ]);
});

test('operatorsForDataType: decimal uses number operators', () => {
  assert.deepEqual(
    operatorsForDataType('decimal').map((o) => o.value),
    operatorsForDataType('number').map((o) => o.value),
  );
});

test('operatorsForDataType: unknown type falls back to text operators', () => {
  const vals = operatorsForDataType('unknown_xyz').map((o) => o.value);
  assert.ok(vals.includes('contains'));
});

// ── isNullaryOperator ─────────────────────────────────────────────────────────

test('isNullaryOperator: true for is_empty / is_not_empty', () => {
  assert.equal(isNullaryOperator('is_empty'), true);
  assert.equal(isNullaryOperator('is_not_empty'), true);
});

test('isNullaryOperator: true for boolean is_true / is_false', () => {
  assert.equal(isNullaryOperator('is_true'), true);
  assert.equal(isNullaryOperator('is_false'), true);
});

test('isNullaryOperator: false for value-bearing operators', () => {
  assert.equal(isNullaryOperator('equals'), false);
  assert.equal(isNullaryOperator('contains'), false);
  assert.equal(isNullaryOperator('greater_than'), false);
});

// ── isMultiValueOperator ──────────────────────────────────────────────────────

test('isMultiValueOperator: true for is_one_of / is_not_one_of', () => {
  assert.equal(isMultiValueOperator('is_one_of'), true);
  assert.equal(isMultiValueOperator('is_not_one_of'), true);
});

test('isMultiValueOperator: false for single-value operators', () => {
  assert.equal(isMultiValueOperator('equals'), false);
  assert.equal(isMultiValueOperator('contains'), false);
  assert.equal(isMultiValueOperator('is_empty'), false);
});

// ── normalizeConditionValue ───────────────────────────────────────────────────

test('normalizeConditionValue: undefined for nullary operators', () => {
  assert.equal(normalizeConditionValue('is_empty', 'anything'), undefined);
  assert.equal(normalizeConditionValue('is_not_empty', 'anything'), undefined);
  assert.equal(normalizeConditionValue('is_true', 'yes'), undefined);
  assert.equal(normalizeConditionValue('is_false', 'no'), undefined);
});

test('normalizeConditionValue: wraps scalar in array for is_one_of', () => {
  assert.deepEqual(normalizeConditionValue('is_one_of', 'foo'), ['foo']);
});

test('normalizeConditionValue: wraps scalar in array for is_not_one_of', () => {
  assert.deepEqual(normalizeConditionValue('is_not_one_of', 'bar'), ['bar']);
});

test('normalizeConditionValue: keeps existing array for is_one_of', () => {
  assert.deepEqual(normalizeConditionValue('is_one_of', ['a', 'b']), ['a', 'b']);
});

test('normalizeConditionValue: returns empty array for is_one_of with empty value', () => {
  assert.deepEqual(normalizeConditionValue('is_one_of', ''), []);
  assert.deepEqual(normalizeConditionValue('is_one_of', null), []);
});

test('normalizeConditionValue: passes through string for regular operators', () => {
  assert.equal(normalizeConditionValue('contains', 'hello'), 'hello');
  assert.equal(normalizeConditionValue('equals', '42'), '42');
});

// ── buildFieldOptions ─────────────────────────────────────────────────────────

test('buildFieldOptions: returns empty array for null input', () => {
  assert.deepEqual(buildFieldOptions(null), []);
  assert.deepEqual(buildFieldOptions(undefined), []);
});

test('buildFieldOptions: flattens member and organisation fields', () => {
  const fieldsData = {
    member: {
      core: [{ field_key: 'first_name', label: 'First Name', data_type: 'text' }],
      custom: [],
    },
    organization: {
      core: [{ field_key: 'name', label: 'Name', data_type: 'text' }],
      custom: [],
    },
  };
  const opts = buildFieldOptions(fieldsData);
  assert.equal(opts.length, 2);
  assert.equal(opts[0].entity_scope, 'member');
  assert.equal(opts[0].field_type, 'core');
  assert.equal(opts[0].field_key, 'first_name');
  assert.equal(opts[1].entity_scope, 'organization');
});

test('buildFieldOptions: annotates _label with scope prefix', () => {
  const fieldsData = {
    member: { core: [{ field_key: 'email', label: 'Email', data_type: 'text' }], custom: [] },
  };
  const opts = buildFieldOptions(fieldsData);
  assert.equal(opts[0]._label, 'Member · Email');
});

test('buildFieldOptions: tolerates backend sending key instead of field_key', () => {
  const fieldsData = {
    member: {
      core: [{ key: 'join_date', label: 'Join Date', data_type: 'date' }],
      custom: [],
    },
  };
  const opts = buildFieldOptions(fieldsData);
  assert.equal(opts.length, 1);
  assert.equal(opts[0].field_key, 'join_date');
});

test('buildFieldOptions: skips entries with neither field_key nor key', () => {
  const fieldsData = {
    member: {
      core: [{ label: 'No key', data_type: 'text' }],
      custom: [],
    },
  };
  assert.equal(buildFieldOptions(fieldsData).length, 0);
});

test('buildFieldOptions: omits field for scope not in data', () => {
  const fieldsData = {
    member: { core: [{ field_key: 'email', label: 'Email', data_type: 'text' }], custom: [] },
    // organization key absent entirely
  };
  assert.equal(buildFieldOptions(fieldsData).length, 1);
});

// ── blankFilterGroup / blankCondition ─────────────────────────────────────────
test('buildFieldOptions: organisation group core name and custom fields preserve metadata', () => {
  const custom = {
    key: 'tier', label: 'Tier', data_type: 'select',
    options: ['Regional', 'National'], description: 'Group tier',
  };
  const fields = {
    organization_group: {
      core: [{ key: 'name', label: 'Organisation Group Name', data_type: 'text' }],
      custom: [custom],
    },
  };
  const original = structuredClone(fields);
  const opts = buildFieldOptions(fields);
  assert.deepEqual(opts, [
    {
      ...fields.organization_group.core[0], field_key: 'name',
      entity_scope: 'organization_group', field_type: 'core',
      _label: 'Organisation Group · Organisation Group Name',
    },
    {
      ...custom, field_key: 'tier', entity_scope: 'organization_group',
      field_type: 'custom', _label: 'Organisation Group · Tier',
    },
  ]);
  assert.deepEqual(fields, original, 'metadata must not be mutated');
});

test('buildFieldOptions: organisation group supports field_key and only name as core', () => {
  const opts = buildFieldOptions({
    organization_group: {
      core: [
        { field_key: 'name', key: 'ignored', data_type: 'text' },
        { key: 'organization_id', data_type: 'text' },
        { key: 'parent.name', data_type: 'text' },
        { label: 'Missing key' },
      ],
      custom: [{ field_key: 'level', data_type: 'number' }],
    },
    secondary_organization_group: { core: [{ key: 'name' }] },
  });
  assert.deepEqual(opts.map((f) => [f.field_type, f.field_key, f.data_type]), [
    ['core', 'name', 'text'], ['custom', 'level', 'number'],
  ]);
});

test('fieldOptionKey: restored scope/type/key selects only its matching field', () => {
  const fields = Object.fromEntries(['member', 'organization', 'organization_group'].map((scope) => [
    scope, {
      core: [{ key: 'name', data_type: 'text' }],
      custom: [{ key: 'name', data_type: 'number' }, { key: 'tier:level', data_type: 'select' }],
    },
  ]));
  const opts = buildFieldOptions(fields);
  assert.equal(new Set(opts.map(fieldOptionKey)).size, opts.length);
  for (const option of opts) {
    const restored = JSON.parse(JSON.stringify({
      entity_scope: option.entity_scope, field_type: option.field_type, field_key: option.field_key,
    }));
    assert.equal(opts.find((f) => fieldOptionKey(f) === fieldOptionKey(restored)), option);
  }
});

test('buildFieldOptions: absent and malformed optional organisation group lists are harmless', () => {
  assert.deepEqual(buildFieldOptions({ organization_group: {} }), []);
  assert.deepEqual(buildFieldOptions({ organization_group: { core: null, custom: {} } }), []);
});


test('blankFilterGroup: returns one blank condition', () => {
  const fg = blankFilterGroup();
  assert.equal(fg.conditions.length, 1);
  assert.equal(fg.conditions[0].field_key, '');
});

test('blankCondition: defaults to member scope text field with contains', () => {
  const c = blankCondition();
  assert.equal(c.entity_scope, 'member');
  assert.equal(c.data_type, 'text');
  assert.equal(c.operator, 'contains');
  assert.equal(c.value, '');
});

test('blankFilterGroup: each call returns an independent object', () => {
  const a = blankFilterGroup();
  const b = blankFilterGroup();
  a.conditions[0].field_key = 'email';
  assert.equal(b.conditions[0].field_key, '', 'blankFilterGroup must not share state');
});

// ── validateAutoConfig ────────────────────────────────────────────────────────

const VALID_COND = {
  entity_scope: 'member',
  field_type: 'core',
  field_key: 'email',
  data_type: 'text',
  operator: 'contains',
  value: '@example.com',
};

const validConfig = {
  enabled: true,
  role: 'Member',
  filterGroups: [{ conditions: [VALID_COND] }],
  availableRoles: ['Member', 'Admin'],
};

test('validateAutoConfig: returns empty array when disabled', () => {
  assert.deepEqual(validateAutoConfig({ enabled: false }), []);
});

test('validateAutoConfig: returns empty array for a valid config', () => {
  assert.deepEqual(validateAutoConfig(validConfig), []);
});

test('validateAutoConfig: errors when no role selected', () => {
  const errors = validateAutoConfig({ ...validConfig, role: '' });
  assert.ok(errors.length > 0);
  assert.ok(/role/i.test(errors[0]));
});

test('validateAutoConfig: errors when role not in availableRoles', () => {
  const errors = validateAutoConfig({ ...validConfig, role: 'Unknown' });
  assert.ok(errors.length > 0);
});

test('validateAutoConfig: ignores availableRoles check when availableRoles is empty', () => {
  // empty availableRoles means no roles defined yet — role validity not checked
  const errors = validateAutoConfig({ ...validConfig, availableRoles: [] });
  assert.deepEqual(errors, []);
});

test('validateAutoConfig: errors when no filter groups', () => {
  const errors = validateAutoConfig({ ...validConfig, filterGroups: [] });
  assert.ok(errors.length > 0);
});

test('validateAutoConfig: errors when condition has no field_key', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [{ conditions: [{ ...blankCondition() }] }],
  });
  assert.ok(errors.length > 0);
});

test('validateAutoConfig: errors when value is empty string for non-nullary operator', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [
      {
        conditions: [
          { ...VALID_COND, operator: 'contains', value: '' },
        ],
      },
    ],
  });
  assert.ok(errors.length > 0);
});

test('validateAutoConfig: errors when array value is empty for is_one_of', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [
      {
        conditions: [
          { entity_scope: 'member', field_type: 'core', field_key: 'status', data_type: 'select', operator: 'is_one_of', value: [] },
        ],
      },
    ],
  });
  assert.ok(errors.length > 0);
});

test('validateAutoConfig: accepts non-empty array value for is_one_of', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [
      {
        conditions: [
          { entity_scope: 'member', field_type: 'core', field_key: 'status', data_type: 'select', operator: 'is_one_of', value: ['active'] },
        ],
      },
    ],
  });
  assert.deepEqual(errors, []);
});

test('validateAutoConfig: allows empty value for nullary operators (is_empty)', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [
      {
        conditions: [
          { ...VALID_COND, operator: 'is_empty', value: '' },
        ],
      },
    ],
  });
  assert.deepEqual(errors, []);
});

test('validateAutoConfig: allows empty value for boolean nullary operators (is_true)', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [
      {
        conditions: [
          { entity_scope: 'member', field_type: 'core', field_key: 'active', data_type: 'boolean', operator: 'is_true', value: '' },
        ],
      },
    ],
  });
  assert.deepEqual(errors, []);
});

test('validateAutoConfig: allows empty value for boolean nullary operators (is_false)', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [
      {
        conditions: [
          { entity_scope: 'member', field_type: 'core', field_key: 'active', data_type: 'boolean', operator: 'is_false', value: '' },
        ],
      },
    ],
  });
  assert.deepEqual(errors, []);
});

test('validateAutoConfig: errors when filter group has no conditions', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [{ conditions: [] }],
  });
  assert.ok(errors.length > 0);
});

test('validateAutoConfig: accepts multiple filter groups with valid conditions', () => {
  const errors = validateAutoConfig({
    ...validConfig,
    filterGroups: [
      { conditions: [VALID_COND] },
      { conditions: [{ ...VALID_COND, field_key: 'first_name', value: 'Jane' }] },
    ],
  });
  assert.deepEqual(errors, []);
});

test('event_registration helpers: operators, attendance summaries, and validateAutoConfig', () => {
  assert.deepEqual(operatorsForDataType('event_registration').map((o) => o.value), ['registered_for']);
  assert.equal(eventRefKey({ event_type: 'complex', event_id: 'ev-9' }), 'complex:ev-9');

  assert.equal(
    formatEventAttendanceSummary({ attendance_policy: { enabled: true, provider: 'zoom', threshold_minutes: 1, supported: true } }),
    'Online attendance: Zoom (min 1 min) or QR/manual check-in',
  );
  assert.equal(
    formatEventAttendanceSummary({ attendance_policy: { enabled: true, provider: 'teams', threshold_minutes: 20, supported: true } }),
    'Online attendance: Microsoft Teams (min 20 mins) or QR/manual check-in',
  );
  assert.equal(
    formatEventAttendanceSummary({ attendance_policy: { enabled: true, provider: null, threshold_minutes: 5, supported: false } }),
    'Online attendance provider not configured — QR/manual check-in only',
  );
  assert.equal(
    formatEventAttendanceSummary({ attendance_policy: { enabled: false, provider: null, threshold_minutes: 1, supported: false } }),
    'Online attendance tracking disabled — QR/manual check-in only',
  );

  const validEventCond = {
    entity_scope: 'event_registration',
    field_type: 'core',
    field_key: 'event_registration',
    data_type: 'event_registration',
    operator: 'registered_for',
    value: [{ event_type: 'standard', event_id: 'ev-1' }],
    require_attendance: true,
  };
  assert.deepEqual(validateAutoConfig({ ...validConfig, filterGroups: [{ conditions: [validEventCond] }] }), []);
  assert.ok(validateAutoConfig({ ...validConfig, filterGroups: [{ conditions: [{ ...validEventCond, value: [] }] }] }).length > 0);
  assert.ok(validateAutoConfig({ ...validConfig, filterGroups: [{ conditions: [{ ...validEventCond, value: [{ event_type: 'bad', event_id: 'ev-1' }] }] }] }).length > 0);
});

test('event picker formatting, alphabetical sorting, and forward type-ahead search', () => {
  assert.equal(formatEventShortDate('2026-12-15T18:00:00Z'), '15/12/26');
  assert.equal(formatEventShortDate('2027-03-09 18:00:00+00'), '09/03/27');
  assert.equal(formatEventShortDate(null), '');

  assert.equal(
    formatEventOptionLabel({ title: 'Cardiac Amyloidosis', start_date: '2026-12-15T18:00:00Z' }),
    'Cardiac Amyloidosis - 15/12/26',
  );
  assert.equal(
    formatEventOptionLabel({ title: 'Undated Event', start_date: null }),
    'Undated Event',
  );

  const unsorted = [
    { event_id: '3', event_type: 'standard', title: 'Zebra Workshop', start_date: '2026-01-01T10:00:00Z' },
    { event_id: '2', event_type: 'standard', title: 'alpha Seminar', start_date: '2027-03-09T18:00:00Z' },
    { event_id: '1', event_type: 'complex', title: 'Alpha Seminar', start_date: '2026-12-15T18:00:00Z' },
  ];
  const sorted = sortEventsAlphabetically(unsorted);
  assert.deepEqual(sorted.map((e) => e.event_id), ['1', '2', '3']);

  assert.deepEqual(filterEventsByQuery(sorted, 'zebra').map((e) => e.event_id), ['3']);
  assert.deepEqual(filterEventsByQuery(sorted, '09/03/27').map((e) => e.event_id), ['2']);
  assert.deepEqual(filterEventsByQuery(sorted, 'complex').map((e) => e.event_id), ['1']);
  assert.deepEqual(filterEventsByQuery(sorted, '   ').map((e) => e.event_id), ['1', '2', '3']);
});

import '../../scripts/test-support/isolation-boundary.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { invokeProcessor } from './processApplicationOrganizationName.test.mjs';

const TENANT_ID = 'tenant-runtime-org';
const OTHER_TENANT_ID = 'tenant-other';
const ORG_ID = 'org-runtime';
const GUEST_ROLE_ID = 'role-cpd-guest';
const JUNIOR_ROLE_ID = 'role-full-junior';
const LMIC_ROLE_ID = 'role-lmic-junior';
const FALLBACK_ROLE_ID = 'role-fallback';
const FOREIGN_ROLE_ID = 'role-foreign';
const CAPPED_ROLE_ID = 'role-capped';

const DEFAULT_ROLES = [
  { id: GUEST_ROLE_ID, name: 'CPD Guest', tenant_id: TENANT_ID, max_members: null },
  { id: JUNIOR_ROLE_ID, name: 'Full member junior', tenant_id: TENANT_ID, max_members: null },
  { id: LMIC_ROLE_ID, name: 'LMIC Full junior', tenant_id: TENANT_ID, max_members: null },
  { id: FALLBACK_ROLE_ID, name: 'Fallback role', tenant_id: TENANT_ID, max_members: null },
  { id: FOREIGN_ROLE_ID, name: 'Foreign role', tenant_id: OTHER_TENANT_ID, max_members: null },
  { id: CAPPED_ROLE_ID, name: 'Capped role', tenant_id: TENANT_ID, max_members: 1 },
];

const EMAIL_FIELD = { id: 'email', type: 'email', label: 'Email' };
const FIRST_NAME_FIELD = { id: 'first_name', type: 'text', label: 'First name' };
const CATEGORY_FIELD = {
  id: 'membership_category',
  type: 'select',
  label: 'Membership category',
  options: ['Full junior', 'LMIC Full junior', 'No role'],
};
const ADDITIONAL_EMAIL_FIELD = { id: 'add_email', type: 'email', label: 'Additional email' };
const ADDITIONAL_FIRST_NAME_FIELD = { id: 'add_first_name', type: 'text', label: 'Additional first name' };

function primaryPayload({
  roleAssignment,
  formValues = { email: 'existing@example.com', first_name: 'Alice', membership_category: 'Full junior' },
  additionalPipelines = [],
  fields = [EMAIL_FIELD, FIRST_NAME_FIELD, CATEGORY_FIELD],
  defaultMemberRoleId = null,
} = {}) {
  return {
    fields,
    form_values: formValues,
    application_level: 'member',
    create_entity_type: 'member',
    entity_action: 'upsert',
    member_entity_action: 'upsert',
    organization_entity_action: 'none',
    default_member_role_id: defaultMemberRoleId,
    entity_pipelines: {
      members: [
        {
          id: 'member-primary',
          label: 'Primary Member',
          isPrimary: true,
          role_assignment: roleAssignment,
          mappings: [
            { source_type: 'field', source_field_id: 'email', target_type: 'core', target_entity: 'member', target_field: 'email' },
            { source_type: 'field', source_field_id: 'first_name', target_type: 'core', target_entity: 'member', target_field: 'first_name' },
          ],
        },
        ...additionalPipelines,
      ],
      organisations: [],
    },
  };
}

function existingPrimaryMember(overrides = {}) {
  return {
    id: 'member-existing-primary',
    tenant_id: TENANT_ID,
    organization_id: ORG_ID,
    email: 'existing@example.com',
    first_name: 'Alice',
    role_id: GUEST_ROLE_ID,
    login_enabled: true,
    ...overrides,
  };
}

function existingAdditionalMember(overrides = {}) {
  return {
    id: 'member-existing-additional',
    tenant_id: TENANT_ID,
    organization_id: ORG_ID,
    email: 'colleague@example.com',
    first_name: 'Bob',
    role_id: GUEST_ROLE_ID,
    login_enabled: true,
    ...overrides,
  };
}

test('primary member update keeps existing role when apply_on_update is omitted or false', async () => {
  for (const flag of [undefined, false]) {
    const result = await invokeProcessor(
      primaryPayload({
        roleAssignment: {
          mode: 'from_field',
          source_field_id: 'membership_category',
          value_to_role_id: { 'Full junior': JUNIOR_ROLE_ID },
          fallback: 'default',
          ...(flag === undefined ? {} : { apply_on_update: flag }),
        },
      }),
      { existingMember: existingPrimaryMember(), roles: DEFAULT_ROLES },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const memberUpdate = result.updates.find(u => u.table === 'member');
    assert.ok(memberUpdate, 'expected primary member update');
    assert.equal('role_id' in memberUpdate.payload, false, 'role_id must not be written when apply_on_update is off');
  }
});

test('primary member update applies mapped role, explicit clear, and fixed fallback when apply_on_update is true', async (t) => {
  await t.test('mapped role', async () => {
    const result = await invokeProcessor(
      primaryPayload({
        roleAssignment: {
          mode: 'from_field',
          source_field_id: 'membership_category',
          value_to_role_id: { 'Full junior': JUNIOR_ROLE_ID, 'LMIC Full junior': LMIC_ROLE_ID },
          fallback: 'default',
          apply_on_update: true,
        },
        formValues: { email: 'existing@example.com', first_name: 'Alice', membership_category: 'LMIC Full junior' },
      }),
      { existingMember: existingPrimaryMember(), roles: DEFAULT_ROLES },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const memberUpdate = result.updates.find(u => u.table === 'member');
    assert.equal(memberUpdate?.payload.role_id, LMIC_ROLE_ID);
  });

  await t.test('explicit clear mapped to null', async () => {
    const result = await invokeProcessor(
      primaryPayload({
        roleAssignment: {
          mode: 'from_field',
          source_field_id: 'membership_category',
          value_to_role_id: { 'No role': null },
          fallback: 'default',
          apply_on_update: true,
        },
        formValues: { email: 'existing@example.com', first_name: 'Alice', membership_category: 'No role' },
      }),
      { existingMember: existingPrimaryMember(), roles: DEFAULT_ROLES },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const memberUpdate = result.updates.find(u => u.table === 'member');
    assert.equal(memberUpdate?.payload.role_id, null);
  });

  await t.test('fixed fallback on blank answer', async () => {
    const result = await invokeProcessor(
      primaryPayload({
        roleAssignment: {
          mode: 'from_field',
          source_field_id: 'membership_category',
          value_to_role_id: { 'Full junior': JUNIOR_ROLE_ID },
          fallback: 'fixed',
          fallback_role_id: FALLBACK_ROLE_ID,
          apply_on_update: true,
        },
        formValues: { email: 'existing@example.com', first_name: 'Alice', membership_category: '' },
      }),
      { existingMember: existingPrimaryMember(), roles: DEFAULT_ROLES },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const memberUpdate = result.updates.find(u => u.table === 'member');
    assert.equal(memberUpdate?.payload.role_id, FALLBACK_ROLE_ID);
  });

  await t.test('default fallback preserves existing member role even when form has default_member_role_id', async () => {
    const result = await invokeProcessor(
      primaryPayload({
        roleAssignment: {
          mode: 'from_field',
          source_field_id: 'membership_category',
          value_to_role_id: { 'Full junior': JUNIOR_ROLE_ID },
          fallback: 'default',
          apply_on_update: true,
        },
        defaultMemberRoleId: FALLBACK_ROLE_ID,
        formValues: { email: 'existing@example.com', first_name: 'Alice', membership_category: '' },
      }),
      { existingMember: existingPrimaryMember(), roles: DEFAULT_ROLES },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const memberUpdate = result.updates.find(u => u.table === 'member');
    assert.ok(memberUpdate);
    assert.equal('role_id' in memberUpdate.payload, false);
  });
});

test('primary member opt-in update enforces tenant mismatch and role capacity checks', async (t) => {
  await t.test('cross-tenant role rejected with ROLE_TENANT_MISMATCH', async () => {
    const result = await invokeProcessor(
      primaryPayload({
        roleAssignment: {
          mode: 'from_field',
          source_field_id: 'membership_category',
          value_to_role_id: { 'Full junior': FOREIGN_ROLE_ID },
          fallback: 'default',
          apply_on_update: true,
        },
      }),
      { existingMember: existingPrimaryMember(), roles: DEFAULT_ROLES },
    );
    assert.equal(result.response.statusCode, 500);
    assert.equal(result.response.body?.code, 'ROLE_TENANT_MISMATCH');
    assert.equal(result.updates.some(u => u.table === 'member'), false);
  });

  await t.test('role at max capacity rejected with ROLE_CAPACITY_EXCEEDED', async () => {
    const holder = {
      id: 'member-cap-holder',
      tenant_id: TENANT_ID,
      organization_id: ORG_ID,
      email: 'holder@example.com',
      role_id: CAPPED_ROLE_ID,
      login_enabled: true,
    };
    const result = await invokeProcessor(
      primaryPayload({
        roleAssignment: {
          mode: 'from_field',
          source_field_id: 'membership_category',
          value_to_role_id: { 'Full junior': CAPPED_ROLE_ID },
          fallback: 'default',
          apply_on_update: true,
        },
      }),
      { existingMember: existingPrimaryMember(), extraMembers: [holder], roles: DEFAULT_ROLES },
    );
    assert.equal(result.response.statusCode, 400);
    assert.equal(result.response.body?.code, 'ROLE_CAPACITY_EXCEEDED');
    assert.equal(result.updates.some(u => u.table === 'member'), false);
  });
});

test('additional member update respects apply_on_update default, opt-in mappings, fallbacks, tenant guard, and capacity', async (t) => {
  const buildAdditionalPayload = (additionalRoleAssignment, categoryValue = 'Full junior') => primaryPayload({
    roleAssignment: { mode: 'fixed' },
    fields: [EMAIL_FIELD, FIRST_NAME_FIELD, CATEGORY_FIELD, ADDITIONAL_EMAIL_FIELD, ADDITIONAL_FIRST_NAME_FIELD],
    formValues: {
      email: 'existing@example.com',
      first_name: 'Alice',
      membership_category: categoryValue,
      add_email: 'colleague@example.com',
      add_first_name: 'Robert',
    },
    additionalPipelines: [
      {
        id: 'member-additional-1',
        label: 'Additional Member',
        isPrimary: false,
        role_assignment: additionalRoleAssignment,
        mappings: [
          { source_type: 'field', source_field_id: 'add_email', target_type: 'core', target_entity: 'member', target_field: 'email' },
          { source_type: 'field', source_field_id: 'add_first_name', target_type: 'core', target_entity: 'member', target_field: 'first_name' },
        ],
      },
    ],
  });

  await t.test('apply_on_update off preserves existing additional member role', async () => {
    const result = await invokeProcessor(
      buildAdditionalPayload({
        mode: 'from_field',
        source_field_id: 'membership_category',
        value_to_role_id: { 'Full junior': JUNIOR_ROLE_ID },
        fallback: 'default',
      }),
      {
        existingMember: existingPrimaryMember(),
        extraMembers: [existingAdditionalMember()],
        roles: DEFAULT_ROLES,
      },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const memberUpdates = result.updates.filter(u => u.table === 'member');
    const additionalUpdate = memberUpdates.find(u => u.payload.first_name === 'Robert');
    assert.ok(additionalUpdate);
    assert.equal('role_id' in additionalUpdate.payload, false);
  });

  await t.test('apply_on_update true applies mapped role to existing additional member', async () => {
    const result = await invokeProcessor(
      buildAdditionalPayload({
        mode: 'from_field',
        source_field_id: 'membership_category',
        value_to_role_id: { 'Full junior': JUNIOR_ROLE_ID },
        fallback: 'default',
        apply_on_update: true,
      }),
      {
        existingMember: existingPrimaryMember(),
        extraMembers: [existingAdditionalMember()],
        roles: DEFAULT_ROLES,
      },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const additionalUpdate = result.updates.find(u => u.table === 'member' && u.payload.first_name === 'Robert');
    assert.equal(additionalUpdate?.payload.role_id, JUNIOR_ROLE_ID);
  });

  await t.test('apply_on_update true clears role when mapped to null', async () => {
    const result = await invokeProcessor(
      buildAdditionalPayload({
        mode: 'from_field',
        source_field_id: 'membership_category',
        value_to_role_id: { 'No role': null },
        fallback: 'default',
        apply_on_update: true,
      }, 'No role'),
      {
        existingMember: existingPrimaryMember(),
        extraMembers: [existingAdditionalMember()],
        roles: DEFAULT_ROLES,
      },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const additionalUpdate = result.updates.find(u => u.table === 'member' && u.payload.first_name === 'Robert');
    assert.equal(additionalUpdate?.payload.role_id, null);
  });

  await t.test('apply_on_update true with default fallback preserves existing additional member role', async () => {
    const result = await invokeProcessor(
      buildAdditionalPayload({
        mode: 'from_field',
        source_field_id: 'membership_category',
        value_to_role_id: { 'Full junior': JUNIOR_ROLE_ID },
        fallback: 'default',
        apply_on_update: true,
      }, ''),
      {
        existingMember: existingPrimaryMember(),
        extraMembers: [existingAdditionalMember()],
        roles: DEFAULT_ROLES,
      },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const additionalUpdate = result.updates.find(u => u.table === 'member' && u.payload.first_name === 'Robert');
    assert.ok(additionalUpdate);
    assert.equal('role_id' in additionalUpdate.payload, false);
  });

  await t.test('apply_on_update true rejects cross-tenant role on additional member', async () => {
    const result = await invokeProcessor(
      buildAdditionalPayload({
        mode: 'from_field',
        source_field_id: 'membership_category',
        value_to_role_id: { 'Full junior': FOREIGN_ROLE_ID },
        fallback: 'default',
        apply_on_update: true,
      }),
      {
        existingMember: existingPrimaryMember(),
        extraMembers: [existingAdditionalMember()],
        roles: DEFAULT_ROLES,
      },
    );
    assert.equal(result.response.statusCode, 500);
    assert.equal(result.response.body?.code, 'ROLE_TENANT_MISMATCH');
  });

  await t.test('apply_on_update true skips additional member update when role is at max capacity', async () => {
    const holder = {
      id: 'member-cap-holder',
      tenant_id: TENANT_ID,
      organization_id: ORG_ID,
      email: 'holder@example.com',
      role_id: CAPPED_ROLE_ID,
      login_enabled: true,
    };
    const result = await invokeProcessor(
      buildAdditionalPayload({
        mode: 'from_field',
        source_field_id: 'membership_category',
        value_to_role_id: { 'Full junior': CAPPED_ROLE_ID },
        fallback: 'default',
        apply_on_update: true,
      }),
      {
        existingMember: existingPrimaryMember(),
        extraMembers: [existingAdditionalMember(), holder],
        roles: DEFAULT_ROLES,
      },
    );
    assert.equal(result.response.statusCode, 200, JSON.stringify(result.response.body));
    const additionalUpdate = result.updates.find(u => u.table === 'member' && u.payload.first_name === 'Robert');
    assert.equal(additionalUpdate, undefined, 'additional member update must be skipped when role capacity is exceeded');
  });
});

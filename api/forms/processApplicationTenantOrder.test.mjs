// Regression tripwire for the ordering of tenant resolution inside
// api/_routes/forms/process-application.js.
//
// The authoritative tenant (resolveEffectiveEntityTenant) and the
// TENANT_MISMATCH rejection MUST run before ANY tenant-scoped database query
// — in particular before the server-side uniqueness-validation block — so a
// client-controlled body tenant_id can never influence a tenant-scoped query
// prior to rejection. The handler wires a live supabase client at import
// time, so this is asserted structurally against the source rather than by
// invoking the handler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const src = await readFile(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '../_routes/forms/process-application.js'),
  'utf8'
);

const idx = (needle) => {
  const i = src.indexOf(needle);
  assert.notEqual(i, -1, `expected to find: ${needle}`);
  return i;
};

test('tenant resolution + mismatch rejection run before uniqueness validation', () => {
  const resolveAt = idx('await resolveEffectiveEntityTenant(supabase,');
  const mismatchAt = idx("code: 'TENANT_MISMATCH'");
  const uniquenessAt = idx('SERVER-SIDE UNIQUENESS VALIDATION');
  assert.ok(resolveAt < uniquenessAt, 'resolveEffectiveEntityTenant must run before the uniqueness block');
  assert.ok(mismatchAt < uniquenessAt, 'TENANT_MISMATCH rejection must precede the uniqueness block');
});

test('authorization, paid lifecycle, and stored submit-control all precede structured side effects', () => {
  const auth = src.indexOf('verifyFormProcessingRequest(req');
  const payment = src.indexOf('canProcessPersistedPaymentStatus(persistedSubmission.payment_status, { trustedInternal })');
  const submitControl = src.indexOf('const authoritativeSubmitControl = resolveSubmitControl');
  const structured = src.indexOf('processPersistedStructuredActions({');
  assert.ok(auth > -1 && payment > auth && submitControl > payment && structured > submitControl);
  assert.match(src, /form_values = authoritativeAnswers;/);
  assert.match(src, /fields = persistedForm\.fields \|\| \[\];/);
  assert.match(src, /entity_pipelines = hasPersistedLegacyFormEntityActions\(persistedForm\)/);
  assert.match(src, /\? persistedForm\.entity_pipelines\s*: \{ members: \[\], organisations: \[\] \};/);
  assert.match(src, /role_id = derivePersistedFormRole\(\{/);
  assert.match(src, /const prefillTargets = resolveFormProcessingPrefillTargets\(\{/);
  assert.match(src, /const processingAuthorization = \{[\s\S]*?isAdmin: authorizedAdmin,[\s\S]*?verifiedMemberId: authenticatedSubmitterMember\?\.id/);
  assert.match(src, /authorization: processingAuthorization,/);
  assert.match(src, /persistedSubmission\.payment_meta\?\.verified_submitter_member_id/);
  assert.match(src, /code:\s*'PROCESSING_IDENTITY_MISMATCH'/);
  assert.match(src, /resolveTrustedFormProcessingAdmin\(\{[\s\S]*?trustedInternal,[\s\S]*?verifiedAdminAccess: verified_admin_access/);
  assert.match(src, /persistedSubmission\.payment_meta\?\.verified_admin_access === true/);
  assert.match(src, /code:\s*'PROCESSING_AUTHORITY_MISMATCH'/);
});

test('authoritative empty repeatable visibility gates submission validation, mappings, and actions', () => {
  const hidden = idx('const hiddenSubmissionFieldIds = await computeAuthoritativeHiddenFieldIds({');
  const mappingSelection = idx('partitionIgnoredHiddenMappings(mappings, hiddenSubmissionFieldIds)');
  const relationshipValidation = idx('collectMemberOrganizationGroupAssignments({');
  const structured = idx('processPersistedStructuredActions({');
  assert.ok(hidden < mappingSelection);
  assert.ok(hidden < relationshipValidation);
  assert.ok(hidden < structured);
  assert.match(src, /hiddenFieldIds:\s*hiddenSubmissionFieldIds/);
});

test('structured actions wait for actual primary pipelines and preserve existing notes', () => {
  assert.match(
    src,
    /primaryRecords:\s*\{\s*memberId:\s*primaryMemberId,\s*organizationId:\s*primaryOrganizationId,\s*\}/,
  );
  assert.doesNotMatch(
    src,
    /primaryRecords:\s*\{\s*memberId:\s*resolvedMemberId,\s*organizationId:\s*resolvedOrganizationId,\s*\}/,
  );
  const assignment = src.match(/updatePayload\.processing_notes = (\[[\s\S]*?\n\s*\]);/);
  assert.ok(assignment, 'processing must merge existing and newly produced notes');
  const mergeNotes = new Function(
    'persistedProcessingNotes', 'processingNotes', 'hasCurrentSetProcessing',
    `return ${assignment[1]};`,
  );
  const oldNote = { kind: 'structured_action', message: 'Existing action note' };
  const oldState = { kind: 'department_current_set_state', state: 'pending' };
  const newNote = { kind: 'structured_action', message: 'New action note' };
  const newState = { kind: 'department_current_set_state', state: 'committed' };
  const persisted = [oldNote, oldState, null];
  assert.deepEqual(mergeNotes(persisted, [newNote], false), [...persisted, newNote]);
  assert.deepEqual(
    mergeNotes(persisted, [newNote, newState], true),
    [oldNote, null, newNote, newState],
    'current-set status replacement must not discard unrelated persisted notes',
  );
});

test('authoritative form reload includes pages for hidden-field relationship validation', () => {
  assert.match(
    src,
    /from\('form'\)\.select\('\*'\)/,
    'the complete server-only form projection includes pages, visibility and the applicant configuration digest',
  );
});

test('legacy pipeline and action derivation happens only after persisted configuration replaces request copies', () => {
  const persistedPipelineAssignment = src.indexOf('entity_pipelines = hasPersistedLegacyFormEntityActions(persistedForm)');
  const pipelineNormalization = src.indexOf('const memberPipelines = entity_pipelines?.members || [];');
  const actionResolution = src.indexOf('} = resolveFormEntityActions({');
  assert.ok(persistedPipelineAssignment > 0);
  assert.ok(pipelineNormalization > persistedPipelineAssignment);
  assert.ok(actionResolution > persistedPipelineAssignment);
  assert.equal(src.slice(0, persistedPipelineAssignment).includes('const memberPipelines ='), false);
  assert.equal(src.slice(0, persistedPipelineAssignment).includes('resolveFormEntityActions({'), false);
  assert.match(src, /: \{ members: \[\], organisations: \[\] \};/);
});

test('legacy existing-record mutations are ownership-gated while organization reference reuse is not', () => {
  const authContext = src.indexOf('const processingAuthorization = {');
  const orgUpdate = src.indexOf("supabase.from('organization').update(orgUpdateData)");
  const orgGate = src.lastIndexOf("assertLegacyExistingRecordAuthorized('organization', existingOrg.id);", orgUpdate);
  const orgCustomUpsert = src.indexOf("table: 'organization_preference_value'");
  const orgCustomGate = src.lastIndexOf("assertLegacyExistingRecordAuthorized('organization', createdOrganizationId);", orgCustomUpsert);
  const orgCustomClear = src.indexOf("table: 'organization_preference_value'", orgCustomUpsert + 1);
  const orgClearGate = src.lastIndexOf("assertLegacyExistingRecordAuthorized('organization', createdOrganizationId);", orgCustomClear);
  const memberGate = src.indexOf("assertLegacyExistingRecordAuthorized('member', existingMember.id);");
  const additionalGate = src.indexOf("assertLegacyExistingRecordAuthorized('member', existingMemberId);");
  assert.ok(authContext > 0);
  assert.ok(orgGate > authContext);
  assert.ok(orgGate < orgUpdate);
  assert.doesNotMatch(
    src.slice(orgGate - 250, orgUpdate),
    /persistedPipelineTargetId/,
    'a prior checkpoint must not authorize a new existing-organization mutation',
  );
  assert.ok(orgCustomGate > orgUpdate && orgCustomGate < orgCustomUpsert);
  assert.ok(orgClearGate > orgCustomUpsert && orgClearGate < orgCustomClear);
  assert.ok(memberGate > orgClearGate);
  assert.ok(additionalGate > memberGate);
  assert.ok(memberGate < src.indexOf("table: 'member'", memberGate));
  assert.ok(additionalGate < src.indexOf("table: 'member'", additionalGate));
  assert.match(src, /created_organization_id is also populated when a pipeline merely[\s\S]*?organization: new Set\(\)/);
  assert.match(src, /authorization: processingAuthorization,/);
  assert.match(src, /error instanceof StructuredActionAuthorizationError/);
});

test('answer-driven roles use authoritative answers, stay create-only by default, and gate opt-in updates before tenant/capacity checks', () => {
  // Mapping values are now projected to exclude row-hidden cells. Role rules
  // still evaluate the original authoritative answer universe.
  assert.match(src, /resolveMemberRoleAssignment\(\{\s*pipeline: primaryMemberPipeline,\s*(?:\/\/[^\n]*\n\s*)*answers: authoritativeAnswers,/);
  assert.match(src, /resolveMemberRoleAssignment\(\{\s*pipeline: memberConfig,\s*(?:\/\/[^\n]*\n\s*)*answers: authoritativeAnswers,/);

  const primaryUpdateAt = idx('const effectiveRoleIdForUpdate = resolveMemberRoleIdForUpdate({');
  const primaryTenantCheckAt = src.indexOf('validateRoleTenant(supabase, effectiveRoleIdForUpdate', primaryUpdateAt);
  const primaryCapacityCheckAt = src.indexOf('checkRoleCapacity(supabase, roleToCheckCapacity', primaryUpdateAt);
  const primaryCreateAt = idx("roleSource = primaryMemberRoleAssignment.source;");
  assert.ok(primaryUpdateAt < primaryTenantCheckAt && primaryTenantCheckAt < primaryCapacityCheckAt);
  assert.ok(primaryCapacityCheckAt < primaryCreateAt);
  assert.match(
    src.slice(primaryUpdateAt, primaryUpdateAt + 260),
    /roleAssignment:\s*primaryMemberRoleAssignment,[\s\S]*?legacyApplicationScope,/,
    'primary update role resolution must gate answer-driven updates on applyOnUpdate and legacyApplicationScope',
  );

  const additionalResolutionAt = idx('const additionalMemberRoleAssignment = resolveMemberRoleAssignment');
  const additionalUpdateRoleAt = src.indexOf('const additionalUpdateRoleId = resolveMemberRoleIdForUpdate({', additionalResolutionAt);
  const additionalTenantCheckAt = src.indexOf('validateRoleTenant(supabase, additionalMemberData.role_id', additionalUpdateRoleAt);
  const additionalCapacityCheckAt = src.indexOf('checkRoleCapacity(supabase, effectiveRoleToCheck', additionalUpdateRoleAt);
  const additionalCreateAt = idx('additionalRoleSource = additionalMemberRoleAssignment.source;');
  assert.ok(additionalResolutionAt < additionalUpdateRoleAt);
  assert.ok(additionalUpdateRoleAt < additionalTenantCheckAt && additionalTenantCheckAt < additionalCapacityCheckAt);
  assert.ok(additionalCapacityCheckAt < additionalCreateAt);
  assert.match(
    src.slice(additionalUpdateRoleAt, additionalUpdateRoleAt + 350),
    /roleAssignment:\s*additionalMemberRoleAssignment,[\s\S]*?legacyApplicationScope,/,
    'additional update role resolution must gate answer-driven updates on applyOnUpdate and legacyApplicationScope',
  );
});

test('tenant is resolved exactly once and mismatch rejects with 403', () => {
  assert.equal(src.split('await resolveEffectiveEntityTenant(supabase,').length - 1, 1);
  const rejectBlock = src.slice(idx('tenantResolution.mismatch'), idx("code: 'TENANT_MISMATCH'"));
  assert.match(rejectBlock, /status\(403\)/);
});

test('uniqueness validation uses the authoritative tenant, not the raw body tenant', () => {
  const uniquenessAt = idx('SERVER-SIDE UNIQUENESS VALIDATION');
  // Window sized to reach the uniqueness loop even with intervening blocks
  // (e.g. the submit-control re-evaluation inserted between the marker and
  // the tenant assignment).
  const block = src.slice(uniquenessAt, uniquenessAt + 4000);
  assert.match(block, /effectiveTenantId = effectiveEntityTenantId \|\| formData\.tenant_id/);
  assert.ok(!/effectiveTenantId = tenant_id/.test(block), 'uniqueness block must not trust body tenant_id');
});

test('org resolution and org UPDATE go through the shared tenant-guarded helpers (Task #3550)', () => {
  // Resolution must use the unit-tested shared chain, and the organisation
  // UPDATE must be wrapped in the write-time tenant guard so a cross-tenant
  // row can never be mutated regardless of how it was resolved.
  idx('await resolveExistingOrganization(supabase,');
  idx('applyOrgWriteTenantGuard(');
  idx("code: 'CROSS_TENANT_ORG_WRITE'");
  // The guarded update must check affected rows (0 rows = guard fired).
  const guardAt = idx('applyOrgWriteTenantGuard(');
  const window = src.slice(guardAt, guardAt + 1500);
  assert.match(window, /updatedRows\.length === 0/);
});

test('no tenant-scoped query trusts the raw body tenant after resolution', () => {
  // Every .eq('tenant_id', ...) filter and tenant stamp in the handler must use
  // the resolved tenant; the raw body value may only appear in equality
  // validation, logging/diagnostics, or comments.
  assert.ok(!src.includes(".eq('tenant_id', tenant_id)"), "found .eq('tenant_id', tenant_id) using the raw body value");
  assert.ok(!/tenant_id:\s*tenant_id\s*[,}]\s*\n\s*\}?\)?\s*\.select/.test(src));
});

test('non-deferred member communication writes use the shared RBAC persistence boundary', () => {
  assert.match(src, /await persistFormCommunicationSubscriptions\(\{/);
  assert.match(src, /tenantId: effectiveEntityTenantId/);
  assert.match(src, /resolvedMemberId: createdMemberId/);
  assert.match(src, /form: \{ id: form_id, fields \}/);
  assert.match(src, /submissionData: form_values/);
  assert.doesNotMatch(src, /combinedCommunicationSelections/);
  assert.ok(
    !src.includes(".from('member_communication_preference')"),
    'process-application must not bypass the shared communication eligibility guard',
  );
});

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import {
  resolveMemberRoleAssignment,
  validateFormMemberRoleAssignments,
} from '../api/_lib/formMemberRoleAssignment.js';

export const DEST_HOST = 'lvmzliemqnieeoruhkik.supabase.co';
export const BNMS_TENANT_ID = 'ff2df806-b321-4254-b651-3af11fccf1db';

export const TARGET_FORMS = [
  { id: 'edd2ac75-e9aa-46e1-a971-82859fe96af5', expectedName: 'Full member junior join for existing member' },
  { id: '518d4626-1c5c-4dff-85e3-0e9743b01563', expectedName: 'Full member join for existing member' },
  { id: '824f5fda-7415-47f0-81a1-8bd85e589587', expectedName: 'Full member junior renew' },
];

export const JUNIOR_JOIN_FORM_ID = 'edd2ac75-e9aa-46e1-a971-82859fe96af5';

export const AFFECTED_MEMBERS = [
  {
    memberId: '27f3d3d0-bc0f-459b-93d3-a910594708a7',
    submissionId: '83e8fac9-b65d-4e3d-bb3a-c6e2675b5eee',
    expectedRoleName: 'LMIC Full junior',
  },
  {
    memberId: '64a6c0a0-50d3-40b5-a26d-5885ea08418f',
    submissionId: '9235f8af-50cb-462f-b146-ca33a6b6a328',
    expectedRoleName: 'Full member junior',
  },
  {
    memberId: 'ca24a246-4bd3-40ba-9db4-a39044c5a8ef',
    submissionId: '5b4b22d6-1f49-4c97-9e18-b5cae5a1387c',
    expectedRoleName: 'Full member junior',
  },
  {
    memberId: '6b75ccfb-5ec7-4162-812a-587911453dec',
    submissionId: 'a1ec6ed7-84d2-4372-86be-137b949eb175',
    expectedRoleName: 'Full member junior',
  },
];

const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function createPinnedDestClient() {
  const url = process.env.DEST_SUPABASE_URL;
  const key = process.env.DEST_SUPABASE_KEY;
  if (!url || !key) {
    throw new Error('DEST_SUPABASE_URL and DEST_SUPABASE_KEY are required');
  }
  const parsed = new URL(url);
  assert.equal(parsed.protocol, 'https:', 'DEST_SUPABASE_URL must use https');
  assert.equal(parsed.hostname, DEST_HOST, `Refusing to run against non-DEST host: ${parsed.hostname}`);
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function enableApplyOnUpdate(entityPipelines) {
  const next = structuredClone(entityPipelines || {});
  assert.ok(Array.isArray(next.members) && next.members.length > 0, 'Form has no member pipelines');
  let updatedCount = 0;
  for (const pipeline of next.members) {
    if (pipeline?.role_assignment?.mode === 'from_field') {
      pipeline.role_assignment = {
        ...pipeline.role_assignment,
        apply_on_update: true,
      };
      updatedCount += 1;
    }
  }
  assert.ok(updatedCount > 0, 'Form has no answer-driven (from_field) member pipeline');
  return next;
}

async function main() {
  const apply = process.argv.includes('--apply');
  const reviewArg = process.argv.find((arg) => arg.startsWith('--review-sha256='));
  const supabase = createPinnedDestClient();

  // 1. Verify BNMS tenant exists
  const { data: tenant, error: tenantErr } = await supabase
    .from('tenant')
    .select('id, name, slug')
    .eq('id', BNMS_TENANT_ID)
    .single();
  if (tenantErr || !tenant) throw new Error(`Failed to verify BNMS tenant: ${tenantErr?.message || 'not found'}`);

  // 2. Load the 3 target forms
  const { data: forms, error: formsErr } = await supabase
    .from('form')
    .select('id, name, slug, tenant_id, fields, entity_pipelines')
    .eq('tenant_id', BNMS_TENANT_ID)
    .in('id', TARGET_FORMS.map((f) => f.id))
    .order('id', { ascending: true });
  if (formsErr) throw formsErr;
  assert.equal(forms.length, TARGET_FORMS.length, `Expected ${TARGET_FORMS.length} BNMS forms, found ${forms.length}`);

  const formPlans = [];
  for (const spec of TARGET_FORMS) {
    const form = forms.find((f) => f.id === spec.id);
    assert.ok(form, `Missing form ${spec.id}`);
    const nextPipelines = enableApplyOnUpdate(form.entity_pipelines);
    const validation = await validateFormMemberRoleAssignments({
      supabase,
      tenantId: BNMS_TENANT_ID,
      fields: form.fields || [],
      entityPipelines: nextPipelines,
    });
    assert.equal(validation.ok, true, `Validation failed for form ${form.id}: ${validation.error}`);
    const alreadyEnabled = (form.entity_pipelines?.members || [])
      .filter((p) => p?.role_assignment?.mode === 'from_field')
      .every((p) => p.role_assignment.apply_on_update === true);
    formPlans.push({
      id: form.id,
      name: form.name,
      slug: form.slug,
      alreadyEnabled,
      currentPipelines: form.entity_pipelines,
      nextPipelines,
    });
  }

  // 3. Load BNMS roles needed for verification
  const { data: roles, error: rolesErr } = await supabase
    .from('role')
    .select('id, name, tenant_id')
    .eq('tenant_id', BNMS_TENANT_ID);
  if (rolesErr) throw rolesErr;
  const roleById = new Map((roles || []).map((r) => [r.id, r]));
  const cpdGuestRole = (roles || []).find((r) => r.name === 'CPD Guest');
  assert.ok(cpdGuestRole, 'CPD Guest role not found in BNMS tenant');

  // 4. Load the 4 submissions and 4 affected members
  const { data: submissions, error: subErr } = await supabase
    .from('form_submission')
    .select('id, form_id, tenant_id, submission_data, created_member_id')
    .eq('tenant_id', BNMS_TENANT_ID)
    .eq('form_id', JUNIOR_JOIN_FORM_ID)
    .in('id', AFFECTED_MEMBERS.map((m) => m.submissionId));
  if (subErr) throw subErr;
  assert.equal(submissions.length, AFFECTED_MEMBERS.length, `Expected ${AFFECTED_MEMBERS.length} submissions, found ${submissions.length}`);

  const { data: members, error: memErr } = await supabase
    .from('member')
    .select('id, tenant_id, role_id')
    .eq('tenant_id', BNMS_TENANT_ID)
    .in('id', AFFECTED_MEMBERS.map((m) => m.memberId));
  if (memErr) throw memErr;
  assert.equal(members.length, AFFECTED_MEMBERS.length, `Expected ${AFFECTED_MEMBERS.length} members, found ${members.length}`);

  const juniorJoinForm = forms.find((f) => f.id === JUNIOR_JOIN_FORM_ID);
  const juniorJoinPrimary = (juniorJoinForm.entity_pipelines?.members || []).find((m) => m.isPrimary || m.is_primary);
  assert.ok(juniorJoinPrimary, 'Junior join form missing primary member pipeline');

  const memberPlans = [];
  for (const spec of AFFECTED_MEMBERS) {
    const submission = submissions.find((s) => s.id === spec.submissionId);
    const member = members.find((m) => m.id === spec.memberId);
    assert.ok(submission, `Missing submission ${spec.submissionId}`);
    assert.ok(member, `Missing member ${spec.memberId}`);
    const resolved = resolveMemberRoleAssignment({
      pipeline: juniorJoinPrimary,
      answers: submission.submission_data || {},
    });
    assert.equal(resolved.configured, true);
    assert.ok(resolved.roleId, `Submission ${spec.submissionId} did not resolve a mapped role`);
    const targetRole = roleById.get(resolved.roleId);
    assert.ok(targetRole, `Resolved role ${resolved.roleId} not found in BNMS`);
    assert.equal(
      targetRole.name,
      spec.expectedRoleName,
      `Submission ${spec.submissionId} resolved "${targetRole.name}", expected "${spec.expectedRoleName}"`,
    );
    const currentRole = roleById.get(member.role_id) || null;
    const isStillCpdGuest = member.role_id === cpdGuestRole.id;
    memberPlans.push({
      memberId: member.id,
      submissionId: submission.id,
      answer: resolved.answer,
      currentRoleId: member.role_id,
      currentRoleName: currentRole?.name || null,
      targetRoleId: targetRole.id,
      targetRoleName: targetRole.name,
      eligibleForRepair: isStillCpdGuest,
    });
  }

  const reviewPayload = {
    destHost: DEST_HOST,
    tenantId: BNMS_TENANT_ID,
    cpdGuestRoleId: cpdGuestRole.id,
    forms: formPlans.map((f) => ({ id: f.id, alreadyEnabled: f.alreadyEnabled, currentPipelines: f.currentPipelines })),
    members: memberPlans.map((m) => ({
      memberId: m.memberId,
      currentRoleId: m.currentRoleId,
      targetRoleId: m.targetRoleId,
      eligibleForRepair: m.eligibleForRepair,
    })),
  };
  const reviewSha256 = digest(reviewPayload);

  if (!apply) {
    console.log(JSON.stringify({
      mode: 'dry-run',
      destHost: DEST_HOST,
      tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
      reviewSha256,
      forms: formPlans.map((f) => ({ id: f.id, name: f.name, alreadyEnabled: f.alreadyEnabled })),
      members: memberPlans,
    }, null, 2));
    return;
  }

  assert.equal(reviewArg, `--review-sha256=${reviewSha256}`, 'Preflight state changed or --review-sha256 missing/mismatched');

  // 5. Apply form updates
  const appliedForms = [];
  for (const plan of formPlans) {
    const { data: updated, error } = await supabase
      .from('form')
      .update({ entity_pipelines: plan.nextPipelines })
      .eq('id', plan.id)
      .eq('tenant_id', BNMS_TENANT_ID)
      .select('id, name, entity_pipelines')
      .single();
    if (error) throw error;
    const allEnabled = (updated.entity_pipelines?.members || [])
      .filter((p) => p?.role_assignment?.mode === 'from_field')
      .every((p) => p.role_assignment.apply_on_update === true);
    assert.equal(allEnabled, true, `Post-write verification failed for form ${plan.id}`);
    appliedForms.push({ id: updated.id, name: updated.name, applyOnUpdateEnabled: allEnabled });
  }

  // 6. Apply conditional member role repairs (ONLY where still CPD Guest)
  const appliedMembers = [];
  for (const plan of memberPlans) {
    if (!plan.eligibleForRepair) {
      appliedMembers.push({
        memberId: plan.memberId,
        submissionId: plan.submissionId,
        action: 'skipped_not_cpd_guest',
        roleId: plan.currentRoleId,
        roleName: plan.currentRoleName,
      });
      continue;
    }
    const { data: updatedRows, error } = await supabase
      .from('member')
      .update({ role_id: plan.targetRoleId })
      .eq('id', plan.memberId)
      .eq('tenant_id', BNMS_TENANT_ID)
      .eq('role_id', cpdGuestRole.id)
      .select('id, role_id');
    if (error) throw error;
    assert.equal(updatedRows.length, 1, `Conditional update for member ${plan.memberId} affected ${updatedRows.length} rows`);
    assert.equal(updatedRows[0].role_id, plan.targetRoleId);
    appliedMembers.push({
      memberId: updatedRows[0].id,
      submissionId: plan.submissionId,
      action: 'updated',
      previousRoleName: cpdGuestRole.name,
      roleId: updatedRows[0].role_id,
      roleName: plan.targetRoleName,
    });
  }

  // 7. Independent post-apply read verification
  const { data: verifiedForms, error: vfErr } = await supabase
    .from('form')
    .select('id, name, entity_pipelines')
    .eq('tenant_id', BNMS_TENANT_ID)
    .in('id', TARGET_FORMS.map((f) => f.id));
  if (vfErr) throw vfErr;
  for (const vf of verifiedForms) {
    const enabled = (vf.entity_pipelines?.members || [])
      .filter((p) => p?.role_assignment?.mode === 'from_field')
      .every((p) => p.role_assignment.apply_on_update === true);
    assert.equal(enabled, true, `Verification failed for form ${vf.id}`);
  }

  const { data: verifiedMembers, error: vmErr } = await supabase
    .from('member')
    .select('id, role_id')
    .eq('tenant_id', BNMS_TENANT_ID)
    .in('id', AFFECTED_MEMBERS.map((m) => m.memberId));
  if (vmErr) throw vmErr;
  const verifiedSummary = verifiedMembers.map((m) => ({
    memberId: m.id,
    roleId: m.role_id,
    roleName: roleById.get(m.role_id)?.name || null,
  }));

  console.log(JSON.stringify({
    mode: 'apply',
    destHost: DEST_HOST,
    tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
    reviewSha256,
    appliedForms,
    appliedMembers,
    verifiedMembers: verifiedSummary,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

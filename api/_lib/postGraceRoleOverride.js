// Owner-approved, dated post-grace role overrides for BNMS member histories
// whose immutable purchase snapshot or expiry-only assignment says
// renewal_change_role=false. The override never edits the snapshot: the
// expiry run substitutes the CPD Guest fallback only while journalling a new
// expiry action, and records the override so the outcome remains explainable.
export const POST_GRACE_ROLE_OVERRIDE_TABLE = 'membership_post_grace_role_override';
export const BNMS_TENANT_ID = 'ff2df806-b321-4254-b651-3af11fccf1db';
export const BNMS_CPD_GUEST_ROLE_ID = 'b640bd84-3d84-4cde-9f27-c3e80edb762f';
export const POST_GRACE_OVERRIDE_BASES = Object.freeze(['reconstructed_snapshot', 'expiry_only_assignment']);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MISSING_TABLE = new Set(['42P01', 'PGRST205']);

export function postGraceOverridesApply(tenantId, historyType) {
  return tenantId === BNMS_TENANT_ID && historyType === 'member';
}

// Strict validation: anything unexpected fails closed instead of silently
// falling back to the snapshot (which would hide an operator error).
export function validatePostGraceRoleOverride(row, { tenantId, history }) {
  if (!row) return null;
  if (row.tenant_id !== tenantId || tenantId !== BNMS_TENANT_ID
      || row.history_type !== 'member' || row.history_id !== history.id
      || row.member_id !== history.member_id || row.term_end_date !== history.term_end_date
      || row.target_role_id !== BNMS_CPD_GUEST_ROLE_ID
      || !POST_GRACE_OVERRIDE_BASES.includes(row.basis)
      || row.approval_source !== 'operator'
      || typeof row.approval_reference !== 'string' || !row.approval_reference.trim()
      || typeof row.effective_from !== 'string' || !DATE.test(row.effective_from)
      || typeof row.grace_end_date !== 'string' || !DATE.test(row.grace_end_date)
      || !row.id || !row.source_policy || row.source_policy.renewal_change_role !== false) {
    throw new Error(`Post-grace role override for history ${history.id} is invalid`);
  }
  return {
    overrideId: row.id, basis: row.basis, targetRoleId: row.target_role_id,
    effectiveFrom: row.effective_from, graceEndDate: row.grace_end_date,
    approvalReference: row.approval_reference,
  };
}

// One read per page of candidates. Absent table during additive rollout means
// no override authority; any other read failure stops the sweep.
export async function preparePostGraceRoleOverrides(client, { tenantId, histories, guard = () => {} }) {
  const found = new Map();
  if (tenantId !== BNMS_TENANT_ID || !histories.length) return found;
  const ids = histories.map(history => history.id);
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    let after = null;
    while (true) {
      guard();
      let query = client.from(POST_GRACE_ROLE_OVERRIDE_TABLE).select('*')
        .eq('tenant_id', tenantId).eq('history_type', 'member').in('history_id', batch)
        .order('id', { ascending: true }).limit(100);
      if (after) query = query.gt('id', after);
      const { data, error } = await query;
      if (error && MISSING_TABLE.has(error.code)) return found;
      if (error || !Array.isArray(data)) {
        throw new Error(`Post-grace role overrides unavailable: ${error?.message || 'invalid response'}`);
      }
      if (!data.length) break;
      for (const row of data) {
        if (found.has(row.history_id)) throw new Error('Duplicate post-grace role override');
        found.set(row.history_id, row);
      }
      after = data.at(-1).id;
    }
  }
  return found;
}

// Returns the effective expiry config: the original login setting is kept,
// only the role decision is replaced, and only once the override is in effect.
export function applyPostGraceRoleOverride(config, override, now) {
  if (!override || now.toISOString().slice(0, 10) < override.effectiveFrom) return config;
  return { ...config, renewal_change_role: true, renewal_fallback_role_id: override.targetRoleId };
}

export function postGraceOverrideJournalDetails(override, config) {
  return { post_grace_role_override: {
    override_id: override.overrideId, basis: override.basis,
    target_role_id: override.targetRoleId, effective_from: override.effectiveFrom,
    grace_end_date: override.graceEndDate, approval_reference: override.approvalReference,
    snapshot_renewal_change_role: config?.renewal_change_role === true,
    snapshot_renewal_fallback_role_id: config?.renewal_fallback_role_id ?? null,
  } };
}

function cleanText(value) {
  if (typeof value !== 'string') return '';
  return value.trim();
}

function cleanEmail(value) {
  const trimmed = cleanText(value);
  return trimmed ? trimmed.toLowerCase() : '';
}

/**
 * Backfill missing (null/blank) first_name / last_name on an existing
 * tenant_identity row from a member record. Never overwrites existing names.
 */
export async function backfillMissingIdentityNames(supabase, identity, { firstName, lastName } = {}) {
  if (!supabase || !identity?.id) return { updated: false };

  const patch = {};
  const nextFirst = cleanText(firstName);
  const nextLast = cleanText(lastName);

  if (!cleanText(identity.first_name) && nextFirst) {
    patch.first_name = nextFirst;
  }
  if (!cleanText(identity.last_name) && nextLast) {
    patch.last_name = nextLast;
  }
  if (Object.keys(patch).length === 0) return { updated: false };

  try {
    const { error } = await supabase
      .from('tenant_identity')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', identity.id);
    if (error) {
      console.warn('[SyncTenantIdentity] Failed to backfill identity names:', error.message || error);
      return { updated: false, error };
    }
    return { updated: true, patch };
  } catch (err) {
    console.warn('[SyncTenantIdentity] Error backfilling identity names:', err?.message || err);
    return { updated: false, error: err };
  }
}

/**
 * Propagate member name/email edits to the linked tenant_identity row safely.
 *
 * Multi-tenant safety rules:
 * - If the identity is shared with another member row or any tenant_user row,
 *   NEVER change tenant_identity.email and only backfill blank name fields.
 * - If the identity is exclusively linked to this member row, sync updated
 *   first_name, last_name, and email (skipping email if another identity
 *   already owns the target email).
 * - Best-effort: never throws or fails the parent member save.
 */
export async function syncMemberToTenantIdentity(
  supabase,
  { memberId, identityId, firstName, lastName, email, changedFields = [] } = {},
) {
  if (!supabase || !memberId || !identityId) return { updated: false };

  const changed = new Set(changedFields);
  const wantsName = changed.has('first_name') || changed.has('last_name');
  const wantsEmail = changed.has('email');
  if (!wantsName && !wantsEmail) return { updated: false };

  try {
    const { data: identity, error: identityErr } = await supabase
      .from('tenant_identity')
      .select('id, email, first_name, last_name')
      .eq('id', identityId)
      .maybeSingle();

    if (identityErr || !identity) {
      if (identityErr) {
        console.warn('[SyncTenantIdentity] Failed to load tenant_identity:', identityErr.message || identityErr);
      }
      return { updated: false };
    }

    const [otherMembersRes, tenantUsersRes] = await Promise.all([
      supabase
        .from('member')
        .select('id')
        .eq('identity_id', identityId)
        .neq('id', memberId)
        .limit(1),
      supabase
        .from('tenant_user')
        .select('id')
        .eq('identity_id', identityId)
        .limit(1),
    ]);

    if (otherMembersRes.error || tenantUsersRes.error) {
      console.warn(
        '[SyncTenantIdentity] Unable to verify identity exclusivity; limiting to blank-name backfill only',
      );
      return backfillMissingIdentityNames(supabase, identity, { firstName, lastName });
    }

    const isExclusive =
      (otherMembersRes.data?.length || 0) === 0 &&
      (tenantUsersRes.data?.length || 0) === 0;

    if (!isExclusive) {
      return backfillMissingIdentityNames(supabase, identity, { firstName, lastName });
    }

    const patch = {};
    const nextFirst = cleanText(firstName);
    const nextLast = cleanText(lastName);
    const nextEmail = cleanEmail(email);

    if (nextFirst && (changed.has('first_name') || !cleanText(identity.first_name)) && nextFirst !== cleanText(identity.first_name)) {
      patch.first_name = nextFirst;
    }
    if (nextLast && (changed.has('last_name') || !cleanText(identity.last_name)) && nextLast !== cleanText(identity.last_name)) {
      patch.last_name = nextLast;
    }

    if (wantsEmail && nextEmail && nextEmail !== cleanEmail(identity.email)) {
      const { data: collision, error: collisionErr } = await supabase
        .from('tenant_identity')
        .select('id')
        .eq('email', nextEmail)
        .neq('id', identityId)
        .maybeSingle();

      if (collisionErr) {
        console.warn('[SyncTenantIdentity] Unable to check email collision; skipping email sync:', collisionErr.message || collisionErr);
      } else if (collision) {
        console.warn(`[SyncTenantIdentity] Skipping email sync for identity ${identityId}: another identity already owns ${nextEmail}`);
      } else {
        patch.email = nextEmail;
      }
    }

    if (Object.keys(patch).length === 0) return { updated: false };

    const { error: updateErr } = await supabase
      .from('tenant_identity')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', identityId);

    if (updateErr) {
      console.warn('[SyncTenantIdentity] Failed to update tenant_identity:', updateErr.message || updateErr);
      return { updated: false, error: updateErr };
    }

    return { updated: true, patch };
  } catch (err) {
    console.warn('[SyncTenantIdentity] Unexpected error syncing tenant_identity:', err?.message || err);
    return { updated: false, error: err };
  }
}

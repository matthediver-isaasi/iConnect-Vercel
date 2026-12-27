/**
 * Stores the password chosen at signup (already hashed) on the new organisation.
 * Throws if it cannot be saved: a silently missing password locks the owner out.
 */
export async function saveSignupPassword(db, { identityId, tenantId, tenantUserId, email, passwordHash }) {
  let result = null;
  if (identityId) {
    // This table holds no email or is_temporary columns.
    result = await db.from('tenant_membership_credentials').upsert(
      { identity_id: identityId, tenant_id: tenantId, password_hash: passwordHash },
      { onConflict: 'identity_id,tenant_id' },
    );
  } else if (tenantUserId) {
    result = await db.from('tenant_user_credentials').insert(
      { tenant_user_id: tenantUserId, email: email.toLowerCase(), password_hash: passwordHash, is_temporary: false },
    );
  }
  if (!result) throw new Error('No account to save the password against');
  if (result.error) throw new Error(result.error.message);
}

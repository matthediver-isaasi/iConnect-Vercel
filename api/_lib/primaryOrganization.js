/**
 * Resolve a tenant's primary organisation ID using the canonical rule:
 * 1. Organization with `is_primary = true` for the tenant.
 * 2. Fallback to the tenant's earliest-created organisation when `is_primary`
 *    is unset or the legacy schema has no `is_primary` column (PostgreSQL 42703).
 *
 * Real database errors are propagated rather than silently falling back.
 */
export async function resolvePrimaryOrganizationId(db, tenantId) {
  if (!db || !tenantId) return null;

  const { data: markedPrimary, error: primaryError } = await db
    .from('organization')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('is_primary', true)
    .limit(1)
    .maybeSingle();

  if (primaryError && primaryError.code !== '42703') {
    throw primaryError;
  }

  if (!primaryError && markedPrimary?.id) {
    return markedPrimary.id;
  }

  const { data: earliest, error: earliestError } = await db
    .from('organization')
    .select('id')
    .eq('tenant_id', tenantId)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (earliestError) {
    throw earliestError;
  }

  return earliest?.id || null;
}

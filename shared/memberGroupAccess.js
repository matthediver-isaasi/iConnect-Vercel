/**
 * Shared Member Group scheduled access-close helpers.
 *
 * A group with `access_closes_at` set is automatically hidden from member-facing
 * surfaces (both web `/MemberGroups` / `/MemberGroupDetail` and mobile
 * `/api/mobile/member-groups`) once `nowMs >= Date.parse(access_closes_at)`.
 */

export function isMemberGroupAccessClosed(group, nowMs = Date.now()) {
  const raw = group?.access_closes_at;
  if (!raw) return false;
  const closesAtMs = Date.parse(raw);
  if (!Number.isFinite(closesAtMs)) return false;
  return closesAtMs <= nowMs;
}

/**
 * Normalize an admin-submitted `access_closes_at` value (ISO string, Date, or
 * blank) into either a canonical ISO-8601 UTC string or `null`.
 * Throws an Error when a non-empty value cannot be parsed as a valid date.
 */
export function normalizeAccessClosesAt(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('Invalid auto-close date/time');
    return value.toISOString();
  }
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid auto-close date/time');
  }
  return parsed.toISOString();
}

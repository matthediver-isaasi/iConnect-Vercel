import { lifecycleVisibilityInstalled } from './memberLifecycleVisibility.js';
import { isRetryablePreparationError } from './campaignPreparation.js';

const normalize = value => String(value || '').trim().toLowerCase();
const literal = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SUPPRESSED_LIFECYCLE_STATES = ['archived', 'minimised', 'deleted'];
const LIFECYCLE_PAGE_SIZE = 1000;

function rethrowReadinessError(error, message) {
  if (error?.code === 'PREPARATION_YIELD') throw error;
  const wrapped = new Error(message, { cause: error });
  if (error?.code !== undefined) wrapped.code = error.code;
  if (error?.status !== undefined) wrapped.status = error.status;
  if (error?.name === 'AbortError') wrapped.name = 'AbortError';
  if (isRetryablePreparationError(error)) wrapped.retryable = true;
  throw wrapped;
}

// An external audience row is not authority to ignore a tenant member sharing
// its address. This checks consent only; it never creates inbox membership.
export async function campaignAddressConsent(db, tenantId, addresses, categoryId) {
  const emails = [...new Set(addresses.map(normalize).filter(Boolean))];
  const global = new Set(), category = new Set(), lifecycle = new Set();
  if (emails.length === 0) return { global, category, lifecycle };
  let lifecycleReady;
  try {
    lifecycleReady = await lifecycleVisibilityInstalled(db);
  } catch (error) {
    rethrowReadinessError(error, 'Address-level member consent could not be verified');
  }
  const columns = 'id,email,login_enabled,communications_opted_out_all';
  const selectFields = lifecycleReady ? `${columns},lifecycle_state` : columns;
  for (let start = 0; start < emails.length; start += 20) {
    const { data: members, error } = await db.from('member')
      .select(selectFields)
      .eq('tenant_id', tenantId)
      .filter('email', 'imatch', `^\\s*(${emails.slice(start, start + 20).map(literal).join('|')})\\s*$`)
      .limit(201);
    if (error || !Array.isArray(members) || members.length >= 201) {
      throw new Error('Address-level member consent could not be verified');
    }
    const subscribed = new Set();
    if (categoryId) for (let offset = 0; offset < members.length; offset += 100) {
      const { data, error } = await db.from('member_communication_preference').select('member_id')
        .eq('tenant_id', tenantId).eq('category_id', categoryId).eq('is_subscribed', true)
        .in('member_id', members.slice(offset, offset + 100).map(m => m.id)).limit(101);
      if (error || !Array.isArray(data) || data.length >= 101) throw new Error('Address-level category consent could not be verified');
      data.forEach(row => subscribed.add(row.member_id));
    }
    for (const member of members) {
      const email = normalize(member.email);
      if (lifecycleReady && SUPPRESSED_LIFECYCLE_STATES.includes(member.lifecycle_state)) lifecycle.add(email);
      if (member.communications_opted_out_all === true) global.add(email);
      if (categoryId && (member.login_enabled === false || !subscribed.has(member.id))) category.add(email);
    }
  }
  return { global, category, lifecycle };
}

// Lifecycle suppression for a whole audience. Suppressed members are few, so
// read them once per tenant and match addresses in memory instead of probing
// every recipient address (thousands of sequential requests exceeded the
// serverless time budget for large campaign previews).
export async function campaignLifecycleSuppressedAddresses(db, tenantId, addresses) {
  const wanted = new Set(addresses.map(normalize).filter(Boolean));
  const suppressed = new Set();
  if (wanted.size === 0) return suppressed;
  let lifecycleReady;
  try {
    lifecycleReady = await lifecycleVisibilityInstalled(db);
  } catch (error) {
    rethrowReadinessError(error, 'Member lifecycle state could not be verified');
  }
  if (!lifecycleReady) return suppressed;
  for (let offset = 0; ; offset += LIFECYCLE_PAGE_SIZE) {
    const { data, error } = await db.from('member')
      .select('id,email')
      .eq('tenant_id', tenantId)
      .in('lifecycle_state', SUPPRESSED_LIFECYCLE_STATES)
      .order('id', { ascending: true })
      .range(offset, offset + LIFECYCLE_PAGE_SIZE - 1);
    if (error || !Array.isArray(data)) {
      throw new Error('Member lifecycle state could not be verified');
    }
    for (const member of data) {
      const email = normalize(member.email);
      if (wanted.has(email)) suppressed.add(email);
    }
    if (data.length < LIFECYCLE_PAGE_SIZE) return suppressed;
  }
}

const normalize = value => String(value || '').trim().toLowerCase();
const literal = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// An external audience row is not authority to ignore a tenant member sharing
// its address. This checks consent only; it never creates inbox membership.
export async function campaignAddressConsent(db, tenantId, addresses, categoryId) {
  const emails = [...new Set(addresses.map(normalize).filter(Boolean))];
  const global = new Set(), category = new Set(), lifecycle = new Set();
  for (let start = 0; start < emails.length; start += 20) {
    const fetch = fields => db.from('member')
      .select(fields)
      .eq('tenant_id', tenantId)
      .filter('email', 'imatch', `^\\s*(${emails.slice(start, start + 20).map(literal).join('|')})\\s*$`)
      .limit(201);
    const columns='id,email,login_enabled,communications_opted_out_all';
    let response=await fetch(`${columns},lifecycle_state`);
    // Before the projection migration there cannot be an archived projection.
    // Other query errors, including permission failures, remain fail-closed.
    if(response.error?.code==='42703' && /lifecycle_state/.test(response.error.message || ''))response=await fetch(columns);
    const { data:members,error }=response;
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
      if (['archived', 'minimised', 'deleted'].includes(member.lifecycle_state)) lifecycle.add(email);
      if (member.communications_opted_out_all === true) global.add(email);
      if (categoryId && (member.login_enabled === false || !subscribed.has(member.id))) category.add(email);
    }
  }
  return { global, category, lifecycle };
}

const SUPPRESSED_LIFECYCLE_STATES = ['archived', 'minimised', 'deleted'];
const LIFECYCLE_PAGE_SIZE = 1000;

// Lifecycle suppression for a whole audience. Suppressed members are few, so
// read them once per tenant and match addresses in memory instead of probing
// every recipient address (thousands of sequential requests exceeded the
// serverless time budget for large campaign previews).
export async function campaignLifecycleSuppressedAddresses(db, tenantId, addresses) {
  const wanted = new Set(addresses.map(normalize).filter(Boolean));
  const suppressed = new Set();
  if (wanted.size === 0) return suppressed;
  for (let offset = 0; ; offset += LIFECYCLE_PAGE_SIZE) {
    const { data, error } = await db.from('member')
      .select('id,email')
      .eq('tenant_id', tenantId)
      .in('lifecycle_state', SUPPRESSED_LIFECYCLE_STATES)
      .order('id', { ascending: true })
      .range(offset, offset + LIFECYCLE_PAGE_SIZE - 1);
    if (error) {
      // Before the projection migration there cannot be an archived projection.
      // Other query errors, including permission failures, remain fail-closed.
      if (offset === 0 && error.code === '42703' && /lifecycle_state/.test(error.message || '')) return suppressed;
      throw new Error('Member lifecycle state could not be verified');
    }
    if (!Array.isArray(data)) throw new Error('Member lifecycle state could not be verified');
    for (const member of data) {
      const email = normalize(member.email);
      if (wanted.has(email)) suppressed.add(email);
    }
    if (data.length < LIFECYCLE_PAGE_SIZE) return suppressed;
  }
}

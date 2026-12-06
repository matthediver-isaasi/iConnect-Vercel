import { MESSAGE_UUID } from './eventMessagingStore.js';

// Presentation only. Do not fetch URLs, mint storage links or infer an identity
// from an email/name. All ids here come from an already authorised chat result.
export function messagingAvatarUrl(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) return null;
  const url = value.trim();
  if (/[\u0000-\u0020\u007f\\]/.test(url)) return null;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  try {
    const parsed = new URL(url);
    return ['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? url : null;
  } catch { return null; }
}
const uuid = value => typeof value === 'string' && MESSAGE_UUID.test(value);
const actor = value => {
  if (typeof value !== 'string') return null;
  const [kind, id, extra] = value.split(':');
  return !extra && ['member', 'tenant_user'].includes(kind) && uuid(id) ? { kind, id: id.toLowerCase() } : null;
};
async function rows(build, signal) {
  const out = [];
  for (let offset = 0; offset < 10000; offset += 500) {
    signal.throwIfAborted();
    const { data, error } = await build().range(offset, offset + 499).abortSignal(signal);
    signal.throwIfAborted();
    if (error || !Array.isArray(data)) throw new Error('Avatar source unavailable');
    out.push(...data);
    if (data.length < 500) return out;
  }
  throw new Error('Avatar source exceeds limit');
}
async function batches(values, build, signal) {
  const list = [...new Set(values)], out = [];
  for (let offset = 0; offset < list.length; offset += 100) {
    out.push(...await rows(() => build(list.slice(offset, offset + 100)), signal));
  }
  return out;
}
async function photos(db, tenantId, members, staff, signal) {
  const memberIds = new Set(members), staffIds = [...staff];
  const staffIdentity = new Map();
  const identities = new Set();
  if (staffIds.length) {
    const legacy = await batches(staffIds, ids => db.from('tenant_user')
      .select('id,tenant_id,status,identity_id').eq('tenant_id', tenantId).in('id', ids).order('id'), signal);
    const legacyById = new Map(legacy.filter(r => r.tenant_id === tenantId && staff.has(r.id)).map(r => [r.id, r]));
    for (const id of staffIds) {
      const row = legacyById.get(id);
      const identityId = row ? row.status === 'active' && uuid(row.identity_id) ? row.identity_id.toLowerCase() : null : id;
      if (identityId) { staffIdentity.set(id, identityId); identities.add(identityId); }
    }
  }
  const activeIdentities = new Set(), linkedMembers = new Map();
  const links = await batches(identities, ids => db.from('tenant_membership')
    .select('id,tenant_id,identity_id,member_id,status').eq('tenant_id', tenantId)
    .eq('status', 'active').in('identity_id', ids).order('id'), signal);
  for (const row of links) {
    if (row.tenant_id !== tenantId || row.status !== 'active' || !identities.has(row.identity_id)) continue;
    activeIdentities.add(row.identity_id);
    if (uuid(row.member_id)) {
      if (!linkedMembers.has(row.identity_id)) linkedMembers.set(row.identity_id, new Set());
      linkedMembers.get(row.identity_id).add(row.member_id.toLowerCase());
    }
  }
  // Ambiguous links do not nominate somebody else's member photo.
  for (const ids of linkedMembers.values()) if (ids.size === 1) memberIds.add([...ids][0]);
  const identityRows = await batches(activeIdentities, ids => db.from('tenant_identity')
    .select('id,avatar_url').in('id', ids).order('id'), signal);
  const identityPhotos = new Map(identityRows.filter(r => activeIdentities.has(r.id))
    .map(r => [r.id, messagingAvatarUrl(r.avatar_url)]));
  const memberRows = await batches(memberIds, ids => db.from('member').select('id,tenant_id,profile_photo_url')
    .eq('tenant_id', tenantId).in('id', ids).order('id'), signal);
  const memberPhotos = new Map(memberRows.filter(r => r.tenant_id === tenantId && memberIds.has(r.id))
    .map(r => [r.id, messagingAvatarUrl(r.profile_photo_url)]));
  const senderPhotos = new Map([...members].map(id => [`member:${id}`, memberPhotos.get(id) || null]));
  for (const id of staffIds) {
    const identityId = staffIdentity.get(id);
    const linked = linkedMembers.get(identityId);
    const fallback = linked?.size === 1 ? memberPhotos.get([...linked][0]) : null;
    senderPhotos.set(`tenant_user:${id}`, activeIdentities.has(identityId) ? identityPhotos.get(identityId) || fallback || null : null);
  }
  return { memberPhotos, senderPhotos };
}

/** Optional, bounded enrichment: a profile outage must not make send look failed. */
export async function enrichMessagingAvatars(db, tenantId, data, { timeoutMs = 2000, log = console.error } = {}) {
  const threads = [...(Array.isArray(data.threads) ? data.threads : []), ...(data.thread ? [data.thread] : [])];
  const messages = [...(Array.isArray(data.messages) ? data.messages : []), ...(data.message ? [data.message] : []),
    ...threads.flatMap(t => t.lastMessage ? [t.lastMessage] : [])];
  if (!threads.length && !messages.length && !Array.isArray(data.threads) && !Array.isArray(data.messages) && !('thread' in data)) return data;
  const members = new Set(), staff = new Set();
  for (const thread of threads) if (uuid(thread.member?.id)) members.add(thread.member.id.toLowerCase());
  for (const message of messages) {
    const sender = actor(message.sender?.id);
    if (sender) (sender.kind === 'member' ? members : staff).add(sender.id);
  }
  let lookup = { memberPhotos: new Map(), senderPhotos: new Map() }, available = true, timer;
  const controller = new AbortController();
  try {
    lookup = await Promise.race([
      photos(db, tenantId, members, staff, controller.signal),
      new Promise((_, reject) => { timer = setTimeout(() => {
        controller.abort(); reject(new Error('Avatar lookup timed out'));
      }, timeoutMs); }),
    ]);
  } catch {
    available = false;
    // No ids, names, URLs, bearer tokens or provider diagnostics in logs.
    log('[EventMessaging] avatar enrichment unavailable');
  } finally { clearTimeout(timer); }
  const withMessage = m => {
    const sender = actor(m.sender?.id);
    return { ...m, sender: { ...m.sender, avatarUrl: sender ? lookup.senderPhotos.get(`${sender.kind}:${sender.id}`) || null : null } };
  };
  const withThread = t => ({ ...t,
    member: { ...t.member, avatarUrl: lookup.memberPhotos.get(t.member?.id?.toLowerCase()) || null },
    lastMessage: t.lastMessage ? withMessage(t.lastMessage) : null,
  });
  return { ...data, messageAvatarsV1: available,
    ...(Array.isArray(data.messages) ? { messages: data.messages.map(withMessage) } : {}),
    ...(data.message ? { message: withMessage(data.message) } : {}),
    ...(Array.isArray(data.threads) ? { threads: data.threads.map(withThread) } : {}),
    ...('thread' in data ? { thread: data.thread ? withThread(data.thread) : null } : {}),
  };
}

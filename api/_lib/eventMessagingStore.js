export const MESSAGE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function messagingError(status, message, code = 'EVENT_MESSAGING_ERROR') {
  return Object.assign(new Error(message), { status, code });
}
export const messagingUnavailable = () => messagingError(503, 'Event messaging could not be verified. Please retry.', 'EVENT_MESSAGING_UNAVAILABLE');

export async function messagingRpc(db, name, args = {}) {
  if (!db) throw messagingUnavailable();
  const { data, error } = await db.rpc(name, args);
  if (error) {
    const known = {
      P0002: [404, 'Conversation not found', 'EVENT_MESSAGING_NOT_FOUND'],
      '42501': [403, 'Messaging access denied', 'EVENT_MESSAGING_FORBIDDEN'],
      '22023': [400, 'Invalid messaging request', 'EVENT_MESSAGING_INVALID_REQUEST'],
      PT409: [409, 'This message identifier was already used for different content.', 'EVENT_MESSAGING_MESSAGE_CONFLICT'],
      PT429: [429, 'Please wait before sending more messages.', 'EVENT_MESSAGING_RATE_LIMITED'],
    }[error.code];
    if (known) throw messagingError(...known);
    throw messagingUnavailable();
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw messagingUnavailable();
  return data;
}

export async function messagingReady(db) {
  if (!db) throw messagingUnavailable();
  const { data, error } = await db.rpc('event_messaging_ready', {});
  if (error && ['42883', 'PGRST202'].includes(error.code)) return { ready: false, realtime: false };
  if (error || data?.eventMessagingV1 !== true) throw messagingUnavailable();
  return { ready: true, realtime: data.realtimeV1 === true, endChat: data.endChatV1 === true };
}

export function messagingScope(input) {
  if (!['simple', 'complex'].includes(input.eventType) ||
      typeof input.eventId !== 'string' || !MESSAGE_UUID.test(input.eventId)) {
    throw messagingError(400, 'Valid eventId and eventType are required', 'EVENT_MESSAGING_INVALID_REQUEST');
  }
  return { eventType: input.eventType, eventId: input.eventId.toLowerCase() };
}
export function messageSequence(value) {
  if (value === undefined || value === null || value === '') return null;
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value))) {
    throw messagingError(400, 'Invalid message position');
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > 2147483647) throw messagingError(400, 'Invalid message position');
  return n;
}
export function messageThreadId(value, required = false) {
  if (value === undefined || value === null || value === '') {
    if (required) throw messagingError(400, 'threadId is required');
    return null;
  }
  if (typeof value !== 'string' || !MESSAGE_UUID.test(value)) throw messagingError(400, 'Invalid threadId');
  return value.toLowerCase();
}

export function decodeMessagingCursor(value, action, scope, threadId) {
  if (value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 768 || !/^[a-zA-Z0-9_-]+$/.test(value)) {
    throw messagingError(400, 'Invalid cursor');
  }
  try {
    const cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (cursor.action !== action || cursor.eventId !== scope.eventId || cursor.eventType !== scope.eventType) throw new Error();
    if (action === 'threads') {
      if (!MESSAGE_UUID.test(cursor.id) || typeof cursor.time !== 'string' || !Number.isFinite(Date.parse(cursor.time))) throw new Error();
      return { id: cursor.id, time: cursor.time };
    }
    if (action !== 'messages' || cursor.threadId !== threadId || messageSequence(cursor.sequence) === null) throw new Error();
    return { sequence: messageSequence(cursor.sequence) };
  } catch { throw messagingError(400, 'Invalid cursor'); }
}
export function encodeMessagingCursor(data, action, scope, threadId) {
  if (!data.nextCursor) return data;
  return { ...data, nextCursor: Buffer.from(JSON.stringify({
    ...data.nextCursor, action, ...scope, ...(threadId ? { threadId } : {}),
  })).toString('base64url') };
}

/** Same picker shape/UX as check-in, but include online/non-QR events too. */
export async function listMessagingEvents(db, tenantId) {
  const all = [];
  for (const type of ['simple', 'complex']) {
    for (let offset = 0; offset < 10000; offset += 500) {
      const { data, error } = await db.from(type === 'simple' ? 'event' : 'complex_event')
        .select(`id,title,start_date,end_date,location${type === 'simple' ? ',is_complex' : ''}`)
        .eq('tenant_id', tenantId).order('start_date', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true }).range(offset, offset + 499);
      if (error || !Array.isArray(data)) throw messagingUnavailable();
      all.push(...data.filter(row => !row.is_complex).map(({ is_complex, ...row }) => ({ ...row, type })));
      if (data.length < 500) break;
      if (offset === 9500) throw messagingUnavailable();
    }
  }
  const time = x => Number.isFinite(Date.parse(x)) ? Date.parse(x) : Infinity;
  return all.sort((a, b) => time(a.start_date) - time(b.start_date) || (a.title || '').localeCompare(b.title || '') || a.id.localeCompare(b.id));
}

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

const requests = new AsyncLocalStorage();
const errorStages = new WeakMap();
const tables = new Set([
  'role', 'booking', 'complex_event_booking', 'event', 'complex_event', 'speaker',
  'event_agenda_item', 'complex_event_session', 'complex_event_session_track',
  'complex_event_ticket_class', 'complex_event_track', 'complex_event_session_checkin',
  'complex_event_session_intention', 'tenant_mobile_navigation',
]);
const stages = new Set([
  'session', 'member', 'tenant-user', 'role', 'mobile-navigation', 'home', 'agenda', 'prepare-ticket',
  'set-session-intention', 'web-personal-agenda', 'web-set-session-intention',
  'simple-bookings', 'complex-bookings', 'simple-events', 'complex-events',
  'complex-programme', 'complex-tokens', 'simple-agenda', 'agenda-speakers',
]);
const reasons = new Set([
  'database-unavailable', 'read-failed', 'invalid-rows', 'invalid-row-identity',
  'read-limit', 'programme-not-ready', 'programme-failed',
  'personal-agenda-unavailable', 'personal-agenda-write-failed', 'personal-agenda-read-failed',
]);
const transportCodes = new Set([
  'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'ABORT_ERR',
]);

function providerCode(error) {
  const code = error?.code;
  // SQLSTATEs, PostgREST and known transport codes only. Never log provider messages,
  // details, hints, URLs, stack text, query predicates or record identifiers.
  return typeof code === 'string' && (
    /^(?:[0-9A-Z]{5}|PGRST\d{3})$/.test(code) || transportCodes.has(code)
  ) ? code : null;
}

function missingColumn(error, columns) {
  if (!['42703', 'PGRST204'].includes(providerCode(error))) return null;
  const text = typeof error.message === 'string' ? error.message : '';
  const column = text.match(/\bcolumn (?:[a-z_][a-z0-9_]*\.)?([a-z_][a-z0-9_]*) does not exist\b/i)?.[1]
    || text.match(/Could not find the '([a-z_][a-z0-9_]*)' column/i)?.[1];
  // Only a column explicitly projected by our server code is eligible.
  return columns.includes(column) ? column : null;
}

export function conferenceRequest(res, read) {
  const requestId = randomUUID();
  res.setHeader('X-Conference-Request-Id', requestId);
  return requests.run({ requestId, stage: null, failures: new Map() }, read);
}

export async function conferenceStage(stage, read) {
  if (!stages.has(stage)) throw new Error('Unknown Conference diagnostic stage');
  const context = requests.getStore();
  try {
    return await requests.run({ ...context, stage }, read);
  } catch (error) {
    if (error && typeof error === 'object' && !errorStages.has(error)) errorStages.set(error, stage);
    throw error;
  }
}

// This proxy observes query outcomes only; it never changes results, filters,
// fallback rules or exceptions. The shared canonical loader may discard a
// provider error, so retain its safe code in this request's context first.
export function conferenceDatabase(db) {
  if (!db) return db;
  function wrap(query, table, columns = []) {
    if (!query || (typeof query !== 'object' && typeof query !== 'function')) return query;
    return new Proxy(query, {
      get(target, key) {
        if (key === 'then') {
          if (typeof target.then !== 'function') return undefined;
          return (resolve, reject) => Promise.resolve(target).then(result => {
            const context = requests.getStore();
            if (context?.failures) {
              const stage = context.stage || 'unknown';
              const identity = `${stage}:${table}`;
              if (result?.error) {
                if (context.failures.size < 12 || context.failures.has(identity)) {
                  const prior = context.failures.get(identity);
                  const failure = {
                    stage, table, code: providerCode(result.error),
                    missingColumn: missingColumn(result.error, columns),
                  };
                  if (prior) {
                    const attempts = prior.priorFailures || [];
                    const changed = prior.code !== failure.code || prior.missingColumn !== failure.missingColumn;
                    const earlier = changed
                      ? [...attempts, { code: prior.code, missingColumn: prior.missingColumn }].slice(-3)
                      : attempts;
                    if (earlier.length) failure.priorFailures = earlier;
                  }
                  context.failures.set(identity, failure);
                }
              } else if ((result && Array.isArray(result.data)) || result?.error === null) {
                // A successful compatibility retry must not look like an
                // unresolved schema failure if a later stage fails.
                context.failures.delete(identity);
              }
            }
            return result;
          }).then(resolve, reject);
        }
        const value = Reflect.get(target, key);
        return typeof value === 'function'
          ? (...args) => wrap(value.apply(target, args), table,
            key === 'select' && typeof args[0] === 'string'
              ? args[0].split(',').map(c => c.trim()).filter(c => /^[a-z_][a-z0-9_]{0,63}$/.test(c))
              : columns)
          : value;
      },
    });
  }
  return new Proxy(db, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      return (...args) => {
        const result = value.apply(target, args);
        return key === 'from' && tables.has(args[0]) ? wrap(result, args[0]) : result;
      };
    },
  });
}

export function logConferenceFailure(error, log = console.error) {
  const context = requests.getStore();
  const errors = [];
  const seen = new Set();
  for (let current = error; current && typeof current === 'object' && !seen.has(current) && errors.length < 4;
    current = current.cause) {
    seen.add(current);
    errors.push({
      kind: ['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'SessionUnavailableError']
        .includes(current.name) ? current.name : 'Error',
      code: providerCode(current) || (
        ['SESSION_UNAVAILABLE', 'CONFERENCE_UNAVAILABLE'].includes(current.code) ? current.code : null),
      reason: reasons.has(current.conferenceReason) ? current.conferenceReason : null,
      origin: typeof current.stack === 'string'
        ? current.stack.match(/\b(?:conferenceService|conferenceAccess|conferenceTiming|complexTicketScope|session|sessionAvailability)\.js:\d+:\d+\b/)?.[0] || null
        : null,
    });
  }
  // Logging must not turn a private 503 into an unhandled function failure.
  try {
    log('[Conference] unavailable', {
      requestId: context?.requestId || null,
      stage: error && typeof error === 'object' ? errorStages.get(error) || 'unknown' : 'unknown',
      errors,
      reads: [...(context?.failures?.values() || [])],
    });
  } catch { /* The public failure contract remains authoritative. */ }
}

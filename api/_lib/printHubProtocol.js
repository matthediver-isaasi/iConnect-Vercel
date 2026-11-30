// Print Hub wire protocol helpers (machine credentials, pairing codes and the
// realtime transport description). The hub only ever sees what this module
// returns: never service keys, member sessions or other hubs' data.
//
// Realtime is a wake-up channel only. The HTTPS claim/ack/status API stays the
// source of truth, and hubs reconcile outstanding jobs on every (re)connect
// and on a periodic sweep, so a missed realtime event is never a lost job.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const PRINT_HUB_PROTOCOL_VERSION = 1;
export const HUB_CREDENTIAL_HEADER = 'x-print-hub-credential';
export const HEARTBEAT_INTERVAL_SECONDS = 15;
export const RECONCILE_INTERVAL_SECONDS = 60;
export const REALTIME_TOKEN_TTL_SECONDS = 10 * 60;
export const PAIRING_CODE_TTL_SECONDS = 10 * 60;

const HUB_CODE = /^ICPH-[A-Z0-9][A-Z0-9-]{2,31}$/; // e.g. ICPH-7F29A4B1
const PAIRING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const CREDENTIAL = /^icph_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([A-Za-z0-9_-]{43})$/;

export const sha256Hex = value => createHash('sha256').update(String(value)).digest('hex');

export function isValidHubCode(value) {
  return HUB_CODE.test(String(value || ''));
}

/** e.g. H7K4-P92M. */
export function generatePairingCode() {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += PAIRING_ALPHABET[randomInt(PAIRING_ALPHABET.length)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Normalise user-typed codes ("h7k4 p92m", "H7K4-P92M"); null when malformed. */
export function normalizePairingCode(value) {
  const compact = String(value || '').toUpperCase().replace(/[\s-]+/g, '');
  if (compact.length !== 8 || [...compact].some(c => !PAIRING_ALPHABET.includes(c))) return null;
  return compact;
}

export const pairingCodeHash = code => sha256Hex(`print-hub-pairing:${normalizePairingCode(code)}`);

export function generateSecret() {
  return randomBytes(32).toString('base64url');
}

export const formatHubCredential = (credentialId, secret) => `icph_${credentialId}_${secret}`;

export function parseHubCredential(value) {
  const match = CREDENTIAL.exec(String(value || '').trim());
  return match ? { credentialId: match[1].toLowerCase(), secret: match[2] } : null;
}

export const credentialSecretHash = secret => sha256Hex(`print-hub-credential:${secret}`);
export const pollSecretHash = secret => sha256Hex(`print-hub-poll:${secret}`);

export function readHubCredential(req) {
  const header = req?.headers?.[HUB_CREDENTIAL_HEADER];
  return parseHubCredential(Array.isArray(header) ? header[0] : header);
}

function base64urlJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** Minimal HS256 JWT signer (Supabase Realtime verifies with the project JWT secret). */
export function signHs256Jwt(claims, secret) {
  const unsigned = `${base64urlJson({ alg: 'HS256', typ: 'JWT' })}.${base64urlJson(claims)}`;
  return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
}

export function verifyHs256Jwt(token, secret) {
  const [header, payload, signature] = String(token || '').split('.');
  if (!header || !payload || !signature) return null;
  const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

export function realtimeConfig(env = process.env) {
  const secret = env.SUPABASE_JWT_SECRET || '';
  const url = env.SUPABASE_URL || env.VITE_SUPABASE_URL || '';
  const apiKey = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';
  return secret && url && apiKey ? { secret, url, apiKey } : null;
}

/**
 * A short-lived, hub-scoped realtime session. The token's database role is
 * `print_hub`, which can read only print_hub_job_signal rows for this hub
 * (ids only) and only while this credential is unrevoked.
 */
export function issueRealtimeSession(hub, config, now = Date.now()) {
  const iat = Math.floor(now / 1000);
  const exp = iat + REALTIME_TOKEN_TTL_SECONDS;
  const accessToken = signHs256Jwt({
    iss: 'iconnect-print-hub', sub: `print_hub:${hub.hub_id}`, role: 'print_hub', aud: 'print_hub',
    print_hub_id: hub.hub_id, tenant_id: hub.tenant_id, print_hub_credential_id: hub.credential_id, iat, exp,
  }, config.secret);
  const base = new URL(config.url);
  return {
    transport: 'supabase-postgres-changes',
    url: `${base.protocol === 'http:' ? 'ws' : 'wss'}://${base.host}/realtime/v1/websocket`,
    apiKey: config.apiKey,
    accessToken,
    expiresAt: new Date(exp * 1000).toISOString(),
    refreshAfterSeconds: Math.floor(REALTIME_TOKEN_TTL_SECONDS * 0.7),
    subscription: { schema: 'public', table: 'print_hub_job_signal', event: 'INSERT', filter: `print_hub_id=eq.${hub.hub_id}` },
    // The payload of a signal is { print_job_id, job_number, signal: 'job'|'cancel' }.
    onSignal: 'reconcile',
  };
}

export function protocolSettings() {
  return {
    protocolVersion: PRINT_HUB_PROTOCOL_VERSION,
    heartbeatIntervalSeconds: HEARTBEAT_INTERVAL_SECONDS,
    reconcileIntervalSeconds: RECONCILE_INTERVAL_SECONDS,
  };
}

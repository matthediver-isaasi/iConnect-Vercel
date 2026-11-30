// Machine-authenticated Print Hub API. Authenticated only by the hub's
// revocable machine credential (X-Print-Hub-Credential); never by cookies or
// member/admin sessions. The credential can do nothing outside this handler.
import { supabase as defaultSupabase } from './database.js';
import {
  PAIRING_CODE_TTL_SECONDS, credentialSecretHash, formatHubCredential, generatePairingCode, generateSecret,
  isValidHubCode, issueRealtimeSession, pairingCodeHash, pollSecretHash, protocolSettings, readHubCredential, realtimeConfig,
} from './printHubProtocol.js';
import { PrintError, UUID, printDbError } from './printStations.js';

const PRINTER_STATUS = /^[A-Z_]{1,32}$/;
const HUB_STATUSES = ['RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING', 'PRINTED', 'FAILED'];

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body || '{}'); } catch { throw new PrintError(400, 'Invalid JSON request body'); }
  }
  return {};
}

const text = (value, max) => (value == null || value === '' ? null : String(value).slice(0, max));

function cleanHeartbeatDetails(body) {
  const allowed = ['uptime_seconds', 'connection_state', 'local_queue_depth', 'last_received_job_id', 'last_successful_job_id',
    'last_failure', 'storage_free_bytes', 'printer_adapter', 'ip_address', 'network'];
  const details = {};
  for (const key of allowed) {
    const value = body?.[key];
    if (value == null) continue;
    if (typeof value === 'number' && Number.isFinite(value)) details[key] = value;
    else if (typeof value === 'string') details[key] = value.slice(0, 200);
    else if (typeof value === 'boolean') details[key] = value;
    else if (typeof value === 'object' && JSON.stringify(value).length <= 1000) details[key] = value;
  }
  return details;
}

async function authenticateHub(req, db) {
  const credential = readHubCredential(req);
  if (!credential) throw new PrintError(401, 'Print Hub credential required');
  const { data, error } = await db.rpc('print_hub_authenticate', {
    p_credential: credential.credentialId, p_secret_hash: credentialSecretHash(credential.secret),
  });
  if (error) throw printDbError(error, 'Could not authenticate the Print Hub');
  const hub = Array.isArray(data) ? data[0] : data;
  if (!hub?.hub_id) throw new PrintError(401, 'This Print Hub credential is not valid. Pair the hub again.');
  return hub;
}

async function rpc(db, name, args, fallback) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw printDbError(error, fallback);
  return Array.isArray(data) && !['print_hub_outstanding'].includes(name) ? data[0] : data;
}

async function requestPairing(db, body) {
  const hubCode = String(body?.hubId || '').trim().toUpperCase();
  if (!isValidHubCode(hubCode)) throw new PrintError(400, 'hubId must look like ICPH-7F29A4B1');
  const code = generatePairingCode();
  const pollSecret = generateSecret();
  const row = await rpc(db, 'print_hub_request_pairing', {
    p_hub_code: hubCode, p_software_version: text(body?.softwareVersion, 64), p_code_hash: pairingCodeHash(code),
    p_poll_secret_hash: pollSecretHash(pollSecret), p_ttl_seconds: PAIRING_CODE_TTL_SECONDS,
  }, 'Could not start pairing');
  return { hubId: hubCode, pairingId: row.pairing_id, pairingCode: code, pollSecret, expiresAt: row.expires_at, pollIntervalSeconds: 5 };
}

async function pollPairing(db, body) {
  if (!UUID.test(String(body?.pairingId || '')) || typeof body?.pollSecret !== 'string') throw new PrintError(400, 'pairingId and pollSecret are required');
  const secret = generateSecret();
  const row = await rpc(db, 'print_hub_collect_credential', {
    p_pairing: body.pairingId, p_poll_secret_hash: pollSecretHash(body.pollSecret), p_secret_hash: credentialSecretHash(secret),
  }, 'Could not check pairing');
  if (!row || row.status === 'not_found') throw new PrintError(404, 'Pairing request not found');
  if (row.status !== 'paired') return { status: row.status };
  // The plain credential is returned exactly once; only its hash is stored.
  return {
    status: 'paired',
    credential: formatHubCredential(row.credential_id, secret),
    hub: { id: row.hub_code, name: row.hub_name },
    ...protocolSettings(),
  };
}

function presentOutstanding(data) {
  const jobs = (data?.jobs || []).map(job => ({
    id: job.id, jobNumber: job.job_number, status: job.status, jobType: job.job_type, copies: job.copies,
    attemptCount: job.attempt_count, isReprint: job.is_reprint, renderVersion: job.render_version, createdAt: job.created_at,
  }));
  return { jobs, cancelled: (data?.cancelled || []).map(job => ({ id: job.id, jobNumber: job.job_number, cancelledAt: job.cancelled_at })),
    serverTime: data?.server_time || null };
}

export function createPrintHubHandler(dependencies = {}) {
  return async function printHubHandler(req, res) {
    const db = dependencies.db || defaultSupabase;
    const env = dependencies.env || process.env;
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!db) throw new PrintError(503, 'Database unavailable');
      const action = String(req.query?.action || '');
      if (req.method === 'GET' && action === 'protocol') return res.status(200).json({ data: protocolSettings() });
      if (req.method !== 'POST' && !(req.method === 'GET' && ['outstanding', 'job'].includes(action))) {
        throw new PrintError(405, 'Method not allowed');
      }
      const body = req.method === 'POST' ? await readBody(req) : {};

      // Unauthenticated pairing steps (no credential exists yet).
      if (action === 'pairing-request') return res.status(201).json({ data: await requestPairing(db, body) });
      if (action === 'pairing-poll') return res.status(200).json({ data: await pollPairing(db, body) });

      const hub = await authenticateHub(req, db);
      const scope = { p_tenant: hub.tenant_id, p_hub: hub.hub_id };

      if (action === 'heartbeat') {
        const printerStatus = body?.printerStatus == null ? null : String(body.printerStatus).toUpperCase();
        if (printerStatus && !PRINTER_STATUS.test(printerStatus)) throw new PrintError(400, 'Invalid printerStatus');
        const data = await rpc(db, 'print_hub_heartbeat', {
          ...scope, p_software_version: text(body?.softwareVersion, 64), p_printer_name: text(body?.printerName, 120),
          p_printer_type: text(body?.printerType, 64), p_printer_status: printerStatus, p_details: cleanHeartbeatDetails(body),
        }, 'Could not record the heartbeat');
        return res.status(200).json({ data: { ...data, hub: { ...data.hub, id: hub.hub_code, name: data.hub?.name }, ...protocolSettings() } });
      }
      if (action === 'realtime-token') {
        const config = realtimeConfig(env);
        if (!config) {
          // Fail closed: hubs keep working through the periodic HTTPS sweep.
          return res.status(503).json({ error: 'Realtime delivery is not configured. Use periodic reconciliation.', code: 'REALTIME_UNAVAILABLE',
            data: protocolSettings() });
        }
        return res.status(200).json({ data: { ...issueRealtimeSession(hub, config), ...protocolSettings() } });
      }
      if (action === 'outstanding') {
        const limit = Math.min(500, Math.max(1, Number(req.query?.limit) || 100));
        const data = await rpc(db, 'print_hub_outstanding', { ...scope, p_limit: limit }, 'Could not load outstanding jobs');
        return res.status(200).json({ data: presentOutstanding(data) });
      }
      if (action === 'job' || action === 'claim') {
        const jobId = String((req.method === 'GET' ? req.query?.jobId : body?.jobId) || '');
        if (!UUID.test(jobId)) throw new PrintError(404, 'Print job not found');
        // Fetching the payload is the acknowledgement of delivery (QUEUED -> DISPATCHED).
        const job = await rpc(db, 'print_hub_claim_job', { ...scope, p_job: jobId }, 'Could not load the print job');
        return res.status(200).json({ data: {
          id: job.id, jobNumber: job.job_number, status: job.status, jobType: job.job_type, copies: job.copies,
          attemptCount: job.attempt_count, renderVersion: job.render_version, renderPayload: job.render_payload,
          badgeTemplateId: job.badge_template_id, badgeTemplateVersion: job.badge_template_version, isReprint: job.is_reprint,
        } });
      }
      if (action === 'ack' || action === 'status') {
        const jobId = String(body?.jobId || '');
        if (!UUID.test(jobId)) throw new PrintError(404, 'Print job not found');
        const status = action === 'ack' ? 'RECEIVED_BY_HUB' : String(body?.status || '').toUpperCase();
        if (!HUB_STATUSES.includes(status)) throw new PrintError(400, `status must be one of ${HUB_STATUSES.join(', ')}`);
        const attempt = body?.attempt == null ? null : Number(body.attempt);
        if (attempt != null && (!Number.isInteger(attempt) || attempt < 0 || attempt > 1000)) throw new PrintError(400, 'Invalid attempt');
        const result = await rpc(db, 'print_hub_report_job_status', {
          ...scope, p_job: jobId, p_status: status, p_attempt: attempt,
          p_error_code: text(body?.errorCode, 100), p_error_message: text(body?.errorMessage, 500),
        }, 'Could not update the print job');
        return res.status(200).json({ data: { outcome: result.outcome, job: {
          id: result.job.id, status: result.job.status, attemptCount: result.job.attempt_count, updatedAt: result.job.updated_at,
        } } });
      }
      throw new PrintError(404, 'Unknown Print Hub action');
    } catch (error) {
      const known = error instanceof PrintError ? error : printDbError(error);
      if (known.status >= 500 && !(error instanceof PrintError)) console.error('[print-hub]', error?.message || error);
      return res.status(known.status).json({ error: known.message, ...(known.code ? { code: known.code } : {}) });
    }
  };
}

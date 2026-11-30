import { API_BASE_URL } from '@/config';
import type {
  DashboardData,
  EventSummary,
  EventType,
  MobileLoginResponse,
  CheckinPrintResult,
  PrintJob,
  PrintStationConfig,
  ReprintMode,
  ResolvedCheckin,
  StationQrResolution,
} from '@/types';
import {
  classifyScan,
  normalizeCheckinPrint,
  normalizePrintJob,
  normalizeStationConfig,
  normalizeStationQr,
} from '@/lib/printStation';

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

type Method = 'GET' | 'POST';

interface RequestOptions {
  method?: Method;
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
}

/**
 * Low-level fetch wrapper. Attaches the bearer token, parses JSON, and surfaces
 * a typed ApiError carrying the HTTP status so callers (and the auth layer) can
 * react to 401/403/404 distinctly.
 */
async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, token, signal } = options;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    throw new ApiError(0, 'Network request failed. Check your connection and try again.', err);
  }

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    const message =
      (parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as any).error === 'string'
        ? (parsed as any).error
        : null) || `Request failed (${res.status})`;
    throw new ApiError(res.status, message, parsed);
  }

  return parsed as T;
}

/**
 * Extracts the attendee check-in token from a scanned QR payload
 * (`https://iconn.app/EventCheckIn?token=<token>` or a bare token). Desk
 * Print Station QR codes are never returned as tokens; use classifyScan to
 * tell the two apart.
 */
export function extractToken(scanned: string): string | null {
  const result = classifyScan(scanned);
  return result.kind === 'attendee' ? result.token : null;
}

// ---- Auth ----

export function mobileLogin(email: string, password: string, tenantId?: string) {
  return request<MobileLoginResponse>('/api/auth/mobile-login', {
    method: 'POST',
    body: { email, password, ...(tenantId ? { tenantId } : {}) },
  });
}

export function mobileLogout(token: string) {
  return request<{ success: boolean; revoked: boolean }>('/api/auth/mobile-logout', {
    method: 'POST',
    token,
  });
}

// ---- Check-in ----

export function listEvents(token: string, signal?: AbortSignal) {
  return request<{ data: EventSummary[] }>('/api/admin/event-checkin?action=events', {
    token,
    signal,
  }).then((r) => r.data);
}

export function getDashboard(
  token: string,
  params: { eventId: string; eventType: EventType; sessionId?: string; trackId?: string },
  signal?: AbortSignal
) {
  const search = new URLSearchParams({ eventId: params.eventId, eventType: params.eventType });
  if (params.sessionId) search.set('sessionId', params.sessionId);
  if (params.trackId) search.set('trackId', params.trackId);
  return request<{ data: DashboardData }>(`/api/admin/event-checkin?${search.toString()}`, {
    token,
    signal,
  }).then((r) => r.data);
}

export function resolveToken(token: string, checkinToken: string, signal?: AbortSignal) {
  return request<{ data: ResolvedCheckin }>(
    `/api/admin/event-checkin?token=${encodeURIComponent(checkinToken)}`,
    { token, signal }
  ).then((r) => r.data);
}

/**
 * Marks attendance. When a Print Station is selected its ID is sent with the
 * check-in; the server reports the badge outcome separately in `print`.
 * Servers without printing ignore the field and omit `print` (-> null).
 */
export async function markAttended(token: string, checkinToken: string, printStationId?: string | null) {
  const res = await request<{ data: ResolvedCheckin; alreadyCheckedIn?: boolean; print?: unknown }>(
    '/api/admin/event-checkin',
    {
      method: 'POST',
      token,
      body: { action: 'mark', token: checkinToken, ...(printStationId ? { printStationId } : {}) },
    }
  );
  return {
    data: res.data,
    alreadyCheckedIn: res.alreadyCheckedIn,
    print: normalizeCheckinPrint(res.print) as CheckinPrintResult | null,
  };
}

export function undoAttended(token: string, checkinToken: string, reason: string) {
  return request<{ data: ResolvedCheckin }>('/api/admin/event-checkin', {
    method: 'POST',
    token,
    body: { action: 'undo', token: checkinToken, reason },
  }).then((r) => r.data);
}

// ---- Badge printing / Print Stations (contract: mobile/PRINT-STATIONS.md) ----
// Print actions deliberately send `attendeeToken`, never `token`: an older
// server falls through to its default "mark" branch only when `token` is
// present, so a print request can never be misread as a check-in.

/**
 * Event badge settings plus enabled stations with live hub/printer status.
 * Resolves to null when the server or event has no badge printing (older
 * servers answer this URL with the dashboard, which fails shape validation).
 */
export async function getPrintStations(
  token: string,
  params: { eventId: string; eventType: EventType },
  signal?: AbortSignal
): Promise<PrintStationConfig | null> {
  const search = new URLSearchParams({
    action: 'print-stations',
    eventId: params.eventId,
    eventType: params.eventType,
  });
  try {
    const res = await request<{ data?: unknown }>(`/api/admin/event-checkin?${search.toString()}`, {
      token,
      signal,
    });
    const config = normalizeStationConfig(res?.data);
    return config && config.settings.enabled ? config : null;
  } catch (err) {
    // Unknown action on an older server: printing unavailable, not an error.
    if (err instanceof ApiError && (err.status === 400 || err.status === 404)) return null;
    throw err;
  }
}

/** Resolves a desk QR code to its station. Never performs a check-in. */
export async function resolveStationQr(token: string, code: string): Promise<StationQrResolution> {
  const search = new URLSearchParams({ action: 'print-station-qr', code });
  const res = await request<{ data?: unknown }>(`/api/admin/event-checkin?${search.toString()}`, { token });
  const parsed = normalizeStationQr(res?.data);
  if (!parsed) throw new ApiError(404, 'This Print Station QR code was not recognised.', res);
  return parsed;
}

function requireJob(res: { data?: unknown } | null): PrintJob {
  const job = normalizePrintJob(res?.data);
  if (!job) throw new ApiError(502, 'The server returned an unexpected badge status.', res);
  return job;
}

/** Lightweight job status, polled while a job is unfinished. */
export async function getPrintJob(token: string, jobId: string, signal?: AbortSignal): Promise<PrintJob> {
  const search = new URLSearchParams({ action: 'print-job', jobId });
  const res = await request<{ data?: unknown }>(`/api/admin/event-checkin?${search.toString()}`, {
    token,
    signal,
  });
  return requireJob(res);
}

/** Retries a failed job, optionally on the currently selected station. */
export async function retryPrintJob(token: string, jobId: string, printStationId?: string | null) {
  const res = await request<{ data?: unknown }>('/api/admin/event-checkin', {
    method: 'POST',
    token,
    body: { action: 'print-retry', jobId, ...(printStationId ? { printStationId } : {}) },
  });
  return requireJob(res);
}

/** Creates a linked reprint job (original payload or current details). */
export async function reprintBadge(
  token: string,
  params: { jobId: string; mode: ReprintMode; reason?: string; printStationId?: string | null }
) {
  const reason = params.reason?.trim();
  const res = await request<{ data?: unknown }>('/api/admin/event-checkin', {
    method: 'POST',
    token,
    body: {
      action: 'print-reprint',
      jobId: params.jobId,
      mode: params.mode,
      ...(reason ? { reason } : {}),
      ...(params.printStationId ? { printStationId: params.printStationId } : {}),
    },
  });
  return requireJob(res);
}

/** Manual "Print badge" for an attendee who is already checked in. */
export async function printBadge(token: string, attendeeToken: string, printStationId: string) {
  const res = await request<{ data?: unknown }>('/api/admin/event-checkin', {
    method: 'POST',
    token,
    body: { action: 'print-badge', attendeeToken, printStationId },
  });
  return requireJob(res);
}

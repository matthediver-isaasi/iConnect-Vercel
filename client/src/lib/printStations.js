// Badge Print Stations on the web: API clients, remembered station selection
// and the badge-status wording shown after check-in. Wording and gating match
// the native check-in app (mobile/src/lib/printStation.ts) so staff see the
// same messages on every device. Check-in status is always reported separately.

const CHECKIN_API = '/api/admin/event-checkin';
const ADMIN_API = '/api/print-stations';

async function request(url, { method = 'GET', body } = {}) {
  const response = await fetch(url, {
    method,
    credentials: 'include',
    cache: 'no-store',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.code = payload.code || null;
    throw error;
  }
  return payload;
}

const qs = params => new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString();

/** Check-in device API (events.event-checkin). Print actions never send `token`. */
export const checkinPrintApi = {
  /** Returns { settings, stations } or null when printing is unavailable. */
  async config(eventId, eventType) {
    try {
      const { data } = await request(`${CHECKIN_API}?${qs({ action: 'print-stations', eventId, eventType })}`);
      return normalizeStationConfig(data);
    } catch (error) {
      if (error.status === 404 || error.status === 400 || error.code === 'NOT_INSTALLED') return null;
      throw error;
    }
  },
  async resolveStationQr(code) {
    const { data } = await request(`${CHECKIN_API}?${qs({ action: 'print-station-qr', code })}`);
    return normalizeStationQr(data);
  },
  async job(jobId) {
    const { data } = await request(`${CHECKIN_API}?${qs({ action: 'print-job', jobId })}`);
    return normalizePrintJob(data);
  },
  async retry(jobId, printStationId) {
    const { data } = await request(CHECKIN_API, { method: 'POST', body: { action: 'print-retry', jobId, printStationId: printStationId || undefined } });
    return normalizePrintJob(data);
  },
  async reprint(jobId, { mode, reason, printStationId }) {
    const { data } = await request(CHECKIN_API, {
      method: 'POST', body: { action: 'print-reprint', jobId, mode, reason: reason || undefined, printStationId: printStationId || undefined },
    });
    return normalizePrintJob(data);
  },
  /** Short-lived live-update session for one event (503 REALTIME_UNAVAILABLE when not configured). */
  realtimeToken: (eventType, eventId) =>
    request(`${CHECKIN_API}?${qs({ action: 'print-realtime-token', eventType, eventId })}`).then(r => r.data),
  async printBadge(attendeeToken, printStationId) {
    const { data } = await request(CHECKIN_API, { method: 'POST', body: { action: 'print-badge', attendeeToken, printStationId } });
    return normalizePrintJob(data);
  },
};

/** Admin API (events.print-stations). */
export const printStationsAdminApi = {
  events: () => request(`${ADMIN_API}?action=events`).then(r => r.data.events),
  stations: (eventType, eventId) => request(`${ADMIN_API}?${qs({ action: 'stations', eventType, eventId })}`).then(r => r.data.stations),
  hubs: () => request(`${ADMIN_API}?action=hubs`).then(r => r.data.hubs),
  realtimeToken: (eventType, eventId) => request(`${ADMIN_API}?${qs({ action: 'realtime-token', eventType, eventId })}`).then(r => r.data),
  pairingLookup: code => request(`${ADMIN_API}?${qs({ action: 'pairing-lookup', code })}`).then(r => r.data.hub),
  settings: (eventType, eventId) => request(`${ADMIN_API}?${qs({ action: 'settings', eventType, eventId })}`).then(r => r.data.settings),
  queue: (eventType, eventId, { status, stationId, before, limit } = {}) =>
    request(`${ADMIN_API}?${qs({ action: 'queue', eventType, eventId, status, stationId, before, limit })}`).then(r => r.data),
  job: id => request(`${ADMIN_API}?${qs({ action: 'job', id })}`).then(r => r.data),
  report: (eventType, eventId) => request(`${ADMIN_API}?${qs({ action: 'report', eventType, eventId })}`).then(r => r.data.report),
  post: (action, body) => request(`${ADMIN_API}?action=${encodeURIComponent(action)}`, { method: 'POST', body: { ...body, action } }).then(r => r.data),
};

// ---------------------------------------------------------------------------
// QR codes
// ---------------------------------------------------------------------------

export const STATION_CODE_RE = /^[A-Za-z0-9_-]{4,128}$/;

/** Desk QR URL. It identifies the station only; normal sign-in still applies. */
export function stationQrUrl(code, origin = window.location.origin) {
  return `${origin}/EventCheckIn?station=${encodeURIComponent(code)}`;
}

// ---------------------------------------------------------------------------
// Remembered station (per tenant + event; device and session)
// ---------------------------------------------------------------------------

const memoryKey = (tenantId, eventType, eventId) => `iconn.printStation:${tenantId || 'tenant'}:${eventType}:${eventId}`;

function storages() {
  const out = [];
  try { if (window.sessionStorage) out.push(window.sessionStorage); } catch { /* unavailable */ }
  try { if (window.localStorage) out.push(window.localStorage); } catch { /* unavailable */ }
  return out;
}

/** Session choice wins over the device default so two tabs can use two desks. */
export function readRememberedStation(tenantId, eventType, eventId) {
  const key = memoryKey(tenantId, eventType, eventId);
  for (const store of storages()) {
    try {
      const raw = store.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.id === 'string') return parsed;
    } catch { /* ignore corrupt entries */ }
  }
  return null;
}

export function rememberStation(tenantId, eventType, eventId, station) {
  const key = memoryKey(tenantId, eventType, eventId);
  for (const store of storages()) {
    try {
      if (station) store.setItem(key, JSON.stringify({ id: station.id, name: station.name || null }));
      else store.removeItem(key);
    } catch { /* storage full or blocked */ }
  }
}

/** Last event this device checked people in for (used by the set-up screen). */
const LAST_EVENT_KEY = 'iconn.checkinEvent';
export function readLastCheckinEvent(tenantId) {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(`${LAST_EVENT_KEY}:${tenantId || 'tenant'}`) || 'null');
    return parsed && parsed.eventId ? parsed : null;
  } catch { return null; }
}
export function rememberLastCheckinEvent(tenantId, eventType, eventId, title) {
  try {
    window.localStorage.setItem(`${LAST_EVENT_KEY}:${tenantId || 'tenant'}`, JSON.stringify({ eventType, eventId, title: title || null }));
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Normalisation (never trust shape)
// ---------------------------------------------------------------------------

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function normalizeHubStatus(v) {
  const s = (str(v) || '').toLowerCase();
  return s === 'online' || s === 'degraded' || s === 'offline' ? s : 'unknown';
}

export function normalizeStation(raw) {
  if (!isObj(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  return {
    id,
    name: str(raw.name) || 'Print Station',
    description: str(raw.description),
    enabled: raw.enabled !== false,
    isDemo: raw.isDemo === true,
    hubStatus: normalizeHubStatus(raw.hubStatus),
    hubLastSeenAt: str(raw.hubLastSeenAt),
    printerStatus: str(raw.printerStatus),
    printerStatusLabel: str(raw.printerStatusLabel),
    queueCount: num(raw.queueCount),
    templateName: str(raw.templateName),
    credentialActive: typeof raw.credentialActive === 'boolean' ? raw.credentialActive : null,
  };
}

/** The station's Print Hub access was revoked, so badges sent there cannot print. */
export const stationHubRevoked = station => station?.credentialActive === false;

export function normalizeStationConfig(raw) {
  if (!isObj(raw) || !isObj(raw.badgePrinting)) return null;
  const s = raw.badgePrinting;
  return {
    settings: {
      enabled: s.enabled === true,
      trigger: s.trigger === 'manual' ? 'manual' : 'automatic',
      requireStation: s.requireStation === true,
      allowReprints: s.allowReprints === true,
      defaultCopies: Math.max(1, Math.floor(num(s.defaultCopies) ?? 1)),
    },
    stations: (Array.isArray(raw.stations) ? raw.stations : []).map(normalizeStation).filter(st => st && st.enabled),
  };
}

export function normalizePrintJob(raw) {
  if (!isObj(raw)) return null;
  const id = str(raw.id);
  const status = str(raw.status);
  if (!id || !status) return null;
  return {
    id,
    status: status.toUpperCase(),
    stationId: str(raw.stationId),
    stationName: str(raw.stationName),
    isReprint: raw.isReprint === true,
    lastErrorMessage: str(raw.lastErrorMessage),
    updatedAt: str(raw.updatedAt),
  };
}

const OUTCOMES = ['job_created', 'existing_job', 'disabled', 'no_station', 'not_eligible', 'manual', 'demo', 'error'];

export function normalizeCheckinPrint(raw) {
  if (!isObj(raw)) return null;
  const job = normalizePrintJob(raw.job);
  const declared = str(raw.outcome);
  const outcome = declared && OUTCOMES.includes(declared) ? declared : job ? 'job_created' : null;
  if (!outcome) return null;
  return { outcome, job, message: str(raw.message) };
}

export function normalizeStationQr(raw) {
  if (!isObj(raw)) return null;
  const station = normalizeStation(raw.station);
  const eventId = str(raw.eventId);
  if (!station || !eventId) return null;
  const eventType = raw.eventType === 'simple' || raw.eventType === 'complex' ? raw.eventType : null;
  return { station, eventId, eventType, eventTitle: str(raw.eventTitle) };
}

// ---------------------------------------------------------------------------
// Status wording
// ---------------------------------------------------------------------------

const PENDING = new Set(['CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING']);

export const isJobPending = job => !!job && PENDING.has(job.status);

export const JOB_STATUS_LABELS = {
  CREATED: 'Created', QUEUED: 'Queued', DISPATCHED: 'Sent to hub', RECEIVED_BY_HUB: 'Received by hub', PRINTING: 'Printing',
  PRINTED: 'Printed', RETRY_WAITING: 'Retrying', FAILED: 'Failed', CANCELLED: 'Cancelled',
};
export const jobStatusLabel = status => JOB_STATUS_LABELS[status] || status || 'Unknown';

export function hubStatusLabel(status) {
  return { online: 'Online', degraded: 'Degraded', offline: 'Offline' }[status] || 'Unknown';
}

export function printerLabel(station) {
  if (station?.printerStatusLabel) return station.printerStatusLabel;
  if (!station?.printerStatus) return 'Unknown';
  const s = station.printerStatus.replace(/[_-]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/** 'ok' | 'warning' | 'danger' — drives how prominently a station is shown. */
export function stationTone(station) {
  if (station?.isDemo) return 'ok';
  if (!station) return 'warning';
  if (stationHubRevoked(station) || station.hubStatus === 'offline') return 'danger';
  if (station.hubStatus === 'degraded' || station.hubStatus === 'unknown') return 'warning';
  const printer = (station.printerStatus || '').toLowerCase();
  if (!printer || ['ready', 'idle', 'printing', 'busy'].includes(printer)) return 'ok';
  if (['offline', 'error', 'out_of_media', 'not_connected'].includes(printer)) return 'danger';
  return 'warning';
}

export function relativeTime(value, now = Date.now()) {
  if (!value) return 'never';
  const t = new Date(value).getTime();
  if (!Number.isFinite(t)) return 'never';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'} ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

const ATTENTION_DETAIL = 'The attendee is successfully checked in but their badge has not yet printed.';

function view(tone, title, extra = {}) {
  return { tone, title, detail: null, pending: false, canRetry: false, canReprint: false, canPrintNow: false, canChooseStation: false, ...extra };
}

/**
 * Badge panel for the current attendee, or null when printing is off.
 * `print` is the outcome of the mark request; `job` the latest known job.
 */
export function describeBadge({ settings, print, job, station, checkedIn }) {
  if (!settings || !settings.enabled) return null;
  if (print?.outcome === 'disabled') return null;
  if (station?.isDemo || print?.outcome === 'demo') return view('info', 'Demo — nothing will print', {
    detail: 'Preview-only station. No print job is created.', canChooseStation: true,
  });
  const reprint = settings.allowReprints;
  const stationName = job?.stationName || station?.name || null;
  const at = stationName ? ` — ${stationName}` : '';

  if (job) {
    switch (job.status) {
      case 'PRINTED':
        return view('success', `Badge printed${at}`, { canReprint: reprint });
      case 'PRINTING':
        return view('info', `Badge printing${at}`, { pending: true });
      case 'RETRY_WAITING':
        return view('warning', 'Badge queued — retrying', { pending: true, detail: job.lastErrorMessage, canChooseStation: true });
      case 'CREATED':
      case 'QUEUED':
      case 'DISPATCHED':
      case 'RECEIVED_BY_HUB': {
        const sameStation = !station || !job.stationId || job.stationId === station.id;
        if (sameStation && stationHubRevoked(station)) {
          return view('danger', 'Badge queued — this Print Station cannot print', {
            pending: true, detail: 'Its Print Hub access was revoked. Choose another Print Station.', canChooseStation: true,
          });
        }
        if (sameStation && station?.hubStatus === 'offline') {
          return view('warning', 'Badge queued — printer temporarily unavailable', { pending: true, canChooseStation: true });
        }
        const busy = sameStation && !!station && ((station.queueCount ?? 0) > 0 || (station.printerStatus || '').toLowerCase() === 'busy');
        return view('info', busy ? 'Badge queued — printer currently busy' : `Badge queued${at}`, { pending: true });
      }
      case 'FAILED':
        return view('danger', 'Badge needs attention', {
          detail: [ATTENTION_DETAIL, job.lastErrorMessage].filter(Boolean).join(' '),
          canRetry: true, canReprint: reprint, canChooseStation: true,
        });
      case 'CANCELLED':
        return view('muted', 'Badge print cancelled', { canReprint: reprint, canChooseStation: true });
      default:
        return view('muted', `Badge status: ${job.status}`, { canReprint: reprint });
    }
  }

  switch (print?.outcome) {
    case 'no_station':
      return view('warning', 'Badge not printed — no Print Station selected', {
        detail: 'Choose a Print Station, then print the badge.', canPrintNow: checkedIn && !!station, canChooseStation: true,
      });
    case 'not_eligible':
      return view('muted', 'No badge for this attendee');
    case 'error':
      return view('danger', 'Badge needs attention', {
        detail: ['The attendee is successfully checked in but the badge could not be queued.', print.message].filter(Boolean).join(' '),
        canPrintNow: checkedIn && !!station, canChooseStation: true,
      });
    case 'manual':
      return view('info', 'Badge not printed yet', {
        detail: station ? `Select Print Badge to send it to ${station.name}.` : 'Choose a Print Station to print.',
        canPrintNow: checkedIn && !!station, canChooseStation: !station,
      });
    default:
      break;
  }
  if (!checkedIn) return null;
  if (settings.trigger === 'manual') {
    return view('info', 'Badge not printed yet', {
      detail: station ? null : 'Choose a Print Station to print.', canPrintNow: !!station, canChooseStation: !station,
    });
  }
  return view('muted', 'No badge job recorded', { canPrintNow: !!station, canChooseStation: !station });
}

/** Whether an attendee may be checked in right now ('ok' | 'loading' | 'settings_unknown' | 'station_required'). */
export function checkinGate({ state, config, station }) {
  if (state === 'loading') return 'loading';
  if (state === 'error') return 'settings_unknown';
  if (!config || !config.settings.enabled) return 'ok';
  if (config.settings.requireStation && !(station && config.stations.some(s => s.id === station.id))) return 'station_required';
  return 'ok';
}

export const BADGE_TONE_CLASSES = {
  success: 'border-green-300 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-950/40 dark:text-green-100',
  info: 'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-100',
  warning: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100',
  danger: 'border-red-400 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100',
  muted: 'border-border bg-muted/50 text-foreground',
};

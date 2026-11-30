// Pure badge-printing helpers: QR classification, defensive normalisation of
// server payloads and the separate badge-status wording shown after check-in.
// No React Native / runtime imports so Node's test runner can load this file
// directly (see mobile/tests/print-station.test.mjs). Type-only imports only.
import type {
  BadgePrintingSettings,
  CheckinPrintOutcome,
  CheckinPrintResult,
  HubStatus,
  PrintJob,
  PrintStation,
  PrintStationConfig,
  StationQrResolution,
} from '../types';

// ---------------------------------------------------------------------------
// QR classification
// ---------------------------------------------------------------------------

export type ScanClassification =
  | { kind: 'attendee'; token: string }
  | { kind: 'station'; code: string }
  | { kind: 'invalid' };

/** Prefix for a bare (non-URL) desk QR payload, e.g. `iconn-station:DESK-A1`. */
export const STATION_QR_PREFIX = 'iconn-station:';
const STATION_CODE_RE = /^[A-Za-z0-9_-]{4,128}$/;

function decode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' ')).trim();
  } catch {
    return value.trim();
  }
}

function readQuery(value: string): Map<string, string> | null {
  const queryIndex = value.indexOf('?');
  if (queryIndex === -1) return null;
  const query = value.slice(queryIndex + 1).split('#')[0];
  const params = new Map<string, string>();
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq === -1 ? pair : pair.slice(0, eq);
    const raw = eq === -1 ? '' : pair.slice(eq + 1);
    // First occurrence wins, matching the previous token parser.
    if (!params.has(key)) params.set(key, decode(raw));
  }
  return params;
}

function station(code: string): ScanClassification {
  return STATION_CODE_RE.test(code) ? { kind: 'station', code } : { kind: 'invalid' };
}

/**
 * Distinguishes desk Print Station QR codes from attendee check-in QR codes.
 *
 * - Attendee: `https://host/EventCheckIn?token=<token>` or a bare token.
 * - Station:  `https://host/EventCheckIn?station=<code>` or `iconn-station:<code>`.
 *
 * A payload carrying both `token` and `station` is rejected rather than
 * guessed, so a station code can never be submitted as an attendee check-in.
 */
export function classifyScan(scanned: string): ScanClassification {
  const value = (scanned || '').trim();
  if (!value) return { kind: 'invalid' };

  if (value.toLowerCase().startsWith(STATION_QR_PREFIX)) {
    return station(decode(value.slice(STATION_QR_PREFIX.length)));
  }

  const params = readQuery(value);
  if (params) {
    const stationCode = params.get('station') || '';
    const token = params.get('token') || '';
    if (stationCode && token) return { kind: 'invalid' };
    if (stationCode) return station(stationCode);
    if (token) return { kind: 'attendee', token };
  }

  // Bare token: no whitespace, no URL scheme (unchanged from the original parser).
  if (!/\s/.test(value) && !/^https?:\/\//i.test(value) && !params) {
    return { kind: 'attendee', token: value };
  }
  return { kind: 'invalid' };
}

// ---------------------------------------------------------------------------
// Normalisation of server payloads (never trust shape; old servers differ)
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function normalizeHubStatus(v: unknown): HubStatus {
  const s = (str(v) || '').toLowerCase();
  return s === 'online' || s === 'degraded' || s === 'offline' ? s : 'unknown';
}

export function normalizeStation(raw: unknown): PrintStation | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  return {
    id,
    name: str(raw.name) || 'Print Station',
    description: str(raw.description),
    enabled: raw.enabled !== false,
    hubStatus: normalizeHubStatus(raw.hubStatus),
    hubLastSeenAt: str(raw.hubLastSeenAt),
    printerStatus: str(raw.printerStatus),
    printerStatusLabel: str(raw.printerStatusLabel),
    queueCount: num(raw.queueCount),
    templateName: str(raw.templateName),
  };
}

/**
 * Returns null when the response does not describe badge printing at all
 * (older servers answer the same URL with the attendance dashboard), so the
 * caller treats printing as unavailable instead of guessing.
 */
export function normalizeStationConfig(raw: unknown): PrintStationConfig | null {
  if (!isObj(raw) || !isObj(raw.badgePrinting)) return null;
  const s = raw.badgePrinting;
  const settings: BadgePrintingSettings = {
    enabled: s.enabled === true,
    trigger: s.trigger === 'manual' ? 'manual' : 'automatic',
    requireStation: s.requireStation === true,
    allowReprints: s.allowReprints === true,
    defaultCopies: Math.max(1, Math.floor(num(s.defaultCopies) ?? 1)),
  };
  const stations = (Array.isArray(raw.stations) ? raw.stations : [])
    .map(normalizeStation)
    .filter((st): st is PrintStation => !!st && st.enabled);
  return { settings, stations };
}

export function normalizePrintJob(raw: unknown): PrintJob | null {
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

const OUTCOMES: CheckinPrintOutcome[] = [
  'job_created', 'existing_job', 'disabled', 'no_station', 'not_eligible', 'manual', 'error',
];

/** Null means the server did not report printing for this check-in. */
export function normalizeCheckinPrint(raw: unknown): CheckinPrintResult | null {
  if (!isObj(raw)) return null;
  const job = normalizePrintJob(raw.job);
  const declared = str(raw.outcome) as CheckinPrintOutcome | null;
  const outcome: CheckinPrintOutcome | null =
    declared && OUTCOMES.includes(declared) ? declared : job ? 'job_created' : null;
  if (!outcome) return null;
  return { outcome, job, message: str(raw.message) };
}

export function normalizeStationQr(raw: unknown): StationQrResolution | null {
  if (!isObj(raw)) return null;
  const st = normalizeStation(raw.station);
  const eventId = str(raw.eventId);
  if (!st || !eventId) return null;
  const eventType = raw.eventType === 'simple' || raw.eventType === 'complex' ? raw.eventType : null;
  return { station: st, eventId, eventType, eventTitle: str(raw.eventTitle) };
}

// ---------------------------------------------------------------------------
// Status wording
// ---------------------------------------------------------------------------

const PENDING = new Set(['CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING']);
const TERMINAL = new Set(['PRINTED', 'FAILED', 'CANCELLED']);

/** True while a job may still change; drives status polling. */
export function isJobPending(job: PrintJob | null | undefined): boolean {
  return !!job && PENDING.has(job.status);
}

export function isJobTerminal(job: PrintJob | null | undefined): boolean {
  return !!job && TERMINAL.has(job.status);
}

export function hubStatusLabel(status: HubStatus): string {
  switch (status) {
    case 'online': return 'Online';
    case 'degraded': return 'Degraded';
    case 'offline': return 'Offline';
    default: return 'Unknown';
  }
}

export function printerStatusLabel(st: Pick<PrintStation, 'printerStatus' | 'printerStatusLabel'>): string {
  if (st.printerStatusLabel) return st.printerStatusLabel;
  if (!st.printerStatus) return 'Unknown';
  const s = st.printerStatus.replace(/[_-]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/** Whether a station looks healthy enough to print right now. */
export function stationTone(st: PrintStation): 'ok' | 'warning' | 'danger' {
  if (st.hubStatus === 'offline') return 'danger';
  const printer = (st.printerStatus || '').toLowerCase();
  if (st.hubStatus === 'degraded' || st.hubStatus === 'unknown') return 'warning';
  if (!printer || printer === 'ready' || printer === 'idle' || printer === 'printing' || printer === 'busy') return 'ok';
  return 'warning';
}

export type BadgeTone = 'success' | 'info' | 'warning' | 'danger' | 'muted';

export interface BadgeView {
  tone: BadgeTone;
  title: string;
  detail?: string | null;
  pending: boolean;
  canRetry: boolean;
  canReprint: boolean;
  canPrintNow: boolean;
  canChooseStation: boolean;
}

export interface DescribeBadgeInput {
  settings: BadgePrintingSettings | null;
  print: CheckinPrintResult | null;
  job: PrintJob | null;
  /** Currently selected station (used for wording when the job is queued). */
  station: PrintStation | null;
  checkedIn: boolean;
}

const ATTENTION_DETAIL =
  'The attendee is successfully checked in but their badge has not yet printed.';

function base(tone: BadgeTone, title: string, extra: Partial<BadgeView> = {}): BadgeView {
  return {
    tone, title, detail: null, pending: false,
    canRetry: false, canReprint: false, canPrintNow: false, canChooseStation: false,
    ...extra,
  };
}

/**
 * Maps check-in print outcome + job status to the badge panel. Returns null
 * when no badge panel should be shown (printing unavailable or disabled).
 * The check-in result is always reported separately by the caller.
 */
export function describeBadge(input: DescribeBadgeInput): BadgeView | null {
  const { settings, print, job, station: st, checkedIn } = input;
  if (!settings || !settings.enabled) return null;
  if (print?.outcome === 'disabled') return null;
  const reprint = settings.allowReprints;
  const stationName = job?.stationName || st?.name || null;
  const at = stationName ? ` — ${stationName}` : '';

  if (job) {
    switch (job.status) {
      case 'PRINTED':
        return base('success', `Badge printed${at}`, { canReprint: reprint });
      case 'PRINTING':
        return base('info', `Badge printing${at}`, { pending: true });
      case 'RETRY_WAITING':
        return base('warning', 'Badge queued — retrying', {
          pending: true, detail: job.lastErrorMessage, canChooseStation: true,
        });
      case 'CREATED':
      case 'QUEUED':
      case 'DISPATCHED':
      case 'RECEIVED_BY_HUB': {
        const sameStation = !st || !job.stationId || job.stationId === st.id;
        if (sameStation && st?.hubStatus === 'offline') {
          return base('warning', 'Badge queued — printer temporarily unavailable', {
            pending: true, canChooseStation: true,
          });
        }
        const busy = sameStation && !!st && ((st.queueCount ?? 0) > 0 || (st.printerStatus || '').toLowerCase() === 'busy');
        return base('info', busy ? 'Badge queued — printer currently busy' : `Badge queued${at}`, { pending: true });
      }
      case 'FAILED':
        return base('danger', 'Badge needs attention', {
          detail: [ATTENTION_DETAIL, job.lastErrorMessage].filter(Boolean).join(' '),
          canRetry: true, canReprint: reprint, canChooseStation: true,
        });
      case 'CANCELLED':
        return base('muted', 'Badge print cancelled', { canReprint: reprint, canChooseStation: true });
      default:
        return base('muted', `Badge status: ${job.status}`, { canReprint: reprint });
    }
  }

  const manual = settings.trigger === 'manual';
  switch (print?.outcome) {
    case 'no_station':
      return base('warning', 'Badge not printed — no Print Station selected', {
        detail: 'Choose a Print Station, then print the badge.',
        canPrintNow: checkedIn && !!st, canChooseStation: true,
      });
    case 'not_eligible':
      return base('muted', 'No badge for this attendee');
    case 'error':
      return base('danger', 'Badge needs attention', {
        detail: [
          'The attendee is successfully checked in but the badge could not be queued.',
          print.message,
        ].filter(Boolean).join(' '),
        canPrintNow: checkedIn && !!st, canChooseStation: true,
      });
    case 'manual':
      return base('info', 'Badge not printed yet', {
        detail: st ? `Tap Print badge to send it to ${st.name}.` : 'Choose a Print Station to print.',
        canPrintNow: checkedIn && !!st, canChooseStation: !st,
      });
    default:
      break;
  }

  // No job and no explicit outcome (e.g. resolved but not yet marked).
  if (!checkedIn) return null;
  if (manual) {
    return base('info', 'Badge not printed yet', {
      detail: st ? null : 'Choose a Print Station to print.',
      canPrintNow: !!st, canChooseStation: !st,
    });
  }
  return base('muted', 'No badge job recorded', {
    canPrintNow: !!st, canChooseStation: !st,
  });
}

/** Check-in headline shown above (and separate from) the badge panel. */
export function checkinHeadline(name: string, justMarked: boolean): string {
  return justMarked ? `${name} checked in.` : `${name} is already checked in.`;
}

// ---------------------------------------------------------------------------
// Check-in gating and scan scoping (pure so they can be unit tested)
// ---------------------------------------------------------------------------

/**
 * `ready` = printing settings confirmed (config may be null = confirmed
 * unavailable/disabled). `error` = never loaded successfully, so whether a
 * station is required is UNKNOWN and must not be treated as "no printing".
 */
export type PrintConfigState = 'loading' | 'error' | 'ready';

export type CheckinGate = 'ok' | 'loading' | 'settings_unknown' | 'station_required';

/** Whether an attendee may be checked in right now. Re-evaluate before marking. */
export function checkinGate(input: {
  state: PrintConfigState;
  config: PrintStationConfig | null;
  station: PrintStation | null;
}): CheckinGate {
  if (input.state === 'loading') return 'loading';
  if (input.state === 'error') return 'settings_unknown';
  if (!input.config) return 'ok';
  if (input.config.settings.requireStation) {
    const current = input.station && input.config.stations.some((s) => s.id === input.station!.id);
    if (!current) return 'station_required';
  }
  return 'ok';
}

/**
 * Monotonic scan generation. Async results (mark, print, retry, reprint) are
 * applied only if the generation they started in is still current, so a late
 * response for attendee A can never be shown on attendee B's result.
 */
export function createScanGeneration() {
  let generation = 0;
  return {
    current: () => generation,
    next: () => ++generation,
    isCurrent: (g: number) => g === generation,
  };
}

import {
  MOBILE_JOB_BOARD_ERROR_CODES,
  mobileJobBoardError,
  mobileJobBoardUnavailable,
} from './mobileJobBoardAccess.js';

export const ALLOWED_JOB_BOARD_SORTS = Object.freeze([
  'posted-newest',
  'posted-oldest',
  'closing-soonest',
  'closing-latest',
]);

export const DEFAULT_JOB_TYPES = Object.freeze([
  'Full-time',
  'Part-time',
  'Contract',
  'Temporary',
  'Internship',
]);

export const DEFAULT_JOB_HOURS = Object.freeze([
  'Full-time',
  'Part-time',
  'Flexible',
]);

const DEFAULT_PAGE_SIZE = 12;
const MAX_PAGE_SIZE = 50;
const JOBS_PAGE_BATCH_SIZE = 500;
const CLOSING_SOON_DAYS = 7;
const EXCERPT_MAX_LENGTH = 200;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const JOB_COLUMNS = [
  'id',
  'title',
  'description',
  'company_name',
  'company_logo_url',
  'location',
  'salary_range',
  'job_type',
  'hours',
  'application_method',
  'application_value',
  'contact_email',
  'status',
  'closing_date',
  'expiry_date',
  'featured',
  'created_date',
  'external_source',
  'external_url',
  'source_attribution',
  'attachment_urls',
  'attachment_names',
].join(',');

function viewerScope(viewer) {
  return {
    tenantId: viewer.tenantId,
    userId: viewer.userId,
  };
}

function parsePositiveInt(raw, fallback, max) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return max ? Math.min(parsed, max) : parsed;
}

function parseFilterList(raw) {
  if (raw === undefined || raw === null || raw === '') return [];
  const items = Array.isArray(raw) ? raw : [raw];
  const result = [];
  const seen = new Set();
  for (const item of items) {
    if (typeof item !== 'string') continue;
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (!trimmed || trimmed.toLowerCase() === 'all') continue;
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        result.push(trimmed);
      }
    }
  }
  return result;
}

function isSafeExternalUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function safeExternalUrl(raw) {
  if (!isSafeExternalUrl(raw)) return null;
  return raw.trim();
}

function stripHtmlToPlainText(html) {
  if (typeof html !== 'string' || !html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function buildExcerpt(plainText) {
  if (!plainText) return '';
  if (plainText.length <= EXCERPT_MAX_LENGTH) return plainText;
  return `${plainText.slice(0, EXCERPT_MAX_LENGTH).trimEnd()}…`;
}

/**
 * Parse a job closing_date as a UTC midnight calendar date (matching web `parseJobClosingDate`).
 */
export function parseClosingDateUtc(value) {
  if (!value) return null;
  const datePart = String(value).split('T')[0];
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (match) {
    const [, y, m, d] = match;
    return Date.UTC(Number(y), Number(m) - 1, Number(d));
  }
  const fallback = new Date(value);
  if (Number.isNaN(fallback.getTime())) return null;
  return Date.UTC(fallback.getUTCFullYear(), fallback.getUTCMonth(), fallback.getUTCDate());
}

function startOfUtcToday(now) {
  const date = now instanceof Date ? now : new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function computeClosingState(closingDate, todayUtc) {
  if (!closingDate) {
    return { isExpired: false, daysUntilClosing: null, closingSoon: false, closingUtc: null };
  }
  const closingUtc = parseClosingDateUtc(closingDate);
  if (closingUtc === null) {
    return { isExpired: true, daysUntilClosing: null, closingSoon: false, closingUtc: null };
  }
  const daysUntilClosing = Math.floor((closingUtc - todayUtc) / MS_PER_DAY);
  return {
    isExpired: daysUntilClosing < 0,
    daysUntilClosing,
    closingSoon: daysUntilClosing >= 0 && daysUntilClosing <= CLOSING_SOON_DAYS,
    closingUtc,
  };
}

function isActiveAndOpenJob(job, todayUtc) {
  if (!job || job.status !== 'active') return false;
  return !computeClosingState(job.closing_date, todayUtc).isExpired;
}

function parseJsonStringArray(raw, fallback) {
  if (typeof raw !== 'string' || !raw.trim()) return [...fallback];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...fallback];
    const cleaned = parsed
      .filter((item) => typeof item === 'string' && item.trim())
      .map((item) => item.trim());
    return cleaned.length > 0 ? cleaned : [...fallback];
  } catch {
    return [...fallback];
  }
}

async function readJobBoardSettings(db, tenantId) {
  const { data, error } = await db
    .from('system_settings')
    .select('setting_key,setting_value')
    .eq('tenant_id', tenantId)
    .in('setting_key', ['job_types', 'job_hours']);
  if (error) throw mobileJobBoardUnavailable(error);
  const byKey = new Map((data || []).map((row) => [row.setting_key, row.setting_value]));
  return {
    availableJobTypes: parseJsonStringArray(byKey.get('job_types'), DEFAULT_JOB_TYPES),
    availableHours: parseJsonStringArray(byKey.get('job_hours'), DEFAULT_JOB_HOURS),
  };
}

async function fetchAllActiveTenantJobs(db, tenantId) {
  const all = [];
  let offset = 0;
  while (true) {
    const { data, error } = await db
      .from('job_posting')
      .select(JOB_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('status', 'active')
      .order('created_date', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + JOBS_PAGE_BATCH_SIZE - 1);
    if (error) throw mobileJobBoardUnavailable(error);
    const batch = data || [];
    all.push(...batch);
    if (batch.length < JOBS_PAGE_BATCH_SIZE) break;
    offset += JOBS_PAGE_BATCH_SIZE;
  }
  return all;
}

function serializeAttachments(job) {
  const urls = Array.isArray(job.attachment_urls) ? job.attachment_urls : [];
  const names = Array.isArray(job.attachment_names) ? job.attachment_names : [];
  const attachments = [];
  for (let i = 0; i < urls.length; i += 1) {
    const url = safeExternalUrl(urls[i]);
    if (!url) continue;
    const rawName = typeof names[i] === 'string' && names[i].trim() ? names[i].trim() : `Document ${i + 1}`;
    attachments.push({ name: rawName, url });
  }
  return attachments;
}

function serializeJobSummary(job, todayUtc) {
  const closing = computeClosingState(job.closing_date, todayUtc);
  const descriptionText = stripHtmlToPlainText(job.description || '');
  return {
    id: job.id,
    title: job.title || '',
    companyName: job.company_name || '',
    companyLogoUrl: safeExternalUrl(job.company_logo_url),
    location: job.location || '',
    salaryRange: job.salary_range || null,
    jobType: job.job_type || null,
    hours: job.hours || null,
    featured: job.featured === true,
    createdDate: job.created_date || null,
    closingDate: job.closing_date || null,
    daysUntilClosing: closing.daysUntilClosing,
    closingSoon: closing.closingSoon,
    excerpt: buildExcerpt(descriptionText),
    externalSource: job.external_source || null,
    sourceAttribution: job.source_attribution || null,
  };
}

function serializeJobDetail(job, todayUtc, { shareBaseUrl = null } = {}) {
  const summary = serializeJobSummary(job, todayUtc);
  const descriptionText = stripHtmlToPlainText(job.description || '');
  const method = typeof job.application_method === 'string'
    ? job.application_method.trim().toLowerCase()
    : null;
  const rawApplicationValue = typeof job.application_value === 'string'
    ? job.application_value.trim()
    : '';
  const applicationEmail = method === 'email' && rawApplicationValue ? rawApplicationValue : null;
  const applicationUrl = method !== 'email' ? safeExternalUrl(rawApplicationValue) : null;
  const shareUrl = shareBaseUrl && job.id
    ? `${shareBaseUrl.replace(/\/+$/, '')}/JobDetails?id=${encodeURIComponent(String(job.id))}`
    : null;

  return {
    ...summary,
    descriptionHtml: typeof job.description === 'string' ? job.description : '',
    descriptionText,
    applicationMethod: method || (applicationUrl ? 'url' : null),
    applicationUrl,
    applicationEmail,
    contactEmail: typeof job.contact_email === 'string' && job.contact_email.trim()
      ? job.contact_email.trim()
      : null,
    externalUrl: safeExternalUrl(job.external_url),
    attachments: serializeAttachments(job),
    shareUrl,
  };
}

function compareJobs(a, b, sort) {
  if (a.featured && !b.featured) return -1;
  if (!a.featured && b.featured) return 1;

  const aCreated = Date.parse(a.created_date || '') || 0;
  const bCreated = Date.parse(b.created_date || '') || 0;

  switch (sort) {
    case 'posted-oldest':
      return (aCreated - bCreated) || String(a.id).localeCompare(String(b.id));
    case 'closing-soonest': {
      const aClose = parseClosingDateUtc(a.closing_date);
      const bClose = parseClosingDateUtc(b.closing_date);
      if (aClose === null && bClose === null) {
        return (bCreated - aCreated) || String(a.id).localeCompare(String(b.id));
      }
      if (aClose === null) return 1;
      if (bClose === null) return -1;
      return (aClose - bClose) || (bCreated - aCreated) || String(a.id).localeCompare(String(b.id));
    }
    case 'closing-latest': {
      const aClose = parseClosingDateUtc(a.closing_date);
      const bClose = parseClosingDateUtc(b.closing_date);
      if (aClose === null && bClose === null) {
        return (bCreated - aCreated) || String(a.id).localeCompare(String(b.id));
      }
      if (aClose === null) return 1;
      if (bClose === null) return -1;
      return (bClose - aClose) || (bCreated - aCreated) || String(a.id).localeCompare(String(b.id));
    }
    case 'posted-newest':
    default:
      return (bCreated - aCreated) || String(a.id).localeCompare(String(b.id));
  }
}

export function getMobileJobBoardCapabilities(viewer) {
  return {
    scope: viewerScope(viewer),
    jobBoardV1: true,
    readOnly: true,
    features: {
      search: true,
      locationFilter: true,
      jobTypeFilter: true,
      hoursFilter: true,
      sort: [...ALLOWED_JOB_BOARD_SORTS],
      pagination: true,
      detailById: true,
      externalApply: true,
      attachments: true,
    },
  };
}

export async function listMobileJobBoard(db, viewer, query = {}, now = new Date()) {
  const sort = typeof query.sort === 'string' && query.sort.trim()
    ? query.sort.trim()
    : 'posted-newest';
  if (!ALLOWED_JOB_BOARD_SORTS.includes(sort)) {
    throw mobileJobBoardError(
      400,
      `Invalid sort. Expected one of: ${ALLOWED_JOB_BOARD_SORTS.join(', ')}`,
      MOBILE_JOB_BOARD_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const page = parsePositiveInt(query.page, 1, null);
  const pageSize = parsePositiveInt(query.pageSize ?? query.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileJobBoardError(
      400,
      'page and pageSize must be positive integers.',
      MOBILE_JOB_BOARD_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const rawSearch = query.q ?? query.search ?? '';
  const search = typeof rawSearch === 'string' ? rawSearch.trim() : '';
  const searchLower = search.toLowerCase();

  const rawLocation = query.location ?? '';
  const location = typeof rawLocation === 'string' ? rawLocation.trim() : '';
  const locationLower = location.toLowerCase();

  const requestedJobTypes = parseFilterList(query.jobType ?? query.jobTypes ?? query.job_type);
  const requestedHours = parseFilterList(query.hours);

  const todayUtc = startOfUtcToday(now);

  const [settings, rows] = await Promise.all([
    readJobBoardSettings(db, viewer.tenantId),
    fetchAllActiveTenantJobs(db, viewer.tenantId),
  ]);

  const openJobs = rows.filter((job) => isActiveAndOpenJob(job, todayUtc));

  const filtered = openJobs.filter((job) => {
    if (searchLower) {
      const title = (job.title || '').toLowerCase();
      const company = (job.company_name || '').toLowerCase();
      const jobLocation = (job.location || '').toLowerCase();
      const desc = stripHtmlToPlainText(job.description || '').toLowerCase();
      if (
        !title.includes(searchLower)
        && !company.includes(searchLower)
        && !jobLocation.includes(searchLower)
        && !desc.includes(searchLower)
      ) {
        return false;
      }
    }

    if (locationLower) {
      const jobLocation = (job.location || '').toLowerCase();
      if (!jobLocation.includes(locationLower)) return false;
    }

    if (requestedJobTypes.length > 0 && !requestedJobTypes.includes(job.job_type || '')) {
      return false;
    }

    if (requestedHours.length > 0 && !requestedHours.includes(job.hours || '')) {
      return false;
    }

    return true;
  });

  filtered.sort((a, b) => compareJobs(a, b, sort));

  const total = filtered.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize;
  const pageItems = filtered.slice(start, start + pageSize).map((job) => serializeJobSummary(job, todayUtc));

  return {
    scope: viewerScope(viewer),
    items: pageItems,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: page < totalPages,
    },
    availableJobTypes: settings.availableJobTypes,
    availableHours: settings.availableHours,
    appliedFilters: {
      q: search,
      location,
      jobTypes: requestedJobTypes,
      hours: requestedHours,
      sort,
    },
  };
}

export async function getMobileJobDetail(db, viewer, query = {}, now = new Date(), {
  resolveShareBaseUrl = null,
} = {}) {
  const id = typeof query.id === 'string' ? query.id.trim() : '';
  if (!id) {
    throw mobileJobBoardError(
      400,
      'id query parameter is required.',
      MOBILE_JOB_BOARD_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const todayUtc = startOfUtcToday(now);

  const { data: job, error } = await db
    .from('job_posting')
    .select(JOB_COLUMNS)
    .eq('tenant_id', viewer.tenantId)
    .eq('id', id)
    .maybeSingle();
  if (error) throw mobileJobBoardUnavailable(error);

  if (!job || !isActiveAndOpenJob(job, todayUtc)) {
    throw mobileJobBoardError(
      404,
      'Job posting not found.',
      MOBILE_JOB_BOARD_ERROR_CODES.NOT_FOUND,
    );
  }

  let shareBaseUrl = null;
  if (typeof resolveShareBaseUrl === 'function') {
    try {
      shareBaseUrl = await resolveShareBaseUrl(viewer.tenantId);
    } catch {
      shareBaseUrl = null;
    }
  }

  return {
    scope: viewerScope(viewer),
    job: serializeJobDetail(job, todayUtc, { shareBaseUrl }),
  };
}

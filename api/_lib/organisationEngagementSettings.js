import { createHash, randomUUID } from 'node:crypto';

export const ORGANISATION_ENGAGEMENT_KEY = 'crm_organisation_engagement';
export const engagementError = (message, status = 503) => Object.assign(new Error(message), { status });

// Small windows deliberately stay below PostgREST's usual server cap.
export async function engagementRows(build, keys = ['id'], maxRows = 50000) {
  const rows = [], seen = new Set();
  for (let offset = 0; ; offset += 500) {
    let query = build();
    for (const key of keys) query = query.order(key);
    const { data, error } = await query.range(offset, offset + 499);
    if (error) throw Object.assign(engagementError('Engagement source could not be loaded'), { code: error.code });
    if (!Array.isArray(data)) throw engagementError('Engagement source returned no verified result');
    for (const row of data) {
      const identity = JSON.stringify(keys.map(key => row[key]));
      if (keys.some(key => row[key] == null) || seen.has(identity)) throw engagementError('Engagement source changed while loading. Retry.');
      seen.add(identity);
      rows.push(row);
    }
    if (rows.length > maxRows) throw engagementError('This source exceeds the safe dashboard read limit; no partial total is shown.');
    if (data.length < 500) return rows;
  }
}

export async function engagementBatches(ids, build, keys = ['id']) {
  const rows = [];
  const unique = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 100) {
    rows.push(...await engagementRows(() => build(unique.slice(i, i + 100)), keys));
    if (rows.length > 50000) throw engagementError('This source exceeds the safe dashboard read limit.');
  }
  return rows;
}

export function validDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && value >= '1900-01-01' && value <= '9998-12-31'
    && Number.isFinite(+new Date(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export function validateDashboardSettings(input) {
  const academicStart = input?.academicStart ?? null;
  if (academicStart !== null && (!/^\d{2}-\d{2}$/.test(academicStart)
    || !validDay(`2025-${academicStart}`))) throw engagementError('Choose an annual start month and day, excluding 29 February.', 400);
  if (!Array.isArray(input?.copClassificationIds) || input.copClassificationIds.length > 100
    || input.copClassificationIds.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    throw engagementError('Choose existing Communities of Practice classifications.', 400);
  }
  return { academicStart, copClassificationIds: [...new Set(input.copClassificationIds)] };
}

async function settingRow(db, tenantId) {
  const { data, error } = await db.from('system_settings').select('id,setting_value')
    .eq('tenant_id', tenantId).eq('setting_key', ORGANISATION_ENGAGEMENT_KEY).limit(2);
  if (error || !Array.isArray(data)) throw engagementError('Unable to load dashboard settings');
  if (data.length > 1) throw engagementError('Duplicate dashboard settings require repair', 409);
  return data[0];
}

export async function loadOrganisationEngagementSettings(db, tenantId) {
  const row = await settingRow(db, tenantId);
  if (!row) return { academicStart: null, copClassificationIds: [], revision: null };
  try {
    const saved = JSON.parse(row.setting_value);
    if (saved.version !== 1 || typeof saved.revision !== 'string') throw new Error();
    return { ...validateDashboardSettings(saved), revision: saved.revision };
  } catch { throw engagementError('Saved dashboard settings are invalid. Administrator repair is required.', 409); }
}

export async function saveOrganisationEngagementSettings(db, tenantId, input) {
  const value = validateDashboardSettings(input);
  const classifications = await engagementBatches(value.copClassificationIds, ids => db.from('member_group_classification')
    .select('id').eq('tenant_id', tenantId).in('id', ids));
  if (classifications.length !== value.copClassificationIds.length) throw engagementError('A selected classification is no longer available.', 400);
  const row = await settingRow(db, tenantId);
  const current = await loadOrganisationEngagementSettings(db, tenantId);
  if ((input.revision ?? null) !== current.revision) throw engagementError('Settings changed. Reload before saving.', 409);
  const setting_value = JSON.stringify({ ...value, version: 1, revision: randomUUID() });
  const hash = createHash('sha256').update(`${tenantId}:${ORGANISATION_ENGAGEMENT_KEY}`).digest('hex');
  const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const result = row
    ? await db.from('system_settings').update({ setting_value }).eq('id', row.id).eq('tenant_id', tenantId)
      .eq('setting_key', ORGANISATION_ENGAGEMENT_KEY).eq('setting_value', row.setting_value).select('id')
    : await db.from('system_settings').insert({ id, tenant_id: tenantId, setting_key: ORGANISATION_ENGAGEMENT_KEY, setting_value }).select('id');
  if (result.error?.code === '23505' || !result.error && !result.data?.length) throw engagementError('Settings changed. Reload before saving.', 409);
  if (result.error) throw engagementError('Unable to save dashboard settings');
  return loadOrganisationEngagementSettings(db, tenantId);
}

export function organisationEngagementPeriod(query, settings, now = new Date()) {
  const preset = query.period || 'all';
  if (!['all', 'current', 'previous', 'custom'].includes(preset)) throw engagementError('Invalid period', 400);
  if (preset === 'all') return { start: null, end: null, label: 'All time', timezone: 'UTC' };
  let start, end;
  if (preset === 'custom') {
    start = query.startDate; end = query.endDate;
    if (!validDay(start) || !validDay(end) || start > end) throw engagementError('Choose valid start and end dates in chronological order.', 400);
  } else {
    if (!settings.academicStart) throw engagementError('Configure the workspace academic-year boundary first.', 409);
    const today = now.toISOString().slice(0, 10);
    let year = now.getUTCFullYear() - (today.slice(5) < settings.academicStart ? 1 : 0);
    if (preset === 'previous') year--;
    start = `${year}-${settings.academicStart}`;
    end = new Date(+new Date(`${year + 1}-${settings.academicStart}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  }
  return { start, end, label: `${start} – ${end}`, timezone: 'UTC' };
}

export function inEngagementPeriod(value, period) {
  if (!value || !Number.isFinite(+new Date(value))) return false;
  const day = new Date(value).toISOString().slice(0, 10);
  return !period.start || day >= period.start && day <= period.end;
}

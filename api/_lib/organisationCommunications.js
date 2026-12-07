import { unavailable } from './organisationEngagement.js';

const dayMs = 86400000;
const day = ms => new Date(ms).toISOString().slice(0, 10);

export function communicationsComparison(period, now = new Date()) {
  const end = period.end ? Date.parse(`${period.end}T00:00:00Z`) : Date.parse(`${day(+now)}T00:00:00Z`) - dayMs;
  const start = period.start ? Date.parse(`${period.start}T00:00:00Z`) : end - 89 * dayMs;
  const duration = end - start + dayMs;
  return {
    label: period.start ? 'Selected period versus preceding equal-length period' : 'Last 90 complete UTC days versus prior 90 days (history remains all time)',
    current: { start: day(start), end: day(end) },
    previous: { start: day(start - duration), end: day(start - dayMs) },
  };
}

export function communicationsTrend(current, previous) {
  return { current, previous, change: current - previous,
    percentChange: previous ? Math.round((current - previous) / previous * 1000) / 10 : null };
}

export async function loadOrganisationCommunications({ db, context, access, organizationId, includeDisabled, memberId, period, page, now }) {
  try {
    // Canonical EMS page authority, including per-member and parent exclusions.
    // No recipient ledger read (including RPC) may precede this check.
    await access(db, context, 'communication.management');
    const comparison = communicationsComparison(period, now);
    const { data, error } = await db.rpc('crm_organisation_communications_v1', {
      p_tenant_id: context.tenantId, p_organization_id: organizationId,
      p_include_disabled: includeDisabled, p_member_id: memberId || null,
      p_start: period.start, p_end: period.end, p_page: page,
      p_current_start: comparison.current.start, p_current_end: comparison.current.end,
      p_previous_start: comparison.previous.start, p_previous_end: comparison.previous.end,
      p_as_of: now.toISOString(),
    });
    if (error) throw error;
    const validCounts = values => values && ['sent', 'opened', 'optOuts'].every(key =>
      Number.isSafeInteger(values[key]) && values[key] >= 0)
      && values.opened <= values.sent && values.optOuts <= values.sent;
    if (!data || !Array.isArray(data.rows) || !Number.isSafeInteger(data.total)
      || data.total < 0 || data.rows.length > 50
      || !Number.isSafeInteger(data.undatedSent) || data.undatedSent < 0
      || [data.summary, data.current, data.previous].some(values => !validCounts(values))
      || data.rows.some(row => !row || typeof row.id !== 'string' || !validCounts(row))) {
      throw new Error('Incomplete communications result');
    }
    const rate = values => values.sent ? Math.round(values.opened / values.sent * 1000) / 10 : null;
    return {
      state: data.total ? 'available' : 'empty', rows: data.rows.map(row => ({
        id: row.id, title: row.title, subject: row.subject, date: row.date,
        sent: row.sent, opened: row.opened, optOuts: row.optOuts, openRate: rate(row),
      })), total: data.total, page, pageSize: 50,
      summary: { sent: data.summary.sent, opened: data.summary.opened, optOuts: data.summary.optOuts,
        openRate: rate(data.summary) }, undatedSent: data.undatedSent,
      comparison: { ...comparison, noPreviousSends: data.previous.sent === 0,
        metrics: Object.fromEntries(['sent', 'opened', 'optOuts'].map(key =>
          [key, communicationsTrend(data.current[key], data.previous[key])])) },
    };
  } catch (error) {
    if (error.status === 403) return unavailable('restricted', 'Your permissions do not allow EMS communications evidence.');
    if (['PGRST202', '42883', '42P01', '42703', 'PGRST205'].includes(error.code)) {
      return unavailable('not_recorded', 'The organisation communications read facility is not installed or its evidence schema is unavailable. Separate database approval is required; no zero totals have been substituted.');
    }
    return unavailable('error', 'EMS communications evidence could not be loaded. Retry; no zero or partial totals have been substituted.');
  }
}

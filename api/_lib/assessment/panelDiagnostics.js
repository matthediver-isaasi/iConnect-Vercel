import { randomUUID } from 'node:crypto';

// Deliberately exclude provider messages/details, headers, URLs, identities and
// request/response bodies: PostgreSQL errors can contain confidential row data.
export function panelDiagnostics(res, logger = console) {
  const requestId = randomUUID();
  res.setHeader('X-Judging-Request-Id', requestId);
  let operation = 'database.configuration';
  return {
    stage(value) { operation = value; },
    failure(error, status) {
      if (status < 500) return;
      const candidate = error?.cause?.code || error?.code;
      const code = typeof candidate === 'string' && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3}|PANEL_CONTRACT)$/.test(candidate)
        ? candidate : 'UNCLASSIFIED';
      try { logger.error('[judging.panel]', { requestId, operation, status, code }); }
      catch { /* A log sink failure must never change the access decision. */ }
    },
  };
}

export function validPanelCatalog(data, roundId, page) {
  if (!data || data.page !== page || data.pageSize !== 25
    || !Array.isArray(data.panels) || !Array.isArray(data.applications)) return false;
  const rows = roundId ? data.applications : data.panels;
  const total = roundId ? data.applicationTotal : data.total;
  return Number.isSafeInteger(total) && total >= 0
    && rows.length === Math.min(25, Math.max(0, total - (page - 1) * 25))
    && new Set(rows.map(row => roundId ? row?.id : row?.round_id)).size === rows.length
    && rows.every(row => row && (roundId
      ? typeof row.id === 'string' && !!row.id && typeof row.reference === 'string'
        && ['undeclared', 'none', 'cleared', 'potential', 'confirmed'].includes(row.conflict)
        && Number.isSafeInteger(row.conflict_version) && row.conflict_version >= 0
      : typeof row.round_id === 'string' && !!row.round_id
        && typeof row.round_name === 'string' && typeof row.award_name === 'string'));
}

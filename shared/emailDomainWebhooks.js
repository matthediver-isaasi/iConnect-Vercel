export const MAILGUN_WEBHOOK_EVENTS = [
  'delivered',
  'opened',
  'clicked',
  'permanent_fail',
  'unsubscribed',
  'complained',
];

export function buildPersistedWebhookStatus(reconciliation, checkedAt = new Date().toISOString()) {
  if (!reconciliation || typeof reconciliation !== 'object') return null;

  const totalCount = Number.isInteger(reconciliation.total_count)
    ? reconciliation.total_count
    : (Number.isInteger(reconciliation.totalCount)
      ? reconciliation.totalCount
      : MAILGUN_WEBHOOK_EVENTS.length);

  const results = Array.isArray(reconciliation.results) ? reconciliation.results : [];
  const failedEvents = Array.isArray(reconciliation.failed_events)
    ? reconciliation.failed_events
    : (Array.isArray(reconciliation.failedEvents)
      ? reconciliation.failedEvents
      : results.filter(r => r && r.status === 'error' && r.event).map(r => r.event));

  let registeredCount = null;
  if (Number.isInteger(reconciliation.registered_count)) {
    registeredCount = reconciliation.registered_count;
  } else if (Number.isInteger(reconciliation.registeredCount)) {
    registeredCount = reconciliation.registeredCount;
  } else if (reconciliation.success === true || reconciliation.all_registered === true) {
    registeredCount = totalCount;
  } else if (results.length > 0) {
    registeredCount = results.filter(r => r && (r.status === 'created' || r.status === 'updated')).length;
  }

  const firstResultError = results.find(r => r && r.status === 'error' && r.error)?.error || null;
  const rawError = reconciliation.error || (reconciliation.success ? null : firstResultError) || null;
  const error = rawError ? String(rawError) : null;

  const allRegistered = (reconciliation.all_registered === true || reconciliation.success === true)
    && (registeredCount === null || registeredCount >= totalCount)
    && failedEvents.length === 0
    && !error;

  const summary = reconciliation.summary
    || (registeredCount !== null
      ? `${registeredCount}/${totalCount} webhooks registered`
      : (allRegistered ? `${totalCount}/${totalCount} webhooks registered` : 'Webhook status check failed'));

  return {
    all_registered: allRegistered,
    success: allRegistered,
    registered_count: allRegistered ? totalCount : registeredCount,
    total_count: totalCount,
    failed_events: failedEvents,
    summary,
    error,
    checked_at: reconciliation.checked_at || checkedAt,
  };
}

export function getEmailDomainWebhookDisplayState({ webhooks, emailStatus } = {}) {
  const normalized = buildPersistedWebhookStatus(webhooks);

  if (!normalized) {
    if (emailStatus === 'verified') {
      return {
        state: 'unchecked',
        allRegistered: false,
        registeredCount: null,
        totalCount: MAILGUN_WEBHOOK_EVENTS.length,
        failedEvents: [],
        badgeLabel: 'Not checked yet',
        summary: null,
        error: null,
        checkedAt: null,
      };
    }
    return {
      state: 'pending_domain',
      allRegistered: false,
      registeredCount: null,
      totalCount: MAILGUN_WEBHOOK_EVENTS.length,
      failedEvents: [],
      badgeLabel: 'Waiting for domain verification',
      summary: null,
      error: null,
      checkedAt: null,
    };
  }

  if (normalized.all_registered) {
    return {
      state: 'ready',
      allRegistered: true,
      registeredCount: normalized.registered_count ?? normalized.total_count,
      totalCount: normalized.total_count,
      failedEvents: [],
      badgeLabel: `${normalized.registered_count ?? normalized.total_count}/${normalized.total_count} registered`,
      summary: normalized.summary,
      error: null,
      checkedAt: normalized.checked_at,
    };
  }

  const badgeLabel = normalized.registered_count !== null
    ? `${normalized.registered_count}/${normalized.total_count} registered — action required`
    : 'Action required';

  return {
    state: 'error',
    allRegistered: false,
    registeredCount: normalized.registered_count,
    totalCount: normalized.total_count,
    failedEvents: normalized.failed_events,
    badgeLabel,
    summary: normalized.summary,
    error: normalized.error || 'Some Mailgun delivery/open webhooks are not registered. Click "Verify Status" or "Register Webhooks" to reconcile.',
    checkedAt: normalized.checked_at,
  };
}

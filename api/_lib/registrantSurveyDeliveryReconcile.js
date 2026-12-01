// Administrator reconciliation of Send Survey deliveries left pending or
// unknown. Only positive Mailgun evidence for THIS delivery (its tagged
// delivery id or its recorded provider message id) may mark it accepted.
// Missing evidence never proves acceptance; an administrator may instead
// explicitly record the send as not sent, which withdraws its survey link.
export const PENDING_SETTLE_MS = 15 * 60 * 1000;
export const PROVIDER_HISTORY_MS = 7 * 24 * 60 * 60 * 1000;
const EVENT_PAGE_LIMIT = 300;
const unusableDomain = error => [401, 403, 404].includes(Number(error?.status))
  || /Mailgun Events API error: (401|403|404)\b/.test(String(error?.message || ''));
const normalize = id => String(id || '').trim().replace(/^<|>$/g, '');

export function acceptedRegistrantSurveyEvidence(events, delivery) {
  const since = Date.parse(delivery.created_at) - 60_000;
  const messageId = normalize(delivery.provider_message_id);
  const matches = (events || []).filter(e => e?.event === 'accepted'
    && typeof e.recipient === 'string' && e.recipient.toLowerCase() === delivery.recipient
    && Number.isFinite(e.timestamp) && e.timestamp * 1000 >= since
    && normalize(e.message?.headers?.['message-id'])
    && (e['user-variables']?.iconn_registrant_survey_delivery === delivery.id
      || (messageId && normalize(e.message.headers['message-id']) === messageId)));
  // Ambiguous evidence (several different messages) is never used.
  if (!matches.length || new Set(matches.map(e => normalize(e.message.headers['message-id']))).size !== 1) return null;
  return matches.sort((a, b) => a.timestamp - b.timestamp)[0];
}

export async function loadUnresolvedRegistrantSurveyDelivery(db, tenantId, { booking_source, booking_id, assignment_id }) {
  const { data, error } = await db.from('registrant_survey_delivery')
    .select('id,status,recipient,provider_message_id,created_at,booking_source,booking_id,assignment_id')
    .eq('tenant_id', tenantId).eq('booking_source', booking_source).eq('booking_id', booking_id)
    .eq('assignment_id', assignment_id).in('status', ['pending', 'unknown'])
    .order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error('Survey email delivery storage is unavailable.');
  return data?.[0] || null;
}

// Searches every domain the send could have used (tenant domain, then the
// platform fallback). A truncated history is inconclusive, never "absent".
export async function findRegistrantSurveyEvidence({ delivery, domains, fetchEvents, now = Date.now() }) {
  const begin = Math.floor((Date.parse(delivery.created_at) - 60_000) / 1000);
  let complete = true, failure = null;
  for (const domain of [...new Set(domains.filter(Boolean))]) {
    // One unavailable domain must not hide evidence held by another: sends
    // fall back to the platform domain when the tenant domain is rejected.
    let response;
    try {
      response = await fetchEvents(domain, { event: 'accepted', recipient: delivery.recipient,
        begin, end: Math.floor(now / 1000), limit: EVENT_PAGE_LIMIT, ascending: 'yes' });
      if (!Array.isArray(response?.items)) throw new Error('Invalid provider evidence');
    } catch (error) {
      // A missing/unauthorised domain cannot have accepted the send (the same
      // rejection triggers the send's fallback); anything else is unknown.
      if (!unusableDomain(error)) failure ||= error;
      continue;
    }
    const evidence = acceptedRegistrantSurveyEvidence(response.items, delivery);
    if (evidence) return { evidence, complete: true };
    if (response.items.length >= EVENT_PAGE_LIMIT) complete = false;
  }
  if (failure) throw failure;
  return { evidence: null, complete };
}

export async function reconcileRegistrantSurveyDelivery({ db, tenantId, input, domains, fetchEvents, revoke, now = Date.now() }) {
  const delivery = await loadUnresolvedRegistrantSurveyDelivery(db, tenantId, input);
  if (!delivery) return { code: 200, body: { resolved: true, status: null, message: 'There is no unconfirmed send for this attendee and survey.' } };
  if (input.delivery_id && input.delivery_id !== delivery.id) {
    return { code: 409, body: { error: 'The unconfirmed send changed. Review the recipients again.' } };
  }
  const age = now - Date.parse(delivery.created_at);
  if (delivery.status === 'pending' && age < PENDING_SETTLE_MS) {
    return { code: 409, body: { error: `This send started ${Math.max(1, Math.round(age / 60000))} minute(s) ago and may still be in progress. Check again after ${Math.round(PENDING_SETTLE_MS / 60000)} minutes.` } };
  }
  let found;
  try { found = await findRegistrantSurveyEvidence({ delivery, domains, fetchEvents, now }); }
  catch { return { code: 503, body: { error: 'The email provider could not be checked. Nothing was changed; try again later.' } }; }
  const update = async (status, providerMessageId) => {
    const { data, error } = await db.from('registrant_survey_delivery').update({
      status, provider_message_id: providerMessageId, updated_at: new Date(now).toISOString(),
    }).eq('tenant_id', tenantId).eq('id', delivery.id).eq('status', delivery.status).select('id').maybeSingle();
    return !error && !!data;
  };
  if (found.evidence) {
    const messageId = normalize(found.evidence.message.headers['message-id']);
    if (!(await update('accepted', messageId))) return { code: 409, body: { error: 'This send was updated by someone else. Review the recipients again.' } };
    return { code: 200, body: { resolved: true, status: 'accepted', message: 'The email provider confirms this survey email was accepted. It now counts as sent.' } };
  }
  const expired = age > PROVIDER_HISTORY_MS;
  if (input.decision !== 'mark_failed') {
    return { code: 200, body: { resolved: false, status: delivery.status, delivery_id: delivery.id, provider_history_expired: expired,
      provider_history_incomplete: !found.complete,
      message: !found.complete ? 'The email provider has too many records for this attendee to confirm this send. You can record it as not sent.'
        : expired ? 'The email provider no longer keeps records this old, so this send cannot be confirmed. You can record it as not sent.'
          : 'The email provider has no record of accepting this survey email. You can record it as not sent.' } };
  }
  if (input.confirmed !== true || input.delivery_id !== delivery.id) {
    return { code: 409, body: { error: 'Confirm that this send should be recorded as not sent.' } };
  }
  if (!(await update('failed', delivery.provider_message_id || null))) {
    return { code: 409, body: { error: 'This send was updated by someone else. Review the recipients again.' } };
  }
  // A failed delivery never authorises its link; revoke it explicitly too.
  try { await revoke(delivery.id); } catch {
    return { code: 503, body: { error: 'The send was recorded as not sent but its survey link could not be withdrawn. Do not send again until an administrator has checked the delivery record.' } };
  }
  return { code: 200, body: { resolved: true, status: 'failed', message: 'Recorded as not sent and its survey link withdrawn. You can now send the survey again.' } };
}

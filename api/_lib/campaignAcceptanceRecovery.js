// Positive provider evidence only. Missing events never authorize a resend.
export function acceptedCampaignEvidence(events, campaign, recipient) {
  const normalize = id => String(id || '').replace(/^<|>$/g, '');
  const matches = events.filter(e => e.event === 'accepted'
    && e['user-variables']?.iconn_campaign_id === campaign.id
    && e.recipient?.toLowerCase() === recipient.email.toLowerCase()
    && typeof recipient.delivery_is_test === 'boolean'
    && e.flags?.['is-test-mode'] === recipient.delivery_is_test
    && e.id && normalize(e.message?.headers?.['message-id'])
    && Number.isFinite(e.timestamp)
    && e.timestamp * 1000 >= Date.parse(campaign.sent_at));
  if (!matches.length || new Set(matches.map(e => normalize(e.message.headers['message-id']))).size !== 1) return null;
  const evidence = matches.sort((a,b) => a.timestamp-b.timestamp)[0];
  if (recipient.mailgun_message_id && normalize(recipient.mailgun_message_id) !== normalize(evidence.message.headers['message-id'])) return null;
  return evidence;
}

export async function recoverCampaignAcceptance(db, campaign, domain, fetchEvents, deadline, { detailed = false } = {}) {
  const {data: rows,error} = await db.rpc('campaign_acceptance_candidates', {
    p_campaign_id:campaign.id,p_tenant_id:campaign.tenant_id,
  });
  if (error) throw error;
  let recovered=0, checked=0;
  const list=rows || [];
  // Provider history expires after a few days, so check a few recipients at a
  // time. Each check is independent and every write is a processing CAS.
  for (let i=0; i<list.length; i+=ACCEPTANCE_CONCURRENCY) {
    if (Date.now()+6000>=deadline) break;
    const results=await Promise.all(list.slice(i,i+ACCEPTANCE_CONCURRENCY).map(checkRecipient));
    for (const changed of results) { checked++; recovered+=changed; }
  }
  return detailed ? { recovered, checked, batchIncomplete: checked < list.length } : recovered;

  async function checkRecipient(row) {
    const response=await fetchEvents(domain,{event:'accepted',recipient:row.email,
      begin:Math.floor(Date.parse(campaign.sent_at)/1000),end:Math.floor(Date.now()/1000),limit:300,ascending:'yes'});
    if (!Array.isArray(response.items)) throw new Error('Invalid provider evidence');
    // Never reconcile from a truncated recipient event history.
    const evidence=response.items.length<300 ? acceptedCampaignEvidence(response.items,campaign,row) : null;
    const {error:auditError}=await db.from('campaign_acceptance_check').upsert({
      recipient_id:row.id,checked_at:new Date().toISOString(),
      ...(evidence ? {provider_evidence:evidence} : {}),
    },{onConflict:'recipient_id'});
    if(auditError)throw auditError;
    if (!evidence) return 0;
    const {data:changed,error:writeError}=await db.from('email_campaign_recipient').update({
      status:'sent',sent_at:new Date(evidence.timestamp*1000).toISOString(),
      mailgun_message_id:evidence.message.headers['message-id'],
    }).eq('id',row.id).eq('campaign_id',campaign.id).eq('status','processing')
      .eq('delivery_is_test',row.delivery_is_test).is('sent_at',null).is('mailgun_message_id',null).select('id');
    if(writeError)throw writeError;
    return changed?.length || 0;
  }
}

const ACCEPTANCE_CONCURRENCY = 5;
const UNACCEPTED_FAIL_MIN_AGE_MS = 15 * 60 * 1000;

export async function markVerifiedUnacceptedProcessingFailed(db, campaignId, { minAgeMs = UNACCEPTED_FAIL_MIN_AGE_MS, now = Date.now() } = {}) {
  const cutoffIso = new Date(now - minAgeMs).toISOString();
  const { data: processingRows, error: procErr } = await db
    .from('email_campaign_recipient')
    .select('id')
    .eq('campaign_id', campaignId)
    .eq('status', 'processing')
    .is('sent_at', null)
    .is('mailgun_message_id', null)
    .limit(500);
  if (procErr) throw procErr;
  const candidateIds = (processingRows || []).map(r => r.id);
  if (!candidateIds.length) return 0;

  // Only fail rows that were explicitly checked against Mailgun with no evidence
  // and whose claim is older than minAgeMs (never touch active in-flight sends).
  const [{ data: checks, error: checkErr }, { data: claims, error: claimErr }] = await Promise.all([
    db.from('campaign_acceptance_check')
      .select('recipient_id, checked_at, provider_evidence')
      .in('recipient_id', candidateIds),
    db.from('campaign_batch_claim')
      .select('recipient_id, claimed_at')
      .eq('campaign_id', campaignId)
      .is('released_at', null)
      .in('recipient_id', candidateIds),
  ]);
  if (checkErr) throw checkErr;
  if (claimErr) throw claimErr;

  const checkedNoEvidence = new Set(
    (checks || []).filter(c => c.checked_at && !c.provider_evidence).map(c => c.recipient_id)
  );
  const freshClaimIds = new Set(
    (claims || []).filter(c => c.claimed_at && c.claimed_at >= cutoffIso).map(c => c.recipient_id)
  );
  const toFail = candidateIds.filter(id => checkedNoEvidence.has(id) && !freshClaimIds.has(id));
  if (!toFail.length) return 0;

  let markedFailed = 0;
  const nowIso = new Date(now).toISOString();
  for (let i = 0; i < toFail.length; i += 100) {
    const batch = toFail.slice(i, i + 100);
    const { data: updated, error: updErr } = await db
      .from('email_campaign_recipient')
      .update({
        status: 'failed',
        error_message: 'Reconciled: no Mailgun acceptance event found',
      })
      .eq('campaign_id', campaignId)
      .eq('status', 'processing')
      .is('sent_at', null)
      .is('mailgun_message_id', null)
      .in('id', batch)
      .select('id');
    if (updErr) throw updErr;
    markedFailed += updated?.length || 0;
    const { error: relErr } = await db
      .from('campaign_batch_claim')
      .update({ released_at: nowIso })
      .eq('campaign_id', campaignId)
      .is('released_at', null)
      .in('recipient_id', batch);
    if (relErr) throw relErr;
  }
  return markedFailed;
}

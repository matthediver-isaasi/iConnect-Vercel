// Recover assignment/start/end speaker rewards using locked live scopes.
// Per-reward state, not a shared parent completion marker, owns pending work.

import { packageGate } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { grantSpeakerAwardsForEvent } from '../_lib/speakerAwards.js';
import { sendPendingSpeakerAwardNotifications } from '../_lib/speakerAwardEmails.js';
import { processSpeakerRecognition, syncSpeakerRecognition } from '../_lib/speakerRecognition.js';
import { processTrainingSpeakerAwards, loadTrainingSpeakerIds } from '../_lib/trainingSpeakerAwards.js';
import { withSpeakerRolloutOperation } from '../_lib/speakerRolloutControl.js';

const MAX_EVENTS_PER_RUN = 20;

export function checkCronAuthorization(headers, cronSecret) {
  if (!cronSecret) return { status: 500, error: 'Cron secret not configured' };
  if (headers?.authorization !== `Bearer ${cronSecret}`) return { status: 401, error: 'Unauthorized' };
  return null;
}

export function buildSpeakerAwardEventQueue(simpleEvents, complexEvents, limit = MAX_EVENTS_PER_RUN) {
  return [
    ...(simpleEvents || [])
      .filter(event => event.event_state !== 'draft')
      .map(event => ({ eventType: 'event', event })),
    ...(complexEvents || [])
      .filter(event => event.event_state !== 'draft')
      .map(event => ({ eventType: 'complex_event', event })),
  ]
    .sort((a, b) =>
      String(a.event.start_date).localeCompare(String(b.event.start_date))
      || String(a.event.id).localeCompare(String(b.event.id))
    )
    .slice(0, limit);
}

export async function loadEligibleSpeakerAwardEvents(db, nowIso) {
  const { data, error } = await db.rpc('speaker_award_event_queue', { p_limit: MAX_EVENTS_PER_RUN });
  if (error) throw new Error(`Speaker award queue unavailable: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('Speaker award queue returned an invalid result');
  return data;
}

export function createGrantSpeakerAwardsHandler({
  db = supabase,
  getCronSecret = () => process.env.CRON_SECRET,
  grantAwards = grantSpeakerAwardsForEvent,
  sendNotifications = sendPendingSpeakerAwardNotifications,
  processRecognition = processSpeakerRecognition,
  syncRecognition = syncSpeakerRecognition,
  runOperation = withSpeakerRolloutOperation,
  now = () => new Date(),
} = {}) {
  return async function handler(req, res) {
  const authHeader = req.headers.authorization;
  const cronSecret = getCronSecret();

  // Fail closed: this job creates vouchers (money-like) — never run unauthenticated.
  const authError = checkCronAuthorization({ authorization: authHeader }, cronSecret);
  if (authError?.status === 500) {
    console.error('[cron/grant-speaker-awards] CRON_SECRET is not configured; refusing to run');
    return res.status(authError.status).json({ error: authError.error });
  }
  if (authError) {
    return res.status(authError.status).json({ error: authError.error });
  }
  if (!db) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  try {
  return await runOperation(db, 'speaker-award-cron', async () => {
  const nowIso = now().toISOString();
  const summary = { processed: 0, granted: 0, skipped: 0, notified: 0, errors: [] };

  try {
    // Independent queue: a parent which has already started/completed must not
    // suppress an appearance on a later line. SQL checks each line's boundary.
    const training = await db.from('event').select('id,tenant_id')
      .eq('is_training', true).eq('speaker_scope_ready', true).eq('status', 'published')
      .or('event_state.is.null,event_state.neq.draft')
      .order('speaker_scope_attempted_at', { ascending: true, nullsFirst: true }).order('id').limit(MAX_EVENTS_PER_RUN);
    if (training.error) throw training.error;
    for (const event of training.data || []) {
      try {
        const attempt = await db.from('event').update({ speaker_scope_attempted_at: nowIso })
          .eq('id', event.id).eq('tenant_id', event.tenant_id);
        if (attempt.error) throw attempt.error;
        if (!(await packageGate.allows(event.tenant_id, 'speakers-sponsors', { db }))) continue;
        const results = await processTrainingSpeakerAwards(db, { tenantId: event.tenant_id, eventId: event.id });
        summary.errors.push(...results.filter(result => result.error).map(result => ({ eventId: event.id, ...result })));
      } catch (error) { summary.errors.push({ eventId: event.id, error: error.message }); }
    }
    const queue = await loadEligibleSpeakerAwardEvents(db, nowIso);

    for (const { eventType, event } of queue) {
      try {
        const attempted = await db.from(eventType).update({ speaker_award_attempted_at: nowIso })
          .eq('id', event.id).eq('tenant_id', event.tenant_id);
        if (attempted.error) throw attempted.error;
        if (!event.tenant_id) throw new Error('Speaker award event has no tenant');
        // Left unstamped: the awards are still owed if the package returns.
        if (!(await packageGate.allows(event.tenant_id, 'speakers-sponsors', { db }))) continue;

        const speakerIds = await collectSpeakerIds(db, eventType, event);
        let speakers = [];
        if (speakerIds.length > 0) {
          const { data, error } = await db
            .from('speaker')
            .select('id, full_name, email, member_id')
            .in('id', speakerIds)
            .eq('tenant_id', event.tenant_id);
          if (error) throw new Error(`speaker fetch failed: ${error.message}`);
          speakers = data || [];
        }

        const results = await grantAwards(db, { eventType, event, speakers });
        try {
          // Start certificates may already be processed while an external
          // speaker's end badge is still owed. Never use that marker as a gate.
          await syncRecognition(db, { tenantId: event.tenant_id, eventType, eventId: event.id });
        } catch (error) {
          summary.errors.push({ eventType, eventId: event.id, error: `Speaker recognition: ${error.message}` });
        }

        // Only stamp the event once no grant is left pending — checked
        // against the DATABASE (not just this run's results) so grants from
        // earlier runs are never abandoned. Pending rows are retried next run.
        let pendingCount = results.filter(r => r.status === 'pending').length;
        if (pendingCount === 0) {
          const { count, error: pendErr } = await db
            .from('speaker_award_grant')
            .select('id', { count: 'exact', head: true })
            .eq('event_type', eventType)
            .eq('event_id', event.id)
            .eq('tenant_id', event.tenant_id)
            .eq('status', 'pending');
          if (pendErr) throw new Error(`pending count failed: ${pendErr.message}`);
          pendingCount = count || 0;
        }
        if (pendingCount === 0) {
          await stampGranted(db, eventType, event.id, event.tenant_id);
        } else {
          summary.errors.push({ eventType, eventId: event.id, error: `${pendingCount} grant(s) pending, will retry` });
        }

        summary.processed += 1;
        summary.granted += results.filter(r => r.status === 'granted').length;
        summary.skipped += results.filter(r => r.status !== 'granted' && r.status !== 'pending').length;
        console.log(`[cron/grant-speaker-awards] ${eventType} ${event.id} "${event.title}": ${JSON.stringify(results.map(r => ({ s: r.speaker_id, st: r.status })))}`);
      } catch (err) {
        // Leave the event unstamped so the next run retries it.
        console.error(`[cron/grant-speaker-awards] ${eventType} ${event.id} failed: ${err.message}`);
        summary.errors.push({ eventType, eventId: event.id, error: err.message });
      }
    }

    // Task #3287: notify speakers/organisations for granted awards. Runs as a
    // sweep over ALL granted-but-unnotified rows — deliberately independent of
    // the event's speaker_awards_granted_at stamp, so notification sends that
    // failed on an earlier run are retried even after the event has left the
    // grant queue above. Per-reward recipient leases and delivered stamps
    // provide retryable at-least-once notification delivery.
    const notifySummary = await sendNotifications({ db });
    summary.notified += notifySummary.notified;
    if (notifySummary.failed > 0) {
      summary.errors.push({ error: `${notifySummary.failed} award notification(s) failed, will retry next run` });
    }

    // Certificate and speaker-only recognition errors must never roll back or
    // suppress existing vouchers, member badges or their notifications.
    try {
      summary.recognition = await processRecognition(db, { now: now() });
    } catch (error) {
      summary.errors.push({ error: `Speaker recognition: ${error.message}` });
    }
    return res.status(200).json({ ok: true, ...summary });
  } catch (err) {
    console.error('[cron/grant-speaker-awards] run failed:', err.message);
    // Delivery recovery is independent of discovery/fulfilment failures.
    try {
      const recovered = await sendNotifications({ db });
      summary.notified += recovered.notified;
      if (recovered.failed) summary.errors.push({ error: 'Speaker notification recovery failed; will retry' });
    } catch (error) { summary.errors.push({ error: error.message }); }
    try { summary.recognition = await processRecognition(db, { now: now() }); }
    catch (error) { summary.errors.push({ error: `Speaker recognition: ${error.message}` }); }
    return res.status(500).json({ error: err.message, ...summary });
  }
  });
  } catch (error) {
    if (res.headersSent) {
      console.error('[Speaker rollout] Cron completion remains unresolved');
      return;
    }
    return res.status(error.status || 503).json({
      error: error.message, code: error.code || 'SPEAKER_ROLLOUT_UNAVAILABLE',
    });
  }
  };
}

export default createGrantSpeakerAwardsHandler();

export async function collectSpeakerIds(db, eventType, event) {
  if (eventType === 'event') {
    if (event.is_training) return loadTrainingSpeakerIds(db, event.tenant_id, event.id);
    const ids = new Set(Array.isArray(event.speaker_ids) ? event.speaker_ids.filter(Boolean) : []);
    // Training events also attach speakers per agenda item (Task #3436);
    // per-item speakers are event speakers for award purposes. Non-training
    // events simply have no agenda rows.
    const { data, error } = await db
      .from('event_agenda_item')
      .select('speaker_ids')
      .eq('event_id', event.id)
      .eq('tenant_id', event.tenant_id);
    if (error) throw new Error(`agenda fetch failed: ${error.message}`);
    (data || []).forEach(l => (Array.isArray(l.speaker_ids) ? l.speaker_ids : []).forEach(id => id && ids.add(id)));
    return [...ids];
  }
  // Complex events attach speakers per session.
  const { data, error } = await db
    .from('complex_event_session')
    .select('speaker_ids')
    .eq('complex_event_id', event.id)
    .eq('tenant_id', event.tenant_id);
  if (error) throw new Error(`session fetch failed: ${error.message}`);
  const ids = new Set();
  (data || []).forEach(s => (Array.isArray(s.speaker_ids) ? s.speaker_ids : []).forEach(id => id && ids.add(id)));
  return [...ids];
}

async function stampGranted(db, eventType, eventId, tenantId) {
  const table = eventType === 'event' ? 'event' : 'complex_event';
  const { error } = await db
    .from(table)
    .update({ speaker_awards_granted_at: new Date().toISOString() })
    .eq('id', eventId)
    .eq('tenant_id', tenantId);
  if (error) throw new Error(`failed to stamp ${table} ${eventId}: ${error.message}`);
}

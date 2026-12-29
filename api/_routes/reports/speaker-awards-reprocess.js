// Reprocess speaker awards & certificates, or resend a granted speaker award
// notification email, from the Speakers section on /eventregistrationreport.
import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { grantSpeakerAwardsForEvent } from '../../_lib/speakerAwards.js';
import { processTrainingSpeakerAwards } from '../../_lib/trainingSpeakerAwards.js';
import { syncSpeakerRecognition, issueSpeakerCertificate } from '../../_lib/speakerRecognition.js';
import { sendPendingSpeakerAwardNotifications, resendSpeakerAwardNotificationEmail } from '../../_lib/speakerAwardEmails.js';
import { collectSpeakerIds } from '../../cron/grant-speaker-awards.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createSpeakerAwardsReprocessHandler(deps = {}) {
  const db = deps.db || supabase;
  const contextFor = deps.contextFor || getTenantContext;
  const adminAccess = deps.adminAccess || hasAdminAccess;
  const featureAccess = deps.featureAccess || hasFeatureAccess;
  const processEventAwards = deps.processEventAwards || grantSpeakerAwardsForEvent;
  const processTraining = deps.processTraining || processTrainingSpeakerAwards;
  const syncRecognition = deps.syncRecognition || syncSpeakerRecognition;
  const issueCertificate = deps.issueCertificate || issueSpeakerCertificate;
  const sweepNotifications = deps.sweepNotifications || sendPendingSpeakerAwardNotifications;
  const resendAwardEmail = deps.resendAwardEmail || resendSpeakerAwardNotificationEmail;
  const collectIds = deps.collectIds || collectSpeakerIds;

  return async function handler(req, res) {
    res.setHeader?.('Cache-Control', 'private, no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });

    try {
      const ctx = await contextFor(req);
      if (!ctx?.tenantId || !ctx.isAuthenticated) return res.status(401).json({ error: 'Unauthorized' });
      if (ctx.tenantMismatch) return res.status(409).json({ error: 'Workspace context changed. Reload this page.' });
      if (!(await adminAccess(ctx))
        || (ctx.roleId && !(await featureAccess(ctx.roleId, 'events.event-report', ctx.memberExcludedFeatures)))) {
        return res.status(403).json({ error: 'You do not have access to the Event Registration Report' });
      }

      const body = req.body || {};
      const action = body.action || 'reprocess';

      if (action === 'resend-award-email') {
        if (!UUID.test(body.grant_id || '')) {
          return res.status(400).json({ error: 'A valid grant_id is required' });
        }
        if (body.confirmed !== true) {
          return res.status(400).json({ error: 'Explicit confirmation is required to resend speaker award email' });
        }
        const result = await resendAwardEmail({
          db,
          tenantId: ctx.tenantId,
          grantId: body.grant_id,
        });
        return res.status(result.status || (result.ok ? 200 : 500)).json(result);
      }

      if (action !== 'reprocess') {
        return res.status(400).json({ error: 'action must be reprocess or resend-award-email' });
      }

      const { event_type: eventType, event_id: eventId, speaker_id: speakerId } = body;
      if (!['event', 'complex_event'].includes(eventType) || !UUID.test(eventId || '')) {
        return res.status(400).json({ error: 'Valid event_type (event|complex_event) and event_id are required' });
      }
      if (speakerId && !UUID.test(speakerId)) {
        return res.status(400).json({ error: 'Invalid speaker_id' });
      }

      const table = eventType === 'event' ? 'event' : 'complex_event';
      const { data: event, error: eventError } = await db
        .from(table)
        .select('*')
        .eq('id', eventId)
        .eq('tenant_id', ctx.tenantId)
        .maybeSingle();
      if (eventError) throw eventError;
      if (!event) return res.status(404).json({ error: 'Event not found' });

      if (eventType === 'event' && event.is_training) {
        await processTraining(db, { tenantId: ctx.tenantId, eventId, assignment: false });
      } else {
        const speakerIds = await collectIds(db, eventType, event);
        let speakers = [];
        if (speakerIds.length) {
          const { data, error } = await db
            .from('speaker')
            .select('id, full_name, email, member_id')
            .eq('tenant_id', ctx.tenantId)
            .in('id', speakerIds);
          if (error) throw error;
          speakers = data || [];
        }
        await processEventAwards(db, { eventType, event, speakers });
      }

      // Explicit admin reprocess: allow sync_speaker_recognition to pick up a
      // certificate template configured after the initial event-start sweep.
      // Existing issued speaker_recognition rows remain immutable via ON CONFLICT.
      if (!(eventType === 'event' && event.is_training) && event.speaker_recognition_processed_at) {
        const { error: resetError } = await db
          .from(table)
          .update({ speaker_recognition_processed_at: null })
          .eq('id', eventId)
          .eq('tenant_id', ctx.tenantId);
        if (resetError) throw resetError;
      }

      await syncRecognition(db, { tenantId: ctx.tenantId, eventType, eventId });

      // Issue any pending or errored speaker certificates for this event (or specific speaker) immediately.
      let recQuery = db
        .from('speaker_recognition')
        .select('*')
        .eq('tenant_id', ctx.tenantId)
        .eq('event_type', eventType)
        .eq('event_id', eventId)
        .eq('status', 'active')
        .in('certificate_status', ['pending', 'error']);
      if (speakerId) recQuery = recQuery.eq('speaker_id', speakerId);

      const { data: pendingRecs, error: recError } = await recQuery;
      if (recError) throw recError;

      let certificatesIssued = 0;
      for (const rec of pendingRecs || []) {
        const issued = await issueCertificate(db, rec);
        if (issued) certificatesIssued += 1;
      }

      await sweepNotifications({ db });

      return res.status(200).json({
        ok: true,
        certificates_issued: certificatesIssued,
        message: certificatesIssued > 0
          ? `Speaker awards reprocessed and ${certificatesIssued} certificate${certificatesIssued === 1 ? '' : 's'} generated.`
          : 'Speaker awards and certificates reprocessed.',
      });
    } catch (err) {
      console.error('[reports/speaker-awards-reprocess]', err?.message || err);
      if (err?.status === 503) return res.status(503).json({ error: err.message, code: err.code });
      return res.status(500).json({ error: 'Failed to reprocess speaker awards' });
    }
  };
}

export default createSpeakerAwardsReprocessHandler();

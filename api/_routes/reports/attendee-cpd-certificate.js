// Previews are read-only. Test sends issue real invitations on purpose-isolated audit rows.
import { supabase } from '../../_lib/database.js';
import { createHash } from 'node:crypto';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { sendEmail } from '../../_lib/emailService.js';
import { CERTIFICATE_BOOKINGS, resolveAttendeeCertificate, renderAttendeeCertificate } from '../../_lib/attendeeCpdCertificate.js';
import { prepareCpdEmail } from '../../_lib/eventCpdEmail.js';
import { prepareCertificateSurveyLinks, setCertificateSurveyGrantsDelivery } from '../../_lib/certificateSurveyGrants.js';
import { resolveBadgeNotification } from '../../_lib/cpdBadgeNotification.js';
import { retainIssuedCertificate } from '../../_lib/issuedCpdCertificates.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const redactCredential = value => typeof value === 'string'
  ? value.replace(new RegExp('certificate_grant(?:=|%3D|&#61;)[A-Za-z0-9_-]+', 'gi'),
    'certificate_grant=[redacted]')
  : value;
export const publicDelivery = row => row ? {
  id: row.id, status: row.status, recipient: row.recipient, created_at: row.created_at,
  updated_at: row.updated_at, error: row.error || null, provider_message_id: row.provider_message_id || null,
} : null;

async function latestDelivery(db, tenantId, source, id, purpose='attendee') {
  const { data, error } = await db.from('attendee_cpd_certificate_delivery')
    .select('id,status,recipient,created_at,updated_at,error,provider_message_id')
    .eq('tenant_id', tenantId).eq('booking_source', source).eq('booking_id', id)
    .eq('purpose', purpose)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

export async function handleAttendeeCertificate(req, res, deps = {}) {
  const db = deps.db || supabase;
  const baseResolve = deps.resolve || resolveAttendeeCertificate;
  const badgeOnly = (req.method==='GET'?req.query?.notification_kind:req.body?.notification_kind)==='badge';
  const resolve = badgeOnly ? (db, identity)=>resolveBadgeNotification(db,identity,baseResolve) : baseResolve;
  const render = deps.render || renderAttendeeCertificate;
  res.setHeader('Cache-Control', 'private, no-store');
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
  if (!db) return res.status(503).json({ error: 'Database not configured' });
  try {
    const context = await (deps.contextFor || getTenantContext)(req);
    if (!context?.tenantId || !context.isAuthenticated) return res.status(401).json({ error: 'Unauthorized' });
    if (context.tenantMismatch) return res.status(409).json({ error: 'Workspace context changed. Reload this page.' });
    if (!(await (deps.adminAccess || hasAdminAccess)(context))
      || (context.roleId && !(await (deps.featureAccess || hasFeatureAccess)(context.roleId, 'events.event-report', context.memberExcludedFeatures)))) {
      return res.status(403).json({ error: 'You do not have access to the Event Registration Report' });
    }
    const input = req.method === 'GET' ? req.query : req.body;
    const { booking_id: bookingId, booking_source: bookingSource } = input || {};
    const isTest = req.method === 'POST' && input?.action === 'test-send';
    if(badgeOnly && (isTest || (req.method==='POST' && !['send','email-preview'].includes(input.action)))){
      return res.status(400).json({error:'Badge notifications support email preview and confirmed send only'});
    }
    if (!UUID.test(bookingId || '') || !Object.hasOwn(CERTIFICATE_BOOKINGS, bookingSource || '')) {
      return res.status(400).json({ error: 'A valid booking_id and booking_source (standard or complex) are required' });
    }
    const identity = { tenantId: context.tenantId, bookingId, bookingSource };
    if (req.method === 'POST' && !['preview', 'email-preview', 'test-send', 'send'].includes(input.action)) {
      return res.status(400).json({ error: 'action must be preview, email-preview, test-send or send' });
    }
    let resolved = await resolve(db, identity);
    const latest = await latestDelivery(db, context.tenantId, bookingSource, bookingId,badgeOnly?'badge':'attendee');
    const blocked = latest && ['pending', 'unknown'].includes(latest.status);
    const metadata = {
      attendee_name: resolved.attendee_name, recipient: resolved.recipient, event_name: resolved.event_name,
      available: resolved.available, reason: resolved.reason, fingerprint: resolved.fingerprint,
      template_name: resolved.template_name || null,
      certificate_points: resolved.certificate_points ?? null,
      certificate_points_source: resolved.certificate_points_source || null,
      award_required: resolved.award_required === true,
      manual_award_supported: resolved.manual_award_supported === true,
      award_status: resolved.award_status || 'not_awarded',
      email_template_id: resolved.email_template_id || null,
      email_template_name: resolved.email_template_name || null,
      email_is_default: resolved.email_is_default,
      email_selection_missing: resolved.email_selection_missing === true,
      email_reason: resolved.email_reason || null,
      can_preview_email: resolved.can_send === true,
      can_send: resolved.can_send && !blocked,
      send_reason: blocked ? 'A previous send is pending or its provider outcome is unknown. Reconcile it before sending again.' : resolved.send_reason || resolved.reason,
      ...(!isTest ? { latest_delivery: publicDelivery(latest) } : {}),
    };
    if (req.method === 'GET') return res.status(200).json(metadata);
    if (!resolved.available) return res.status(409).json({ error: resolved.reason, ...metadata });
    if (!input.expected_fingerprint || input.expected_fingerprint !== resolved.fingerprint) {
      return res.status(409).json({ error: 'Certificate data or recipient changed. Reload and preview before confirming.', ...metadata });
    }
    if (input.action === 'preview') {
      const pdf = await render(db, resolved);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="cpd-certificate.pdf"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(pdf);
    }
    if (input.action === 'email-preview') {
      if (!resolved.can_send) return res.status(409).json({ error: resolved.send_reason });
      const pdf = badgeOnly ? null : await render(db, resolved);
      return res.status(200).json({
        recipient: resolved.recipient,
        subject: resolved.email_message.subject, html: resolved.email_message.html,
        text: resolved.email_message.text || null,
        attachment: pdf ? { filename: 'cpd-certificate.pdf', content_type: 'application/pdf',
          bytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex') } : null,
        survey_links_inactive: true,
        omitted_surveys: resolved.survey_list?.omitted || [],
      });
    }
    const recipient = isTest
      ? (typeof input.test_recipient === 'string' ? input.test_recipient.trim() : '')
      : resolved.recipient;
    if (isTest) {
      if (recipient.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(recipient)) {
        return res.status(400).json({ error: 'Enter one valid test email address.' });
      }
    }
    if (input.confirmed !== true || !UUID.test(input.request_id || '')) {
      return res.status(400).json({ error: 'Explicit confirmation and a UUID request_id are required' });
    }
    if (!resolved.can_send) return res.status(409).json({ error: resolved.send_reason });
    if (!isTest && !badgeOnly && resolved.award_required) {
      const reason = typeof input.override_reason === 'string' ? input.override_reason.trim() : '';
      if (input.award_confirmed !== true || reason.length < 15 || reason.length > 2000
        || new Set(reason.toLowerCase().split(/\s+/)).size < 3 || (reason.match(/\p{L}/gu) || []).length < 10) {
        return res.status(400).json({ error: 'Explicit award confirmation and a specific override reason are required.' });
      }
    }
    const { data: claim, error: claimError } = await db.rpc('claim_attendee_cpd_certificate_delivery', {
      p_tenant_id: context.tenantId, p_booking_source: bookingSource, p_booking_id: bookingId,
      p_request_id: input.request_id, p_fingerprint: resolved.fingerprint,
      p_actor: deps.actor || (context.memberId ? `member:${context.memberId}` : `tenant_user:${context.tenantUserId}`),
      p_recipient: recipient, p_provenance: resolved.provenance,
      p_purpose: isTest ? 'test' : badgeOnly ? 'badge' : 'attendee',
      p_deliberate_resend: input.deliberate_resend === true,
    });
    if (claimError) throw claimError;
    if (!claim.claimed) {
      const delivery = publicDelivery(claim.delivery);
      return res.status(claim.reason === 'retry' ? 200 : 409).json({
        success: delivery?.status === 'accepted', duplicate: claim.reason === 'retry',
        ...(isTest ? { test_delivery: delivery, test_recipient: recipient } : { latest_delivery: delivery }),
        error: claim.reason === 'retry' ? null : claim.reason === 'resend_required'
          ? 'This attendee has already had a certificate accepted by the email provider. Confirm a deliberate resend.'
          : 'A send is pending, unknown, or conflicts with this request. Do not retry blindly.',
      });
    }
    let outcome;
    let attempted = false;
    let surveyGrantIds = [];
    try {
      if (!isTest && !badgeOnly && resolved.award_required) {
        const rechecked = await resolve(db, identity);
        if (rechecked.fingerprint !== resolved.fingerprint) throw new Error('Certificate data changed before award. Reload and review.');
        const rule = resolved.provenance.prospective_points_rule;
        const expectedPoints = resolved.certificate_points;
        const { error: awardError } = await db.rpc('award_manual_certificate_points', {
          p_delivery_id: claim.delivery.id, p_rule_id: rule.id,
          p_points: Number(rule.points_value), p_reason: input.override_reason.trim(),
        });
        if (awardError) throw awardError;
        resolved = await resolve(db, identity);
        if (!resolved.available || !resolved.can_send || resolved.award_status !== 'awarded'
          || Number(resolved.certificate_points) !== Number(expectedPoints)) {
          throw new Error('Points award recorded but certificate must be reviewed before sending.');
        }
      }
      let pdf = badgeOnly ? null : await render(db, resolved);
      // Recheck just before the provider boundary: cancellation, changed email,
      // template/configuration changes, guest evidence and ledger corrections invalidate consent.
      const current = await resolve(db, identity);
      if (!current.available || !current.can_send || current.fingerprint !== resolved.fingerprint) {
        throw new Error('Certificate data changed during preparation. Reload before confirming again.');
      }
      let emailMessage = current.email_message;
      if (current.survey_list_enabled) {
        const { data: tenant, error: tenantError } = await db.from('tenant')
          .select('id,slug,domain').eq('id', context.tenantId).maybeSingle();
        if (tenantError || !tenant) throw tenantError || new Error('Certificate workspace unavailable');
        const prepareList = deps.prepareSurveyLinks || prepareCertificateSurveyLinks;
        const surveyList = await prepareList({
          db, tenant, eventType: bookingSource === 'standard' ? 'event' : 'complex_event',
          eventId: current.event_id, bookingSource, bookingId,
          recipient: current.recipient, preview: false, deliveryId: claim.delivery.id,
        });
        surveyGrantIds = surveyList.grantIds;
        if (JSON.stringify(surveyList.snapshot) !== JSON.stringify(current.survey_list?.snapshot)) {
          throw new Error('Certificate survey availability changed during preparation. Reload and preview again.');
        }
        const preparedEmail = await prepareCpdEmail(db, context.tenantId,
          current.email_selection, current.email_values, surveyList);
        if (preparedEmail.reason) throw new Error(preparedEmail.reason);
        emailMessage = preparedEmail.message;
      }
      if (isTest) {
        const warning = 'TEST EMAIL — REAL ATTENDEE SURVEY LINKS. Open links only in a private/signed-out browser; do not submit. A logged-in admin session may be rejected because it does not match the attendee. Submitting records a real response for this attendee.';
        // Preserve template sender and reply-to, but never route test mail to
        // other recipients or resolve attendee preference credentials.
        emailMessage = {
          subject: `[TEST] ${emailMessage.subject}`,
          html: `<p><strong>${warning}</strong></p>${emailMessage.html}`,
          text: `${warning}\n\n${emailMessage.text || ''}`,
          from: emailMessage.from, replyTo: emailMessage.replyTo,
          resolveTransactionalPreferences: false,
        };
      }
      if (pdf && !isTest) pdf = await retainIssuedCertificate(db, current, pdf, 'attendee_send');
      attempted = true;
      const result = await (deps.send || sendEmail)({
        tenantId: context.tenantId, to: recipient,
        ...emailMessage,
        enableTracking: false,
        disableTracking: true,
        includeRenderedContent: true,
        attachments: pdf ? [{ filename: 'cpd-certificate.pdf', data: pdf, contentType: 'application/pdf' }] : [],
      });
      outcome = result.success ? { status: 'accepted', provider_message_id: result.id || result.messageId || null, error: null }
        : { status: result.ambiguousEffect || !result.status || Number(result.status) >= 500 ? 'unknown' : 'failed',
          error: redactCredential(result.error) || 'Email provider did not confirm acceptance', provider_message_id: null };
      if (result.success) {
        // The transport resolves footer/preference tokens at the final-recipient
        // boundary. Retain that final envelope as well as the confirmed template.
        // Initial claim provenance is immutable. The separately granted column
        // records transport output without rewriting the confirmed snapshot.
        outcome.rendered_email = {
          subject: redactCredential(result.renderedSubject ?? emailMessage.subject),
          html: redactCredential(result.renderedHtml ?? emailMessage.html),
          text: redactCredential(result.renderedText ?? emailMessage.text ?? null),
          from: result.fromAddress || emailMessage.from || null,
          domain: result.domain || null,
        };
      }
    } catch (error) {
      outcome = { status: attempted ? 'unknown' : 'failed',
        error: redactCredential(error.message) || 'Certificate preparation failed', provider_message_id: null };
    }
    const { data: finished, error: finishError } = await db.from('attendee_cpd_certificate_delivery')
      .update({ ...outcome, updated_at: new Date().toISOString() })
      .eq('tenant_id', context.tenantId).eq('id', claim.delivery.id).eq('status', 'pending')
      .select('id,status,recipient,created_at,updated_at,error,provider_message_id').single();
    // A durable pending row remains a permanent replay fence if persistence fails
    // after Mailgun accepts. There is intentionally no timed automatic reclaim.
    if (finishError) return res.status(503).json({ error: 'The send outcome could not be recorded. Do not resend; reconcile the pending delivery first.' });
    if (outcome.status === 'failed') {
      try {
        await (deps.setSurveyGrantDelivery || setCertificateSurveyGrantsDelivery)({
          db, grantIds: surveyGrantIds, deliveryId: claim.delivery.id, status: outcome.status,
        });
      } catch {
        return res.status(503).json({
          error: 'The failed delivery was recorded but survey invitations could not be revoked. Do not resend; reconcile the delivery first.',
          ...(isTest ? { test_delivery: publicDelivery(finished) } : { latest_delivery: publicDelivery(finished) }),
        });
      }
    }
    return res.status(outcome.status === 'accepted' ? 200 : 502).json({
      success: outcome.status === 'accepted',
      award_status: resolved.award_status || 'not_awarded',
      ...(isTest ? { test_recipient: recipient, test_delivery: publicDelivery(finished) } : { latest_delivery: publicDelivery(finished) }),
      message: outcome.status === 'accepted' ? (isTest
        ? 'Test email accepted. Attendee delivery is unchanged. Real survey links: open only; do not submit.'
        : 'Accepted by the email provider; inbox delivery is not confirmed.') : undefined,
      error: outcome.error || undefined,
    });
  } catch (error) {
    // Provider and transport exceptions may embed the message body and bearer
    // invitation; never log exception text or stack on this route.
    console.error('[attendee-cpd-certificate] Certificate request failed');
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Unable to prepare the certificate. Check certificate configuration and delivery audit availability.' });
  }
}

export default function handler(req, res) {
  return handleAttendeeCertificate(req, res);
}
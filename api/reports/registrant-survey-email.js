import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../_lib/tenantContext.js';
import { sendEmail, resolveDefaultSender, MAILGUN_FALLBACK_DOMAIN } from '../_lib/emailService.js';
import { fetchMailgunEvents } from '../_lib/mailgunEventSync.js';
import { reconcileRegistrantSurveyDelivery } from '../_lib/registrantSurveyDeliveryReconcile.js';
import { loadRegistrantSurveyEvent, resolveRegistrantSurveyEmail } from '../_lib/registrantSurveyEmail.js';
import { prepareCertificateSurveyLinks, setCertificateSurveyGrantsDelivery } from '../_lib/certificateSurveyGrants.js';

// The personal link is bound to the pending delivery and only works once that
// delivery is accepted. A resend reuses the attendee's entitlement.
async function mintPersonalLink(deps, db, invitation, recipient, deliveryId) {
  const links = await (deps.prepareSurveyLinks || prepareCertificateSurveyLinks)({
    db, tenant: invitation.tenant, eventType: invitation.eventType, eventId: invitation.eventId,
    bookingSource: invitation.bookingSource, bookingId: invitation.bookingId, recipient,
    preview: false, deliveryId, deliveryKind: 'registrant', assignmentId: invitation.assignmentId,
  });
  const link = links.links?.find(row => row.assignmentId === invitation.assignmentId);
  if (!link) throw new Error('This survey is no longer open for responses. Reload the survey choices.');
  if (link.completed || !link.url) throw new Error('This attendee\'s survey status changed. Review the email again before sending.');
  return link.url;
}
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value || '');
export async function handleRegistrantSurveyEmail(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
  const db = deps.db || supabase;
  try {
    const ctx = await (deps.contextFor || getTenantContext)(req);
    if (!ctx?.tenantId || !ctx.isAuthenticated) return res.status(401).json({ error: 'Sign in required.' });
    if (ctx.tenantMismatch) return res.status(409).json({ error: 'Workspace context changed. Reload this page.' });
    if (!(await (deps.adminAccess || hasAdminAccess)(ctx))
      || (ctx.roleId && !(await (deps.featureAccess || hasFeatureAccess)(ctx.roleId, 'events.event-report', ctx.memberExcludedFeatures)))) {
      return res.status(403).json({ error: 'Event Registration Report access required.' });
    }
    const input = (req.method === 'GET' ? req.query : req.body) || {};
    if (!['standard', 'complex'].includes(input.booking_source)) return res.status(400).json({ error: 'Invalid booking source.' });
    if (req.method === 'GET') {
      if (!uuid(input.event_id)) return res.status(400).json({ error: 'Invalid event.' });
      const context = await (deps.loadEvent || loadRegistrantSurveyEvent)(db, ctx.tenantId, input.event_id, input.booking_source);
      return res.status(200).json({ tracking: context.tracking, surveys: context.surveys.map(({ token, ...survey }) => survey) });
    }
    if (input.action === 'reconcile') {
      if (!uuid(input.booking_id) || !uuid(input.assignment_id) || (input.delivery_id && !uuid(input.delivery_id))
        || !['check', 'mark_failed'].includes(input.decision)) {
        return res.status(400).json({ error: 'Select an unconfirmed send to check.' });
      }
      let domains;
      try {
        domains = deps.senderDomains ? await deps.senderDomains(ctx.tenantId)
          : [(await resolveDefaultSender(ctx.tenantId)).domain, MAILGUN_FALLBACK_DOMAIN];
      } catch { return res.status(503).json({ error: 'The email provider could not be checked. Nothing was changed; try again later.' }); }
      const result = await reconcileRegistrantSurveyDelivery({
        db, tenantId: ctx.tenantId, input, domains, fetchEvents: deps.fetchEvents || fetchMailgunEvents,
        revoke: deliveryId => (deps.setSurveyGrantDelivery || setCertificateSurveyGrantsDelivery)({
          db, deliveryId, deliveryKind: 'registrant', status: 'failed',
        }),
      });
      return res.status(result.code).json(result.body);
    }
    if (!uuid(input.booking_id) || !uuid(input.assignment_id) || !['preview', 'send'].includes(input.action)) {
      return res.status(400).json({ error: 'Select a registration and survey.' });
    }
    const { render, invitation, ...message } = await (deps.resolve || resolveRegistrantSurveyEmail)(db, ctx.tenantId, input);
    if (input.action === 'preview') return res.status(200).json(message);
    if (input.confirmed !== true || message.fingerprint !== input.expected_fingerprint
      || (message.attendance_warning && input.acknowledge_unverified !== true)) {
      return res.status(409).json({ error: 'Review the current email and confirm attendance before sending.' });
    }
    if (!uuid(input.request_id)) return res.status(400).json({ error: 'A send request identifier is required.' });
    const actor = ctx.memberId || ctx.tenantUserId;
    if (!actor) return res.status(403).json({ error: 'Administrator identity required.' });
    const { data: existing, error: existingError } = await db.from('registrant_survey_delivery')
      .select('status,booking_source,booking_id,assignment_id').eq('tenant_id', ctx.tenantId).eq('id', input.request_id).maybeSingle();
    if (existingError) throw new Error('Survey email delivery storage is unavailable.');
    if (existing) {
      if (existing.booking_id !== input.booking_id || existing.assignment_id !== input.assignment_id || existing.booking_source !== input.booking_source) {
        return res.status(409).json({ error: 'This send request belongs to a different registration.' });
      }
      return res.status(existing.status === 'accepted' ? 200 : 409).json(existing.status === 'accepted'
        ? { sent: true, already_sent: true } : { error: 'This send has already been attempted. Review its delivery status before retrying.' });
    }
    // Sending again is an explicit administrator choice, never automatic.
    if (message.previous_delivery?.status === 'accepted' && input.resend !== true) {
      return res.status(409).json({ error: 'This attendee has already been sent this survey. Confirm the resend to send it again.' });
    }
    const { error: insertError } = await db.from('registrant_survey_delivery').insert({
      id: input.request_id, tenant_id: ctx.tenantId, booking_source: input.booking_source, booking_id: input.booking_id,
      assignment_id: input.assignment_id, recipient: message.recipient, actor: String(actor), fingerprint: message.fingerprint,
    });
    if (insertError) return res.status(409).json({ error: insertError.code === '23505'
      ? 'A send for this registrant and survey is already pending. Do not resend until its outcome is confirmed.'
      : 'Survey email could not be recorded. No email was sent.' });
    const finalize = async (status, providerMessageId = null) => {
      const { data, error } = await db.from('registrant_survey_delivery').update({
        status, provider_message_id: providerMessageId, updated_at: new Date().toISOString(),
      }).eq('tenant_id', ctx.tenantId).eq('id', input.request_id).eq('status', 'pending').select('id').maybeSingle();
      return !error && !!data;
    };
    const revoke = () => (deps.setSurveyGrantDelivery || setCertificateSurveyGrantsDelivery)({
      db, deliveryId: input.request_id, deliveryKind: 'registrant', status: 'failed',
    });
    // The personal link is bound to this pending delivery and only works once
    // the delivery is accepted. A resend reuses the attendee's entitlement.
    let email;
    try {
      email = invitation.completed
        // Already answered by any route: send the acknowledgement, mint nothing.
        ? render(null)
        : render(await mintPersonalLink(deps, db, invitation, message.recipient, input.request_id));
    } catch (error) {
      // No email was attempted: record the failure and withdraw any link.
      const recorded = await finalize('failed');
      try { await revoke(); } catch {
        return res.status(503).json({ error: 'The survey link could not be withdrawn. Do not send again until an administrator has checked the delivery record.' });
      }
      if (!recorded) return res.status(503).json({ error: 'Delivery could not be confirmed. Do not send again until an administrator has checked the delivery record.' });
      return res.status(409).json({ error: error.message || 'Survey invitation could not be prepared. No email was sent.' });
    }
    // Never automatically replay an uncertain provider outcome. Provider
    // tracking stays off so the personal link is never rewritten or logged.
    let result;
    try {
      result = await (deps.send || sendEmail)({
        tenantId: ctx.tenantId, to: message.recipient, subject: email.subject,
        html: email.html, text: email.text, skipFooter: true, enableTracking: false, disableTracking: true,
        registrantSurveyDelivery: input.request_id,
      });
    } catch { result = { success: false }; }
    const status = result?.success ? 'accepted' : result?.notSubmitted ? 'failed' : 'unknown';
    const finalized = await finalize(status, result?.messageId || result?.id || null);
    if (status === 'failed') {
      try { await revoke(); } catch {
        return res.status(503).json({ error: 'The failed send was recorded but its survey link could not be withdrawn. Do not send again until an administrator has checked the delivery record.' });
      }
    }
    if (!finalized || status !== 'accepted') return res.status(503).json({
      error: status === 'failed' && finalized
        ? 'The email provider did not accept this survey email. Its survey link has been withdrawn; you can send it again.'
        : 'Delivery could not be confirmed. Do not send again until an administrator has checked the delivery record.',
    });
    return res.status(200).json({ sent: true, already_responded: invitation.completed });
  } catch (error) {
    return res.status(409).json({ error: error.message || 'Survey invitation could not be prepared.' });
  }
}

export default packageGated(handleRegistrantSurveyEmail);

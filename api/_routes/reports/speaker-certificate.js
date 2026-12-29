// Manual speaker certificate preview, test-send, and confirmed email delivery
// for /eventregistrationreport. Mirrors api/reports/attendee-cpd-certificate.js.
import { createHash } from 'node:crypto';
import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { sendEmail } from '../../_lib/emailService.js';
import { SPEAKER_CERTIFICATE_BUCKET } from '../../_lib/speakerRecognition.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function validEmail(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 254 && EMAIL_RE.test(trimmed) ? trimmed : null;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const publicSpeakerDelivery = row => row ? {
  id: row.id,
  status: row.status,
  recipient: row.recipient,
  created_at: row.created_at,
  updated_at: row.updated_at,
  error: row.error || null,
  provider_message_id: row.provider_message_id || null,
} : null;

async function latestDelivery(db, tenantId, recognitionId, purpose = 'speaker') {
  const { data, error } = await db
    .from('speaker_certificate_delivery')
    .select('id,status,recipient,created_at,updated_at,error,provider_message_id')
    .eq('tenant_id', tenantId)
    .eq('recognition_id', recognitionId)
    .eq('purpose', purpose)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) {
      return { delivery: null, auditAvailable: false };
    }
    throw error;
  }
  return { delivery: data, auditAvailable: true };
}

async function resolveSpeakerCertificate(db, { tenantId, recognitionId }) {
  const { data: rec, error } = await db
    .from('speaker_recognition')
    .select('id,tenant_id,event_type,event_id,agenda_item_id,speaker_id,member_id,status,certificate_status,certificate_template_id,snapshot,pdf_path,pdf_sha256,issued_at,error')
    .eq('tenant_id', tenantId)
    .eq('id', recognitionId)
    .maybeSingle();
  if (error) throw error;
  if (!rec) {
    const err = new Error('Speaker certificate record not found');
    err.status = 404;
    throw err;
  }

  const [{ data: speaker, error: speakerErr }, memberRes] = await Promise.all([
    db.from('speaker')
      .select('id,full_name,email,organization,member_id')
      .eq('tenant_id', tenantId)
      .eq('id', rec.speaker_id)
      .maybeSingle(),
    rec.member_id
      ? db.from('member')
          .select('id,first_name,last_name,email')
          .eq('tenant_id', tenantId)
          .eq('id', rec.member_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (speakerErr) throw speakerErr;
  if (memberRes.error) throw memberRes.error;

  const member = memberRes.data || null;
  const snapshot = rec.snapshot || {};
  const speakerName = speaker?.full_name
    || snapshot.speaker_name
    || (member ? `${member.first_name || ''} ${member.last_name || ''}`.trim() : '')
    || 'Speaker';
  const eventName = snapshot.event_title || 'Event';
  const agendaDescription = snapshot.agenda_description || null;
  const templateName = snapshot.template?.name || null;

  // Allow any speaker with a valid email address (linked member or external speaker).
  const recipient = validEmail(speaker?.email)
    || validEmail(member?.email)
    || validEmail(snapshot.speaker_email)
    || null;

  const isIssued = rec.status === 'active'
    && rec.certificate_status === 'issued'
    && rec.pdf_path === `${tenantId}/${rec.id}.pdf`
    && /^[a-f0-9]{64}$/.test(rec.pdf_sha256 || '');

  let reason = null;
  if (rec.status !== 'active') reason = 'recognition_revoked';
  else if (!rec.certificate_template_id) reason = 'no_template';
  else if (rec.certificate_status === 'pending') reason = 'certificate_pending';
  else if (rec.certificate_status === 'error') reason = rec.error || 'certificate_error';
  else if (!isIssued) reason = 'certificate_unavailable';

  const activityTitle = agendaDescription ? `${eventName} — ${agendaDescription}` : eventName;
  const subject = `Your speaker certificate — ${activityTitle}`;
  const html = [
    `<p>Dear ${escapeHtml(speakerName)},</p>`,
    `<p>Thank you for speaking at <strong>${escapeHtml(activityTitle)}</strong>.</p>`,
    `<p>Your speaker certificate is attached to this email as a PDF.</p>`,
  ].join('');
  const text = `Dear ${speakerName},\n\nThank you for speaking at ${activityTitle}.\n\nYour speaker certificate is attached to this email as a PDF.`;

  const emailMessage = { subject, html, text };
  const fingerprint = createHash('sha256').update(JSON.stringify({
    recognition_id: rec.id,
    tenant_id: tenantId,
    status: rec.status,
    certificate_status: rec.certificate_status,
    pdf_sha256: rec.pdf_sha256 || null,
    recipient: recipient ? recipient.toLowerCase() : null,
    speaker_name: speakerName,
    event_name: eventName,
    agenda_description: agendaDescription,
    subject,
    html,
  })).digest('hex');

  const canSend = isIssued && Boolean(recipient);
  const sendReason = !isIssued
    ? reason
    : !recipient
      ? 'missing_recipient'
      : null;

  return {
    recognition: rec,
    speaker_name: speakerName,
    recipient,
    event_name: eventName,
    agenda_description: agendaDescription,
    template_name: templateName,
    available: isIssued,
    reason,
    fingerprint,
    can_send: canSend,
    send_reason: sendReason,
    email_message: emailMessage,
    provenance: {
      recognition_id: rec.id,
      event_type: rec.event_type,
      event_id: rec.event_id,
      agenda_item_id: rec.agenda_item_id || null,
      speaker_id: rec.speaker_id,
      member_id: rec.member_id || null,
      pdf_sha256: rec.pdf_sha256 || null,
      template_name: templateName,
      speaker_name: speakerName,
      event_name: eventName,
      recipient,
    },
  };
}

async function downloadVerifiedSpeakerPdf(db, resolved) {
  const { recognition } = resolved;
  const stored = await db.storage.from(SPEAKER_CERTIFICATE_BUCKET).download(recognition.pdf_path);
  if (stored.error || !stored.data) throw new Error('Speaker certificate PDF is unavailable in storage');
  const bytes = Buffer.from(await stored.data.arrayBuffer());
  if (bytes.subarray(0, 5).toString() !== '%PDF-'
    || createHash('sha256').update(bytes).digest('hex') !== recognition.pdf_sha256) {
    throw new Error('Speaker certificate PDF integrity check failed');
  }
  return bytes;
}

export async function handleSpeakerCertificate(req, res, deps = {}) {
  const db = deps.db || supabase;
  const resolve = deps.resolve || resolveSpeakerCertificate;
  const downloadPdf = deps.downloadPdf || downloadVerifiedSpeakerPdf;
  res.setHeader?.('Cache-Control', 'private, no-store');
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
    const recognitionId = input?.recognition_id;
    if (!UUID.test(recognitionId || '')) {
      return res.status(400).json({ error: 'A valid recognition_id is required' });
    }

    const isTest = req.method === 'POST' && input?.action === 'test-send';
    if (req.method === 'POST' && !['preview', 'email-preview', 'test-send', 'send'].includes(input?.action)) {
      return res.status(400).json({ error: 'action must be preview, email-preview, test-send or send' });
    }

    const identity = { tenantId: context.tenantId, recognitionId };
    const resolved = await resolve(db, identity);
    const { delivery: latest, auditAvailable } = await latestDelivery(db, context.tenantId, recognitionId, 'speaker');
    const blocked = latest && ['pending', 'unknown'].includes(latest.status);

    const metadata = {
      recognition_id: recognitionId,
      speaker_name: resolved.speaker_name,
      recipient: resolved.recipient,
      event_name: resolved.event_name,
      agenda_description: resolved.agenda_description,
      template_name: resolved.template_name,
      certificate_status: resolved.recognition.certificate_status,
      issued_at: resolved.recognition.issued_at || null,
      available: resolved.available,
      reason: resolved.reason,
      fingerprint: resolved.fingerprint,
      can_preview_email: resolved.available && Boolean(resolved.recipient),
      can_send: resolved.can_send && !blocked && auditAvailable,
      send_reason: !auditAvailable
        ? 'Speaker certificate email delivery requires a database update before sending.'
        : blocked
          ? 'A previous send is pending or its provider outcome is unknown. Reconcile it before sending again.'
          : resolved.send_reason || resolved.reason,
      delivery_audit_available: auditAvailable,
      ...(!isTest ? { latest_delivery: publicSpeakerDelivery(latest) } : {}),
    };

    if (req.method === 'GET') return res.status(200).json(metadata);
    if (!resolved.available) return res.status(409).json({ error: resolved.reason || 'Speaker certificate is not available yet.', ...metadata });
    if (!input.expected_fingerprint || input.expected_fingerprint !== resolved.fingerprint) {
      return res.status(409).json({ error: 'Certificate data or recipient changed. Reload and preview before confirming.', ...metadata });
    }

    if (input.action === 'preview') {
      const pdf = await downloadPdf(db, resolved);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="speaker-certificate.pdf"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(pdf);
    }

    if (input.action === 'email-preview') {
      if (!resolved.can_send) return res.status(409).json({ error: resolved.send_reason || 'Speaker has no valid email address.' });
      const pdf = await downloadPdf(db, resolved);
      return res.status(200).json({
        recipient: resolved.recipient,
        subject: resolved.email_message.subject,
        html: resolved.email_message.html,
        text: resolved.email_message.text,
        attachment: {
          filename: 'speaker-certificate.pdf',
          content_type: 'application/pdf',
          bytes: pdf.length,
          sha256: createHash('sha256').update(pdf).digest('hex'),
        },
      });
    }

    if (!auditAvailable) {
      return res.status(503).json({ error: 'Speaker certificate email delivery requires a database update before sending.' });
    }

    const recipient = isTest ? validEmail(input.test_recipient) : resolved.recipient;
    if (isTest && !recipient) {
      return res.status(400).json({ error: 'Enter one valid test email address.' });
    }
    if (input.confirmed !== true || !UUID.test(input.request_id || '')) {
      return res.status(400).json({ error: 'Explicit confirmation and a UUID request_id are required' });
    }
    if (!isTest && !resolved.can_send) {
      return res.status(409).json({ error: resolved.send_reason || 'Speaker has no valid email address.' });
    }

    const { data: claim, error: claimError } = await db.rpc('claim_speaker_certificate_delivery', {
      p_tenant_id: context.tenantId,
      p_recognition_id: recognitionId,
      p_request_id: input.request_id,
      p_fingerprint: resolved.fingerprint,
      p_actor: deps.actor || (context.memberId ? `member:${context.memberId}` : `tenant_user:${context.tenantUserId}`),
      p_recipient: recipient,
      p_provenance: resolved.provenance,
      p_purpose: isTest ? 'test' : 'speaker',
      p_deliberate_resend: input.deliberate_resend === true,
    });
    if (claimError) throw claimError;
    if (!claim.claimed) {
      const delivery = publicSpeakerDelivery(claim.delivery);
      return res.status(claim.reason === 'retry' ? 200 : 409).json({
        success: delivery?.status === 'accepted',
        duplicate: claim.reason === 'retry',
        ...(isTest ? { test_delivery: delivery, test_recipient: recipient } : { latest_delivery: delivery }),
        error: claim.reason === 'retry'
          ? null
          : claim.reason === 'resend_required'
            ? 'This speaker has already had a certificate accepted by the email provider. Confirm a deliberate resend.'
            : 'A send is pending, unknown, or conflicts with this request. Do not retry blindly.',
      });
    }

    let outcome;
    let attempted = false;
    try {
      const pdf = await downloadPdf(db, resolved);
      const current = await resolve(db, identity);
      if (!current.available || (!isTest && !current.can_send) || current.fingerprint !== resolved.fingerprint) {
        throw new Error('Certificate data changed during preparation. Reload before confirming again.');
      }
      let emailMessage = current.email_message;
      if (isTest) {
        const warning = 'TEST EMAIL — Speaker certificate preview sent to an administrator test address. Speaker delivery status is unchanged.';
        emailMessage = {
          subject: `[TEST] ${emailMessage.subject}`,
          html: `<p><strong>${warning}</strong></p>${emailMessage.html}`,
          text: `${warning}\n\n${emailMessage.text}`,
          resolveTransactionalPreferences: false,
        };
      }
      attempted = true;
      const result = await (deps.send || sendEmail)({
        tenantId: context.tenantId,
        to: recipient,
        ...emailMessage,
        enableTracking: false,
        disableTracking: true,
        includeRenderedContent: true,
        attachments: [{ filename: 'speaker-certificate.pdf', data: pdf, contentType: 'application/pdf' }],
      });
      outcome = result.success
        ? { status: 'accepted', provider_message_id: result.id || result.messageId || null, error: null }
        : {
            status: result.ambiguousEffect || !result.status || Number(result.status) >= 500 ? 'unknown' : 'failed',
            error: result.error || 'Email provider did not confirm acceptance',
            provider_message_id: null,
          };
      if (result.success) {
        outcome.rendered_email = {
          subject: result.renderedSubject ?? emailMessage.subject,
          html: result.renderedHtml ?? emailMessage.html,
          text: result.renderedText ?? emailMessage.text ?? null,
          from: result.fromAddress || null,
          domain: result.domain || null,
        };
      }
    } catch (error) {
      outcome = {
        status: attempted ? 'unknown' : 'failed',
        error: error.message || 'Certificate preparation failed',
        provider_message_id: null,
      };
    }

    const { data: finished, error: finishError } = await db
      .from('speaker_certificate_delivery')
      .update({ ...outcome, updated_at: new Date().toISOString() })
      .eq('tenant_id', context.tenantId)
      .eq('id', claim.delivery.id)
      .eq('status', 'pending')
      .select('id,status,recipient,created_at,updated_at,error,provider_message_id')
      .single();

    if (finishError) {
      return res.status(503).json({
        error: 'The send outcome could not be recorded. Do not resend; reconcile the pending delivery first.',
      });
    }

    return res.status(outcome.status === 'accepted' ? 200 : 502).json({
      success: outcome.status === 'accepted',
      ...(isTest
        ? { test_recipient: recipient, test_delivery: publicSpeakerDelivery(finished) }
        : { latest_delivery: publicSpeakerDelivery(finished) }),
      message: outcome.status === 'accepted'
        ? (isTest
            ? 'Test email accepted. Speaker delivery history is unchanged.'
            : 'Accepted by the email provider; inbox delivery is not confirmed.')
        : undefined,
      error: outcome.error || undefined,
    });
  } catch (error) {
    console.error('[reports/speaker-certificate] Certificate request failed');
    return res.status(error.status || 500).json({
      error: error.status ? error.message : 'Unable to prepare the speaker certificate.',
    });
  }
}

export default function handler(req, res) {
  return handleSpeakerCertificate(req, res);
}

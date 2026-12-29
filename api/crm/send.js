import { getSession } from '../_lib/session.js';
import { supabase } from '../_lib/database.js';
import { sendEmail, quoteSenderHeaders } from '../_lib/emailService.js';
import { getTenantContext, hasAdminAccess } from '../_lib/tenantContext.js';
import { normalizeMemberEmailAddress, parseMemberEmailCc } from '../../shared/memberEmailRecipients.mjs';
import { JSDOM } from 'jsdom';
import { sanitizeSlotHtml } from '../_lib/slotHtmlSanitizer.js';

const ALLOWED_FIELDS = new Set([
  'memberId', 'tenantId', 'to', 'cc', 'subject', 'body', 'bodyType', 'senderMode',
]);

function isDeletedMember(member) {
  return /^deleted_.+@deleted\.local$/i.test(String(member?.email || ''));
}

async function personalSender(database, context) {
  const table = context.tenantUserId ? 'tenant_user' : 'member';
  const id = context.tenantUserId || context.memberId;
  if (!id) return null;
  const { data, error } = await database.from(table).select('id,first_name,last_name,email')
    .eq('tenant_id', context.tenantId).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data || isDeletedMember(data)) return null;
  try {
    const email = normalizeMemberEmailAddress(data.email);
    return { email, name: [data.first_name, data.last_name].filter(Boolean).join(' ') || email };
  } catch { return null; }
}

function senderParts(value) {
  const sender = String(value || '').trim();
  const displayAddress = sender.match(/^(.*?)\s*<([^<>]+)>$/);
  return displayAddress
    ? { address: displayAddress[2].trim(), name: displayAddress[1].trim() || null }
    : { address: sender, name: null };
}

function textToHtml(value) {
  return `<div style="white-space: pre-wrap;">${value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')}</div>`;
}

function prepareHtmlBody(value) {
  // The shared formatting allowlist removes active markup and unsafe hrefs.
  // CRM messages do not require arbitrary inline CSS or classes, which may
  // contain external resource URLs even on otherwise allowed elements.
  const document = new JSDOM(`<body>${sanitizeSlotHtml(value)}</body>`).window.document;
  const blocks = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE']);
  let plainText = '';
  function visit(node) {
    if (node.nodeType === 3) {
      plainText += node.nodeValue;
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.tagName === 'BR') {
      plainText += '\n';
      return;
    }
    node.removeAttribute('style');
    node.removeAttribute('class');
    for (const child of node.childNodes) visit(child);
    if (node.tagName === 'A') {
      const href = node.getAttribute('href');
      const label = node.textContent.trim();
      if (href && label && label !== href) plainText += ` (${href})`;
    }
    if (blocks.has(node.tagName)) plainText += '\n';
  }
  for (const child of document.body.childNodes) visit(child);
  const html = document.body.innerHTML.trim();
  const text = plainText.trim();
  // TipTap emits e.g. <p></p> for empty drafts. Decode entities via the
  // parser before checking so &#8203;, &nbsp;, and similar invisible-only
  // drafts cannot be sent as messages.
  const visible = document.body.textContent.replace(
    /[\s\p{Default_Ignorable_Code_Point}]/gu,
    '',
  );
  return { html, text, hasVisibleText: visible.length > 0 };
}

export async function handleCrmSend(req, res, dependencies = {}) {
  const database = dependencies.database || supabase;
  const loadContext = dependencies.getTenantContext || getTenantContext;
  const checkAdmin = dependencies.hasAdminAccess || hasAdminAccess;
  const loadSession = dependencies.getSession || getSession;
  const deliver = dependencies.sendEmail || sendEmail;

  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Tenant-Id');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });

  try {
    if (!database) return res.status(503).json({ error: 'Database not configured' });
    const context = await loadContext(req);
    if (!context?.isAuthenticated || !context.tenantId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }
    if (context.tenantMismatch || !(await checkAdmin(context))) {
      return res.status(403).json({ error: 'Administrator access required' });
    }
    if (!req.headers?.['x-tenant-id'] || req.headers['x-tenant-id'] !== context.tenantId) {
      return res.status(403).json({ error: 'Workspace context does not match' });
    }

    const sessionResult = await loadSession(req);
    const session = sessionResult?.data;
    if (!session?.tenantId || session.tenantId !== context.tenantId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json({ personalSender: await personalSender(database, context) });
    }

    const input = req.body;
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return res.status(400).json({ error: 'Invalid request body' });
    }
    const unsupported = Object.keys(input).filter(key => !ALLOWED_FIELDS.has(key));
    if (unsupported.length) {
      return res.status(400).json({ error: `Unsupported field: ${unsupported[0]}` });
    }

    const { memberId, tenantId, to, cc, subject, body, bodyType = 'text', senderMode = 'default' } = input;
    if (!['default', 'me'].includes(senderMode)) return res.status(400).json({ error: 'Invalid sender option' });
    let senderHeaders = {};
    if (senderMode === 'me') {
      const sender = await personalSender(database, context);
      if (!sender) return res.status(409).json({ error: 'Your sender details are unavailable. Select Default sender or refresh before sending.' });
      senderHeaders = await (dependencies.quoteSenderHeaders || quoteSenderHeaders)(context.tenantId, sender);
    }
    if (typeof memberId !== 'string' || !memberId.trim()) {
      return res.status(400).json({ error: 'memberId must be a non-empty string' });
    }
    if (typeof tenantId !== 'string' || !tenantId.trim()
      || tenantId !== context.tenantId || tenantId !== session.tenantId) {
      return res.status(403).json({ error: 'Workspace context does not match' });
    }
    if (typeof to !== 'string' || typeof subject !== 'string' || typeof body !== 'string') {
      return res.status(400).json({ error: 'to, subject, and body must be strings' });
    }
    if (!subject.trim() || !body.trim()) {
      return res.status(400).json({ error: 'Missing required fields: subject, body' });
    }
    if (/[\r\n]/.test(subject)) {
      return res.status(400).json({ error: 'Subject contains invalid header characters' });
    }
    if (!['text', 'html'].includes(bodyType)) {
      return res.status(400).json({ error: 'Invalid message options' });
    }
    const htmlBody = bodyType === 'html' ? prepareHtmlBody(body) : null;
    if (htmlBody && !htmlBody.hasVisibleText) {
      return res.status(400).json({ error: 'Missing required fields: subject, body' });
    }

    let clientTo;
    let ccAddresses;
    try {
      clientTo = normalizeMemberEmailAddress(to);
      ccAddresses = parseMemberEmailCc(cc);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }

    const { data: member, error: memberError } = await database
      .from('member')
      .select('id, email, tenant_id')
      .eq('id', memberId)
      .eq('tenant_id', context.tenantId)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!member || isDeletedMember(member)) {
      return res.status(404).json({ error: 'Member not found' });
    }

    let serverTo;
    try {
      serverTo = normalizeMemberEmailAddress(member.email);
    } catch {
      return res.status(409).json({
        error: 'Member does not have a valid email address',
        code: 'STALE_MEMBER_EMAIL',
      });
    }
    if (clientTo.toLowerCase() !== serverTo.toLowerCase()) {
      return res.status(409).json({
        error: 'Member email has changed; refresh before sending',
        code: 'MEMBER_EMAIL_CHANGED',
      });
    }

    let delivery;
    try {
      delivery = await deliver({
        to: serverTo,
        cc: ccAddresses.length ? ccAddresses : undefined,
        subject: subject.trim(),
        ...(bodyType === 'html'
          ? { html: htmlBody.html, text: htmlBody.text }
          : { text: body.trim(), html: textToHtml(body.trim()) }),
        tenantId: context.tenantId,
        ...senderHeaders,
        // CRM history must persist the exact final provider rendering. This is
        // deliberately opt-in so ordinary callers never receive message
        // content in sendEmail's result object.
        includeRenderedContent: true,
      });
    } catch {
      // Once the provider invocation starts, a thrown transport error may have
      // happened after Mailgun accepted the message. Never invite an automatic
      // or manual retry until delivery is checked.
      return res.status(502).json({
        error: 'Email delivery could not be confirmed. Do not retry until its status is verified.',
        code: 'MAILGUN_DELIVERY_UNKNOWN',
        deliveryUnknown: true,
        provider: {
          provider: 'mailgun',
          messageId: null,
          domain: null,
          fromAddress: null,
          fallback: false,
        },
      });
    }
    const provider = {
      provider: delivery.provider || 'mailgun',
      messageId: delivery.messageId || null,
      domain: delivery.domain || null,
      fromAddress: delivery.fromAddress || null,
      fallback: delivery.fallback === true,
    };

    if (!delivery.success) {
      const deliveryUnknown = delivery.ambiguousEffect === true;
      return res.status(502).json({
        error: deliveryUnknown
          ? 'Email delivery could not be confirmed. Do not retry until its status is verified.'
          : 'Email provider rejected the message',
        code: deliveryUnknown ? 'MAILGUN_DELIVERY_UNKNOWN' : 'MAILGUN_REJECTED',
        deliveryUnknown,
        provider,
      });
    }

    const sender = senderParts(delivery.fromAddress);
    const historySubject = typeof delivery.renderedSubject === 'string'
      ? delivery.renderedSubject
      : subject.trim();
    const historyBody = typeof delivery.renderedHtml === 'string'
      ? delivery.renderedHtml
      : (htmlBody ? htmlBody.html : body.trim());
    const historyPreviewSource = typeof delivery.renderedText === 'string'
      ? delivery.renderedText
      : (htmlBody ? htmlBody.text : historyBody.replace(/<[^>]*>/g, ''));
    let logError = null;
    try {
      const logResult = await database.from('member_email').insert({
        tenant_id: context.tenantId,
        member_id: memberId,
        microsoft_message_id: null,
        email_provider: provider.provider,
        provider_message_id: delivery.messageId,
        subject: historySubject,
        body_preview: historyPreviewSource.substring(0, 255),
        body_content: historyBody,
        body_content_type: 'html',
        from_address: sender.address,
        from_name: sender.name,
        to_addresses: [{ address: serverTo, name: null }],
        cc_addresses: ccAddresses.map(address => ({ address, name: null })),
        direction: 'outbound',
        is_read: true,
        is_draft: false,
        has_attachments: false,
        importance: 'normal',
        sent_at: new Date().toISOString(),
        // This is an Outlook-sync attribution field. A direct Mailgun send was
        // not synced by an Outlook identity, so leave it unset rather than
        // substituting an identity, tenant-user, or member ID.
        synced_by_identity_id: null,
      });
      logError = logResult?.error || null;
    } catch {
      logError = new Error('History write failed');
    }

    if (logError) {
      console.error('[CRM Send] Email accepted but history logging failed');
      return res.status(200).json({
        success: true,
        message: 'Email sent successfully',
        warning: 'Email was sent but could not be added to email history',
        deliveryUnknown: false,
        provider,
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Email sent successfully',
      deliveryUnknown: false,
      provider,
    });
  } catch {
    console.error('[CRM Send] Unexpected send failure');
    return res.status(500).json({ error: 'Failed to send email', deliveryUnknown: false });
  }
}

export default function handler(req, res) {
  return handleCrmSend(req, res);
}
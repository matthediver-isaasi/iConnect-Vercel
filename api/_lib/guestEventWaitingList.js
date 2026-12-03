import { createHash, randomBytes } from 'node:crypto';
import { normalizeWaitingRequest, buildGuestWaitingEntry } from './eventWaitingList.js';
import { createSlidingWindowLimiter } from './slidingWindowLimiter.js';
import { extractClientIp } from './signupRateLimit.js';

const HOUR = 60 * 60 * 1000;
export const GUEST_WAITING_TOKEN_TTL_MS = 365 * 24 * HOUR;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const guestWaitingJoinThrottle = createSlidingWindowLimiter({
  disabledEnv: 'WAITING_LIST_RATE_DISABLED',
  limits: {
    ip: { max: 10, windowMs: HOUR, message: 'Too many waiting list requests from this network. Please try again later.' },
    email: { max: 5, windowMs: 24 * HOUR, message: 'Too many waiting list requests for this email. Please try again tomorrow.' },
  },
});
export const guestWaitingRemovalThrottle = createSlidingWindowLimiter({
  disabledEnv: 'WAITING_LIST_RATE_DISABLED',
  limits: { ip: { max: 60, windowMs: HOUR, message: 'Too many requests. Please try again later.' } },
});

export const hashRemovalToken = token => createHash('sha256').update(token).digest('hex');
export const validRemovalToken = token => typeof token === 'string' && TOKEN_PATTERN.test(token);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function guestWaitingConfirmationEmail({ entry, event, tenant, removalUrl }) {
  const title = event.title || 'this event';
  const subject = `You're on the waiting list for ${title}`;
  const html = `<p>Hi ${escapeHtml(entry.first_name)},</p>
<p>Thanks for your interest in <strong>${escapeHtml(title)}</strong>. You're on the waiting list for the <strong>${escapeHtml(entry.ticket_name)}</strong> ticket.</p>
<p>We'll keep you informed of news and updates as further details become available. This is not a confirmed booking and no payment is required.</p>
<p>If you no longer want to hear about this event, you can remove yourself from the waiting list using this private link:</p>
<p><a href="${escapeHtml(removalUrl)}">Remove me from the waiting list</a></p>
<p>Please don't forward this email; anyone with the link can remove you.</p>
${tenant?.name ? `<p>${escapeHtml(tenant.name)}</p>` : ''}`;
  const text = `Hi ${entry.first_name},\n\nThanks for your interest in ${title}. You're on the waiting list for the ${entry.ticket_name} ticket. This is not a confirmed booking and no payment is required.\n\nTo remove yourself from the waiting list, open this private link:\n${removalUrl}\n`;
  return { subject, html, text };
}

const RPC_MESSAGES = [
  ['Registration retry differs', 409, 'This attempt was already submitted with different details'],
  ['Group membership', 401, 'Please log in as a member of this group to join its waiting list'],
  ['not accepting', 409, 'This waiting list is not accepting registrations'],
];

export function createGuestWaitingJoinHandler({ db, resolveTenant, verifyCaptcha, sendEmail, baseUrl,
  throttle = guestWaitingJoinThrottle, now = () => Date.now(), createToken = () => randomBytes(32).toString('base64url') }) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const tenant = await resolveTenant(req);
      if (!tenant?.id) return res.status(404).json({ error: 'Site not found' });
      const request = normalizeWaitingRequest(req.body);
      if (request.attendees.length !== 1) return res.status(400).json({ error: 'Guests can join the waiting list for one attendee at a time' });
      const ip = extractClientIp(req);
      const limited = throttle.check({ ip, email: request.attendees[0].email });
      if (!limited.ok) return res.status(429).json({ error: limited.error });
      const captcha = await verifyCaptcha(req.body?.captcha_token, { remoteIp: ip });
      if (!captcha.ok) return res.status(400).json({ error: 'Please complete the captcha check and try again' });
      const { event, entry } = await buildGuestWaitingEntry(db, tenant.id, request);
      const token = createToken();
      const tokenHash = hashRemovalToken(token);
      const { data, error } = await db.rpc('create_guest_event_waiting_registration', {
        p_tenant_id: tenant.id, p_event_id: request.event_id, p_event_kind: request.event_kind,
        p_idempotency_key: request.idempotency_key, p_request_hash: request.request_hash, p_entry: entry,
        p_removal_token_hash: tokenHash, p_removal_expires_at: new Date(now() + GUEST_WAITING_TOKEN_TTL_MS).toISOString(),
      });
      if (error) {
        if (error.code === '23505') return res.status(409).json({ error: 'This email is already on the waiting list for the selected ticket' });
        if (error.code === 'P0001') {
          const match = RPC_MESSAGES.find(([text]) => String(error.message || '').includes(text));
          return res.status(match?.[1] || 409).json({ error: match?.[2] || 'Waiting list registration changed. Refresh and try again.' });
        }
        throw error;
      }
      const row = Array.isArray(data) ? data[0] : data;
      if (!row?.registration_id || !['send', 'pending', 'already_sent'].includes(row.confirmation)) {
        throw new Error('Guest waiting registration was not recorded');
      }
      let confirmation = row.confirmation;
      if (confirmation === 'send') {
        // The entry is recorded; email failure must not undo it. This request
        // holds the delivery lease for its token until it marks or releases it.
        const lease = { p_tenant_id: tenant.id, p_registration_id: row.registration_id, p_token_hash: tokenHash };
        let delivered = false;
        try {
          const removalUrl = `${(await baseUrl(req, tenant)).replace(/\/$/, '')}/waiting-list-removal/${token}`;
          const result = await sendEmail({ to: entry.email, tenantId: tenant.id,
            ...guestWaitingConfirmationEmail({ entry, event, tenant, removalUrl }) });
          if (result?.success === false) throw new Error(result.error || 'Email not sent');
          delivered = true;
        } catch (emailError) {
          console.error('[Guest waiting list] confirmation email failed', emailError.message);
        }
        if (delivered) {
          const marked = await db.rpc('mark_guest_waiting_confirmation_sent', lease);
          // Not marked means this link is no longer the current one; report a
          // failure so the guest can request a working link.
          confirmation = !marked.error && marked.data === true ? 'sent' : 'failed';
          if (confirmation === 'failed') console.error('[Guest waiting list] confirmation not recorded', marked.error?.code || 'stale token');
        } else {
          confirmation = 'failed';
          const released = await db.rpc('release_guest_waiting_confirmation', lease);
          if (released.error) console.error('[Guest waiting list] lease release failed', released.error.code || released.error.message);
        }
      }
      return res.status(201).json({ registration_id: row.registration_id, joined: true, confirmation,
        email_sent: confirmation === 'sent' || confirmation === 'already_sent' });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ error: error.message });
      console.error('[Guest waiting list]', error.code || error.message);
      return res.status(503).json({ error: 'Waiting lists are temporarily unavailable. Please retry the same registration.' });
    }
  };
}

export function createGuestWaitingRemovalHandler({ db, resolveTenant, throttle = guestWaitingRemovalThrottle }) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const limited = throttle.check({ ip: extractClientIp(req) });
      if (!limited.ok) return res.status(429).json({ error: limited.error });
      const { token, action } = req.body || {};
      if (!['view', 'withdraw'].includes(action)) return res.status(400).json({ error: 'Choose an action' });
      if (!validRemovalToken(token)) return res.json({ state: 'invalid' });
      const tenant = await resolveTenant(req);
      if (!tenant?.id) return res.json({ state: 'invalid' });
      const tokenHash = hashRemovalToken(token);
      if (action === 'withdraw') {
        const { data, error } = await db.rpc('withdraw_guest_event_waiting_entry', { p_tenant_id: tenant.id, p_token_hash: tokenHash });
        if (error) throw error;
        if (!['removed', 'withdrawn', 'expired', 'invalid'].includes(data)) throw new Error('Unexpected withdrawal result');
        if (data !== 'removed') return res.json({ state: data });
      }
      const { data, error } = await db.rpc('read_guest_event_waiting_entry', { p_tenant_id: tenant.id, p_token_hash: tokenHash });
      if (error) throw error;
      const state = ['active', 'withdrawn', 'expired', 'invalid'].includes(data?.state) ? data.state : 'invalid';
      return res.json({ state, ...(action === 'withdraw' ? { removed: true } : {}),
        ...(state !== 'invalid' && data?.entry ? { entry: data.entry } : {}) });
    } catch (error) {
      console.error('[Guest waiting removal]', error.code || error.message);
      return res.status(503).json({ error: 'We could not load this waiting list link. Please try again.' });
    }
  };
}

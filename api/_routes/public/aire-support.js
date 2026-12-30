/**
 * iConnect Aire technical support requests, no sign-in and no workspace.
 * POST -> email the request, with any screenshot, to isaasi. Nothing is stored.
 */
import { randomUUID } from 'node:crypto';
import { sendEmail } from '../../_lib/emailService.js';
import { extractClientIp } from '../../_lib/signupRateLimit.js';
import { ENQUIRY_EMAIL } from '../../../shared/salesSite.js';
import { readSupportRequest, SCREENSHOT_BYTES } from '../../../shared/aireSupport.js';

const HOUR = 3_600_000;
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The file's own leading bytes, never the type or name the browser claims.
function imageKind(data) {
  const ascii = (from, to) => data.subarray(from, to).toString('latin1');
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return ['png', 'image/png'];
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return ['jpg', 'image/jpeg'];
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return ['webp', 'image/webp'];
  if (ascii(4, 8) === 'ftyp' && /^(heic|heix|mif1|heif)/.test(ascii(8, 12))) return ['heic', 'image/heic'];
  return null;
}

export function createAireSupportHandler({ email = sendEmail, now = () => Date.now() } = {}) {
  // Best effort: each server instance counts for itself.
  const recent = new Map();
  const tooMany = (key, max) => {
    const times = (recent.get(key) || []).filter((time) => time > now() - HOUR);
    recent.set(key, times);
    if (times.length >= max) return true;
    times.push(now());
    return false;
  };

  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const body = req.body || {};
      // A hidden field that people never see; only scripts fill it in.
      if (body.company_url) return res.status(400).json({ error: 'Your request could not be sent.' });
      const { values, errors } = readSupportRequest(body);
      if (errors) return res.status(400).json({ error: Object.values(errors)[0], errors });

      const attachments = [];
      if (body.screenshot) {
        const data = Buffer.from(String(body.screenshot), 'base64');
        const kind = data.length <= SCREENSHOT_BYTES ? imageKind(data) : null;
        if (!kind) {
          const message = 'Attach a PNG, JPEG, WebP or HEIC image of 3 MB or less.';
          return res.status(400).json({ error: message, errors: { screenshot: message } });
        }
        attachments.push({ filename: `screenshot.${kind[0]}`, data, contentType: kind[1] });
      }

      if (tooMany(`ip:${extractClientIp(req)}`, 5) || tooMany(`email:${values.email.toLowerCase()}`, 3) || tooMany('all', 60)) {
        return res.status(429).json({ error: `Too many requests. Please try again later, or email ${ENQUIRY_EMAIL}.` });
      }

      const reference = `AIRE-${randomUUID().slice(0, 8).toUpperCase()}`;
      const rows = [
        ['Reference', reference], ['Name', values.fullName], ['Email', values.email], ['Membership organisation', values.organisation],
        ['Device', values.deviceType], ['App version', values.appVersion || 'Not given'], ['Screenshot', attachments.length ? 'Attached' : 'None'],
      ];
      const sent = await email({
        to: ENQUIRY_EMAIL,
        replyTo: values.email,
        subject: `iConnect Aire support ${reference}: ${values.organisation}`.replace(/[\r\n]+/g, ' '),
        html: rows.map(([label, value]) => `<p><strong>${label}:</strong> ${escape(value)}</p>`).join('')
          + `<p><strong>Issue:</strong></p><p style="white-space:pre-wrap">${escape(values.description)}</p>`,
        attachments, systemEmail: true, skipFooter: true, disableTracking: true, resolveTransactionalPreferences: false,
      });
      // The email is the only copy, so never confirm a request that was not sent.
      if (!sent?.success) throw new Error(sent?.error || 'email not sent');
      return res.status(201).json({ reference });
    } catch (error) {
      console.error('[aire-support]', error.message);
      return res.status(500).json({ error: `Your request could not be sent. Please email ${ENQUIRY_EMAIL}.` });
    }
  };
}

export default createAireSupportHandler();

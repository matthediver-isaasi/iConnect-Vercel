/**
 * "Report" for member-written content in the iConnect Aire app. The caller has
 * already checked the reporter may see the content and read it from our own
 * records; this emails it to isaasi, who act on it. Nothing is stored.
 */
import { randomUUID } from 'node:crypto';
import { ENQUIRY_EMAIL } from '../../shared/salesSite.js';

export const REPORT_REASONS = Object.freeze({
  harassment: 'Harassment or bullying',
  hate: 'Hate speech or discrimination',
  sexual: 'Sexual or explicit content',
  spam: 'Spam or scam',
  other: 'Something else',
});

const HOUR = 3_600_000;
const recent = new Map(); // Best effort: each server instance counts for itself.
const fail = (status, message, code) => { throw Object.assign(new Error(message), { status, code }); };
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Forum posts are stored as HTML; show the words, never live markup.
const plain = (value) => String(value || '').replace(/<(br|\/p|\/li|\/div)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

export function readReport(input, codePrefix) {
  const reason = typeof input?.reason === 'string' ? input.reason : '';
  const details = typeof input?.details === 'string' ? input.details.trim() : '';
  if (!Object.hasOwn(REPORT_REASONS, reason)) fail(400, 'Choose a reason for the report.', `${codePrefix}_INVALID_REQUEST`);
  if (details.length > 1000) fail(400, 'Keep the details to 1,000 characters or fewer.', `${codePrefix}_INVALID_REQUEST`);
  return { reason, details };
}

export async function sendContentReport(db, report, deps = {}) {
  const { codePrefix, kind, tenantId, reason, details, reporter, author, context = [], content, imageUrls = [] } = report;
  const now = deps.now ? new Date(deps.now()).getTime() : Date.now();
  const key = `${tenantId}:${reporter.id || reporter.email || reporter.name}`;
  const times = (recent.get(key) || []).filter((time) => time > now - HOUR);
  if (times.length >= 20) fail(429, `Too many reports. Please email ${ENQUIRY_EMAIL}.`, `${codePrefix}_RATE_LIMITED`);
  recent.set(key, [...times, now]);

  const { data: tenant } = await db.from('tenant').select('name').eq('id', tenantId).maybeSingle();
  const reference = `REPORT-${randomUUID().slice(0, 8).toUpperCase()}`;
  const organisation = tenant?.name || tenantId;
  const rows = [
    ['Reference', reference], ['Organisation', organisation], ['Type', kind], ['Reason', REPORT_REASONS[reason]],
    ['Reported by', [reporter.name, reporter.email, reporter.id].filter(Boolean).join(' · ')],
    ['Written by', [author.name, author.id].filter(Boolean).join(' · ')],
    ...context, ...imageUrls.map((url) => ['Image', url]),
  ];
  const block = (title, text) => `<p><strong>${title}:</strong></p><p style="white-space:pre-wrap">${escape(text)}</p>`;
  const email = deps.email || (await import('./emailService.js')).sendEmail;
  const sent = await email({
    to: ENQUIRY_EMAIL,
    ...(reporter.email ? { replyTo: reporter.email } : {}),
    subject: `iConnect Aire content report ${reference}: ${organisation}`.replace(/[\r\n]+/g, ' '),
    html: rows.map(([label, value]) => `<p><strong>${escape(label)}:</strong> ${escape(value)}</p>`).join('')
      + block('Reported content', plain(content) || '(no text)') + (details ? block('Reporter’s comments', details) : ''),
    systemEmail: true, skipFooter: true, disableTracking: true, resolveTransactionalPreferences: false,
  }).catch((error) => ({ success: false, error: error.message }));
  // The email is the only copy, so never confirm a report that was not sent.
  if (!sent?.success) {
    console.error('[content-report] email not sent:', sent?.error);
    fail(503, `Your report could not be sent. Please try again or email ${ENQUIRY_EMAIL}.`, `${codePrefix}_UNAVAILABLE`);
  }
  return { reported: true, reference };
}

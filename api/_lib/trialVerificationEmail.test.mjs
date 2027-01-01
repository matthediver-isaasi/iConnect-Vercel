import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { sendEmail } from './emailService.js';
import {
  buildTrialVerificationEmail,
  expiryLabel,
  TRIAL_VERIFICATION_PREHEADER,
  TRIAL_VERIFICATION_SUBJECT,
} from './trialVerificationEmail.js';

const verifyUrl = 'https://iconn.app/signup-verify?token=abc-123&email=a%2Bb%40example.invalid&level=growth';
const input = {
  to: 'a+b@example.invalid', firstName: 'Sam', workspaceName: 'Sam Society', slug: 'sam-society',
  workspaceHostname: 'sam-society.iconn.app', verifyUrl, ttlMs: 60 * 60 * 1000,
};
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&amp;/g, '&');

async function deliver(options) {
  const sent = [];
  const result = await sendEmail(options, {
    client: { messages: { create: async (domain, message) => { sent.push({ domain, message }); return { id: '<x@example.invalid>' }; } } },
    getEmailFooter: async () => { throw new Error('no footer expected'); },
  });
  assert.equal(result.success, true);
  return sent[0];
}

test('the message leaves as iConnect from the platform address with tracking off', async () => {
  const { domain, message } = await deliver(buildTrialVerificationEmail(input));
  assert.equal(domain, 'mail.iconn.app');
  assert.equal(message.from, 'iConnect <noreply@mail.iconn.app>');
  assert.equal(message.subject, TRIAL_VERIFICATION_SUBJECT);
  assert.equal(message.subject, 'Verify your email to start your iConnect free trial');
  assert.ok(message.html.includes(`>${TRIAL_VERIFICATION_PREHEADER}</div>`));
  assert.equal(TRIAL_VERIFICATION_PREHEADER, 'Confirm your email address and finish setting up your new workspace.');
  for (const key of ['o:tracking', 'o:tracking-opens', 'o:tracking-clicks']) assert.equal(message[key], 'no', key);
  assert.equal(message['h:Reply-To'], undefined);
});

test('other system emails keep their sender, and the name option cannot change an address', async () => {
  const base = { to: 'x@example.invalid', subject: 's', html: '<p>h</p>', skipFooter: true, systemEmail: true };
  assert.equal((await deliver({ ...base, from: 'Else <else@example.invalid>' })).message.from, 'ICONN <noreply@mail.iconn.app>');
  assert.equal((await deliver({ ...base, systemSenderName: 'Evil <evil@example.invalid>\r\n' })).message.from,
    'Evil evil@example.invalid <noreply@mail.iconn.app>');
});

test('button, fallback link and plain text carry the same address', () => {
  const { html, text } = buildTrialVerificationEmail(input);
  const links = [...html.matchAll(/href="([^"]*)"/g)].map((m) => decode(m[1])).filter((u) => u.includes('signup-verify'));
  assert.deepEqual(links, [verifyUrl, verifyUrl]);
  assert.ok(decode(html).includes(`>${verifyUrl}</a>`));
  assert.ok(text.includes(`\n${verifyUrl}\n`));
  assert.ok(!html.includes('&amp;amp;'));
  for (const leftover of ['EXAMPLE_ONLY', '#preview-only', 'self-service-10', 'Hi Mat']) assert.ok(!html.includes(leftover), leftover);
});

test('user-typed values are escaped in HTML and left exactly as typed', async () => {
  const hostile = buildTrialVerificationEmail({ ...input, firstName: '<img src=x>', workspaceName: 'A & "B" {{unsubscribe_link}} $&' });
  const { message } = await deliver(hostile);
  assert.ok(message.html.includes('Hi &lt;img src=x&gt;,'));
  assert.ok(message.html.includes('A &amp; &quot;B&quot; {{unsubscribe_link}} $&amp;'));
  assert.ok(message.text.includes('Hi <img src=x>,'));
  assert.ok(message.text.includes('A & "B" {{unsubscribe_link}} $&'));
});

test('blank names fall back and the expiry follows the token lifetime', () => {
  const { html, text } = buildTrialVerificationEmail({ ...input, firstName: '  ', workspaceName: '' });
  for (const part of [decode(html), text]) {
    assert.ok(part.includes('Hi there,'));
    assert.ok(part.includes('this link expires in 1 hour.'));
  }
  assert.ok(html.includes('>sam-society</p>'));
  assert.ok(text.includes('Your new workspace:\nsam-society\nsam-society.iconn.app'));
  assert.equal(expiryLabel(30 * 60 * 1000), '30 minutes');
  assert.equal(expiryLabel(2 * 60 * 60 * 1000), '2 hours');
});

test('signup-start sends this template with the chosen level and never logs the link', async (t) => {
  const sent = [];
  let row;
  mock.module('./database.js', { namedExports: { supabase: { from: () => ({
    update: () => ({ eq: () => ({ ilike: async () => ({}) }) }),
    insert: async (value) => { row = value; return {}; },
  }) } } });
  mock.module('./emailService.js', { namedExports: { sendEmail: async (options) => { sent.push(options); return { success: true }; } } });
  mock.module('./captcha.js', { namedExports: { verifyCaptcha: async () => ({ ok: true }) } });
  mock.module('./provisionTenantService.js', { namedExports: { validateProvisionInput: async () => [], checkSlugAvailability: async () => true } });
  const logs = [];
  for (const method of ['log', 'warn', 'error']) t.mock.method(console, method, (...args) => logs.push(args.join(' ')));
  const { default: handler } = await import('../_routes/public/signup-start.js');
  const res = { status() { return this; }, json(body) { this.body = body; return this; } };
  await handler({ method: 'POST', headers: { host: 'dev.iconn.app' }, body: {
    tenantName: 'Sam Society', slug: 'sam-society', adminEmail: 'Sam@Example.invalid',
    adminFirstName: 'Sam', adminLastName: 'Lee', password: 'long-password', level: 'growth',
  } }, res);
  assert.equal(res.body.ok, true);
  assert.equal(sent.length, 1);
  const url = `https://dev.iconn.app/signup-verify?token=${row.verification_token}&email=sam%40example.invalid&level=growth`;
  assert.ok(sent[0].text.includes(`\n${url}\n`));
  assert.ok(sent[0].text.includes('sam-society.dev.iconn.app'));
  assert.equal(sent[0].systemSenderName, 'iConnect');
  assert.equal(sent[0].disableTracking, true);
  assert.ok(!logs.join('\n').includes(row.verification_token));
});

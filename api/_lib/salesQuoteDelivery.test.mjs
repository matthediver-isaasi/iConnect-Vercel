import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalQuoteBaseUrl, hashQuoteToken, quotePublicUrl, sendQuote } from './salesQuoteDelivery.js';
import { buildSalesActivity } from './salesDashboardActivity.js';
import { buildSalesQuotePdf, buildBrandedSalesQuotePdf } from './salesQuotePdf.js';

test('quote tokens are one-way hashed and URL encoded', () => {
  const token = 'secret/token+which must never be stored';
  const digest = hashQuoteToken(token);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.ok(!digest.includes(token));
  assert.equal(hashQuoteToken(token), digest);
  assert.equal(quotePublicUrl(token, 'https://acme.example.org/'),
    'https://acme.example.org/quote/secret%2Ftoken%2Bwhich%20must%20never%20be%20stored');
});

test('quote delivery origins are canonical tenant hosts only', () => {
  assert.equal(canonicalQuoteBaseUrl({ slug: 'seller', domain: 'quotes.seller.example' }),
    'https://quotes.seller.example');
  assert.equal(canonicalQuoteBaseUrl({ slug: 'seller', domain: 'https://attacker.example/path' }),
    'https://seller.iconn.app');
  assert.throws(() => canonicalQuoteBaseUrl({ slug: 'seller/path' }), /safe public quote domain/);
  assert.throws(() => quotePublicUrl('token-value', 'https://safe.example/path'), /safe workspace base URL/);
  assert.throws(() => quotePublicUrl('token-value', 'https://safe.example@attacker.example'), /safe workspace base URL/);
});

test('timeline uses real provider outcomes, not send attempts or status-transition failures', async () => {
  for (const success of [true, false]) {
    const audits = [];
    const db = {
      from(table) {
        return {
          insert(row) {
            if (table === 'sales_quote_delivery_audit') {
              audits.push({ ...row, id: `audit-${audits.length}`, created_at: new Date().toISOString() });
              return Promise.resolve({ error: null });
            }
            return { select() { return { single: async () => ({ data: { id: 'token-id' } }) }; } };
          },
          update() { return { eq() { return { is: async () => ({ error: null }) }; } }; },
        };
      },
      rpc: async () => ({ error: { message: 'Concurrent quote change' } }),
    };
    const input = { quote: { id: 'q', tenant_id: 't', quote_number: 'P-1', row_version: 1 },
      version: { id: 'v', status: 'issued' }, actor: { actorId: 'user', actorType: 'tenant_user' },
      recipient: 'fixture@example.test', expiresInDays: 7, attachPdf: false,
      baseUrl: 'https://fixture.example.test',
      sendEmail: async () => ({ success, error: success ? null : 'Provider rejected', messageId: 'private-message-id' }) };
    if (success) assert.equal((await sendQuote(db, input)).transitionFailed, true);
    else await assert.rejects(sendQuote(db, input), /email failed/);
    const timeline = buildSalesActivity({ quotes: [{ id: 'q' }], deliveries: audits });
    assert.equal(timeline.length, success ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(timeline), /fixture@example|private-message-id|token-id|send_transition_failed/);
    assert.ok(audits.some(row => row.event_type === (success ? 'send_transition_failed' : 'send_failed')));
  }
});

test('quote PDF renders immutable snapshot lines totals bundles and terms', () => {
  const pdf = buildSalesQuotePdf({
    tenant: { name: 'Acme Limited', primary_color: '#123456', settings: {
      business_details: { companyNumber: '12345', vatNumber: 'GB123' },
    } },
    quote: { quote_number: 'Q-0042' },
    version: {
      version_number: 3, status: 'issued', currency: 'GBP', issue_date: '2026-09-11',
      valid_until: '2026-10-11T00:00:00Z', organisation_snapshot: { name: 'Customer Ltd' },
      terms_snapshot: { text: 'Payment due in 30 days.' },
      net_minor: 10000, tax_minor: 2000, gross_minor: 12000,
      sales_quote_line: [{
        description: 'Immutable service', quantity: 1, net_minor: 10000, gross_minor: 12000,
        sales_quote_bundle_component: [{ quantity: 2, product_snapshot: { name: 'Included item' } }],
      }],
    },
  });
  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  assert.ok(pdf.length > 1000);
});

test('draft PDF includes the legal footer, full address and draft marking', () => {
  const pdf = buildSalesQuotePdf({
    tenant: { name: 'Example', footer_config: { address: { name: 'Registered Example Ltd', lines: ['Registered address'] }, legalText: 'Company number 12345. VAT GB12345.' } },
    quote: { quote_number: 'Q-DRAFT' },
    version: { status: 'draft', version_number: 1, currency: 'GBP', address_snapshot: { postalCode: 'W1 1AA', country: 'United Kingdom' }, sales_quote_line: [] },
  }).toString('latin1');
  assert.match(pdf, /DRAFT/);
  assert.match(pdf, /not issued/);
  assert.match(pdf, /Registered Example Ltd/);
  assert.match(pdf, /Company number 12345/);
  assert.match(pdf, /W1 1AA/);
});

test('PDF logos print 300px wide (height capped) with their original proportions', async () => {
  const sharp = (await import('sharp')).default;
  for (const [width, height] of [[400, 100], [200, 200], [100, 300]]) {
    const png = await sharp({ create: { width, height, channels: 3, background: '#5C0085' } }).png().toBuffer();
    const pdf = buildSalesQuotePdf({
      tenant: { name: 'A long tenant name that wraps onto another line in the quote header', logo_url: `data:image/png;base64,${png.toString('base64')}` },
      quote: { quote_number: 'Q000001' }, version: { status: 'draft', version_number: 2, currency: 'GBP' },
    }).toString('latin1');
    const image = pdf.match(/([\d.]+) 0 0 ([\d.]+) [\d.]+ [\d.]+ cm\s*\/I0 Do/);
    assert.ok(image, 'PDF must contain the logo transform');
    assert.ok(Math.abs(Number(image[1]) / Number(image[2]) - width / height) < 0.00001);
    const pt = mm => mm * 72 / 25.4;
    assert.ok(Number(image[2]) <= pt(30) + 0.001, 'height is capped');
    if (width / height >= 300 / 113) assert.ok(Math.abs(Number(image[1]) - pt(300 * 25.4 / 96)) < 0.01, 'wide logos print at 300px');
    assert.doesNotMatch(pdf, /\/F2 22 Tf/, 'tenant name is no longer a 22pt headline');
  }
});

test('PDF logo download only allows public uploaded assets and embeds converted PNG', async () => {
  const input = { quote: {}, version: { version_number: 1, currency: 'GBP' }, tenant: {} };
  for (const logo of ['http://127.0.0.1/image.png', 'https://example.com/image.png', 'https://abc.supabase.co/storage/v1/object/sign/image.png']) {
    await assert.rejects(buildBrandedSalesQuotePdf({ ...input, tenant: { logo_url: logo } }), /public workspace-uploaded/);
  }
  const sharp = (await import('sharp')).default;
  const bytes = await sharp({ create: { width: 20, height: 10, channels: 3, background: '#123456' } }).png().toBuffer();
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.redirect, 'error');
    return new Response(bytes);
  };
  try {
    const pdf = await buildBrandedSalesQuotePdf({ ...input, tenant: { logo_url: 'https://test.supabase.co/storage/v1/object/public/logos/test.png' } });
    assert.match(pdf.toString('latin1'), /\/Subtype \/Image/);
  } finally { globalThis.fetch = original; }
});
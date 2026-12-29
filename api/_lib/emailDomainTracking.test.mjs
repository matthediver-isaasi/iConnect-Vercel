import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  MAILGUN_WEBHOOK_EVENTS,
  buildPersistedWebhookStatus,
  getEmailDomainVerificationStatus,
  getTrackingHttpsStatus,
  reconcileMailgunTrackingHttps,
  requestTrackingCertificate,
  withTrackingCertificateRequest,
  reconcileMailgunWebhooks,
  resolveTrackingHostname,
  resolveFinalTrackingReconciliation,
  verifyEmailDomain,
  verifyTrackingTlsCertificate,
} from './emailDomainService.js';
import { getEmailDomainWebhookDisplayState } from '../../shared/emailDomainWebhooks.js';
import {
  mapWithConcurrency,
  reconcileSendingDomainStatus,
} from '../_routes/functions/backfill-mailgun-tracking-https.js';

const trackingRecord = {
  record_type: 'CNAME',
  name: 'email.example.org',
  value: 'eu.mailgun.org',
  valid: 'valid',
};
const tlsReady = async () => ({ ready: true, error: null });

function fakeTlsConnector(outcome, capture) {
  return (options, onSecureConnect) => {
    capture.options = options;
    const socket = new EventEmitter();
    socket.setTimeout = (timeout, callback) => {
      capture.timeout = timeout;
      capture.timeoutCallback = callback;
    };
    socket.destroy = () => {
      capture.destroyed = true;
    };
    queueMicrotask(() => {
      if (outcome.ready) {
        onSecureConnect();
      } else {
        const error = new Error(outcome.error);
        error.code = outcome.code;
        socket.emit('error', error);
      }
    });
    return socket;
  };
}

function fakeClient(domainStates, updateError = null) {
  let index = 0;
  const updates = [];
  return {
    updates,
    domains: {
      get: async () => domainStates[Math.min(index++, domainStates.length - 1)],
      update: async (domain, data) => {
        updates.push({ domain, data });
        if (updateError) throw updateError;
        return domainStates[domainStates.length - 1];
      },
    },
  };
}

test('new or already HTTPS active domains are ready without an update', async () => {
  const client = fakeClient([{ web_scheme: 'https', state: 'active', sending_dns_records: [trackingRecord] }]);
  const result = await reconcileMailgunTrackingHttps('email.example.org', client, tlsReady);
  assert.equal(result.success, true);
  assert.equal(result.tracking_tls_ready, true);
  assert.equal(result.changed, false);
  assert.deepEqual(client.updates, []);
});

test('legacy HTTP domain is upgraded idempotently to HTTPS', async () => {
  const client = fakeClient([
    { web_scheme: 'http', state: 'active', sending_dns_records: [trackingRecord] },
    { web_scheme: 'https', state: 'active', sending_dns_records: [trackingRecord] },
  ]);
  const result = await reconcileMailgunTrackingHttps('email.example.org', client, tlsReady);
  assert.equal(result.success, true);
  assert.equal(result.changed, true);
  assert.equal(result.tracking_scheme, 'https');
  assert.deepEqual(client.updates, [{ domain: 'email.example.org', data: { web_scheme: 'https' } }]);
});

test('failed HTTPS upgrade reports DNS and certificate action', async () => {
  const domain = {
    web_scheme: 'http',
    state: 'unverified',
    sending_dns_records: [{ record_type: 'CNAME', name: 'email.example.org', value: 'mailgun.org', valid: false }],
  };
  const client = fakeClient([domain], new Error('certificate unavailable'));
  const result = await reconcileMailgunTrackingHttps('email.example.org', client);
  assert.equal(result.success, false);
  assert.equal(result.tracking_tls_ready, false);
  assert.match(result.tracking_tls_action, /DNS records/);
  assert.equal(result.tracking_tls_dns_records[0].name, 'email.example.org');
});

test('active HTTP domain never appears fully ready', () => {
  const status = getTrackingHttpsStatus({ web_scheme: 'http', state: 'active' });
  assert.equal(status.tracking_tls_ready, false);
  assert.equal(status.tracking_tls_status, 'pending');
});

test('active HTTPS domain with pending tracking DNS cannot become ready', async () => {
  const pendingRecord = { ...trackingRecord, valid: 'unknown' };
  const client = fakeClient([{ web_scheme: 'https', state: 'active', sending_dns_records: [pendingRecord] }]);
  const result = await reconcileMailgunTrackingHttps('mg.example.org', client, tlsReady);
  assert.equal(result.mailgun_domain_active, true);
  assert.equal(result.tracking_dns_valid, false);
  assert.equal(result.tracking_certificate_ready, true);
  assert.equal(result.tracking_tls_ready, false);
  assert.match(result.tracking_tls_action, /Correct the tracking DNS record/);
});

test('legacy boolean DNS validity remains compatible', async () => {
  const client = fakeClient([{
    web_scheme: 'https',
    state: 'active',
    sending_dns_records: [{ ...trackingRecord, valid: true }],
  }]);
  const result = await reconcileMailgunTrackingHttps('mg.example.org', client, tlsReady);
  assert.equal(result.tracking_dns_valid, true);
  assert.equal(result.tracking_tls_ready, true);
});

test('tracking hostname comes from the Mailgun tracking CNAME, not the sending domain', () => {
  const domain = {
    name: 'mg.example.org',
    sending_dns_records: [
      { record_type: 'TXT', name: 'mg.example.org', value: 'v=spf1 include:mailgun.org' },
      { record_type: 'CNAME', name: 'email.example.org', value: 'eu.mailgun.org' },
    ],
  };
  assert.equal(resolveTrackingHostname(domain), 'email.example.org');
});

test('unrelated or ambiguous CNAME records are never accepted as the tracking hostname', () => {
  assert.equal(resolveTrackingHostname({
    sending_dns_records: [{ record_type: 'CNAME', name: 'www.example.org', value: 'example.vercel-dns.com', valid: true }],
  }), null);
  assert.equal(resolveTrackingHostname({
    sending_dns_records: [
      trackingRecord,
      { ...trackingRecord, name: 'email2.example.org' },
    ],
  }), null);
});

test('active HTTPS domain is not ready when certificate is for the Mailgun origin', async () => {
  const client = fakeClient([{ web_scheme: 'https', state: 'active', sending_dns_records: [trackingRecord] }]);
  const result = await reconcileMailgunTrackingHttps('mg.example.org', client, async hostname => ({
    ready: false,
    code: 'ERR_TLS_CERT_ALTNAME_INVALID',
    error: `Hostname/IP does not match certificate's altnames: Host: ${hostname}. is not in the cert's altnames: DNS:eu.mailgun.org`,
  }));
  assert.equal(result.success, false);
  assert.equal(result.tracking_hostname, 'email.example.org');
  assert.equal(result.tracking_dns_valid, true);
  assert.equal(result.tracking_certificate_ready, false);
  assert.equal(result.tracking_tls_ready, false);
  assert.equal(result.tracking_tls_status, 'error');
  assert.match(result.tracking_tls_action, /contact Mailgun support/);
});

test('active HTTPS domain becomes ready only with a valid custom-host certificate', async () => {
  const client = fakeClient([{ web_scheme: 'https', state: 'active', sending_dns_records: [trackingRecord] }]);
  const result = await reconcileMailgunTrackingHttps('mg.example.org', client, tlsReady);
  assert.equal(result.tracking_hostname, 'email.example.org');
  assert.equal(result.tracking_certificate_ready, true);
  assert.equal(result.tracking_tls_ready, true);
});

test('live TLS verifier requires trust and exact SNI hostname', async () => {
  const capture = {};
  const result = await verifyTrackingTlsCertificate(
    'email.example.org',
    3210,
    fakeTlsConnector({ ready: true }, capture),
  );
  assert.deepEqual(capture.options, {
    host: 'email.example.org',
    port: 443,
    servername: 'email.example.org',
    rejectUnauthorized: true,
  });
  assert.equal(capture.timeout, 3210);
  assert.equal(capture.destroyed, true);
  assert.deepEqual(result, { ready: true, error: null });
});

test('live TLS verifier preserves certificate hostname mismatch failures', async () => {
  const capture = {};
  const result = await verifyTrackingTlsCertificate(
    'email.example.org',
    8000,
    fakeTlsConnector({
      ready: false,
      code: 'ERR_TLS_CERT_ALTNAME_INVALID',
      error: "Host is not in the certificate's altnames: DNS:eu.mailgun.org",
    }, capture),
  );
  assert.equal(result.ready, false);
  assert.equal(result.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
  assert.match(result.error, /eu\.mailgun\.org/);
});

test('authoritative final GET can promote a domain after an earlier pending verification response', () => {
  const earlierVerifyResponse = { web_scheme: 'https', state: 'unverified', sending_dns_records: [trackingRecord] };
  const finalDomainInfo = { web_scheme: 'https', state: 'active', sending_dns_records: [trackingRecord] };
  assert.equal(getEmailDomainVerificationStatus(earlierVerifyResponse), 'pending');
  assert.equal(getEmailDomainVerificationStatus(finalDomainInfo, { ready: true }), 'verified');
});

test('authoritative active HTTPS final GET clears an earlier transient reconciliation failure', () => {
  const finalResult = resolveFinalTrackingReconciliation(
    { web_scheme: 'https', state: 'active', sending_dns_records: [trackingRecord] },
    { success: false, tracking_tls_error: 'temporary GET failure' },
    { ready: true },
  );
  assert.equal(finalResult.success, true);
  assert.equal(finalResult.tracking_tls_ready, true);
  assert.equal(finalResult.tracking_tls_status, 'ready');
});

test('backfill preserves verified sending status when Mailgun activation is unknown', () => {
  assert.equal(reconcileSendingDomainStatus('verified', null), 'verified');
  assert.equal(reconcileSendingDomainStatus('error', undefined), 'error');
  assert.equal(reconcileSendingDomainStatus('pending', true), 'verified');
  assert.equal(reconcileSendingDomainStatus('verified', false), 'pending');
});

test('backfill bounds slow tracking checks with concurrency while preserving result order', async () => {
  let active = 0;
  let maxActive = 0;
  const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async value => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 5));
    active -= 1;
    return value * 10;
  });
  assert.deepEqual(results, [10, 20, 30, 40, 50]);
  assert.equal(maxActive, 2);
});

test('reconcileMailgunWebhooks skips registration when all 6 webhooks already match', async () => {
  const webhookUrl = 'https://iconn.app/api/webhooks/mailgun';
  const calls = [];
  const existing = Object.fromEntries(
    MAILGUN_WEBHOOK_EVENTS.map(ev => [ev, { urls: [webhookUrl] }])
  );
  const fetchImpl = async (url, init = {}) => {
    calls.push({ method: init.method || 'GET', url });
    return { ok: true, status: 200, json: async () => ({ webhooks: existing }) };
  };

  const result = await reconcileMailgunWebhooks('mail.example.org', {
    apiKey: 'test-key',
    webhookUrl,
    fetchImpl,
  });

  assert.equal(result.success, true);
  assert.equal(result.changed, false);
  assert.deepEqual(result.missingEvents, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
});

test('reconcileMailgunWebhooks registers only missing or mismatched webhooks', async () => {
  const webhookUrl = 'https://iconn.app/api/webhooks/mailgun';
  const postedEvents = [];
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET') === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          webhooks: {
            delivered: { urls: [webhookUrl] },
            opened: { urls: ['https://old.example.org/hook'] },
          },
        }),
      };
    }
    const params = new URLSearchParams(init.body || '');
    postedEvents.push(params.get('id'));
    return { ok: true, status: 200, json: async () => ({ message: 'Webhook has been created' }) };
  };

  const result = await reconcileMailgunWebhooks('mail.example.org', {
    apiKey: 'test-key',
    webhookUrl,
    fetchImpl,
  });

  assert.equal(result.success, true);
  assert.equal(result.changed, true);
  assert.deepEqual(result.missingEvents, ['opened', 'clicked', 'permanent_fail', 'unsubscribed', 'complained']);
  assert.deepEqual(postedEvents, ['opened', 'clicked', 'permanent_fail', 'unsubscribed', 'complained']);
});

test('verifyEmailDomain reconciles missing Mailgun webhooks when domain is verified', async () => {
  const reconciledDomains = [];
  const savedSettings = [];
  const domainInfo = {
    web_scheme: 'https',
    state: 'active',
    sending_dns_records: [trackingRecord],
    receiving_dns_records: [],
  };
  const fakeSupabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        single: async () => ({
          data: {
            slug: 'gfi',
            settings: { email_domain: { domain: 'mail.graduatefutures.org', status: 'verified' } },
          },
          error: null,
        }),
        update(payload) {
          savedSettings.push(payload);
          return { eq: async () => ({ error: null }) };
        },
      };
    },
  };

  const result = await verifyEmailDomain('tenant-gfi', {
    apiKey: 'test-key',
    supabaseClient: fakeSupabase,
    createClient: () => ({
      domains: {
        get: async () => domainInfo,
        verify: async () => domainInfo,
      },
    }),
    reconcileTracking: async () => ({ domain_info: domainInfo }),
    verifyTls: tlsReady,
    reconcileWebhooks: async (domain) => {
      reconciledDomains.push(domain);
      return { success: true, changed: true, summary: '6/6 webhooks registered' };
    },
  });

  assert.equal(result.success, true);
  assert.equal(result.verified, true);
  assert.deepEqual(reconciledDomains, ['mail.graduatefutures.org']);
  assert.equal(result.webhooks?.success, true);
  assert.equal(savedSettings.length, 1);
});

test('verifyEmailDomain still succeeds when webhook reconciliation throws', async () => {
  const domainInfo = {
    web_scheme: 'https',
    state: 'active',
    sending_dns_records: [trackingRecord],
    receiving_dns_records: [],
  };
  const fakeSupabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        single: async () => ({
          data: {
            slug: 'gfi',
            settings: { email_domain: { domain: 'mail.graduatefutures.org', status: 'pending' } },
          },
          error: null,
        }),
        update() {
          return { eq: async () => ({ error: null }) };
        },
      };
    },
  };

  const result = await verifyEmailDomain('tenant-gfi', {
    apiKey: 'test-key',
    supabaseClient: fakeSupabase,
    createClient: () => ({
      domains: {
        get: async () => domainInfo,
        verify: async () => domainInfo,
      },
    }),
    reconcileTracking: async () => ({ domain_info: domainInfo }),
    verifyTls: tlsReady,
    reconcileWebhooks: async () => {
      throw new Error('Mailgun webhook API temporarily unavailable');
    },
  });

  assert.equal(result.success, true);
  assert.equal(result.verified, true);
  assert.equal(result.webhooks?.success, false);
  assert.match(result.webhooks?.error, /temporarily unavailable/);
});

test('reconcileMailgunWebhooks surfaces permission error when sending-only key gets 403 Forbidden', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ method: init.method || 'GET', url });
    return {
      ok: false,
      status: 403,
      text: async () => 'Forbidden',
    };
  };

  const result = await reconcileMailgunWebhooks('mail.example.org', {
    apiKey: 'sending-only-key',
    webhookUrl: 'https://iconn.app/api/webhooks/mailgun',
    fetchImpl,
  });

  assert.equal(result.success, false);
  assert.equal(result.registeredCount, null);
  assert.equal(result.totalCount, 6);
  assert.match(result.error, /permission error.*403.*MAILGUN_EVENTS_API_KEY/i);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
});

test('reconcileMailgunWebhooks reports partial registration counts and failed events on POST errors', async () => {
  const webhookUrl = 'https://iconn.app/api/webhooks/mailgun';
  const fetchImpl = async (url, init = {}) => {
    if ((init.method || 'GET') === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          webhooks: {
            delivered: { urls: [webhookUrl] },
            opened: { urls: [webhookUrl] },
            clicked: { urls: [webhookUrl] },
            permanent_fail: { urls: [webhookUrl] },
          },
        }),
      };
    }
    return {
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ message: 'Forbidden' }),
    };
  };

  const result = await reconcileMailgunWebhooks('mail.example.org', {
    apiKey: 'sending-only-key',
    webhookUrl,
    fetchImpl,
  });

  assert.equal(result.success, false);
  assert.equal(result.registeredCount, 4);
  assert.equal(result.totalCount, 6);
  assert.deepEqual(result.failedEvents, ['unsubscribed', 'complained']);
  assert.match(result.error, /MAILGUN_EVENTS_API_KEY/);
  assert.equal(result.summary, '4/6 webhooks registered');
});

test('verifyEmailDomain persists normalized webhook status in tenant.settings.email_domain', async () => {
  const savedSettings = [];
  const domainInfo = {
    web_scheme: 'https',
    state: 'active',
    sending_dns_records: [trackingRecord],
    receiving_dns_records: [],
  };
  const fakeSupabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        single: async () => ({
          data: {
            slug: 'gfi',
            settings: { email_domain: { domain: 'mail.graduatefutures.org', status: 'verified' } },
          },
          error: null,
        }),
        update(payload) {
          savedSettings.push(payload);
          return { eq: async () => ({ error: null }) };
        },
      };
    },
  };

  const result = await verifyEmailDomain('tenant-gfi', {
    apiKey: 'test-key',
    supabaseClient: fakeSupabase,
    createClient: () => ({
      domains: {
        get: async () => domainInfo,
        verify: async () => domainInfo,
      },
    }),
    reconcileTracking: async () => ({ domain_info: domainInfo }),
    verifyTls: tlsReady,
    reconcileWebhooks: async () => ({
      success: false,
      registeredCount: 4,
      totalCount: 6,
      failedEvents: ['unsubscribed', 'complained'],
      error: 'Mailgun webhook permission error (HTTP 403): Forbidden.',
      summary: '4/6 webhooks registered',
    }),
  });

  assert.equal(result.success, true);
  assert.equal(result.webhooks.all_registered, false);
  assert.equal(result.webhooks.registered_count, 4);
  assert.equal(result.webhooks.total_count, 6);
  assert.equal(savedSettings.length, 1);
  const persisted = savedSettings[0].settings.email_domain.webhooks;
  assert.equal(persisted.all_registered, false);
  assert.equal(persisted.registered_count, 4);
  assert.equal(persisted.total_count, 6);
  assert.deepEqual(persisted.failed_events, ['unsubscribed', 'complained']);
  assert.match(persisted.error, /403/);
  assert.ok(persisted.checked_at);
});

test('getEmailDomainWebhookDisplayState derives UI states accurately', () => {
  const pending = getEmailDomainWebhookDisplayState({ webhooks: null, emailStatus: 'pending' });
  assert.equal(pending.state, 'pending_domain');
  assert.equal(pending.allRegistered, false);

  const unchecked = getEmailDomainWebhookDisplayState({ webhooks: null, emailStatus: 'verified' });
  assert.equal(unchecked.state, 'unchecked');
  assert.equal(unchecked.badgeLabel, 'Not checked yet');

  const ready = getEmailDomainWebhookDisplayState({
    webhooks: buildPersistedWebhookStatus({ success: true, registeredCount: 6, totalCount: 6 }),
    emailStatus: 'verified',
  });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.allRegistered, true);
  assert.equal(ready.badgeLabel, '6/6 registered');
  assert.equal(ready.error, null);

  const partial = getEmailDomainWebhookDisplayState({
    webhooks: {
      success: false,
      registered_count: 4,
      total_count: 6,
      failed_events: ['opened', 'clicked'],
      error: 'Mailgun webhook permission error (HTTP 403): Forbidden.',
    },
    emailStatus: 'verified',
  });
  assert.equal(partial.state, 'error');
  assert.equal(partial.badgeLabel, '4/6 registered — action required');
  assert.deepEqual(partial.failedEvents, ['opened', 'clicked']);
  assert.match(partial.error, /403/);

  const unknownCount = getEmailDomainWebhookDisplayState({
    webhooks: { success: false, error: 'Mailgun webhook API temporarily unavailable' },
    emailStatus: 'verified',
  });
  assert.equal(unknownCount.state, 'error');
  assert.equal(unknownCount.registeredCount, null);
  assert.equal(unknownCount.badgeLabel, 'Action required');
  assert.match(unknownCount.error, /temporarily unavailable/);
});
const certificateApi = (statusCode, status) => {
  const calls = [];
  const fetch = async (url, { method = 'GET' } = {}) => {
    calls.push(`${method} ${new URL(url).pathname}`);
    if (method !== 'GET') return { ok: true, status: 202 };
    return { ok: statusCode === 200, status: statusCode, json: async () => ({ status }) };
  };
  return { calls, deps: { apiKey: 'test', fetch } };
};

test('a tracking certificate is requested only when there is none or it failed', async () => {
  const path = '/v2/x509/email.example.org';
  for (const [code, status, expected, write] of [
    [404, undefined, 'requested', `POST ${path}`],
    [200, 'error', 'requested', `PUT ${path}`],
    [200, 'expired', 'requested', `PUT ${path}`],
    [200, 'processing', 'processing', null],
    [200, 'active', 'active', null],
    [401, undefined, 'failed', null],
  ]) {
    const api = certificateApi(code, status);
    const result = await requestTrackingCertificate('email.example.org', api.deps);
    assert.equal(result.state, expected, `${code} ${status}`);
    assert.deepEqual(api.calls, [`GET ${path}/status`, ...(write ? [write] : [])]);
  }
});

test('the tracking status asks for a missing certificate and never just says wait', async () => {
  const missing = {
    tracking_scheme: 'https', tracking_dns_valid: true, tracking_certificate_ready: false,
    tracking_hostname: 'email.example.org',
  };
  const asked = [];
  const requested = await withTrackingCertificateRequest(missing, async host => {
    asked.push(host);
    return { state: 'requested' };
  });
  assert.deepEqual(asked, ['email.example.org']);
  assert.match(requested.tracking_tls_action, /has been requested/);

  const refused = await withTrackingCertificateRequest(missing, async () => ({ state: 'failed', error: 'HTTP 401' }));
  assert.equal(refused.tracking_tls_status, 'error');
  assert.match(refused.tracking_tls_action, /could not be requested/);

  for (const skip of [{ tracking_certificate_ready: true }, { tracking_dns_valid: false }, { tracking_scheme: 'http' }]) {
    await withTrackingCertificateRequest({ ...missing, ...skip }, async () => assert.fail('should not request'));
  }
});

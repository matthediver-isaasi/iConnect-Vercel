import { supabase } from './database.js';
import { getBaseDomain, getMailDomain } from './provisionTenantService.js';
import { MAILGUN_WEBHOOK_EVENTS, buildPersistedWebhookStatus } from '../../shared/emailDomainWebhooks.js';
import Mailgun from 'mailgun.js';
import formData from 'form-data';
import tls from 'node:tls';

export { MAILGUN_WEBHOOK_EVENTS, buildPersistedWebhookStatus };

const MAILGUN_API_KEY = process.env.MAILGUN_API_KEY;
// Sending-only keys cannot create/update webhooks; prefer the management/events key when configured.
const MAILGUN_WEBHOOKS_API_KEY = process.env.MAILGUN_EVENTS_API_KEY || process.env.MAILGUN_API_KEY;
const MAILGUN_REGION = process.env.MAILGUN_REGION || 'eu';
const VERCEL_API_TOKEN = process.env.VERCEL_API_TOKEN;

function createMailgunClient() {
  const mailgun = new Mailgun(formData);
  const config = { username: 'api', key: MAILGUN_API_KEY };
  if (MAILGUN_REGION === 'eu') config.url = 'https://api.eu.mailgun.net';
  return mailgun.client(config);
}

function normalizeHostname(value) {
  return String(value || '').trim().toLowerCase().replace(/\.$/, '');
}

function isMailgunDnsRecordValid(record = {}) {
  return record.valid === true || String(record.valid || '').toLowerCase() === 'valid';
}

function isMailgunDnsRecordInvalid(record = {}) {
  const validity = String(record.valid ?? '').toLowerCase();
  return record.valid === false || validity === 'invalid';
}

export function resolveTrackingHostname(domainInfo = {}) {
  const records = [
    ...(domainInfo.sending_dns_records || []),
    ...(domainInfo.receiving_dns_records || []),
  ];
  const cnameRecords = records.filter(record =>
    String(record.record_type || record.type || '').toUpperCase() === 'CNAME'
    && !normalizeHostname(record.name).includes('._domainkey.')
  );
  const trackingRecords = cnameRecords.filter(record =>
    /(^|\.)mailgun\.(org|net)$/.test(normalizeHostname(record.value || record.hostname))
  );
  return trackingRecords.length === 1 ? normalizeHostname(trackingRecords[0].name) : null;
}

export function verifyTrackingTlsCertificate(hostname, timeoutMs = 8000, connectTls = tls.connect) {
  return new Promise(resolve => {
    if (!hostname) {
      resolve({ ready: false, error: 'Mailgun did not return a tracking CNAME hostname.' });
      return;
    }
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    const socket = connectTls({
      host: hostname,
      port: 443,
      servername: hostname,
      rejectUnauthorized: true,
    }, () => finish({ ready: true, error: null }));
    socket.setTimeout(timeoutMs, () => {
      const error = new Error(`Timed out validating the TLS certificate for ${hostname}.`);
      error.code = 'ETIMEDOUT';
      finish({ ready: false, error: error.message, code: error.code });
    });
    socket.once('error', error => finish({
      ready: false,
      error: error.message || String(error),
      code: error.code || null,
    }));
  });
}

export function getTrackingHttpsStatus(domainInfo = {}, error = null, tlsVerification = null) {
  const trackingScheme = String(domainInfo.web_scheme || 'http').toLowerCase();
  const trackingHostname = resolveTrackingHostname(domainInfo);
  const invalidDnsRecords = [
    ...(domainInfo.sending_dns_records || []),
    ...(domainInfo.receiving_dns_records || []),
  ].filter(isMailgunDnsRecordInvalid).map(record => ({
    type: record.record_type || record.type,
    name: record.name,
    value: record.value,
    purpose: (domainInfo.sending_dns_records || []).includes(record) ? 'sending' : 'receiving',
  }));
  const domainState = String(domainInfo.state || '').toLowerCase();
  const domainActive = domainState ? domainState === 'active' : null;
  const trackingDnsRecord = [
    ...(domainInfo.sending_dns_records || []),
    ...(domainInfo.receiving_dns_records || []),
  ].find(record =>
    String(record.record_type || record.type || '').toUpperCase() === 'CNAME'
    && normalizeHostname(record.name) === trackingHostname
    && /(^|\.)mailgun\.(org|net)$/.test(normalizeHostname(record.value || record.hostname))
  );
  const trackingDnsValid = !!trackingDnsRecord && isMailgunDnsRecordValid(trackingDnsRecord);
  const certificateReady = tlsVerification?.ready === true;
  const certificateError = tlsVerification?.error || null;
  const trackingTlsReady = !error && trackingScheme === 'https' && domainActive === true && trackingDnsValid && certificateReady;
  let trackingTlsAction = null;
  if (error) {
    trackingTlsAction = invalidDnsRecords.length
      ? 'Correct the listed DNS records, wait for propagation, then verify again so Mailgun can issue the tracking certificate.'
      : 'Verify the tracking DNS record in Mailgun and wait for its TLS certificate to be issued, then verify again.';
  } else if (trackingScheme !== 'https') {
    trackingTlsAction = 'Enable HTTPS tracking for this Mailgun domain.';
  } else if (!domainActive) {
    trackingTlsAction = invalidDnsRecords.length
      ? 'Correct the listed DNS records and verify again.'
      : 'Wait for Mailgun domain verification and tracking certificate issuance, then verify again.';
  } else if (!trackingHostname) {
    trackingTlsAction = 'Verify the tracking CNAME record in Mailgun, then verify again.';
  } else if (!trackingDnsValid) {
    trackingTlsAction = `Correct the tracking DNS record for ${trackingHostname}, wait for propagation, then verify again.`;
  } else if (!certificateReady) {
    trackingTlsAction = `DNS is valid for ${trackingHostname}, but its browser-trusted certificate is not ready. Wait for Mailgun to issue or attach the custom-host certificate, then verify again; if it remains pending, contact Mailgun support.`;
  }
  return {
    mailgun_domain_active: domainActive,
    tracking_scheme: trackingScheme,
    tracking_hostname: trackingHostname,
    tracking_dns_valid: trackingDnsValid,
    tracking_certificate_ready: certificateReady,
    tracking_tls_ready: trackingTlsReady,
    tracking_tls_status: trackingTlsReady ? 'ready' : (error || certificateError ? 'error' : 'pending'),
    tracking_tls_action: trackingTlsAction,
    tracking_tls_error: error ? (error.message || String(error)) : certificateError,
    tracking_tls_error_code: tlsVerification?.code || error?.code || null,
    tracking_tls_dns_records: invalidDnsRecords,
  };
}

/**
 * Turning on HTTPS links does not create the tracking hostname's certificate:
 * it has to be requested. Asks once when there is none (or the last one failed
 * or expired) and leaves a live or in-progress one alone. Needs a key with
 * account access, the same one webhook management uses.
 */
export async function requestTrackingCertificate(hostname, deps = {}) {
  const apiKey = deps.apiKey ?? MAILGUN_WEBHOOKS_API_KEY;
  const fetchImpl = deps.fetch || fetch;
  if (!hostname || !apiKey) return { state: 'failed', error: 'Certificate access is not configured.' };

  const host = MAILGUN_REGION === 'eu' ? 'https://api.eu.mailgun.net' : 'https://api.mailgun.net';
  const url = `${host}/v2/x509/${encodeURIComponent(hostname)}`;
  const headers = { Authorization: `Basic ${Buffer.from(`api:${apiKey}`).toString('base64')}` };
  try {
    const current = await fetchImpl(`${url}/status`, { headers, signal: AbortSignal.timeout(8000) });
    let method = 'POST';
    if (current.ok) {
      const { status } = await current.json();
      if (status === 'active' || status === 'processing') return { state: status };
      method = 'PUT';
    } else if (current.status !== 404) {
      return { state: 'failed', error: `Certificate status check refused (HTTP ${current.status}).` };
    }
    const response = await fetchImpl(url, { method, headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return { state: 'failed', error: `Certificate request refused (HTTP ${response.status}).` };
    return { state: 'requested' };
  } catch (error) {
    return { state: 'failed', error: error.message || String(error) };
  }
}

/** Requests a missing certificate and makes the tracking status say what happens next. */
export async function withTrackingCertificateRequest(status, request = requestTrackingCertificate) {
  const needed = status.tracking_scheme === 'https' && status.tracking_dns_valid
    && !status.tracking_certificate_ready;
  if (!needed) return status;

  const result = await request(status.tracking_hostname);
  if (result.state === 'failed') {
    console.error(`[Email Domain] Tracking certificate for ${status.tracking_hostname}: ${result.error}`);
    return {
      ...status,
      tracking_tls_status: 'error',
      tracking_tls_error: result.error,
      tracking_tls_action: 'The certificate for secure link tracking could not be requested. Please contact support.',
    };
  }
  return {
    ...status,
    tracking_tls_status: 'pending',
    tracking_tls_action: result.state === 'active'
      ? 'The certificate has been issued and is being switched on. Check status again in a few minutes.'
      : 'The certificate for secure link tracking has been requested. Check status again in a few minutes.',
  };
}

export function getEmailDomainVerificationStatus(domainInfo = {}, tlsVerification = null) {
  return domainInfo.state === 'active' ? 'verified' : 'pending';
}

export function resolveFinalTrackingReconciliation(domainInfo = {}, priorResult = {}, tlsVerification = null) {
  const scheme = String(domainInfo.web_scheme || 'http').toLowerCase();
  const error = scheme === 'https'
    ? null
    : new Error(priorResult.tracking_tls_error || 'Mailgun did not enable HTTPS tracking.');
  const status = getTrackingHttpsStatus(domainInfo, error, tlsVerification);
  return {
    success: status.tracking_tls_ready,
    ...status,
  };
}

export async function reconcileMailgunTrackingHttps(mailgunDomain, client = null, tlsVerifier = verifyTrackingTlsCertificate) {
  if (!MAILGUN_API_KEY && !client) {
    return {
      success: false,
      operation_succeeded: false,
      domain: mailgunDomain,
      ...getTrackingHttpsStatus({}, new Error('MAILGUN_API_KEY not configured')),
    };
  }
  const mg = client || createMailgunClient();
  let before;
  try {
    before = await mg.domains.get(mailgunDomain);
    if (String(before.web_scheme || '').toLowerCase() !== 'https') {
      await mg.domains.update(mailgunDomain, { web_scheme: 'https' });
    }
    const after = await mg.domains.get(mailgunDomain);
    const trackingHostname = resolveTrackingHostname(after);
    const tlsVerification = trackingHostname && String(after.web_scheme || '').toLowerCase() === 'https'
      ? await tlsVerifier(trackingHostname)
      : null;
    const status = getTrackingHttpsStatus(after, null, tlsVerification);
    if (status.tracking_scheme !== 'https') {
      const error = new Error('Mailgun did not enable HTTPS tracking. Tracking DNS or certificate setup is incomplete.');
      return {
        success: false,
        operation_succeeded: false,
        domain: mailgunDomain,
        changed: false,
        before_scheme: before.web_scheme || 'http',
        ...getTrackingHttpsStatus(after, error, tlsVerification),
      };
    }
    return {
      success: status.tracking_tls_ready,
      operation_succeeded: true,
      domain: mailgunDomain,
      changed: String(before.web_scheme || '').toLowerCase() !== 'https',
      before_scheme: before.web_scheme || 'http',
      domain_info: after,
      ...status,
    };
  } catch (error) {
    return {
      success: false,
      operation_succeeded: false,
      domain: mailgunDomain,
      changed: false,
      before_scheme: before?.web_scheme || null,
      ...getTrackingHttpsStatus(before || {}, error),
    };
  }
}

function vercelRecordsUrl(path = '', query = {}) {
  const params = new URLSearchParams(query);
  if (process.env.VERCEL_TEAM_ID) params.set('teamId', process.env.VERCEL_TEAM_ID);
  const search = params.toString();
  return `https://api.vercel.com/v4/domains/${getRootDomain()}/records${path}${search ? `?${search}` : ''}`;
}

/** Every record on the root domain: Vercel returns them a page at a time. */
export async function listVercelDnsRecords(fetchImpl = fetch) {
  const records = [];
  let until;
  do {
    const response = await fetchImpl(vercelRecordsUrl('', { limit: '100', ...(until ? { until: String(until) } : {}) }), {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${VERCEL_API_TOKEN}` },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`Failed to fetch DNS records: ${JSON.stringify(data)}`);
    records.push(...(data.records || []));
    until = data.pagination?.next;
  } while (until);
  return records;
}

/**
 * Delete a Vercel DNS record by ID
 */
async function deleteVercelDnsRecord(recordId) {
  const response = await fetch(vercelRecordsUrl(`/${recordId}`), {
    method: 'DELETE',
    headers: {
      'Authorization': `Bearer ${VERCEL_API_TOKEN}`,
    },
  });

  if (!response.ok) {
    const data = await response.json();
    throw new Error(`Vercel DNS delete error: ${JSON.stringify(data)}`);
  }

  console.log(`[Email Domain] Deleted Vercel DNS record: ${recordId}`);
  return { success: true, recordId };
}

/**
 * Find and delete all Vercel DNS records for a tenant subdomain
 */
/**
 * Only the record names mail setup creates for this tenant. Looser matching
 * would let a tenant named like a shared label (e.g. "email") take others' too.
 */
export function isTenantDnsRecord(record, slug) {
  const name = String(record?.name || '').toLowerCase();
  const type = String(record?.type || record?.recordType || '').toUpperCase();
  const label = String(slug || '').toLowerCase();
  if (!label) return false;
  if (name === label) return type === 'TXT' || type === 'MX';
  if (name === `email.${label}`) return type === 'CNAME';
  if (name === `_dmarc.${label}`) return type === 'TXT';
  return name.endsWith(`._domainkey.${label}`) && name.split('.').length === 3
    && (type === 'TXT' || type === 'CNAME');
}

async function deleteVercelDnsRecordsForTenant(tenantSlug) {
  const records = await listVercelDnsRecords();
  
  const tenantRecords = records.filter(record => isTenantDnsRecord(record, tenantSlug));

  console.log(`[Email Domain] Found ${tenantRecords.length} DNS records to delete for tenant ${tenantSlug}`);
  
  const results = [];
  for (const record of tenantRecords) {
    try {
      await deleteVercelDnsRecord(record.id);
      results.push({ id: record.id, name: record.name, type: record.type, status: 'deleted' });
    } catch (err) {
      console.error(`[Email Domain] Failed to delete DNS record ${record.id}:`, err.message);
      results.push({ id: record.id, name: record.name, type: record.type, status: 'error', error: err.message });
    }
  }
  
  return results;
}

function getRootDomain() {
  return getBaseDomain();
}

async function createVercelDnsRecord(mailgunRecord, tenantSlug) {
  const rootDomain = getRootDomain();
  const recordType = mailgunRecord.record_type?.toUpperCase() || mailgunRecord.type?.toUpperCase();
  let name = mailgunRecord.name || '';
  let value = mailgunRecord.value || '';

  // Strip the root domain suffix from the name
  name = name.replace(`.${rootDomain}`, '');
  
  // If name is empty after stripping (common for MX records), default to tenant slug
  if (!name || name === rootDomain) {
    name = tenantSlug;
  }
  
  if (recordType === 'CNAME' && mailgunRecord.hostname) {
    value = mailgunRecord.hostname;
  }

  // For MX records, ensure we have the correct value format
  if (recordType === 'MX') {
    // Mailgun MX records might have the value in different formats
    // Ensure we're using the mail server address
    if (!value && mailgunRecord.hostname) {
      value = mailgunRecord.hostname;
    }
    // Ensure the MX value ends with a dot for proper DNS format
    if (value && !value.endsWith('.')) {
      value = value + '.';
    }
  }

  const body = {
    name: name,
    type: recordType,
    value: value,
    ttl: 300,
  };

  // MX records require a priority field (must be a number)
  if (recordType === 'MX') {
    const priority = parseInt(mailgunRecord.priority, 10);
    body.mxPriority = isNaN(priority) ? 10 : priority;
  }

  console.log(`[Email Domain] Creating Vercel DNS record:`, body);

  const response = await fetch(vercelRecordsUrl(), {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${VERCEL_API_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const data = await response.json();

  if (!response.ok) {
    if (data.error?.code === 'duplicate_record' || data.error?.message?.includes('already exists')) {
      console.log(`[Email Domain] DNS record already exists: ${name}`);
      return { name, type: recordType, status: 'exists' };
    }
    throw new Error(`Vercel DNS API error: ${JSON.stringify(data)}`);
  }

  console.log(`[Email Domain] DNS record created: ${data.uid}`);
  return { name, type: recordType, uid: data.uid, status: 'created' };
}

export async function provisionEmailDomain(tenantId, tenantSlug, tenantName, currentSettings = {}, customEmailDomain = null) {
  if (!MAILGUN_API_KEY) {
    console.log('[Email Domain] MAILGUN_API_KEY not configured - skipping email domain provisioning');
    return { success: false, error: 'MAILGUN_API_KEY not configured' };
  }

  const rootDomain = getRootDomain();
  // Use custom email domain if provided, otherwise fall back to slug-based subdomain
  const isCustomDomain = !!customEmailDomain;
  const mailgunDomain = customEmailDomain 
    ? customEmailDomain.toLowerCase().trim() 
    : `${tenantSlug}.${rootDomain}`;

  // For custom domains, we don't manage DNS - the user must configure it themselves
  // For slug-based domains, we create DNS records in Vercel
  const manageDns = !isCustomDomain;

  if (manageDns && !VERCEL_API_TOKEN) {
    console.log('[Email Domain] VERCEL_API_TOKEN not configured - skipping email domain provisioning');
    return { success: false, error: 'VERCEL_API_TOKEN not configured' };
  }

  console.log(`[Email Domain] Provisioning domain ${mailgunDomain} for tenant ${tenantSlug} (customDomain: ${isCustomDomain})`);

  let trackingHttps = null;
  try {
    const mg = createMailgunClient();

    let mailgunDomainData;
    try {
      mailgunDomainData = await mg.domains.create({
        name: mailgunDomain,
        web_scheme: 'https',
        spam_action: 'disabled',
        wildcard: false,
      });
      console.log('[Email Domain] Mailgun domain created:', mailgunDomainData);
    } catch (mgError) {
      if (mgError.message?.includes('already exists') || mgError.status === 400) {
        console.log('[Email Domain] Domain already exists, fetching info...');
        mailgunDomainData = await mg.domains.get(mailgunDomain);
      } else {
        throw mgError;
      }
    }

    trackingHttps = await reconcileMailgunTrackingHttps(mailgunDomain, mg);
    mailgunDomainData = trackingHttps.domain_info || mailgunDomainData;

    let webhookResult = null;
    try {
      webhookResult = await registerMailgunWebhooks(mailgunDomain);
      console.log(`[Email Domain] Webhook registration for ${mailgunDomain}:`, webhookResult.summary);
    } catch (webhookError) {
      console.error(`[Email Domain] Webhook registration failed for ${mailgunDomain} (non-blocking):`, webhookError.message);
      webhookResult = { success: false, error: webhookError.message };
    }

    // Collect both sending (SPF, DKIM) and receiving (MX) DNS records
    const sendingRecords = mailgunDomainData.sending_dns_records || [];
    const receivingRecords = mailgunDomainData.receiving_dns_records || [];
    const dnsRecords = [...sendingRecords, ...receivingRecords];
    console.log('[Email Domain] Sending DNS records count:', sendingRecords.length);
    console.log('[Email Domain] Receiving DNS records (MX) count:', receivingRecords.length);
    console.log('[Email Domain] Receiving DNS records details:', JSON.stringify(receivingRecords, null, 2));
    
    // Log each MX record for debugging
    receivingRecords.forEach((r, i) => {
      console.log(`[Email Domain] MX Record ${i}:`, {
        record_type: r.record_type,
        name: r.name,
        value: r.value,
        priority: r.priority,
        hostname: r.hostname
      });
    });

    const createdDnsRecords = [];
    
    // Only create DNS records if we're managing DNS (non-custom domain)
    if (manageDns) {
      for (const record of dnsRecords) {
        try {
          const vercelRecord = await createVercelDnsRecord(record, tenantSlug);
          if (vercelRecord) {
            createdDnsRecords.push(vercelRecord);
          }
        } catch (dnsError) {
          console.error(`[Email Domain] DNS record creation failed:`, dnsError.message);
        }
      }

      const hasSPF = dnsRecords.some(r => r.record_type === 'TXT' && r.value?.includes('spf'));
      if (!hasSPF) {
        try {
          await createVercelDnsRecord({
            record_type: 'TXT',
            name: tenantSlug,
            value: 'v=spf1 include:mailgun.org ~all'
          }, tenantSlug);
        } catch (spfError) {
          console.log('[Email Domain] SPF record may already exist');
        }
      }

      // Add DMARC record for email authentication
      try {
        const dmarcRecordName = `_dmarc.${tenantSlug}`;
        const dmarcValue = 'v=DMARC1; p=none; pct=100; fo=1; ri=3600; rua=mailto:fd56106c@dmarc.mailgun.org,mailto:980db2c4@inbox.ondmarc.com; ruf=mailto:fd56106c@dmarc.mailgun.org,mailto:980db2c4@inbox.ondmarc.com;';
        
        const dmarcRecord = await createVercelDnsRecord({
          record_type: 'TXT',
          name: dmarcRecordName,
          value: dmarcValue
        }, tenantSlug);
        
        if (dmarcRecord) {
          createdDnsRecords.push(dmarcRecord);
          console.log(`[Email Domain] Created DMARC record for ${tenantSlug}`);
        }
      } catch (dmarcError) {
        console.log('[Email Domain] DMARC record may already exist:', dmarcError.message);
      }

      // Add A record for web traffic
      try {
        const vercelARecord = await createVercelDnsRecord({
          record_type: 'A',
          name: tenantSlug,
          value: '76.76.21.21'
        }, tenantSlug);
        if (vercelARecord) {
          createdDnsRecords.push(vercelARecord);
          console.log(`[Email Domain] Created A record for web traffic: ${tenantSlug} -> 76.76.21.21`);
        }
      } catch (aError) {
        console.log('[Email Domain] A record may already exist:', aError.message);
      }
    } else {
      console.log(`[Email Domain] Custom domain - user must configure DNS records manually`);
    }

    let verificationResult = null;
    try {
      await new Promise(resolve => setTimeout(resolve, 2000));
      verificationResult = await mg.domains.verify(mailgunDomain);
      console.log('[Email Domain] Verification result:', verificationResult);
    } catch (verifyError) {
      console.log('[Email Domain] Initial verification pending:', verifyError.message);
    }

    const finalDomainInfo = await mg.domains.get(mailgunDomain);
    const finalTrackingHostname = resolveTrackingHostname(finalDomainInfo);
    const finalTlsVerification = finalTrackingHostname
      ? await verifyTrackingTlsCertificate(finalTrackingHostname)
      : null;
    const finalTrackingStatus = await withTrackingCertificateRequest(
      getTrackingHttpsStatus(finalDomainInfo, null, finalTlsVerification),
    );
    trackingHttps = { ...trackingHttps, domain_info: finalDomainInfo, ...finalTrackingStatus };
    const emailDomainStatus = getEmailDomainVerificationStatus(finalDomainInfo);
    const provisionedAt = new Date().toISOString();
    const persistedWebhooks = buildPersistedWebhookStatus(webhookResult, provisionedAt);
    const updatedSettings = {
      ...currentSettings,
      email_domain: {
        domain: mailgunDomain,
        is_custom: isCustomDomain,
        status: emailDomainStatus,
        created_at: provisionedAt,
        from_email: `noreply@${mailgunDomain}`,
        from_name: tenantName || 'ICONN',
        dns_records_created: createdDnsRecords.length,
        required_dns_records: isCustomDomain ? dnsRecords.map(r => ({
          type: r.record_type || r.type,
          name: r.name,
          value: r.value,
          priority: r.priority
        })) : null,
        tracking_scheme: trackingHttps.tracking_scheme,
        mailgun_domain_active: trackingHttps.mailgun_domain_active,
        tracking_hostname: trackingHttps.tracking_hostname,
        tracking_dns_valid: trackingHttps.tracking_dns_valid,
        tracking_certificate_ready: trackingHttps.tracking_certificate_ready,
        tracking_tls_ready: trackingHttps.tracking_tls_ready,
        tracking_tls_status: trackingHttps.tracking_tls_status,
        tracking_tls_action: trackingHttps.tracking_tls_action,
        tracking_tls_error: trackingHttps.tracking_tls_error,
        tracking_tls_error_code: trackingHttps.tracking_tls_error_code,
        tracking_tls_dns_records: trackingHttps.tracking_tls_dns_records,
        webhooks: persistedWebhooks,
      }
    };

    const { error: updateError } = await supabase
      .from('tenant')
      .update({ settings: updatedSettings })
      .eq('id', tenantId);

    if (updateError) {
      console.error('[Email Domain] Failed to update tenant settings:', updateError);
      throw new Error(`Email domain was configured in Mailgun but its workspace settings could not be saved: ${updateError.message}`);
    }

    console.log(`[Email Domain] Successfully provisioned domain ${mailgunDomain} with status ${emailDomainStatus}`);

    return {
      success: true,
      domain: mailgunDomain,
      is_custom: isCustomDomain,
      status: emailDomainStatus,
      dns_records_created: createdDnsRecords.length,
      required_dns_records: isCustomDomain ? dnsRecords.map(r => ({
        type: r.record_type || r.type,
        name: r.name,
        value: r.value,
        priority: r.priority
      })) : null,
      tracking_scheme: trackingHttps.tracking_scheme,
      mailgun_domain_active: trackingHttps.mailgun_domain_active,
      tracking_hostname: trackingHttps.tracking_hostname,
      tracking_dns_valid: trackingHttps.tracking_dns_valid,
      tracking_certificate_ready: trackingHttps.tracking_certificate_ready,
      tracking_tls_ready: trackingHttps.tracking_tls_ready,
      tracking_tls_status: trackingHttps.tracking_tls_status,
      tracking_tls_action: trackingHttps.tracking_tls_action,
      tracking_tls_error: trackingHttps.tracking_tls_error,
      tracking_tls_error_code: trackingHttps.tracking_tls_error_code,
      message: emailDomainStatus === 'verified' 
        ? 'Email domain configured and verified successfully'
        : isCustomDomain
          ? 'Email domain created. Please configure the required DNS records at your domain registrar.'
          : 'Email domain created. DNS records added. Verification pending - may take up to 48 hours.',
    };

  } catch (error) {
    console.error('[Email Domain] Error:', error);
    
    const updatedSettings = {
      ...currentSettings,
      email_domain: {
        domain: mailgunDomain,
        is_custom: isCustomDomain,
        status: 'error',
        error: error.message,
        created_at: new Date().toISOString(),
        from_email: `noreply@${mailgunDomain}`,
        from_name: tenantName || 'ICONN',
        tracking_scheme: trackingHttps?.tracking_scheme || 'http',
        tracking_tls_ready: false,
        tracking_tls_status: 'error',
        tracking_tls_action: trackingHttps?.tracking_tls_action || 'Verify the tracking DNS record and certificate in Mailgun, then try again.',
        tracking_tls_error: trackingHttps?.tracking_tls_error || error.message,
        tracking_tls_dns_records: trackingHttps?.tracking_tls_dns_records || [],
      }
    };

    const { error: failureUpdateError } = await supabase
      .from('tenant')
      .update({ settings: updatedSettings })
      .eq('id', tenantId);

    return {
      success: false,
      domain: mailgunDomain,
      status: 'error',
      error: error.message,
      tracking_scheme: trackingHttps?.tracking_scheme || 'http',
      tracking_tls_ready: false,
      tracking_tls_status: 'error',
      tracking_tls_action: trackingHttps?.tracking_tls_action || null,
      tracking_tls_dns_records: trackingHttps?.tracking_tls_dns_records || [],
      persistence_error: failureUpdateError?.message || null,
    };
  }
}

export async function verifyEmailDomain(tenantId, deps = {}) {
  const apiKey = deps.apiKey ?? MAILGUN_API_KEY;
  const supabaseClient = deps.supabaseClient || supabase;
  const createClient = deps.createClient || createMailgunClient;
  const reconcileTracking = deps.reconcileTracking || reconcileMailgunTrackingHttps;
  const verifyTls = deps.verifyTls || verifyTrackingTlsCertificate;
  const reconcileWebhooks = deps.reconcileWebhooks || reconcileMailgunWebhooks;

  if (!apiKey) {
    return { success: false, error: 'MAILGUN_API_KEY not configured' };
  }

  const { data: tenant, error: tenantError } = await supabaseClient
    .from('tenant')
    .select('slug, settings')
    .eq('id', tenantId)
    .single();

  if (tenantError || !tenant) {
    return { success: false, error: 'Workspace not found' };
  }

  const emailDomain = tenant.settings?.email_domain;
  if (!emailDomain?.domain) {
    return { success: false, error: 'No email domain configured' };
  }

  try {
    const mg = createClient();
    const trackingHttps = await reconcileTracking(emailDomain.domain, mg);
    const domainInfo = trackingHttps.domain_info || await mg.domains.get(emailDomain.domain);
    console.log('[Email Domain] Domain info:', domainInfo);

    let verificationResult;
    try {
      verificationResult = await mg.domains.verify(emailDomain.domain);
      console.log('[Email Domain] Verification result:', verificationResult);
    } catch (verifyError) {
      console.log('[Email Domain] Verification check:', verifyError.message);
      verificationResult = domainInfo;
    }

    const finalDomainInfo = await mg.domains.get(emailDomain.domain);
    const finalTrackingHostname = resolveTrackingHostname(finalDomainInfo);
    const finalTlsVerification = finalTrackingHostname
      ? await verifyTls(finalTrackingHostname)
      : null;
    const finalTrackingStatus = await withTrackingCertificateRequest(
      getTrackingHttpsStatus(finalDomainInfo, null, finalTlsVerification),
      deps.requestCertificate,
    );
    const status = getEmailDomainVerificationStatus(finalDomainInfo);

    let webhookReconciliation = null;
    if (status === 'verified') {
      try {
        webhookReconciliation = await reconcileWebhooks(emailDomain.domain);
        console.log(`[Email Domain] Webhook reconciliation for ${emailDomain.domain}:`, webhookReconciliation.summary || webhookReconciliation.error);
      } catch (webhookError) {
        console.error(`[Email Domain] Webhook reconciliation failed for ${emailDomain.domain} (non-blocking):`, webhookError.message);
        webhookReconciliation = { success: false, error: webhookError.message };
      }
    }

    // Include both sending and receiving DNS record status
    const sendingDnsStatus = (finalDomainInfo.sending_dns_records || []).map(r => ({
      name: r.name,
      type: r.record_type,
      valid: r.valid,
      purpose: 'sending'
    }));
    const receivingDnsStatus = (finalDomainInfo.receiving_dns_records || []).map(r => ({
      name: r.name,
      type: r.record_type,
      valid: r.valid,
      purpose: 'receiving'
    }));
    const dnsStatus = [...sendingDnsStatus, ...receivingDnsStatus];

    const verifiedAt = new Date().toISOString();
    const persistedWebhooks = webhookReconciliation
      ? buildPersistedWebhookStatus(webhookReconciliation, verifiedAt)
      : (status === 'verified' ? null : (emailDomain.webhooks || null));
    const responseWebhooks = webhookReconciliation
      ? { ...webhookReconciliation, ...persistedWebhooks }
      : null;

    const updatedSettings = {
      ...tenant.settings,
      email_domain: {
        ...emailDomain,
        status: status,
        last_verified_at: verifiedAt,
        dns_status: dnsStatus,
        ...finalTrackingStatus,
        webhooks: persistedWebhooks,
        verified_at: status === 'verified' ? verifiedAt : emailDomain.verified_at
      }
    };

    const { error: updateError } = await supabaseClient
      .from('tenant')
      .update({ settings: updatedSettings })
      .eq('id', tenantId);

    if (updateError) {
      return {
        success: false,
        domain: emailDomain.domain,
        status: 'error',
        ...finalTrackingStatus,
        webhooks: responseWebhooks,
        error: `Mailgun verification completed but workspace settings could not be saved: ${updateError.message}`,
      };
    }

    return {
      success: true,
      verified: status === 'verified',
      domain: emailDomain.domain,
      status: status,
      dns_records: dnsStatus,
      ...finalTrackingStatus,
      webhooks: responseWebhooks,
      error: null,
      message: status === 'verified' && finalTrackingStatus.tracking_tls_ready
        ? 'Email domain is verified and HTTPS tracking is ready'
        : status === 'verified'
          ? `Email sending domain is verified. ${finalTrackingStatus.tracking_tls_action}`
          : finalTrackingStatus.tracking_tls_action || 'Email domain verification is still pending'
    };

  } catch (error) {
    console.error('[Email Domain] Verification error:', error);
    const failedTrackingStatus = getTrackingHttpsStatus({}, error);
    const failedSettings = {
      ...tenant.settings,
      email_domain: {
        ...emailDomain,
        status: 'error',
        last_verified_at: new Date().toISOString(),
        ...failedTrackingStatus,
      },
    };
    const { error: failureUpdateError } = await supabaseClient.from('tenant')
      .update({ settings: failedSettings }).eq('id', tenantId);
    return {
      success: false,
      domain: emailDomain.domain,
      status: 'error',
      ...failedTrackingStatus,
      error: error.message,
      persistence_error: failureUpdateError?.message || null,
    };
  }
}

/**
 * Clean up email domain resources when a tenant is deleted
 * Removes Mailgun domain and Vercel DNS records
 */
export async function cleanupEmailDomain(tenantSlug, emailDomainConfig = null) {
  const results = {
    mailgun: { success: false },
    vercelDns: { success: false, records: [] }
  };

  const rootDomain = getRootDomain();
  const mailgunDomain = emailDomainConfig?.domain || `${tenantSlug}.${rootDomain}`;

  console.log(`[Email Domain Cleanup] Starting cleanup for tenant ${tenantSlug}, domain ${mailgunDomain}`);

  // 1. Delete Mailgun domain. Only the tenant's own subdomain: a custom or
  // shared domain may be used elsewhere.
  if (mailgunDomain.toLowerCase() !== `${tenantSlug}.${rootDomain}`.toLowerCase()) {
    results.mailgun = { success: true, note: `kept ${mailgunDomain}: remove it in Mailgun if no longer used` };
  } else if (MAILGUN_API_KEY) {
    try {
      const mailgun = new Mailgun(formData);
      const mailgunConfig = {
        username: 'api',
        key: MAILGUN_API_KEY,
      };
      if (MAILGUN_REGION === 'eu') {
        mailgunConfig.url = 'https://api.eu.mailgun.net';
      }
      const mg = mailgun.client(mailgunConfig);

      await mg.domains.destroy(mailgunDomain);
      console.log(`[Email Domain Cleanup] Deleted Mailgun domain: ${mailgunDomain}`);
      results.mailgun = { success: true, domain: mailgunDomain };
    } catch (mgError) {
      if (mgError.status === 404 || mgError.message?.includes('not found')) {
        console.log(`[Email Domain Cleanup] Mailgun domain not found (already deleted): ${mailgunDomain}`);
        results.mailgun = { success: true, domain: mailgunDomain, note: 'already deleted' };
      } else {
        console.error(`[Email Domain Cleanup] Failed to delete Mailgun domain:`, mgError.message);
        results.mailgun = { success: false, error: mgError.message };
      }
    }
  } else {
    console.log('[Email Domain Cleanup] MAILGUN_API_KEY not configured, skipping Mailgun cleanup');
    results.mailgun = { success: true, note: 'skipped - no API key' };
  }

  // 2. Delete Vercel DNS records
  if (VERCEL_API_TOKEN) {
    try {
      const dnsResults = await deleteVercelDnsRecordsForTenant(tenantSlug);
      results.vercelDns = { 
        success: true, 
        records: dnsResults,
        deleted: dnsResults.filter(r => r.status === 'deleted').length
      };
      console.log(`[Email Domain Cleanup] Deleted ${results.vercelDns.deleted} Vercel DNS records`);
    } catch (dnsError) {
      console.error(`[Email Domain Cleanup] Failed to delete Vercel DNS records:`, dnsError.message);
      results.vercelDns = { success: false, error: dnsError.message };
    }
  } else {
    console.log('[Email Domain Cleanup] VERCEL_API_TOKEN not configured, skipping Vercel DNS cleanup');
    results.vercelDns = { success: true, note: 'skipped - no API token' };
  }

  return results;
}

function extractRegisteredWebhookUrls(config) {
  if (!config) return [];
  if (Array.isArray(config.urls)) return config.urls.filter(Boolean);
  if (typeof config.url === 'string' && config.url) return [config.url];
  return [];
}

async function readMailgunErrorMessage(response) {
  let rawText = '';
  let parsed = null;
  if (typeof response?.text === 'function') {
    rawText = await response.text().catch(() => '');
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        // Plain text error response (e.g. "Forbidden")
      }
    }
  } else if (typeof response?.json === 'function') {
    parsed = await response.json().catch(() => null);
  }
  const detail = parsed?.message || parsed?.error || (rawText && rawText.trim()) || `HTTP ${response?.status || 'unknown'}`;
  const isAuthError = response?.status === 401 || response?.status === 403 || /forbidden|unauthorized/i.test(String(detail));
  return {
    status: response?.status || null,
    detail: String(detail),
    raw: parsed || rawText || null,
    isAuthError,
    message: isAuthError
      ? `Mailgun webhook permission error (HTTP ${response?.status || 403}): ${detail}. Configure MAILGUN_EVENTS_API_KEY with webhook management permissions.`
      : `Mailgun webhook request failed (HTTP ${response?.status || 'unknown'}): ${detail}`,
  };
}

export async function reconcileMailgunWebhooks(mailgunDomain, options = {}) {
  const apiKey = options.apiKey ?? MAILGUN_WEBHOOKS_API_KEY;
  if (!apiKey) {
    console.log('[Email Domain] MAILGUN_API_KEY not configured - skipping webhook reconciliation');
    return {
      success: false,
      changed: false,
      domain: mailgunDomain,
      registeredCount: 0,
      totalCount: MAILGUN_WEBHOOK_EVENTS.length,
      registeredEvents: [],
      missingEvents: [...MAILGUN_WEBHOOK_EVENTS],
      failedEvents: [...MAILGUN_WEBHOOK_EVENTS],
      results: [],
      error: 'MAILGUN_API_KEY not configured',
      summary: `0/${MAILGUN_WEBHOOK_EVENTS.length} webhooks registered`,
    };
  }

  const fetchImpl = options.fetchImpl || fetch;
  const baseDomain = getBaseDomain();
  const webhookUrl = options.webhookUrl || `https://${baseDomain}/api/webhooks/mailgun`;
  const region = options.region ?? MAILGUN_REGION;
  const apiBase = region === 'eu'
    ? 'https://api.eu.mailgun.net'
    : 'https://api.mailgun.net';
  const authHeader = 'Basic ' + Buffer.from(`api:${apiKey}`).toString('base64');

  let alreadyRegisteredEvents = [];
  let missingEvents = [...MAILGUN_WEBHOOK_EVENTS];
  try {
    const response = await fetchImpl(`${apiBase}/v3/domains/${mailgunDomain}/webhooks`, {
      method: 'GET',
      headers: { 'Authorization': authHeader },
    });
    if (response.ok) {
      const data = await response.json().catch(() => ({}));
      const existing = data.webhooks || {};
      alreadyRegisteredEvents = MAILGUN_WEBHOOK_EVENTS.filter(eventType => {
        const urls = extractRegisteredWebhookUrls(existing[eventType]);
        return urls.includes(webhookUrl);
      });
      missingEvents = MAILGUN_WEBHOOK_EVENTS.filter(eventType => !alreadyRegisteredEvents.includes(eventType));
    } else {
      const errInfo = await readMailgunErrorMessage(response);
      if (errInfo.isAuthError) {
        console.error(`[Email Domain] Permission error inspecting webhooks for ${mailgunDomain}:`, errInfo.message);
        return {
          success: false,
          changed: false,
          domain: mailgunDomain,
          webhookUrl,
          registeredCount: null,
          totalCount: MAILGUN_WEBHOOK_EVENTS.length,
          registeredEvents: [],
          missingEvents: [...MAILGUN_WEBHOOK_EVENTS],
          failedEvents: [],
          results: [],
          error: errInfo.message,
          summary: 'Webhook permission check failed',
        };
      }
    }
  } catch (err) {
    console.error(`[Email Domain] Failed to inspect existing webhooks for ${mailgunDomain}, falling back to full registration:`, err.message);
  }

  if (missingEvents.length === 0) {
    return {
      success: true,
      changed: false,
      domain: mailgunDomain,
      webhookUrl,
      registeredCount: MAILGUN_WEBHOOK_EVENTS.length,
      totalCount: MAILGUN_WEBHOOK_EVENTS.length,
      registeredEvents: [...MAILGUN_WEBHOOK_EVENTS],
      missingEvents: [],
      failedEvents: [],
      results: [],
      error: null,
      summary: `${MAILGUN_WEBHOOK_EVENTS.length}/${MAILGUN_WEBHOOK_EVENTS.length} webhooks already registered`,
    };
  }

  const registration = await registerMailgunWebhooks(mailgunDomain, {
    ...options,
    apiKey,
    region,
    webhookUrl,
    fetchImpl,
    events: missingEvents,
  });

  const newlyRegisteredEvents = (registration.results || [])
    .filter(r => r.status === 'created' || r.status === 'updated')
    .map(r => r.event);
  const registeredEvents = MAILGUN_WEBHOOK_EVENTS.filter(
    ev => alreadyRegisteredEvents.includes(ev) || newlyRegisteredEvents.includes(ev)
  );
  const failedEvents = (registration.results || [])
    .filter(r => r.status === 'error')
    .map(r => r.event);
  const registeredCount = registeredEvents.length;
  const totalCount = MAILGUN_WEBHOOK_EVENTS.length;
  const success = registeredCount === totalCount && failedEvents.length === 0 && !registration.error;

  return {
    ...registration,
    success,
    changed: newlyRegisteredEvents.length > 0 || registration.success === true,
    registeredCount,
    totalCount,
    registeredEvents,
    missingEvents,
    failedEvents,
    error: registration.error || null,
    summary: `${registeredCount}/${totalCount} webhooks registered`,
  };
}

export async function registerMailgunWebhooks(mailgunDomain, options = {}) {
  const apiKey = options.apiKey ?? MAILGUN_WEBHOOKS_API_KEY;
  const eventTypes = options.events || MAILGUN_WEBHOOK_EVENTS;
  if (!apiKey) {
    console.log('[Email Domain] MAILGUN_API_KEY not configured - skipping webhook registration');
    return {
      success: false,
      domain: mailgunDomain,
      registeredCount: 0,
      totalCount: eventTypes.length,
      failedEvents: [...eventTypes],
      results: [],
      error: 'MAILGUN_API_KEY not configured',
      summary: `0/${eventTypes.length} webhooks registered`,
    };
  }

  const fetchImpl = options.fetchImpl || fetch;
  const baseDomain = getBaseDomain();
  const webhookUrl = options.webhookUrl || `https://${baseDomain}/api/webhooks/mailgun`;
  const region = options.region ?? MAILGUN_REGION;

  const apiBase = region === 'eu'
    ? 'https://api.eu.mailgun.net'
    : 'https://api.mailgun.net';

  const authHeader = 'Basic ' + Buffer.from(`api:${apiKey}`).toString('base64');

  const results = [];

  for (const eventType of eventTypes) {
    try {
      const formBody = new URLSearchParams();
      formBody.append('id', eventType);
      formBody.append('url', webhookUrl);

      const response = await fetchImpl(
        `${apiBase}/v3/domains/${mailgunDomain}/webhooks`,
        {
          method: 'POST',
          headers: {
            'Authorization': authHeader,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: formBody.toString(),
        }
      );

      if (response.ok) {
        console.log(`[Email Domain] Webhook registered: ${eventType} -> ${webhookUrl} on ${mailgunDomain}`);
        results.push({ event: eventType, status: 'created' });
      } else {
        const errInfo = await readMailgunErrorMessage(response);
        if (response.status === 400 && /already exists/i.test(errInfo.detail)) {
          const updateResponse = await fetchImpl(
            `${apiBase}/v3/domains/${mailgunDomain}/webhooks/${eventType}`,
            {
              method: 'PUT',
              headers: {
                'Authorization': authHeader,
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: new URLSearchParams({ url: webhookUrl }).toString(),
            }
          );
          if (updateResponse.ok) {
            console.log(`[Email Domain] Webhook updated: ${eventType} -> ${webhookUrl} on ${mailgunDomain}`);
            results.push({ event: eventType, status: 'updated' });
          } else {
            const updateErr = await readMailgunErrorMessage(updateResponse);
            console.error(`[Email Domain] Failed to update webhook ${eventType} on ${mailgunDomain}:`, updateErr.message);
            results.push({ event: eventType, status: 'error', error: updateErr.message });
          }
        } else {
          console.error(`[Email Domain] Failed to register webhook ${eventType} on ${mailgunDomain}:`, errInfo.message);
          results.push({ event: eventType, status: 'error', error: errInfo.message });
        }
      }
    } catch (err) {
      console.error(`[Email Domain] Error registering webhook ${eventType} on ${mailgunDomain}:`, err.message);
      results.push({ event: eventType, status: 'error', error: err.message });
    }
  }

  const successCount = results.filter(r => r.status === 'created' || r.status === 'updated').length;
  const failedResults = results.filter(r => r.status === 'error');
  const failedEvents = failedResults.map(r => r.event);
  const firstError = failedResults[0]?.error || null;
  console.log(`[Email Domain] Webhook registration complete for ${mailgunDomain}: ${successCount}/${eventTypes.length} successful`);

  return {
    success: eventTypes.length > 0 && successCount === eventTypes.length,
    domain: mailgunDomain,
    webhookUrl,
    registeredCount: successCount,
    totalCount: eventTypes.length,
    failedEvents,
    results,
    error: firstError,
    summary: `${successCount}/${eventTypes.length} webhooks registered`
  };
}

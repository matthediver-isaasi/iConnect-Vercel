import Mailgun from 'mailgun.js';
import formData from 'form-data';
import { buildBulkEnvelope } from './campaignBulkTransport.js';
import { supabase } from './database.js';
import {
  isPreferencePlaceholder,
  resolveTransactionalPreferenceTokens,
  resolveTrustedPreferenceHtml,
  resolveTrustedPreferenceText,
} from './transactionalPreferences.js';
import { recordTransactionalInboxMessage } from './transactionalInbox.js';
import { wrapEmailFooter } from './emailFooterLayout.js';
import { claimTrialEmails, definitelyRejected } from './trialLimits.js';
import {
  campaignPreferenceFallback,
  resolveCampaignPreferenceTokens,
} from './campaignEmailComposition.js';
import { SAMPLE_SUPPRESSED, sampleAddresses, withoutSampleRecipients } from './sampleGuard.js';

const MAILGUN_API_KEY = process.env.MAILGUN_API_KEY;
const APP_DOMAIN = process.env.APP_DOMAIN || 'iconn.app';
// Use mail.iconn.app as the standard fallback domain for all tenants
export const MAILGUN_FALLBACK_DOMAIN = `mail.${APP_DOMAIN}`;
const DEFAULT_DOMAIN = MAILGUN_FALLBACK_DOMAIN;
const DEFAULT_FROM = process.env.MAILGUN_FROM_EMAIL || `ICONN <noreply@${MAILGUN_FALLBACK_DOMAIN}>`;
// Platform-pinned From for systemEmail=true. Intentionally ignores
// MAILGUN_FROM_EMAIL so a misconfigured/legacy env var can never make a
// system message (admin reset, signup verification, team invite, billing)
// appear to come from a tenant domain like noreply@mail.graduatefutures.org.
const PLATFORM_SYSTEM_FROM = `ICONN <noreply@${MAILGUN_FALLBACK_DOMAIN}>`;
const MAILGUN_REGION = process.env.MAILGUN_REGION || 'eu';
// mailgun.js passes this to its Axios transport.  This is an actual socket /
// response timeout, not a Promise.race that leaves a send running after the
// completion worker has released its durable ownership.
const MAILGUN_TIMEOUT_MS = Math.max(1_000, Number(process.env.MAILGUN_TIMEOUT_MS) || 15_000);

let mailgunClient = null;
const FOOTER_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

const tenantEmailConfigCache = new Map();
const tenantFooterCache = new Map(); // Per-tenant footer cache
const tenantSocialConfigCache = new Map(); // Per-tenant social config cache
const TENANT_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

export function isAmbiguousDeliveryFailure(error) {
  // Mailgun wraps Axios transport failures, moving their code into text and
  // assigning a synthetic HTTP 400. That status does not prove rejection.
  const details = [error?.code, error?.message, error?.statusText, error?.details]
    .filter(value => typeof value === 'string').join(' ');
  return /\b(ETIMEDOUT|ECONNRESET|ECONNABORTED|ERR_NETWORK)\b/i.test(details)
    || error?.name === 'AbortError'
    || error?.name === 'TimeoutError'
    || /\b(timeout|timed out|network error|connection reset)\b/i.test(details);
}

export function isDeliveryRateLimit(error) {
  return Number(error?.status || error?.statusCode || error?.response?.status) === 429;
}

// Shared by delivery and read-only sender discovery; never infer this in a client.
export async function resolveDefaultSender(tenantId, dependencies = {}) {
  const config = await (dependencies.getTenantEmailConfig || getTenantEmailConfig)(tenantId);
  const fallback = dependencies.defaultFrom || DEFAULT_FROM;
  const from = config ? `${config.fromName} <${config.fromEmail}>` : fallback;
  return {
    domain: config?.domain || dependencies.defaultDomain || DEFAULT_DOMAIN,
    from,
    email: (from.match(/<([^<>]+)>/)?.[1] || from).trim(),
  };
}

export async function quoteSenderHeaders(tenantId, sender, dependencies = {}) {
  const { email } = await resolveDefaultSender(tenantId, dependencies);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new Error('Invalid workspace sending address');
  const name = String(sender.name).replace(/[\r\n]/g, ' ').replace(/["\\]/g, '');
  return { from: `"${name}" <${email}>`, replyTo: sender.email };
}

async function getTenantEmailConfig(tenantId) {
  if (!tenantId) {
    return null;
  }

  const cacheKey = tenantId;
  const cached = tenantEmailConfigCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp) < TENANT_CACHE_TTL) {
    return cached.config;
  }

  try {
    const { data: tenant, error } = await supabase
      .from('tenant')
      .select('id, name, slug, settings')
      .eq('id', tenantId)
      .single();

    if (error || !tenant) {
      console.log(`[Email Service] No tenant found for ${tenantId}`);
      return null;
    }

    const emailDomainConfig = tenant.settings?.email_domain;
    
    if (emailDomainConfig && emailDomainConfig.status === 'verified') {
      const config = {
        domain: emailDomainConfig.domain,
        fromEmail: emailDomainConfig.from_email || `noreply@${emailDomainConfig.domain}`,
        fromName: emailDomainConfig.from_name || tenant.name || 'ICONN',
      };
      tenantEmailConfigCache.set(cacheKey, { config, timestamp: Date.now() });
      return config;
    }

    tenantEmailConfigCache.set(cacheKey, { config: null, timestamp: Date.now() });
    return null;

  } catch (err) {
    console.error('[Email Service] Error fetching tenant email config:', err);
    return null;
  }
}

async function getEmailFooter(tenantId = null) {
  const cacheKey = tenantId || 'global';
  const now = Date.now();
  const cached = tenantFooterCache.get(cacheKey);
  
  if (cached && (now - cached.timestamp) < FOOTER_CACHE_TTL) {
    return cached.footer;
  }

  try {
    if (!supabase) {
      console.log('[Email Service] Supabase not configured, skipping footer');
      return null;
    }

    let query = supabase
      .from('system_settings')
      .select('setting_value')
      .eq('setting_key', 'email_footer_html');
    
    // Filter by tenant_id if provided
    if (tenantId) {
      query = query.eq('tenant_id', tenantId);
    }

    const { data, error } = await query.single();

    if (error || !data) {
      console.log(`[Email Service] No email footer configured for tenant: ${tenantId || 'global'}`);
      tenantFooterCache.set(cacheKey, { footer: null, timestamp: now });
      return null;
    } else {
      console.log(`[Email Service] Email footer loaded for tenant: ${tenantId || 'global'}`);
      tenantFooterCache.set(cacheKey, { footer: data.setting_value, timestamp: now });
      return data.setting_value;
    }
  } catch (err) {
    console.error('[Email Service] Error fetching email footer:', err);
    return null;
  }
}

export function constrainFooterForEmail(footerHtml) {
  if (!footerHtml) return footerHtml;
  let result = footerHtml;
  result = result.replace(/<img\b([^>]*?)>/gi, (match, attrs) => {
    if (/max-width/i.test(attrs)) return match;
    if (/style\s*=/i.test(attrs)) {
      return match.replace(/style\s*=\s*"([^"]*)"/i, 'style="$1; max-width: 100%; height: auto;"');
    }
    return `<img style="max-width: 100%; height: auto;"${attrs}>`;
  });
  result = result.replace(/<table\b([^>]*?)>/gi, (match, attrs) => {
    if (/max-width/i.test(attrs)) return match;
    if (/style\s*=/i.test(attrs)) {
      return match.replace(/style\s*=\s*"([^"]*)"/i, 'style="$1; max-width: 100%; width: 100%;"');
    }
    return `<table style="max-width: 100%; width: 100%;"${attrs}>`;
  });
  return result;
}

async function replaceSocialPlaceholdersInFooter(footer, tenantId = null) {
  if (!footer) return footer;
  
  try {
    if (!supabase) return footer;

    const cacheKey = tenantId || 'global';
    const now = Date.now();
    const cached = tenantSocialConfigCache.get(cacheKey);
    
    let socialConfig = null;
    
    if (cached && (now - cached.timestamp) < TENANT_CACHE_TTL) {
      socialConfig = cached.config;
    } else {
      let query = supabase
        .from('system_settings')
        .select('setting_value')
        .eq('setting_key', 'social_icons_config');
      
      // Filter by tenant_id if provided
      if (tenantId) {
        query = query.eq('tenant_id', tenantId);
      }

      const { data } = await query.single();

      if (data?.setting_value) {
        socialConfig = JSON.parse(data.setting_value);
        tenantSocialConfigCache.set(cacheKey, { config: socialConfig, timestamp: now });
      } else {
        tenantSocialConfigCache.set(cacheKey, { config: null, timestamp: now });
      }
    }

    if (!socialConfig) return footer;

    let result = footer;
    
    // Replace social media URL placeholders
    if (socialConfig.linkedin?.url) {
      result = result.replace(/\{\{linkedin_url\}\}/g, socialConfig.linkedin.url);
    }
    if (socialConfig.twitter?.url) {
      result = result.replace(/\{\{twitter_url\}\}/g, socialConfig.twitter.url);
    }
    if (socialConfig.facebook?.url) {
      result = result.replace(/\{\{facebook_url\}\}/g, socialConfig.facebook.url);
    }
    if (socialConfig.instagram?.url) {
      result = result.replace(/\{\{instagram_url\}\}/g, socialConfig.instagram.url);
    }
    if (socialConfig.youtube?.url) {
      result = result.replace(/\{\{youtube_url\}\}/g, socialConfig.youtube.url);
    }
    
    return result;
  } catch (err) {
    console.error('[Email Service] Error replacing social placeholders:', err);
    return footer;
  }
}

function getMailgunClient(timeoutMs = MAILGUN_TIMEOUT_MS) {
  if (timeoutMs !== MAILGUN_TIMEOUT_MS && MAILGUN_API_KEY) {
    const config = { username: 'api', key: MAILGUN_API_KEY, timeout: timeoutMs };
    if (MAILGUN_REGION === 'eu') config.url = 'https://api.eu.mailgun.net';
    return new Mailgun(formData).client(config);
  }
  if (!mailgunClient && MAILGUN_API_KEY) {
    const mailgun = new Mailgun(formData);
    const config = {
      username: 'api',
      key: MAILGUN_API_KEY,
      timeout: MAILGUN_TIMEOUT_MS,
    };
    
    if (MAILGUN_REGION === 'eu') {
      config.url = 'https://api.eu.mailgun.net';
    }
    
    mailgunClient = mailgun.client(config);
  }
  return mailgunClient;
}

// Keep the provider call behind a tiny injectable boundary. Production always
// supplies the configured Mailgun client; tests can verify the exact final
// envelope without loading credentials or contacting Mailgun.
export async function deliverMailgunMessage(client, domain, messageData) {
  return client.messages.create(domain, messageData);
}

// As with trial limits, an injected provider client (tests) does no lookup unless
// given one; the reserved sample domain is refused either way.
const sampleDatabase = (dependencies) => (dependencies.sampleDb !== undefined ? dependencies.sampleDb
  : dependencies.client ? null : supabase);

// An injected provider client never reaches the platform's Mailgun account.
const trialClaim = (dependencies) => dependencies.claimTrialEmails
  || (dependencies.client ? async () => ({ ok: true, release: async () => {} }) : claimTrialEmails);

async function beforeMailgunSubmission(dependencies, messageData) {
  if (!dependencies.beforeSubmit) return;
  try {
    await dependencies.beforeSubmit(messageData);
  } catch (error) {
    throw Object.assign(new Error(`Campaign delivery provenance failed: ${error.message || error}`),
      { code: 'CAMPAIGN_PROVENANCE_NOT_PERSISTED' });
  }
}

export async function sendPreparedCampaignBatch(campaignId, messages, deadline, dependencies = {}) {
  // Invalid/incompatible payloads are rejected before any provider submission.
  let envelope;
  try { envelope = buildBulkEnvelope(campaignId, messages); }
  catch { return { success: false, notSubmitted: true, incompatible: true }; }
  // Require enough budget for provenance + claim submit + Mailgun HTTP call
  // BEFORE stamping submission_started_at, so we never stamp a batch and then
  // abort before calling Mailgun (which strands rows in processing forever).
  if (deadline != null && deadline - Date.now() < 15000) {
    return { success: false, notSubmitted: true };
  }
  let trial;
  try {
    const client = dependencies.client || getMailgunClient(5000);
    if (!client) return { success: false, notSubmitted: true };
    // A batch with a sample recipient is handed to individual sends, which drop it.
    if ((await sampleAddresses(sampleDatabase(dependencies), dependencies.tenantId,
      [envelope.messageData.to].flat())).size) return { success: false, notSubmitted: true, incompatible: true };
    trial = await trialClaim(dependencies)(dependencies.tenantId, envelope.messageData);
    if (!trial.ok) return { success: false, error: trial.error };
    await beforeMailgunSubmission(dependencies, envelope.messageData);
    const response = await deliverMailgunMessage(client, envelope.domain, envelope.messageData);
    if (!response?.id) return { success: false, ambiguousEffect: true };
    return { success: true, messageId: response.id.replace(/^<|>$/g, '') };
  } catch (error) {
    if (error.code === 'CAMPAIGN_PROVENANCE_NOT_PERSISTED') {
      return { success: false, notSubmitted: true, provenanceError: true, error: error.message };
    }
    const status = Number(error?.status || error?.statusCode || error?.response?.status);
    if (definitelyRejected(error)) await trial?.release?.();
    // Never retry a timeout or server failure as an individual send.
    return { success: false, rateLimited: status === 429,
      ambiguousEffect: isAmbiguousDeliveryFailure(error) || !status || status >= 500,
      error: status ? `Mailgun batch rejected (${status})` : 'Mailgun batch outcome unknown' };
  }
}

export function mailgunSuccessMetadata(
  response,
  domain,
  messageData,
  fallback = false,
  includeRenderedContent = false,
) {
  return {
    success: true,
    messageId: response.id,
    domain,
    fromAddress: messageData.from,
    provider: 'mailgun',
    ...(fallback ? { fallback: true } : {}),
    ...(includeRenderedContent ? {
      renderedSubject: messageData.subject,
      renderedHtml: messageData.html,
      renderedText: messageData.text,
    } : {}),
  };
}

// Architectural rule: platform→tenant-owner system messages (admin password
// reset, signup verification, admin invites, billing notifications) MUST come
// from `mail.iconn.app`, NOT a tenant's own verified sending domain. Pass
// `systemEmail: true` (or use `sendSystemEmail()`) to force the platform
// domain and skip tenant-domain resolution entirely, regardless of tenantId.
// Tenant→member messages (welcomes, reminders, campaigns, form notifications)
// continue to resolve off tenantId as before.
export async function sendEmail({ to, subject, html, text, from, replyTo, cc, bcc, skipFooter = false, tenantId = null, contentWidth = null, enableTracking = false, disableTracking = false, unsubscribeUrl = null, campaignPreferences = null, attachments = null, testMode = false, systemEmail = false, inboxDelivery = null, deadlineAt = null, campaignDeadlineAt = null, resolveTransactionalPreferences = true, includeRenderedContent = false, confidentialDiagnostics = false, funnelReceipt = null, eventEmailDelivery = null, registrantSurveyDelivery = null, systemSenderName = null }, dependencies = {}) {
  if (deadlineAt && deadlineAt - Date.now() < MAILGUN_TIMEOUT_MS) {
    return { success: false, error: 'Worker deadline exhausted before Mailgun delivery' };
  }
  // Campaign workers can cap the *real socket timeout*, including a second
  // fallback-domain attempt. Other mail retains its configured timeout.
  const campaignTimeout = campaignDeadlineAt == null ? null
    : Math.max(1000, Math.min(MAILGUN_TIMEOUT_MS, 5000, Math.floor((campaignDeadlineAt - Date.now() - 4000) / 2)));
  if (campaignDeadlineAt != null && campaignDeadlineAt - Date.now() < 6000) {
    return { success: false, notSubmitted: true, error: 'Campaign deadline exhausted before Mailgun delivery' };
  }
  if (!dependencies.prepareOnly && !MAILGUN_API_KEY && !dependencies.client) {
    console.error('[Email Service] MAILGUN_API_KEY not configured');
    return {
      success: false,
      error: 'Email service not configured - missing API key',
    };
  }

  const client = dependencies.prepareOnly ? null : dependencies.client || getMailgunClient(campaignTimeout ?? MAILGUN_TIMEOUT_MS);
  if (!dependencies.prepareOnly && !client) {
    return {
      success: false,
      error: 'Failed to initialize Mailgun client',
    };
  }

  const recipients = await withoutSampleRecipients(sampleDatabase(dependencies), tenantId, { to, cc, bcc });
  if (recipients.suppressed) return { ...SAMPLE_SUPPRESSED };
  ({ to, cc, bcc } = recipients);

  // Log tenantId for debugging email domain resolution
  console.log(`[Email Service] tenantId provided: ${tenantId || 'none'}${systemEmail ? ' (systemEmail=true, forcing platform domain)' : ''}`);

  const fallbackDomain = dependencies.defaultDomain || DEFAULT_DOMAIN;
  const defaultFrom = dependencies.defaultFrom || DEFAULT_FROM;
  let domain = fallbackDomain;
  let fromAddress = from || defaultFrom;
  let attemptedDomain = domain;
  let attemptedFromAddress = fromAddress;

  if (systemEmail) {
    // System (platform→tenant-owner) messages: always send from the platform
    // domain AND the platform From identity, never from a tenant's verified
    // sending domain and never from MAILGUN_FROM_EMAIL (which may legitimately
    // be a per-deployment tenant address for non-system sends). Do not look
    // up the tenant config — the rule is mechanical, not heuristic. Any
    // caller-provided `from` is also ignored for system emails.
    // The one exception is the display name: a system email may present the
    // product's own name, but the address is always the platform's.
    const senderName = String(systemSenderName || '').replace(/[\r\n"\\<>]/g, '').trim();
    fromAddress = senderName
      ? PLATFORM_SYSTEM_FROM.replace(/^[^<]*/, () => `${senderName} `)
      : PLATFORM_SYSTEM_FROM;
    console.log(`[Email Service] systemEmail=true → forcing platform domain: ${domain}, from: ${fromAddress}`);
  } else {
    const sender = await resolveDefaultSender(tenantId, dependencies);
    domain = sender.domain;
    if (!from) fromAddress = sender.from;
    console.log(`[Email Service] Using sending domain: ${domain} (tenantId: ${tenantId || 'not provided'})`);
  }

  try {
    let finalHtml = html || '';
    if (!skipFooter) {
      const loadEmailFooter = dependencies.getEmailFooter || getEmailFooter;
      const footer = await loadEmailFooter(tenantId);
      if (footer) {
        const replaceSocialPlaceholders = dependencies.replaceSocialPlaceholdersInFooter
          || replaceSocialPlaceholdersInFooter;
        const processedFooter = await replaceSocialPlaceholders(footer, tenantId);
        const constrainedFooter = constrainFooterForEmail(processedFooter);
        const wrappedFooter = wrapEmailFooter(constrainedFooter, contentWidth);
        finalHtml = finalHtml + wrappedFooter;
        console.log(`[Email Service] Email footer appended for tenant: ${tenantId || 'global'}`);
      }
    }

    // Campaign preference aliases are recipient-specific. Resolve them only
    // after the complete message (including a runtime tenant footer) exists so
    // aliases in either embedded or appended footers receive the same campaign
    // token as the body. Transactional preference resolution remains a
    // separate, unchanged path below.
    if (campaignPreferences?.preferencesUrl) {
      const htmlResolution = resolveCampaignPreferenceTokens(
        finalHtml,
        campaignPreferences.preferencesUrl,
        { renderer: resolveTrustedPreferenceHtml },
      );
      finalHtml = htmlResolution.value;

      // Branding markers and design metadata only decide whether another
      // tenant footer should be composed. They do not prove that this final
      // MIME alternative contains a parser-approved preference destination.
      if (!htmlResolution.hasUsableDestination) {
        finalHtml += campaignPreferenceFallback(campaignPreferences.preferencesUrl);
      }

      if (typeof text === 'string') {
        const textResolution = resolveCampaignPreferenceTokens(
          text,
          campaignPreferences.preferencesUrl,
          { renderer: resolveTrustedPreferenceText },
        );
        text = textResolution.value;
        if (!textResolution.hasUsableDestination) {
          text += `\n\nManage email preferences: ${campaignPreferences.preferencesUrl}`;
        }
      } else {
        // Preserve the destination of parser-approved generated anchors when
        // deriving the plain-text MIME alternative.
        const escapedUrl = campaignPreferences.preferencesUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        text = finalHtml
          .replace(
            new RegExp(`<a\\b[^>]*href=["'](${escapedUrl})["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi'),
            (_match, href, label) => `${label} (${href})`,
          )
          .replace(/<[^>]*>/g, ' ');
      }
    }

    console.log(`[Email Service] Sending email to: ${to}, domain: ${domain}`);
    if (cc) console.log(`[Email Service] CC: ${cc}`);
    if (bcc) console.log(`[Email Service] BCC: ${bcc}`);
    console.log(`[Email Service] Subject: ${subject}`);

    if (resolveTransactionalPreferences) {
      const resolvePreferenceTokens = dependencies.resolveTransactionalPreferenceTokens
        || resolveTransactionalPreferenceTokens;
      const resolved = await resolvePreferenceTokens({ html: finalHtml, text, subject, to, cc, bcc, tenantId, systemEmail });
      finalHtml = resolved.html;
      text = resolved.text;
      subject = resolved.subject;
    }

    const messageData = {
      from: fromAddress,
      to: Array.isArray(to) ? to : [to],
      subject,
      html: finalHtml,
      text: text || finalHtml.replace(/<[^>]*>/g, ''),
    };
    
    if (replyTo) {
      messageData['h:Reply-To'] = replyTo;
    }
    
    if (cc) {
      messageData.cc = Array.isArray(cc) ? cc : [cc];
    }
    
    if (bcc) {
      messageData.bcc = Array.isArray(bcc) ? bcc : [bcc];
    }

    if (disableTracking) {
      // Bearer links must never pass through provider click analytics, even
      // when the sending domain enables tracking by default.
      messageData['o:tracking'] = 'no';
      messageData['o:tracking-opens'] = 'no';
      messageData['o:tracking-clicks'] = 'no';
    } else if (enableTracking) {
      messageData['o:tracking'] = 'yes';
      messageData['o:tracking-opens'] = 'yes';
      messageData['o:tracking-clicks'] = 'htmlonly';
    }

    if (unsubscribeUrl) {
      const mailtoAddress = `unsubscribe@${domain}`;
      messageData['h:List-Unsubscribe'] = `<mailto:${mailtoAddress}>, <${unsubscribeUrl}>`;
      messageData['h:List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }

    if (testMode) {
      messageData['o:testmode'] = 'yes';
      console.log(`[Email Service] Test mode enabled — Mailgun will accept but not deliver this email`);
    }
    if(funnelReceipt) {
      if(testMode)return {success:false,notSubmitted:true,error:'Live confirmation receipts cannot use test delivery'};
      const valid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
      if(!valid(funnelReceipt.id)||!valid(funnelReceipt.token))return {success:false,notSubmitted:true,error:'Invalid confirmation receipt identity'};
      messageData['v:iconn_funnel_confirmation']=funnelReceipt.id;
      messageData['v:iconn_funnel_receipt']=funnelReceipt.token;
    }

    // Send Survey ledger row: lets administrators reconcile an unconfirmed
    // send against Mailgun evidence. An invalid id is ignored.
    if (typeof registrantSurveyDelivery === 'string'
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(registrantSurveyDelivery)) {
      messageData['v:iconn_registrant_survey_delivery'] = registrantSurveyDelivery;
    }

    // Event email delivery ledger row (confirmation/reminder/follow-up). Kept
    // separate from campaign and funnel variables; an invalid id is ignored.
    if (typeof eventEmailDelivery === 'string'
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventEmailDelivery)) {
      messageData['v:iconn_event_email_delivery'] = eventEmailDelivery;
      // Opens only, enforced per message: click tracking would rewrite joining
      // links in event emails even when the sending domain enables it.
      if (!disableTracking) {
        messageData['o:tracking-opens'] = 'yes';
        messageData['o:tracking-clicks'] = 'no';
      }
    }

    if (attachments && Array.isArray(attachments) && attachments.length > 0) {
      messageData.attachment = attachments.map(att => ({
        filename: att.filename,
        data: att.data,
        contentType: att.contentType || 'application/octet-stream',
      }));
      console.log(`[Email Service] Adding ${attachments.length} attachment(s)`);
    }

    // Internal campaign staging only: compose the complete MIME payload without
    // contacting Mailgun or recording an inbox delivery.
    if (dependencies.prepareOnly) return { success: true, prepared: { domain, messageData } };

    // Opt-in inbox delivery: on a successful send, persist the final rendered
    // HTML to the recipient member's inbox. Swallows its own errors (never
    // throws) and must not alter sendEmail's return contract. Uses
    // messageData.from so the fallback-domain identity is captured correctly.
    const maybeRecordInbox = async () => {
      if (!inboxDelivery || !inboxDelivery.memberId) return;
      await (dependencies.recordTransactionalInboxMessage || recordTransactionalInboxMessage)({
        tenantId,
        memberId: inboxDelivery.memberId,
        to,
        subject,
        html: finalHtml,
        fromAddress: messageData.from,
        preheader: inboxDelivery.preheader || null,
        communicationCategoryId: inboxDelivery.communicationCategoryId || null,
        labelKey: inboxDelivery.labelKey || null,
      });
    };

    const trial = await trialClaim(dependencies)(tenantId, messageData, { systemEmail });
    if (!trial.ok) {
      return { success: false, error: trial.error, code: 'TRIAL_EMAIL_LIMIT', provider: 'mailgun' };
    }

    // Try sending with the tenant domain first
    try {
      if (campaignDeadlineAt != null && campaignDeadlineAt - Date.now() < campaignTimeout * 2 + 2000) {
        return { success: false, notSubmitted: true, error: 'Campaign deadline exhausted before Mailgun delivery' };
      }
      attemptedDomain = domain;
      attemptedFromAddress = messageData.from;
      await beforeMailgunSubmission(dependencies, messageData);
      if (campaignDeadlineAt != null && campaignDeadlineAt - Date.now() < campaignTimeout * 2 + 2000) {
        return { success: false, notSubmitted: true, error: 'Campaign deadline exhausted while persisting delivery provenance' };
      }
      const response = await deliverMailgunMessage(client, domain, messageData);
      console.log(`[Email Service] Email sent successfully. Message ID: ${response.id}`);
      await maybeRecordInbox();
      return mailgunSuccessMetadata(response, domain, messageData, false, includeRenderedContent);
    } catch (primaryError) {
      // If tenant domain fails with auth/domain error, fall back to default domain
      const errorMsg = primaryError.message || primaryError.toString();
      const isAuthError = errorMsg.includes('Unauthorized') || 
                          errorMsg.includes('Forbidden') || 
                          errorMsg.includes('Domain not found') ||
                          primaryError.status === 401 ||
                          primaryError.status === 403;
      
      if (isAuthError && !isDeliveryRateLimit(primaryError) && !isAmbiguousDeliveryFailure(primaryError) && domain !== fallbackDomain) {
        if (campaignDeadlineAt != null && campaignDeadlineAt - Date.now() < campaignTimeout + 2000) {
          return { success: false, notSubmitted: true, error: 'Campaign deadline exhausted before fallback delivery' };
        }
        console.warn(`[Email Service] Tenant domain ${domain} failed (${confidentialDiagnostics ? 'provider rejected request' : errorMsg}), falling back to ${fallbackDomain}`);
        
        // Update from address to use fallback domain
        const fallbackFrom = from || defaultFrom;
        messageData.from = fallbackFrom;
        attemptedDomain = fallbackDomain;
        attemptedFromAddress = messageData.from;

        await beforeMailgunSubmission(dependencies, messageData);
        if (campaignDeadlineAt != null && campaignDeadlineAt - Date.now() < campaignTimeout + 2000) {
          return { success: false, notSubmitted: true, error: 'Campaign deadline exhausted while persisting fallback provenance' };
        }
        const fallbackResponse = await deliverMailgunMessage(client, fallbackDomain, messageData);
        console.log(`[Email Service] Email sent via fallback domain. Message ID: ${fallbackResponse.id}`);
        await maybeRecordInbox();
        return mailgunSuccessMetadata(
          fallbackResponse,
          fallbackDomain,
          messageData,
          true,
          includeRenderedContent,
        );
      }
      
      // Re-throw if not an auth error or already using default domain
      if (definitelyRejected(primaryError) && !isAmbiguousDeliveryFailure(primaryError)) await trial.release();
      throw primaryError;
    }
  } catch (error) {
    const status = error?.status || error?.statusCode || error?.response?.status;
    const errMsg = confidentialDiagnostics ? 'Confidential email delivery failed'
      : error?.message || String(error) || 'Unknown error sending email';
    console.error(
      `[Email Service] Failed to send email: status=${status || 'n/a'} domain=${domain} message="${errMsg}"`
    );
    return {
      success: false,
      ...(error.code === 'CAMPAIGN_PROVENANCE_NOT_PERSISTED'
        ? { notSubmitted: true, provenanceError: true } : {}),
      error: status ? `${status}: ${errMsg}` : errMsg,
      status: status || null,
      domain: attemptedDomain,
      fromAddress: attemptedFromAddress,
      provider: 'mailgun',
      // A transport interruption can happen after the provider accepted the
      // message, so callers must surface it for manual review rather than
      // automatically replaying the send.
      ambiguousEffect: isAmbiguousDeliveryFailure(error),
      rateLimited: isDeliveryRateLimit(error),
    };
  }
}

/**
 * Convenience wrapper for platform→tenant-owner system messages (admin
 * password reset, signup verification, admin invites, billing notifications).
 * Forces sending from `mail.iconn.app` regardless of tenantId. Use this at
 * any call site where the recipient is a tenant owner/admin acting in their
 * capacity as our customer, not their tenant's members.
 */
export async function sendSystemEmail(opts) {
  return sendEmail({ ...opts, systemEmail: true });
}

export async function getEmailFooterForPreview(tenantId) {
  const footer = await getEmailFooter(tenantId);
  if (!footer) return null;
  return await replaceSocialPlaceholdersInFooter(footer, tenantId);
}

export function clearTenantEmailCache(tenantId) {
  if (tenantId) {
    tenantEmailConfigCache.delete(tenantId);
  } else {
    tenantEmailConfigCache.clear();
  }
}

export function replacePlaceholders(template, entityType, entityData, context) {
  if (!template) return '';
  
  console.log(`[replacePlaceholders] entityType="${entityType}", entityData keys: ${entityData ? Object.keys(entityData).join(', ') : 'null'}`);

  let result = template;

  // Preference tokens are reserved until the final transport envelope is known.
  
  // First handle {{placeholder}} syntax (form field mappings)
  result = result.replace(/\{\{(\w+(?:\.\w+)?)\}\}/g, (match, path) => {
    if (isPreferencePlaceholder(path)) return match;
    const parts = path.split('.');
    console.log(`[replacePlaceholders] {{}} match="${match}", path="${path}", parts=${JSON.stringify(parts)}, parts[0]="${parts[0]}", entityType="${entityType}"`);
    if (parts[0] === entityType || parts[0] === 'record') {
      const fieldName = parts[1] || parts[0];
      const value = entityData?.[fieldName];
      console.log(`[replacePlaceholders] {{}} prefix match: fieldName="${fieldName}", value="${value}"`);
      return value || match;
    }
    const directValue = entityData?.[path];
    console.log(`[replacePlaceholders] {{}} direct lookup: path="${path}", value="${directValue}"`);
    return directValue || match;
  });
  
  // Then handle [[placeholder]] syntax (core database values like [[organization.id]], [[member.email]])
  result = result.replace(/\[\[(\w+(?:\.\w+)?)\]\]/g, (match, path) => {
    const parts = path.split('.');
    console.log(`[replacePlaceholders] [[]] match="${match}", path="${path}", parts=${JSON.stringify(parts)}, parts[0]="${parts[0]}", entityType="${entityType}"`);
    if (parts[0] === entityType || parts[0] === 'record' || parts[0] === 'organization' || parts[0] === 'member') {
      const fieldName = parts[1] || parts[0];
      let value;
      if (parts[0] !== entityType && parts[1]) {
        const prefixedFieldName = `${parts[0]}_${parts[1]}`;
        value = entityData?.[prefixedFieldName] || entityData?.[fieldName];
        console.log(`[replacePlaceholders] [[]] cross-entity lookup: prefixedFieldName="${prefixedFieldName}", fieldName="${fieldName}", value="${value}"`);
      } else {
        value = entityData?.[fieldName];
        console.log(`[replacePlaceholders] [[]] prefix match: fieldName="${fieldName}", value="${value}"`);
      }
      return value || match;
    }
    const directValue = entityData?.[path];
    console.log(`[replacePlaceholders] [[]] direct lookup: path="${path}", value="${directValue}"`);
    return directValue || match;
  });
  
  return result;
}

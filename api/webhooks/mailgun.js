import { supabase } from '../_lib/database.js';
import crypto from 'crypto';
import { classifyEmailDelivery } from '../_lib/emailDeliveryClassification.js';
import { receiveFunnelMailgunReceipt } from '../_lib/eventFunnelMailgunReceipt.js';
import { applyEventEmailProviderEvent, eventEmailDeliveryIdFrom } from '../_lib/eventEmailDelivery.js';
import { cachedRead } from '../_lib/shortTtlCache.js';

const MAILGUN_WEBHOOK_SIGNING_KEY = process.env.MAILGUN_WEBHOOK_SIGNING_KEY;
const RECIPIENT_WEBHOOK_COLUMNS = 'id, campaign_id, member_id, email, status, opened_at, clicked_at, open_count, click_count, mailgun_message_id';

// Campaign-level counters (delivered_count, opened_count, bounced_count,
// complained_count, unsubscribed_count) are NOT incremented synchronously on
// the single email_campaign row per webhook. Under batch sends, thousands of
// concurrent webhooks contending on one email_campaign tuple cause Postgres
// ExclusiveLock pile-ups and PostgREST 504 / SESSION_UNAVAILABLE outages.
// Authoritative counts are derived from email_campaign_recipient by
// enrichCampaignCounts and mailgunEventSync.

function verifyWebhookSignature(timestamp, token, signature) {
  if (!MAILGUN_WEBHOOK_SIGNING_KEY) {
    console.log('[Mailgun Webhook] No signing key configured, skipping verification');
    return true;
  }

  const encodedToken = crypto
    .createHmac('sha256', MAILGUN_WEBHOOK_SIGNING_KEY)
    .update(timestamp + token)
    .digest('hex');

  return encodedToken === signature;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const eventData = req.body['event-data'] || req.body;
  const signature = req.body.signature;
  // Funnel recovery is strictly signed even when the legacy campaign route
  // permits an unconfigured signing key. Never inherit that compatibility path.
  try {
    const receipt=await receiveFunnelMailgunReceipt({body:req.body,db:supabase,signingKey:MAILGUN_WEBHOOK_SIGNING_KEY});
    if(receipt) {
      // Funnel confirmations also carry the event email stats variable. Update
      // that ledger only after the receipt verified the signature and
      // succeeded; a ledger failure asks Mailgun to retry, which is safe
      // because the receipt function is idempotent for a replayed event.
      const funnelEvent=req.body?.['event-data']||req.body;
      if(receipt.status===200&&eventEmailDeliveryIdFrom(funnelEvent)) {
        try { await applyEventEmailProviderEvent(supabase,funnelEvent); }
        catch(error) {
          console.error('[Mailgun Webhook] Event email ledger update failed:',error?.message||error);
          return res.status(500).json({error:'Event email tracking requires retry'});
        }
      }
      return res.status(receipt.status).json(receipt.body);
    }
  } catch {return res.status(503).json({error:'Receipt processing requires retry'});}

  if (signature && MAILGUN_WEBHOOK_SIGNING_KEY) {
    const isValid = verifyWebhookSignature(
      signature.timestamp,
      signature.token,
      signature.signature
    );

    if (!isValid) {
      console.error('[Mailgun Webhook] Invalid signature');
      return res.status(401).json({ error: 'Invalid signature' });
    }
  }

  if (!supabase) {
    console.error('[Mailgun Webhook] Database not configured');
    return res.status(500).json({ error: 'Database not configured' });
  }

  try {
    const eventType = eventData.event;
    const headerMessageId = eventData.message?.headers?.['message-id'];
    const topLevelMessageId = eventData['message-id'];
    const rawMessageId = headerMessageId || topLevelMessageId;
    const messageId = rawMessageId ? rawMessageId.replace(/^<|>$/g, '') : rawMessageId;
    const recipientEmail = eventData.recipient;
    const timestamp = eventData.timestamp ? new Date(eventData.timestamp * 1000).toISOString() : new Date().toISOString();

    console.log(`[Mailgun Webhook] Received ${eventType} event for ${recipientEmail}, messageId: ${messageId || 'none'} (header: ${headerMessageId || 'none'}, top-level: ${topLevelMessageId || 'none'})`);

    // Event emails (confirmations, reminders, follow-ups) carry their own
    // ledger id. Match them first so the email-only campaign fallback below can
    // never attribute them to a campaign.
    if (eventEmailDeliveryIdFrom(eventData)) {
      const outcome = await applyEventEmailProviderEvent(supabase, eventData);
      const { error: evidenceError } = await supabase.from('email_event').insert({
        tenant_id: outcome?.tenant_id || null,
        event_type: eventType,
        email: recipientEmail,
        mailgun_message_id: messageId,
        mailgun_event_id: eventData.id,
        severity: eventData.severity,
        reason: eventData.reason,
        delivery_status_code: eventData['delivery-status']?.code,
        delivery_status_message: eventData['delivery-status']?.message,
        raw_event: { ...eventData, _iconnect_verified_provider: Boolean(signature && MAILGUN_WEBHOOK_SIGNING_KEY) },
        event_timestamp: timestamp
      });
      if (evidenceError) throw new Error('Could not persist email delivery event');
      return res.status(200).json({ success: true, eventEmail: Boolean(outcome?.matched) });
    }

    let recipient = null;
    let campaign = null;
    const bulkCampaignId = eventData['user-variables']?.iconn_campaign_id;

    if (bulkCampaignId) {
      // Batch message IDs are not unique to a recipient. The signed provider
      // event must identify both the campaign and envelope recipient.
      if (/^[0-9a-f-]{36}$/i.test(bulkCampaignId) && typeof recipientEmail === 'string' && !recipientEmail.includes('*')) {
        const { data } = await supabase.from('email_campaign_recipient')
          .select(RECIPIENT_WEBHOOK_COLUMNS)
          .eq('campaign_id', bulkCampaignId).ilike('email', recipientEmail.replace(/[%_\\]/g, '\\$&'))
          .in('status', ['processing', 'sent', 'delivered', 'opened', 'clicked', 'bounced', 'complained', 'unsubscribed'])
          .single();
        recipient = data || null;
      }
    } else if (messageId) {
      let lookup = supabase
        .from('email_campaign_recipient')
        .select(RECIPIENT_WEBHOOK_COLUMNS)
        .eq('mailgun_message_id', messageId);
      if (recipientEmail) lookup = lookup.eq('email', recipientEmail);
      const { data } = await lookup.single();

      if (data) {
        recipient = data;
        console.log(`[Mailgun Webhook] Matched recipient ${data.id} for campaign ${data.campaign_id} via messageId`);
      } else {
        console.log(`[Mailgun Webhook] No recipient found for messageId: ${messageId}`);
      }
    }

    if (!bulkCampaignId && !recipient && recipientEmail && eventType !== 'clicked') {
      const { data: fallbackRecipients } = await supabase
        .from('email_campaign_recipient')
        .select(RECIPIENT_WEBHOOK_COLUMNS)
        .eq('email', recipientEmail)
        .in('status', ['sent', 'delivered', 'opened', 'clicked'])
        .order('sent_at', { ascending: false })
        .limit(5);

      if (fallbackRecipients && fallbackRecipients.length > 0) {
        recipient = fallbackRecipients[0];
        console.log(`[Mailgun Webhook] Fallback: matched recipient ${recipient.id} for campaign ${recipient.campaign_id} via email ${recipientEmail} (stored msgId: ${recipient.mailgun_message_id})`);
      } else {
        console.log(`[Mailgun Webhook] No recipient found via email fallback for ${recipientEmail}`);
      }
    }

    if (recipient) {
      if (bulkCampaignId && messageId && !recipient.mailgun_message_id) {
        // Webhooks can arrive before the worker persists acceptance. Preserve
        // evidence on that row without overwriting an already-recorded ID.
        const { error } = await supabase.from('email_campaign_recipient')
          .update({ mailgun_message_id: messageId })
          .eq('id', recipient.id).eq('campaign_id', bulkCampaignId)
          .is('mailgun_message_id', null);
        if (error) throw error;
        recipient = { ...recipient, mailgun_message_id: messageId };
      }
      campaign = await cachedRead(`campaign_tenant:${recipient.campaign_id}`, async () => {
        const { data: campaignData, error } = await supabase
          .from('email_campaign')
          .select('id, tenant_id')
          .eq('id', recipient.campaign_id)
          .single();
        if (error) throw error;
        return campaignData;
      }, { ttlMs: 300_000 });
    }

    const { error: eventWriteError } = await supabase.from('email_event').insert({
      tenant_id: campaign?.tenant_id,
      campaign_id: recipient?.campaign_id,
      recipient_id: recipient?.id,
      member_id: recipient?.member_id,
      event_type: eventType,
      email: recipientEmail,
      mailgun_message_id: messageId,
      mailgun_event_id: eventData.id,
      severity: eventData.severity,
      reason: eventData.reason,
      delivery_status_code: eventData['delivery-status']?.code,
      delivery_status_message: eventData['delivery-status']?.message,
      client_type: eventData['client-info']?.['client-type'],
      client_name: eventData['client-info']?.['client-name'],
      client_os: eventData['client-info']?.['client-os'],
      device_type: eventData['client-info']?.['device-type'],
      country: eventData.geolocation?.country,
      region: eventData.geolocation?.region,
      city: eventData.geolocation?.city,
      raw_event: { ...eventData, _iconnect_verified_provider: Boolean(signature && MAILGUN_WEBHOOK_SIGNING_KEY) },
      event_timestamp: timestamp
    });
    // The database derives delivery outcome and suppression from this evidence.
    // Do not acknowledge an event whose durable write failed.
    if (eventWriteError) throw new Error('Could not persist email delivery event');

    // Retained provider evidence is deduplicated in the database, including
    // webhook/sync races. It must never increment iConnect request counts.
    if (eventType === 'clicked') return res.status(200).json({ success: true });

    if (recipient) {
      const existingRecipient = recipient;

      switch (eventType) {
        case 'delivered': {
          // When email_event matched the recipient's exact provider message ID,
          // email, and tenant_id, the AFTER INSERT trigger record_email_delivery_event
          // already atomically updated email_campaign_recipient (delivery_outcome,
          // status, delivered_at). Skip the redundant PATCH on that hot path.
          const storedMsgId = recipient.mailgun_message_id ? String(recipient.mailgun_message_id).replace(/^<|>$/g, '') : '';
          const triggerUpdated = Boolean(
            storedMsgId && messageId && storedMsgId === messageId
            && campaign?.tenant_id
            && recipientEmail
            && String(recipient.email || '').trim().toLowerCase() === String(recipientEmail).trim().toLowerCase()
          );
          if (!triggerUpdated) {
            await supabase
              .from('email_campaign_recipient')
              .update({ status: 'delivered', delivered_at: timestamp })
              .eq('id', recipient.id);
          }
          break;
        }

        case 'opened': {
          const newOpenCount = (existingRecipient?.open_count || 0) + 1;
          const recipientUpdate = { open_count: newOpenCount };
          const isFirstOpen = !existingRecipient?.opened_at;

          if (isFirstOpen) {
            recipientUpdate.status = 'opened';
            recipientUpdate.opened_at = timestamp;
          }

          await supabase
            .from('email_campaign_recipient')
            .update(recipientUpdate)
            .eq('id', recipient.id);
          break;
        }

        case 'failed':
        case 'bounced': {
          // Temporary/exhausted delivery states were already recorded by the
          // event trigger. They must not inflate permanent-bounce counters.
          if (classifyEmailDelivery(eventData) !== 'hard_bounce') break;
          await supabase
            .from('email_campaign_recipient')
            .update({
              status: 'bounced',
              bounced_at: timestamp,
              error_message: eventData.reason || eventData['delivery-status']?.message
            })
            .eq('id', recipient.id);

          if (eventData.severity === 'permanent') {
            await supabase
              .from('member')
              .update({ 
                email_bounced: true,
                email_bounce_reason: eventData.reason 
              })
              .eq('id', recipient.member_id);
          }
          break;
        }

        case 'complained': {
          await supabase
            .from('email_campaign_recipient')
            .update({ status: 'complained', complained_at: timestamp })
            .eq('id', recipient.id);

          await supabase.from('email_unsubscribe').upsert({
            tenant_id: campaign?.tenant_id,
            email: recipientEmail,
            member_id: recipient.member_id,
            unsubscribe_type: 'all',
            campaign_id: recipient.campaign_id,
            reason: 'Spam complaint',
            source: 'complaint'
          }, { 
            onConflict: 'tenant_id,email,unsubscribe_type,communication_category_id' 
          });
          break;
        }

        case 'unsubscribed': {
          await supabase
            .from('email_campaign_recipient')
            .update({ status: 'unsubscribed', unsubscribed_at: timestamp })
            .eq('id', recipient.id);

          await supabase.from('email_unsubscribe').upsert({
            tenant_id: campaign?.tenant_id,
            email: recipientEmail,
            member_id: recipient.member_id,
            unsubscribe_type: 'all',
            campaign_id: recipient.campaign_id,
            source: 'webhook'
          }, { 
            onConflict: 'tenant_id,email,unsubscribe_type,communication_category_id' 
          });
          break;
        }
      }
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    console.error('[Mailgun Webhook] Error processing event:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export const config = {
  api: {
    bodyParser: true
  }
};

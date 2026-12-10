/**
 * POST /api/webhooks/mux
 *
 * Verified, idempotent Mux webhook endpoint.
 * - Verifies `mux-signature` header against the active environment's Mux webhook secret.
 * - Durably deduplicates deliveries in `video_webhook_event` keyed by `mux_event_id`.
 * - Updates `video_asset` lifecycle status, metadata, caption tracks, and daily storage/encoding usage.
 */

import { supabase } from '../_lib/database.js';
import { getMuxConfig } from '../_lib/muxConfig.js';
import { verifyMuxWebhookSignature } from '../_lib/muxService.js';
import { parseMuxPassthrough, processMuxWebhookEvent } from '../_lib/muxWebhookProcessor.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

async function readRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody, 'utf8');
  return await new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function handleMuxWebhook(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const env = dependencies.env ?? process.env;
  const processEvent = dependencies.processMuxWebhookEvent ?? processMuxWebhookEvent;
  const nowSeconds = dependencies.nowSeconds ?? Math.floor(Date.now() / 1000);

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const muxConfig = getMuxConfig(env);
  if (!muxConfig.webhookSecret) {
    console.error(`[mux webhook] Webhook secret not configured for ${muxConfig.environment}`);
    return res.status(503).json({ error: 'Webhook not configured' });
  }

  let rawBody;
  try {
    rawBody = await readRawBody(req);
  } catch (err) {
    return res.status(400).json({ error: 'Failed to read request body' });
  }

  const signatureHeader = req.headers?.['mux-signature'] || req.headers?.['Mux-Signature'];
  const verification = verifyMuxWebhookSignature(rawBody, signatureHeader, muxConfig.webhookSecret, {
    nowSeconds,
  });

  if (!verification.valid) {
    console.warn(`[mux webhook] Signature verification failed: ${verification.reason}`);
    return res.status(401).json({ error: 'Invalid webhook signature', reason: verification.reason });
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  const muxEventId = event?.id;
  const eventType = event?.type;
  if (!muxEventId || !eventType) {
    return res.status(400).json({ error: 'Missing Mux event id or type' });
  }

  const data = event?.data || {};
  const passthrough = parseMuxPassthrough(data.passthrough || data.new_asset_settings?.passthrough);
  const isUploadEvent = eventType.startsWith('video.upload.');
  const muxUploadId = isUploadEvent ? data.id : (data.upload_id || null);
  const muxAssetId = isUploadEvent ? (data.asset_id || null) : (data.asset_id || data.id || null);

  // Durable idempotency insert
  const { data: inserted, error: insertError } = await db
    .from('video_webhook_event')
    .upsert(
      {
        mux_event_id: muxEventId,
        event_type: eventType,
        environment: muxConfig.environment,
        mux_asset_id: muxAssetId,
        mux_upload_id: muxUploadId,
        tenant_id: passthrough.tenantId || null,
        processing_status: 'pending',
        payload: event,
      },
      { onConflict: 'mux_event_id', ignoreDuplicates: true }
    )
    .select('id');

  if (insertError) {
    console.error(`[mux webhook] Failed to log event ${muxEventId}:`, insertError.message);
    return res.status(500).json({ error: 'Failed to record webhook event' });
  }

  if (!inserted || inserted.length === 0) {
    return res.status(200).json({ received: true, duplicate: true, eventId: muxEventId });
  }

  const eventRowId = inserted[0].id;

  try {
    const outcome = await processEvent(db, event, { environment: muxConfig.environment });
    const { error: updateErr } = await db
      .from('video_webhook_event')
      .update({
        processing_status: outcome.handled ? 'processed' : 'skipped',
        processing_error: outcome.handled ? null : outcome.detail,
        tenant_id: outcome.tenantId || passthrough.tenantId || null,
        processed_at: new Date().toISOString(),
      })
      .eq('id', eventRowId);

    if (updateErr) {
      console.error(`[mux webhook] Failed to update event status ${muxEventId}:`, updateErr.message);
    }

    return res.status(200).json({
      received: true,
      duplicate: false,
      eventId: muxEventId,
      status: outcome.handled ? 'processed' : 'skipped',
      action: outcome.action,
    });
  } catch (err) {
    console.error(`[mux webhook] Processing failed for ${muxEventId}:`, err.message);
    await db
      .from('video_webhook_event')
      .update({
        processing_status: 'failed',
        processing_error: err.message,
        processed_at: new Date().toISOString(),
      })
      .eq('id', eventRowId);

    // Acknowledge 200 after durable logging so Mux doesn't hammer endlessly on non-transient bugs,
    // while surfacing failure in video_webhook_event for ops/reconciliation.
    return res.status(200).json({
      received: true,
      duplicate: false,
      eventId: muxEventId,
      status: 'failed',
      error: err.message,
    });
  }
}

export default async function handler(req, res) {
  return handleMuxWebhook(req, res);
}

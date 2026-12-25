/**
 * POST /api/webhooks/stripe-plan
 *
 * The platform's own Stripe account (`PLATFORM_STRIPE_SECRET_KEY` and
 * `PLATFORM_STRIPE_PLAN_WEBHOOK_SECRET`). Listens for checkout.session.completed,
 * customer.subscription.created, updated and deleted, and invoice.paid (which
 * lifts trial limits); each one re-reads the subscription from Stripe. A
 * cancelled organisation is paused, not moved to
 * the old Free level.
 *
 * Body parsing is disabled so the signature can be checked against the raw body.
 */

import Stripe from 'stripe';
import { supabase } from '../_lib/database.js';
import { syncSubscription } from '../_lib/billingStripe.js';

export const config = { api: { bodyParser: false } };

const PLATFORM_STRIPE_KEY = process.env.PLATFORM_STRIPE_SECRET_KEY;
const WEBHOOK_SECRET = process.env.PLATFORM_STRIPE_PLAN_WEBHOOK_SECRET;

async function readRawBody(req) {
  return await new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  if (!PLATFORM_STRIPE_KEY || !WEBHOOK_SECRET) {
    console.error('[stripe-plan webhook] Missing PLATFORM_STRIPE_SECRET_KEY or PLATFORM_STRIPE_PLAN_WEBHOOK_SECRET');
    return res.status(503).json({ error: 'Webhook not configured' });
  }

  const stripe = new Stripe(PLATFORM_STRIPE_KEY);
  const signature = req.headers['stripe-signature'];

  let event;
  try {
    const raw = await readRawBody(req);
    event = stripe.webhooks.constructEvent(raw, signature, WEBHOOK_SECRET);
  } catch (err) {
    console.error('[stripe-plan webhook] Invalid signature:', err.message);
    return res.status(400).json({ error: `Webhook Error: ${err.message}` });
  }

  try {
    const object = event.data.object;
    let subscriptionId = null;
    if (event.type === 'checkout.session.completed') {
      subscriptionId = object.mode === 'subscription' && object.subscription;
    } else if (event.type.startsWith('customer.subscription.')) {
      subscriptionId = object.id;
    } else if (event.type === 'invoice.paid') {
      subscriptionId = object.subscription || object.parent?.subscription_details?.subscription;
    }
    if (subscriptionId) await syncSubscription(supabase, stripe, subscriptionId);
  } catch (err) {
    console.error('[stripe-plan webhook] handler error:', err);
    return res.status(500).json({ error: 'Webhook handler error' });
  }

  return res.status(200).json({ received: true });
}

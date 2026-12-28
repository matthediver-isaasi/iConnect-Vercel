/** GET /api/public/package-levels -> public pricing: the levels, billing terms, Launch Partnership and Bespoke. */
import { supabase } from '../../_lib/database.js';
import { loadLevels, withPrices } from '../../_lib/packageRequest.js';
import { loadBillingSettings } from '../../_lib/billing.js';
import { stripeConfigured } from '../../_lib/billingStripe.js';
import { loadPublicPartnership } from '../../_lib/launchPartnership.js';
import { loadPublicBespoke } from '../../_lib/bespoke.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  try {
    const [levels, settings, launchPartnership, bespoke] = await Promise.all([
      loadLevels(supabase), loadBillingSettings(supabase), loadPublicPartnership(supabase), loadPublicBespoke(supabase),
    ]);
    const body = !settings?.enabled || !stripeConfigured()
      ? { levels, billing: null }
      : await withPrices(supabase, levels, settings);
    // Public and the same for everyone, so Vercel's network keeps a copy and
    // refreshes it in the background: platform admin changes show within about
    // a minute. Browsers are still told not to store it (vercel.json).
    res.setHeader('Vercel-CDN-Cache-Control', 's-maxage=60, stale-while-revalidate=3600');
    return res.status(200).json({ ...body, launchPartnership, bespoke });
  } catch (error) {
    console.error('[package-levels]', error.message);
    return res.status(500).json({ error: 'Could not load the levels' });
  }
}

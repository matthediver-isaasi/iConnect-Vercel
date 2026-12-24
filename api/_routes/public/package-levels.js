/** GET /api/public/package-levels -> the levels shown at signup. */
import { supabase } from '../../_lib/database.js';
import { loadLevels, withPrices } from '../../_lib/packageRequest.js';
import { loadBillingSettings } from '../../_lib/billing.js';
import { stripeConfigured } from '../../_lib/billingStripe.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  try {
    const levels = await loadLevels(supabase);
    const settings = await loadBillingSettings(supabase);
    if (!settings?.enabled || !stripeConfigured()) return res.status(200).json({ levels, billing: null });
    return res.status(200).json(await withPrices(supabase, levels, settings));
  } catch (error) {
    console.error('[package-levels]', error.message);
    return res.status(500).json({ error: 'Could not load the levels' });
  }
}

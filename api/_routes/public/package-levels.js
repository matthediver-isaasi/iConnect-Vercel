/** GET /api/public/package-levels -> the levels shown at signup. */
import { supabase } from '../../_lib/database.js';
import { loadLevels } from '../../_lib/packageRequest.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  try {
    return res.status(200).json({ levels: await loadLevels(supabase) });
  } catch (error) {
    console.error('[package-levels]', error.message);
    return res.status(500).json({ error: 'Could not load the levels' });
  }
}

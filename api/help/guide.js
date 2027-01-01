import { supabase } from '../_lib/database.js';
import { resolveViewer, loadGuide } from '../_lib/helpCentre.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const viewer = await resolveViewer(req, { surface: String(req.query.surface || '') });
    if (!viewer) return res.status(401).json({ error: 'Authentication required' });
    const result = await loadGuide(supabase, viewer, String(req.query.slug || '').slice(0, 100));
    // Unpublished, unknown and not permitted look the same.
    if (!result) return res.status(404).json({ error: "This help guide isn't available." });
    return res.status(200).json(result);
  } catch (error) {
    console.error('[help guide]', error.message);
    return res.status(500).json({ error: 'Could not load this guide.' });
  }
}

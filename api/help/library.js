import { supabase } from '../_lib/database.js';
import { resolveViewer, loadCatalogue, buildLibrary } from '../_lib/helpCentre.js';

const text = (value, max = 100) => String(Array.isArray(value) ? value[0] : value || '').slice(0, max);

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const viewer = await resolveViewer(req, { surface: text(req.query.surface) });
    if (!viewer) return res.status(401).json({ error: 'Authentication required' });
    const catalogue = await loadCatalogue(supabase, viewer);
    return res.status(200).json(buildLibrary(catalogue, {
      q: text(req.query.q, 200), audience: text(req.query.audience), format: text(req.query.format),
      category: text(req.query.category), page: text(req.query.page, 6),
    }));
  } catch (error) {
    console.error('[help library]', error.message);
    return res.status(500).json({ error: 'Could not load the Help Centre.' });
  }
}

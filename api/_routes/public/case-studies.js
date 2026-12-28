/** GET /api/public/case-studies -> the published customer case studies. */
import { supabase } from '../../_lib/database.js';
import { loadPublishedStudies } from '../../_lib/caseStudies.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  try {
    return res.status(200).json({ studies: await loadPublishedStudies(supabase) });
  } catch (error) {
    console.error('[case-studies]', error.message);
    return res.status(500).json({ error: 'Case studies could not be loaded.' });
  }
}

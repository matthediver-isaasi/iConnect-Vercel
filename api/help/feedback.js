import { supabase } from '../_lib/database.js';
import { resolveViewer, loadCatalogue } from '../_lib/helpCentre.js';

const recent = new Map();

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const hits = (recent.get(ip) || []).filter((t) => now - t < 60000);
  if (hits.length >= 10) return res.status(429).json({ error: 'Too many requests.' });
  recent.set(ip, [...hits, now]);
  if (recent.size > 1000) recent.clear();
  try {
    const viewer = await resolveViewer(req, { surface: req.body?.surface });
    if (!viewer) return res.status(401).json({ error: 'Authentication required' });
    const { articles } = await loadCatalogue(supabase, viewer);
    const article = articles.find((a) => a.id === req.body?.articleId);
    if (!article || typeof req.body?.helpful !== 'boolean') return res.status(400).json({ error: 'Invalid feedback' });
    const { error } = await supabase.from('help_feedback').insert({
      article_id: article.id,
      helpful: req.body.helpful,
      comment: String(req.body.comment || '').trim().slice(0, 1000) || null,
    });
    if (error) throw error;
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('[help feedback]', error.message);
    return res.status(500).json({ error: 'Could not save your feedback.' });
  }
}

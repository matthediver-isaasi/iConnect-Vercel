import { supabase } from '../_lib/database.js';
import { timingSafeEqual } from 'node:crypto';
export default async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  const expected = process.env.CRON_SECRET && Buffer.from(`Bearer ${process.env.CRON_SECRET}`);
  const provided = Buffer.from(req.headers?.authorization || '');
  if (!expected || provided.length !== expected.length || !timingSafeEqual(provided, expected))
    return res.status(401).json({ error: 'Unauthorized' });
  const db = deps.db || supabase;
  const { data: ready, error: unavailable } = await db.rpc('native_survey_ready');
  if (unavailable || ready !== true) return res.status(503).json({ error: 'Native survey migration is not ready.' });
  const { data, error } = await db.rpc('native_survey_expire');
  if (error) return res.status(503).json({ error: 'Receipt expiry failed; retry required.' });
  return res.status(200).json({ expired: data });
}

/**
 * Finishes sample content copies whose setup screen was closed, and retries
 * ones that failed. Each run works for under its time limit and can be repeated.
 */
import { supabase } from '../_lib/database.js';
import { runPendingProvisionJobs } from '../_lib/libraryProvisioner.js';

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).json({ error: 'Cron secret not configured' });
  if (req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  try {
    return res.status(200).json(await runPendingProvisionJobs(supabase));
  } catch (error) {
    console.error('[provision-sample-content]', error.message);
    return res.status(500).json({ error: 'The run failed' });
  }
}

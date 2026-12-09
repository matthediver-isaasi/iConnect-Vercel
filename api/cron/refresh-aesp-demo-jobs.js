// Daily rollover of AESP demo tenant job postings (CRON_SECRET-guarded).
//
// Keeps active and pending_approval AESP demo job postings from expiring so
// the demo job board and management view remain continuously live. Strictly
// scoped to the verified AESP demo tenant; rejected postings and all other
// tenants are never modified.

import { timingSafeEqual } from 'node:crypto';
import { supabase } from '../_lib/database.js';
import { refreshAespDemoJobPostings } from '../_lib/aespDemoJobRollover.js';

function isAuthorizedCronRequest(req, cronSecret) {
  if (!cronSecret) return false;
  const expected = Buffer.from(`Bearer ${cronSecret}`);
  const provided = Buffer.from(req.headers?.authorization || '');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export default async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'private, no-store');

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const cronSecret = deps.cronSecret !== undefined ? deps.cronSecret : process.env.CRON_SECRET;
  if (!isAuthorizedCronRequest(req, cronSecret)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const db = deps.db || supabase;
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const startedAt = Date.now();
  const now = deps.now ? new Date(deps.now) : new Date();

  try {
    const result = await refreshAespDemoJobPostings(db, { now });

    const status = result.failed > 0
      ? 'partial'
      : (result.updated > 0 ? 'success' : 'no_action');
    const summary = result.skipped
      ? `Skipped (${result.reason})`
      : `Scanned ${result.scanned}, updated ${result.updated}, unchanged ${result.unchanged}, failed ${result.failed}`;

    const { error: logErr } = await db.from('scheduled_task_log').insert({
      tenant_id: result.tenantId || null,
      task_name: 'refresh_aesp_demo_jobs',
      task_display_name: 'Refresh AESP Demo Job Postings',
      status,
      summary,
      items_processed: result.scanned,
      items_succeeded: result.updated,
      items_failed: result.failed,
      duration_ms: Date.now() - startedAt,
    });
    if (logErr) {
      console.error('[cron/refresh-aesp-demo-jobs] Failed to write scheduled_task_log:', logErr.message);
    }

    return res.status(result.failed > 0 ? 500 : 200).json(result);
  } catch (err) {
    console.error('[cron/refresh-aesp-demo-jobs] Unexpected error:', err);
    return res.status(500).json({ error: 'AESP demo job posting refresh failed' });
  }
}

/**
 * GET/POST /api/cron/lms-drip-notifications
 *
 * CRON_SECRET-protected scheduled worker that detects newly unlocked date-based
 * (`specific_date`) and days-after-enrolment (`days_after_enrolment`) LMS
 * modules/lessons for opted-in published courses and sends idempotent unlock emails.
 */

import { supabase } from '../_lib/database.js';
import { processLmsDripNotifications } from '../_lib/lmsDripNotificationService.js';

export async function handleLmsDripNotificationsCron(req, res, dependencies = {}) {
  const authHeader = req.headers?.authorization;
  const cronSecret = dependencies.cronSecret ?? process.env.CRON_SECRET;

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    console.log('[cron/lms-drip-notifications] Unauthorized request');
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const db = dependencies.db ?? supabase;
  if (!db) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  try {
    const result = await processLmsDripNotifications(db, {
      now: dependencies.now,
      maxSends: dependencies.maxSends ?? 50,
      dependencies,
    });
    console.log(
      `[cron/lms-drip-notifications] Scanned ${result.coursesScanned} courses: ${result.sent} sent, ${result.skipped} skipped, ${result.failed} failed`
    );
    return res.status(200).json({
      message: 'LMS drip notifications processed',
      ...result,
    });
  } catch (err) {
    console.error('[cron/lms-drip-notifications] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default async function handler(req, res) {
  return handleLmsDripNotificationsCron(req, res);
}

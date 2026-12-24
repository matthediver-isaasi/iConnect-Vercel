import { packageGated } from '../_lib/packageGate.js';
import { processScheduledCampaigns } from '../_lib/campaignService.js';
import { createHeartbeatReporter, HEARTBEAT_ENV_VARS } from '../_lib/heartbeat.js';

async function handler(req, res) {
  // vercel.json sets maxDuration=300s; stop starting new sends at 240s so
  // in-flight Mailgun calls and DB status writes finish cleanly with 60s margin.
  const deadline = Date.now() + 240_000;
  const authHeader = req.headers.authorization;
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    console.log('[Process Scheduled Campaigns] Unauthorized request');
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const reportHeartbeat = createHeartbeatReporter({
    envVar: HEARTBEAT_ENV_VARS.scheduledCampaigns,
  });

  try {
    const result = await processScheduledCampaigns({ deadline });

    if (!result.success) {
      await reportHeartbeat(false);
      return res.status(500).json({ error: result.error });
    }

    await reportHeartbeat(true);
    return res.json(result);
  } catch (error) {
    console.error('[Process Scheduled Campaigns] Error:', error);
    await reportHeartbeat(false);
    return res.status(500).json({ error: error.message });
  }
}

export default packageGated(handler);

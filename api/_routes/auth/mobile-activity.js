import { mobileActivityHeaders, recordMobileActivity } from '../../_lib/mobileActivity.js';

/**
 * Bearer-only mobile activity heartbeat endpoint.
 * Records member.last_mobile_activity using server time with server-side throttling.
 */
export default async function handler(req, res, deps = {}) {
  mobileActivityHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const result = await recordMobileActivity(req, deps);
    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('[Mobile Activity] Unexpected error:', error?.message || error);
    return res.status(500).json({
      success: false,
      error: 'Failed to record mobile activity',
      code: 'MOBILE_ACTIVITY_ERROR',
    });
  }
}

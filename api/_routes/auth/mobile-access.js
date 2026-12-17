import { loadMobileAccess, mobileAccessHeaders, sendMobileAccessError } from '../../_lib/mobileAccess.js';

/** Existing bearer session and current tenant-bound RBAC are the only authority. */
export default async function handler(req, res, deps = {}) {
  mobileAccessHeaders(res);
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    return res.status(200).json({ data: await loadMobileAccess(req, deps) });
  } catch (error) {
    return sendMobileAccessError(res, error);
  }
}

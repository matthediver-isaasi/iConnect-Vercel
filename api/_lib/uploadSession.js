/**
 * Sign-in gate for the general upload endpoints (api/integrations/*). Neither
 * has a public flow: anonymous form attachments go through
 * api/storage/signed-upload-url, which ties them to a form.
 */
import { getTenantContext } from './tenantContext.js';
import { sendSessionUnavailable } from './sessionAvailability.js';

/** The signed-in tenant context, or null once a refusal has been sent. */
export async function requireUploadSession(req, res, getContext = getTenantContext) {
  let context;
  try {
    context = await getContext(req);
  } catch (error) {
    if (sendSessionUnavailable(res, error)) return null;
    console.error('[uploadSession] could not verify the session:', error);
    res.status(500).json({ error: 'Upload failed: could not verify your session' });
    return null;
  }
  if (!context?.isAuthenticated || !context.tenantId) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  if (context.tenantMismatch) {
    res.status(409).json({ code: 'TENANT_CONTEXT_CHANGED', error: 'Reload this tab after switching organisation.' });
    return null;
  }
  return context;
}

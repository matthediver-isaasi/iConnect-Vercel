/**
 * Trial storage limit for the general upload endpoints, which are not tied to
 * an organisation in their path. Other organisations are not checked or counted
 * here, exactly as before.
 */
import { supabase } from './database.js';
import { loadTrialLimits } from './trialLimits.js';

/** `{ tenantId }` for a trial organisation (with `refusal` when full), else `{}`. */
export async function checkTrialUpload(tenantId, fileSizeBytes) {
  if (!(await loadTrialLimits(supabase, tenantId))) return {};
  const { checkStorageQuota } = await import('./planQuota.js');
  const check = await checkStorageQuota(tenantId, { fileSizeBytes });
  return { tenantId, refusal: check.ok ? null : check };
}

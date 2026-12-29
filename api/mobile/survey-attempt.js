import { packageGated } from '../_lib/packageGate.js';
import { createClient } from '../_lib/supabaseClient.js';
import { resolveTenantFromRequest } from '../_lib/tenantResolver.js';
import { nativeSurveyPrincipal, nativeAttemptScope, nativeReceipt, nativeAttemptHTTP } from '../_lib/nativeSurvey.js';
async function handler(req, res, deps = {}) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
  res.setHeader('Referrer-Policy', 'no-referrer');
  // POST avoids putting assignment or attempt credentials in URLs/logs.
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.', code: 'METHOD_NOT_ALLOWED' });
  try {
    const tenant = deps.tenant || await resolveTenantFromRequest(req);
    if (!tenant) return res.status(404).json({ error: 'Workspace not found.' });
    const db = deps.db || createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
    const member = await nativeSurveyPrincipal(req, tenant, { ...deps, db });
    const body = req.body || {};
    if (Object.keys(body).some(k => !['native_contract', 'assignment_token', 'expected_snapshot', 'idempotency_key'].includes(k)))
      return res.status(400).json({ error: 'Unexpected recovery data.', code: 'NATIVE_REQUEST_KEYS_INVALID' });
    const { data: assignment, error } = await db.from('event_survey_assignment').select('id')
      .eq('tenant_id', tenant.id).eq('token', body.assignment_token).maybeSingle();
    if (error) return res.status(503).json({ outcome: 'unresolved', code: 'ATTEMPT_UNRESOLVED' });
    if (!assignment) return res.status(404).json({ error: 'Survey not found.' });
    const result = await nativeReceipt(db, nativeAttemptScope(body, tenant.id, member.id, assignment.id));
    return res.status(nativeAttemptHTTP(result)).json(result);
  } catch (e) {
    return res.status([400, 401, 403, 409].includes(e.status) ? e.status : 503)
      .json({ error: e.status ? e.message : 'Survey recovery unavailable.', code: e.code || 'ATTEMPT_UNRESOLVED',
        ...(e.status === 503 && { outcome: 'unresolved' }) });
  }
}

export default packageGated(handler);

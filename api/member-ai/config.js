import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { getTenantContext } from '../_lib/tenantContext.js';
import { getSessionMember, getSessionTenantUser } from '../_lib/session.js';
import { viewerSuggestions } from '../_lib/memberAiViewer.js';
import { loadTenantAiAssistantConfig } from '../_lib/tenantAiAssistant.js';

async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  try {
    const ctx = await getTenantContext(req);
    if (!ctx?.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
    if (ctx.tenantMismatch) return res.status(401).json({ error: 'Authentication required' });
    if (!ctx.tenantId) return res.status(400).json({ error: 'Workspace context required' });
    if (req.query?.view === 'suggestions') {
      const { status, body } = await viewerSuggestions({
        db: supabase, req, ctx, getSessionMember, getSessionTenantUser,
      });
      return res.status(status).json(body);
    }
    const config = await loadTenantAiAssistantConfig(ctx.tenantId);
    // Portal members need the public persona, not private tenant prompt instructions.
    // A tenantUserId in context alone is not authorization: verify the session now.
    const tenantUser = ctx.tenantUserId ? await getSessionTenantUser(req) : null;
    const adminTenantId = tenantUser?._sessionTenantId || tenantUser?.tenant_id;
    if (tenantUser && adminTenantId === ctx.tenantId && tenantUser.id === ctx.tenantUserId) {
      return res.status(200).json(config);
    }
    const { responsePolicy, ...publicConfig } = config;
    return res.status(200).json(publicConfig);
  } catch (error) {
    console.error('[Member AI Config] Error:', error);
    return res.status(503).json({ error: 'Assistant settings are unavailable.' });
  }
}

export default packageGated(handler);

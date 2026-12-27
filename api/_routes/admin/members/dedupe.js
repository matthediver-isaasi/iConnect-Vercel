/**
 * POST /api/admin/members/dedupe
 *
 * Lists members of the caller's own organisation that share an email address.
 * Administrators only. It only reads: bulk removal was withdrawn because the
 * database function behind it worked across every organisation.
 */
import { supabase } from '../../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../../_lib/tenantContext.js';

const PAGE = 1000;
const MAX_GROUPS = 100;
export const REMOVAL_WITHDRAWN = 'Removing duplicates in bulk is switched off. Use member merge for individual records.';

// Keeper first: no role before a role, then the oldest.
const keeperOrder = (a, b) => (a.role_id ? 1 : 0) - (b.role_id ? 1 : 0)
  || (Date.parse(a.created_on) || 0) - (Date.parse(b.created_on) || 0)
  || String(a.id).localeCompare(String(b.id));

export function createDedupeHandler({ db = supabase, getContext = getTenantContext, isAdmin = hasAdminAccess } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });

    try {
      const context = await getContext(req);
      if (!context?.tenantId || context.tenantMismatch || !context.isAuthenticated) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (!await isAdmin(context)) return res.status(403).json({ error: 'Administrator access required' });

      const { mode = 'preview', excludeOrganizationIds, excludeRoleIds } = req.body || {};
      if (mode === 'execute') return res.status(410).json({ error: REMOVAL_WITHDRAWN });
      if (mode !== 'preview') return res.status(400).json({ error: 'Invalid mode' });

      const skipOrgs = new Set(Array.isArray(excludeOrganizationIds) ? excludeOrganizationIds : []);
      const skipRoles = new Set(Array.isArray(excludeRoleIds) ? excludeRoleIds : []);
      const byEmail = new Map();
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db.from('member')
          .select('id, email, first_name, last_name, role_id, organization_id, created_on')
          .eq('tenant_id', context.tenantId)
          .order('id')
          .range(from, from + PAGE - 1);
        if (error) throw new Error(error.message);
        for (const member of data || []) {
          const email = member.email?.trim().toLowerCase();
          if (!email || skipOrgs.has(member.organization_id) || skipRoles.has(member.role_id)) continue;
          if (!byEmail.has(email)) byEmail.set(email, []);
          byEmail.get(email).push(member);
        }
        if (!data || data.length < PAGE) break;
      }

      const duplicated = [...byEmail].filter(([, members]) => members.length > 1);
      const extra = duplicated.reduce((total, [, members]) => total + members.length - 1, 0);
      return res.status(200).json({
        success: true,
        mode: 'preview',
        summary: { totalDuplicateEmails: duplicated.length, totalKeepers: duplicated.length, totalToDelete: extra },
        groups: duplicated.slice(0, MAX_GROUPS).map(([email, members]) => {
          const [keeper, ...duplicates] = [...members].sort(keeperOrder);
          return { email, keeper, duplicates };
        }),
      });
    } catch (error) {
      console.error('[Dedupe]', error.message);
      return res.status(500).json({ error: 'Could not look for duplicates' });
    }
  };
}

export default createDedupeHandler();

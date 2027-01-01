// Which standard tours a person is offered, and which they have already closed.
import { toursFor, tourByKey, TOUR_STATUSES } from '../../shared/standardTours.js';

const TABLE = 'tour_progress';
// The table is added by its own migration; until then the browser remembers.
const isMissingTable = (error) => ['42P01', 'PGRST205'].includes(error?.code);

/** One person can be known by both ids, depending on how they signed in. */
export const personKeys = (ctx) => [
  ctx.memberId && `member:${ctx.memberId}`,
  ctx.tenantUserId && `user:${ctx.tenantUserId}`,
].filter(Boolean);

export function createToursHandler({ db, getContext, isAdmin, getSession, getAccess }) {
  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const ctx = await getContext(req);
      const people = ctx ? personKeys(ctx) : [];
      if (!ctx?.isAuthenticated || ctx.tenantMismatch || !ctx.tenantId || !people.length) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      // A member preview never shows or records anything.
      const previewing = (await getSession(req))?.data?.isMasquerading;
      if (req.method === 'POST' && previewing) return res.status(403).json({ error: 'Return to admin first' });

      if (req.method === 'POST') {
        const { tour: key, status } = req.body || {};
        const tour = tourByKey(key);
        if (!tour || !TOUR_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid tour' });
        const { error } = await db.from(TABLE).upsert(
          people.map((person) => ({
            tenant_id: ctx.tenantId, person_key: person, tour_key: key, version: tour.version,
            status, updated_at: new Date().toISOString(),
          })),
          { onConflict: 'tenant_id,person_key,tour_key' },
        );
        if (error && !isMissingTable(error)) throw error;
        return res.status(200).json({ saved: !error });
      }

      const area = req.query?.area === 'admin' ? 'admin' : 'portal';
      // Only self-serve workspaces; established ones are left exactly as they are.
      const { data: tenant, error: tenantError } = await db.from('tenant')
        .select('onboarding_data').eq('id', ctx.tenantId).maybeSingle();
      if (tenantError) throw tenantError;
      // `guided` also tells pages to hide the older Page Tour button.
      const guided = Boolean(tenant?.onboarding_data?.getting_started?.enabled_at);
      const none = { tours: [], seen: {}, guided };
      if (!guided || previewing) return res.status(200).json(none);
      const admin = await isAdmin(ctx);
      if (area === 'admin' && !admin) return res.status(200).json(none);

      const { data: rows, error } = await db.from(TABLE).select('tour_key, version')
        .eq('tenant_id', ctx.tenantId).in('person_key', people);
      if (error && !isMissingTable(error)) throw error;
      const seen = {};
      for (const row of rows || []) seen[row.tour_key] = Math.max(seen[row.tour_key] || 0, row.version);
      const access = await getAccess(ctx.tenantId);
      return res.status(200).json({ tours: toursFor(area, access, undefined, { admin }), seen, guided });
    } catch (error) {
      console.warn('[tours] failed:', error.message);
      return res.status(503).json({ error: 'Tours are unavailable just now' });
    }
  };
}

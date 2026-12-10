/**
 * GET /api/lms/events — List tenant iConnect events & complex events
 * for linking inside Lesson Event / Webinar content blocks.
 */

import { supabase } from '../_lib/database.js';
import { requireLmsPermission } from '../_lib/lmsService.js';

export async function handleLmsEvents(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const auth = await requireLmsPermission(req, res, 'learning.courses', { ...dependencies, db });
  if (!auth) return;

  const search = typeof req.query?.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  try {
    const [{ data: standardEvents }, { data: complexEvents }] = await Promise.all([
      db
        .from('event')
        .select('id, title, start_date, end_date, location, status')
        .eq('tenant_id', auth.tenantId)
        .order('start_date', { ascending: false })
        .limit(100),
      db
        .from('complex_event')
        .select('id, title, start_date, end_date, location, status')
        .eq('tenant_id', auth.tenantId)
        .order('start_date', { ascending: false })
        .limit(100),
    ]);

    let items = [
      ...(standardEvents || []).map((e) => ({
        id: e.id,
        event_kind: 'event',
        title: e.title || 'Untitled event',
        start_date: e.start_date || null,
        end_date: e.end_date || null,
        location: e.location || null,
        status: e.status || null,
      })),
      ...(complexEvents || []).map((e) => ({
        id: e.id,
        event_kind: 'complex_event',
        title: e.title || 'Untitled event',
        start_date: e.start_date || null,
        end_date: e.end_date || null,
        location: e.location || null,
        status: e.status || null,
      })),
    ];

    if (search) {
      items = items.filter((item) => item.title.toLowerCase().includes(search));
    }

    items.sort((a, b) => {
      const ta = a.start_date ? new Date(a.start_date).getTime() : 0;
      const tb = b.start_date ? new Date(b.start_date).getTime() : 0;
      return tb - ta;
    });

    return res.status(200).json({ events: items });
  } catch (err) {
    console.error('[GET /api/lms/events] Error:', err);
    return res.status(500).json({ error: 'Failed to load events' });
  }
}

export default async function handler(req, res) {
  return handleLmsEvents(req, res);
}

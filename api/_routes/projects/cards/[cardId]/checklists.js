import { supabase } from '../../../../_lib/database.js';
import { getSession } from '../../../../_lib/session.js';
import { guardSalesLinkedProject } from '../../../../_lib/salesLinkedProjectGuard.js';
import {
  getBoardMembershipForCard,
  loadOrderedCardChecklists,
  recordChecklistActivity,
} from '../../../../_lib/projectChecklists.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const sessionResult = await getSession(req);
  if (!sessionResult?.data) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  const session = sessionResult.data;
  const { cardId } = req.query;

  if (!cardId) {
    return res.status(400).json({ error: 'Card ID required' });
  }

  try {
    const access = await getBoardMembershipForCard(supabase, cardId, session.identityId);
    if (!access?.membership) {
      return res.status(403).json({ error: 'Not a member of this board' });
    }
    if (!await guardSalesLinkedProject(req, res, access.card.board_id, 'projects.board-view')) return;

    if (req.method === 'GET') {
      const checklists = await loadOrderedCardChecklists(supabase, cardId);
      return res.json({ checklists });
    }

    if (access.membership.role === 'viewer') {
      return res.status(403).json({ error: 'Viewers cannot modify checklists' });
    }
    if (access.card.is_archived) {
      return res.status(403).json({ error: 'Archived cards are read-only' });
    }

    if (req.method === 'POST') {
      const rawName = req.body?.name;
      const name = rawName === undefined ? 'Checklist' : String(rawName).trim();
      if (!name) {
        return res.status(400).json({ error: 'Checklist name is required' });
      }

      const { data: maxChecklist } = await supabase
        .from('project_card_checklist')
        .select('position')
        .eq('card_id', cardId)
        .order('position', { ascending: false })
        .limit(1)
        .single();

      const position = (maxChecklist?.position ?? -1) + 1;

      const { data: created, error } = await supabase
        .from('project_card_checklist')
        .insert({
          card_id: cardId,
          name,
          position,
        })
        .select('id, card_id, name, position, created_at')
        .single();

      if (error || !created) {
        console.error('[Checklists] Create error:', error);
        return res.status(500).json({ error: 'Failed to create checklist' });
      }

      await recordChecklistActivity(supabase, cardId, session.identityId, 'checklist_added', {
        checklist_id: created.id,
        checklist_name: created.name,
      });

      const checklists = await loadOrderedCardChecklists(supabase, cardId);
      return res.status(201).json({
        checklist: { ...created, project_checklist_item: [] },
        checklists,
      });
    }

    if (req.method === 'PATCH') {
      const checklistId = req.body?.checklist_id;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';

      if (!checklistId) {
        return res.status(400).json({ error: 'Checklist ID is required' });
      }
      if (!name) {
        return res.status(400).json({ error: 'Checklist name is required' });
      }

      const { data: existing } = await supabase
        .from('project_card_checklist')
        .select('id, name, card_id')
        .eq('id', checklistId)
        .eq('card_id', cardId)
        .single();

      if (!existing) {
        return res.status(404).json({ error: 'Checklist not found' });
      }

      const { data: updated, error } = await supabase
        .from('project_card_checklist')
        .update({ name })
        .eq('id', checklistId)
        .eq('card_id', cardId)
        .select('id, card_id, name, position, created_at')
        .single();

      if (error || !updated) {
        console.error('[Checklists] Rename error:', error);
        return res.status(500).json({ error: 'Failed to rename checklist' });
      }

      if (existing.name !== updated.name) {
        await recordChecklistActivity(supabase, cardId, session.identityId, 'checklist_renamed', {
          checklist_id: updated.id,
          checklist_name: updated.name,
          previous_name: existing.name,
        });
      }

      const checklists = await loadOrderedCardChecklists(supabase, cardId);
      return res.json({ checklist: updated, checklists });
    }

    if (req.method === 'DELETE') {
      const checklistId = req.body?.checklist_id || req.query?.checklist_id;
      if (!checklistId) {
        return res.status(400).json({ error: 'Checklist ID is required' });
      }

      const { data: existing } = await supabase
        .from('project_card_checklist')
        .select('id, name, card_id')
        .eq('id', checklistId)
        .eq('card_id', cardId)
        .single();

      if (!existing) {
        return res.status(404).json({ error: 'Checklist not found' });
      }

      const { error } = await supabase
        .from('project_card_checklist')
        .delete()
        .eq('id', checklistId)
        .eq('card_id', cardId);

      if (error) {
        console.error('[Checklists] Delete error:', error);
        return res.status(500).json({ error: 'Failed to delete checklist' });
      }

      await recordChecklistActivity(supabase, cardId, session.identityId, 'checklist_deleted', {
        checklist_id: existing.id,
        checklist_name: existing.name,
      });

      const checklists = await loadOrderedCardChecklists(supabase, cardId);
      return res.json({ success: true, checklists });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('[Checklists] Error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

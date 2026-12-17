import { supabase } from '../../../../../../_lib/database.js';
import { getSession } from '../../../../../../_lib/session.js';
import { guardSalesLinkedProject } from '../../../../../../_lib/salesLinkedProjectGuard.js';
import {
  getBoardMembershipForCard,
  isBoardMember,
  loadOrderedCardChecklists,
  recordChecklistActivity,
} from '../../../../../../_lib/projectChecklists.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, PATCH, DELETE, OPTIONS');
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
  const { cardId, checklistId } = req.query;

  if (!cardId || !checklistId) {
    return res.status(400).json({ error: 'Card ID and checklist ID are required' });
  }

  try {
    const access = await getBoardMembershipForCard(supabase, cardId, session.identityId);
    if (!access?.membership) {
      return res.status(403).json({ error: 'Not a member of this board' });
    }

    if (access.membership.role === 'viewer') {
      return res.status(403).json({ error: 'Viewers cannot modify checklist items' });
    }
    if (access.card.is_archived) {
      return res.status(403).json({ error: 'Archived cards are read-only' });
    }

    const modifiesAssignee =
      (req.method === 'POST' && Boolean(req.body?.assignee_id)) ||
      (req.method === 'PATCH' && req.body?.assignee_id !== undefined);

    const requiredFeature = modifiesAssignee
      ? 'projects.board-view.assign-cards'
      : 'projects.board-view';

    if (!await guardSalesLinkedProject(req, res, access.card.board_id, requiredFeature)) return;

    const { data: checklist } = await supabase
      .from('project_card_checklist')
      .select('id, name, card_id')
      .eq('id', checklistId)
      .eq('card_id', cardId)
      .single();

    if (!checklist) {
      return res.status(404).json({ error: 'Checklist not found' });
    }

    if (req.method === 'POST') {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text) {
        return res.status(400).json({ error: 'Checklist item text is required' });
      }

      const rawAssigneeId = req.body?.assignee_id || null;
      if (rawAssigneeId) {
        const validMember = await isBoardMember(supabase, access.card.board_id, rawAssigneeId);
        if (!validMember) {
          return res.status(400).json({ error: 'User must be a board member to be assigned' });
        }
      }

      const dueDate = req.body?.due_date || null;

      const { data: maxItem } = await supabase
        .from('project_checklist_item')
        .select('position')
        .eq('checklist_id', checklistId)
        .order('position', { ascending: false })
        .limit(1)
        .single();

      const position = (maxItem?.position ?? -1) + 1;

      const { data: item, error } = await supabase
        .from('project_checklist_item')
        .insert({
          checklist_id: checklistId,
          text,
          is_complete: false,
          position,
          due_date: dueDate,
          assignee_id: rawAssigneeId,
        })
        .select('id, checklist_id, text, is_complete, completed_at, completed_by, position, due_date, assignee_id, created_at')
        .single();

      if (error || !item) {
        console.error('[ChecklistItems] Create error:', error);
        return res.status(500).json({ error: 'Failed to create checklist item' });
      }

      await recordChecklistActivity(supabase, cardId, session.identityId, 'checklist_item_added', {
        checklist_id: checklist.id,
        checklist_name: checklist.name,
        item_id: item.id,
        item_text: item.text,
      });

      const checklists = await loadOrderedCardChecklists(supabase, cardId);
      return res.status(201).json({ item, checklists });
    }

    if (req.method === 'PATCH') {
      // Reorder items within this checklist
      if (Array.isArray(req.body?.item_ids)) {
        const requestedIds = req.body.item_ids;
        const { data: existingItems, error: fetchErr } = await supabase
          .from('project_checklist_item')
          .select('id')
          .eq('checklist_id', checklistId);

        if (fetchErr) {
          console.error('[ChecklistItems] Fetch for reorder error:', fetchErr);
          return res.status(500).json({ error: 'Failed to load checklist items' });
        }

        const existingIds = (existingItems || []).map((row) => row.id);
        const uniqueRequested = new Set(requestedIds);
        if (
          requestedIds.length !== existingIds.length ||
          uniqueRequested.size !== requestedIds.length ||
          !existingIds.every((id) => uniqueRequested.has(id))
        ) {
          return res.status(409).json({ error: 'Checklist items changed; please refresh and try again' });
        }

        for (let idx = 0; idx < requestedIds.length; idx += 1) {
          const { error: posError } = await supabase
            .from('project_checklist_item')
            .update({ position: idx })
            .eq('id', requestedIds[idx])
            .eq('checklist_id', checklistId);
          if (posError) {
            console.error('[ChecklistItems] Reorder error:', posError);
            return res.status(500).json({ error: 'Failed to reorder checklist items' });
          }
        }

        const checklists = await loadOrderedCardChecklists(supabase, cardId);
        const updatedChecklist = checklists.find((c) => c.id === checklistId);
        return res.json({ items: updatedChecklist?.project_checklist_item || [], checklists });
      }

      const itemId = req.body?.item_id;
      if (!itemId) {
        return res.status(400).json({ error: 'Item ID is required' });
      }

      const { data: existing } = await supabase
        .from('project_checklist_item')
        .select('id, checklist_id, text, is_complete, due_date, assignee_id')
        .eq('id', itemId)
        .eq('checklist_id', checklistId)
        .single();

      if (!existing) {
        return res.status(404).json({ error: 'Checklist item not found' });
      }

      const updateData = {};

      if (req.body.text !== undefined) {
        const trimmed = typeof req.body.text === 'string' ? req.body.text.trim() : '';
        if (!trimmed) {
          return res.status(400).json({ error: 'Checklist item text cannot be empty' });
        }
        updateData.text = trimmed;
      }

      if (req.body.due_date !== undefined) {
        updateData.due_date = req.body.due_date || null;
      }

      if (req.body.assignee_id !== undefined) {
        const nextAssignee = req.body.assignee_id || null;
        if (nextAssignee) {
          const validMember = await isBoardMember(supabase, access.card.board_id, nextAssignee);
          if (!validMember) {
            return res.status(400).json({ error: 'User must be a board member to be assigned' });
          }
        }
        updateData.assignee_id = nextAssignee;
      }

      if (req.body.is_complete !== undefined) {
        const complete = Boolean(req.body.is_complete);
        updateData.is_complete = complete;
        updateData.completed_at = complete ? new Date().toISOString() : null;
        updateData.completed_by = complete ? session.identityId : null;
      }

      if (req.body.position !== undefined && Number.isInteger(req.body.position) && req.body.position >= 0) {
        updateData.position = req.body.position;
      }

      if (Object.keys(updateData).length === 0) {
        return res.status(400).json({ error: 'No fields to update' });
      }

      const { data: updated, error } = await supabase
        .from('project_checklist_item')
        .update(updateData)
        .eq('id', itemId)
        .eq('checklist_id', checklistId)
        .select('id, checklist_id, text, is_complete, completed_at, completed_by, position, due_date, assignee_id, created_at')
        .single();

      if (error || !updated) {
        console.error('[ChecklistItems] Update error:', error);
        return res.status(500).json({ error: 'Failed to update checklist item' });
      }

      let actionType = 'checklist_item_updated';
      if (req.body.is_complete !== undefined && Boolean(req.body.is_complete) !== Boolean(existing.is_complete)) {
        actionType = updated.is_complete ? 'checklist_item_completed' : 'checklist_item_reopened';
      }

      await recordChecklistActivity(supabase, cardId, session.identityId, actionType, {
        checklist_id: checklist.id,
        checklist_name: checklist.name,
        item_id: updated.id,
        item_text: updated.text,
        ...(req.body.assignee_id !== undefined ? { assignee_id: updated.assignee_id } : {}),
      });

      const checklists = await loadOrderedCardChecklists(supabase, cardId);
      return res.json({ item: updated, checklists });
    }

    if (req.method === 'DELETE') {
      const itemId = req.body?.item_id || req.query?.item_id;
      if (!itemId) {
        return res.status(400).json({ error: 'Item ID is required' });
      }

      const { data: existing } = await supabase
        .from('project_checklist_item')
        .select('id, checklist_id, text')
        .eq('id', itemId)
        .eq('checklist_id', checklistId)
        .single();

      if (!existing) {
        return res.status(404).json({ error: 'Checklist item not found' });
      }

      const { error } = await supabase
        .from('project_checklist_item')
        .delete()
        .eq('id', itemId)
        .eq('checklist_id', checklistId);

      if (error) {
        console.error('[ChecklistItems] Delete error:', error);
        return res.status(500).json({ error: 'Failed to delete checklist item' });
      }

      await recordChecklistActivity(supabase, cardId, session.identityId, 'checklist_item_deleted', {
        checklist_id: checklist.id,
        checklist_name: checklist.name,
        item_id: existing.id,
        item_text: existing.text,
      });

      const checklists = await loadOrderedCardChecklists(supabase, cardId);
      return res.json({ success: true, checklists });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('[ChecklistItems] Error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

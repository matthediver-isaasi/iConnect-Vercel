import { supabase } from '../../../../../../../../_lib/database.js';
import { getSession } from '../../../../../../../../_lib/session.js';
import { guardSalesLinkedProject } from '../../../../../../../../_lib/salesLinkedProjectGuard.js';
import {
  getBoardMembershipForCard,
  isBoardMember,
  loadOrderedCardChecklists,
  recordChecklistActivity,
} from '../../../../../../../../_lib/projectChecklists.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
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

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const session = sessionResult.data;
  const { cardId, checklistId, itemId } = req.query;

  if (!cardId || !checklistId || !itemId) {
    return res.status(400).json({ error: 'Card ID, checklist ID, and item ID are required' });
  }

  try {
    const access = await getBoardMembershipForCard(supabase, cardId, session.identityId);
    if (!access?.membership) {
      return res.status(403).json({ error: 'Not a member of this board' });
    }
    if (access.membership.role === 'viewer') {
      return res.status(403).json({ error: 'Viewers cannot create cards' });
    }
    if (access.card.is_archived) {
      return res.status(403).json({ error: 'Archived cards are read-only' });
    }
    if (!await guardSalesLinkedProject(req, res, access.card.board_id, 'projects.board-view.create-cards')) return;

    const { data: checklist } = await supabase
      .from('project_card_checklist')
      .select('id, name, card_id')
      .eq('id', checklistId)
      .eq('card_id', cardId)
      .single();

    if (!checklist) {
      return res.status(404).json({ error: 'Checklist not found' });
    }

    const { data: item } = await supabase
      .from('project_checklist_item')
      .select('id, checklist_id, text, due_date, assignee_id')
      .eq('id', itemId)
      .eq('checklist_id', checklistId)
      .single();

    if (!item) {
      return res.status(404).json({ error: 'Checklist item not found' });
    }

    const title = String(item.text || '').trim();
    if (!title) {
      return res.status(400).json({ error: 'Checklist item text is required to convert to a card' });
    }

    const { data: maxCard } = await supabase
      .from('project_card')
      .select('position')
      .eq('list_id', access.card.list_id)
      .order('position', { ascending: false })
      .limit(1)
      .single();

    const cardPosition = (maxCard?.position ?? -1) + 1;

    const { data: createdCard, error: createError } = await supabase
      .from('project_card')
      .insert({
        list_id: access.card.list_id,
        board_id: access.card.board_id,
        title,
        description: null,
        position: cardPosition,
        priority: 'none',
        due_date: item.due_date || null,
        start_date: null,
        created_by: session.identityId,
      })
      .select()
      .single();

    if (createError || !createdCard) {
      console.error('[ChecklistConvert] Card creation error:', createError);
      return res.status(500).json({ error: 'Failed to create card from checklist item' });
    }

    const cardAssignees = [];
    if (item.assignee_id) {
      const stillMember = await isBoardMember(supabase, access.card.board_id, item.assignee_id);
      if (stillMember) {
        const { data: assigneeRow, error: assignError } = await supabase
          .from('project_card_assignee')
          .insert({
            card_id: createdCard.id,
            identity_id: item.assignee_id,
            assigned_by: session.identityId,
          })
          .select('identity_id')
          .single();
        if (!assignError && assigneeRow) {
          cardAssignees.push({ identity_id: assigneeRow.identity_id });
        }
      }
    }

    const { error: deleteError } = await supabase
      .from('project_checklist_item')
      .delete()
      .eq('id', itemId)
      .eq('checklist_id', checklistId);

    if (deleteError) {
      console.error('[ChecklistConvert] Delete item error:', deleteError);
      // Roll back the created card to avoid duplicating the item
      await supabase.from('project_card').delete().eq('id', createdCard.id);
      return res.status(500).json({ error: 'Failed to remove converted checklist item' });
    }

    await recordChecklistActivity(supabase, createdCard.id, session.identityId, 'created', {
      title: createdCard.title,
      converted_from_card_id: cardId,
    });

    await recordChecklistActivity(supabase, cardId, session.identityId, 'checklist_item_converted', {
      checklist_id: checklist.id,
      checklist_name: checklist.name,
      item_id: item.id,
      item_text: title,
      converted_card_id: createdCard.id,
    });

    const checklists = await loadOrderedCardChecklists(supabase, cardId);
    return res.status(201).json({
      card: {
        ...createdCard,
        project_card_label: [],
        project_card_assignee: cardAssignees,
        project_card_attachment: [],
        project_card_comment: [{ count: 0 }],
        checklist_summary: { completed: 0, total: 0 },
      },
      checklists,
    });
  } catch (err) {
    console.error('[ChecklistConvert] Error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

import { supabase } from '../../../_lib/database.js';
import { getSession } from '../../../_lib/session.js';
import { guardSalesLinkedProject } from '../../../_lib/salesLinkedProjectGuard.js';
import { readProjectDiscussion } from '../../../_lib/projectDiscussion.js';
import { computeChecklistSummary, sortChecklists } from '../../../_lib/projectChecklists.js';
import { discussionUuid, normalizeDiscussionContent } from '../../../_lib/projectDiscussionContent.js';

function collectRichImageIds(node, into = []) {
  if (!node || typeof node !== 'object') return into;
  if (node.type === 'commentImage' && typeof node.attrs?.attachmentId === 'string') {
    into.push(node.attrs.attachmentId);
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) collectRichImageIds(child, into);
  }
  return into;
}

async function getBoardMembershipForCard(cardId, identityId) {
  const { data: card } = await supabase
    .from('project_card')
    .select('board_id, list_id, title, settings')
    .eq('id', cardId)
    .single();

  if (!card) return null;

  const { data: membership } = await supabase
    .from('project_board_member')
    .select('role')
    .eq('board_id', card.board_id)
    .eq('identity_id', identityId)
    .single();

  return { card, membership };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, PATCH, DELETE, OPTIONS');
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
    const access = await getBoardMembershipForCard(cardId, session.identityId);
    if (!access?.membership) {
      return res.status(403).json({ error: 'Not a member of this board' });
    }
    if (!await guardSalesLinkedProject(req, res, access.card.board_id)) return;

    if (req.method === 'GET') {
      const { data: card, error } = await supabase
        .from('project_card')
        .select(`
          *,
          project_card_label(label_id),
          project_card_assignee(identity_id),
          project_card_checklist(
            id, card_id, name, position, created_at,
            project_checklist_item(id, checklist_id, text, is_complete, completed_at, completed_by, position, due_date, assignee_id, created_at)
          )
        `)
        .eq('id', cardId)
        .single();

      if (error || !card) {
        return res.status(404).json({ error: 'Card not found' });
      }

      const orderedChecklists = sortChecklists(card.project_card_checklist || []);
      const orderedCard = {
        ...card,
        project_card_checklist: orderedChecklists,
        checklist_summary: computeChecklistSummary(orderedChecklists),
      };

      const discussion = await readProjectDiscussion(supabase, cardId, session.identityId);

      const { data: attachments } = await supabase
        .from('project_card_attachment')
        .select('*')
        .eq('card_id', cardId)
        .order('uploaded_at', { ascending: false });

      const { data: activity } = await supabase
        .from('project_card_activity')
        .select('*')
        .eq('card_id', cardId)
        .order('created_at', { ascending: false })
        .limit(50);

      return res.json({
        card: orderedCard,
        ...discussion,
        attachments: attachments || [],
        activity: activity || []
      });
    }

    if (req.method === 'PATCH') {
      if (access.membership.role === 'viewer') {
        return res.status(403).json({ error: 'Viewers cannot update cards' });
      }

      const {
        title, description, description_rich, list_id, position, cover_image, cover_color,
        due_date, due_reminder, start_date, is_complete, is_archived,
        priority, estimated_hours, actual_hours
      } = req.body;

      const updateData = { updated_at: new Date().toISOString() };
      const activityData = {};

      if (title !== undefined) {
        updateData.title = title.trim();
        activityData.title = title.trim();
      }
      if (description !== undefined) updateData.description = description?.trim() || null;
      if (description_rich !== undefined) {
        const existingSettings = (access.card.settings && typeof access.card.settings === 'object' && !Array.isArray(access.card.settings))
          ? { ...access.card.settings }
          : {};
        if (description_rich === null) {
          delete existingSettings.description_rich;
          updateData.settings = existingSettings;
        } else {
          const rawImageIds = [...new Set(collectRichImageIds(description_rich?.doc))];
          if (rawImageIds.length > 10 || rawImageIds.some((id) => !discussionUuid(id))) {
            return res.status(400).json({ error: 'Invalid description images' });
          }
          if (rawImageIds.length > 0) {
            const { data: cardAttachments, error: attError } = await supabase
              .from('project_card_attachment')
              .select('id')
              .eq('card_id', cardId)
              .in('id', rawImageIds);
            if (attError) {
              console.error('[Card] Attachment verification error:', attError);
              return res.status(500).json({ error: 'Failed to verify description images' });
            }
            const validIds = new Set((cardAttachments || []).map((a) => String(a.id)));
            if (rawImageIds.some((id) => !validIds.has(String(id)))) {
              return res.status(400).json({ error: 'Description images must belong to this task' });
            }
          }
          let normalized;
          try {
            normalized = normalizeDiscussionContent({
              content: typeof description === 'string' ? description : '',
              richContent: description_rich,
              attachmentIds: rawImageIds,
              allowEmpty: true,
            });
          } catch (err) {
            return res.status(err.status || 400).json({ error: err.message || 'Invalid description content' });
          }
          if (normalized.richContent) {
            existingSettings.description_rich = normalized.richContent;
          } else {
            delete existingSettings.description_rich;
          }
          updateData.settings = existingSettings;
          if (description === undefined) {
            const withTokens = [
              normalized.content,
              ...normalized.attachmentIds.map((id) => `[project-image:${id}]`),
            ].filter(Boolean).join('\n');
            updateData.description = withTokens.trim() || null;
          }
        }
      } else if (description !== undefined && access.card.settings?.description_rich) {
        const existingSettings = { ...access.card.settings };
        delete existingSettings.description_rich;
        updateData.settings = existingSettings;
      }
      if (list_id !== undefined) {
        updateData.list_id = list_id;
        activityData.moved_to_list = list_id;
      }
      if (position !== undefined) updateData.position = position;
      if (cover_image !== undefined) updateData.cover_image = cover_image;
      if (cover_color !== undefined) updateData.cover_color = cover_color;
      if (due_date !== undefined) updateData.due_date = due_date;
      if (due_reminder !== undefined) updateData.due_reminder = due_reminder;
      if (start_date !== undefined) updateData.start_date = start_date;
      if (is_archived !== undefined) updateData.is_archived = is_archived;
      if (priority !== undefined) updateData.priority = priority;
      if (estimated_hours !== undefined) updateData.estimated_hours = estimated_hours;
      if (actual_hours !== undefined) updateData.actual_hours = actual_hours;

      if (is_complete !== undefined) {
        updateData.is_complete = is_complete;
        if (is_complete) {
          updateData.completed_at = new Date().toISOString();
          updateData.completed_by = session.identityId;
        } else {
          updateData.completed_at = null;
          updateData.completed_by = null;
        }
      }

      const { data: updated, error } = await supabase
        .from('project_card')
        .update(updateData)
        .eq('id', cardId)
        .select(`
          *,
          project_card_label(label_id),
          project_card_assignee(identity_id)
        `)
        .single();

      if (error) {
        console.error('[Card] Update error:', error);
        return res.status(500).json({ error: 'Failed to update card' });
      }

      let actionType = 'updated';
      if (list_id !== undefined && list_id !== access.card.list_id) actionType = 'moved';
      if (is_complete === true) actionType = 'completed';
      if (is_complete === false) actionType = 'reopened';
      if (is_archived === true) actionType = 'archived';

      await supabase.from('project_card_activity').insert({
        card_id: cardId,
        identity_id: session.identityId,
        action_type: actionType,
        action_data: activityData
      });

      return res.json({ card: updated });
    }

    if (req.method === 'DELETE') {
      if (!['owner', 'admin'].includes(access.membership.role)) {
        return res.status(403).json({ error: 'Only owners/admins can delete cards' });
      }

      const { error } = await supabase
        .from('project_card')
        .delete()
        .eq('id', cardId);

      if (error) {
        console.error('[Card] Delete error:', error);
        return res.status(500).json({ error: 'Failed to delete card' });
      }

      return res.json({ success: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('[Card] Error:', err);
    return res.status(500).json({ error: 'Server error' });
  }
}

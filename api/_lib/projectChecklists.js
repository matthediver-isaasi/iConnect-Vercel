const PAGE_SIZE = 500;
const BATCH_SIZE = 100;

function compareOrder(a, b) {
  const posDiff = (Number(a?.position) || 0) - (Number(b?.position) || 0);
  if (posDiff !== 0) return posDiff;
  const createdDiff = String(a?.created_at || '').localeCompare(String(b?.created_at || ''));
  if (createdDiff !== 0) return createdDiff;
  return String(a?.id || '').localeCompare(String(b?.id || ''));
}

export function sortChecklistItems(items = []) {
  return [...(items || [])].sort(compareOrder);
}

export function sortChecklists(checklists = []) {
  return [...(checklists || [])]
    .sort(compareOrder)
    .map((checklist) => ({
      ...checklist,
      project_checklist_item: sortChecklistItems(checklist.project_checklist_item || []),
    }));
}

export function computeChecklistSummary(checklists = []) {
  let completed = 0;
  let total = 0;
  for (const checklist of checklists || []) {
    for (const item of checklist.project_checklist_item || []) {
      total += 1;
      if (item.is_complete) completed += 1;
    }
  }
  return { completed, total };
}

export async function getBoardMembershipForCard(db, cardId, identityId) {
  const { data: card } = await db
    .from('project_card')
    .select('id, board_id, list_id, title, is_archived')
    .eq('id', cardId)
    .single();

  if (!card) return null;

  const { data: membership } = await db
    .from('project_board_member')
    .select('role')
    .eq('board_id', card.board_id)
    .eq('identity_id', identityId)
    .single();

  return { card, membership };
}

export async function isBoardMember(db, boardId, identityId) {
  const { data } = await db
    .from('project_board_member')
    .select('identity_id')
    .eq('board_id', boardId)
    .eq('identity_id', identityId)
    .single();
  return Boolean(data);
}

export async function loadOrderedCardChecklists(db, cardId) {
  const { data, error } = await db
    .from('project_card_checklist')
    .select(`
      id, card_id, name, position, created_at,
      project_checklist_item(id, checklist_id, text, is_complete, completed_at, completed_by, position, due_date, assignee_id, created_at)
    `)
    .eq('card_id', cardId);

  if (error) throw error;
  return sortChecklists(data || []);
}

export async function loadBoardChecklistSummaries(db, cardIds = []) {
  const summaryByCard = {};
  if (!cardIds.length) return summaryByCard;

  const checklistToCard = new Map();
  const checklistIds = [];

  for (let offset = 0; offset < cardIds.length; offset += BATCH_SIZE) {
    const batch = cardIds.slice(offset, offset + BATCH_SIZE);
    for (let start = 0; ; start += PAGE_SIZE) {
      const { data: rows, error } = await db
        .from('project_card_checklist')
        .select('id, card_id')
        .in('card_id', batch)
        .order('id', { ascending: true })
        .range(start, start + PAGE_SIZE - 1);

      if (error) throw error;
      for (const row of rows || []) {
        checklistToCard.set(row.id, row.card_id);
        checklistIds.push(row.id);
      }
      if (!rows || rows.length < PAGE_SIZE) break;
    }
  }

  if (!checklistIds.length) return summaryByCard;

  for (let offset = 0; offset < checklistIds.length; offset += BATCH_SIZE) {
    const batch = checklistIds.slice(offset, offset + BATCH_SIZE);
    for (let start = 0; ; start += PAGE_SIZE) {
      const { data: items, error } = await db
        .from('project_checklist_item')
        .select('id, checklist_id, is_complete')
        .in('checklist_id', batch)
        .order('id', { ascending: true })
        .range(start, start + PAGE_SIZE - 1);

      if (error) throw error;
      for (const item of items || []) {
        const cardId = checklistToCard.get(item.checklist_id);
        if (!cardId) continue;
        const entry = (summaryByCard[cardId] ||= { completed: 0, total: 0 });
        entry.total += 1;
        if (item.is_complete) entry.completed += 1;
      }
      if (!items || items.length < PAGE_SIZE) break;
    }
  }

  return summaryByCard;
}

export async function recordChecklistActivity(db, cardId, identityId, actionType, actionData) {
  const { error } = await db.from('project_card_activity').insert({
    card_id: cardId,
    identity_id: identityId,
    action_type: actionType,
    action_data: actionData,
  });
  if (error) {
    console.error('[Checklists] Activity insert error:', error.code || error.message);
  }
}

import {
  campaignInboxRecipients,
  campaignInboxUnreadSummary,
  verifyCampaignInboxRecipients,
} from './campaignInbox.js';
import { resolveTransactionalInboxLabel } from './transactionalInbox.js';
import {
  fetchProjectMessages,
  projectInboxScope,
  projectMessage,
  projectMessageHtml,
  projectUnreadSummary,
  verifyProjectMessages,
  updateProjectMessages,
} from './projectMainInbox.js';
import { stripHiddenDynamicRegions, applyDynamicSlotValues } from './campaignService.js';
import {
  MOBILE_INBOX_ERROR_CODES,
  mobileInboxError,
  mobileInboxUnavailable,
} from './mobileInboxAccess.js';

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 50;
const MAX_MUTATION_ITEMS = 200;
const FOLDER_NAME_MAX_LENGTH = 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENT_QR_BLOCK_RE = /<!--\s*EVENT_QR_BLOCK:START\s*-->[\s\S]*?<!--\s*EVENT_QR_BLOCK:END\s*-->/gi;

const VALID_VIEWS = new Set(['inbox', 'unread', 'pinned', 'favourites', 'archived', 'folder']);
const VALID_SOURCE_FILTERS = new Set(['all', 'campaign', 'group', 'admin', 'transactional', 'project']);
const VALID_ACTIONS = new Set([
  'read',
  'unread',
  'pin',
  'unpin',
  'archive',
  'unarchive',
  'favourite',
  'unfavourite',
  'move',
]);

function viewerScope(viewer) {
  return { tenantId: viewer.tenantId, memberId: viewer.memberId };
}

export function normalizeInboxSourceGroup(source) {
  const s = typeof source === 'string' ? source.trim().toLowerCase() : '';
  if (s === 'transactional') return 'transactional';
  if (s === 'project') return 'project';
  if (s === 'campaign' || s === 'group' || s === 'admin' || s === '') return 'campaign';
  return null;
}

function parsePositiveInt(raw, fallback, max = null) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return null;
  return max ? Math.min(n, max) : n;
}

function parseBooleanParam(raw, fallback = true) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const s = String(raw).trim().toLowerCase();
  if (s === 'false' || s === '0' || s === 'no') return false;
  if (s === 'true' || s === '1' || s === 'yes') return true;
  return fallback;
}

function htmlToPlainText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseDesign(campaign) {
  let slotValues = null;
  let hiddenSlots = null;
  let richSlots = null;
  if (campaign?.design_json) {
    try {
      const d = typeof campaign.design_json === 'string'
        ? JSON.parse(campaign.design_json)
        : campaign.design_json;
      if (d?.slotValues && typeof d.slotValues === 'object') slotValues = d.slotValues;
      if (Array.isArray(d?.hiddenSlots)) hiddenSlots = d.hiddenSlots.filter((t) => typeof t === 'string');
      if (Array.isArray(d?.richSlots)) richSlots = d.richSlots.filter((t) => typeof t === 'string');
    } catch {
      // ignore malformed design_json
    }
  }
  return { slotValues, hiddenSlots, richSlots };
}

function renderCampaignBody(campaign, recipient) {
  const { slotValues, hiddenSlots, richSlots } = parseDesign(campaign);
  let html = campaign?.html_content || '';
  html = stripHiddenDynamicRegions(html, hiddenSlots);
  if (slotValues) html = applyDynamicSlotValues(html, slotValues, { html: true, richSlots });

  const recipientName = `${recipient.first_name || ''} ${recipient.last_name || ''}`.trim();
  html = html
    .replace(/\{\{recipient_name\}\}/gi, recipientName)
    .replace(/\{\{first_name\}\}/gi, recipient.first_name || '')
    .replace(/\{\{last_name\}\}/gi, recipient.last_name || '')
    .replace(/\{\{email\}\}/gi, recipient.email || '');

  html = html.replace(EVENT_QR_BLOCK_RE, '').replace(/\{\{event_qr_image_url\}\}/gi, '');
  return html;
}

async function fetchAllCampaignRecipients(db, memberId, tenantId) {
  const pageSize = 1000;
  let from = 0;
  const all = [];
  for (;;) {
    const { data, error } = await campaignInboxRecipients(db)
      .select(
        'id, campaign_id, email, first_name, last_name, status, sent_at, inbox_published_at, inbox_subject, ' +
        'email_campaign!inner(id, tenant_id, name, subject, from_name, from_email, sent_at, status, member_group_id, communication_category_id, deleted_category_name, preheader)',
      )
      .eq('member_id', memberId)
      .eq('email_campaign.tenant_id', tenantId)
      .order('sent_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw mobileInboxUnavailable(error);
    const batch = data || [];
    all.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

async function fetchAllCampaignStates(db, memberId, tenantId) {
  const pageSize = 1000;
  let from = 0;
  const byRecipient = new Map();
  for (;;) {
    const { data, error } = await db
      .from('member_inbox_message_state')
      .select('recipient_id, is_read, is_pinned, is_archived, is_favourite, folder_id, read_at')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .order('recipient_id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw mobileInboxUnavailable(error);
    const batch = data || [];
    for (const s of batch) byRecipient.set(s.recipient_id, s);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return byRecipient;
}

async function fetchAllTransactionalMessages(db, memberId, tenantId) {
  const pageSize = 1000;
  let from = 0;
  const all = [];
  for (;;) {
    const { data, error } = await db
      .from('member_transactional_message')
      .select(
        'id, subject, preheader, from_name, from_email, sent_at, communication_category_id, deleted_category_name, label_key, ' +
        'is_read, is_pinned, is_archived, is_favourite, folder_id, read_at',
      )
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .order('sent_at', { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw mobileInboxUnavailable(error);
    const batch = data || [];
    all.push(...batch);
    if (batch.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

async function fetchMemberFolders(db, memberId, tenantId) {
  const { data, error } = await db
    .from('member_inbox_folder')
    .select('id, name, created_at')
    .eq('tenant_id', tenantId)
    .eq('member_id', memberId)
    .order('name', { ascending: true });
  if (error) throw mobileInboxUnavailable(error);
  return data || [];
}

async function fetchCategoryNames(db, ids, tenantId) {
  const map = new Map();
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (unique.length === 0) return map;
  const { data, error } = await db
    .from('communication_category')
    .select('id, name')
    .eq('tenant_id', tenantId)
    .in('id', unique);
  if (error) return map;
  for (const c of data || []) map.set(c.id, c.name);
  return map;
}

function serializeCampaignMessage(r, state, catMap) {
  const c = r.email_campaign || {};
  const catName = c.communication_category_id
    ? catMap.get(c.communication_category_id)
    : c.deleted_category_name
      ? `Deleted category: ${c.deleted_category_name}`
      : null;
  const source = c.member_group_id ? 'group' : 'admin';
  return {
    id: r.id,
    key: `campaign:${r.id}`,
    source,
    sourceGroup: 'campaign',
    campaignId: r.campaign_id || null,
    memberGroupId: c.member_group_id || null,
    boardId: null,
    cardId: null,
    cardTitle: null,
    name: c.name || '',
    subject: r.inbox_subject ?? c.subject ?? '',
    preheader: c.preheader || '',
    fromName: c.from_name || '',
    fromEmail: c.from_email || '',
    label: catName || (source === 'group' ? 'Group' : 'Announcement'),
    sentAt: r.inbox_published_at || r.sent_at || c.sent_at || null,
    isRead: state ? !!state.is_read : false,
    isPinned: state ? !!state.is_pinned : false,
    isArchived: state ? !!state.is_archived : false,
    isFavourite: state ? !!state.is_favourite : false,
    folderId: state ? (state.folder_id || null) : null,
    readAt: state ? (state.read_at || null) : null,
  };
}

function serializeTransactionalMessage(t, catMap) {
  const catName = t.communication_category_id
    ? catMap.get(t.communication_category_id)
    : t.deleted_category_name
      ? `Deleted category: ${t.deleted_category_name}`
      : null;
  return {
    id: t.id,
    key: `transactional:${t.id}`,
    source: 'transactional',
    sourceGroup: 'transactional',
    campaignId: null,
    memberGroupId: null,
    boardId: null,
    cardId: null,
    cardTitle: null,
    name: t.from_name || '',
    subject: t.subject || '',
    preheader: t.preheader || '',
    fromName: t.from_name || '',
    fromEmail: t.from_email || '',
    label: resolveTransactionalInboxLabel(t.label_key, catName),
    sentAt: t.sent_at || null,
    isRead: !!t.is_read,
    isPinned: !!t.is_pinned,
    isArchived: !!t.is_archived,
    isFavourite: !!t.is_favourite,
    folderId: t.folder_id || null,
    readAt: t.read_at || null,
  };
}

function serializeProjectMessage(m) {
  return {
    id: m.recipient_id,
    key: `project:${m.recipient_id}`,
    source: 'project',
    sourceGroup: 'project',
    campaignId: null,
    memberGroupId: null,
    boardId: m.board_id || null,
    cardId: m.card_id || null,
    cardTitle: m.card_title || null,
    name: m.name || '',
    subject: m.subject || '',
    preheader: m.preheader || '',
    fromName: m.from_name || 'Board member',
    fromEmail: '',
    label: m.label || 'Project mentions',
    sentAt: m.sent_at || null,
    isRead: !!m.is_read,
    isPinned: !!m.is_pinned,
    isArchived: !!m.is_archived,
    isFavourite: !!m.is_favourite,
    folderId: m.folder_id || null,
    readAt: m.read_at || null,
  };
}

function serializeStateRow(row, sourceGroup) {
  const id = row.recipient_id ?? row.id;
  return {
    id,
    key: `${sourceGroup}:${id}`,
    sourceGroup,
    isRead: !!row.is_read,
    isPinned: !!row.is_pinned,
    isArchived: !!row.is_archived,
    isFavourite: !!row.is_favourite,
    folderId: row.folder_id || null,
    readAt: row.read_at || null,
  };
}

export function getMobileInboxCapabilities(viewer) {
  return {
    scope: viewerScope(viewer),
    inboxV1: true,
    readOnly: false,
    sources: ['group', 'admin', 'transactional', 'project'],
    sourceGroups: ['campaign', 'transactional', 'project'],
    views: ['inbox', 'unread', 'pinned', 'favourites', 'archived', 'folder'],
    actions: [...VALID_ACTIONS],
    features: {
      bodySearch: true,
      folders: true,
      bulkActions: true,
      unreadSummary: true,
    },
    limits: {
      defaultPageSize: DEFAULT_PAGE_SIZE,
      maxPageSize: MAX_PAGE_SIZE,
      maxMutationItems: MAX_MUTATION_ITEMS,
      folderNameMaxLength: FOLDER_NAME_MAX_LENGTH,
    },
  };
}

export async function getMobileInboxUnreadSummary(db, viewer) {
  const { memberId, tenantId, context } = viewer;
  try {
    const [campaign, txnCount, txnLatest, project] = await Promise.all([
      campaignInboxUnreadSummary(db, memberId, tenantId),
      db
        .from('member_transactional_message')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId)
        .eq('member_id', memberId)
        .eq('is_read', false)
        .eq('is_archived', false),
      db
        .from('member_transactional_message')
        .select('id, subject, sent_at')
        .eq('tenant_id', tenantId)
        .eq('member_id', memberId)
        .eq('is_read', false)
        .eq('is_archived', false)
        .order('sent_at', { ascending: false })
        .limit(1),
      projectUnreadSummary(db, context),
    ]);
    if (txnCount.error) throw txnCount.error;
    if (txnLatest.error) throw txnLatest.error;

    const txn = txnLatest.data?.[0];
    const latest = [
      campaign.latest ? { ...campaign.latest, sourceGroup: 'campaign' } : null,
      project.latest ? { ...project.latest, sourceGroup: 'project' } : null,
      txn ? { subject: txn.subject, recipientId: txn.id, sentAt: txn.sent_at, sourceGroup: 'transactional' } : null,
    ]
      .filter(Boolean)
      .sort((a, b) => new Date(b.sentAt || 0).getTime() - new Date(a.sentAt || 0).getTime())[0] || null;

    return {
      scope: viewerScope(viewer),
      unreadCount: campaign.count + (txnCount.count || 0) + project.count,
      latestSubject: latest?.subject || null,
      latestMessageId: latest?.recipientId || null,
      latestSource: latest?.sourceGroup || null,
      latestSentAt: latest?.sentAt || null,
    };
  } catch (error) {
    if (error?.status) throw error;
    throw mobileInboxUnavailable(error);
  }
}

export async function searchMobileInboxBodies(db, viewer, query = {}) {
  const raw = typeof query.q === 'string' ? query.q : '';
  const q = raw.trim().toLowerCase();
  if (q.length < 2) {
    return { scope: viewerScope(viewer), q: raw.trim(), matches: [] };
  }

  const { memberId, tenantId, context } = viewer;

  async function fetchCampaignsForSearch() {
    const pageSize = 1000;
    let from = 0;
    const all = [];
    for (;;) {
      const { data, error } = await campaignInboxRecipients(db)
        .select(
          'id, first_name, last_name, email, sent_at, inbox_published_at, inbox_html, ' +
          'email_campaign!inner(id, tenant_id, html_content, design_json)',
        )
        .eq('member_id', memberId)
        .eq('email_campaign.tenant_id', tenantId)
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw mobileInboxUnavailable(error);
      const batch = data || [];
      all.push(...batch);
      if (batch.length < pageSize) break;
      from += pageSize;
    }
    return all;
  }

  async function fetchTransactionalForSearch() {
    const pageSize = 1000;
    let from = 0;
    const all = [];
    for (;;) {
      const { data, error } = await db
        .from('member_transactional_message')
        .select('id, subject, preheader, body_html')
        .eq('member_id', memberId)
        .eq('tenant_id', tenantId)
        .range(from, from + pageSize - 1);
      if (error) throw mobileInboxUnavailable(error);
      const batch = data || [];
      all.push(...batch);
      if (batch.length < pageSize) break;
      from += pageSize;
    }
    return all;
  }

  const [recipients, transactional, projectMessages] = await Promise.all([
    fetchCampaignsForSearch(),
    fetchTransactionalForSearch(),
    fetchProjectMessages(db, context).catch(() => []),
  ]);

  const matches = [];
  for (const r of recipients) {
    const html = r.inbox_published_at ? r.inbox_html : renderCampaignBody(r.email_campaign || {}, r);
    if (htmlToPlainText(html).toLowerCase().includes(q)) {
      matches.push({ id: r.id, sourceGroup: 'campaign', key: `campaign:${r.id}` });
    }
  }
  for (const t of transactional) {
    if (htmlToPlainText(t.body_html).toLowerCase().includes(q)) {
      matches.push({ id: t.id, sourceGroup: 'transactional', key: `transactional:${t.id}` });
    }
  }
  for (const m of projectMessages) {
    if (`${m.subject || ''} ${m.preheader || ''}`.toLowerCase().includes(q)) {
      matches.push({ id: m.recipient_id, sourceGroup: 'project', key: `project:${m.recipient_id}` });
    }
  }

  return {
    scope: viewerScope(viewer),
    q: raw.trim(),
    matches,
  };
}

export async function listMobileInboxMessages(db, viewer, query = {}) {
  const view = typeof query.view === 'string' && query.view.trim() ? query.view.trim().toLowerCase() : 'inbox';
  if (!VALID_VIEWS.has(view)) {
    throw mobileInboxError(
      400,
      `view must be one of: ${[...VALID_VIEWS].join(', ')}`,
      MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const sourceFilter = typeof query.source === 'string' && query.source.trim()
    ? query.source.trim().toLowerCase()
    : 'all';
  if (!VALID_SOURCE_FILTERS.has(sourceFilter)) {
    throw mobileInboxError(
      400,
      `source must be one of: ${[...VALID_SOURCE_FILTERS].join(', ')}`,
      MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const folderId = typeof query.folderId === 'string' && query.folderId.trim() ? query.folderId.trim() : null;
  if (view === 'folder' && !folderId) {
    throw mobileInboxError(400, 'folderId is required when view=folder.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }

  const page = parsePositiveInt(query.page, 1, null);
  const pageSize = parsePositiveInt(query.pageSize ?? query.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (page === null || pageSize === null) {
    throw mobileInboxError(400, 'page and pageSize must be positive integers.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }

  const search = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim() : '';
  const searchLower = search.toLowerCase();
  const includeBodySearch = parseBooleanParam(query.includeBodySearch, false);

  const { memberId, tenantId, context } = viewer;

  const [recipients, stateMap, folderRows, transactional, projectMessages, bodySearchResult] = await Promise.all([
    fetchAllCampaignRecipients(db, memberId, tenantId),
    fetchAllCampaignStates(db, memberId, tenantId),
    fetchMemberFolders(db, memberId, tenantId),
    fetchAllTransactionalMessages(db, memberId, tenantId),
    fetchProjectMessages(db, context).catch(() => []),
    includeBodySearch && searchLower.length >= 2
      ? searchMobileInboxBodies(db, viewer, { q: search })
      : Promise.resolve(null),
  ]);

  if (view === 'folder' && !folderRows.some((f) => f.id === folderId)) {
    throw mobileInboxError(404, 'Folder not found.', MOBILE_INBOX_ERROR_CODES.FOLDER_NOT_FOUND);
  }

  const catIds = [];
  for (const r of recipients) {
    const id = r.email_campaign?.communication_category_id;
    if (id) catIds.push(id);
  }
  for (const t of transactional) {
    if (t.communication_category_id) catIds.push(t.communication_category_id);
  }
  const catMap = await fetchCategoryNames(db, catIds, tenantId);

  const allMessages = [
    ...recipients.map((r) => serializeCampaignMessage(r, stateMap.get(r.id), catMap)),
    ...transactional.map((t) => serializeTransactionalMessage(t, catMap)),
    ...projectMessages.map(serializeProjectMessage),
  ];

  // Compute view & folder counts across all eligible messages
  const counts = { inbox: 0, unread: 0, pinned: 0, favourites: 0, archived: 0 };
  const folderCounts = new Map();
  for (const m of allMessages) {
    if (m.isArchived) {
      counts.archived += 1;
    } else {
      counts.inbox += 1;
      if (!m.isRead) counts.unread += 1;
      if (m.isPinned) counts.pinned += 1;
      if (m.isFavourite) counts.favourites += 1;
      if (m.folderId) {
        folderCounts.set(m.folderId, (folderCounts.get(m.folderId) || 0) + 1);
      }
    }
  }

  let filtered = allMessages.filter((m) => {
    if (view === 'archived') return m.isArchived;
    if (m.isArchived) return false;
    if (view === 'unread') return !m.isRead;
    if (view === 'pinned') return m.isPinned;
    if (view === 'favourites') return m.isFavourite;
    if (view === 'folder') return m.folderId === folderId;
    return true;
  });

  if (sourceFilter !== 'all') {
    filtered = filtered.filter((m) => {
      if (sourceFilter === 'campaign') return m.sourceGroup === 'campaign';
      return m.source === sourceFilter;
    });
  }

  if (searchLower) {
    const bodyMatchKeys = bodySearchResult
      ? new Set(bodySearchResult.matches.map((x) => x.key))
      : null;
    filtered = filtered.filter((m) =>
      (m.subject || '').toLowerCase().includes(searchLower)
      || (m.preheader || '').toLowerCase().includes(searchLower)
      || (m.fromName || '').toLowerCase().includes(searchLower)
      || (m.name || '').toLowerCase().includes(searchLower)
      || (m.label || '').toLowerCase().includes(searchLower)
      || (bodyMatchKeys ? bodyMatchKeys.has(m.key) : false),
    );
  }

  filtered.sort((a, b) => {
    if (view !== 'archived' && a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    const at = a.sentAt ? new Date(a.sentAt).getTime() : 0;
    const bt = b.sentAt ? new Date(b.sentAt).getTime() : 0;
    if (bt !== at) return bt - at;
    return String(a.id).localeCompare(String(b.id));
  });

  const total = filtered.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);

  return {
    scope: viewerScope(viewer),
    items,
    folders: folderRows.map((f) => ({
      id: f.id,
      name: f.name,
      count: folderCounts.get(f.id) || 0,
      createdAt: f.created_at || null,
    })),
    counts,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: page < totalPages,
    },
    appliedFilters: {
      view,
      folderId,
      source: sourceFilter,
      q: search,
    },
  };
}

export async function getMobileInboxMessageDetail(db, viewer, query = {}) {
  const id = typeof query.id === 'string' ? query.id.trim() : '';
  if (!id) {
    throw mobileInboxError(400, 'id query parameter is required.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }
  const sourceGroup = normalizeInboxSourceGroup(query.source);
  if (!sourceGroup) {
    throw mobileInboxError(
      400,
      'source must be one of: campaign, group, admin, transactional, project.',
      MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST,
    );
  }
  const markRead = parseBooleanParam(query.markRead, true);
  const { memberId, tenantId, context } = viewer;

  if (sourceGroup === 'project') {
    const scope = await projectInboxScope(db, context);
    if (!scope) {
      throw mobileInboxError(404, 'Message not found.', MOBILE_INBOX_ERROR_CODES.NOT_FOUND);
    }
    const { data: row, error } = await scope.query().eq('id', id).maybeSingle();
    if (error) throw mobileInboxUnavailable(error);
    if (!row) {
      throw mobileInboxError(404, 'Message not found.', MOBILE_INBOX_ERROR_CODES.NOT_FOUND);
    }
    if (markRead) {
      await updateProjectMessages(db, scope, [row.id], 'read');
    }
    const serialized = serializeProjectMessage(projectMessage(row));
    const html = projectMessageHtml(row.content);
    return {
      scope: viewerScope(viewer),
      message: {
        ...serialized,
        isRead: markRead ? true : serialized.isRead,
        readAt: markRead ? (serialized.readAt || new Date().toISOString()) : serialized.readAt,
        html,
        plainText: String(row.content || ''),
      },
    };
  }

  if (sourceGroup === 'transactional') {
    const { data: msg, error } = await db
      .from('member_transactional_message')
      .select(
        'id, subject, preheader, from_name, from_email, sent_at, body_html, ' +
        'is_read, is_pinned, is_archived, is_favourite, folder_id, read_at, ' +
        'communication_category_id, deleted_category_name, label_key',
      )
      .eq('id', id)
      .eq('member_id', memberId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (error) throw mobileInboxUnavailable(error);
    if (!msg) {
      throw mobileInboxError(404, 'Message not found.', MOBILE_INBOX_ERROR_CODES.NOT_FOUND);
    }

    const catMap = msg.communication_category_id
      ? await fetchCategoryNames(db, [msg.communication_category_id], tenantId)
      : new Map();

    const nowIso = new Date().toISOString();
    if (markRead) {
      await db
        .from('member_transactional_message')
        .update({ is_read: true, read_at: nowIso, updated_at: nowIso })
        .eq('id', msg.id)
        .eq('member_id', memberId)
        .eq('tenant_id', tenantId);
    }

    const serialized = serializeTransactionalMessage(msg, catMap);
    const html = msg.body_html || '';
    return {
      scope: viewerScope(viewer),
      message: {
        ...serialized,
        isRead: markRead ? true : serialized.isRead,
        readAt: markRead ? (serialized.readAt || nowIso) : serialized.readAt,
        html,
        plainText: htmlToPlainText(html),
      },
    };
  }

  // Campaign message (`campaign`, `group`, `admin`)
  const { data: recipient, error } = await campaignInboxRecipients(db)
    .select(
      'id, campaign_id, email, first_name, last_name, sent_at, inbox_published_at, inbox_subject, inbox_html, ' +
      'email_campaign!inner(id, tenant_id, name, subject, from_name, from_email, sent_at, html_content, design_json, member_group_id, communication_category_id, deleted_category_name, preheader)',
    )
    .eq('id', id)
    .eq('member_id', memberId)
    .eq('email_campaign.tenant_id', tenantId)
    .maybeSingle();
  if (error) throw mobileInboxUnavailable(error);
  if (!recipient || (!recipient.sent_at && !recipient.inbox_published_at)) {
    throw mobileInboxError(404, 'Message not found.', MOBILE_INBOX_ERROR_CODES.NOT_FOUND);
  }

  const campaign = recipient.email_campaign || {};
  const [catMap, stateRes] = await Promise.all([
    campaign.communication_category_id
      ? fetchCategoryNames(db, [campaign.communication_category_id], tenantId)
      : Promise.resolve(new Map()),
    db
      .from('member_inbox_message_state')
      .select('recipient_id, is_read, is_pinned, is_archived, is_favourite, folder_id, read_at')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .eq('recipient_id', recipient.id)
      .maybeSingle(),
  ]);

  const nowIso = new Date().toISOString();
  if (markRead) {
    await db
      .from('member_inbox_message_state')
      .upsert(
        {
          tenant_id: tenantId,
          member_id: memberId,
          recipient_id: recipient.id,
          is_read: true,
          read_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: 'member_id,recipient_id', ignoreDuplicates: false },
      );
  }

  const html = recipient.inbox_published_at ? (recipient.inbox_html || '') : renderCampaignBody(campaign, recipient);
  const serialized = serializeCampaignMessage(recipient, stateRes?.data || null, catMap);
  return {
    scope: viewerScope(viewer),
    message: {
      ...serialized,
      isRead: markRead ? true : serialized.isRead,
      readAt: markRead ? (serialized.readAt || nowIso) : serialized.readAt,
      html,
      plainText: htmlToPlainText(html),
    },
  };
}

export async function applyMobileInboxMutation(db, viewer, body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw mobileInboxError(400, 'Request body must be a JSON object.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }

  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
  if (!VALID_ACTIONS.has(action)) {
    throw mobileInboxError(
      400,
      `action must be one of: ${[...VALID_ACTIONS].join(', ')}`,
      MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST,
    );
  }

  let rawItems = [];
  if (Array.isArray(body.items)) {
    rawItems = body.items;
  } else if (body.id) {
    rawItems = [{ id: body.id, source: body.source || 'campaign' }];
  }

  if (rawItems.length === 0) {
    throw mobileInboxError(400, 'At least one message item ({ id, source }) is required.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }
  if (rawItems.length > MAX_MUTATION_ITEMS) {
    throw mobileInboxError(400, `Cannot update more than ${MAX_MUTATION_ITEMS} messages at once.`, MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }

  const campaignIds = new Set();
  const transactionalIds = new Set();
  const projectIds = new Set();

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') {
      throw mobileInboxError(400, 'Each item must be an object with id and source.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const sourceGroup = normalizeInboxSourceGroup(item.source);
    if (!id || !sourceGroup) {
      throw mobileInboxError(400, 'Each item requires a valid id and source.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
    }
    if (sourceGroup === 'campaign') campaignIds.add(id);
    else if (sourceGroup === 'transactional') transactionalIds.add(id);
    else if (sourceGroup === 'project') {
      if (!UUID_RE.test(id)) {
        throw mobileInboxError(400, 'Invalid project message ID.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
      }
      projectIds.add(id);
    }
  }

  const { memberId, tenantId, context } = viewer;
  let folderId = body.folderId ?? body.folder_id ?? null;
  if (typeof folderId === 'string') folderId = folderId.trim() || null;

  if (action === 'move' && folderId) {
    const { data: folder, error: folderErr } = await db
      .from('member_inbox_folder')
      .select('id')
      .eq('id', folderId)
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .maybeSingle();
    if (folderErr) throw mobileInboxUnavailable(folderErr);
    if (!folder) {
      throw mobileInboxError(404, 'Folder not found.', MOBILE_INBOX_ERROR_CODES.FOLDER_NOT_FOUND);
    }
  }

  // Verify ownership across all referenced tables before writing anything
  const cIds = [...campaignIds];
  const tIds = [...transactionalIds];
  const pIds = [...projectIds];

  let ownedCampaignIds = [];
  if (cIds.length > 0) {
    try {
      ownedCampaignIds = await verifyCampaignInboxRecipients(db, cIds, memberId, tenantId);
    } catch (err) {
      if (err?.status === 404) {
        throw mobileInboxError(404, 'Message not found.', MOBILE_INBOX_ERROR_CODES.NOT_FOUND);
      }
      throw mobileInboxUnavailable(err);
    }
  }

  let ownedTxnIds = [];
  if (tIds.length > 0) {
    const { data: ownedTxn, error: txnErr } = await db
      .from('member_transactional_message')
      .select('id')
      .in('id', tIds)
      .eq('member_id', memberId)
      .eq('tenant_id', tenantId);
    if (txnErr) throw mobileInboxUnavailable(txnErr);
    ownedTxnIds = (ownedTxn || []).map((r) => r.id);
    if (ownedTxnIds.length !== tIds.length) {
      throw mobileInboxError(404, 'Message not found.', MOBILE_INBOX_ERROR_CODES.NOT_FOUND);
    }
  }

  let projectScope = null;
  if (pIds.length > 0) {
    try {
      projectScope = await projectInboxScope(db, context);
      await verifyProjectMessages(projectScope, pIds);
    } catch (err) {
      if (err?.status === 404) {
        throw mobileInboxError(404, 'Message not found.', MOBILE_INBOX_ERROR_CODES.NOT_FOUND);
      }
      throw mobileInboxUnavailable(err);
    }
  }

  const nowIso = new Date().toISOString();
  const patch = {};
  switch (action) {
    case 'read':
      patch.is_read = true;
      patch.read_at = nowIso;
      break;
    case 'unread':
      patch.is_read = false;
      patch.read_at = null;
      break;
    case 'pin':
      patch.is_pinned = true;
      break;
    case 'unpin':
      patch.is_pinned = false;
      break;
    case 'archive':
      patch.is_archived = true;
      break;
    case 'unarchive':
      patch.is_archived = false;
      break;
    case 'favourite':
      patch.is_favourite = true;
      break;
    case 'unfavourite':
      patch.is_favourite = false;
      break;
    case 'move':
      patch.folder_id = folderId;
      break;
    default:
      break;
  }

  const states = [];

  if (ownedCampaignIds.length > 0) {
    const { data: upserted, error: upErr } = await db
      .from('member_inbox_message_state')
      .upsert(
        ownedCampaignIds.map((rid) => ({
          tenant_id: tenantId,
          member_id: memberId,
          recipient_id: rid,
          ...patch,
          updated_at: nowIso,
        })),
        { onConflict: 'member_id,recipient_id' },
      )
      .select('recipient_id, is_read, is_pinned, is_archived, is_favourite, folder_id, read_at');
    if (upErr) throw mobileInboxUnavailable(upErr);
    for (const r of upserted || []) states.push(serializeStateRow(r, 'campaign'));
  }

  if (ownedTxnIds.length > 0) {
    const { data: updated, error: txnUpErr } = await db
      .from('member_transactional_message')
      .update({ ...patch, updated_at: nowIso })
      .in('id', ownedTxnIds)
      .eq('member_id', memberId)
      .eq('tenant_id', tenantId)
      .select('id, is_read, is_pinned, is_archived, is_favourite, folder_id, read_at');
    if (txnUpErr) throw mobileInboxUnavailable(txnUpErr);
    for (const r of updated || []) states.push(serializeStateRow(r, 'transactional'));
  }

  if (pIds.length > 0) {
    const projectRows = await updateProjectMessages(db, projectScope, pIds, action, folderId);
    for (const r of projectRows || []) states.push(serializeStateRow(r, 'project'));
  }

  const unreadSummary = await getMobileInboxUnreadSummary(db, viewer).catch(() => null);

  return {
    scope: viewerScope(viewer),
    updated: states.length,
    states,
    unreadCount: unreadSummary?.unreadCount ?? null,
  };
}

export async function listMobileInboxFolders(db, viewer) {
  const rows = await fetchMemberFolders(db, viewer.memberId, viewer.tenantId);
  return {
    scope: viewerScope(viewer),
    folders: rows.map((f) => ({
      id: f.id,
      name: f.name,
      createdAt: f.created_at || null,
    })),
  };
}

function validateFolderName(raw) {
  if (typeof raw !== 'string') {
    throw mobileInboxError(400, 'Folder name is required.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > FOLDER_NAME_MAX_LENGTH) {
    throw mobileInboxError(
      400,
      `Folder name must be between 1 and ${FOLDER_NAME_MAX_LENGTH} characters.`,
      MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST,
    );
  }
  return trimmed;
}

export async function createMobileInboxFolder(db, viewer, body = {}) {
  const name = validateFolderName(body?.name);
  const nowIso = new Date().toISOString();
  const { data, error } = await db
    .from('member_inbox_folder')
    .insert({
      tenant_id: viewer.tenantId,
      member_id: viewer.memberId,
      name,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('id, name, created_at')
    .maybeSingle();
  if (error) throw mobileInboxUnavailable(error);
  return {
    scope: viewerScope(viewer),
    folder: {
      id: data.id,
      name: data.name,
      count: 0,
      createdAt: data.created_at || nowIso,
    },
  };
}

export async function renameMobileInboxFolder(db, viewer, folderId, body = {}) {
  const id = typeof folderId === 'string' ? folderId.trim() : '';
  if (!id) {
    throw mobileInboxError(400, 'Folder id is required.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }
  const name = validateFolderName(body?.name);
  const nowIso = new Date().toISOString();
  const { data, error } = await db
    .from('member_inbox_folder')
    .update({ name, updated_at: nowIso })
    .eq('id', id)
    .eq('tenant_id', viewer.tenantId)
    .eq('member_id', viewer.memberId)
    .select('id, name, created_at')
    .maybeSingle();
  if (error) throw mobileInboxUnavailable(error);
  if (!data) {
    throw mobileInboxError(404, 'Folder not found.', MOBILE_INBOX_ERROR_CODES.FOLDER_NOT_FOUND);
  }
  return {
    scope: viewerScope(viewer),
    folder: {
      id: data.id,
      name: data.name,
      createdAt: data.created_at || null,
    },
  };
}

export async function deleteMobileInboxFolder(db, viewer, folderId) {
  const id = typeof folderId === 'string' ? folderId.trim() : '';
  if (!id) {
    throw mobileInboxError(400, 'Folder id is required.', MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST);
  }
  const { data: existing, error: findErr } = await db
    .from('member_inbox_folder')
    .select('id')
    .eq('id', id)
    .eq('tenant_id', viewer.tenantId)
    .eq('member_id', viewer.memberId)
    .maybeSingle();
  if (findErr) throw mobileInboxUnavailable(findErr);
  if (!existing) {
    throw mobileInboxError(404, 'Folder not found.', MOBILE_INBOX_ERROR_CODES.FOLDER_NOT_FOUND);
  }

  const { error: delErr } = await db
    .from('member_inbox_folder')
    .delete()
    .eq('id', id)
    .eq('tenant_id', viewer.tenantId)
    .eq('member_id', viewer.memberId);
  if (delErr) throw mobileInboxUnavailable(delErr);

  return {
    scope: viewerScope(viewer),
    deleted: true,
    id,
  };
}

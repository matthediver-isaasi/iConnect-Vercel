/**
 * The question cards on the Ask assistant welcome screen. A card is offered only
 * when this viewer can currently see content that supports it; the checks are
 * the ones answers use (revalidateMemberContentCandidates).
 */
import { SOURCE_FAMILIES, isPastEvent } from './memberAiDiscovery.js';
import { revalidateMemberContentCandidates } from './memberContentAccess.js';

export const SETTINGS_KEY = 'ask_suggestions';
const MAX_SUGGESTIONS = 24;
const PER_FAMILY_SCAN = 25;
const COLUMNS = 'id, tenant_id, content_type, source_id, slug, title, chunk_index, link, status, event_state, '
  + 'member_group_id, group_event_public, allowed_role_ids, is_public, published_date, start_date, feature_key, '
  + 'access_scope, linked_events, subcategories, layout_type, microsite_id, provenance, source_generation';

/** Used when a workspace has no suggestions of its own that still stand up. */
export const GENERIC_SUGGESTIONS = Object.freeze([
  { id: 'new', topic: 'Member updates', icon: 'updates', needs: ['news', 'articles', 'events'], question: 'What\u2019s new across my membership this month?' },
  { id: 'developments', topic: 'Industry insights', icon: 'insights', needs: ['news'], question: 'What are the latest developments in my field?' },
  { id: 'events', topic: 'Learning opportunities', icon: 'learning', needs: ['events'], question: 'What workshops or learning events are coming up?' },
  { id: 'practice', topic: 'Good practice', icon: 'practice', needs: ['articles'], question: 'What practical advice is there on good practice?' },
  { id: 'resources', topic: 'Resources', icon: 'resources', needs: ['resources'], question: 'Which resources could help me in my role?' },
  { id: 'development', topic: 'Professional development', icon: 'development', needs: ['resources', 'events', 'articles'], question: 'How can I develop my professional skills?' },
]);

const keyOf = (chunk) => `${chunk.content_type}:${chunk.source_id}`;
const familiesOf = (chunks) => SOURCE_FAMILIES
  .filter((family) => chunks.some((chunk) => family.types.includes(chunk.content_type)))
  .map((family) => family.key);

async function firstChunks(db, tenantId, types, narrow) {
  const { data, error } = await narrow(db.from('member_content_chunk').select(COLUMNS)
    .eq('tenant_id', tenantId).eq('is_active', true).eq('chunk_index', 0).in('content_type', types));
  if (error) throw error;
  return data || [];
}

/**
 * @returns {{ types: string[], cards: object[] }} `types` are the kinds of content
 * this viewer can be answered from. Cards never carry record ids or titles.
 */
export async function listSuggestions({
  db, tenantId, profile, allowedContentTypes, visibilityCtx, accessibleEventIds, accessibleSessionIds,
  revalidate = revalidateMemberContentCandidates,
}) {
  const families = SOURCE_FAMILIES
    .map((family) => ({ key: family.key, types: family.types.filter((type) => allowedContentTypes.includes(type)) }))
    .filter((family) => family.types.length);
  if (!families.length) return { types: [], cards: [] };
  const types = families.flatMap((family) => family.types);

  const configured = (Array.isArray(profile.settings?.[SETTINGS_KEY]) ? profile.settings[SETTINGS_KEY] : [])
    .filter((entry) => entry && typeof entry.question === 'string' && entry.question.trim() && Array.isArray(entry.sources))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
    .slice(0, MAX_SUGGESTIONS);

  const scans = await Promise.all(families.map((family) => firstChunks(db, tenantId, family.types, (query) => query
    .order(family.key === 'events' ? 'start_date' : 'published_date', { ascending: false }).limit(PER_FAMILY_SCAN))));
  const wanted = [...new Set(configured.flatMap((entry) => entry.sources.map((source) => source?.id)).filter(Boolean))];
  const named = wanted.length
    ? await firstChunks(db, tenantId, types, (query) => query.in('source_id', wanted).limit(500)) : [];
  const candidates = [...new Map([...named, ...scans.flat()].map((chunk) => [chunk.id, chunk])).values()];

  const visible = (await revalidate({
    supabase: db, candidates, visibilityCtx, accessibleEventIds, accessibleSessionIds,
  })).filter((chunk) => !isPastEvent(chunk, { now: visibilityCtx.now, timezone: profile.timezone }));
  const bySource = new Map(visible.map((chunk) => [keyOf(chunk), chunk]));
  const available = familiesOf(visible);

  const card = (entry, sources) => ({
    id: String(entry.id), question: entry.question.trim(), topic: entry.topic || '', icon: entry.icon || '', sources,
  });
  let cards = configured.flatMap((entry) => {
    const found = entry.sources.map((source) => bySource.get(`${source?.type}:${source?.id}`)).filter(Boolean);
    return found.length ? [card(entry, familiesOf(found))] : [];
  });
  if (!cards.length) {
    cards = GENERIC_SUGGESTIONS.flatMap((entry) => {
      const sources = entry.needs.filter((need) => available.includes(need));
      return sources.length ? [card(entry, sources)] : [];
    });
  }
  return { types: families.map((family) => family.key), cards };
}

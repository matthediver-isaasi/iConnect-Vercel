import { createClient } from '../../_lib/supabaseClient.js';
import { readEventFunnelDiscovery } from '../../_lib/eventFunnelDiscovery.js';
import { articlePublicationDateFilter } from '../../../shared/articlePublication.js';
import { isNewsPostPubliclyVisible } from '../../../shared/newsPostVisibility.js';
import { applyResourceReleaseFilter } from '../../../shared/resourceRelease.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { sampleFlag } from '../../_lib/sampleMarker.js';
import { stripHtml } from '../../_lib/searchTextBuilder.js';
import { resolveMicrositeByPrefix, listActiveMicrosites, isMissingMicrositeSchema } from '../../_lib/microsites.js';
import { extractTextFromObject } from '../../_lib/searchTextBuilder.js';
import { projectCanvasDesignForGuest } from '../../../shared/canvasMemberOnly.js';
import { projectCanvasMemberTokensForGuest } from '../../../shared/canvasMemberTokens.js';
import { setMemberContentCacheHeaders } from '../../_lib/canvasMemberOnly.js';
import {
  PUBLIC_SIMPLE_EVENT_STATUSES,
  isImmediateEvent,
} from '../../../shared/eventTiming.js';

function extractSnippet(text, searchTerm, maxLength = 150) {
  if (!text || !searchTerm) return '';
  const plain = stripHtml(text);
  const lowerPlain = plain.toLowerCase();
  const lowerTerm = searchTerm.toLowerCase();
  const idx = lowerPlain.indexOf(lowerTerm);
  if (idx === -1) return plain.substring(0, maxLength);
  const snippetStart = Math.max(0, idx - 60);
  const snippetEnd = Math.min(plain.length, idx + searchTerm.length + 90);
  let snippet = plain.substring(snippetStart, snippetEnd).trim();
  if (snippetStart > 0) snippet = '...' + snippet;
  if (snippetEnd < plain.length) snippet = snippet + '...';
  return snippet;
}

export function buildPublicPageSearchResult(page, searchTerm) {
  const term = String(searchTerm || '').toLowerCase();
  const titleMatch = page.title?.toLowerCase().includes(term);
  const descMatch = page.description?.toLowerCase().includes(term);
  const publicPageText = page.builder_type === 'canvas'
    ? extractTextFromObject(projectCanvasMemberTokensForGuest(projectCanvasDesignForGuest(page.canvas_design)))
    : (page.search_text || '');
  const publicTextMatch = publicPageText.toLowerCase().includes(term);

  // A stale search_text row may match protected HTML. Do not expose the page
  // (or a snippet) unless the guest-visible projection matches as well.
  if (!titleMatch && !descMatch && !publicTextMatch) return null;
  const description = titleMatch || descMatch
    ? (page.description || '')
    : extractSnippet(publicPageText, searchTerm);
  return {
    type: 'page',
    id: page.id,
    title: page.title,
    description,
    image: null,
    url: null,
    date: page.published_at,
  };
}

export default async function handler(req, res) {
  const now = Date.now();
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  setMemberContentCacheHeaders(res, { includeHost: true });

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    return res.status(503).json({ error: 'Supabase not configured' });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  try {
    const tenant = await resolveTenantFromRequest(req);
    if (!tenant) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const { q, limit = '20', microsite: micrositePrefixRaw, micrositeScope: micrositeScopeRaw } = req.query;
    
    if (!q || q.trim().length < 2) {
      return res.json({ results: [], query: q || '', total: 0 });
    }

    const searchTerm = q.trim();
    const searchPattern = `%${searchTerm}%`;
    const limitNum = Math.min(parseInt(limit) || 20, 50);

    // Task #2550: microsite scoping. Search stays tenant-wide by default (every
    // tenant page across all microsites, exactly like before) — the only new
    // restriction is opt-in "microsite-only". Pages that belong to a microsite
    // are served under /{prefix}/{slug}; content entities (events/articles/
    // news/resources/complex events) are never microsite-scoped.
    //   - no microsite param             → tenant-wide (unchanged behaviour).
    //   - microsite + micrositeScope=only → just this microsite's pages, nothing else.
    //   - microsite (default / 'all')     → tenant-wide (include results from
    //                                        outside this microsite).
    const micrositePrefix = typeof micrositePrefixRaw === 'string' ? micrositePrefixRaw.trim() : '';
    const microsite = micrositePrefix
      ? await resolveMicrositeByPrefix(supabase, tenant.id, micrositePrefix)
      : null;
    const scope = microsite ? (micrositeScopeRaw === 'only' ? 'only' : 'all') : null;
    const micrositeOnly = scope === 'only';

    const results = [];

    // Pages query is legacy-tolerant: if the microsite_id column does not exist
    // (stale dev DB), fall back to the base select. Only microsite-only mode
    // restricts the page set; every other mode stays tenant-wide.
    const runPagesQuery = async () => {
      const baseSelect = 'id, title, slug, description, published_at, search_text, builder_type, canvas_design';
      const buildBase = (select) => supabase
        .from('i_edit_page')
        .select(select)
        .eq('tenant_id', tenant.id)
        .or(`title.ilike.${searchPattern},description.ilike.${searchPattern},slug.ilike.${searchPattern},search_text.ilike.${searchPattern}`)
        .eq('status', 'published')
        .limit(limitNum);
      let query = buildBase(`${baseSelect}, microsite_id`);
      if (micrositeOnly) {
        query = query.eq('microsite_id', microsite.id);
      }
      let result = await query;
      if (result.error && isMissingMicrositeSchema(result.error)) {
        result = await buildBase(baseSelect);
      }
      return result;
    };

    // Content entities are skipped entirely in microsite-only mode.
    const emptyResult = { data: [] };
    const contentQuery = (builder) => (micrositeOnly ? Promise.resolve(emptyResult) : builder);
    const eventQuery = query => micrositeOnly ? Promise.resolve(emptyResult) : readEventFunnelDiscovery({db:supabase,query:query.not('is_private','is',true)});

    const [eventsResult, articlesResult, newsResult, resourcesResult, pagesResult, complexEventsResult] = await Promise.all([
      eventQuery(supabase
        .from('event')
        .select('id, title, description, start_date, end_date, image_url, status, search_text, is_sample')
        .eq('tenant_id', tenant.id)
        .is('member_group_id', null)
        .or(`title.ilike.${searchPattern},description.ilike.${searchPattern},search_text.ilike.${searchPattern}`)
        // Include future scheduled events (start_date in future) OR immediate events (no start_date).
        // TBC events (no start_date, status=tbc) remain excluded as before — they have no date so
        // the gte filter would drop them, and we only add immediate as an explicit exception.
        .or(`status.eq.immediate,start_date.gte.${new Date().toISOString()}`)
        .in('status', PUBLIC_SIMPLE_EVENT_STATUSES)
        .limit(limitNum)),
      
      contentQuery(supabase
        .from('blog_post')
        .select('id, title, summary, content, feature_image_url, feature_image_focal_point, published_date, slug, search_text, is_sample')
        .eq('tenant_id', tenant.id)
        .or(articlePublicationDateFilter())
        .or(`title.ilike.${searchPattern},summary.ilike.${searchPattern},search_text.ilike.${searchPattern}`)
        .eq('status', 'published')
        .limit(limitNum)),
      
      contentQuery(supabase
        .from('news_post')
        .select('id, title, summary, content, feature_image_url, feature_image_focal_point, status, published_date, expiry_date, slug, search_text')
        .eq('tenant_id', tenant.id)
        .or(`title.ilike.${searchPattern},summary.ilike.${searchPattern},search_text.ilike.${searchPattern}`)
        .eq('status', 'published')
        .limit(limitNum)),
      
      contentQuery(applyResourceReleaseFilter(supabase
        .from('resource')
        .select('id, title, description, image_url, resource_type, is_public, search_text, is_sample')
        .eq('tenant_id', tenant.id)
        .or(`title.ilike.${searchPattern},description.ilike.${searchPattern},search_text.ilike.${searchPattern}`)
        .eq('status', 'active')
        .limit(limitNum), now)),
      
      runPagesQuery(),

      eventQuery(supabase
        .from('complex_event')
        .select('id, title, description, summary, slug, image_url, start_date, end_date, location, search_text')
        .eq('tenant_id', tenant.id)
        .or(`title.ilike.${searchPattern},search_text.ilike.${searchPattern}`)
        .in('status', ['published', 'tbc'])
        .limit(limitNum))
    ]);

    if (eventsResult.data) {
      eventsResult.data.forEach(event => {
        const titleMatch = event.title?.toLowerCase().includes(searchTerm.toLowerCase());
        const descMatch = event.description && stripHtml(event.description).toLowerCase().includes(searchTerm.toLowerCase());
        let description;
        if (titleMatch || descMatch) {
          description = stripHtml(event.description)?.substring(0, 150) || '';
        } else {
          description = extractSnippet(event.search_text || event.description, searchTerm);
        }
        results.push({
          type: 'event',
          id: event.id,
          title: event.title,
          description,
          image: event.image_url,
          url: `/EventDetails?id=${event.id}`,
          ...sampleFlag(event),
          date: isImmediateEvent(event) ? null : event.start_date
        });
      });
    }

    if (articlesResult.data) {
      articlesResult.data.forEach(article => {
        const titleMatch = article.title?.toLowerCase().includes(searchTerm.toLowerCase());
        const summaryMatch = article.summary?.toLowerCase().includes(searchTerm.toLowerCase());
        let description;
        if (titleMatch || summaryMatch) {
          description = article.summary?.substring(0, 150) || '';
        } else {
          description = extractSnippet(article.search_text || article.content, searchTerm);
        }
        results.push({
          type: 'article',
          id: article.id,
          title: article.title,
          description,
          image: article.feature_image_url,
          url: `/ArticleView?slug=${article.slug || article.id}`,
          ...sampleFlag(article),
          date: article.published_date
        });
      });
    }

    if (newsResult.data) {
      newsResult.data.filter(news => isNewsPostPubliclyVisible(news, now)).forEach(news => {
        const titleMatch = news.title?.toLowerCase().includes(searchTerm.toLowerCase());
        const summaryMatch = news.summary?.toLowerCase().includes(searchTerm.toLowerCase());
        let description;
        if (titleMatch || summaryMatch) {
          description = news.summary?.substring(0, 150) || '';
        } else {
          description = extractSnippet(news.search_text || news.content, searchTerm);
        }
        results.push({
          type: 'news',
          id: news.id,
          title: news.title,
          description,
          image: news.feature_image_url,
          url: `/NewsView?slug=${news.slug || news.id}`,
          date: news.published_date
        });
      });
    }

    if (resourcesResult.data) {
      resourcesResult.data.forEach(resource => {
        const titleMatch = resource.title?.toLowerCase().includes(searchTerm.toLowerCase());
        const descMatch = resource.description?.toLowerCase().includes(searchTerm.toLowerCase());
        let description;
        if (titleMatch || descMatch) {
          description = resource.description?.substring(0, 150) || '';
        } else {
          description = extractSnippet(resource.search_text || resource.description, searchTerm);
        }
        results.push({
          type: 'resource',
          id: resource.id,
          title: resource.title,
          description,
          image: resource.image_url,
          url: `/resources?resourceId=${resource.id}`,
          ...sampleFlag(resource),
          date: null,
          isPublic: resource.is_public ?? false
        });
      });
    }

    // Build a microsite_id → path_prefix map so microsite pages surfaced in a
    // tenant-wide search still link to their /{prefix}/{slug} URL. Only hit the
    // microsites table when a microsite page actually appears in the results.
    const micrositePrefixMap = {};
    if (microsite) micrositePrefixMap[microsite.id] = microsite.path_prefix;
    if (pagesResult.data?.some(p => p.microsite_id && !micrositePrefixMap[p.microsite_id])) {
      const activeMicrosites = await listActiveMicrosites(supabase, tenant.id).catch(() => []);
      for (const m of activeMicrosites || []) {
        if (m?.id && m?.path_prefix) micrositePrefixMap[m.id] = m.path_prefix;
      }
    }

    if (pagesResult.data) {
      pagesResult.data.forEach(page => {
        const prefix = page.microsite_id ? micrositePrefixMap[page.microsite_id] : null;
        const result = buildPublicPageSearchResult(page, searchTerm);
        if (!result) return;
        result.url = prefix ? `/${prefix}/${page.slug}` : `/${page.slug}`;
        results.push(result);
      });
    }

    if (complexEventsResult.data) {
      complexEventsResult.data.forEach(event => {
        const titleMatch = event.title?.toLowerCase().includes(searchTerm.toLowerCase());
        let description;
        if (titleMatch) {
          description = stripHtml(event.description)?.substring(0, 150) || event.summary?.substring(0, 150) || '';
        } else {
          description = extractSnippet(event.search_text || event.description, searchTerm);
        }
        results.push({
          type: 'complex_event',
          id: event.id,
          title: event.title,
          description,
          image: event.image_url,
          url: `/session-events/${event.slug || event.id}`,
          date: event.start_date
        });
      });
    }

    results.sort((a, b) => {
      if (a.date && b.date) {
        return new Date(b.date) - new Date(a.date);
      }
      if (a.date) return -1;
      if (b.date) return 1;
      return 0;
    });

    return res.json({
      results: results.slice(0, limitNum),
      query: searchTerm,
      total: results.length
    });

  } catch (error) {
    console.error('Search error:', error);
    return res.status(500).json({ error: 'Search failed' });
  }
}

import { createClient } from '../../_lib/supabaseClient.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { isValidUuid } from '../../../shared/uuid.js';
import { isNewsPostPubliclyVisible } from '../../../shared/newsPostVisibility.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    console.error('[Public NewsPost] Missing Supabase credentials');
    return res.status(500).json({ error: 'Server configuration error' });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  try {
    const newsId = req.query.id;
    const newsSlug = req.query.slug;

    if (!newsId && !newsSlug) {
      return res.status(400).json({ error: 'News post ID or slug not specified' });
    }

    const tenant = await resolveTenantFromRequest(req);

    if (!tenant) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    if (newsId && !isValidUuid(newsId)) {
      return res.status(404).json({ error: 'News post not found' });
    }

    const nowDate = new Date();
    const now = nowDate.toISOString();

    console.log('[Public NewsPost] Query params:', {
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      newsId,
      newsSlug,
      now
    });

    // Production query with proper security filters
    // Select only columns that exist in the news_post table (verified from schema)
    // Note: share_password is intentionally excluded from public API for security
    const baseColumns = `
        id,
        title,
        slug,
        author_id,
        author_name,
        summary,
        content,
        status,
        tags,
        published_date,
        subcategories,
        feature_image_url,
        feature_image_focal_point,
        seo_title,
        seo_description,
        og_image_url,
        tenant_id
      `;

    const runQuery = (includeExpiry) => {
      let q = supabase
        .from('news_post')
        .select(includeExpiry ? `${baseColumns}, expiry_date` : baseColumns)
        .eq('tenant_id', tenant.id)
        .eq('status', 'published');

      if (newsId) {
        q = q.eq('id', newsId).limit(1);
      } else if (newsSlug) {
        q = q.eq('slug', newsSlug).order('published_date', { ascending: false, nullsFirst: false });
      }
      return q;
    };

    let { data: rows, error } = await runQuery(true);
    if (error && error.code === '42703') {
      const retry = await runQuery(false);
      rows = retry.data;
      error = retry.error;
    }

    const newsPost = (rows || []).find((row) => isNewsPostPubliclyVisible(row, nowDate)) || null;

    if (error || !newsPost) {
      console.log('[Public NewsPost] Query failed or post hidden:', {
        error: error?.message || 'No visible post found',
        errorCode: error?.code,
        rowCount: (rows || []).length,
      });
      return res.status(404).json({ error: 'News post not found' });
    }

    return res.status(200).json(newsPost);
  } catch (error) {
    console.error('[Public NewsPost] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

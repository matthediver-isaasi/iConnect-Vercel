import { createClient } from '../../_lib/supabaseClient.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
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
    return res.status(503).json({ error: 'Supabase not configured' });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  try {
    const tenant = await resolveTenantFromRequest(req);

    if (!tenant) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const nowDate = new Date();
    const now = nowDate.toISOString();

    let { data: news, error } = await supabase
      .from('news_post')
      .select(`
        id,
        title,
        slug,
        summary,
        feature_image_url,
        feature_image_focal_point,
        published_date,
        expiry_date,
        status,
        subcategories,
        tags
      `)
      .eq('tenant_id', tenant.id)
      .eq('status', 'published')
      .lte('published_date', now)
      .or(`expiry_date.is.null,expiry_date.gt.${now}`)
      .order('published_date', { ascending: false });

    if (error && error.code === '42703') {
      const retry = await supabase
        .from('news_post')
        .select(`
          id,
          title,
          slug,
          summary,
          feature_image_url,
          feature_image_focal_point,
          published_date,
          status,
          subcategories,
          tags
        `)
        .eq('tenant_id', tenant.id)
        .eq('status', 'published')
        .lte('published_date', now)
        .order('published_date', { ascending: false });
      news = retry.data;
      error = retry.error;
    }

    if (error) {
      console.error('[Public News] Query error:', error);
      return res.status(500).json({ error: 'Failed to fetch news' });
    }

    const visibleNews = (news || []).filter((item) => isNewsPostPubliclyVisible(item, nowDate));
    res.json(visibleNews);
  } catch (error) {
    console.error('[Public News] Error:', error);
    res.status(500).json({ error: 'Failed to fetch news' });
  }
}

import { supabase } from '../../_lib/database.js';
import { cachedRead } from '../../_lib/shortTtlCache.js';

const DEFAULT_PLATFORM_BRANDING = {
  platformBrandingText: 'Powered by isaasi',
  platformBrandingUrl: 'https://isaasi.co.uk'
};

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  try {
    const data = await cachedRead('platform_preferences:platform_defaults', async () => {
      const { data: row, error } = await supabase
        .from('platform_preferences')
        .select('value')
        .eq('key', 'platform_defaults')
        .maybeSingle();
      if (error) throw error;
      return row || null;
    }, { ttlMs: 60_000 });

    if (!data) {
      return res.json(DEFAULT_PLATFORM_BRANDING);
    }

    const defaults = data.value ?? DEFAULT_PLATFORM_BRANDING;
    res.json({
      ...DEFAULT_PLATFORM_BRANDING,
      ...defaults
    });
  } catch (error) {
    console.error('[Public] Platform defaults error:', error);
    res.json(DEFAULT_PLATFORM_BRANDING);
  }
}

import { supabase } from '../../_lib/database.js';
import { cachedRead } from '../../_lib/shortTtlCache.js';

const DEFAULT_PERSONA = {
  name: 'Dougal',
  avatarUrl: '',
  description: ''
};

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.json(DEFAULT_PERSONA);
  }

  try {
    const data = await cachedRead('platform_preferences:ai_help_persona', async () => {
      const { data: row, error } = await supabase
        .from('platform_preferences')
        .select('value')
        .eq('key', 'ai_help_persona')
        .maybeSingle();
      if (error) throw error;
      return row || null;
    }, { ttlMs: 60_000 });

    if (!data || !data.value) {
      return res.json(DEFAULT_PERSONA);
    }

    return res.json({
      ...DEFAULT_PERSONA,
      ...data.value
    });
  } catch (err) {
    console.error('[Public] AI help persona error:', err);
    return res.json(DEFAULT_PERSONA);
  }
}

/**
 * Indexes the content of newly created self-serve workspaces within minutes of
 * setup, so their AI assistant has something to answer from. Only queued work is
 * processed; established workspaces stay with reindex-member-content.
 */
import { supabase } from '../_lib/database.js';
import { getDefaultOpenAIClient, processDueMemberContentReindexJobs } from '../_lib/memberContentIndexer.js';

export const NEW_WORKSPACE_DAYS = 30;
const MAX_JOBS = 40;
const MAX_EMBEDDING_CHUNKS = 60;
const RUN_BUDGET_MS = 40_000;

export function createIndexNewWorkspacesHandler({
  db = supabase,
  getOpenAIClient = getDefaultOpenAIClient,
  processJobs = processDueMemberContentReindexJobs,
} = {}) {
  return async function handler(req, res) {
    const secret = process.env.CRON_SECRET;
    if (!secret) return res.status(503).json({ error: 'Cron secret not configured' });
    if (req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });
    const openai = getOpenAIClient();
    if (!db || !openai) return res.status(503).json({ error: 'Indexing is not configured' });
    try {
      const since = new Date(Date.now() - NEW_WORKSPACE_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await db.from('tenant').select('id')
        .gte('created_at', since)
        .not('onboarding_data->getting_started->>enabled_at', 'is', null);
      if (error) throw error;
      if (!data?.length) return res.status(200).json({ workspaces: 0, processed: 0 });
      const result = await processJobs({
        supabase: db,
        openai,
        tenantIds: data.map((tenant) => tenant.id),
        limit: MAX_JOBS,
        embeddingBudget: { maxEmbeddingChunks: MAX_EMBEDDING_CHUNKS },
        deadlineMs: Date.now() + RUN_BUDGET_MS,
      });
      return res.status(200).json({
        workspaces: data.length,
        processed: result.processed,
        errors: result.errors,
        deferred: result.deferred || 0,
      });
    } catch (error) {
      console.error('[cron/index-new-workspaces]', error.message);
      return res.status(500).json({ error: 'The run failed' });
    }
  };
}

export default createIndexNewWorkspacesHandler();

/**
 * Indexes the content of newly created self-serve workspaces, so their AI
 * assistant has something to answer from. Setup asks for one workspace as soon
 * as its content is copied; the scheduled run catches anything left. Only queued
 * work is processed; established workspaces stay with reindex-member-content.
 */
import { supabase } from '../_lib/database.js';
import { getDefaultOpenAIClient, processDueMemberContentReindexJobs } from '../_lib/memberContentIndexer.js';

export const NEW_WORKSPACE_DAYS = 30;
const MAX_JOBS = 40;
const MAX_EMBEDDING_CHUNKS = 100;
const CONCURRENCY = 4;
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
      // Setup names its workspace; the schedule looks at every recent one.
      const requested = typeof req.body?.tenantId === 'string' ? req.body.tenantId : null;
      let tenantIds = requested ? [requested] : null;
      if (!requested) {
        const since = new Date(Date.now() - NEW_WORKSPACE_DAYS * 24 * 60 * 60 * 1000).toISOString();
        const { data, error } = await db.from('tenant').select('id')
          .gte('created_at', since)
          .not('onboarding_data->getting_started->>enabled_at', 'is', null);
        if (error) throw error;
        tenantIds = (data || []).map((tenant) => tenant.id);
      }
      const totals = { workspaces: tenantIds.length, processed: 0, errors: 0, deferred: 0 };
      if (!tenantIds.length) return res.status(200).json(totals);
      const embeddingBudget = { maxEmbeddingChunks: MAX_EMBEDDING_CHUNKS };
      const deadlineMs = Date.now() + RUN_BUDGET_MS;
      let result;
      do {
        result = await processJobs({
          supabase: db,
          openai,
          tenantIds,
          limit: MAX_JOBS,
          concurrency: CONCURRENCY,
          embeddingBudget,
          deadlineMs,
        });
        totals.processed += result.processed;
        totals.errors += result.errors;
        totals.deferred += result.deferred || 0;
        // A workspace can have more queued than one batch holds.
      } while (requested && result.processed > 0 && !result.stopReason && Date.now() < deadlineMs);
      return res.status(200).json(totals);
    } catch (error) {
      console.error('[cron/index-new-workspaces]', error.message);
      return res.status(500).json({ error: 'The run failed' });
    }
  };
}

export default createIndexNewWorkspacesHandler();

/**
 * Platform-owner management of the Industry Content Library.
 * GET                              -> industries with counts
 * GET ?industry=id                 -> its items, files and packages
 * GET ?industry=id&view=preflight  -> unresolved references (&plan=code)
 * GET ?industry=id&view=audit      -> recent changes
 * GET ?industry=id&view=jobs       -> recent AI generation runs
 * GET ?industry=id&view=provision&plan=code -> what a new workspace would receive
 * POST { action, ... }             -> see ACTIONS, GENERATION_ACTIONS and PROVISION_ACTIONS
 */
import { supabase } from '../../_lib/database.js';
import { getSessionPlatformOwner } from '../../_lib/platformSession.js';
import {
  ACTIONS, LibraryError, listIndustries, loadAudit, loadIndustryContent, runPreflight,
} from '../../_lib/industryLibrary.js';
import { createIndustryAi } from '../../_lib/industryAi.js';
import { GENERATION_ACTIONS, listJobs } from '../../_lib/industryGeneration.js';
import { PROVISION_ACTIONS, previewProvision } from '../../_lib/libraryPreview.js';

const ALL_ACTIONS = { ...ACTIONS, ...GENERATION_ACTIONS, ...PROVISION_ACTIONS };

export function createIndustryContentHandler({ db = supabase, getOwner = getSessionPlatformOwner, getAi = createIndustryAi } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const owner = await getOwner(req);
    if (!owner) return res.status(401).json({ error: 'Platform owner authentication required' });
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.method === 'GET') {
        const { industry, view, plan } = req.query || {};
        if (industry === undefined) return res.status(200).json({ industries: await listIndustries(db) });
        if (view === 'preflight') return res.status(200).json(await runPreflight(db, industry, plan));
        if (view === 'audit') return res.status(200).json({ entries: await loadAudit(db, industry) });
        if (view === 'provision') return res.status(200).json(await previewProvision(db, industry, plan));
        if (view === 'jobs') return res.status(200).json({ jobs: await listJobs(db, industry) });
        return res.status(200).json(await loadIndustryContent(db, industry));
      }
      const body = req.body || {};
      if (!Object.hasOwn(ALL_ACTIONS, body.action)) return res.status(400).json({ error: 'Unknown action' });
      const ai = Object.hasOwn(GENERATION_ACTIONS, body.action) ? getAi() : null;
      return res.status(200).json(await ALL_ACTIONS[body.action](db, body, owner.email, ai));
    } catch (error) {
      if (error instanceof LibraryError) return res.status(error.status).json({ error: error.message, code: error.code });
      console.error('[platform industry-content]', error.message);
      return res.status(500).json({ error: 'Could not complete the request.' });
    }
  };
}

export default createIndustryContentHandler();

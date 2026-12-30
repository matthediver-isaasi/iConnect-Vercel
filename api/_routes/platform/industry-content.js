/**
 * Platform-owner management of the Industry Content Library.
 * GET                              -> industries with counts
 * GET ?industry=id                 -> its items, files and packages
 * GET ?industry=id&view=preflight  -> unresolved references (&plan=code)
 * GET ?industry=id&view=audit      -> recent changes
 * POST { action, ... }             -> see ACTIONS
 */
import { supabase } from '../../_lib/database.js';
import { getSessionPlatformOwner } from '../../_lib/platformSession.js';
import {
  ACTIONS, LibraryError, listIndustries, loadAudit, loadIndustryContent, runPreflight,
} from '../../_lib/industryLibrary.js';

export function createIndustryContentHandler({ db = supabase, getOwner = getSessionPlatformOwner } = {}) {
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
        return res.status(200).json(await loadIndustryContent(db, industry));
      }
      const body = req.body || {};
      if (!Object.hasOwn(ACTIONS, body.action)) return res.status(400).json({ error: 'Unknown action' });
      return res.status(200).json(await ACTIONS[body.action](db, body, owner.email));
    } catch (error) {
      if (error instanceof LibraryError) return res.status(error.status).json({ error: error.message, code: error.code });
      console.error('[platform industry-content]', error.message);
      return res.status(500).json({ error: 'Could not complete the request.' });
    }
  };
}

export default createIndustryContentHandler();

#!/usr/bin/env node
/**
 * Read-only: how many contract emails the next run has due.
 * Sends nothing and writes nothing. Prints counts only (no recipient details).
 *
 *   node scripts/preview-contract-notifications.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { loadContractState, planContractNotifications, getTimeoutStartAt } from '../api/_lib/contractNotifications.js';

const url = process.env.DEST_SUPABASE_URL || process.env.SUPABASE_URL;
const key = process.env.DEST_SUPABASE_KEY || process.env.SUPABASE_SERVICE_KEY;
const readOnlyFetch = (input, init = {}) => {
  if (!['GET', 'HEAD'].includes(init.method || 'GET')) throw new Error('Preview is read-only');
  return fetch(input, init);
};
const db = createClient(url, key, { auth: { persistSession: false }, global: { fetch: readOnlyFetch } });

const now = new Date();
const state = await loadContractState(db);
const timeoutStartAt = await getTimeoutStartAt(db, now, { record: false });
const scenarios = {
  'Next run (as configured)': { timeoutStartAt },
  'For comparison, whole backlog': {},
};

console.log(`Contracts not yet complete: ${state.instances.length} (as of ${now.toISOString()})`);
for (const [label, options] of Object.entries(scenarios)) {
  const { reminders, timeouts } = planContractNotifications({ ...state, now, ...options });
  const byForm = {};
  for (const item of reminders) {
    const name = `reminder: ${item.instance.form.name}`;
    byForm[name] = (byForm[name] || 0) + 1;
  }
  for (const item of timeouts) {
    const name = `timeout: ${item.instance.form.name}`;
    byForm[name] = (byForm[name] || 0) + 1;
  }
  console.log(`\n${label}: ${reminders.length} reminders, ${timeouts.length} timeout notices`, byForm);
}

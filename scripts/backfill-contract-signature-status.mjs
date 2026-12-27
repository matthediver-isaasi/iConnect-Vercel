#!/usr/bin/env node
/**
 * Corrects contracts that still read as unsigned although a completing
 * submission is linked to them. Sends nothing. Prints counts only.
 *
 *   node scripts/backfill-contract-signature-status.mjs           # preview
 *   node scripts/backfill-contract-signature-status.mjs --apply   # owner approval required
 *
 * --apply first saves the previous status and signers to .local/backups/.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { completesContract, markSigner, signerEmailOf, SIGNED_STATUS } from '../api/_lib/contractSigning.js';

/** The change one contract needs, or null. Signatures are dated when submitted. */
export function planCorrection(instance, form, submissions) {
  let signers = instance.signers || [];
  let changed = false;
  const ordered = [...submissions].sort((a, b) => new Date(a.created_date) - new Date(b.created_date));
  for (const sub of ordered) {
    if (sub.form_id !== instance.form_id || sub.tenant_id !== instance.tenant_id) continue;
    if (!completesContract(form, sub.submission_data)) continue;
    const next = markSigner(signers, {
      email: signerEmailOf(sub.submission_data) || String(sub.submitted_by_email || '').toLowerCase(),
      submissionId: sub.id,
      signedAt: new Date(sub.created_date).toISOString(),
    });
    if (!next) continue;
    // An administrator's demotion outranks anything submitted before it.
    const demoted = next.some((s, i) => s !== signers[i] && s.demoted_at
      && new Date(s.demoted_at) >= new Date(sub.created_date));
    if (demoted) continue;
    signers = next;
    changed = true;
  }
  return changed ? { signers, status: SIGNED_STATUS } : null;
}

async function readAll(buildQuery) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await buildQuery().order('id').range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function readIn(db, table, columns, column, values) {
  const rows = [];
  for (let i = 0; i < values.length; i += 100) {
    rows.push(...await readAll(() => db.from(table).select(columns).in(column, values.slice(i, i + 100))));
  }
  return rows;
}

async function main(apply) {
  const url = process.env.DEST_SUPABASE_URL;
  const key = process.env.DEST_SUPABASE_KEY;
  if (!url || !key) throw new Error('DEST_SUPABASE_URL and DEST_SUPABASE_KEY are required');
  const guardedFetch = (input, init = {}) => {
    if (!apply && !['GET', 'HEAD'].includes(init.method || 'GET')) throw new Error('Preview is read-only');
    return fetch(input, init);
  };
  const db = createClient(url, key, { auth: { persistSession: false }, global: { fetch: guardedFetch } });

  const instances = await readAll(() => db.from('contract_instance')
    .select('id, tenant_id, form_id, signers, status, updated_at')
    .in('status', ['out_for_signing', 'pending', 'expired']));
  const forms = await readIn(db, 'form', 'id, name, fields', 'id', [...new Set(instances.map(i => i.form_id))]);
  const submissions = await readIn(db, 'form_submission',
    'id, tenant_id, form_id, contract_instance_id, submission_data, submitted_by_email, created_date',
    'contract_instance_id', instances.map(i => i.id));
  const formById = new Map(forms.map(f => [f.id, f]));

  const corrections = [];
  const skipped = {};
  const counts = {};
  for (const instance of instances) {
    const linked = submissions.filter(s => s.contract_instance_id === instance.id);
    if (!linked.length) continue;
    const form = formById.get(instance.form_id);
    const change = form && planCorrection(instance, form, linked);
    const bucket = change ? counts : skipped;
    const name = form?.name || 'Unknown form';
    bucket[name] = (bucket[name] || 0) + 1;
    if (change) corrections.push({ instance, change });
  }

  console.log(`Unsigned-looking contracts: ${instances.length}`);
  console.log(`Would be marked signed: ${corrections.length}`, counts);
  console.log('Have a submission but left unchanged (check by hand):', skipped);
  if (!apply) return;

  mkdirSync('.local/backups', { recursive: true });
  const backup = `.local/backups/contract-status-${Date.now()}.json`;
  writeFileSync(backup, JSON.stringify(corrections.map(c => c.instance)), { mode: 0o600 });

  let updated = 0;
  for (const { instance, change } of corrections) {
    // Skip a contract that changed since it was read.
    let query = db.from('contract_instance')
      .update({ ...change, updated_at: new Date().toISOString() })
      .eq('id', instance.id)
      .eq('tenant_id', instance.tenant_id)
      .eq('status', instance.status);
    query = instance.updated_at ? query.eq('updated_at', instance.updated_at) : query.is('updated_at', null);
    const { data, error } = await query.select('id');
    if (error) throw error;
    updated += data.length;
  }
  console.log(`Updated ${updated} of ${corrections.length}. Previous values: ${backup}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  await main(process.argv.includes('--apply'));
}

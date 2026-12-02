// One-off, owner-approved (2026-12-02) BNMS form configuration fix.
// The two "… join for existing member" forms had a rule that wrote
// prefill core.name into "Organisation for submission". With
// prefill_source=member the value is always undefined, so the rule kept
// blanking the hospital name copied by the display-name rule, blocking
// submission and membership payment. This removes only that rule.
// Default is a dry run; pass --apply to write. Backups go to generated-artifacts/.
import { createClient } from '@supabase/supabase-js';
import { mkdirSync, writeFileSync } from 'node:fs';

const EXPECTED_PROJECT = 'lvmzliemqnieeoruhkik';
const TENANT_ID = 'ff2df806-b321-4254-b651-3af11fccf1db';
const FORM_IDS = ['edd2ac75-e9aa-46e1-a971-82859fe96af5', '518d4626-1c5c-4dff-85e3-0e9743b01563'];
const RULE_ID = 'rule_1788943469375';
const ACTION_ID = 'action_1788943485451';
const apply = process.argv.includes('--apply');

const url = process.env.DEST_SUPABASE_URL;
const key = process.env.DEST_SUPABASE_KEY;
if (!url || !key) throw new Error('DEST credentials missing');
if (!new URL(url).hostname.startsWith(`${EXPECTED_PROJECT}.`)) throw new Error('DEST URL is not the pinned project');
const db = createClient(url, key, { auth: { persistSession: false } });

mkdirSync('generated-artifacts', { recursive: true });
for (const formId of FORM_IDS) {
  const { data: form, error } = await db.from('form').select('id, tenant_id, name, visibility_rules')
    .eq('id', formId).eq('tenant_id', TENANT_ID).single();
  if (error || !form) throw new Error(`Form ${formId} unavailable: ${error?.message}`);
  const rules = form.visibility_rules || [];
  const matches = rules.filter(rule => rule?.id === RULE_ID);
  if (matches.length === 0) { console.log(`${form.name}: rule already absent, nothing to do`); continue; }
  const [rule] = matches;
  const actions = rule.actions || [];
  if (matches.length !== 1 || actions.length !== 1 || actions[0].id !== ACTION_ID
    || actions[0].set_value_source !== 'prefill' || actions[0].set_value_prefill_field !== 'core.name'
    || actions[0].target_field_id !== 'field_1788942958189') {
    throw new Error(`${form.name}: rule shape differs from the reviewed one; refusing`);
  }
  const next = rules.filter(r => r?.id !== RULE_ID);
  if (next.length !== rules.length - 1) throw new Error('unexpected removal count');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  writeFileSync(`generated-artifacts/bnms-form-${formId}-visibility-rules-before-${stamp}.json`, JSON.stringify(rules, null, 2));
  console.log(`${form.name}: ${rules.length} rules -> ${next.length} (removing ${RULE_ID})`);
  if (!apply) continue;
  const { data: updated, error: updateError } = await db.from('form').update({ visibility_rules: next })
    .eq('id', formId).eq('tenant_id', TENANT_ID).select('id, visibility_rules').single();
  if (updateError || !updated) throw new Error(`${form.name}: update failed: ${updateError?.message}`);
  if (updated.visibility_rules.some(r => r?.id === RULE_ID) || updated.visibility_rules.length !== next.length) {
    throw new Error(`${form.name}: post-update verification failed`);
  }
  console.log(`${form.name}: applied and verified`);
}
console.log(apply ? 'Done (applied).' : 'Dry run only. Re-run with --apply to write.');

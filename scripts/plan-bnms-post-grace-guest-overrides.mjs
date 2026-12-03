#!/usr/bin/env node
// BNMS post-grace CPD Guest overrides: dry run, apply-SQL emission and
// read-only verification. Every mode is read-only against DEST; the only
// writes this script performs are private, git-ignored files.
//
//   node scripts/plan-bnms-post-grace-guest-overrides.mjs
//       Dry run. Simulates the real expiry sweep for each candidate (scoped to
//       that member, at today or at their grace end) with the proposed override
//       in memory, and writes the member-by-member list for owner sign-off.
//   node scripts/plan-bnms-post-grace-guest-overrides.mjs --emit-apply-sql --plan-sha256=<hash>
//       After owner approval: writes a guarded SQL block (and a rehearsal copy
//       ending in RAISE) that inserts exactly the approved overrides.
//   node scripts/plan-bnms-post-grace-guest-overrides.mjs --verify --plan-sha256=<hash>
//       After the next expiry run: checks approved members' roles and journals,
//       and lists any other BNMS role change since the plan snapshot.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { processTenantAnnualExpirySweep } from '../api/_lib/annualMembershipExpiryEnforcement.js';
import { isAnnualNonRecurring, addDays } from '../api/_lib/annualRenewalPolicy.js';
import { isAttestedExpiryOnlyHistory } from '../api/_lib/expiryOnlyRenewalPolicy.js';
import { POST_GRACE_ROLE_OVERRIDE_TABLE, BNMS_TENANT_ID, BNMS_CPD_GUEST_ROLE_ID }
  from '../api/_lib/postGraceRoleOverride.js';

export const PROJECT = 'lvmzliemqnieeoruhkik';
const DIR = 'private/bnms-post-grace-audit';
const PLAN = `${DIR}/post-grace-guest-plan.json`;
const MUTATING = new Set(['insert', 'update', 'upsert', 'delete']);

const day = value => (value instanceof Date ? value : new Date(`${value}T00:00:00Z`)).toISOString().slice(0, 10);

// Minimal in-memory PostgREST-style builder for the simulated tables.
export function memoryTable(rows) {
  return () => {
    const filters = [];
    let limit = Infinity;
    const chain = {
      select() { return chain; },
      eq(key, value) { filters.push(row => row[key] === value); return chain; },
      in(key, values) { filters.push(row => values.includes(row[key])); return chain; },
      gt(key, value) { filters.push(row => row[key] > value); return chain; },
      order() { return chain; },
      limit(value) { limit = value; return chain; },
      run(single) {
        const data = rows.filter(row => filters.every(f => f(row)))
          .sort((a, b) => String(a.id).localeCompare(String(b.id))).slice(0, limit).map(r => structuredClone(r));
        return { data: single ? data[0] || null : data, error: null };
      },
      maybeSingle() { return Promise.resolve(chain.run(true)); },
      then(resolve, reject) { return Promise.resolve(chain.run(false)).then(resolve, reject); },
    };
    return chain;
  };
}

// Real DEST reads; any write or RPC through the simulation client throws.
export function readOnlySimulationClient(real, { overrides, journal }) {
  const memory = { [POST_GRACE_ROLE_OVERRIDE_TABLE]: memoryTable(overrides), membership_expiry_action: memoryTable(journal) };
  const guardBuilder = builder => {
    const proxy = new Proxy(builder, { get(target, prop) {
      if (MUTATING.has(prop)) throw new Error(`Dry run attempted ${String(prop)}`);
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (prop === 'then') return value.bind(target);
      return (...args) => {
        const result = value.apply(target, args);
        if (result === target) return proxy;
        return result && typeof result === 'object' && !(result instanceof Promise)
          && typeof result.then === 'function' ? guardBuilder(result) : result;
      };
    } });
    return proxy;
  };
  return {
    from(table) { return memory[table] ? memory[table]() : guardBuilder(real.from(table)); },
    rpc() { throw new Error('Dry run attempted an RPC'); },
  };
}

export function recordingEffects({ journal, recorded, tenantId }) {
  return { async perform(operation) {
    recorded.push(structuredClone({ type: operation.type, payload: operation.payload }));
    const p = operation.payload;
    if (operation.type === 'owner.expiry_insert' && p.table === 'membership_expiry_action') {
      journal.push({ id: `simulated-${journal.length}`, ...structuredClone(p.values) });
    }
    if (operation.type === 'owner.expiry_update' && p.table === 'membership_expiry_action') {
      const id = p.filters.find(([, key]) => key === 'id')?.[2];
      const row = journal.find(r => r.id === id && r.tenant_id === tenantId);
      if (row) Object.assign(row, p.values);
    }
    if (operation.type === 'owner.expiry_sessions') return { success: true };
    return { data: null, error: null };
  } };
}

function connectRest() {
  if (process.env.DEST_SUPABASE_URL !== `https://${PROJECT}.supabase.co`) throw new Error('Destination REST pin failed');
  if (!process.env.DEST_SUPABASE_KEY) throw new Error('DEST_SUPABASE_KEY is required');
  return createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
}

async function all(makeQuery) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await makeQuery().order('id', { ascending: true }).range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

// Mirrors the guard trigger so the dry run and the database agree.
export function graceEndFor(history, source) {
  const grace = Number(source.renewal_grace_days);
  if (!Number.isInteger(grace)) return null;
  const rolling = history.term_key || history.commitment_snapshot?.start_mode === 'immediate'
    || history.commitment_snapshot?.config?.start_mode === 'immediate';
  const anchor = rolling ? history.membership_renewal_date : history.term_end_date;
  return anchor ? day(addDays(anchor, grace)) : null;
}

export function classifyCandidates({ histories, assignments, today }) {
  const byHistory = new Map(assignments.map(a => [a.history_id, a]));
  const candidates = [];
  for (const h of histories) {
    if (h.tenant_id !== BNMS_TENANT_ID || h.expiry_enforced_at || ['cancelled', 'void', 'scheduled'].includes(h.status)
        || h.payment_status === 'unverified' || !isAnnualNonRecurring(h)) continue;
    const snapshot = h.commitment_snapshot?.config;
    const assignment = byHistory.get(h.id);
    if (snapshot && snapshot.renewal_change_role === false && !assignment) {
      const source = Object.fromEntries(['renewal_open_days', 'renewal_grace_days', 'renewal_disable_login',
        'renewal_change_role', 'renewal_fallback_role_id'].map(key => [key, snapshot[key] ?? null]));
      const graceEnd = graceEndFor(h, source);
      if (h.term_key && h.membership_renewal_date !== day(addDays(h.term_end_date, 1))) continue;
      // Reconstructed scope is limited to terms already past grace.
      if (graceEnd && graceEnd < today) candidates.push({ basis: 'reconstructed_snapshot', history: h, source, graceEnd });
    } else if (assignment && assignment.policy_snapshot?.renewal_change_role === false
        && isAttestedExpiryOnlyHistory(h, BNMS_TENANT_ID)) {
      candidates.push({ basis: 'expiry_only_assignment', history: h, source: assignment.policy_snapshot,
        graceEnd: graceEndFor(h, assignment.policy_snapshot) });
    }
  }
  return candidates;
}

function outcomeFor(candidate, simulation, member, roles) {
  const action = simulation.journal.find(a => a.history_id === candidate.history.id);
  const historyMark = simulation.recorded.find(r => r.type === 'owner.expiry_update'
    && r.payload.table === 'member_membership_history' && r.payload.filters.some(([, k, v]) => k === 'id' && v === candidate.history.id));
  const roleName = id => roles.get(id)?.name || (id ? `Unknown role ${id}` : 'No role');
  if (action) {
    const moves = action.assigned_role_id === BNMS_CPD_GUEST_ROLE_ID && action.previous_role_id !== BNMS_CPD_GUEST_ROLE_ID;
    return { outcome: moves ? 'Moves to CPD Guest' : action.assigned_role_id === BNMS_CPD_GUEST_ROLE_ID
      ? 'Already CPD Guest (no role change)' : 'No role change',
    target_role: action.assigned_role_id ? roleName(action.assigned_role_id) : 'Unchanged',
    login_disabled_by_run: action.login_disabled ? 'Yes' : member.login_enabled === false ? 'No (already disabled)' : 'No (policy keeps login)',
    override_used: action.details?.post_grace_role_override ? 'Yes' : 'No' };
  }
  if (historyMark?.payload.values.annual_renewal_state === 'renewed') {
    return { outcome: 'Protected: renewed', target_role: 'Unchanged', login_disabled_by_run: 'No', override_used: 'No' };
  }
  const reason = simulation.skips.filter(Boolean).at(-1) || 'No expiry outcome';
  return { outcome: /protected/i.test(reason) ? 'Protected: paused, administrator or organisation membership'
    : `Not processed: ${reason}`, target_role: 'Unchanged', login_disabled_by_run: 'No', override_used: 'No' };
}

async function simulate(real, candidate, override, now) {
  const journal = [];
  const recorded = [];
  const skips = [];
  const client = readOnlySimulationClient(real, { overrides: [override], journal });
  await processTenantAnnualExpirySweep(client, BNMS_TENANT_ID, null, now, {
    owner: { member_id: candidate.history.member_id, organization_id: null },
    effects: recordingEffects({ journal, recorded, tenantId: BNMS_TENANT_ID }),
    trace: event => { if (event.status === 'skipped' || event.status === 'blocked') skips.push(event.reason); },
  });
  return { journal, recorded, skips };
}

const csvCell = v => `"${String(v ?? '').replaceAll('"', '""')}"`;

async function dryRun() {
  const real = connectRest();
  const now = new Date();
  const today = day(now);
  const [tenant] = await all(() => real.from('tenant').select('id, slug').eq('id', BNMS_TENANT_ID));
  if (tenant?.slug !== 'bnms') throw new Error('BNMS tenant pin failed');
  const roles = new Map((await all(() => real.from('role').select('id, name, is_admin, is_tenant_admin')
    .eq('tenant_id', BNMS_TENANT_ID))).map(r => [r.id, r]));
  const guest = roles.get(BNMS_CPD_GUEST_ROLE_ID);
  if (guest?.name !== 'CPD Guest' || guest.is_admin || guest.is_tenant_admin) throw new Error('CPD Guest role pin failed');
  const histories = await all(() => real.from('member_membership_history').select('*')
    .eq('tenant_id', BNMS_TENANT_ID).is('expiry_enforced_at', null));
  const assignments = await all(() => real.from('membership_expiry_policy_assignment').select('*').eq('tenant_id', BNMS_TENANT_ID));
  const existingOverrides = await real.from(POST_GRACE_ROLE_OVERRIDE_TABLE).select('id').limit(1);
  const members = new Map((await all(() => real.from('member')
    .select('id, first_name, last_name, email, role_id, login_enabled, membership_paused, organization_id')
    .eq('tenant_id', BNMS_TENANT_ID))).map(m => [m.id, m]));
  const candidates = classifyCandidates({ histories, assignments, today })
    .sort((a, b) => a.graceEnd.localeCompare(b.graceEnd) || a.history.id.localeCompare(b.history.id));

  const rows = [];
  const overrides = [];
  for (const candidate of candidates) {
    const h = candidate.history;
    const member = members.get(h.member_id);
    if (!member) throw new Error(`Member missing for history ${h.id}`);
    const override = { id: `proposed-${h.id}`, tenant_id: BNMS_TENANT_ID, history_type: 'member',
      history_id: h.id, member_id: h.member_id, term_end_date: h.term_end_date, grace_end_date: candidate.graceEnd,
      basis: candidate.basis, source_policy: candidate.source, target_role_id: BNMS_CPD_GUEST_ROLE_ID,
      effective_from: today, approval_source: 'operator', approval_reference: 'Dry run (not approved)' };
    const pastGrace = candidate.graceEnd < today;
    const at = pastGrace ? now : new Date(`${day(addDays(candidate.graceEnd, 1))}T12:00:00Z`);
    const simulation = await simulate(real, candidate, override, at);
    const result = outcomeFor(candidate, simulation, member, roles);
    overrides.push(Object.fromEntries(Object.entries(override).filter(([k]) => !['id', 'approval_reference'].includes(k) && k !== 'effective_from')));
    rows.push({
      name: `${member.first_name || ''} ${member.last_name || ''}`.trim() || 'Unnamed member', email: member.email || '',
      member_id: member.id, group: candidate.basis === 'reconstructed_snapshot' ? 'Reconstructed term (past grace)' : 'Imported expiry-only term',
      history_id: h.id, membership_expiry: h.term_end_date, grace_end: candidate.graceEnd,
      when: pastGrace ? 'Next expiry run after approval' : `On the run after ${candidate.graceEnd}`,
      current_role: roles.get(member.role_id)?.name || 'No role', target_role: result.target_role,
      login_currently_enabled: member.login_enabled === false ? 'No' : 'Yes',
      login_disabled_by_run: result.login_disabled_by_run, projected_outcome: result.outcome,
      snapshot_setting: `change_role=${candidate.source.renewal_change_role}, disable_login=${candidate.source.renewal_disable_login}, grace_days=${candidate.source.renewal_grace_days}`,
    });
  }
  const roleSnapshot = Object.fromEntries([...members.values()].map(m => [m.id, m.role_id]).sort());
  const counts = {
    total: rows.length,
    reconstructedPastGrace: rows.filter(r => r.group.startsWith('Reconstructed')).length,
    expiryOnly: rows.filter(r => r.group.startsWith('Imported')).length,
    movesToCpdGuest: rows.filter(r => r.projected_outcome === 'Moves to CPD Guest').length,
    alreadyCpdGuest: rows.filter(r => r.projected_outcome.startsWith('Already')).length,
    protected: rows.filter(r => r.projected_outcome.startsWith('Protected')).length,
    notProcessed: rows.filter(r => r.projected_outcome.startsWith('Not processed')).length,
  };
  const plan = { project: PROJECT, tenant: tenant.slug, planDate: today, generatedAt: now.toISOString(),
    overrideTablePresent: !existingOverrides.error, counts, overrides, rows, roleSnapshot, writes: 0 };
  const body = JSON.stringify(plan, null, 2);
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(PLAN, body, { mode: 0o600 });
  const columns = Object.keys(rows[0] || { name: '' });
  fs.writeFileSync(`${DIR}/post-grace-guest-plan.csv`,
    [columns.map(csvCell).join(','), ...rows.map(r => columns.map(k => csvCell(r[k])).join(','))].join('\r\n'), { mode: 0o600 });
  console.log(JSON.stringify({ dryRun: true, writes: 0, planDate: today, counts, sha256, files: [PLAN, `${DIR}/post-grace-guest-plan.csv`] }, null, 2));
}

function loadApprovedPlan(args) {
  const hash = args.find(a => a.startsWith('--plan-sha256='))?.split('=')[1];
  const body = fs.readFileSync(PLAN);
  const actual = crypto.createHash('sha256').update(body).digest('hex');
  if (!hash || hash !== actual) throw new Error('Approved plan hash does not match the private plan file');
  return { plan: JSON.parse(body), sha256: actual };
}

const sqlText = value => `'${String(value).replaceAll("'", "''")}'`;

// Emits a single guarded DO block for the documented destination-only path.
// effective_from is the application date; approval_reference names the plan.
export function buildApplySql(plan, sha256, { rehearsal = false } = {}) {
  const reference = `BNMS owner-approved post-grace CPD Guest move; dry-run plan ${plan.planDate} sha256 ${sha256}`;
  const values = plan.overrides.map(o => `(${[o.history_id, o.member_id].map(v => `${sqlText(v)}::uuid`).join(',')},`
    + `${sqlText(o.term_end_date)}::date,${sqlText(o.grace_end_date)}::date,${sqlText(o.basis)},`
    + `${sqlText(JSON.stringify(o.source_policy))}::jsonb)`).join(',\n    ');
  return `DO $apply$
DECLARE inserted integer; foreign_count integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('bnms_post_grace_role_override_apply'));
  SET LOCAL lock_timeout = '10s';
  IF (SELECT slug FROM public.tenant WHERE id = ${sqlText(BNMS_TENANT_ID)}::uuid) IS DISTINCT FROM 'bnms'
    THEN RAISE EXCEPTION 'Tenant pin failed'; END IF;
  IF to_regclass('public.${POST_GRACE_ROLE_OVERRIDE_TABLE}') IS NULL
    THEN RAISE EXCEPTION 'Override migration is not installed'; END IF;
  IF EXISTS (SELECT FROM public.${POST_GRACE_ROLE_OVERRIDE_TABLE})
    THEN RAISE EXCEPTION 'Overrides already exist; refusing to replay'; END IF;
  SELECT count(*) INTO foreign_count FROM public.membership_expiry_action WHERE tenant_id <> ${sqlText(BNMS_TENANT_ID)}::uuid;
  INSERT INTO public.${POST_GRACE_ROLE_OVERRIDE_TABLE}
    (tenant_id, history_type, history_id, member_id, term_end_date, grace_end_date, basis, source_policy,
     target_role_id, effective_from, approval_source, approval_reference)
  SELECT ${sqlText(BNMS_TENANT_ID)}::uuid, 'member', v.history_id, v.member_id, v.term_end_date, v.grace_end_date,
    v.basis, v.source_policy, ${sqlText(BNMS_CPD_GUEST_ROLE_ID)}::uuid, (now() AT TIME ZONE 'UTC')::date,
    'operator', ${sqlText(reference)}
  FROM (VALUES
    ${values}
  ) AS v(history_id, member_id, term_end_date, grace_end_date, basis, source_policy);
  GET DIAGNOSTICS inserted = ROW_COUNT;
  IF inserted <> ${plan.overrides.length} THEN RAISE EXCEPTION 'Expected ${plan.overrides.length} overrides, inserted %', inserted; END IF;
  IF (SELECT count(*) FROM public.${POST_GRACE_ROLE_OVERRIDE_TABLE}) <> ${plan.overrides.length}
    THEN RAISE EXCEPTION 'Override row count mismatch'; END IF;
  IF (SELECT count(*) FROM public.membership_expiry_action WHERE tenant_id <> ${sqlText(BNMS_TENANT_ID)}::uuid) <> foreign_count
    THEN RAISE EXCEPTION 'Unexpected foreign expiry journal change'; END IF;
${rehearsal ? "  RAISE EXCEPTION 'REHEARSAL OK: % overrides validated and rolled back', inserted;\n" : ''}END $apply$;
`;
}

async function emitApplySql(args) {
  const { plan, sha256 } = loadApprovedPlan(args);
  if (!plan.overrides.length) throw new Error('Approved plan has no overrides');
  fs.writeFileSync(`${DIR}/apply-overrides.sql`, buildApplySql(plan, sha256), { mode: 0o600 });
  fs.writeFileSync(`${DIR}/apply-overrides.rehearsal.sql`, buildApplySql(plan, sha256, { rehearsal: true }), { mode: 0o600 });
  console.log(JSON.stringify({ overrides: plan.overrides.length, sha256,
    files: [`${DIR}/apply-overrides.rehearsal.sql`, `${DIR}/apply-overrides.sql`] }));
}

async function verify(args) {
  const { plan } = loadApprovedPlan(args);
  const real = connectRest();
  const today = day(new Date());
  const members = new Map((await all(() => real.from('member').select('id, role_id, login_enabled')
    .eq('tenant_id', BNMS_TENANT_ID))).map(m => [m.id, m]));
  const actions = await all(() => real.from('membership_expiry_action').select('*').eq('tenant_id', BNMS_TENANT_ID));
  const approved = new Map(plan.overrides.map(o => [o.member_id, o]));
  const results = plan.overrides.map(o => {
    const action = actions.find(a => a.history_id === o.history_id);
    const due = o.grace_end_date < today;
    return { member_id: o.member_id, history_id: o.history_id, grace_end: o.grace_end_date, due,
      action_state: action?.action_state || null, override_recorded: !!action?.details?.post_grace_role_override,
      role_is_cpd_guest: members.get(o.member_id)?.role_id === BNMS_CPD_GUEST_ROLE_ID };
  });
  const otherRoleChanges = Object.entries(plan.roleSnapshot)
    .filter(([id, role]) => !approved.has(id) && members.has(id) && members.get(id).role_id !== role)
    .map(([id, role]) => ({ member_id: id, before: role, after: members.get(id).role_id,
      explainedByExpiryJournal: actions.some(a => a.member_id === id && a.assigned_role_id === members.get(id).role_id) }));
  const summary = { verifiedAt: new Date().toISOString(), due: results.filter(r => r.due).length,
    dueCompletedOnCpdGuest: results.filter(r => r.due && r.action_state === 'completed' && r.role_is_cpd_guest).length,
    dueOutstanding: results.filter(r => r.due && !(r.action_state === 'completed' && r.role_is_cpd_guest)),
    notYetDue: results.filter(r => !r.due).length, otherRoleChanges, writes: 0 };
  fs.writeFileSync(`${DIR}/verify-${today}.json`, JSON.stringify({ summary, results }, null, 2), { mode: 0o600 });
  console.log(JSON.stringify(summary, null, 2));
}

export async function main(args = process.argv.slice(2)) {
  const known = arg => ['--emit-apply-sql', '--verify'].includes(arg) || /^--plan-sha256=[a-f0-9]{64}$/.test(arg);
  if (args.some(arg => !known(arg))) throw new Error('Supported: [--emit-apply-sql|--verify] --plan-sha256=<hash>');
  if (args.includes('--emit-apply-sql')) return emitApplySql(args);
  if (args.includes('--verify')) return verify(args);
  return dryRun();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}

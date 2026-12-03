import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { buildApplySql } from '../../scripts/plan-bnms-post-grace-guest-overrides.mjs';

const BNMS = 'ff2df806-b321-4254-b651-3af11fccf1db';
const GUEST = 'b640bd84-3d84-4cde-9f27-c3e80edb762f';
const FORMER = 'd536896d-b43a-4377-89ef-6c95f1496358';
const OTHER = '00000000-0000-4000-8000-000000000099';
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const CONFIG = uuid(1), M1 = uuid(2), M2 = uuid(3), RECON = uuid(10), IMPORTED = uuid(11), DONE = uuid(12);
const LOGIN_ONLY = { renewal_open_days: 90, renewal_grace_days: 90, renewal_disable_login: true,
  renewal_change_role: false, renewal_fallback_role_id: null };
const SNAPSHOT_CONFIG = { renewal_open_days: 90, renewal_grace_days: 90, renewal_disable_login: false,
  renewal_change_role: false, renewal_fallback_role_id: null, start_mode: 'immediate' };
const SOURCE = { renewal_open_days: 90, renewal_grace_days: 90, renewal_disable_login: false,
  renewal_change_role: false, renewal_fallback_role_id: null };

// Mirrors the DEST columns read by the two guards.
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE TABLE tenant(id uuid PRIMARY KEY, slug text);
  CREATE TABLE role(id uuid PRIMARY KEY, tenant_id uuid, name text, is_admin boolean, is_tenant_admin boolean);
  CREATE TABLE member(id uuid PRIMARY KEY, tenant_id uuid, role_id uuid);
  CREATE TABLE membership_tier_config(id uuid PRIMARY KEY, tenant_id uuid, name text, structure_scope_type text,
    billing_period text, is_active boolean, effective_from timestamptz, effective_to timestamptz,
    renewal_open_days int, renewal_grace_days int, renewal_disable_login boolean, renewal_change_role boolean,
    renewal_fallback_role_id uuid);
  CREATE TABLE member_membership_history(id uuid PRIMARY KEY, tenant_id uuid, member_id uuid, membership_year text,
    status text, payment_status text, payment_method text, billing_period text, currency text, tier_label text,
    config_id uuid, term_start_date date, term_end_date date, membership_renewal_date date, term_key text,
    term_duration_months int, term_anchor_date date, previous_term_id uuid, commitment_snapshot jsonb,
    billing_agreement_id uuid, expiry_enforced_at timestamptz, notes text, final_cost numeric, total_with_vat numeric);
  CREATE TABLE membership_expiry_action(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid,
    history_type text, history_id uuid, member_id uuid);
`;

test('post-grace override migration: CPD Guest variant, immutable dated overrides and guarded apply block', { timeout: 60000 }, async () => {
  const h = await createLocalPostgresHarness('bnms-post-grace-');
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });
  let started = false, db;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(SCHEMA);
    await db.query(`INSERT INTO tenant VALUES ('${BNMS}','bnms'),('${OTHER}','other');
      INSERT INTO role VALUES ('${GUEST}','${BNMS}','CPD Guest',false,false),('${FORMER}','${BNMS}','Former',false,false);
      INSERT INTO member VALUES ('${M1}','${BNMS}',null),('${M2}','${BNMS}',null);
      INSERT INTO membership_tier_config VALUES ('${CONFIG}','${BNMS}','2026-2027 Full member','member','annual',true,
        '2026-01-01','2027-12-31',90,90,true,false,null)`);
    await db.query(`INSERT INTO member_membership_history(id,tenant_id,member_id,membership_year,status,payment_status,
        payment_method,billing_period,currency,tier_label,term_end_date,notes) VALUES
      ('${IMPORTED}','${BNMS}','${M2}','2025/2026','active','paid','upfront','annual','GBP','Full','2026-09-25',
        '{"source":"bnms_non_dd_current_backfill"}')`);
    await db.query(`INSERT INTO member_membership_history(id,tenant_id,member_id,status,billing_period,term_start_date,
        term_end_date,membership_renewal_date,term_key,commitment_snapshot) VALUES
      ('${RECON}','${BNMS}','${M1}','active','annual','2025-06-01','2026-05-31','2026-06-01','k1',$1),
      ('${DONE}','${BNMS}','${M1}','active','annual','2024-06-01','2025-05-31','2025-06-01','k0',$1)`,
    [{ config: SNAPSHOT_CONFIG }]);
    await db.query(await readFile(new URL('./20261128_membership_expiry_policy_assignment.sql', import.meta.url), 'utf8'));
    const assign = snapshot => db.query(`INSERT INTO membership_expiry_policy_assignment(tenant_id,history_id,member_id,
      config_id,config_name,expiry_date,policy_snapshot,approval_source,approval_reference)
      VALUES ('${BNMS}','${IMPORTED}','${M2}','${CONFIG}','2026-2027 Full member','2026-09-25',$1,'operator','ref')`, [snapshot]);
    await db.query('BEGIN');
    await assign(LOGIN_ONLY);
    await db.query('ROLLBACK');

    await db.query(await readFile(new URL('./202612310120_bnms_post_grace_role_override.sql', import.meta.url), 'utf8'));

    // Policy variant: login-only remains valid; CPD Guest variant is BNMS-only and Guest-only.
    await db.query('BEGIN');
    await assign(LOGIN_ONLY);
    await db.query('ROLLBACK');
    await db.query(`UPDATE membership_tier_config SET renewal_change_role=true, renewal_fallback_role_id='${GUEST}'`);
    await db.query('BEGIN');
    await assign({ ...LOGIN_ONLY, renewal_change_role: true, renewal_fallback_role_id: GUEST });
    await db.query('ROLLBACK');
    await db.query(`UPDATE membership_tier_config SET renewal_fallback_role_id='${FORMER}'`);
    await assert.rejects(assign({ ...LOGIN_ONLY, renewal_change_role: true, renewal_fallback_role_id: FORMER }), /policy_snapshot_check/);
    await db.query(`UPDATE membership_tier_config SET renewal_change_role=false, renewal_fallback_role_id=null`);
    await assign(LOGIN_ONLY);

    const insert = (o = {}) => db.query(`INSERT INTO membership_post_grace_role_override(tenant_id,history_type,history_id,
        member_id,term_end_date,grace_end_date,basis,source_policy,target_role_id,effective_from,approval_source,approval_reference)
      VALUES ($1,'member',$2,$3,$4,$5,$6,$7,$8,'2026-12-04','operator','plan') RETURNING id`, [
      o.tenant ?? BNMS, o.history ?? RECON, o.member ?? M1, o.end ?? '2026-05-31', o.grace ?? '2026-08-30',
      o.basis ?? 'reconstructed_snapshot', o.source ?? SOURCE, o.target ?? GUEST]);
    const rejectsInTx = async (o, pattern) => {
      await db.query('BEGIN');
      await assert.rejects(insert(o), pattern);
      await db.query('ROLLBACK');
    };
    await rejectsInTx({ target: FORMER }, /target role unavailable|target_role_id_check/);
    await rejectsInTx({ tenant: OTHER }, /binding is invalid|tenant_id_check/);
    await rejectsInTx({ member: M2 }, /binding is invalid/);
    await rejectsInTx({ grace: '2026-08-29' }, /grace end does not match/);
    await rejectsInTx({ source: { ...SOURCE, renewal_change_role: true } }, /source policy/);
    await rejectsInTx({ basis: 'expiry_only_assignment' }, /requires the expiry-only assignment/);
    await db.query(`UPDATE member_membership_history SET expiry_enforced_at=now() WHERE id='${DONE}'`);
    await rejectsInTx({ history: DONE, end: '2025-05-31', grace: '2025-08-30' }, /binding is invalid/);
    // A history whose expiry journal already exists cannot gain an override.
    await db.query('BEGIN');
    await db.query(`INSERT INTO membership_expiry_action(tenant_id,history_type,history_id,member_id)
      VALUES ('${BNMS}','member','${RECON}','${M1}')`);
    await assert.rejects(insert({}), /already has an expiry journal/);
    await db.query('ROLLBACK');

    // Guarded apply block: the rehearsal validates then rolls back; the real block inserts exactly the plan.
    const plan = { planDate: '2026-12-03', overrides: [
      { history_id: RECON, member_id: M1, term_end_date: '2026-05-31', grace_end_date: '2026-08-30',
        basis: 'reconstructed_snapshot', source_policy: SOURCE },
      { history_id: IMPORTED, member_id: M2, term_end_date: '2026-09-25', grace_end_date: '2026-12-24',
        basis: 'expiry_only_assignment', source_policy: LOGIN_ONLY },
    ] };
    await assert.rejects(db.query(buildApplySql(plan, 'a'.repeat(64), { rehearsal: true })), /REHEARSAL OK: 2 overrides/);
    assert.equal((await db.query('SELECT count(*)::int n FROM membership_post_grace_role_override')).rows[0].n, 0);
    await db.query(buildApplySql(plan, 'a'.repeat(64)));
    const rows = (await db.query('SELECT * FROM membership_post_grace_role_override ORDER BY basis')).rows;
    assert.equal(rows.length, 2);
    assert.match(rows[0].approval_reference, /sha256 a{64}/);
    await assert.rejects(db.query(buildApplySql(plan, 'a'.repeat(64))), /refusing to replay/);

    // Immutable, and closed to client roles.
    await assert.rejects(db.query(`UPDATE membership_post_grace_role_override SET effective_from='2026-12-01'`), /immutable/);
    await assert.rejects(db.query(`DELETE FROM membership_post_grace_role_override`), /immutable/);
    await db.query('SET ROLE service_role');
    assert.equal((await db.query('SELECT count(*)::int n FROM membership_post_grace_role_override')).rows[0].n, 2);
    await assert.rejects(insert({}), /permission denied/);
    await db.query('RESET ROLE');
    await db.query('SET ROLE authenticated');
    await assert.rejects(db.query('SELECT 1 FROM membership_post_grace_role_override'), /permission denied/);
    await db.query('RESET ROLE');
  } finally {
    await db?.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop']);
    await h.cleanup?.();
  }
});

// The actual reservation path: 20261206 rewrites reserve_membership_successor to
// validate expiry-only predecessors through form_expiry_only_renewal_policy.
test('form renewal reservation accepts the CPD Guest expiry-only variant, never other roles or tenants', { timeout: 60000 }, async () => {
  const h = await createLocalPostgresHarness('bnms-guest-renewal-');
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'pipe' });
  let started = false, db;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']);
    started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();
    await db.query(SCHEMA);
    await db.query(`
      CREATE TABLE membership_billing_agreements(id uuid, tenant_id uuid, member_id uuid, status text, term_start_date date);
      CREATE FUNCTION membership_successor_elections_enabled(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
      -- Minimal reservation carrying the exact installed contract markers.
      CREATE FUNCTION reserve_membership_successor(p_tenant_id uuid,p_member_id uuid,p_organization_id uuid,
        p_previous_term_id uuid,p_start date,p_end date,p_origin text,p_method text,p_quote jsonb)
      RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $fn$
      DECLARE prior jsonb; policy jsonb;
      BEGIN
        IF NOT public.membership_successor_elections_enabled(p_tenant_id) THEN RAISE EXCEPTION 'disabled'; END IF;
        SELECT to_jsonb(h) INTO prior FROM member_membership_history h
          WHERE h.id = p_previous_term_id AND h.tenant_id = p_tenant_id AND h.member_id = p_member_id;
        IF prior IS NULL OR prior->>'term_start_date' IS NULL THEN RAISE EXCEPTION 'Predecessor term required'; END IF;
        policy := coalesce(prior->'renewal_policy_snapshot',prior#>'{commitment_snapshot,config}',prior#>'{incentive_snapshot,config}');
        RETURN jsonb_build_object('reserved', true, 'policy', policy);
      END $fn$;
    `);
    const notes = JSON.stringify({ source: 'bnms_non_dd_current_backfill', version: 1, sourceHash: 'a'.repeat(64),
      paymentAuthority: 'operator_attested_upfront_paid_2025_2026', startDateAuthority: 'unknown_not_inferred',
      expiryAuthority: 'retained_legacy_expiry', termAuthority: 'operator_attested_existing_2025_2026' });
    await db.query(`INSERT INTO tenant VALUES ('${BNMS}','bnms'),('${OTHER}','other');
      INSERT INTO role VALUES ('${GUEST}','${BNMS}','CPD Guest',false,false),('${FORMER}','${BNMS}','Former',false,false);
      INSERT INTO member VALUES ('${M1}','${BNMS}',null),('${M2}','${BNMS}',null);
      INSERT INTO membership_tier_config VALUES ('${CONFIG}','${BNMS}','2026-2027 Full member','member','annual',true,
        '2026-01-01','2027-12-31',90,90,true,true,'${GUEST}')`);
    for (const [id, member] of [[RECON, M1], [IMPORTED, M2]]) {
      await db.query(`INSERT INTO member_membership_history(id,tenant_id,member_id,membership_year,status,payment_status,
          payment_method,billing_period,currency,tier_label,term_end_date,notes) VALUES
        ($1,'${BNMS}',$2,'2025/2026','active','paid','upfront','annual','GBP','Full','2026-09-25',$3)`, [id, member, notes]);
    }
    for (const file of ['20261128_membership_expiry_policy_assignment.sql', '20261206_bnms_expiry_only_form_renewal.sql']) {
      await db.query(await readFile(new URL(`./${file}`, import.meta.url), 'utf8'));
    }
    const installed = (await db.query(`SELECT md5(prosrc) h FROM pg_proc WHERE proname='form_expiry_only_renewal_policy'`)).rows[0].h;
    assert.equal(installed, 'af51d3c6128f8911bf42a68711585274', 'fixture installs the live 20261206 body');
    const assign = (history, member, snapshot) => db.query(`INSERT INTO membership_expiry_policy_assignment(tenant_id,history_id,
        member_id,config_id,config_name,expiry_date,policy_snapshot,approval_source,approval_reference)
      VALUES ('${BNMS}',$1,$2,'${CONFIG}','2026-2027 Full member','2026-09-25',$3,'operator','ref')`, [history, member, snapshot]);
    const reserve = (history, member, tenant = BNMS) => db.query(`SELECT reserve_membership_successor($1,$2,null,$3,
        '2026-09-26','2027-09-25','form','card',$4) r`,
      [tenant, member, history, { simulation: { config: { id: CONFIG } } }]);
    for (const file of ['202612310120_bnms_post_grace_role_override.sql']) {
      await db.query(await readFile(new URL(`./${file}`, import.meta.url), 'utf8'));
    }
    await assign(RECON, M1, { ...LOGIN_ONLY, renewal_change_role: true, renewal_fallback_role_id: GUEST });
    // Before the follow-up migration the reservation rejects the newly approved variant.
    await assert.rejects(reserve(RECON, M1), /requires assigned renewal authority/);

    const fix = await readFile(new URL('./202612310121_bnms_form_renewal_guest_policy_variant.sql', import.meta.url), 'utf8');
    await db.query(fix);
    await db.query(fix); // idempotent re-application keeps the approved contract
    const reserved = (await reserve(RECON, M1)).rows[0].r;
    assert.equal(reserved.reserved, true);
    assert.equal(reserved.policy.renewal_fallback_role_id, GUEST);

    // Login-only assignments still reserve.
    await db.query(`UPDATE membership_tier_config SET renewal_change_role=false, renewal_fallback_role_id=null`);
    await assign(IMPORTED, M2, LOGIN_ONLY);
    assert.equal((await reserve(IMPORTED, M2)).rows[0].r.reserved, true);

    // Another tenant cannot use the predecessor, and any other role is refused at the validator.
    await assert.rejects(reserve(RECON, M1, OTHER), /Predecessor term required|requires assigned renewal authority/);
    const forged = (await db.query(`SELECT form_expiry_only_renewal_policy(
        to_jsonb(h), '${BNMS}', h.member_id) p FROM member_membership_history h WHERE id='${RECON}'`)).rows[0].p;
    assert.equal(forged.renewal_change_role, true);
    await db.query(`ALTER TABLE membership_expiry_policy_assignment DISABLE TRIGGER USER;
      ALTER TABLE membership_expiry_policy_assignment DROP CONSTRAINT membership_expiry_policy_assignment_policy_snapshot_check;
      UPDATE membership_expiry_policy_assignment SET policy_snapshot = jsonb_set(policy_snapshot,
        '{renewal_fallback_role_id}', '"${FORMER}"') WHERE history_id='${RECON}'`);
    await assert.rejects(reserve(RECON, M1), /requires assigned renewal authority/);
    // A tampered function body is refused rather than overwritten.
    await db.query(`CREATE OR REPLACE FUNCTION form_expiry_only_renewal_policy(h jsonb, tenant uuid, member uuid)
      RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$`);
    await assert.rejects(db.query(fix), /Unexpected form expiry-only policy contract/);
  } finally {
    await db?.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop']);
    await h.cleanup?.();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('payment-grace evidence is disabled, immutable, scoped and never rewrites financial history', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'payment-grace-pg-'));
  let db, running = false;
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const [tenant, member, history, agreement, plan, config, role, action] = [1,2,3,4,5,6,7,8].map(id);
  try {
    execFileSync('initdb', ['-D', join(dir, 'data'), '-A', 'trust', '-U', 'runner', '--no-locale'], { stdio: 'pipe' });
    execFileSync('pg_ctl', ['-D', join(dir, 'data'), '-l', join(dir, 'log'),
      '-o', `-k ${dir} -p 55491 -h ''`, '-w', 'start'], { stdio: 'pipe' });
    running = true;
    db = new pg.Client({ host: dir, port: 55491, user: 'runner', database: 'postgres' });
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE role(id uuid PRIMARY KEY,tenant_id uuid,is_tenant_admin boolean);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid,role_id uuid,login_enabled boolean);
      CREATE TABLE membership_tier_config(id uuid PRIMARY KEY,tenant_id uuid,renewal_fallback_role_id uuid);
      CREATE TABLE membership_billing_agreements(id uuid PRIMARY KEY,tenant_id uuid,member_id uuid,
        organization_id uuid,status text,provider text,environment text,gocardless_mandate_id text,
        cancelled_for_switch_at timestamptz,metadata jsonb);
      CREATE TABLE membership_payment_plans(id uuid PRIMARY KEY,tenant_id uuid,member_id uuid,
        organization_id uuid,billing_agreement_id uuid,provider text,environment text,gocardless_mandate_id text,
        status text,grace_expires_at timestamptz,last_payment_status text,last_payment_id text,auto_retry_claim_token text);
      CREATE TABLE member_membership_history(id uuid PRIMARY KEY,tenant_id uuid,member_id uuid,
        billing_agreement_id uuid,config_id uuid,status text,payment_status text,term_start_date date,
        term_end_date date,cancelled_for_switch_at timestamptz);
      CREATE TABLE membership_arrears_role_action(id uuid PRIMARY KEY,tenant_id uuid,plan_id uuid,
        member_id uuid,config_id uuid,assigned_role_id uuid,restored_at timestamptz);
      CREATE TABLE gocardless_mandates(tenant_id uuid,environment text,gocardless_mandate_id text,status text);
      CREATE TABLE gocardless_payments(tenant_id uuid,plan_id uuid,environment text,
        gocardless_mandate_id text,gocardless_payment_id text,status text);
      CREATE TABLE membership_successor_election(tenant_id uuid,member_id uuid,status text);
    `);
    await db.query('INSERT INTO tenant VALUES ($1)', [tenant]);
    await db.query('INSERT INTO role VALUES ($1,$2,false)', [role, tenant]);
    await db.query('INSERT INTO member VALUES ($1,$2,$3,true)', [member,tenant,role]);
    await db.query('INSERT INTO membership_tier_config VALUES ($1,$2,$3)', [config,tenant,role]);
    await db.query(`INSERT INTO membership_billing_agreements VALUES
      ($1,$2,$3,null,'payment_plan_cancelled','gocardless','live','MD',null,$4)`,
    [agreement,tenant,member,JSON.stringify({dd:{config_id:config}})]);
    await db.query(`INSERT INTO membership_payment_plans VALUES
      ($1,$2,$3,null,$4,'gocardless','live','MD','payment_plan_cancelled',
       '2026-01-01','failed','PM',null)`, [plan,tenant,member,agreement]);
    await db.query(`INSERT INTO member_membership_history VALUES
      ($1,$2,$3,$4,$5,'pending_payment_setup','unpaid','2025-12-01','2027-12-01',null)`,
    [history,tenant,member,agreement,config]);
    await db.query(`INSERT INTO membership_arrears_role_action VALUES ($1,$2,$3,$4,$5,$6,null)`,
      [action,tenant,plan,member,config,role]);
    await db.query("INSERT INTO gocardless_mandates VALUES ($1,'live','MD','cancelled')", [tenant]);
    await db.query("INSERT INTO gocardless_payments VALUES ($1,$2,'live','MD','PM','failed')", [tenant,plan]);
    const snapshot = async () => (await db.query(`SELECT jsonb_build_object(
      'member',(SELECT jsonb_agg(m) FROM member m),
      'history',(SELECT jsonb_agg(h) FROM member_membership_history h),
      'plan',(SELECT jsonb_agg(p) FROM membership_payment_plans p),
      'agreement',(SELECT jsonb_agg(a) FROM membership_billing_agreements a)) AS data`)).rows[0].data;
    const before = await snapshot();
    await db.query(await readFile(new URL('../../supabase/migrations/202701250001_payment_grace_exit_storage.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await snapshot(), before, 'schema installation cannot mutate existing records');
    const insert = `INSERT INTO membership_payment_grace_exit
      (tenant_id,member_id,history_id,agreement_id,plan_id,config_id,role_action_id,fallback_role_id,
       failed_payment_id,grace_expires_at,original_term_start_date,original_term_end_date,
       original_payment_status,approval_reference)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PM','2026-01-01','2025-12-01','2027-12-01','unpaid','isolated fixture')`;
    const values = [tenant,member,history,agreement,plan,config,action,role];
    await assert.rejects(db.query(insert,values), /rollout is disabled/);
    for (const actor of ['anon','authenticated','service_role']) {
      await db.query(`SET ROLE ${actor}`);
      await assert.rejects(db.query(insert,values), /permission denied/);
      await assert.rejects(db.query("INSERT INTO membership_payment_grace_exit_release VALUES ($1,true,'forged',now())",[tenant]), /permission denied/);
      if(actor !== 'service_role') await assert.rejects(db.query('SELECT * FROM membership_payment_grace_exit'), /permission denied/);
      else assert.equal((await db.query('SELECT * FROM membership_payment_grace_exit')).rowCount,0);
      await db.query('RESET ROLE');
    }
    // Fixture-only release. Never inserts an enabled release in production.
    await db.query("INSERT INTO membership_payment_grace_exit_release VALUES ($1,true,'isolated fixture',now())",[tenant]);
    const rejectedPatch = async (sql, params = []) => {
      await db.query('BEGIN');
      try {
        await db.query(sql,params);
        await assert.rejects(db.query(insert,values), /evidence|conflicting/);
      } finally { await db.query('ROLLBACK'); }
    };
    await rejectedPatch("UPDATE member_membership_history SET payment_status='paid'");
    await rejectedPatch("UPDATE member_membership_history SET cancelled_for_switch_at=now()");
    await rejectedPatch("UPDATE membership_payment_plans SET status='active'");
    await rejectedPatch("UPDATE membership_payment_plans SET auto_retry_claim_token='in-flight'");
    await rejectedPatch("UPDATE membership_payment_plans SET grace_expires_at=now()+interval '1 day'");
    await rejectedPatch("UPDATE membership_payment_plans SET member_id=$1",[id(99)]);
    await rejectedPatch("UPDATE membership_billing_agreements SET environment='sandbox'");
    await rejectedPatch("UPDATE membership_tier_config SET renewal_fallback_role_id=null");
    await rejectedPatch("UPDATE membership_arrears_role_action SET restored_at=now()");
    await rejectedPatch("UPDATE role SET is_tenant_admin=true");
    await rejectedPatch("UPDATE gocardless_mandates SET status='active'");
    await rejectedPatch("UPDATE gocardless_payments SET status='confirmed'");
    await rejectedPatch("INSERT INTO gocardless_payments VALUES ($1,$2,'live','MD','PM2','pending_submission')",[tenant,plan]);
    await rejectedPatch("INSERT INTO membership_successor_election VALUES ($1,$2,'reserved')",[tenant,member]);
    const wrongOwner = [...values]; wrongOwner[1] = id(99);
    await assert.rejects(db.query(insert,wrongOwner), /does not match/);
    const wrongTenant = [...values]; wrongTenant[0] = id(99);
    await assert.rejects(db.query(insert,wrongTenant), /rollout is disabled/);
    await db.query(insert,values);
    assert.deepEqual(await snapshot(),before,'evidence insert preserves original history, billing and login');
    await assert.rejects(db.query(insert,values),/duplicate key/);
    await assert.rejects(db.query("UPDATE membership_payment_grace_exit SET approval_reference='changed'"),/immutable/);
    await assert.rejects(db.query('DELETE FROM membership_payment_grace_exit'),/immutable/);
    await db.query('SET ROLE service_role');
    assert.equal((await db.query('SELECT * FROM membership_payment_grace_exit')).rowCount,1);
    await assert.rejects(db.query("UPDATE membership_payment_grace_exit SET approval_reference='forged'"),/permission denied/);
    await db.query('RESET ROLE');
    // Exercise the subsequent authority migration against the real role RPC.
    await db.query(`
      TRUNCATE membership_payment_grace_exit;
      DELETE FROM membership_arrears_role_action;
      ALTER TABLE member ADD COLUMN organization_id uuid;
      ALTER TABLE role ADD COLUMN name text DEFAULT 'Fixture role';
      ALTER TABLE membership_arrears_role_action
        ADD COLUMN previous_role_id uuid, ADD COLUMN applied_at timestamptz DEFAULT now(),
        ADD COLUMN restoration_status text, ADD COLUMN created_at timestamptz DEFAULT now(),
        ADD COLUMN updated_at timestamptz DEFAULT now();
      ALTER TABLE membership_arrears_role_action ALTER COLUMN id SET DEFAULT gen_random_uuid();
      ALTER TABLE member_membership_history ADD COLUMN term_key text;
      ALTER TABLE member_membership_history ADD COLUMN membership_renewal_date date;
      UPDATE member_membership_history SET term_key='rolling:2025-12-01',membership_renewal_date='2027-12-02';
      CREATE EXTENSION btree_gist;
      ALTER TABLE member_membership_history ADD CONSTRAINT member_membership_history_rolling_no_overlap
        EXCLUDE USING gist (tenant_id WITH =,member_id WITH =,
          daterange(term_start_date,membership_renewal_date,'[)') WITH &&)
        WHERE(term_key IS NOT NULL AND status IS DISTINCT FROM 'replaced'
          AND status IS DISTINCT FROM 'cancelled_by_request');
      UPDATE membership_payment_grace_exit_release SET enabled=false;
    `);
    await db.query(await readFile(new URL('../../supabase/migrations/20260920_recurring_arrears_fallback_role.sql',import.meta.url),'utf8'));
    await db.query(await readFile(new URL('../../supabase/migrations/202612310056_retired_membership_arrears_roles.sql',import.meta.url),'utf8'));
    const beforeAuthority = await snapshot();
    await db.query(await readFile(new URL('../../supabase/migrations/202701250002_payment_grace_exit_authority.sql',import.meta.url),'utf8'));
    const afterAuthority = await snapshot();
    const overlap = (await db.query(`SELECT pg_get_constraintdef(oid) definition FROM pg_constraint
      WHERE conname='member_membership_history_rolling_no_overlap'`)).rows[0].definition;
    assert.match(overlap,/payment_grace_exit_id IS NULL/);
    assert.match(overlap,/status IS DISTINCT FROM 'replaced'/);
    assert.match(overlap,/status IS DISTINCT FROM 'cancelled_by_request'/);
    delete afterAuthority.history[0].payment_grace_exit_id;
    assert.deepEqual(afterAuthority,beforeAuthority,'authority migration changes no existing data');
    await assert.rejects(db.query('SELECT apply_membership_payment_grace_exit($1,$2)',[tenant,plan]),/disabled/);
    await db.query('UPDATE membership_payment_grace_exit_release SET enabled=true');
    await assert.rejects(db.query('SELECT apply_membership_payment_grace_exit($1,$2)',[tenant,plan]),/not been approved/);
    const oldRole = id(9);
    await db.query('INSERT INTO role(id,tenant_id,is_tenant_admin) VALUES($1,$2,false)',[oldRole,tenant]);
    await db.query('UPDATE member SET role_id=$1',[oldRole]);
    await db.query("INSERT INTO membership_payment_grace_exit_approval VALUES($1,$2,$3,$4,'fixture approval')",
      [tenant,plan,history,oldRole]);
    for(const actor of ['anon','authenticated','service_role']) {
      await db.query(`SET ROLE ${actor}`);
      await assert.rejects(db.query('SELECT apply_membership_payment_grace_exit($1,$2)',[tenant,plan]),/permission denied/);
      await assert.rejects(db.query("INSERT INTO membership_payment_grace_exit_approval VALUES($1,$2,$3,$4,'forged')",
        [tenant,plan,history,oldRole]),/permission denied/);
      await db.query('RESET ROLE');
    }
    await db.query("UPDATE gocardless_mandates SET status='active'");
    await assert.rejects(db.query('SELECT apply_membership_payment_grace_exit($1,$2)',[tenant,plan]),/conflicting/);
    assert.equal((await db.query('SELECT role_id FROM member')).rows[0].role_id,oldRole,'failed exit rolls back role assignment');
    assert.equal((await db.query('SELECT count(*)::int n FROM membership_arrears_role_action')).rows[0].n,0);
    await db.query("UPDATE gocardless_mandates SET status='cancelled'");
    // The live imported cohort also has its own immutable-consent trigger.
    await db.query(`
      CREATE TABLE bnms_dd_alpha_adoption(id uuid,tenant_id uuid,member_id uuid,
        history_id uuid,agreement_id uuid,plan_id uuid,mandate_id text,customer_id text);
      CREATE TABLE bnms_dd_alpha_release(adoption_id uuid);
      ALTER TABLE member_membership_history ADD COLUMN paid_at timestamptz;
      ALTER TABLE gocardless_payments ADD COLUMN charge_date date;
      CREATE TABLE gocardless_collection_reservations(gocardless_payment_id text,
        tenant_id uuid,plan_id uuid,billing_agreement_id uuid,collection_number int);
    `);
    await db.query('INSERT INTO bnms_dd_alpha_adoption(id,tenant_id,member_id,history_id,agreement_id,plan_id) VALUES($1,$2,$3,$4,$5,$6)',
      [id(50),tenant,member,history,agreement,plan]);
    await db.query('INSERT INTO bnms_dd_alpha_release VALUES($1)',[id(50)]);
    const alphaSql=await readFile(new URL('../../supabase/migrations/20261117_bnms_dd_alpha_scheduled_release.sql',import.meta.url),'utf8');
    await db.query(alphaSql.slice(alphaSql.indexOf('CREATE FUNCTION public.bnms_dd_alpha_canonical_guard()'),
      alphaSql.indexOf('CREATE FUNCTION public.bnms_dd_alpha_protect_payment()')));
    await db.query(`CREATE TRIGGER bnms_dd_alpha_history_hold BEFORE UPDATE OR DELETE ON member_membership_history
      FOR EACH ROW EXECUTE FUNCTION bnms_dd_alpha_canonical_guard()`);
    await assert.rejects(db.query('SELECT apply_membership_payment_grace_exit($1,$2)',[tenant,plan]),/financial\/dated terms are immutable/);
    assert.equal((await db.query('SELECT role_id FROM member')).rows[0].role_id,oldRole);
    await db.query(await readFile(new URL('../../supabase/migrations/202701250005_payment_grace_exit_alpha_compatibility.sql',import.meta.url),'utf8'));
    await assert.rejects(db.query('UPDATE member_membership_history SET payment_grace_exit_id=$1',[id(99)]),
      /bound immutable audit/);
    const result = (await db.query('SELECT apply_membership_payment_grace_exit($1,$2) AS id',[tenant,plan])).rows[0].id;
    assert.equal((await db.query('SELECT apply_membership_payment_grace_exit($1,$2) AS id',[tenant,plan])).rows[0].id,result);
    const exited = await snapshot();
    assert.equal(exited.member[0].role_id,role);
    assert.equal(exited.member[0].login_enabled,true);
    assert.equal(exited.history[0].status,'expired');
    assert.equal(exited.history[0].payment_status,'unpaid');
    assert.equal(exited.history[0].term_end_date,'2027-12-01');
    assert.deepEqual(exited.plan,beforeAuthority.plan);
    assert.deepEqual(exited.agreement,beforeAuthority.agreement);
    const appliedAction = (await db.query('SELECT id FROM membership_arrears_role_action')).rows[0].id;
    assert.equal((await db.query('SELECT * FROM restore_membership_arrears_fallback_role($1,$2)',
      [tenant,appliedAction])).rows[0].result_status,'payment_grace_expired');
    assert.equal((await db.query('SELECT role_id FROM member')).rows[0].role_id,role,
      'later settlement of old debt cannot restore the ended membership role');
    const evidence = (await db.query('SELECT membership_payment_grace_exit_evidence($1,$2,$3) AS data',
      [tenant,member,history])).rows[0].data;
    assert.equal(evidence.id,result);
    assert.equal((await db.query('SELECT membership_payment_grace_exit_evidence($1,$2,$3) AS data',
      [tenant,id(99),history])).rows[0].data,null);
    await assert.rejects(db.query('UPDATE member_membership_history SET payment_grace_exit_id=null'),/cannot be removed|bound immutable audit/);
    await assert.rejects(db.query("UPDATE member_membership_history SET status='active'"),/cannot be removed|requires confirmed first managed payment/);
    await assert.rejects(db.query("UPDATE member_membership_history SET term_end_date='2027-11-01'"),/cannot be removed|financial\/dated/);
    await db.query(`INSERT INTO member_membership_history
      (id,tenant_id,member_id,term_key,term_start_date,term_end_date,membership_renewal_date,status,payment_status)
      VALUES($1,$2,$3,'rolling:2026-11-24','2026-11-24','2027-11-23','2027-11-24','pending','unpaid')`,
    [id(10),tenant,member]);
    await assert.rejects(db.query(`INSERT INTO member_membership_history
      (id,tenant_id,member_id,term_key,term_start_date,term_end_date,membership_renewal_date,status,payment_status)
      VALUES($1,$2,$3,'rolling:2026-11-25','2026-11-25','2027-11-24','2027-11-25','pending','unpaid')`,
    [id(11),tenant,member]),/exclusion constraint/);
  } finally {
    await db?.end();
    if(running) execFileSync('pg_ctl',['-D',join(dir,'data'),'-m','immediate','-w','stop'],{stdio:'pipe'});
    await rm(dir,{recursive:true,force:true});
  }
});

test('grace-exited history allows a new overlapping billing agreement while unexited history still blocks', { timeout: 60000 }, async () => {
  const harness = await createLocalPostgresHarness('payment-grace-overlap-');
  let db;
  let running = false;
  const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const [
    tenant, exitedMember, exitedHistory, priorAgreement, priorPlan, config,
    fallbackRole, oldRole, unexitedMember, unexitedHistory, unexitedAgreement,
    newExitedAgreement, newUnexitedAgreement,
  ] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(id);
  try {
    execFileSync('initdb', ['-D', harness.data, '-A', 'trust', '-U', 'runner', '--no-locale'], { stdio: 'pipe' });
    execFileSync('pg_ctl', [
      '-D', harness.data, '-l', join(harness.root, 'log'),
      '-o', `-k ${harness.socket} -p ${harness.port} -h ''`, '-w', 'start',
    ], { stdio: 'pipe' });
    running = true;
    db = new pg.Client({ host: harness.socket, port: harness.port, user: 'runner', database: 'postgres' });
    await db.connect();

    await db.query(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role BYPASSRLS;
      CREATE EXTENSION btree_gist;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE role(id uuid PRIMARY KEY, tenant_id uuid, name text DEFAULT 'Fixture role', is_tenant_admin boolean);
      CREATE TABLE member(id uuid PRIMARY KEY, tenant_id uuid, role_id uuid, login_enabled boolean, organization_id uuid);
      CREATE TABLE membership_tier_config(id uuid PRIMARY KEY, tenant_id uuid, start_mode text, renewal_fallback_role_id uuid);
      CREATE TABLE membership_payment_quote(id uuid PRIMARY KEY, tenant_id uuid, member_id uuid, organization_id uuid, term_key text, quote jsonb);
      CREATE TABLE membership_billing_agreements(
        id uuid PRIMARY KEY, tenant_id uuid, member_id uuid, organization_id uuid,
        agreement_type text, status text, provider text, environment text,
        gocardless_mandate_id text, cancelled_for_switch_at timestamptz, metadata jsonb,
        term_start_date date, term_end_date date, membership_renewal_date date,
        term_duration_months integer, term_anchor_date date, term_key text,
        previous_term_id uuid, commitment_snapshot jsonb
      );
      CREATE TABLE membership_payment_plans(
        id uuid PRIMARY KEY, tenant_id uuid, member_id uuid, organization_id uuid,
        billing_agreement_id uuid, provider text, environment text, gocardless_mandate_id text,
        status text, grace_expires_at timestamptz, last_payment_status text,
        last_payment_id text, auto_retry_claim_token text
      );
      CREATE TABLE member_membership_history(
        id uuid PRIMARY KEY, tenant_id uuid, member_id uuid, billing_agreement_id uuid,
        config_id uuid, status text, payment_status text, term_start_date date,
        term_end_date date, membership_renewal_date date, term_key text,
        cancelled_for_switch_at timestamptz
      );
      CREATE TABLE membership_arrears_role_action(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, plan_id uuid,
        member_id uuid, config_id uuid, previous_role_id uuid, assigned_role_id uuid,
        applied_at timestamptz DEFAULT now(), restored_at timestamptz,
        restoration_status text, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE gocardless_mandates(tenant_id uuid, environment text, gocardless_mandate_id text, status text);
      CREATE TABLE gocardless_payments(tenant_id uuid, plan_id uuid, environment text, gocardless_mandate_id text, gocardless_payment_id text, status text);
      CREATE TABLE membership_successor_election(tenant_id uuid, member_id uuid, status text);
      ALTER TABLE member_membership_history ADD CONSTRAINT member_membership_history_rolling_no_overlap
        EXCLUDE USING gist (tenant_id WITH =, member_id WITH =, daterange(term_start_date, membership_renewal_date, '[)') WITH &&)
        WHERE (term_key IS NOT NULL AND status IS DISTINCT FROM 'replaced' AND status IS DISTINCT FROM 'cancelled_by_request');
    `);

    await db.query(await readFile(new URL('../../supabase/migrations/202701250001_payment_grace_exit_storage.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../../supabase/migrations/20260920_recurring_arrears_fallback_role.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../../supabase/migrations/202612310056_retired_membership_arrears_roles.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../../supabase/migrations/202701250002_payment_grace_exit_authority.sql', import.meta.url), 'utf8'));

    // Install the real enforce_rolling_membership_commitment() with the prior
    // restart-supersession anchor, matching pre-202702100001 production state.
    await db.query(`
      CREATE OR REPLACE FUNCTION public.membership_restart_superseded_history(p_history_id uuid)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
        SELECT false;
      $$;
    `);
    const rollingSql = await readFile(new URL('../../supabase/migrations/20260920_rolling_membership_commitments.sql', import.meta.url), 'utf8');
    const fnStart = rollingSql.indexOf('CREATE OR REPLACE FUNCTION rolling_commitment_fields(');
    const triggerStart = rollingSql.indexOf('CREATE OR REPLACE FUNCTION enforce_rolling_membership_commitment()');
    const fnEnd = rollingSql.indexOf('\nDO $$', triggerStart);
    assert.ok(fnStart >= 0 && triggerStart > fnStart && fnEnd > triggerStart, 'expected rolling commitment functions in migration');
    await db.query(rollingSql.slice(fnStart, fnEnd));
    await db.query(`
      DO $$
      DECLARE source text; anchor text := 'AND billing_agreement_id IS DISTINCT FROM $3';
      BEGIN
        source := pg_get_functiondef('public.enforce_rolling_membership_commitment()'::regprocedure);
        IF position(anchor IN source) = 0 THEN
          RAISE EXCEPTION 'Expected base anchor missing in test setup';
        END IF;
        EXECUTE replace(source, anchor, anchor || ' AND NOT public.membership_restart_superseded_history(id)');
      END $$;
      CREATE TRIGGER rolling_commitment_guard
        BEFORE INSERT OR UPDATE ON membership_billing_agreements
        FOR EACH ROW EXECUTE FUNCTION enforce_rolling_membership_commitment();
    `);

    await db.query('INSERT INTO tenant VALUES ($1)', [tenant]);
    await db.query('INSERT INTO role(id, tenant_id, is_tenant_admin) VALUES ($1, $3, false), ($2, $3, false)', [fallbackRole, oldRole, tenant]);
    await db.query('INSERT INTO member(id, tenant_id, role_id, login_enabled) VALUES ($1, $3, $4, true), ($2, $3, $4, true)', [exitedMember, unexitedMember, tenant, oldRole]);
    await db.query("INSERT INTO membership_tier_config VALUES ($1, $2, 'immediate', $3)", [config, tenant, fallbackRole]);

    const commitmentSnapshot = {
      version: 1,
      start_mode: 'immediate',
      config_id: config,
      billing_period: 'annual',
      payment_method: 'direct_debit',
      payment_frequency: 'monthly',
      config: {
        id: config,
        start_mode: 'immediate',
        structure_scope_type: 'member',
        billing_period: 'annual',
      },
      amounts: {
        annual_cost: 120,
        final_cost: 120,
        vat_amount: 0,
        total_with_vat: 120,
        currency: 'GBP',
      },
    };

    // Member 1: prior rolling term exited via apply_membership_payment_grace_exit.
    await db.query(`INSERT INTO membership_billing_agreements
      (id, tenant_id, member_id, organization_id, agreement_type, status, provider, environment, gocardless_mandate_id, metadata,
       term_start_date, term_end_date, membership_renewal_date, term_duration_months, term_anchor_date, term_key, commitment_snapshot)
      VALUES ($1, $2, $3, null, 'member', 'payment_plan_cancelled', 'gocardless', 'live', 'MD-EXITED', $4,
       '2025-12-01', '2026-11-30', '2026-12-01', 12, '2025-12-01', 'rolling:2025-12-01', $5)`,
    [priorAgreement, tenant, exitedMember, JSON.stringify({ dd: { config_id: config } }), commitmentSnapshot]);
    await db.query(`INSERT INTO membership_payment_plans VALUES
      ($1, $2, $3, null, $4, 'gocardless', 'live', 'MD-EXITED', 'payment_plan_cancelled', '2026-01-01', 'failed', 'PM-EXITED', null)`,
    [priorPlan, tenant, exitedMember, priorAgreement]);
    await db.query(`INSERT INTO member_membership_history
      (id, tenant_id, member_id, billing_agreement_id, config_id, status, payment_status, term_start_date, term_end_date, membership_renewal_date, term_key)
      VALUES ($1, $2, $3, $4, $5, 'pending_payment_setup', 'unpaid', '2025-12-01', '2026-11-30', '2026-12-01', 'rolling:2025-12-01')`,
    [exitedHistory, tenant, exitedMember, priorAgreement, config]);
    await db.query("INSERT INTO gocardless_mandates VALUES ($1, 'live', 'MD-EXITED', 'cancelled')", [tenant]);
    await db.query("INSERT INTO gocardless_payments VALUES ($1, $2, 'live', 'MD-EXITED', 'PM-EXITED', 'failed')", [tenant, priorPlan]);
    await db.query("INSERT INTO membership_payment_grace_exit_release VALUES ($1, true, 'isolated fixture', now())", [tenant]);
    await db.query("INSERT INTO membership_payment_grace_exit_approval VALUES ($1, $2, $3, $4, 'fixture approval')", [tenant, priorPlan, exitedHistory, oldRole]);
    const exitId = (await db.query('SELECT apply_membership_payment_grace_exit($1, $2) AS id', [tenant, priorPlan])).rows[0].id;
    assert.ok(exitId, 'payment-grace exit should bind to the prior history row');

    // Member 2: overlapping rolling term WITHOUT a payment-grace exit.
    await db.query(`INSERT INTO membership_billing_agreements
      (id, tenant_id, member_id, organization_id, agreement_type, status, provider, environment, gocardless_mandate_id, metadata,
       term_start_date, term_end_date, membership_renewal_date, term_duration_months, term_anchor_date, term_key, commitment_snapshot)
      VALUES ($1, $2, $3, null, 'member', 'payment_plan_cancelled', 'gocardless', 'live', 'MD-OTHER', $4,
       '2025-12-01', '2026-11-30', '2026-12-01', 12, '2025-12-01', 'rolling:2025-12-01', $5)`,
    [unexitedAgreement, tenant, unexitedMember, JSON.stringify({ dd: { config_id: config } }), commitmentSnapshot]);
    await db.query(`INSERT INTO member_membership_history
      (id, tenant_id, member_id, billing_agreement_id, config_id, status, payment_status, term_start_date, term_end_date, membership_renewal_date, term_key)
      VALUES ($1, $2, $3, $4, $5, 'active', 'paid', '2025-12-01', '2026-11-30', '2026-12-01', 'rolling:2025-12-01')`,
    [unexitedHistory, tenant, unexitedMember, unexitedAgreement, config]);
    const insertOverlappingAgreement = (agreementId, memberId, mandateId) => db.query(`
      INSERT INTO membership_billing_agreements (
        id, tenant_id, member_id, organization_id, agreement_type, status, provider, environment,
        gocardless_mandate_id, metadata, term_start_date, term_end_date, membership_renewal_date,
        term_duration_months, term_anchor_date, term_key, commitment_snapshot
      ) VALUES (
        $1, $2, $3, null, 'member', 'mandate_pending', 'gocardless', 'live',
        $4, $5, '2026-06-01', '2027-05-31', '2027-06-01',
        12, '2026-06-01', 'rolling:2026-06-01', $6
      ) RETURNING id`,
    [agreementId, tenant, memberId, mandateId, JSON.stringify({ dd: { config_id: config } }), commitmentSnapshot]);

    // Pre-migration baseline: grace-exited member is blocked by the unpatched trigger.
    await assert.rejects(
      insertOverlappingAgreement(newExitedAgreement, exitedMember, 'MD-NEW-1'),
      /An overlapping membership commitment already exists/,
      'unpatched trigger blocks overlapping agreement for a grace-exited member',
    );

    // Apply the overlap-compatibility migration (and verify it is idempotent).
    const compatSql = await readFile(
      new URL('../../supabase/migrations/202702100001_grace_exit_agreement_overlap_compatibility.sql', import.meta.url),
      'utf8',
    );
    await db.query(compatSql);
    await db.query(compatSql);

    assert.equal(
      (await db.query('SELECT public.membership_payment_grace_exited_history($1) AS exited', [exitedHistory])).rows[0].exited,
      true,
    );
    assert.equal(
      (await db.query('SELECT public.membership_payment_grace_exited_history($1) AS exited', [unexitedHistory])).rows[0].exited,
      false,
    );
    assert.deepEqual(
      (await db.query(`SELECT
        has_function_privilege('anon', 'public.membership_payment_grace_exited_history(uuid)', 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', 'public.membership_payment_grace_exited_history(uuid)', 'EXECUTE') AS auth_exec,
        has_function_privilege('service_role', 'public.membership_payment_grace_exited_history(uuid)', 'EXECUTE') AS service_exec`)).rows[0],
      { anon_exec: false, auth_exec: true, service_exec: true },
    );

    // Grant table privileges so the trigger runs under service_role as in production API writes.
    await db.query(`
      GRANT SELECT, INSERT ON membership_billing_agreements TO service_role;
      GRANT SELECT ON membership_tier_config, member, membership_payment_quote, member_membership_history TO service_role;
      SET ROLE service_role;
    `);
    try {
      const inserted = await insertOverlappingAgreement(newExitedAgreement, exitedMember, 'MD-NEW-1');
      assert.equal(inserted.rows[0].id, newExitedAgreement, 'grace-exited member can insert a new overlapping billing agreement');

      await assert.rejects(
        insertOverlappingAgreement(newUnexitedAgreement, unexitedMember, 'MD-NEW-2'),
        /An overlapping membership commitment already exists/,
        'unexited overlapping history row is still rejected',
      );
    } finally {
      await db.query('RESET ROLE');
    }
  } finally {
    await db?.end();
    if (running) execFileSync('pg_ctl', ['-D', harness.data, '-m', 'immediate', '-w', 'stop'], { stdio: 'pipe' });
    await harness.cleanup();
  }
});

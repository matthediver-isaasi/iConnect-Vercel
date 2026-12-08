import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

test('member_start_voided_fence_fix releases voided admin-start rows while keeping paid and unpaid fences intact', { timeout: 120000 }, async () => {
  const h = await createLocalPostgresHarness('member-start-voided-fence-');
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  let db;
  let started = false;

  const tenantId = '10000000-0000-0000-0000-000000000001';
  const voidedMemberId = '20000000-0000-0000-0000-000000000001';
  const unpaidMemberId = '20000000-0000-0000-0000-000000000002';
  const paidMemberId = '20000000-0000-0000-0000-000000000003';

  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', [
      '-D', h.data,
      '-l', path.join(h.root, 'postgres.log'),
      '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`,
      '-w', 'start',
    ]);
    started = true;

    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
    await db.connect();

    await db.query(`
      CREATE ROLE anon;
      CREATE ROLE authenticated;
      CREATE ROLE service_role;
      CREATE TABLE tenant (id uuid PRIMARY KEY);
      CREATE TABLE member (id uuid PRIMARY KEY, tenant_id uuid NOT NULL);
      CREATE TABLE member_membership_history (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL,
        member_id uuid NOT NULL,
        status text,
        payment_status text,
        term_start_date date,
        term_end_date date,
        cancelled_for_switch_at timestamptz
      );
      CREATE TABLE member_membership_start (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL,
        member_id uuid NOT NULL,
        record_id uuid NOT NULL REFERENCES member_membership_history(id),
        quote jsonb NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE TABLE membership_billing_agreements (
        id uuid PRIMARY KEY,
        tenant_id uuid NOT NULL,
        member_id uuid,
        organization_id uuid,
        status text,
        term_start_date date,
        term_end_date date,
        membership_renewal_date date,
        metadata jsonb DEFAULT '{}'::jsonb
      );
      CREATE TABLE member_start_payment_attachment (
        start_id uuid,
        token_id uuid,
        agreement_id uuid,
        plan_id uuid
      );
      CREATE FUNCTION public.member_start_effective_quote(p_start_id uuid) RETURNS jsonb
      LANGUAGE sql STABLE AS $$ SELECT quote FROM public.member_membership_start WHERE id = p_start_id $$;
      CREATE FUNCTION public.member_start_attachment_write(text, text, jsonb, jsonb, uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT false $$;
      CREATE FUNCTION public.member_start_monthly_activation(jsonb, uuid) RETURNS boolean
      LANGUAGE sql STABLE AS $$ SELECT false $$;

      -- Install exact pre-fix live member_start_owner_fence() body from DEST.
      CREATE FUNCTION public.member_start_owner_fence()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path TO 'public', 'pg_temp'
      AS $function$
      DECLARE r record; payload jsonb := to_jsonb(NEW); old_payload jsonb; candidate_start date;
      BEGIN
        IF TG_OP='UPDATE' AND TG_TABLE_NAME='member_membership_history'
          AND EXISTS (SELECT FROM member_membership_start WHERE record_id=OLD.id)
          AND (NEW.id IS DISTINCT FROM OLD.id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
            OR NEW.member_id IS DISTINCT FROM OLD.member_id) THEN
          RAISE EXCEPTION 'Admin-start purchase ownership is immutable';
        END IF;
        IF payload->>'member_id' IS NULL THEN RETURN NEW; END IF;
        PERFORM 1 FROM member WHERE tenant_id=(payload->>'tenant_id')::uuid AND id=(payload->>'member_id')::uuid FOR UPDATE;
        IF TG_OP='UPDATE' THEN old_payload:=to_jsonb(OLD); END IF;
        FOR r IN SELECT s.record_id,member_start_effective_quote(s.id) AS quote,h.payment_status,h.term_end_date
          FROM member_membership_start s JOIN member_membership_history h ON h.id=s.record_id
          WHERE s.tenant_id=(payload->>'tenant_id')::uuid AND s.member_id=(payload->>'member_id')::uuid LOOP
          candidate_start := coalesce(payload->>'term_start_date',
            payload#>>'{quote,simResult,commitment,term_start_date}',
            payload#>>'{quote,simResult,membershipYear,start}',
            payload#>>'{cost_breakdown,commitment,term_start_date}',
            payload#>>'{cost_breakdown,renewalQuote,membershipYear,start}')::date;
          IF member_start_attachment_write(TG_TABLE_NAME,TG_OP,payload,old_payload,r.record_id) THEN CONTINUE; END IF;
          IF TG_TABLE_NAME='member_membership_history' AND r.record_id=(payload->>'id')::uuid THEN
            RETURN NEW;
          ELSIF TG_OP='INSERT' OR (TG_OP='UPDATE' AND EXISTS (
            SELECT FROM unnest(ARRAY['member_id','tenant_id','status','payment_status','stripe_payment_intent_id',
              'term_start_date','term_end_date','membership_renewal_date']) k
            WHERE payload->k IS DISTINCT FROM old_payload->k)) THEN
      IF r.payment_status NOT IN ('paid','voided')
        OR (r.term_end_date >= (now() AT TIME ZONE 'UTC')::date
          AND (candidate_start IS NULL OR candidate_start <= r.term_end_date)) THEN
        RAISE EXCEPTION 'An admin-start purchase already owns this member term; reconcile it before another financial commitment' USING ERRCODE='PT409';
      END IF;
          END IF;
        END LOOP;
        RETURN NEW;
      END $function$;

      CREATE TRIGGER member_start_owner_fence
        BEFORE INSERT OR UPDATE ON public.membership_billing_agreements
        FOR EACH ROW EXECUTE FUNCTION public.member_start_owner_fence();
      REVOKE ALL ON FUNCTION public.member_start_owner_fence() FROM PUBLIC, anon, authenticated;
    `);

    const futureEnd = new Date(Date.now() + 300 * 86400_000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    const afterEnd = new Date(Date.now() + 305 * 86400_000).toISOString().slice(0, 10);

    await db.query('INSERT INTO tenant VALUES ($1)', [tenantId]);
    await db.query(
      'INSERT INTO member VALUES ($1,$4),($2,$4),($3,$4)',
      [voidedMemberId, unpaidMemberId, paidMemberId, tenantId],
    );

    const seedStart = async (memberId, status, paymentStatus, cancelledAt = null) => {
      const hid = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
      await db.query(
        `INSERT INTO member_membership_history(id, tenant_id, member_id, status, payment_status, term_start_date, term_end_date, cancelled_for_switch_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [hid, tenantId, memberId, status, paymentStatus, today, futureEnd, cancelledAt],
      );
      await db.query(
        `INSERT INTO member_membership_start(id, tenant_id, member_id, record_id)
         VALUES (gen_random_uuid(), $1, $2, $3)`,
        [tenantId, memberId, hid],
      );
    };

    await seedStart(voidedMemberId, 'expired_checkout', 'voided', new Date().toISOString());
    await seedStart(unpaidMemberId, 'pending_payment_setup', 'unpaid');
    await seedStart(paidMemberId, 'active', 'paid');

    const insertAgreement = (memberId, startDate) => db.query(
      `INSERT INTO membership_billing_agreements(id, tenant_id, member_id, status, term_start_date)
       VALUES (gen_random_uuid(), $1, $2, 'payment_setup_required', $3)`,
      [tenantId, memberId, startDate],
    );

    // Pre-fix: reproduces the exact bug where a voided admin-start row blocks DD setup.
    await assert.rejects(insertAgreement(voidedMemberId, today), /An admin-start purchase already owns this member term/);

    // Apply migration.
    const migrationSql = readFileSync(
      new URL('./202712300001_member_start_voided_fence_fix.sql', import.meta.url),
      'utf8',
    );
    await db.query(migrationSql);

    // Post-fix: voided admin-start row no longer blocks a new Direct Debit agreement.
    await insertAgreement(voidedMemberId, today);

    // Post-fix: unpaid admin-start row still blocks new agreements.
    await assert.rejects(insertAgreement(unpaidMemberId, today), /An admin-start purchase already owns this member term/);
    await assert.rejects(insertAgreement(unpaidMemberId, afterEnd), /An admin-start purchase already owns this member term/);

    // Post-fix: paid admin-start row still blocks overlapping agreements, but allows post-term renewal.
    await assert.rejects(insertAgreement(paidMemberId, today), /An admin-start purchase already owns this member term/);
    await insertAgreement(paidMemberId, afterEnd);

    // Guard against replay.
    await assert.rejects(db.query(migrationSql), /already installed/);
  } finally {
    if (db) await db.end();
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop']);
    await h.cleanup();
  }
});

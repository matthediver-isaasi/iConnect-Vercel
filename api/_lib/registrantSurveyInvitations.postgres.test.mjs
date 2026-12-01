// Disposable local PostgreSQL only; never SOURCE or DEST. Applies the real
// survey invitation migrations, then the Send Survey (registrant) extension.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

// Minimal PostgREST-style reader over the real schema (select/eq/in/limit).
function sqlBackedReader(db) {
  return { from(table) {
    const where = [], values = []; let limit = '';
    const q = {
      select() { return q; },
      eq(k, v) { values.push(v); where.push(`${k} = $${values.length}`); return q; },
      in(k, v) { values.push(v); where.push(`${k} = ANY($${values.length})`); return q; },
      limit(n) { limit = ` LIMIT ${Number(n)}`; return q; },
      then(resolve, reject) {
        return db.query(`SELECT * FROM ${table}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}${limit}`, values)
          .then(r => ({ data: r.rows, error: null }), error => ({ data: null, error })).then(resolve, reject);
      },
    };
    return q;
  } };
}
const migration = file => readFileSync(`supabase/migrations/${file}`, 'utf8');

test('registrant deliveries authorise personal survey links only once accepted', { timeout: 180000 }, async () => {
  const h = await createLocalPostgresHarness('registrant-invitations-');
  const run = (name, args) => { const r = spawnSync(name, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  let db, started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']); started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' }); await db.connect();
    // Reuse the existing invitation scaffold and production nested RPCs.
    const source = readFileSync('scripts/test-certificate-survey-grants-sql.mjs', 'utf8');
    await db.query(source.match(/await client.query\(`(DO \$roles\$[\s\S]*?)`\);/)[1]);
    await db.query(`CREATE TABLE organization(id uuid PRIMARY KEY,tenant_id uuid);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid,email text,organization_id uuid,
        login_enabled boolean DEFAULT true, membership_paused boolean DEFAULT false);
      ALTER TABLE survey_version ADD COLUMN survey_settings jsonb;
      ALTER TABLE form_submission ADD COLUMN submitted_by_name text, ADD COLUMN member_id uuid,
        ADD COLUMN idempotency_key text, ADD COLUMN ip_address text, ADD COLUMN user_agent text;`);
    await db.query(migration('20260804_survey_form_type_score.sql').match(/CREATE TABLE IF NOT EXISTS survey_answer \([\s\S]*?\n\);/)[0]);
    await db.query(migration('20260804_event_survey_assignment.sql').match(/CREATE OR REPLACE FUNCTION public\.create_survey_submission\([\s\S]*?\n\$fn\$;/)[0]);
    for (const file of ['20261121_certificate_survey_grants.sql', '20261122_campaign_survey_delivery.sql',
      '20261125_survey_invitation_attendee.sql', '20261127_anonymous_survey_completion.sql',
      '20261129_survey_completion_member_tenancy.sql', '20261201_anonymous_survey_source_compatibility.sql',
      '202612310050_registrant_survey_delivery.sql']) await db.query(migration(file));
    const before = {};
    for (const fn of ['create_certificate_survey_submission(jsonb,jsonb,text)', 'accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)']) {
      before[fn] = (await db.query(`SELECT pg_get_functiondef('public.${fn}'::regprocedure) d`)).rows[0].d;
    }
    const sql = migration('202612310051_registrant_survey_invitations.sql');
    await db.query(sql);
    await db.query(sql); // rerun is a no-op, never a double patch
    const after = (await db.query(`SELECT pg_get_functiondef('public.accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)'::regprocedure) d`)).rows[0].d;
    assert.equal(after.split('registrant_delivery_id').length - 1, 1);
    // Certificate and campaign branches are preserved byte-for-byte.
    assert.equal(after.replace(`\n          OR (d.kind='registrant' AND d.id=v_credential.registrant_delivery_id))`, ')'),
      before['accept_anonymous_survey_completion(jsonb,jsonb,uuid,text,text)']);

    const tenant = randomUUID(), form = randomUUID(), version = randomUUID(), event = randomUUID();
    const assignment = randomUUID(), other = randomUUID(), booking = randomUUID();
    const settings = { status: 'published', current_version: 1, response_identity: 'anonymous_dedupe', anonymous_completion_version: 1 };
    await db.query('INSERT INTO tenant VALUES($1)', [tenant]);
    await db.query("INSERT INTO form(id,tenant_id,form_type,is_active,survey_settings) VALUES($1,$2,'survey',true,$3)", [form, tenant, settings]);
    await db.query('INSERT INTO survey_version VALUES($1,$2,$3,1,$4)', [version, tenant, form, settings]);
    await db.query('INSERT INTO event VALUES($1)', [event]);
    for (const id of [assignment, other]) {
      await db.query("INSERT INTO event_survey_assignment(id,tenant_id,form_id,event_type,event_id,status) VALUES($1,$2,$3,'event',$4,'active')", [id, tenant, form, event]);
    }
    await db.query("INSERT INTO booking VALUES($1,$2,$3,'confirmed','guest@example.org')", [booking, tenant, event]);
    const grant = (await db.query(`INSERT INTO certificate_survey_entitlement(tenant_id,booking_source,booking_id,assignment_id,recipient_email,expires_at)
      VALUES($1,'standard',$2,$3,'guest@example.org',now()+interval '1 day') RETURNING id`, [tenant, booking, assignment])).rows[0].id;
    const delivery = async (status = null, opts = {}) => {
      const id = randomUUID();
      await db.query(`INSERT INTO registrant_survey_delivery(id,tenant_id,booking_source,booking_id,assignment_id,recipient,actor,fingerprint)
        VALUES($1,$2,'standard',$3,$4,$5,'admin','fp')`, [id, tenant, booking, opts.assignment || assignment, opts.recipient || 'guest@example.org']);
      return id;
    };
    const resolve = (id, status) => db.query('UPDATE registrant_survey_delivery SET status=$2,updated_at=now() WHERE id=$1', [id, status]);
    const credential = (deliveryId, hash, entitlement = grant) => db.query(`INSERT INTO certificate_survey_credential(entitlement_id,registrant_delivery_id,token_hash,expires_at)
      VALUES($1,$2,$3,now()+interval '1 day') RETURNING id`, [entitlement, deliveryId, hash]);

    // Delivery evidence starts pending, normalised, and is immutable once resolved.
    await assert.rejects(db.query(`INSERT INTO registrant_survey_delivery(id,tenant_id,booking_source,booking_id,assignment_id,recipient,actor,fingerprint,status)
      VALUES($1,$2,'standard',$3,$4,'guest@example.org','admin','fp','accepted')`, [randomUUID(), tenant, booking, assignment]), /must start pending/);
    await assert.rejects(delivery(null, { recipient: 'Guest@Example.org' }), /must start pending/);
    const scratch = await delivery();
    await resolve(scratch, 'unknown');
    await assert.rejects(db.query("UPDATE registrant_survey_delivery SET fingerprint='x' WHERE id=$1", [scratch]), /immutable/);
    await resolve(scratch, 'failed');
    await assert.rejects(resolve(scratch, 'accepted'), /immutable/);

    // Credentials need a pending delivery for the same assignment and recipient.
    const wrongAssignment = await delivery(null, { assignment: other });
    await assert.rejects(credential(wrongAssignment, '1'.repeat(64)), /pending delivery/);
    await resolve(wrongAssignment, 'failed');
    const pending = await delivery();
    await assert.rejects(db.query(`INSERT INTO certificate_survey_credential(entitlement_id,registrant_delivery_id,delivery_id,token_hash,expires_at)
      VALUES($1,$2,$2,$3,now()+interval '1 day')`, [grant, pending, '2'.repeat(64)]));
    await credential(pending, 'a'.repeat(64));
    await assert.rejects(db.query('UPDATE certificate_survey_credential SET registrant_delivery_id=$1', [wrongAssignment]), /immutable/);

    const payload = { tenant_id: tenant, form_id: form, survey_version_id: version, survey_assignment_id: assignment, event_id: event, submission_data: { rating: 5 } };
    const answer = { tenant_id: tenant, form_id: form, survey_version_id: version, field_id: 'rating', raw_score: 5 };
    // Signed out: no member, only the personal invitation.
    const accept = (hash, key) => db.query('SELECT accept_anonymous_survey_completion($1,$2,NULL,$3,$4) result',
      [payload, JSON.stringify([answer]), hash, key.repeat(64)]);
    await assert.rejects(accept('a'.repeat(64), 'a'), /invitation unavailable/, 'pending delivery must not authorise');
    await resolve(pending, 'failed');
    await assert.rejects(accept('a'.repeat(64), 'a'), /invitation unavailable/, 'failed delivery must not authorise');

    // A resend reuses the same entitlement with a fresh delivery and link.
    const sent = await delivery();
    await credential(sent, 'b'.repeat(64));
    await resolve(sent, 'accepted');
    const result = (await accept('b'.repeat(64), 'b')).rows[0].result;
    assert.equal(result.replayed, false);
    const entitlement = (await db.query('SELECT completed_at,response_id FROM certificate_survey_entitlement WHERE id=$1', [grant])).rows[0];
    assert.ok(entitlement.completed_at); assert.equal(entitlement.response_id, null);
    const row = (await db.query('SELECT * FROM form_submission')).rows[0];
    for (const k of ['member_id', 'submitted_by_name', 'submitted_by_email', 'ip_address', 'user_agent', 'idempotency_key']) assert.equal(row[k], null);
    assert.equal(row.is_anonymous, true);

    // A later resend cannot reopen the completed entitlement.
    const resend = await delivery();
    await credential(resend, 'c'.repeat(64));
    await resolve(resend, 'accepted');
    await assert.rejects(accept('c'.repeat(64), 'c'), /already completed|unavailable/);
    assert.equal((await db.query('SELECT count(*)::int n FROM form_submission')).rows[0].n, 1);

    // Identified surveys accept a registrant invitation through the certificate RPC.
    const identifiedAssignment = randomUUID();
    const identifiedSettings = { status: 'published', current_version: 1, response_identity: 'identified' };
    const identifiedForm = randomUUID(), identifiedVersion = randomUUID();
    await db.query("INSERT INTO form(id,tenant_id,form_type,is_active,survey_settings) VALUES($1,$2,'survey',true,$3)", [identifiedForm, tenant, identifiedSettings]);
    await db.query('INSERT INTO survey_version VALUES($1,$2,$3,1,$4)', [identifiedVersion, tenant, identifiedForm, identifiedSettings]);
    await db.query("INSERT INTO event_survey_assignment(id,tenant_id,form_id,event_type,event_id,status) VALUES($1,$2,$3,'event',$4,'active')", [identifiedAssignment, tenant, identifiedForm, event]);
    const identifiedGrant = (await db.query(`INSERT INTO certificate_survey_entitlement(tenant_id,booking_source,booking_id,assignment_id,recipient_email,expires_at)
      VALUES($1,'standard',$2,$3,'guest@example.org',now()+interval '1 day') RETURNING id`, [tenant, booking, identifiedAssignment])).rows[0].id;
    const identifiedDelivery = await delivery(null, { assignment: identifiedAssignment });
    await credential(identifiedDelivery, 'd'.repeat(64), identifiedGrant);
    const submit = () => db.query('SELECT * FROM create_certificate_survey_submission($1,$2,$3)', [
      { tenant_id: tenant, form_id: identifiedForm, survey_version_id: identifiedVersion, survey_assignment_id: identifiedAssignment, event_id: event, complex_event_id: null, submission_data: {} },
      '[]', 'd'.repeat(64)]);
    await assert.rejects(submit(), /unavailable/);
    await resolve(identifiedDelivery, 'accepted');
    await submit();
    assert.ok((await db.query('SELECT completed_at FROM certificate_survey_entitlement WHERE id=$1', [identifiedGrant])).rows[0].completed_at);

    // Certificate and campaign credentials still use their own ledgers.
    const certDelivery = randomUUID(), certAssignment = randomUUID();
    await db.query("INSERT INTO event_survey_assignment(id,tenant_id,form_id,event_type,event_id,status) VALUES($1,$2,$3,'event',$4,'active')", [certAssignment, tenant, form, event]);
    await db.query("INSERT INTO attendee_cpd_certificate_delivery VALUES($1,$2,'standard',$3,'pending')", [certDelivery, tenant, booking]);
    const certGrant = (await db.query(`INSERT INTO certificate_survey_entitlement(tenant_id,booking_source,booking_id,assignment_id,recipient_email,expires_at)
      VALUES($1,'standard',$2,$3,'guest@example.org',now()+interval '1 day') RETURNING id`, [tenant, booking, certAssignment])).rows[0].id;
    await db.query(`INSERT INTO certificate_survey_credential(entitlement_id,delivery_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 day')`, [certGrant, certDelivery, 'e'.repeat(64)]);
    await db.query("UPDATE attendee_cpd_certificate_delivery SET status='accepted' WHERE id=$1", [certDelivery]);
    await db.query('SELECT accept_anonymous_survey_completion($1,$2,NULL,$3,$4)', [{ ...payload, survey_assignment_id: certAssignment }, JSON.stringify([answer]), 'e'.repeat(64), 'e'.repeat(64)]);
    assert.ok((await db.query('SELECT completed_at FROM certificate_survey_entitlement WHERE id=$1', [certGrant])).rows[0].completed_at);
    // A registrant UUID cannot stand in for a certificate delivery.
    const forged = await delivery(null, { assignment: certAssignment });
    await resolve(forged, 'accepted');
    await assert.rejects(db.query(`INSERT INTO certificate_survey_credential(entitlement_id,delivery_id,token_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 day')`,
      [certGrant, forged, 'f'.repeat(64)]));

    // Profile confirmation honours the registrant delivery status.
    const member = randomUUID();
    await db.query("INSERT INTO member(id,tenant_id,email) VALUES($1,$2,'guest@example.org')", [member, tenant]);
    const confirmAssignment = randomUUID();
    await db.query("INSERT INTO event_survey_assignment(id,tenant_id,form_id,event_type,event_id,status) VALUES($1,$2,$3,'event',$4,'active')", [confirmAssignment, tenant, form, event]);
    const confirmGrant = (await db.query(`INSERT INTO certificate_survey_entitlement(tenant_id,booking_source,booking_id,assignment_id,recipient_email,expires_at)
      VALUES($1,'standard',$2,$3,'guest@example.org',now()+interval '1 day') RETURNING id`, [tenant, booking, confirmAssignment])).rows[0].id;
    const confirmDelivery = await delivery(null, { assignment: confirmAssignment });
    const confirmCredential = (await credential(confirmDelivery, '9'.repeat(64), confirmGrant)).rows[0].id;
    const confirm = async () => {
      const revisions = (await db.query(`SELECT (SELECT survey_invitation_revision FROM booking WHERE id=$1) b,
        (SELECT survey_invitation_revision FROM certificate_survey_entitlement WHERE id=$2) e,
        (SELECT survey_invitation_revision FROM member WHERE id=$3) m`, [booking, confirmGrant, member])).rows[0];
      return db.query('SELECT confirm_survey_invitation_attendee($1,$2,$3,$4,$5,$6,$7,$8)',
        [tenant, confirmGrant, confirmCredential, member, revisions.b, revisions.e, revisions.m, '0'.repeat(64)]);
    };
    await assert.rejects(confirm(), /authority changed/);
    await resolve(confirmDelivery, 'accepted');
    await confirm();

    // An attendee who answered through the ordinary member route first: the
    // read-only participation check sees it in the real schema, for both the
    // enhanced anonymous ledger and identified member responses.
    const { hasPriorSurveyParticipation } = await import('./registrantSurveyEmail.js');
    const supa = sqlBackedReader(db);
    const memberAssignment = randomUUID();
    await db.query("INSERT INTO event_survey_assignment(id,tenant_id,form_id,event_type,event_id,status) VALUES($1,$2,$3,'event',$4,'active')", [memberAssignment, tenant, form, event]);
    const scope = { tenantId: tenant, formId: form, assignmentId: memberAssignment, recipient: 'guest@example.org' };
    process.env.SESSION_SECRET ||= 'test-secret';
    assert.equal(await hasPriorSurveyParticipation(supa, scope), false);
    await db.query('SELECT accept_anonymous_survey_completion($1,$2,$3,NULL,$4)',
      [{ ...payload, survey_assignment_id: memberAssignment }, JSON.stringify([answer]), member, '7'.repeat(64)]);
    assert.equal(await hasPriorSurveyParticipation(supa, scope), true);
    // Identified member response (no completion ledger row).
    const identifiedMemberAssignment = randomUUID();
    await db.query("INSERT INTO event_survey_assignment(id,tenant_id,form_id,event_type,event_id,status) VALUES($1,$2,$3,'event',$4,'active')", [identifiedMemberAssignment, tenant, identifiedForm, event]);
    const identifiedScope = { tenantId: tenant, formId: identifiedForm, assignmentId: identifiedMemberAssignment, recipient: 'guest@example.org' };
    assert.equal(await hasPriorSurveyParticipation(supa, identifiedScope), false);
    // A registered member with no response is not blocked.
    assert.equal(await hasPriorSurveyParticipation(supa, identifiedScope), false);
    // Signed-in identified responses persist the member's normalised email.
    await db.query("INSERT INTO form_submission(tenant_id,form_id,survey_assignment_id,submitted_by_email,submission_data) VALUES($1,$2,$3,'guest@example.org','{}')",
      [tenant, identifiedForm, identifiedMemberAssignment]);
    assert.equal(await hasPriorSurveyParticipation(supa, identifiedScope), true);
    // Anonymous answers themselves stay unlinked from the attendee.
    const anonymousRows = (await db.query('SELECT submitted_by_email FROM form_submission WHERE form_id=$1 AND survey_assignment_id=$2', [form, memberAssignment])).rows;
    assert.deepEqual(anonymousRows, [{ submitted_by_email: null }]);

    // Service-only surfaces stay locked down.
    for (const role of ['anon', 'authenticated']) {
      await db.query(`SET ROLE ${role}`);
      await assert.rejects(db.query('SELECT * FROM survey_invitation_delivery'), /permission denied/);
      await assert.rejects(accept('b'.repeat(64), 'z'), /permission denied/);
      await db.query('RESET ROLE');
    }
  } finally {
    await db?.end();
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop'], { encoding: 'utf8' });
    await h.cleanup();
  }
});

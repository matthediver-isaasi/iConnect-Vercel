import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { build } from 'esbuild';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { NATIVE_SURVEY_CONTRACT } from '../../shared/nativeSurveyContract.js';

// Prevent any ambient session/provider/database access. Real PostgreSQL and real
// published/assigned fixtures are used below; only HTTP authentication is injected.
const compiled = await build({ entryPoints: ['api/_lib/nativeSurvey.js', 'api/_routes/public/survey-assignment/[token].js',
  'api/mobile/survey-attempt.js'], bundle: true, write: false, outdir: '/tmp/native-survey-bundles',
  platform: 'node', format: 'esm', packages: 'external',
  plugins: [{ name: 'no-ambient-services', setup(p) {
    p.onResolve({ filter: /\/(session|database)\.js$/ }, args => ({
      path: args.path.match(/([^/]+)\.js$/)[1], namespace: 'isolated',
    }));
    p.onLoad({ filter: /.*/, namespace: 'isolated' }, args => ({ contents: args.path === 'database'
      ? 'export const supabase=null;' : 'export const getSession=async()=>null,getSessionMember=async()=>null,getSessionTenantUser=async()=>null;' }));
  } }],
});
// Use files inside the project for external package resolution, but retain no
// generated code in Git. Dynamic imports of data URLs cannot resolve packages.
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
const bundleDir = await mkdtemp(path.resolve('node_modules/.native-survey-test-'));
const modules = {};
for (const file of compiled.outputFiles) {
  const name = file.path.includes('survey-assignment') ? 'assignment' : file.path.endsWith('survey-attempt.js') ? 'recovery' : 'native';
  const destination = path.join(bundleDir, `${name}.mjs`); await writeFile(destination, file.text);
  modules[name] = await import(destination);
}
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sql = filename => readFileSync(new URL(filename, import.meta.url), 'utf8');
const realFunction = (source, name) => {
  const matches = [...source.matchAll(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\([\\s\\S]*?\\$fn\\$;`, 'g'))];
  assert.ok(matches.length, `Source function ${name} must exist`);
  return matches.at(-1)[0];
};
function adapter(client) {
  return {
    from(table) {
      assert.match(table, /^[a-z_]+$/); const filters = []; let projection = '*';
      const query = {
        select(value) { projection = value; return query; },
        eq(column, value) { assert.match(column, /^[a-z_]+$/); filters.push([column, value]); return query; },
        async maybeSingle() {
          try {
            assert.match(projection, /^(?:\*|[a-z_, ]+)$/);
            const result = await client.query(`SELECT ${projection} FROM public.${table} WHERE ${
              filters.map(([key], i) => `${key}=$${i + 1}`).join(' AND ')} LIMIT 2`, filters.map(([, v]) => v));
            return { data: result.rows[0] || null, error: null };
          } catch (error) { return { data: null, error }; }
        },
      }; return query;
    },
    async rpc(name, args = {}) {
      assert.match(name, /^[a-z_]+$/);
      const names = Object.keys(args);
      for (const key of names) assert.match(key, /^[a-z_]+$/);
      try {
        await client.query('SET ROLE service_role');
        const result = await client.query(`SELECT public.${name}(${names.map((key, i) => `${key}=>$${i + 1}`).join(',')}) AS value`,
          Object.values(args).map(value => value !== null && typeof value === 'object' ? JSON.stringify(value) : value));
        return { data: result.rows[0].value, error: null };
      } catch (error) {
        console.error('Isolated PostgreSQL RPC failed:', name, error.message, error.where);
        return { data: null, error };
      }
      finally { await client.query('RESET ROLE'); }
    },
  };
}
const response = () => ({ statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; },
  status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; } });

test('real published questionnaire and two genuine session assignments: atomic acceptance, replay and private recovery', async t => {
  const h = await createLocalPostgresHarness('native-session-survey-');
  let db, started = false;
  const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'),
      '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']); started = true;
    db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' }); await db.connect();
    await db.query(`
      CREATE SCHEMA extensions; CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon,authenticated,service_role;
      CREATE TABLE tenant(id uuid PRIMARY KEY);
      CREATE TABLE form(id uuid PRIMARY KEY,tenant_id uuid,form_type text,is_active boolean DEFAULT true,
        name text,layout_type text DEFAULT 'standard',allow_save_continue_later boolean DEFAULT false,
        entity_pipelines jsonb DEFAULT '[]',fields jsonb DEFAULT '[]',pages jsonb DEFAULT '[]',
        visibility_rules jsonb DEFAULT '[]',survey_settings jsonb DEFAULT '{}',
        survey_audit_log jsonb DEFAULT '[]',deactivate_at timestamptz);
      CREATE TABLE member(id uuid PRIMARY KEY,tenant_id uuid,email text);
      CREATE TABLE complex_event(id uuid PRIMARY KEY,tenant_id uuid,timezone text,title text,start_date timestamptz);
      CREATE TABLE complex_event_session(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,
        title text,start_time timestamptz,end_time timestamptz,complex_event_track_id uuid);
      CREATE TABLE complex_event_ticket_class(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,
        all_tracks boolean,linked_track_ids jsonb,all_days boolean,valid_days jsonb);
      CREATE TABLE complex_event_booking(id uuid PRIMARY KEY,tenant_id uuid,event_id uuid,status text,ticket_class_id text,attendee_email text);
      CREATE TABLE complex_event_session_track(complex_event_session_id uuid,complex_event_track_id uuid);
      CREATE TABLE complex_event_session_checkin(id uuid PRIMARY KEY,tenant_id uuid,complex_event_id uuid,
        session_id uuid,booking_id uuid,checked_in_at timestamptz);
      CREATE TABLE event_survey_assignment(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,form_id uuid,
        survey_version_id uuid,survey_version_number integer,event_type text,event_id uuid,complex_event_id uuid,
        event_title text,event_start_date timestamptz,opens_at timestamptz,closes_at timestamptz,
        status text,access_mode text,token text UNIQUE,created_by text);
      CREATE TABLE form_submission(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,form_id uuid,
        form_name text,survey_assignment_id uuid,complex_event_id uuid,event_id uuid,submission_data jsonb,
        submitted_by_email text,submitted_by_name text,member_id uuid,is_anonymous boolean DEFAULT false,
        survey_respondent_key text,survey_version_id uuid,survey_score_weighted numeric,
        survey_score_unweighted numeric,status text DEFAULT 'pending');
      CREATE UNIQUE INDEX response_once ON form_submission(form_id,survey_respondent_key) WHERE survey_respondent_key IS NOT NULL;
      CREATE TABLE certificate_survey_credential(token_hash text,revoked_at timestamptz,expires_at timestamptz,
        entitlement_id uuid,delivery_id uuid,campaign_delivery_id uuid);
      CREATE TABLE certificate_survey_entitlement(id uuid,tenant_id uuid,assignment_id uuid,recipient_email text,
        completed_at timestamptz,revoked_at timestamptz,expires_at timestamptz,booking_id uuid,booking_source text,
        response_id uuid,anonymous_completion_version integer);
    `);
    const base = sql('./20260804_survey_form_type_score.sql');
    const tables = base.slice(base.indexOf('CREATE TABLE IF NOT EXISTS survey_version'),
      base.indexOf('-- 4) form_submission'));
    await db.query(tables);
    await db.query(base.slice(base.indexOf('CREATE OR REPLACE FUNCTION public.survey_version_immutable'),
      base.indexOf('-- publish_survey:')));
    await db.query(realFunction(base, 'publish_survey'));
    await db.query(realFunction(sql('./20260804_event_survey_assignment.sql'), 'create_survey_submission'));
    await db.query(sql('./20261127_anonymous_survey_completion.sql'));
    await db.query(sql('./20261201_anonymous_survey_source_compatibility.sql'));
    await db.query(sql('./202712260001_session_surveys.sql'));
    await db.query(sql('./202712270001_native_survey_contract.sql'));
    const tenant = { id: id(1), slug: 'synthetic' }, formId = id(2), event = id(3), member = { id: id(4), tenant_id: id(1), email: 'delegate@example.invalid' };
    const booking = id(5), ticket = id(6), s1 = id(7), s2 = id(8);
    await db.query('INSERT INTO tenant VALUES($1)', [tenant.id]);
    await db.query(`INSERT INTO form(id,tenant_id,form_type,name) VALUES($1,$2,'survey','Feedback')`, [formId, tenant.id]);
    await db.query('INSERT INTO member VALUES($1,$2,$3)', [member.id, tenant.id, member.email]);
    await db.query(`INSERT INTO complex_event VALUES($1,$2,'Europe/London','Synthetic conference',now())`, [event, tenant.id]);
    for (const sid of [s1, s2]) await db.query(`INSERT INTO complex_event_session VALUES($1,$2,$3,'Synthetic session',
      now()-interval '2 hours',now()-interval '1 hour',NULL)`, [sid, tenant.id, event]);
    await db.query(`INSERT INTO complex_event_ticket_class VALUES($1,$2,$3,true,'[]',true,'[]')`, [ticket, tenant.id, event]);
    await db.query(`INSERT INTO complex_event_booking VALUES($1,$2,$3,'confirmed',$4,$5)`, [booking, tenant.id, event, ticket, member.email]);
    const fields = [{ id: 'rating', type: 'score', label: 'Rating', required: true },
      { id: 'comment', type: 'textarea', label: 'Suggestions', required: true },
      { id: 'again', type: 'boolean', label: 'Again', required: true }];
    const publish = async (settings, nextFields = fields) => (await db.query(
      'SELECT publish_survey($1,$2,$3,$4,$5,$6,$7) result', [tenant.id, formId, JSON.stringify(nextFields), '[]', '[]', settings, 'isolated-test'])).rows[0].result;
    await publish({ response_identity: 'identified', one_submission_per_respondent: true });
    const assignments = (await db.query('SELECT * FROM session_survey_assign($1,$2,false)',
      [{ tenant_id: tenant.id, form_id: formId, complex_event_id: event, access_mode: 'authenticated' }, [s1, s2]])).rows;
    const apiDB = adapter(db);
    const context = async (_db, _req, a) => ({ booking: { id: booking }, session: { id: a.session_id, title: 'Synthetic session' },
      state: { canView: true, canAnswer: true, canSubmit: true } });
    const getSession = async () => ({ data: { tenantId: tenant.id, memberId: member.id, authMethod: 'bearer' } });
    const deps = { db: apiDB, tenant, getSession, getSessionMember: async () => member, sessionSurveyContext: context,
      resolveFormAccess: async () => ({ allowed: true }), respondentSecret: 'isolated-test-only-not-a-credential' };
    await t.test('submission counters do not invalidate a published snapshot, but processing changes do', () => {
      const form = { id: formId, submission_count: 0, structured_actions: { version: 1, actions: [] } };
      const snapshot = { id: id(98), fields, pages: [], visibility_rules: [], survey_settings: {} };
      const before = modules.native.nativeSnapshot(form, snapshot);
      assert.deepEqual(modules.native.nativeSnapshot({ ...form, submission_count: 1 }, snapshot), before);
      assert.notEqual(modules.native.nativeSnapshot({
        ...form, structured_actions: { version: 1, actions: [{ type: 'configured' }] },
      }, snapshot).hash, before.hash);
      assert.equal(Object.hasOwn(modules.native.nativeSurveyGuard(form), 'submission_count'), false);
    });
    async function questionnaire(a) {
      const res = response();
      await modules.assignment.default({ method: 'GET', query: { token: a.token }, headers: {} }, res, {
        supabase: apiDB, resolveTenant: async () => tenant, getSession, getSessionMember: async () => member,
        sessionSurveyContext: context,
      });
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      return res.body;
    }
    async function payload(a) {
      const q = await questionnaire(a);
      assert.equal(q.native_contract.compatible, true, JSON.stringify(q.native_contract));
      assert.equal(q.native_contract.attemptsAvailable, true);
      return { native_contract: NATIVE_SURVEY_CONTRACT, form_id: formId, assignment_token: a.token,
        expected_snapshot: q.native_contract.publishedSnapshot, idempotency_key: randomUUID(),
        submission_data: { rating: { score: 4 }, comment: 'Synthetic feedback', again: false } };
    }
    async function submit(body, overrides = {}) {
      const res = response(); await modules.native.submitNativeSurvey({ body, headers: {} }, res, { ...deps, ...overrides }); return res;
    }
    async function recover(body, overrides = {}) {
      const res = response(), { submission_data, form_id, ...request } = body;
      await modules.recovery.default({ method: 'POST', body: request, headers: {} }, res, { ...deps, ...overrides }); return res;
    }
    const [a1, a2] = assignments;
    const first = await payload(a1), second = await payload(a2);
    await t.test('two sessions reuse the real published form, with separate accepted responses and scored rows', async () => {
      assert.equal(first.expected_snapshot.id, second.expected_snapshot.id);
      for (const body of [first, second]) assert.equal((await submit(body)).body.outcome, 'accepted');
      assert.equal((await db.query('SELECT count(*) FROM form_submission')).rows[0].count, '2');
      assert.equal((await db.query('SELECT count(*) FROM survey_answer')).rows[0].count, '2');
      assert.equal((await recover(first)).body.outcome, 'accepted');
    });
    await t.test('linked team/member principal binds native retries and recovery to the same verified member', async () => {
      const linked = {
        getSession: async () => ({ data: { tenantId: tenant.id, userType: 'tenant_user', authMethod: 'bearer' } }),
        getSessionMember: async () => null,
        getSessionTenantUser: async () => ({ _sessionTenantId: tenant.id }),
        readLinkedMember: async () => member,
      };
      assert.equal((await submit(first, linked)).body.outcome, 'accepted');
      assert.equal((await recover(first, linked)).body.outcome, 'accepted');
      const denied = await recover(first, { ...linked, readLinkedMember: async () => null });
      assert.equal(denied.statusCode, 403);
      assert.equal(denied.body.code, 'MEMBER_IDENTITY_REQUIRED');
      const outage = await recover(first, {
        getSessionMember: async () => { throw new Error('Private fixture failure'); },
      });
      assert.equal(outage.statusCode, 503);
      assert.equal(outage.body.code, 'SURVEY_IDENTITY_UNAVAILABLE');
      assert.equal(JSON.stringify(outage.body).includes('Private fixture failure'), false);
    });
    await t.test('retries are immutable and cannot be reused across assignment, tenant, principal or snapshot', async () => {
      assert.equal((await submit({ ...first, submission_data: { ...first.submission_data, comment: 'changed' } })).body.code, 'ATTEMPT_PAYLOAD_CONFLICT');
      assert.equal((await submit({ ...second, idempotency_key: first.idempotency_key })).body.code, 'ATTEMPT_CONTEXT_CONFLICT');
      const other = { ...member, id: id(40) };
      assert.equal((await recover(first, { getSessionMember: async () => other })).body.code, 'ATTEMPT_CONTEXT_CONFLICT');
      const foreign = { ...modules.native.nativeAttemptScope(first, tenant.id, member.id, a1.id), tenant_id: id(99) };
      assert.equal((await modules.native.nativeReceipt(apiDB, foreign)).code, 'ATTEMPT_CONTEXT_CONFLICT');
      assert.equal((await recover({ ...first, expected_snapshot: { ...first.expected_snapshot, id: id(99) } })).body.code, 'ATTEMPT_CONTEXT_CONFLICT');
    });
    await t.test('snapshot enforcement is atomic when publication changes after the HTTP preflight', async () => {
      const body = await payload(a1);
      let raced = false;
      const racingDB = { ...apiDB, async rpc(name, args) {
        if (name === 'native_survey_attempt' && !raced) {
          raced = true;
          await publish({ response_identity: 'identified', one_submission_per_respondent: true },
            [...fields, { id: 'racing', type: 'text', label: 'Racing publication' }]);
        }
        return apiDB.rpc(name, args);
      } };
      const result = await submit(body, { db: racingDB });
      assert.equal(result.statusCode, 409);
      assert.equal(result.body.code, 'STALE_SNAPSHOT');
      assert.equal((await db.query('SELECT count(*) FROM form_submission')).rows[0].count, '2');
      await assert.rejects(db.query(`UPDATE survey_version SET fields='[]'`), /immutable/);
    });
    const pendingOld = await payload(a1);
    await t.test('stale publication is rejected, but accepted retries survive later publications and cancellation', async () => {
      await publish({ response_identity: 'identified', one_submission_per_respondent: true }, [...fields, { id: 'extra', type: 'text', label: 'Extra' }]);
      const stale = await submit(pendingOld);
      assert.equal(stale.statusCode, 409); assert.equal(stale.body.code, 'STALE_SNAPSHOT');
      await db.query(`UPDATE complex_event_booking SET status='cancelled'`);
      const saved = await submit(first);
      assert.equal(saved.body.outcome, 'accepted'); assert.equal(saved.body.replayed, true);
      assert.equal((await recover(first)).body.outcome, 'accepted');
      assert.equal((await db.query('SELECT count(*) FROM form_submission')).rows[0].count, '2');
    });
    await t.test('eligibility is checked inside acceptance, even if HTTP preflight races a cancellation', async () => {
      const body = await payload(a1), result = await submit(body); // injected preflight still says allowed
      assert.equal(result.body.outcome, 'not_accepted');
      assert.equal(result.body.code, 'SESSION_SURVEY_STATE_CHANGED');
      assert.equal((await recover(body)).body.outcome, 'not_accepted');
      const unknown = await recover({ ...body, idempotency_key: randomUUID() });
      assert.equal(unknown.body.outcome, 'unresolved'); // not false proof of absence
      await db.query(`UPDATE complex_event_booking SET status='confirmed'`);
    });
    await t.test('ordinary duplicate is confirmed only by existing scoped response evidence', async () => {
      const result = await submit(await payload(a1));
      assert.equal(result.body.outcome, 'confirmed_duplicate');
      assert.equal((await db.query('SELECT count(*) FROM form_submission')).rows[0].count, '2');
    });
    await t.test('anonymous acceptance and recovery never expose answer IDs or bridge identity to answer rows', async () => {
      await publish({ response_identity: 'anonymous_dedupe', anonymous_completion_version: 1, one_submission_per_respondent: true });
      const anon = await payload(a1);
      const accepted = await submit(anon);
      assert.equal(accepted.body.outcome, 'accepted', JSON.stringify(accepted.body));
      const recovered = await recover(anon);
      assert.equal(recovered.body.outcome, 'accepted');
      assert.doesNotMatch(JSON.stringify(recovered.body), /submission_id|response_id|answer|email|member|payload_mac/);
      const saved = (await db.query('SELECT * FROM form_submission WHERE is_anonymous')).rows[0];
      assert.equal(saved.member_id, null); assert.equal(saved.submitted_by_email, null); assert.equal(saved.survey_respondent_key, null);
      assert.equal((await submit({ ...anon, submission_data: { ...anon.submission_data, comment: 'different' } })).body.code, 'ATTEMPT_PAYLOAD_CONFLICT');
      assert.equal((await submit(await payload(a1))).body.outcome, 'confirmed_duplicate');
      assert.equal((await submit(await payload(a2))).body.outcome, 'accepted');
      assert.equal((await db.query('SELECT count(*) FROM form_submission WHERE is_anonymous')).rows[0].count, '2');
      await db.query(`UPDATE complex_event_booking SET status='cancelled'`);
      assert.equal((await submit(anon)).body.outcome, 'accepted');
    });
    await t.test('expiry returns unresolved and retains an unlinkable key tombstone that prevents reuse', async () => {
      const scope = modules.native.nativeAttemptScope(first, tenant.id, member.id, a1.id);
      await db.query(`UPDATE native_survey_attempt SET expires_on=current_date-1 WHERE key_hash=$1`, [scope.key_hash]);
      assert.equal((await recover(first)).body.code, 'ATTEMPT_EXPIRED');
      const r = (await db.query('SELECT * FROM native_survey_attempt WHERE key_hash=$1', [scope.key_hash])).rows[0];
      for (const key of ['tenant_id', 'member_id', 'assignment_id', 'snapshot_id', 'snapshot_hash', 'payload_mac']) assert.equal(r[key], null);
      assert.equal((await submit(first)).body.outcome, 'unresolved');
    });
    await t.test('direct table/column reads are denied and only service role can call RPCs', async () => {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        assert.equal((await db.query(`SELECT has_table_privilege($1,'native_survey_attempt','SELECT') ok`, [role])).rows[0].ok, false);
        assert.equal((await db.query(`SELECT has_any_column_privilege($1,'native_survey_attempt','SELECT') ok`, [role])).rows[0].ok, false);
        assert.equal((await db.query(`SELECT has_function_privilege($1,'native_survey_attempt(jsonb,jsonb,jsonb,jsonb,uuid,text)','EXECUTE') ok`, [role])).rows[0].ok, role === 'service_role');
      }
    });
    await t.test('recovery waits for an in-flight receipt transaction rather than claiming non-acceptance', async () => {
      const scope = modules.native.nativeAttemptScope({ ...first, idempotency_key: randomUUID() }, tenant.id, member.id, a1.id);
      const other = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
      await other.connect();
      try {
        await db.query('BEGIN');
        await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('native-survey:'||$1,0))`, [scope.key_hash]);
        const wait = modules.native.nativeReceipt(adapter(other), scope);
        const race = await Promise.race([wait.then(() => 'finished'), new Promise(resolve => setTimeout(() => resolve('waiting'), 30))]);
        assert.equal(race, 'waiting');
        await db.query(`INSERT INTO native_survey_attempt(key_hash,tenant_id,member_id,assignment_id,
          snapshot_id,snapshot_hash,payload_mac,outcome,code) VALUES($1,$2,$3,$4,$5,$6,$7,'accepted','ACCEPTED')`,
        [scope.key_hash, tenant.id, member.id, a1.id, scope.snapshot_id, scope.snapshot_hash, 'a'.repeat(64)]);
        await db.query('COMMIT');
        assert.equal((await wait).outcome, 'accepted');
      } finally { await db.query('ROLLBACK'); await other.end(); }
    });
    await t.test('authentication, forbidden data, wrong method and lost transport fail without inventing acceptance', async () => {
      await assert.rejects(submit(first, { getSession: async () => null }), { status: 401 });
      await assert.rejects(submit({ ...first, member_id: member.id }), { status: 400 });
      const res = response();
      await modules.recovery.default({ method: 'GET', headers: {} }, res, deps);
      assert.equal(res.statusCode, 405);
      const req = { ...first, idempotency_key: randomUUID() };
      const failedDB = { ...apiDB, rpc: async () => ({ data: null, error: { code: 'TRANSPORT_FAILED' } }) };
      await assert.rejects(submit(req, { db: failedDB }), { status: 503, code: 'ATTEMPT_UNRESOLVED' });
    });
  } finally {
    if (db) await db.end();
    if (started) spawnSync('pg_ctl', ['-D', h.data, '-m', 'immediate', 'stop'], { encoding: 'utf8' });
    await h.cleanup(); await rm(bundleDir, { recursive: true, force: true });
  }
});

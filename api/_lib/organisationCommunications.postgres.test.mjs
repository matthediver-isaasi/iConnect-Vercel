import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';
import { eid } from '../../tests/fixtures/organisationEngagementDb.mjs';

const migrationPath = 'supabase/migrations/20261207120000_organisation_communications_read.sql';
test('organisation EMS read function on isolated PostgreSQL: evidence, authority and growth', { timeout: 90000 }, async t => {
  const h = await createLocalPostgresHarness('org-ems-');
  const run = (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const db = new pg.Client({ host: h.socket, port: h.port, user: 'postgres', database: 'postgres' });
  let started = false;
  const insert = async (table, rows) => {
    if (rows.length) await db.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(null::${table}, $1::jsonb)`, [JSON.stringify(rows)]);
  };
  const member = (id, extra = {}) => ({ id: eid(id), tenant_id: eid(1), organization_id: eid(10),
    email: `person${id}@example.test`, login_enabled: true, ...extra });
  const recipient = (id, extra = {}) => ({ id: eid(id), campaign_id: eid(50), member_id: eid(20),
    email: 'person20@example.test', status: 'sent', sent_at: '2026-12-01T12:00:00Z', ...extra });
  const read = async (patch = {}) => {
    const p = { tenant: eid(1), org: eid(10), disabled: false, member: null, start: null, end: null, page: 1,
      currentStart: '2026-12-01', currentEnd: '2026-12-07', previousStart: '2026-11-24', previousEnd: '2026-11-30',
      asOf: '2026-12-07T12:00:00Z', ...patch };
    return (await db.query('SELECT public.crm_organisation_communications_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) AS result',
      Object.values(p))).rows[0].result;
  };
  const reset = async () => {
    await db.query('TRUNCATE member, organization, email_campaign, email_campaign_recipient, email_event');
    await insert('organization', [{ id: eid(10), tenant_id: eid(1) }, { id: eid(11), tenant_id: eid(2) },
      { id: eid(12), tenant_id: eid(1) }]);
    await insert('member', [member(20), member(21, { login_enabled: false }), member(22, { deleted_at: '2026-01-01' }),
      member(23, { organization_id: eid(12) }), member(24, { tenant_id: eid(2) }),
      member(25, { email: 'deleted_old@deleted.local' }), member(26, { anonymised_at: '2026-01-01' }),
      member(27, { anonymized_at: '2026-01-01' }), member(28, { is_deleted: true })]);
    await insert('email_campaign', [{ id: eid(50), tenant_id: eid(1), name: 'EMS campaign', subject: 'Organisation only' },
      { id: eid(51), tenant_id: eid(2), name: 'Foreign campaign' }]);
  };
  try {
    run('initdb', ['-D', h.data, '-U', 'postgres', '-A', 'trust', '--no-locale']);
    run('pg_ctl', ['-D', h.data, '-l', join(h.root, 'log'), '-o', `-k ${h.socket} -p ${h.port} -h ''`, '-w', 'start']);
    started = true;
    await db.connect();
    await db.query(`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE organization(id uuid PRIMARY KEY, tenant_id uuid);
      CREATE TABLE member(id uuid PRIMARY KEY, tenant_id uuid, organization_id uuid, email text,
        login_enabled boolean, deleted_at timestamptz, anonymised_at timestamptz, anonymized_at timestamptz, is_deleted boolean);
      CREATE TABLE email_campaign(id uuid PRIMARY KEY, tenant_id uuid, name text, subject text);
      CREATE TABLE email_campaign_recipient(id uuid PRIMARY KEY, campaign_id uuid, member_id uuid, email text,
        status text, sent_at timestamptz, mailgun_message_id text, opened_at timestamptz, open_count integer,
        unsubscribed_at timestamptz, inbox_published_at timestamptz);
      CREATE TABLE email_event(id uuid PRIMARY KEY, tenant_id uuid, campaign_id uuid, recipient_id uuid,
        event_type text, event_timestamp timestamptz);
      GRANT USAGE ON SCHEMA public TO service_role, anon, authenticated;
      GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;
    `);
    const migration = await readFile(migrationPath, 'utf8');
    await db.query(migration);
    await db.query(migration);

    await t.test('service-only execution and validated arguments, even with permissive source grants', async () => {
      await reset();
      for (const role of ['anon', 'authenticated']) {
        await db.query(`SET ROLE ${role}`);
        await assert.rejects(read(), { code: '42501' });
        await db.query('RESET ROLE');
      }
      await db.query('SET ROLE service_role');
      assert.deepEqual((await read()).summary, { sent: 0, opened: 0, optOuts: 0 });
      await assert.rejects(db.query('DELETE FROM email_campaign'), { code: '42501' });
      await db.query('RESET ROLE');
      for (const patch of [{ tenant: null }, { org: null }, { page: 0 }, { page: 10001 }, { start: '2026-01-01' },
        { previousEnd: '2026-11-29' }, { asOf: null }]) await assert.rejects(read(patch), { code: '22023' });
    });

    await t.test('one accepted delivery per recipient; excluded, cancelled, queued, inbox-only and failures do not inflate', async () => {
      await reset();
      const statuses = ['sent', 'delivered', 'opened', 'clicked', 'bounced', 'complained', 'unsubscribed',
        'pending', 'processing', 'failed', 'cancelled', 'unsubscribed'];
      await insert('email_campaign_recipient', statuses.map((status, i) => recipient(100 + i, { status,
        sent_at: i < 7 ? '2026-12-01T12:00:00Z' : null,
        unsubscribed_at: status === 'unsubscribed' ? '2026-12-02' : null,
        inbox_published_at: i === 11 ? '2026-12-02' : null,
      })));
      await insert('email_campaign_recipient', [recipient(120, { status: 'failed', mailgun_message_id: 'accepted' }),
        recipient(121, { status: 'processing', sent_at: null, mailgun_message_id: 'accepted-but-undated' })]);
      const result = await read();
      assert.deepEqual(result.summary, { sent: 9, opened: 1, optOuts: 1 });
      assert.equal(result.undatedSent, 1);
      assert.equal((await read({ start: '2026-12-01', end: '2026-12-01' })).summary.sent, 8);
    });

    await t.test('repeated opens/unsubscribes count once, survive later status, and complaints/bounces are not opt-outs', async () => {
      await reset();
      await insert('email_campaign_recipient', [
        recipient(100, { status: 'complained', opened_at: '2026-12-02', open_count: 100 }),
        recipient(101, { status: 'bounced' }), recipient(102, { status: 'unsubscribed', unsubscribed_at: '2026-12-02' }),
        recipient(103, { unsubscribed_at: '2026-11-01' }),
      ]);
      await insert('email_event', Array.from({ length: 10 }, (_, i) => ({
        id: eid(200 + i), tenant_id: eid(1), campaign_id: eid(50), recipient_id: eid(100),
        event_type: i % 2 ? 'opened' : 'unsubscribed', event_timestamp: '2026-12-03',
      })).concat([
        { id: eid(220), tenant_id: eid(2), campaign_id: eid(50), recipient_id: eid(101), event_type: 'unsubscribed', event_timestamp: '2026-12-03' },
        { id: eid(221), tenant_id: eid(1), campaign_id: eid(51), recipient_id: eid(101), event_type: 'opened', event_timestamp: '2026-12-03' },
        { id: eid(222), tenant_id: eid(1), campaign_id: eid(50), recipient_id: eid(101), event_type: 'unsubscribed', event_timestamp: '2027-01-01' },
      ]));
      assert.deepEqual((await read()).summary, { sent: 4, opened: 1, optOuts: 2 });
      assert.deepEqual((await read({ start: '2026-12-01', end: '2026-12-01' })).summary, { sent: 4, opened: 1, optOuts: 2 },
        'later engagement belongs to original send-date cohort');
    });

    await t.test('explicit identity wins; only uniquely matched normalized tenant emails may fall back', async () => {
      await reset();
      await insert('member', [member(30, { email: 'shared@example.test' }), member(31, { email: ' SHARED@EXAMPLE.TEST ', organization_id: eid(12) })]);
      await insert('email_campaign_recipient', [
        recipient(100, { member_id: null, email: ' PERSON20@EXAMPLE.TEST ' }),
        recipient(101, { member_id: eid(23), email: 'person20@example.test' }),
        recipient(102, { member_id: null, email: 'shared@example.test' }),
        recipient(103, { member_id: eid(20), email: 'not-current@example.test' }),
        ...[21,22,23,24,25,26,27,28].map(n => recipient(200 + n, { member_id: eid(n), email: `person${n}@example.test` })),
        recipient(300, { campaign_id: eid(51) }),
      ]);
      assert.equal((await read()).summary.sent, 2);
      assert.equal((await read({ disabled: true })).summary.sent, 3);
      assert.equal((await read({ member: eid(21) })).summary.sent, 0);
      assert.equal((await read({ member: eid(20) })).summary.sent, 2);
      assert.equal((await read({ tenant: eid(2) })).summary.sent, 0);
      assert.equal((await read({ org: eid(12) })).summary.sent, 2);
    });

    await t.test('legacy undated sends stay undated; accepted events date sends but creation and open dates do not', async () => {
      await reset();
      await insert('email_campaign_recipient', [recipient(100, { sent_at: null }),
        recipient(101, { status: 'processing', sent_at: null }),
        recipient(102, { status: 'unsubscribed', sent_at: null, unsubscribed_at: '2026-12-02' })]);
      await insert('email_event', [
        { id: eid(200), tenant_id: eid(1), campaign_id: eid(50), recipient_id: eid(101), event_type: 'accepted', event_timestamp: '2026-12-01T00:00:00Z' },
        { id: eid(201), tenant_id: eid(1), campaign_id: eid(50), recipient_id: eid(102), event_type: 'unsubscribed', event_timestamp: '2026-12-02' },
        { id: eid(202), tenant_id: eid(1), campaign_id: eid(50), recipient_id: eid(101), event_type: 'unsubscribed', event_timestamp: '2026-11-30' },
        { id: eid(203), tenant_id: eid(1), campaign_id: eid(50), recipient_id: eid(101), event_type: 'opened', event_timestamp: '2026-11-30' },
      ]);
      assert.deepEqual((await read()).summary, { sent: 2, opened: 0, optOuts: 0 });
      assert.equal((await read()).undatedSent, 1);
      assert.equal((await read({ start: '2026-12-01', end: '2026-12-01' })).summary.sent, 1);
      await db.query('DELETE FROM email_event');
      await db.query("UPDATE email_campaign_recipient SET status='sent', sent_at=null");
      const result = await read();
      assert.equal(result.rows[0].date, null);
      assert.equal(result.undatedSent, 3);
    });

    await t.test('history sorts by selected send timestamp, then ID, with undated campaigns last', async () => {
      await reset();
      await insert('email_campaign', [{ id: eid(52), tenant_id: eid(1), name: 'Newest' },
        { id: eid(53), tenant_id: eid(1), name: 'Undated' }]);
      await insert('email_campaign_recipient', [recipient(100),
        recipient(101, { campaign_id: eid(52), sent_at: '2026-12-03' }),
        recipient(102, { campaign_id: eid(53), sent_at: null }),
        recipient(103, { campaign_id: eid(52), member_id: eid(23), sent_at: '2026-12-05' }),
      ]);
      const result = await read();
      assert.deepEqual(result.rows.map(r => r.id), [eid(52), eid(50), eid(53)]);
      assert.equal(result.rows[0].date, '2026-12-03T00:00:00+00:00', 'other organisations cannot change history dates');
      assert.equal(result.rows[2].date, null);
    });

    await t.test('over 1,000 recipients, multiple history pages, equal-date ID order and full-result totals', async () => {
      await reset();
      await insert('email_campaign', Array.from({ length: 104 }, (_, i) => ({ id: eid(1000 + i), tenant_id: eid(1), name: `History ${i}` })));
      await insert('email_campaign_recipient', Array.from({ length: 1248 }, (_, i) => recipient(10000 + i, {
        campaign_id: eid(1000 + i % 104), opened_at: i % 2 ? null : '2026-12-02',
      })));
      const first = await read(), second = await read({ page: 2 }), third = await read({ page: 3 });
      assert.equal(first.total, 104);
      assert.deepEqual([first.rows.length, second.rows.length, third.rows.length], [50,50,4]);
      assert.equal(first.summary.sent, 1248);
      assert.equal(first.summary.opened, 624);
      assert.deepEqual(second.summary, first.summary);
      assert.deepEqual(third.current, first.current);
      assert.deepEqual([...first.rows, ...second.rows, ...third.rows].map(r => r.id),
        Array.from({ length: 104 }, (_, i) => eid(1000 + i)));
      assert.equal((await read({ page: 4 })).total, 104);
      assert.equal((await read({ page: 4 })).rows.length, 0);
    });

    await t.test('inclusive UTC days, preceding window and independent all-time totals', async () => {
      await reset();
      await db.query("SET TIME ZONE 'Pacific/Auckland'");
      await insert('email_campaign_recipient', [
        recipient(100, { sent_at: '2026-11-30T23:59:59.999Z' }),
        recipient(101, { sent_at: '2026-12-01T00:00:00Z' }),
        recipient(102, { sent_at: '2026-12-07T11:59:59Z' }),
        recipient(103, { sent_at: '2026-12-08T00:00:00Z' }),
        recipient(104, { sent_at: '2025-01-01' }),
      ]);
      const all = await read();
      assert.equal(all.summary.sent, 4);
      assert.equal(all.current.sent, 2);
      assert.equal(all.previous.sent, 1);
      assert.equal((await read({ start: '2026-12-01', end: '2026-12-07' })).summary.sent, 2);
      const rolling = await read({ currentStart: '2026-09-08', currentEnd: '2026-12-06',
        previousStart: '2026-06-10', previousEnd: '2026-09-07' });
      assert.equal(rolling.summary.sent, 4);
      assert.equal(rolling.current.sent, 2, 'all-time trend excludes today and includes prior complete UTC days');
      assert.equal(rolling.previous.sent, 0);
      await db.query("SET TIME ZONE 'UTC'");
    });
  } finally {
    await db.end().catch(() => {});
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

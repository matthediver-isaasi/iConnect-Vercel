import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('PostgreSQL claim journal: cancelled exits release claims and cannot starve unsubmitted recovery', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'campaign-claims-'));
  const port = String(24000 + process.pid % 12000), data = path.join(root, 'db');
  const run = (command, args, input) => {
    const result = spawnSync(command, args, { input, encoding: 'utf8', maxBuffer: 3e6 });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout;
  };
  let running = false;
  try {
    run('initdb', ['-D', data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', data, '-l', path.join(root, 'log'), '-o', `-k ${root} -p ${port} -h ''`, '-w', 'start']);
    running = true;
    const sql = text => run('psql', ['-h', root, '-p', port, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-At'], text);
    sql(`create role anon; create role authenticated; create role service_role bypassrls;
      create table email_campaign(id uuid primary key,tenant_id uuid,status text,sent_at timestamptz,total_recipients int);
      create table email_campaign_recipient(id uuid primary key,campaign_id uuid references email_campaign(id),
        email text,status text,sent_at timestamptz,mailgun_message_id text,delivery_is_test boolean default false);`);
    sql(await readFile(new URL('./20261028_campaign_batch_claim_journal.sql', import.meta.url), 'utf8'));

    // Pre-fix state: 150 cancelled recipients with stale unsubmitted claims that
    // sort before 3 genuinely interrupted ones, plus one submitted recipient.
    sql(`insert into email_campaign values('00000000-0000-0000-0000-00000000000c',gen_random_uuid(),'sending',now()-interval '2 hours',154);
      insert into email_campaign_recipient(id,campaign_id,email,status)
        select ('00000000-0000-0000-0001-'||lpad(g::text,12,'0'))::uuid,'00000000-0000-0000-0000-00000000000c','c'||g||'@x','cancelled' from generate_series(1,150) g;
      insert into email_campaign_recipient(id,campaign_id,email,status)
        select ('00000000-0000-0000-0009-'||lpad(g::text,12,'0'))::uuid,'00000000-0000-0000-0000-00000000000c','p'||g||'@x','processing' from generate_series(1,4) g;
      insert into campaign_batch_claim(recipient_id,campaign_id,claimed_at)
        select id,campaign_id,now()-interval '1 hour' from email_campaign_recipient;
      update campaign_batch_claim set submission_started_at=now()-interval '59 minutes'
        where recipient_id='00000000-0000-0000-0009-000000000004';`);
    assert.equal(sql(`select campaign_recover_unsubmitted_claims('00000000-0000-0000-0000-00000000000c')`).trim(), '0',
      'precondition: original function is starved');

    const migration = await readFile(new URL('./202712040001_campaign_claim_exit_release.sql', import.meta.url), 'utf8');
    sql(migration); sql(migration);

    assert.equal(sql(`select count(*) from campaign_batch_claim c join email_campaign_recipient r on r.id=c.recipient_id
      where r.status='cancelled' and c.released_at is null`).trim(), '0', 'stale claims released');
    assert.equal(sql(`select count(*) from email_campaign_recipient where status='cancelled'`).trim(), '150', 'recipients unchanged');

    assert.equal(sql(`select campaign_recover_unsubmitted_claims('00000000-0000-0000-0000-00000000000c')`).trim(), '3');
    assert.equal(sql(`select string_agg(status,',' order by id) from email_campaign_recipient where email like 'p%'`).trim(),
      'pending,pending,pending,processing', 'submitted recipient is never requeued');
    assert.equal(sql(`select count(*) from campaign_batch_claim where recipient_id='00000000-0000-0000-0009-000000000004' and released_at is null`).trim(),
      '1', 'submitted claim retained as evidence');

    // Trigger: a fresh claim cancelled mid-batch is released; a submitted send is not.
    sql(`update email_campaign_recipient set status='processing' where email in ('p1@x','p2@x');
      insert into campaign_batch_claim(recipient_id,campaign_id) select id,campaign_id from email_campaign_recipient where email in ('p1@x','p2@x');
      update campaign_batch_claim set submission_started_at=now() where released_at is null and recipient_id=(select id from email_campaign_recipient where email='p2@x');
      update email_campaign_recipient set status='cancelled' where email='p1@x';
      update email_campaign_recipient set status='sent',sent_at=now(),mailgun_message_id='<m@x>' where email='p2@x';`);
    assert.equal(sql(`select count(*) from campaign_batch_claim c join email_campaign_recipient r on r.id=c.recipient_id
      where r.email='p1@x' and c.released_at is null`).trim(), '0');
    assert.equal(sql(`select count(*) from campaign_batch_claim c join email_campaign_recipient r on r.id=c.recipient_id
      where r.email='p2@x' and c.released_at is null and c.submission_started_at is not null`).trim(), '1');

    // The existing release transition still works with the trigger in place.
    sql(`update email_campaign_recipient set status='processing' where email='p3@x';
      insert into campaign_batch_claim(recipient_id,campaign_id) select id,campaign_id from email_campaign_recipient where email='p3@x';`);
    assert.equal(sql(`select campaign_transition_batch_claims(array(select token from campaign_batch_claim c join email_campaign_recipient r on r.id=c.recipient_id
      where r.email='p3@x' and c.released_at is null),'release')`).trim(), '1');

    for (const fn of ['campaign_recover_unsubmitted_claims(uuid)', 'campaign_acceptance_candidates(uuid,uuid)', 'campaign_release_claim_on_recipient_exit()']) {
      for (const role of ['anon', 'authenticated']) {
        assert.equal(sql(`select has_function_privilege('${role}','public.${fn}','execute')`).trim(), 'f', `${role} ${fn}`);
      }
    }
    assert.equal(sql(`select has_function_privilege('service_role','public.campaign_recover_unsubmitted_claims(uuid)','execute')`).trim(), 't');
  } finally {
    if (running) spawnSync('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
    await rm(root, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createLocalPostgresHarness } from '../../scripts/test-support/local-postgres-harness.mjs';

const read = file => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
// The installed booking guard this migration replaces.
const installedGuard = read('202702050001_event_funnel_ticket_routing.sql')
  .match(/CREATE OR REPLACE FUNCTION public\.event_funnel_standalone_offer_allowed[\s\S]*?END \$\$;/)[0];
const migration = read('202802040001_event_funnels_package_feature.sql');

test('real PostgreSQL: Pro gains Event Funnels once, and the booking guard ignores funnels without it', async () => {
  const h = await createLocalPostgresHarness('funnel-package-');
  const run = (cmd, args, input) => { const r = spawnSync(cmd, args, { input, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const sql = text => run('psql', ['-h', h.socket, '-p', String(h.port), '-U', 'postgres', '-d', 'postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], text);
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const [exempt, core, pro, added, removed, noEvents, event] = [1, 2, 3, 4, 5, 6, 9].map(id);
  // true = the ticket may be bought on its own, as if no funnel were linked.
  const bookable = tenant => sql(`SELECT event_funnel_standalone_offer_allowed('${tenant}','simple','${event}','["A"]')`) === 't';
  let started = false;
  try {
    run('initdb', ['-D', h.data, '-A', 'trust', '-U', 'postgres']);
    run('pg_ctl', ['-D', h.data, '-l', path.join(h.root, 'postgres.log'), '-o', `-F -k ${h.socket} -c listen_addresses= -p ${h.port}`, '-w', 'start']); started = true;
    sql(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;
      CREATE TABLE plan(code text PRIMARY KEY,features text[] NOT NULL,is_full_access boolean NOT NULL DEFAULT false,
        revision int NOT NULL DEFAULT 1,updated_at timestamptz);
      CREATE TABLE tenant(id uuid PRIMARY KEY,plan_code text);
      CREATE TABLE tenant_package_override(tenant_id uuid PRIMARY KEY,added_features text[] NOT NULL DEFAULT '{}',removed_features text[] NOT NULL DEFAULT '{}');
      CREATE TABLE package_enforcement(id boolean PRIMARY KEY,enabled boolean);
      CREATE TABLE billing_settings(id boolean PRIMARY KEY,enabled boolean);
      CREATE TABLE tenant_billing(tenant_id uuid PRIMARY KEY);
      CREATE TABLE package_audit_log(action text,plan_code text,actor_email text,before_state jsonb,after_state jsonb);
      CREATE TABLE event_funnel_offer_policy(tenant_id uuid,version_id uuid,event_kind text,event_id uuid,funnel_only boolean,ticket_ids jsonb);
      CREATE TABLE event_funnel_entry(tenant_id uuid,version_id uuid);
      CREATE FUNCTION event_funnel_resolve_entry(uuid,text,uuid,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"active":false}'::jsonb $$;
      INSERT INTO plan(code,features,is_full_access) VALUES('unlimited','{}',true),
        ('starter','{standard-events,email-campaigns}',false),('enterprise','{standard-events,sales}',false);
      INSERT INTO tenant VALUES('${exempt}','unlimited'),('${core}','starter'),('${pro}','enterprise'),
        ('${added}','starter'),('${removed}','enterprise'),('${noEvents}','enterprise');
      INSERT INTO tenant_package_override VALUES('${added}','{event-funnels}','{}'),
        ('${removed}','{}','{event-funnels}'),('${noEvents}','{}','{standard-events}');
      INSERT INTO package_enforcement VALUES(true,false);
      INSERT INTO billing_settings VALUES(true,true);
      INSERT INTO event_funnel_offer_policy SELECT id,'${id(7)}','simple','${event}',true,'["A"]' FROM tenant;
      INSERT INTO event_funnel_entry SELECT id,'${id(7)}' FROM tenant;
      ${installedGuard}`);
    sql(migration);

    assert.equal(sql(`SELECT features::text||' '||revision FROM plan WHERE code='enterprise'`), '{standard-events,sales,event-funnels} 2');
    assert.equal(sql(`SELECT features::text||' '||revision FROM plan WHERE code='starter'`), '{standard-events,email-campaigns} 1');
    assert.equal(sql(`SELECT features::text||' '||revision FROM plan WHERE code='unlimited'`), '{} 1');
    assert.equal(sql(`SELECT count(*) FROM package_audit_log`), '1');

    // Blocking off and not billed: funnels are enforced exactly as before.
    for (const tenant of [exempt, core, pro, added, removed, noEvents]) assert.equal(bookable(tenant), false, tenant);

    sql(`INSERT INTO tenant_billing VALUES('${core}')`);
    assert.equal(bookable(core), true, 'a billed organisation without the feature books normally');

    sql(`UPDATE package_enforcement SET enabled=true`);
    for (const tenant of [exempt, pro, added]) assert.equal(bookable(tenant), false, `${tenant} keeps funnels`);
    for (const tenant of [core, removed, noEvents]) assert.equal(bookable(tenant), true, `${tenant} books normally`);
    assert.equal(sql(`SELECT count(*) FROM event_funnel_offer_policy`), '6', 'saved funnel settings are kept');

    // A platform admin edit is never overwritten by running it again.
    sql(`UPDATE plan SET features=array_remove(features,'event-funnels') WHERE code='enterprise'`);
    sql(migration);
    assert.equal(sql(`SELECT features::text FROM plan WHERE code='enterprise'`), '{standard-events,sales}');
    assert.equal(sql(`SELECT count(*) FROM package_audit_log`), '1');
    assert.equal(sql(`SELECT has_function_privilege('anon','event_funnel_package_available(uuid)','EXECUTE')`), 'f');
  } finally {
    if (started) run('pg_ctl', ['-D', h.data, '-m', 'immediate', '-w', 'stop']);
    await h.cleanup();
  }
});

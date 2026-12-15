import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const migrationPath = fileURLToPath(new URL(
  '../../supabase/migrations/20260922_automatic_membership_source_queue.sql',
  import.meta.url,
));
const automaticMembershipMigrationPath = fileURLToPath(new URL(
  '../../supabase/migrations/20260820_automatic_membership.sql',
  import.meta.url,
));
const preferenceParentTriggerPath = fileURLToPath(new URL(
  '../../supabase/migrations/20260425_zoho_pref_value_bumps_parent.sql',
  import.meta.url,
));

function executable(name) {
  const result = spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

function run(command, args, input = '') {
  const result = spawnSync(command, args, {
    input,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}

const T1 = '00000000-0000-4000-8000-000000000001';
const T2 = '00000000-0000-4000-8000-000000000002';

const baseline = `
  CREATE ROLE anon;
  CREATE ROLE authenticated;
  CREATE ROLE service_role;

  CREATE TABLE tenant(id uuid PRIMARY KEY);
  CREATE TABLE member_group(
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenant(id),
    name text NOT NULL,
    roles text[] NOT NULL DEFAULT ARRAY['Member']::text[]
  );
  CREATE TABLE organization(
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenant(id),
    name text,
    status text,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE member(
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenant(id),
    organization_id uuid REFERENCES organization(id),
    first_name text,
    last_name text,
    email text,
    job_title text,
    role_id uuid,
    login_enabled boolean,
    communications_opted_out_all boolean,
    biography text,
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE member_group_assignment(
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenant(id),
    group_id uuid NOT NULL REFERENCES member_group(id),
    member_id uuid REFERENCES member(id) ON DELETE CASCADE,
    group_role text
  );
  CREATE UNIQUE INDEX member_group_assignment_group_member_key
    ON member_group_assignment(group_id, member_id);
  CREATE TABLE member_group_activity(
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenant(id),
    member_id uuid,
    group_id uuid,
    group_name text,
    action text,
    actor_email text
  );
  CREATE TABLE preference_field(
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL REFERENCES tenant(id)
  );
  CREATE TABLE member_preference_value(
    id uuid PRIMARY KEY,
    member_id uuid NOT NULL REFERENCES member(id) ON DELETE CASCADE,
    field_id uuid NOT NULL REFERENCES preference_field(id) ON DELETE CASCADE,
    value text
  );
  CREATE TABLE organization_preference_value(
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    field_id uuid NOT NULL REFERENCES preference_field(id) ON DELETE CASCADE,
    value text
  );

  INSERT INTO tenant(id) VALUES ('${T1}'), ('${T2}');
  INSERT INTO preference_field(id, tenant_id) VALUES
    ('20000000-0000-4000-8000-000000000001', '${T1}');
`;

test('source writes queue automatic memberships across creation routes and fence stale workers', {
  timeout: 30_000,
}, async (t) => {
  const initdb = executable('initdb');
  const pgCtl = executable('pg_ctl');
  const psql = executable('psql');
  if (!initdb || !pgCtl || !psql) {
    t.skip('PostgreSQL command-line tools are unavailable');
    return;
  }

  const root = await mkdtemp(path.join(tmpdir(), 'automatic-membership-source-queue-'));
  const data = path.join(root, 'data');
  const socket = path.join(root, 'socket');
  spawnSync('mkdir', ['-p', socket]);
  const args = [
    '-h', socket, '-p', '55445', '-U', 'postgres', '-d', 'postgres',
    '--no-psqlrc', '-v', 'ON_ERROR_STOP=1', '-q',
  ];
  let started = false;

  try {
    run(initdb, ['-D', data, '-A', 'trust', '-U', 'postgres', '--no-instructions']);
    run(pgCtl, [
      '-D', data, '-l', path.join(root, 'postgres.log'),
      '-o', `-F -k ${socket} -c listen_addresses= -p 55445`, '-w', 'start',
    ]);
    started = true;
    run(psql, args, baseline);
    run(psql, [...args, '-f', automaticMembershipMigrationPath]);
    run(psql, [...args, '-f', preferenceParentTriggerPath]);
    run(psql, [...args, '-f', migrationPath]);
    run(psql, [...args, '-f', migrationPath]);
    run(psql, args, `
      INSERT INTO member_group(
        id, tenant_id, name, automatic_membership_enabled,
        automatic_membership_role, automatic_membership_filter_groups,
        automatic_membership_sync_status, automatic_membership_generation
      ) VALUES
        (
          '10000000-0000-4000-8000-000000000001', '${T1}', 'Automatic',
          true, 'Member',
          '[{"conditions":[
            {"entity_scope":"member","field_type":"core","field_key":"email","operator":"contains","value":"example"},
            {"entity_scope":"member","field_type":"custom","field_key":"20000000-0000-4000-8000-000000000001","operator":"equals","value":"qualifying"},
            {"entity_scope":"organization","field_type":"core","field_key":"status","operator":"equals","value":"active"},
            {"entity_scope":"organization","field_type":"custom","field_key":"20000000-0000-4000-8000-000000000001","operator":"equals","value":"qualifying-org"}
          ]}]'::jsonb,
          'idle', 0
        ),
        (
          '10000000-0000-4000-8000-000000000002', '${T1}', 'Disabled',
          false, 'Member', '[]'::jsonb, 'idle', 0
        ),
        (
          '10000000-0000-4000-8000-000000000003', '${T2}', 'Other tenant',
          true, 'Member',
          '[{"conditions":[{"entity_scope":"member","field_type":"core","field_key":"email","operator":"contains","value":"example"}]}]'::jsonb,
          'idle', 0
        );
    `);

    // A set-based import statement queues once, not once per member.
    run(psql, args, `
      INSERT INTO member(id, tenant_id) VALUES
        ('30000000-0000-4000-8000-000000000001', '${T1}'),
        ('30000000-0000-4000-8000-000000000002', '${T1}');
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_sync_status || ':' ||
             automatic_membership_generation || ':' ||
             (automatic_membership_cursor IS NULL)::text
        FROM member_group
       WHERE id='10000000-0000-4000-8000-000000000001';
    `), 'queued:1:true');

    // A bulk custom-field statement queues once. Parent updated_at watermarks
    // still fire per row, but irrelevant parent updates do not queue again.
    run(psql, args, `
      UPDATE member_group
         SET automatic_membership_sync_status='running',
             automatic_membership_cursor='500'
       WHERE id='10000000-0000-4000-8000-000000000001';
      INSERT INTO member_preference_value(id, member_id, field_id, value) VALUES
        (
          '40000000-0000-4000-8000-000000000001',
          '30000000-0000-4000-8000-000000000001',
          '20000000-0000-4000-8000-000000000001',
          'qualifying'
        ),
        (
          '40000000-0000-4000-8000-000000000002',
          '30000000-0000-4000-8000-000000000002',
          '20000000-0000-4000-8000-000000000001',
          'qualifying'
        );
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_sync_status || ':' ||
             automatic_membership_generation || ':' ||
             (automatic_membership_cursor IS NULL)::text
        FROM member_group
       WHERE id='10000000-0000-4000-8000-000000000001';
    `), 'queued:2:true');

    // The source write invalidated the generation captured by the old worker.
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT public.reconcile_automatic_membership(
        '10000000-0000-4000-8000-000000000001',
        '${T1}',
        'Member',
        '{}'::uuid[],
        '{}'::uuid[],
        true,
        NULL,
        0,
        1,
        NULL
      )->>'code';
    `), 'STALE_GENERATION');

    // Organization creation and custom fields follow the same source boundary.
    run(psql, args, `
      INSERT INTO organization(id, tenant_id, name, status) VALUES
        ('50000000-0000-4000-8000-000000000001', '${T1}', 'Qualifying Org', 'active');
      UPDATE member
         SET organization_id='50000000-0000-4000-8000-000000000001'
       WHERE id='30000000-0000-4000-8000-000000000001';
      INSERT INTO organization_preference_value(
        id, organization_id, field_id, value
      ) VALUES (
        '60000000-0000-4000-8000-000000000001',
        '50000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000001',
        'qualifying-org'
      );
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_generation
        FROM member_group
       WHERE id='10000000-0000-4000-8000-000000000001';
    `), '5');

    // Unrelated bookkeeping/profile changes must not create reconciliation work.
    run(psql, args, `
      UPDATE member_group
         SET automatic_membership_sync_status='idle'
       WHERE id='10000000-0000-4000-8000-000000000001';
      UPDATE member SET biography='unrelated'
       WHERE id='30000000-0000-4000-8000-000000000001';
      UPDATE organization SET updated_at=now()
       WHERE id='50000000-0000-4000-8000-000000000001';
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_sync_status || ':' || automatic_membership_generation
        FROM member_group
       WHERE id='10000000-0000-4000-8000-000000000001';
    `), 'idle:5');

    // Disabled and foreign-tenant groups remain untouched.
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT string_agg(id::text || ':' || automatic_membership_generation, ',' ORDER BY id)
        FROM member_group
       WHERE id IN (
         '10000000-0000-4000-8000-000000000002',
         '10000000-0000-4000-8000-000000000003'
       );
    `), '10000000-0000-4000-8000-000000000002:0,10000000-0000-4000-8000-000000000003:0');

    // Tenant moves queue both the source and destination tenant. Inserts and
    // deletes remain statement-batched match-all events.
    run(psql, args, `
      UPDATE member_group
         SET automatic_membership_generation=100,
             automatic_membership_sync_status='idle'
       WHERE id IN (
         '10000000-0000-4000-8000-000000000001',
         '10000000-0000-4000-8000-000000000003'
       );
      INSERT INTO member(id, tenant_id, email) VALUES
        ('30000000-0000-4000-8000-000000000003', '${T1}', 'move@example.com');
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT string_agg(tenant_id::text || ':' || automatic_membership_generation, ',' ORDER BY tenant_id)
        FROM member_group
       WHERE id IN (
         '10000000-0000-4000-8000-000000000001',
         '10000000-0000-4000-8000-000000000003'
       );
    `), `${T1}:101,${T2}:100`);

    run(psql, args, `
      UPDATE member_group
         SET automatic_membership_generation=200,
             automatic_membership_sync_status='idle'
       WHERE id IN (
         '10000000-0000-4000-8000-000000000001',
         '10000000-0000-4000-8000-000000000003'
       );
      UPDATE member SET tenant_id='${T2}'
       WHERE id='30000000-0000-4000-8000-000000000003';
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT string_agg(tenant_id::text || ':' || automatic_membership_generation, ',' ORDER BY tenant_id)
        FROM member_group
       WHERE id IN (
         '10000000-0000-4000-8000-000000000001',
         '10000000-0000-4000-8000-000000000003'
       );
    `), `${T1}:201,${T2}:201`);

    run(psql, args, `
      UPDATE member_group
         SET automatic_membership_generation=300,
             automatic_membership_sync_status='idle'
       WHERE id IN (
         '10000000-0000-4000-8000-000000000001',
         '10000000-0000-4000-8000-000000000003'
       );
      INSERT INTO organization(id, tenant_id, name, status) VALUES
        ('50000000-0000-4000-8000-000000000002', '${T1}', 'Moving Org', 'active');
      UPDATE member_group
         SET automatic_membership_generation=400,
             automatic_membership_sync_status='idle'
       WHERE id IN (
         '10000000-0000-4000-8000-000000000001',
         '10000000-0000-4000-8000-000000000003'
       );
      UPDATE organization SET tenant_id='${T2}'
       WHERE id='50000000-0000-4000-8000-000000000002';
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT string_agg(tenant_id::text || ':' || automatic_membership_generation, ',' ORDER BY tenant_id)
        FROM member_group
       WHERE id IN (
         '10000000-0000-4000-8000-000000000001',
         '10000000-0000-4000-8000-000000000003'
       );
    `), `${T1}:401,${T2}:401`);

    run(psql, args, `
      UPDATE member_group
         SET automatic_membership_generation=500,
             automatic_membership_sync_status='idle'
       WHERE id='10000000-0000-4000-8000-000000000003';
      DELETE FROM member
       WHERE id='30000000-0000-4000-8000-000000000003';
      DELETE FROM organization
       WHERE id='50000000-0000-4000-8000-000000000002';
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_generation
        FROM member_group
       WHERE id='10000000-0000-4000-8000-000000000003';
    `), '502');

    // Malformed legacy filter JSON is ignored rather than aborting source writes.
    run(psql, args, `
      UPDATE member_group
         SET automatic_membership_filter_groups='{}'::jsonb
       WHERE id='10000000-0000-4000-8000-000000000001';
      UPDATE member_group
         SET automatic_membership_generation=700,
             automatic_membership_sync_status='idle'
       WHERE id='10000000-0000-4000-8000-000000000001';
      UPDATE member SET email='still-writes@example.com'
       WHERE id='30000000-0000-4000-8000-000000000001';
    `);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_sync_status || ':' || automatic_membership_generation
        FROM member_group
       WHERE id='10000000-0000-4000-8000-000000000001';
    `), 'idle:700');

    // Migration replay leaves exactly one source trigger for every operation.
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT count(*)
        FROM pg_trigger
       WHERE NOT tgisinternal
         AND tgname LIKE 'trg_%_auto_membership_queue_%';
    `), '12');

    // Add the new association source boundary to this same isolated PostgreSQL
    // fixture, keeping the historical source-trigger assertions above intact.
    run(psql, args, `
      ALTER TABLE member ADD COLUMN organization_group_id uuid;
      ALTER TABLE organization ADD COLUMN organization_group_id uuid;
      ALTER TABLE preference_field ADD COLUMN entity_scope text, ADD COLUMN is_active boolean,
        ADD COLUMN field_type text, ADD COLUMN options jsonb;
      CREATE TABLE organization_group(id uuid PRIMARY KEY,tenant_id uuid,name text,updated_at timestamptz);
      CREATE TABLE organization_group_preference_value(
        id uuid PRIMARY KEY,tenant_id uuid,organization_group_id uuid,field_id uuid,value text,updated_at timestamptz);
      INSERT INTO organization_group VALUES('50000000-0000-4000-8000-000000000001','${T1}','Group',now());
      UPDATE member_group SET automatic_membership_filter_groups=
        '[{"conditions":[{"entity_scope":"organization_group","field_type":"core","field_key":"name","operator":"equals","value":"Group"}]}]',
        automatic_membership_generation=800,automatic_membership_sync_status='running',
        automatic_membership_cursor='500',automatic_membership_sync_error='old';
    `);
    const groupMigration = fileURLToPath(new URL(
      '../../supabase/migrations/202611162015_automatic_membership_organisation_group_sources.sql', import.meta.url));
    run(psql, [...args, '-f', groupMigration]);
    run(psql, [...args, '-f', groupMigration]);
    const disabledGeneration = run(psql, [...args, '-t', '-A'], `SELECT automatic_membership_generation
      FROM member_group WHERE id='10000000-0000-4000-8000-000000000002'`);
    const state = () => run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_generation FROM member_group
      WHERE id='10000000-0000-4000-8000-000000000001'`);
    const step = (sql, increment = 1) => {
      const before = Number(state());
      run(psql, args, sql);
      assert.equal(Number(state()), before + increment);
    };
    step(`UPDATE member SET organization_group_id='50000000-0000-4000-8000-000000000001'
      WHERE tenant_id='${T1}'`);
    assert.equal(run(psql, [...args, '-t', '-A'], `SELECT automatic_membership_sync_status || ':' ||
      (automatic_membership_cursor IS NULL)::text || ':' || (automatic_membership_sync_error IS NULL)::text
      FROM member_group WHERE id='10000000-0000-4000-8000-000000000001'`), 'queued:true:true');
    step(`UPDATE member SET organization_group_id=organization_group_id WHERE tenant_id='${T1}'`, 0);
    step(`UPDATE member SET organization_id=NULL WHERE tenant_id='${T1}'`);
    step(`UPDATE organization SET organization_group_id='50000000-0000-4000-8000-000000000001'
      WHERE tenant_id='${T1}'`);
    step(`UPDATE organization_group SET name='Changed' WHERE tenant_id='${T1}'`);
    step(`UPDATE organization_group SET updated_at=now() WHERE tenant_id='${T1}'`, 0);
    step(`INSERT INTO organization_group_preference_value
      SELECT gen_random_uuid(),'${T1}','50000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000001','batch',now() FROM generate_series(1,1205)`);
    step(`UPDATE organization_group_preference_value SET value='changed' WHERE tenant_id='${T1}'`);
    step(`UPDATE organization_group_preference_value SET updated_at=now() WHERE tenant_id='${T1}'`, 0);
    step(`DELETE FROM organization_group_preference_value WHERE tenant_id='${T1}'`);
    step(`INSERT INTO preference_field(id,tenant_id,entity_scope,is_active,field_type)
      VALUES('20000000-0000-4000-8000-000000000099','${T1}','organization_group',true,'text')`);
    step(`UPDATE preference_field SET is_active=false WHERE id='20000000-0000-4000-8000-000000000099'`);
    step(`DELETE FROM preference_field WHERE id='20000000-0000-4000-8000-000000000099'`);
    step(`INSERT INTO organization_group VALUES('50000000-0000-4000-8000-000000000002','${T2}','Foreign',now())`, 0);
    step(`DELETE FROM organization_group WHERE tenant_id='${T1}'`);
    assert.equal(run(psql, [...args, '-t', '-A'], `SELECT automatic_membership_generation
      FROM member_group WHERE id='10000000-0000-4000-8000-000000000002'`), disabledGeneration, 'Disabled rules are untouched');
    assert.equal(run(psql, [...args, '-t', '-A'], `SELECT has_function_privilege('authenticated',
      'trg_queue_auto_memberships_from_group_sources()','EXECUTE') OR has_function_privilege('anon',
      'trg_queue_auto_memberships_from_group_sources()','EXECUTE')`), 'f');
    assert.equal(run(psql, [...args, '-t', '-A'], `SELECT count(*) FROM pg_trigger
      WHERE NOT tgisinternal AND (tgname LIKE 'trg_auto_group_source_%'
      OR tgname IN ('trg_member_group_source_queue_update','trg_org_group_source_queue_update'))`), '11');

    // Event registration & attendance source invalidation triggers.
    const EV_STD = '70000000-0000-4000-8000-000000000001';
    const EV_STD_OTHER = '70000000-0000-4000-8000-000000000002';
    const EV_CPX = '70000000-0000-4000-8000-000000000003';
    const TGT_STD = '80000000-0000-4000-8000-000000000001';
    const TGT_CPX = '80000000-0000-4000-8000-000000000002';
    const G_STD = '10000000-0000-4000-8000-000000000011';
    const G_CPX = '10000000-0000-4000-8000-000000000012';
    const G_OTHER_EV = '10000000-0000-4000-8000-000000000013';
    const G_DISABLED_EV = '10000000-0000-4000-8000-000000000014';

    run(psql, args, `
      CREATE TABLE booking(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL,
        event_id uuid,
        status text,
        attendee_email text,
        member_id uuid,
        checked_in_at timestamptz,
        check_in_reversed_at timestamptz,
        updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE complex_event_booking(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL,
        event_id uuid,
        status text,
        attendee_email text,
        member_id uuid,
        updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE complex_event_session_checkin(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL,
        complex_event_id uuid,
        booking_id uuid,
        session_id uuid,
        checked_in_at timestamptz,
        check_in_reversed_at timestamptz,
        updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE attendance_target(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL,
        event_id uuid,
        provider text,
        tracking_enabled boolean NOT NULL DEFAULT true,
        effective_threshold_minutes integer NOT NULL DEFAULT 1,
        updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE attendance_current_outcome(
        tenant_id uuid NOT NULL,
        provider text NOT NULL,
        attendance_target_id uuid NOT NULL REFERENCES attendance_target(id) ON DELETE CASCADE,
        booking_type text NOT NULL,
        booking_id uuid NOT NULL,
        outcome_revision_id uuid NOT NULL,
        status text NOT NULL,
        updated_at timestamptz DEFAULT now(),
        PRIMARY KEY (tenant_id, provider, attendance_target_id, booking_type, booking_id)
      );

      INSERT INTO member_group(
        id, tenant_id, name, automatic_membership_enabled,
        automatic_membership_role, automatic_membership_filter_groups,
        automatic_membership_sync_status, automatic_membership_generation
      ) VALUES
        (
          '${G_STD}', '${T1}', 'Standard Event Group', true, 'Member',
          '[{"conditions":[{"entity_scope":"event_registration","field_type":"core","field_key":"event_registration","operator":"registered_for","require_attendance":true,"value":[{"event_type":"standard","event_id":"${EV_STD}"}]}]}]'::jsonb,
          'running', 900
        ),
        (
          '${G_CPX}', '${T1}', 'Complex Event Group', true, 'Member',
          '[{"conditions":[{"entity_scope":"event_registration","field_type":"core","field_key":"event_registration","operator":"registered_for","require_attendance":true,"value":[{"event_type":"complex","event_id":"${EV_CPX}"}]}]}]'::jsonb,
          'idle', 900
        ),
        (
          '${G_OTHER_EV}', '${T1}', 'Other Event Group', true, 'Member',
          '[{"conditions":[{"entity_scope":"event_registration","field_type":"core","field_key":"event_registration","operator":"registered_for","require_attendance":false,"value":[{"event_type":"standard","event_id":"${EV_STD_OTHER}"}]}]}]'::jsonb,
          'idle', 900
        ),
        (
          '${G_DISABLED_EV}', '${T1}', 'Disabled Event Group', false, 'Member',
          '[{"conditions":[{"entity_scope":"event_registration","field_type":"core","field_key":"event_registration","operator":"registered_for","require_attendance":false,"value":[{"event_type":"standard","event_id":"${EV_STD}"}]}]}]'::jsonb,
          'idle', 900
        );
    `);

    const eventMigration = fileURLToPath(new URL(
      '../../supabase/migrations/202801120001_automatic_membership_event_registration_sources.sql',
      import.meta.url,
    ));
    // Apply twice to verify idempotency.
    run(psql, [...args, '-f', eventMigration]);
    run(psql, [...args, '-f', eventMigration]);

    const gen = (groupId) => Number(run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_generation FROM member_group WHERE id='${groupId}'`));
    const gens = new Map([[G_STD, 900], [G_CPX, 900], [G_OTHER_EV, 900], [G_DISABLED_EV, 900]]);
    const stepGroup = (groupId, sql, increment = 1) => {
      const expected = gens.get(groupId) + increment;
      const out = run(psql, [...args, '-t', '-A'], `${sql};
        SELECT automatic_membership_generation FROM member_group WHERE id='${groupId}';`);
      const actual = Number(out.split('\n').filter(Boolean).at(-1));
      assert.equal(actual, expected);
      gens.set(groupId, actual);
    };

    // Bulk booking insert queues standard event group once and leaves other-event & disabled untouched.
    const otherBefore = gens.get(G_OTHER_EV);
    const disabledBefore = gens.get(G_DISABLED_EV);
    stepGroup(G_STD, `
      INSERT INTO booking(id, tenant_id, event_id, status, attendee_email)
      SELECT gen_random_uuid(), '${T1}', '${EV_STD}', 'confirmed', 'user' || g || '@example.test'
        FROM generate_series(1, 50) g;
    `, 1);
    assert.equal(gen(G_OTHER_EV), otherBefore);
    assert.equal(gen(G_DISABLED_EV), disabledBefore);
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT automatic_membership_sync_status || ':' || (automatic_membership_cursor IS NULL)::text
        FROM member_group WHERE id='${G_STD}'`), 'queued:true');

    // Booking check-in & reversal queue; unrelated updated_at does not.
    stepGroup(G_STD, `UPDATE booking SET checked_in_at=now() WHERE event_id='${EV_STD}'`, 1);
    stepGroup(G_STD, `UPDATE booking SET check_in_reversed_at=now() WHERE event_id='${EV_STD}'`, 1);
    stepGroup(G_STD, `UPDATE booking SET updated_at=now() WHERE event_id='${EV_STD}'`, 0);
    stepGroup(G_STD, `DELETE FROM booking WHERE event_id='${EV_STD}'`, 1);

    // Complex booking & session check-in queue complex event group only.
    const stdBeforeCpx = gens.get(G_STD);
    const CB_ID = '90000000-0000-4000-8000-000000000001';
    stepGroup(G_CPX, `
      INSERT INTO complex_event_booking(id, tenant_id, event_id, status, attendee_email)
      VALUES ('${CB_ID}', '${T1}', '${EV_CPX}', 'confirmed', 'cpx@example.test');
    `, 1);
    assert.equal(gen(G_STD), stdBeforeCpx);
    stepGroup(G_CPX, `UPDATE complex_event_booking SET status='cancelled' WHERE id='${CB_ID}'`, 1);
    stepGroup(G_CPX, `UPDATE complex_event_booking SET updated_at=now() WHERE id='${CB_ID}'`, 0);
    stepGroup(G_CPX, `
      INSERT INTO complex_event_session_checkin(tenant_id, complex_event_id, booking_id, session_id, checked_in_at)
      VALUES ('${T1}', '${EV_CPX}', '${CB_ID}', gen_random_uuid(), now());
    `, 1);
    stepGroup(G_CPX, `UPDATE complex_event_session_checkin SET check_in_reversed_at=now() WHERE booking_id='${CB_ID}'`, 1);
    stepGroup(G_CPX, `UPDATE complex_event_session_checkin SET updated_at=now() WHERE booking_id='${CB_ID}'`, 0);
    stepGroup(G_CPX, `DELETE FROM complex_event_session_checkin WHERE booking_id='${CB_ID}'`, 1);

    // Attendance target & online outcome triggers queue matching event groups.
    stepGroup(G_STD, `
      INSERT INTO attendance_target(id, tenant_id, event_id, provider, tracking_enabled, effective_threshold_minutes)
      VALUES ('${TGT_STD}', '${T1}', '${EV_STD}', 'zoom', true, 15);
    `, 1);
    stepGroup(G_STD, `UPDATE attendance_target SET tracking_enabled=false WHERE id='${TGT_STD}'`, 1);
    stepGroup(G_STD, `UPDATE attendance_target SET updated_at=now() WHERE id='${TGT_STD}'`, 0);
    stepGroup(G_STD, `
      INSERT INTO attendance_current_outcome(tenant_id, provider, attendance_target_id, booking_type, booking_id, outcome_revision_id, status)
      VALUES ('${T1}', 'zoom', '${TGT_STD}', 'booking', gen_random_uuid(), gen_random_uuid(), 'attended');
    `, 1);
    stepGroup(G_STD, `
      UPDATE attendance_current_outcome SET status='below_threshold', outcome_revision_id=gen_random_uuid()
       WHERE attendance_target_id='${TGT_STD}';
    `, 1);
    stepGroup(G_STD, `UPDATE attendance_current_outcome SET updated_at=now() WHERE attendance_target_id='${TGT_STD}'`, 0);
    stepGroup(G_STD, `DELETE FROM attendance_current_outcome WHERE attendance_target_id='${TGT_STD}'`, 1);

    // Complex online outcome queues complex event group.
    stepGroup(G_CPX, `
      INSERT INTO attendance_target(id, tenant_id, event_id, provider, tracking_enabled, effective_threshold_minutes)
      VALUES ('${TGT_CPX}', '${T1}', '${EV_CPX}', 'teams', true, 10);
    `, 1);
    stepGroup(G_CPX, `
      INSERT INTO attendance_current_outcome(tenant_id, provider, attendance_target_id, booking_type, booking_id, outcome_revision_id, status)
      VALUES ('${T1}', 'teams', '${TGT_CPX}', 'complex_event_booking', '${CB_ID}', gen_random_uuid(), 'attended');
    `, 1);

    // Member email update queues event-registration groups in that tenant; unrelated biography update does not.
    stepGroup(G_STD, `UPDATE member SET email='renamed@example.test' WHERE id='30000000-0000-4000-8000-000000000001'`, 1);
    stepGroup(G_STD, `UPDATE member SET biography='still-unrelated' WHERE id='30000000-0000-4000-8000-000000000001'`, 0);

    // Privileges and trigger count checks.
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT has_function_privilege('authenticated', 'trg_queue_auto_memberships_from_event_sources()', 'EXECUTE')
          OR has_function_privilege('anon', 'trg_queue_auto_memberships_from_event_sources()', 'EXECUTE')
          OR has_function_privilege('authenticated', 'trg_queue_auto_memberships_from_attendance_outcomes()', 'EXECUTE')
          OR has_function_privilege('anon', 'trg_queue_auto_memberships_from_attendance_outcomes()', 'EXECUTE')
    `), 'f');
    assert.equal(run(psql, [...args, '-t', '-A'], `
      SELECT count(*) FROM pg_trigger
       WHERE NOT tgisinternal
         AND (tgname LIKE 'trg_auto_event_source_%' OR tgname = 'trg_member_event_source_queue_update')
    `), '16');
  } finally {
    if (started) spawnSync(pgCtl, ['-D', data, '-m', 'immediate', 'stop']);
    await rm(root, { recursive: true, force: true });
  }
});

test('source queue helper is private and generation-fenced by contract', async () => {
  const { readFile } = await import('node:fs/promises');
  const sql = await readFile(migrationPath, 'utf8');
  assert.match(sql, /SECURITY DEFINER[\s\S]*SET search_path = public, pg_temp/i);
  assert.match(sql, /automatic_membership_generation = mg\.automatic_membership_generation \+ 1/i);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.queue_automatic_memberships_for_source_changes\([\s\S]*FROM PUBLIC, anon, authenticated/i);
  assert.match(sql, /REFERENCING NEW TABLE AS new_rows/i);
  assert.match(sql, /REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows/i);
});
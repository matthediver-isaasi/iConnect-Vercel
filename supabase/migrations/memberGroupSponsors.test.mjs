import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

const migrationUrl = new URL('./202801120001_member_group_sponsors.sql', import.meta.url);

test('member group sponsors migration: constraints, immutability, cascades, and RLS', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'group-sponsors-'));
  const port = 47000 + Math.floor(Math.random() * 10000);
  execFileSync('initdb', ['-D', join(root, 'data'), '-A', 'trust', '-U', 'postgres'], { stdio: 'ignore' });
  execFileSync('pg_ctl', ['-D', join(root, 'data'), '-o', `-F -p ${port} -k ${root}`, '-w', 'start'], { stdio: 'ignore' });

  const client = new pg.Client({ host: root, port, user: 'postgres', database: 'postgres' });
  await client.connect();

  t.after(async () => {
    await client.end();
    execFileSync('pg_ctl', ['-D', join(root, 'data'), '-m', 'immediate', 'stop'], { stdio: 'ignore' });
    await rm(root, { recursive: true, force: true });
  });

  await client.query(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE TABLE public.tenant (id uuid PRIMARY KEY);
    CREATE TABLE public.member_group (
      id uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
      name text NOT NULL
    );
    CREATE TABLE public.event_sponsor (
      id uuid PRIMARY KEY,
      tenant_id uuid NOT NULL REFERENCES public.tenant(id) ON DELETE CASCADE,
      name varchar(255) NOT NULL,
      logo_url text,
      website_url text,
      description text
    );
  `);

  const sql = await readFile(migrationUrl, 'utf8');
  // Migration must be idempotent when replayed.
  await client.query(sql);
  await client.query(sql);

  const tenantA = '00000000-0000-4000-8000-000000000001';
  const tenantB = '00000000-0000-4000-8000-000000000002';
  const groupA1 = '00000000-0000-4000-8000-000000000011';
  const groupA2 = '00000000-0000-4000-8000-000000000012';
  const groupB1 = '00000000-0000-4000-8000-000000000021';
  const sponsorA1 = '00000000-0000-4000-8000-000000000101';
  const sponsorA2 = '00000000-0000-4000-8000-000000000102';
  const sponsorB1 = '00000000-0000-4000-8000-000000000201';

  await client.query('INSERT INTO public.tenant(id) VALUES ($1), ($2)', [tenantA, tenantB]);
  await client.query(
    'INSERT INTO public.member_group(id, tenant_id, name) VALUES ($1, $2, $3), ($4, $2, $5), ($6, $7, $8)',
    [groupA1, tenantA, 'Group A1', groupA2, 'Group A2', groupB1, tenantB, 'Group B1'],
  );
  await client.query(
    'INSERT INTO public.event_sponsor(id, tenant_id, name) VALUES ($1, $2, $3), ($4, $2, $5), ($6, $7, $8)',
    [sponsorA1, tenantA, 'Acme', sponsorA2, 'Beta', sponsorB1, tenantB, 'Other Tenant Sponsor'],
  );

  // Create categories and assignments as service_role.
  await client.query('SET ROLE service_role');
  const { rows: [catA1] } = await client.query(
    `INSERT INTO public.member_group_sponsor_category(tenant_id, group_id, name, display_order)
     VALUES ($1, $2, '  Gold  ', 1) RETURNING id, name, display_order`,
    [tenantA, groupA1],
  );
  assert.equal(catA1.name, 'Gold');
  assert.equal(catA1.display_order, 1);

  const { rows: [catA2] } = await client.query(
    `INSERT INTO public.member_group_sponsor_category(tenant_id, group_id, name, display_order)
     VALUES ($1, $2, 'Partners', 0) RETURNING id`,
    [tenantA, groupA2],
  );

  // Blank category name rejected.
  await assert.rejects(
    client.query(
      `INSERT INTO public.member_group_sponsor_category(tenant_id, group_id, name) VALUES ($1, $2, '   ')`,
      [tenantA, groupA1],
    ),
    { code: '23514' },
  );

  // Cross-tenant group FK rejected.
  await assert.rejects(
    client.query(
      `INSERT INTO public.member_group_sponsor_category(tenant_id, group_id, name) VALUES ($1, $2, 'Bad')`,
      [tenantB, groupA1],
    ),
    { code: '23503' },
  );

  // Valid assignments on two groups sharing the same master sponsor.
  const { rows: [assignA1] } = await client.query(
    `INSERT INTO public.member_group_sponsor_assignment(tenant_id, group_id, sponsor_id, category_id, sponsorship_detail)
     VALUES ($1, $2, $3, $4, 'Annual sponsor') RETURNING id`,
    [tenantA, groupA1, sponsorA1, catA1.id],
  );
  await client.query(
    `INSERT INTO public.member_group_sponsor_assignment(tenant_id, group_id, sponsor_id, category_id, sponsorship_detail)
     VALUES ($1, $2, $3, $4, 'Workshop sponsor')`,
    [tenantA, groupA2, sponsorA1, catA2.id],
  );
  await client.query(
    `INSERT INTO public.member_group_sponsor_assignment(tenant_id, group_id, sponsor_id, category_id)
     VALUES ($1, $2, $3, NULL)`,
    [tenantA, groupA1, sponsorA2],
  );

  // Duplicate (group_id, sponsor_id) rejected.
  await assert.rejects(
    client.query(
      `INSERT INTO public.member_group_sponsor_assignment(tenant_id, group_id, sponsor_id)
       VALUES ($1, $2, $3)`,
      [tenantA, groupA1, sponsorA1],
    ),
    { code: '23505' },
  );

  // Cross-group category FK rejected.
  await assert.rejects(
    client.query(
      `UPDATE public.member_group_sponsor_assignment SET category_id = $1 WHERE id = $2`,
      [catA2.id, assignA1.id],
    ),
    { code: '23503' },
  );

  // Cross-tenant sponsor FK rejected.
  await assert.rejects(
    client.query(
      `INSERT INTO public.member_group_sponsor_assignment(tenant_id, group_id, sponsor_id)
       VALUES ($1, $2, $3)`,
      [tenantA, groupA1, sponsorB1],
    ),
    { code: '23503' },
  );

  // Scope-immutability triggers reject changing tenant_id, group_id, or sponsor_id.
  await assert.rejects(
    client.query(
      `UPDATE public.member_group_sponsor_assignment SET group_id = $1 WHERE id = $2`,
      [groupA2, assignA1.id],
    ),
    { code: '23514' },
  );
  await assert.rejects(
    client.query(
      `UPDATE public.member_group_sponsor_assignment SET sponsor_id = $1 WHERE id = $2`,
      [sponsorA2, assignA1.id],
    ),
    { code: '23514' },
  );
  await assert.rejects(
    client.query(
      `UPDATE public.member_group_sponsor_category SET group_id = $1 WHERE id = $2`,
      [groupA2, catA1.id],
    ),
    { code: '23514' },
  );

  // Deleting a category clears category_id on its assignments while keeping the assignment.
  await client.query(`DELETE FROM public.member_group_sponsor_category WHERE id = $1`, [catA1.id]);
  const { rows: [afterCatDelete] } = await client.query(
    `SELECT category_id, sponsorship_detail FROM public.member_group_sponsor_assignment WHERE id = $1`,
    [assignA1.id],
  );
  assert.equal(afterCatDelete.category_id, null);
  assert.equal(afterCatDelete.sponsorship_detail, 'Annual sponsor');

  // RLS & grants block anon and authenticated roles from direct access.
  await client.query('RESET ROLE');
  for (const role of ['anon', 'authenticated']) {
    await client.query(`SET ROLE ${role}`);
    await assert.rejects(client.query('SELECT * FROM public.member_group_sponsor_category'), { code: '42501' });
    await assert.rejects(client.query('SELECT * FROM public.member_group_sponsor_assignment'), { code: '42501' });
    await client.query('RESET ROLE');
  }

  // Deleting a master sponsor cascades to member_group_sponsor_assignment across groups.
  await client.query('DELETE FROM public.event_sponsor WHERE id = $1', [sponsorA1]);
  const { rows: remainingForSponsorA1 } = await client.query(
    'SELECT id FROM public.member_group_sponsor_assignment WHERE sponsor_id = $1',
    [sponsorA1],
  );
  assert.equal(remainingForSponsorA1.length, 0);

  // Deleting a member_group cascades to its categories and assignments without affecting other groups.
  await client.query('DELETE FROM public.member_group WHERE id = $1', [groupA1]);
  const { rows: remainingGroupA1Assignments } = await client.query(
    'SELECT id FROM public.member_group_sponsor_assignment WHERE group_id = $1',
    [groupA1],
  );
  assert.equal(remainingGroupA1Assignments.length, 0);

  // Group A2 category remains intact.
  const { rows: remainingGroupA2Categories } = await client.query(
    'SELECT id FROM public.member_group_sponsor_category WHERE group_id = $1',
    [groupA2],
  );
  assert.equal(remainingGroupA2Categories.length, 1);

  // Deleting Group A2 cleans up its category as well.
  await client.query('DELETE FROM public.member_group WHERE id = $1', [groupA2]);
  const { rows: afterGroupA2Delete } = await client.query(
    'SELECT id FROM public.member_group_sponsor_category WHERE group_id = $1',
    [groupA2],
  );
  assert.equal(afterGroupA2Delete.length, 0);
});

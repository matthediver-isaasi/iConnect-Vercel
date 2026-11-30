#!/usr/bin/env node
// Applies the reviewed Print Station assign-hub credential guard (follow-up to
// 202712020001_print_stations.sql) to the destination Supabase. Dry run by
// default; --apply requires the exact reviewed SQL hash. Installing it
// requires owner approval.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { destinationTarget } from './apply-custom-object-relationship-deleted-members-migration.mjs';

export const MIGRATION = '202712020002_print_station_assign_hub_active_credential.sql';
const CA_URL = 'https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt';

export async function main(args = process.argv.slice(2), env = process.env) {
  if (args.some(arg => arg !== '--apply' && !/^--review-sha256=[a-f0-9]{64}$/.test(arg))) {
    throw new Error('Supported arguments: --apply --review-sha256=<sha256>');
  }
  const sql = await readFile(new URL(`../supabase/migrations/${MIGRATION}`, import.meta.url), 'utf8');
  const sha256 = createHash('sha256').update(sql).digest('hex');
  if (!args.includes('--apply')) {
    console.log(JSON.stringify({ dryRun: true, migration: MIGRATION, sha256, writesPerformed: false }));
    return;
  }
  if (!args.includes(`--review-sha256=${sha256}`)) throw new Error('Migration hash does not match reviewed SQL.');
  const target = destinationTarget(env);
  const response = await fetch(CA_URL);
  if (!response.ok) throw new Error('Unable to obtain destination TLS certificate.');
  const ca = await response.text();
  if (!ca.includes('BEGIN CERTIFICATE')) throw new Error('Invalid destination TLS certificate.');
  const client = new pg.Client({ connectionString: target.toString(), ssl: { rejectUnauthorized: true, ca, servername: target.hostname } });
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '10s'");
    await client.query("SET LOCAL statement_timeout = '120s'");
    await client.query(sql.replace(/^\s*BEGIN\s*;/im, '').replace(/COMMIT\s*;\s*$/i, ''));
    const { rows } = await client.query(`
      SELECT p.prosrc,
        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
        has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_exec
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'print_station_assign_hub'`);
    if (rows.length !== 1 || !rows[0].prosrc.includes('print_hub_credential')) throw new Error('Function verification failed.');
    if (rows[0].authenticated_exec || !rows[0].service_exec) throw new Error('Grant verification failed.');
    await client.query('COMMIT');
    console.log(JSON.stringify({ applied: true, migration: MIGRATION, target: 'verified DEST Supabase', sha256 }));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Migration failed; no success confirmed. Check reviewed SQL, destination pins and verified TLS.');
    process.exitCode = 1;
  });
}

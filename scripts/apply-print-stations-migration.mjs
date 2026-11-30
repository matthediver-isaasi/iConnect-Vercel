#!/usr/bin/env node
// Applies the reviewed Print Stations migration to the destination Supabase.
// Dry run by default; --apply requires the exact reviewed SQL hash. Installing
// it requires owner approval.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { destinationTarget } from './apply-custom-object-relationship-deleted-members-migration.mjs';

export const MIGRATION = '202712020001_print_stations.sql';
const CA_URL = 'https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt';
const TABLES = ['print_hub', 'print_hub_pairing', 'print_hub_credential', 'print_station', 'event_badge_print_settings',
  'print_job', 'print_job_status_history', 'print_audit_log', 'print_hub_job_signal'];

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
      SELECT c.relname, c.relrowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])`, [TABLES]);
    for (const table of TABLES) {
      if (!rows.some(row => row.relname === table && row.relrowsecurity)) throw new Error(`RLS verification failed for ${table}.`);
    }
    const publication = await client.query(`SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'print_hub_job_signal'`);
    if (!publication.rowCount) throw new Error('Realtime publication verification failed.');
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

/**
 * Unit tests for api/_lib/schemaSnapshot.js:
 *  - Identifier & literal quoting
 *  - Dependency-ordered DDL generation across all Postgres object categories
 *  - Overloaded functions, RLS policies, sequence positions, partitioned/generated/identity columns
 *  - Multi-schema query filtering & normalization
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  quoteIdent,
  quoteLiteral,
  qualify,
  buildSchemaSnapshotSql,
  captureSchemaSnapshot,
} from './schemaSnapshot.js';

test('quoteIdent, quoteLiteral, and qualify escape embedded quotes and special characters', () => {
  assert.equal(quoteIdent('simple'), '"simple"');
  assert.equal(quoteIdent('weird "quoted" name'), '"weird ""quoted"" name"');
  assert.equal(quoteIdent('select'), '"select"');
  assert.equal(quoteLiteral("o'brien"), "'o''brien'");
  assert.equal(qualify('my schema', 'my "table"'), '"my schema"."my ""table"""');
});

test('buildSchemaSnapshotSql emits dependency-ordered DDL for all supported Postgres object types', () => {
  const { sql, counts, schemas } = buildSchemaSnapshotSql(
    {
      extensions: [
        { extname: 'pgcrypto', schema_name: 'extensions', extversion: '1.3' },
        { extname: 'citext', schema_name: 'public', extversion: '1.6' },
      ],
      types: [
        {
          schema_name: 'public',
          type_name: 'member_status',
          typtype: 'e',
          enum_labels: ['active', "on'hold", 'lapsed'],
        },
        {
          schema_name: 'public',
          type_name: 'price_range',
          typtype: 'r',
          range_subtype: 'numeric',
        },
        {
          schema_name: 'public',
          type_name: 'address_info',
          typtype: 'c',
          composite_attrs: [
            { name: 'street', data_type: 'text' },
            { name: 'post code', data_type: 'text' },
          ],
        },
        {
          schema_name: 'billing',
          type_name: 'positive_cents',
          typtype: 'd',
          domain_base_type: 'integer',
          domain_default: '0',
          domain_not_null: true,
          domain_constraints: [
            { name: 'positive_cents_check', definition: 'CHECK (VALUE >= 0)' },
          ],
        },
      ],
      sequences: [
        {
          schema_name: 'public',
          sequence_name: 'invoice_num_seq',
          data_type: 'bigint',
          start_value: 1000,
          min_value: 1,
          max_value: 9223372036854775807n,
          increment_by: 1,
          cycle: false,
          cache_size: 1,
          last_value: 1042,
          owned_by_schema: 'public',
          owned_by_table: 'invoices',
          owned_by_column: 'invoice_num',
          owned_by_identity: null,
        },
        {
          schema_name: 'public',
          sequence_name: 'events_id_seq',
          data_type: 'bigint',
          start_value: 1,
          min_value: 1,
          max_value: 9223372036854775807n,
          increment_by: 1,
          cycle: false,
          cache_size: 1,
          last_value: null, // uncalled sequence
          owned_by_schema: 'public',
          owned_by_table: 'events',
          owned_by_column: 'id',
          owned_by_identity: 'd', // identity column -> CREATE SEQUENCE skipped, setval still emitted
        },
      ],
      tables: [
        { schema_name: 'public', table_name: 'members', relkind: 'r', relpersistence: 'p' },
        { schema_name: 'public', table_name: 'invoices', relkind: 'r', relpersistence: 'p' },
        { schema_name: 'public', table_name: 'events', relkind: 'p', relpersistence: 'p', partition_key: 'RANGE (created_at)' },
        {
          schema_name: 'public',
          table_name: 'events_2026',
          relkind: 'r',
          relpersistence: 'p',
          parent_schema: 'public',
          parent_table: 'events',
          partition_bound: "FOR VALUES FROM ('2026-01-01') TO ('2027-01-01')",
        },
        { schema_name: 'billing', table_name: 'temp_cache', relkind: 'r', relpersistence: 'u' },
      ],
      columns: [
        { schema_name: 'public', table_name: 'members', attnum: 1, column_name: 'id', data_type: 'uuid', not_null: true, default_expr: 'extensions.gen_random_uuid()' },
        { schema_name: 'public', table_name: 'members', attnum: 2, column_name: 'first_name', data_type: 'text', not_null: true },
        { schema_name: 'public', table_name: 'members', attnum: 3, column_name: 'last_name', data_type: 'text', not_null: true },
        {
          schema_name: 'public',
          table_name: 'members',
          attnum: 4,
          column_name: 'full_name',
          data_type: 'text',
          not_null: false,
          generated: 's',
          default_expr: "(first_name || ' ' || last_name)",
        },
        { schema_name: 'public', table_name: 'members', attnum: 5, column_name: 'status', data_type: 'public.member_status', not_null: true, default_expr: "'active'::public.member_status" },
        { schema_name: 'public', table_name: 'invoices', attnum: 1, column_name: 'id', data_type: 'bigint', not_null: true, identity: 'a' },
        { schema_name: 'public', table_name: 'invoices', attnum: 2, column_name: 'member_id', data_type: 'uuid', not_null: true },
        { schema_name: 'public', table_name: 'invoices', attnum: 3, column_name: 'invoice_num', data_type: 'bigint', not_null: true, default_expr: "nextval('public.invoice_num_seq'::regclass)" },
        { schema_name: 'public', table_name: 'events', attnum: 1, column_name: 'id', data_type: 'bigint', not_null: true, identity: 'd' },
        { schema_name: 'public', table_name: 'events', attnum: 2, column_name: 'created_at', data_type: 'timestamp with time zone', not_null: true },
        { schema_name: 'billing', table_name: 'temp_cache', attnum: 1, column_name: 'key', data_type: 'text', not_null: true, collation_schema: 'pg_catalog', collation_name: 'C' },
      ],
      constraints: [
        { schema_name: 'public', table_name: 'members', constraint_name: 'members_pkey', constraint_type: 'p', definition: 'PRIMARY KEY (id)' },
        { schema_name: 'public', table_name: 'invoices', constraint_name: 'invoices_pkey', constraint_type: 'p', definition: 'PRIMARY KEY (id)' },
        { schema_name: 'public', table_name: 'invoices', constraint_name: 'invoices_num_key', constraint_type: 'u', definition: 'UNIQUE (invoice_num)' },
        { schema_name: 'public', table_name: 'invoices', constraint_name: 'invoices_num_pos', constraint_type: 'c', definition: 'CHECK (invoice_num > 0)' },
        { schema_name: 'public', table_name: 'invoices', constraint_name: 'invoices_member_fkey', constraint_type: 'f', definition: 'FOREIGN KEY (member_id) REFERENCES public.members(id) ON DELETE CASCADE' },
      ],
      indexes: [
        { schema_name: 'public', table_name: 'invoices', index_name: 'idx_invoices_member_id', table_kind: 'r', definition: 'CREATE INDEX idx_invoices_member_id ON public.invoices USING btree (member_id)' },
        { schema_name: 'public', table_name: 'member_totals_mv', index_name: 'idx_member_totals_mv_id', table_kind: 'm', definition: 'CREATE UNIQUE INDEX idx_member_totals_mv_id ON public.member_totals_mv USING btree (member_id)' },
      ],
      views: [
        { schema_name: 'public', view_name: 'active_members', relkind: 'v', definition: "SELECT id, full_name FROM public.members WHERE status = 'active';", reloptions: ['security_invoker=true'] },
        { schema_name: 'public', view_name: 'member_totals_mv', relkind: 'm', definition: 'SELECT member_id, count(*) AS invoice_count FROM public.invoices GROUP BY member_id' },
      ],
      functions: [
        {
          schema_name: 'public',
          function_name: 'format_label',
          prokind: 'f',
          identity_args: 'val integer',
          definition: 'CREATE OR REPLACE FUNCTION public.format_label(val integer)\n RETURNS text\n LANGUAGE sql\nAS $function$SELECT val::text$function$',
        },
        {
          schema_name: 'public',
          function_name: 'format_label',
          prokind: 'f',
          identity_args: 'val text',
          definition: 'CREATE OR REPLACE FUNCTION public.format_label(val text)\n RETURNS text\n LANGUAGE sql\nAS $function$SELECT upper(val)$function$',
        },
        {
          schema_name: 'public',
          function_name: 'touch_updated_at',
          prokind: 'f',
          identity_args: '',
          definition: 'CREATE OR REPLACE FUNCTION public.touch_updated_at()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$BEGIN RETURN NEW; END;$function$',
        },
      ],
      triggers: [
        {
          schema_name: 'public',
          table_name: 'members',
          trigger_name: 'trg_members_touch',
          enabled: 'O',
          definition: 'CREATE TRIGGER trg_members_touch BEFORE UPDATE ON public.members FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()',
        },
        {
          schema_name: 'public',
          table_name: 'invoices',
          trigger_name: 'trg_invoices_disabled',
          enabled: 'D',
          definition: 'CREATE TRIGGER trg_invoices_disabled BEFORE UPDATE ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at()',
        },
      ],
      rlsTables: [
        { schema_name: 'public', table_name: 'members', rls_enabled: true, rls_forced: false },
        { schema_name: 'public', table_name: 'invoices', rls_enabled: true, rls_forced: true },
      ],
      policies: [
        {
          schema_name: 'public',
          table_name: 'members',
          policy_name: 'members_select_own',
          permissive: 'PERMISSIVE',
          roles: '{authenticated,service_role}',
          cmd: 'SELECT',
          qual: '(auth.uid() = id)',
          with_check: null,
        },
        {
          schema_name: 'public',
          table_name: 'invoices',
          policy_name: 'invoices_restrict_public',
          permissive: 'RESTRICTIVE',
          roles: ['public'],
          cmd: 'ALL',
          qual: 'false',
          with_check: 'false',
        },
      ],
    },
    { schemas: ['public', 'billing'], generatedAt: '2026-12-16T02:05:00.000Z' }
  );

  assert.deepEqual(schemas, ['public', 'billing']);
  assert.deepEqual(counts, {
    extensions: 2,
    types: 4,
    sequences: 2,
    tables: 5,
    constraints: 4,
    indexes: 2,
    foreignKeys: 1,
    views: 1,
    materializedViews: 1,
    functions: 3,
    triggers: 2,
    rlsTables: 2,
    policies: 2,
  });

  // Verify specific DDL constructs
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS "public";/);
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS "billing";/);
  assert.match(sql, /CREATE SCHEMA IF NOT EXISTS "extensions";/);
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";/);
  assert.match(sql, /CREATE TYPE "public"\."member_status" AS ENUM \('active', 'on''hold', 'lapsed'\);/);
  assert.match(sql, /CREATE TYPE "public"\."price_range" AS RANGE \(SUBTYPE = numeric\);/);
  assert.match(sql, /CREATE TYPE "public"\."address_info" AS \(\n  "street" text,\n  "post code" text\n\);/);
  assert.match(sql, /CREATE DOMAIN "billing"\."positive_cents" AS integer DEFAULT 0 NOT NULL CONSTRAINT "positive_cents_check" CHECK \(VALUE >= 0\);/);

  // Standalone sequence created, identity sequence NOT created via CREATE SEQUENCE, both get setval
  assert.match(sql, /CREATE SEQUENCE IF NOT EXISTS "public"\."invoice_num_seq"/);
  assert.doesNotMatch(sql, /CREATE SEQUENCE IF NOT EXISTS "public"\."events_id_seq"/);
  assert.match(sql, /ALTER SEQUENCE "public"\."invoice_num_seq" OWNED BY "public"\."invoices"\."invoice_num";/);
  assert.match(sql, /SELECT pg_catalog\.setval\('"public"\."invoice_num_seq"', 1042, true\);/);
  assert.match(sql, /SELECT pg_catalog\.setval\('"public"\."events_id_seq"', 1, false\);/);

  // Tables: generated, identity, partitioned, partition child, unlogged, collation
  assert.match(sql, /"full_name" text GENERATED ALWAYS AS \(\(first_name \|\| ' ' \|\| last_name\)\) STORED/);
  assert.match(sql, /"id" bigint GENERATED ALWAYS AS IDENTITY NOT NULL/);
  assert.match(sql, /"id" bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL/);
  assert.match(sql, /CREATE TABLE "public"\."events" \([\s\S]*?\) PARTITION BY RANGE \(created_at\);/);
  assert.match(sql, /CREATE TABLE "public"\."events_2026" PARTITION OF "public"\."events" FOR VALUES FROM \('2026-01-01'\) TO \('2027-01-01'\);/);
  assert.match(sql, /CREATE UNLOGGED TABLE "billing"\."temp_cache" \(\n  "key" text COLLATE "pg_catalog"\."C" NOT NULL\n\);/);

  // Overloaded functions both emitted
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.format_label\(val integer\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.format_label\(val text\)/);

  // Views & matviews
  assert.match(sql, /CREATE OR REPLACE VIEW "public"\."active_members" WITH \(security_invoker=true\) AS\nSELECT id, full_name FROM public\.members WHERE status = 'active';/);
  assert.match(sql, /CREATE MATERIALIZED VIEW "public"\."member_totals_mv" AS\nSELECT member_id, count\(\*\) AS invoice_count FROM public\.invoices GROUP BY member_id\nWITH NO DATA;/);

  // Triggers including disabled trigger
  assert.match(sql, /ALTER TABLE "public"\."invoices" DISABLE TRIGGER "trg_invoices_disabled";/);

  // RLS & Policies
  assert.match(sql, /ALTER TABLE "public"\."members" ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /ALTER TABLE "public"\."invoices" ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /ALTER TABLE "public"\."invoices" FORCE ROW LEVEL SECURITY;/);
  assert.match(sql, /CREATE POLICY "members_select_own" ON "public"\."members"\n  AS PERMISSIVE\n  FOR SELECT\n  TO "authenticated", "service_role"\n  USING \(\(auth\.uid\(\) = id\)\);/);
  assert.match(sql, /CREATE POLICY "invoices_restrict_public" ON "public"\."invoices"\n  AS RESTRICTIVE\n  FOR ALL\n  TO PUBLIC\n  USING \(false\)\n  WITH CHECK \(false\);/);

  // Dependency ordering checks
  const idxExt = sql.indexOf('CREATE EXTENSION');
  const idxType = sql.indexOf('CREATE TYPE');
  const idxSeq = sql.indexOf('CREATE SEQUENCE');
  const idxTable = sql.indexOf('CREATE TABLE "public"."members"');
  const idxSetval = sql.indexOf('pg_catalog.setval');
  const idxPk = sql.indexOf('ADD CONSTRAINT "members_pkey"');
  const idxTableIdx = sql.indexOf('CREATE INDEX idx_invoices_member_id');
  const idxFk = sql.indexOf('ADD CONSTRAINT "invoices_member_fkey"');
  const idxView = sql.indexOf('CREATE OR REPLACE VIEW');
  const idxMatview = sql.indexOf('CREATE MATERIALIZED VIEW');
  const idxMatviewIdx = sql.indexOf('CREATE UNIQUE INDEX idx_member_totals_mv_id');
  const idxFn = sql.indexOf('CREATE OR REPLACE FUNCTION');
  const idxTrg = sql.indexOf('CREATE TRIGGER');
  const idxRls = sql.indexOf('ENABLE ROW LEVEL SECURITY');
  const idxPolicy = sql.indexOf('CREATE POLICY');

  const ordered = [
    idxExt, idxType, idxSeq, idxTable, idxSetval,
    idxPk, idxTableIdx, idxFk, idxView, idxMatview,
    idxMatviewIdx, idxFn, idxTrg, idxRls, idxPolicy,
  ];
  for (let i = 1; i < ordered.length; i++) {
    assert.ok(ordered[i - 1] >= 0 && ordered[i] > ordered[i - 1], `section ${i} must follow section ${i - 1}`);
  }
});

test('captureSchemaSnapshot normalizes schemas, passes them to every catalog query, and rejects empty schema lists', async () => {
  const seenParams = [];
  const fakePool = {
    query: async (_sql, params) => {
      seenParams.push(params);
      return { rows: [] };
    },
  };

  const result = await captureSchemaSnapshot(fakePool, [' public ', 'billing', 'public'], {
    now: () => Date.parse('2026-12-16T02:05:00.000Z'),
  });

  assert.deepEqual(result.schemas, ['public', 'billing']);
  assert.equal(seenParams.length, 12);
  for (const params of seenParams) {
    assert.deepEqual(params, [['public', 'billing']]);
  }
  assert.match(result.sql, /-- Schemas: public, billing/);

  await assert.rejects(
    () => captureSchemaSnapshot(fakePool, ['   ', '']),
    /At least one schema must be configured/
  );
});

/**
 * Live Postgres schema snapshot extractor (pg_catalog → deterministic SQL).
 *
 * Queries Postgres system catalogs over an existing `pg` Pool for the
 * configured schemas and builds a dependency-ordered DDL script suitable for
 * disaster recovery alongside per-table CSV dumps in Cloudflare R2.
 *
 * Captured object categories:
 *   - Schemas
 *   - Extensions (non-plpgsql, installed in configured schemas or `extensions`)
 *   - Custom types (enums, ranges, composites, domains)
 *   - Sequences (DDL + OWNED BY + current setval() state)
 *   - Tables & columns (types, collations, defaults, nullability, identity/generated, partitioning)
 *   - Non-FK constraints (PRIMARY KEY, UNIQUE, CHECK, EXCLUSION)
 *   - Indexes (non-constraint-backing; table indexes before FKs, matview indexes after matviews)
 *   - Foreign key constraints
 *   - Views and materialized views
 *   - Functions and procedures (including overloads)
 *   - Triggers (including disabled/replica/always state)
 *   - Row-level security enablement (ENABLE / FORCE) and policies
 */

export function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function quoteLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function qualify(schema, name) {
  return `${quoteIdent(schema)}.${quoteIdent(name)}`;
}

function ensureSemicolon(sql) {
  const trimmed = String(sql || '').trim();
  return trimmed.endsWith(';') ? trimmed : `${trimmed};`;
}

function stripTrailingSemicolon(sql) {
  return String(sql || '').trim().replace(/;+\s*$/, '');
}

function parsePgArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  const trimmed = value.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return trimmed ? [trimmed] : [];
  const inner = trimmed.slice(1, -1);
  if (!inner) return [];
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inQuotes) {
      if (ch === '\\' && i + 1 < inner.length) {
        current += inner[++i];
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function formatPolicyRole(role) {
  const trimmed = String(role || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'public') return 'PUBLIC';
  return quoteIdent(trimmed);
}

/**
 * Pure SQL generator from catalog query results.
 * Separated from DB I/O so it can be unit-tested deterministically.
 */
export function buildSchemaSnapshotSql(catalog, { schemas = ['public'], generatedAt = new Date().toISOString() } = {}) {
  const {
    extensions = [],
    types = [],
    sequences = [],
    tables = [],
    columns = [],
    constraints = [],
    indexes = [],
    views = [],
    functions = [],
    triggers = [],
    rlsTables = [],
    policies = [],
  } = catalog || {};

  const sections = [];
  const normalizedSchemas = [...new Set(schemas.filter(Boolean))];

  sections.push([
    '-- Postgres Schema Snapshot',
    `-- Generated at: ${generatedAt}`,
    `-- Schemas: ${normalizedSchemas.join(', ')}`,
    '',
    'SET statement_timeout = 0;',
    'SET lock_timeout = 0;',
    "SET client_encoding = 'UTF8';",
    'SET standard_conforming_strings = on;',
  ].join('\n'));

  // 1. Schemas (include any extra schema required by captured extensions)
  const extraExtSchemas = [...new Set(
    extensions
      .map((e) => e.schema_name)
      .filter((s) => s && !normalizedSchemas.includes(s) && s !== 'pg_catalog' && s !== 'information_schema')
  )].sort();
  const allSchemasToCreate = [...normalizedSchemas, ...extraExtSchemas];
  if (allSchemasToCreate.length > 0) {
    sections.push([
      '-- ── Schemas ───────────────────────────────────────────────────────────────',
      ...allSchemasToCreate.map((s) => `CREATE SCHEMA IF NOT EXISTS ${quoteIdent(s)};`),
    ].join('\n'));
  }

  // 2. Extensions
  if (extensions.length > 0) {
    const extLines = extensions.map((ext) => {
      const schemaClause = ext.schema_name ? ` WITH SCHEMA ${quoteIdent(ext.schema_name)}` : '';
      return `CREATE EXTENSION IF NOT EXISTS ${quoteIdent(ext.extname)}${schemaClause};`;
    });
    sections.push([
      '-- ── Extensions ────────────────────────────────────────────────────────────',
      ...extLines,
    ].join('\n'));
  }

  // 3. Custom Types & Enums
  if (types.length > 0) {
    const typeStmts = [];
    for (const t of types) {
      const qName = qualify(t.schema_name, t.type_name);
      if (t.typtype === 'e') {
        const labels = parsePgArray(t.enum_labels);
        const labelSql = labels.map((l) => quoteLiteral(l)).join(', ');
        typeStmts.push(`CREATE TYPE ${qName} AS ENUM (${labelSql});`);
      } else if (t.typtype === 'r') {
        typeStmts.push(`CREATE TYPE ${qName} AS RANGE (SUBTYPE = ${t.range_subtype});`);
      } else if (t.typtype === 'c') {
        const attrs = Array.isArray(t.composite_attrs) ? t.composite_attrs : [];
        const attrLines = attrs.map((a) => `  ${quoteIdent(a.name)} ${a.data_type}`);
        typeStmts.push(`CREATE TYPE ${qName} AS (\n${attrLines.join(',\n')}\n);`);
      } else if (t.typtype === 'd') {
        let stmt = `CREATE DOMAIN ${qName} AS ${t.domain_base_type}`;
        if (t.domain_default != null) stmt += ` DEFAULT ${t.domain_default}`;
        if (t.domain_not_null) stmt += ' NOT NULL';
        const domConstraints = Array.isArray(t.domain_constraints) ? t.domain_constraints : [];
        for (const dc of domConstraints) {
          stmt += ` CONSTRAINT ${quoteIdent(dc.name)} ${dc.definition}`;
        }
        typeStmts.push(`${stmt};`);
      }
    }
    if (typeStmts.length > 0) {
      sections.push([
        '-- ── Custom Types & Enums ──────────────────────────────────────────────────',
        ...typeStmts,
      ].join('\n\n'));
    }
  }

  // 4. Standalone & SERIAL Sequences (identity sequences are created implicitly by CREATE TABLE)
  const standaloneSequences = sequences.filter((s) => !s.owned_by_identity);
  if (standaloneSequences.length > 0) {
    const seqStmts = standaloneSequences.map((s) => {
      const qName = qualify(s.schema_name, s.sequence_name);
      const parts = [`CREATE SEQUENCE IF NOT EXISTS ${qName}`];
      if (s.data_type) parts.push(`  AS ${s.data_type}`);
      if (s.start_value != null) parts.push(`  START WITH ${s.start_value}`);
      if (s.increment_by != null) parts.push(`  INCREMENT BY ${s.increment_by}`);
      if (s.min_value != null) parts.push(`  MINVALUE ${s.min_value}`);
      if (s.max_value != null) parts.push(`  MAXVALUE ${s.max_value}`);
      if (s.cache_size != null) parts.push(`  CACHE ${s.cache_size}`);
      parts.push(s.cycle ? '  CYCLE;' : '  NO CYCLE;');
      return parts.join('\n');
    });
    sections.push([
      '-- ── Sequences ─────────────────────────────────────────────────────────────',
      ...seqStmts,
    ].join('\n\n'));
  }

  // 5. Tables & Columns
  const columnsByTable = new Map();
  for (const col of columns) {
    const key = `${col.schema_name}.${col.table_name}`;
    if (!columnsByTable.has(key)) columnsByTable.set(key, []);
    columnsByTable.get(key).push(col);
  }

  if (tables.length > 0) {
    const tableStmts = [];
    for (const tbl of tables) {
      const qName = qualify(tbl.schema_name, tbl.table_name);
      const unlogged = tbl.relpersistence === 'u' ? 'UNLOGGED ' : '';

      if (tbl.parent_table && tbl.partition_bound) {
        const qParent = qualify(tbl.parent_schema || tbl.schema_name, tbl.parent_table);
        tableStmts.push(`CREATE ${unlogged}TABLE ${qName} PARTITION OF ${qParent} ${tbl.partition_bound};`);
        continue;
      }

      const tblCols = columnsByTable.get(`${tbl.schema_name}.${tbl.table_name}`) || [];
      const colLines = tblCols.map((col) => {
        let def = `  ${quoteIdent(col.column_name)} ${col.data_type}`;
        if (col.collation_name) {
          const qColl = col.collation_schema
            ? qualify(col.collation_schema, col.collation_name)
            : quoteIdent(col.collation_name);
          def += ` COLLATE ${qColl}`;
        }
        if (col.identity === 'a') {
          def += ' GENERATED ALWAYS AS IDENTITY';
        } else if (col.identity === 'd') {
          def += ' GENERATED BY DEFAULT AS IDENTITY';
        } else if (col.generated === 's' && col.default_expr != null) {
          def += ` GENERATED ALWAYS AS (${col.default_expr}) STORED`;
        } else if (col.default_expr != null) {
          def += ` DEFAULT ${col.default_expr}`;
        }
        if (col.not_null) {
          def += ' NOT NULL';
        }
        return def;
      });

      const partClause = tbl.partition_key ? ` PARTITION BY ${tbl.partition_key}` : '';
      tableStmts.push(`CREATE ${unlogged}TABLE ${qName} (\n${colLines.join(',\n')}\n)${partClause};`);
    }
    sections.push([
      '-- ── Tables ────────────────────────────────────────────────────────────────',
      ...tableStmts,
    ].join('\n\n'));
  }

  // 5b. Sequence ownership (for SERIAL sequences) and current values (for ALL sequences)
  const ownedByStmts = sequences
    .filter((s) => !s.owned_by_identity && s.owned_by_table && s.owned_by_column)
    .map((s) => {
      const qSeq = qualify(s.schema_name, s.sequence_name);
      const qCol = `${qualify(s.owned_by_schema || s.schema_name, s.owned_by_table)}.${quoteIdent(s.owned_by_column)}`;
      return `ALTER SEQUENCE ${qSeq} OWNED BY ${qCol};`;
    });

  const setvalStmts = sequences.map((s) => {
    const qSeq = qualify(s.schema_name, s.sequence_name);
    if (s.last_value != null) {
      return `SELECT pg_catalog.setval(${quoteLiteral(qSeq)}, ${s.last_value}, true);`;
    }
    const startVal = s.start_value != null ? s.start_value : 1;
    return `SELECT pg_catalog.setval(${quoteLiteral(qSeq)}, ${startVal}, false);`;
  });

  if (ownedByStmts.length > 0 || setvalStmts.length > 0) {
    sections.push([
      '-- ── Sequence Ownership & State ────────────────────────────────────────────',
      ...ownedByStmts,
      ...setvalStmts,
    ].join('\n'));
  }

  // 6. Non-FK Constraints (PK, UNIQUE, CHECK, EXCLUSION)
  const nonFkConstraints = constraints.filter((c) => c.constraint_type !== 'f');
  const fkConstraints = constraints.filter((c) => c.constraint_type === 'f');

  if (nonFkConstraints.length > 0) {
    const conLines = nonFkConstraints.map(
      (c) => `ALTER TABLE ONLY ${qualify(c.schema_name, c.table_name)} ADD CONSTRAINT ${quoteIdent(c.constraint_name)} ${c.definition};`
    );
    sections.push([
      '-- ── Constraints (Primary Key, Unique, Check, Exclusion) ───────────────────',
      ...conLines,
    ].join('\n'));
  }

  // 7. Table Indexes (excluding materialized view indexes, which go after matviews)
  const tableIndexes = indexes.filter((idx) => idx.table_kind !== 'm');
  const matviewIndexes = indexes.filter((idx) => idx.table_kind === 'm');

  if (tableIndexes.length > 0) {
    sections.push([
      '-- ── Indexes ───────────────────────────────────────────────────────────────',
      ...tableIndexes.map((idx) => ensureSemicolon(idx.definition)),
    ].join('\n'));
  }

  // 8. Foreign Keys
  if (fkConstraints.length > 0) {
    const fkLines = fkConstraints.map(
      (c) => `ALTER TABLE ONLY ${qualify(c.schema_name, c.table_name)} ADD CONSTRAINT ${quoteIdent(c.constraint_name)} ${c.definition};`
    );
    sections.push([
      '-- ── Foreign Keys ──────────────────────────────────────────────────────────',
      ...fkLines,
    ].join('\n'));
  }

  // 9. Views & Materialized Views
  const regularViews = views.filter((v) => v.relkind === 'v');
  const materializedViews = views.filter((v) => v.relkind === 'm');

  if (regularViews.length > 0) {
    const viewStmts = regularViews.map((v) => {
      const qName = qualify(v.schema_name, v.view_name);
      const opts = parsePgArray(v.reloptions);
      const withClause = opts.length > 0 ? ` WITH (${opts.join(', ')})` : '';
      return `CREATE OR REPLACE VIEW ${qName}${withClause} AS\n${stripTrailingSemicolon(v.definition)};`;
    });
    sections.push([
      '-- ── Views ─────────────────────────────────────────────────────────────────',
      ...viewStmts,
    ].join('\n\n'));
  }

  if (materializedViews.length > 0) {
    const mvStmts = materializedViews.map((v) => {
      const qName = qualify(v.schema_name, v.view_name);
      return `CREATE MATERIALIZED VIEW ${qName} AS\n${stripTrailingSemicolon(v.definition)}\nWITH NO DATA;`;
    });
    sections.push([
      '-- ── Materialized Views ────────────────────────────────────────────────────',
      ...mvStmts,
    ].join('\n\n'));
  }

  if (matviewIndexes.length > 0) {
    sections.push([
      '-- ── Materialized View Indexes ─────────────────────────────────────────────',
      ...matviewIndexes.map((idx) => ensureSemicolon(idx.definition)),
    ].join('\n'));
  }

  // 10. Functions & Procedures
  if (functions.length > 0) {
    const fnStmts = functions.map((fn) => ensureSemicolon(fn.definition));
    sections.push([
      '-- ── Functions & Procedures ────────────────────────────────────────────────',
      ...fnStmts,
    ].join('\n\n'));
  }

  // 11. Triggers
  if (triggers.length > 0) {
    const trgLines = [];
    for (const trg of triggers) {
      trgLines.push(ensureSemicolon(trg.definition));
      if (trg.enabled === 'D') {
        trgLines.push(`ALTER TABLE ${qualify(trg.schema_name, trg.table_name)} DISABLE TRIGGER ${quoteIdent(trg.trigger_name)};`);
      } else if (trg.enabled === 'A') {
        trgLines.push(`ALTER TABLE ${qualify(trg.schema_name, trg.table_name)} ENABLE ALWAYS TRIGGER ${quoteIdent(trg.trigger_name)};`);
      } else if (trg.enabled === 'R') {
        trgLines.push(`ALTER TABLE ${qualify(trg.schema_name, trg.table_name)} ENABLE REPLICA TRIGGER ${quoteIdent(trg.trigger_name)};`);
      }
    }
    sections.push([
      '-- ── Triggers ──────────────────────────────────────────────────────────────',
      ...trgLines,
    ].join('\n'));
  }

  // 12. Row-Level Security & Policies
  if (rlsTables.length > 0 || policies.length > 0) {
    const rlsLines = [];
    for (const tbl of rlsTables) {
      const qName = qualify(tbl.schema_name, tbl.table_name);
      if (tbl.rls_enabled) {
        rlsLines.push(`ALTER TABLE ${qName} ENABLE ROW LEVEL SECURITY;`);
      }
      if (tbl.rls_forced) {
        rlsLines.push(`ALTER TABLE ${qName} FORCE ROW LEVEL SECURITY;`);
      }
    }
    for (const pol of policies) {
      const qTable = qualify(pol.schema_name, pol.table_name);
      const permissive = String(pol.permissive || 'PERMISSIVE').toUpperCase();
      const cmd = String(pol.cmd || 'ALL').toUpperCase();
      const roles = parsePgArray(pol.roles);
      const roleSql = roles.length > 0 ? roles.map(formatPolicyRole).join(', ') : 'PUBLIC';
      const lines = [
        `CREATE POLICY ${quoteIdent(pol.policy_name)} ON ${qTable}`,
        `  AS ${permissive}`,
        `  FOR ${cmd}`,
        `  TO ${roleSql}`,
      ];
      if (pol.qual != null && String(pol.qual).trim() !== '') {
        lines.push(`  USING (${pol.qual})`);
      }
      if (pol.with_check != null && String(pol.with_check).trim() !== '') {
        lines.push(`  WITH CHECK (${pol.with_check})`);
      }
      rlsLines.push(`${lines.join('\n')};`);
    }
    sections.push([
      '-- ── Row-Level Security & Policies ─────────────────────────────────────────',
      ...rlsLines,
    ].join('\n\n'));
  }

  const counts = {
    extensions: extensions.length,
    types: types.length,
    sequences: sequences.length,
    tables: tables.length,
    constraints: nonFkConstraints.length,
    indexes: indexes.length,
    foreignKeys: fkConstraints.length,
    views: regularViews.length,
    materializedViews: materializedViews.length,
    functions: functions.length,
    triggers: triggers.length,
    rlsTables: rlsTables.length,
    policies: policies.length,
  };

  return {
    sql: `${sections.join('\n\n')}\n`,
    schemas: normalizedSchemas,
    counts,
  };
}

/**
 * Query Postgres system catalogs over `pool` for the given schemas and build
 * the deterministic SQL schema snapshot.
 */
export async function captureSchemaSnapshot(pool, schemas, { now = Date.now } = {}) {
  const normalizedSchemas = [...new Set((schemas || ['public']).map((s) => String(s).trim()).filter(Boolean))];
  if (normalizedSchemas.length === 0) {
    throw new Error('At least one schema must be configured for schema snapshot');
  }

  const [
    extensionsRes,
    typesRes,
    sequencesRes,
    tablesRes,
    columnsRes,
    constraintsRes,
    indexesRes,
    viewsRes,
    functionsRes,
    triggersRes,
    rlsTablesRes,
    policiesRes,
  ] = await Promise.all([
    // 1. Extensions
    pool.query(
      `SELECT e.extname, n.nspname AS schema_name, e.extversion
       FROM pg_catalog.pg_extension e
       JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
       WHERE e.extname <> 'plpgsql'
         AND (n.nspname = ANY($1) OR n.nspname = 'extensions')
       ORDER BY e.extname`,
      [normalizedSchemas]
    ),

    // 2. Custom types (enum, range, composite, domain)
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         t.typname AS type_name,
         t.typtype::text AS typtype,
         CASE WHEN t.typtype = 'e' THEN (
           SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder)
           FROM pg_catalog.pg_enum e
           WHERE e.enumtypid = t.oid
         ) END AS enum_labels,
         CASE WHEN t.typtype = 'r' THEN (
           SELECT pg_catalog.format_type(r.rngsubtype, -1)
           FROM pg_catalog.pg_range r
           WHERE r.rngtypid = t.oid
         ) END AS range_subtype,
         CASE WHEN t.typtype = 'c' THEN (
           SELECT json_agg(
             json_build_object(
               'name', a.attname,
               'data_type', pg_catalog.format_type(a.atttypid, a.atttypmod)
             ) ORDER BY a.attnum
           )
           FROM pg_catalog.pg_attribute a
           WHERE a.attrelid = t.typrelid AND a.attnum > 0 AND NOT a.attisdropped
         ) END AS composite_attrs,
         CASE WHEN t.typtype = 'd' THEN pg_catalog.format_type(t.typbasetype, t.typtypmod) END AS domain_base_type,
         CASE WHEN t.typtype = 'd' THEN t.typdefault END AS domain_default,
         CASE WHEN t.typtype = 'd' THEN t.typnotnull END AS domain_not_null,
         CASE WHEN t.typtype = 'd' THEN (
           SELECT json_agg(
             json_build_object(
               'name', dc.conname,
               'definition', pg_catalog.pg_get_constraintdef(dc.oid, true)
             ) ORDER BY dc.conname
           )
           FROM pg_catalog.pg_constraint dc
           WHERE dc.contypid = t.oid
         ) END AS domain_constraints
       FROM pg_catalog.pg_type t
       JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
       LEFT JOIN pg_catalog.pg_class c ON c.oid = t.typrelid
       WHERE n.nspname = ANY($1)
         AND t.typtype IN ('e', 'r', 'c', 'd')
         AND (t.typrelid = 0 OR c.relkind = 'c')
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_type el WHERE el.oid = t.typelem AND el.typarray = t.oid
         )
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e'
         )
       ORDER BY
         CASE t.typtype WHEN 'e' THEN 1 WHEN 'r' THEN 2 WHEN 'c' THEN 3 WHEN 'd' THEN 4 ELSE 5 END,
         n.nspname,
         t.typname`,
      [normalizedSchemas]
    ),

    // 3. Sequences (including ownership and current value)
    pool.query(
      `SELECT
         s.schemaname AS schema_name,
         s.sequencename AS sequence_name,
         s.data_type::text AS data_type,
         s.start_value,
         s.min_value,
         s.max_value,
         s.increment_by,
         s.cycle,
         s.cache_size,
         s.last_value,
         own_ns.nspname AS owned_by_schema,
         own_tbl.relname AS owned_by_table,
         own_att.attname AS owned_by_column,
         NULLIF(own_att.attidentity::text, '') AS owned_by_identity
       FROM pg_catalog.pg_sequences s
       JOIN pg_catalog.pg_namespace n ON n.nspname = s.schemaname
       JOIN pg_catalog.pg_class seq_c ON seq_c.relnamespace = n.oid AND seq_c.relname = s.sequencename AND seq_c.relkind = 'S'
       LEFT JOIN pg_catalog.pg_depend d
         ON d.objid = seq_c.oid
         AND d.classid = 'pg_catalog.pg_class'::regclass
         AND d.refclassid = 'pg_catalog.pg_class'::regclass
         AND d.deptype IN ('a', 'i')
       LEFT JOIN pg_catalog.pg_class own_tbl ON own_tbl.oid = d.refobjid
       LEFT JOIN pg_catalog.pg_namespace own_ns ON own_ns.oid = own_tbl.relnamespace
       LEFT JOIN pg_catalog.pg_attribute own_att ON own_att.attrelid = own_tbl.oid AND own_att.attnum = d.refobjsubid
       WHERE s.schemaname = ANY($1)
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend ed WHERE ed.objid = seq_c.oid AND ed.deptype = 'e'
         )
       ORDER BY s.schemaname, s.sequencename`,
      [normalizedSchemas]
    ),

    // 4. Tables
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         c.relname AS table_name,
         c.relkind::text AS relkind,
         c.relpersistence::text AS relpersistence,
         pg_catalog.pg_get_partkeydef(c.oid) AS partition_key,
         CASE WHEN c.relispartition THEN pg_catalog.pg_get_expr(c.relpartbound, c.oid) ELSE NULL END AS partition_bound,
         parent_ns.nspname AS parent_schema,
         parent_c.relname AS parent_table
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_catalog.pg_inherits inh ON inh.inhrelid = c.oid AND c.relispartition
       LEFT JOIN pg_catalog.pg_class parent_c ON parent_c.oid = inh.inhparent
       LEFT JOIN pg_catalog.pg_namespace parent_ns ON parent_ns.oid = parent_c.relnamespace
       WHERE n.nspname = ANY($1)
         AND c.relkind IN ('r', 'p')
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e'
         )
       ORDER BY c.relispartition ASC, n.nspname, c.relname`,
      [normalizedSchemas]
    ),

    // 5. Columns
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         c.relname AS table_name,
         a.attnum,
         a.attname AS column_name,
         pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
         a.attnotnull AS not_null,
         NULLIF(a.attidentity::text, '') AS identity,
         NULLIF(a.attgenerated::text, '') AS generated,
         pg_catalog.pg_get_expr(ad.adbin, ad.adrelid) AS default_expr,
         coll.collname AS collation_name,
         coll_ns.nspname AS collation_schema
       FROM pg_catalog.pg_attribute a
       JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
       LEFT JOIN pg_catalog.pg_type typ ON typ.oid = a.atttypid
       LEFT JOIN pg_catalog.pg_collation coll ON coll.oid = a.attcollation AND a.attcollation <> 0 AND a.attcollation <> typ.typcollation
       LEFT JOIN pg_catalog.pg_namespace coll_ns ON coll_ns.oid = coll.collnamespace
       WHERE n.nspname = ANY($1)
         AND c.relkind IN ('r', 'p')
         AND a.attnum > 0
         AND NOT a.attisdropped
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e'
         )
       ORDER BY n.nspname, c.relname, a.attnum`,
      [normalizedSchemas]
    ),

    // 6. Constraints (PK, UNIQUE, CHECK, EXCLUSION, FK)
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         c.relname AS table_name,
         con.conname AS constraint_name,
         con.contype::text AS constraint_type,
         pg_catalog.pg_get_constraintdef(con.oid, true) AS definition
       FROM pg_catalog.pg_constraint con
       JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = ANY($1)
         AND c.relkind IN ('r', 'p')
         AND con.contype IN ('p', 'u', 'c', 'x', 'f')
         AND con.conislocal IS NOT FALSE
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e'
         )
       ORDER BY
         CASE con.contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 WHEN 'c' THEN 3 WHEN 'x' THEN 4 WHEN 'f' THEN 5 ELSE 6 END,
         n.nspname,
         c.relname,
         con.conname`,
      [normalizedSchemas]
    ),

    // 7. Indexes (excluding constraint-backing indexes)
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         t.relname AS table_name,
         ic.relname AS index_name,
         t.relkind::text AS table_kind,
         pg_catalog.pg_get_indexdef(i.indexrelid) AS definition
       FROM pg_catalog.pg_index i
       JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid
       JOIN pg_catalog.pg_class t ON t.oid = i.indrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
       WHERE n.nspname = ANY($1)
         AND t.relkind IN ('r', 'p', 'm')
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_constraint con WHERE con.conindid = i.indexrelid
         )
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = t.oid AND d.deptype = 'e'
         )
       ORDER BY n.nspname, t.relname, ic.relname`,
      [normalizedSchemas]
    ),

    // 8. Views & Materialized Views
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         c.relname AS view_name,
         c.relkind::text AS relkind,
         pg_catalog.pg_get_viewdef(c.oid, true) AS definition,
         c.reloptions
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = ANY($1)
         AND c.relkind IN ('v', 'm')
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e'
         )
       ORDER BY n.nspname, c.relname`,
      [normalizedSchemas]
    ),

    // 9. Functions & Procedures (deterministic across overloads via identity args)
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         p.proname AS function_name,
         p.prokind::text AS prokind,
         pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args,
         pg_catalog.pg_get_functiondef(p.oid) AS definition
       FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = ANY($1)
         AND p.prokind IN ('f', 'p')
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e'
         )
       ORDER BY n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid)`,
      [normalizedSchemas]
    ),

    // 10. Triggers
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         c.relname AS table_name,
         t.tgname AS trigger_name,
         t.tgenabled::text AS enabled,
         pg_catalog.pg_get_triggerdef(t.oid, true) AS definition
       FROM pg_catalog.pg_trigger t
       JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = ANY($1)
         AND NOT t.tgisinternal
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e'
         )
       ORDER BY n.nspname, c.relname, t.tgname`,
      [normalizedSchemas]
    ),

    // 11. RLS Enablement
    pool.query(
      `SELECT
         n.nspname AS schema_name,
         c.relname AS table_name,
         c.relrowsecurity AS rls_enabled,
         c.relforcerowsecurity AS rls_forced
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = ANY($1)
         AND c.relkind IN ('r', 'p')
         AND (c.relrowsecurity OR c.relforcerowsecurity)
         AND NOT EXISTS (
           SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e'
         )
       ORDER BY n.nspname, c.relname`,
      [normalizedSchemas]
    ),

    // 12. RLS Policies
    pool.query(
      `SELECT
         schemaname AS schema_name,
         tablename AS table_name,
         policyname AS policy_name,
         permissive,
         roles,
         cmd,
         qual,
         with_check
       FROM pg_catalog.pg_policies
       WHERE schemaname = ANY($1)
       ORDER BY schemaname, tablename, policyname`,
      [normalizedSchemas]
    ),
  ]);

  return buildSchemaSnapshotSql(
    {
      extensions: extensionsRes.rows,
      types: typesRes.rows,
      sequences: sequencesRes.rows,
      tables: tablesRes.rows,
      columns: columnsRes.rows,
      constraints: constraintsRes.rows,
      indexes: indexesRes.rows,
      views: viewsRes.rows,
      functions: functionsRes.rows,
      triggers: triggersRes.rows,
      rlsTables: rlsTablesRes.rows,
      policies: policiesRes.rows,
    },
    {
      schemas: normalizedSchemas,
      generatedAt: new Date(now()).toISOString(),
    }
  );
}

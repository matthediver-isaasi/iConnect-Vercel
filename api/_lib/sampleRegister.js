/**
 * The per-tenant register of seeded sample records and assets.
 *
 * Until its migration is applied every read reports `available: false` and the
 * is_sample flags remain the only marking, so older installs keep working.
 */
import { ABSENT, SAMPLE_FLAG_TABLES, SAMPLE_REGISTER } from './sampleGuard.js';

export async function readRegister(db, tenantId) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from(SAMPLE_REGISTER).select('*').eq('tenant_id', tenantId)
      .order('kind').order('source').order('ref').range(offset, offset + 999);
    if (error) {
      if (ABSENT.has(error.code)) return { available: false, rows: [] };
      throw error;
    }
    rows.push(...(data || []));
    if ((data?.length || 0) < 1000) return { available: true, rows };
  }
}

/** List seeded content. Re-registering never resets a "Keep this" choice. */
export async function registerSamples(db, tenantId, { records = [], assets = [] } = {}) {
  const entries = [
    ...records.map(({ table, id, snapshot }) => ({ tenant_id: tenantId, kind: 'record', source: table, ref: String(id), snapshot: snapshot || null })),
    ...assets.map(({ bucket, path }) => ({ tenant_id: tenantId, kind: 'asset', source: bucket, ref: path, snapshot: null })),
  ];
  if (!entries.length) return true;
  const { error } = await db.from(SAMPLE_REGISTER)
    .upsert(entries, { onConflict: 'tenant_id,kind,source,ref', ignoreDuplicates: true });
  if (error) {
    if (ABSENT.has(error.code)) return false;
    throw error;
  }
  return true;
}

export async function forgetSample(db, tenantId, kind, source, ref) {
  const { error } = await db.from(SAMPLE_REGISTER).delete()
    .eq('tenant_id', tenantId).eq('kind', kind).eq('source', source).eq('ref', String(ref));
  if (error && !ABSENT.has(error.code)) throw error;
}

/**
 * "Keep this": the item survives removal. It stays a sample record.
 * @returns 'saved', 'not_found' (not a sample of this tenant) or 'unavailable'.
 */
export async function setSampleKept(db, tenantId, { table, id, kept, by = null }) {
  const register = await readRegister(db, tenantId);
  if (!register.available) return 'unavailable';
  if (SAMPLE_FLAG_TABLES.has(table)) {
    const { data, error } = await db.from(table).select('id')
      .eq('id', id).eq('tenant_id', tenantId).eq('is_sample', true).limit(1);
    if (error && !ABSENT.has(error.code) && error.code !== '22P02') throw error;
    if (!data?.length) return 'not_found';
  } else if (!register.rows.some((row) => row.kind === 'record' && row.source === table && row.ref === String(id))) {
    return 'not_found';
  }
  if (!await registerSamples(db, tenantId, { records: [{ table, id }] })) return 'unavailable';
  const { error } = await db.from(SAMPLE_REGISTER)
    .update({ kept: !!kept, kept_at: kept ? new Date().toISOString() : null, kept_by: kept ? by : null })
    .eq('tenant_id', tenantId).eq('kind', 'record').eq('source', table).eq('ref', String(id));
  if (error) throw error;
  return 'saved';
}

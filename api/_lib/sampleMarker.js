/**
 * Labelling for records seeded as examples.
 *
 * Public projections add `is_sample: true` and nothing otherwise, so their
 * existing response shapes are unchanged for real records.
 */

export const sampleFlag = (row) => (row?.is_sample === true ? { is_sample: true } : {});

/**
 * Flag already-projected records, for readers whose own query cannot carry the
 * column. Call it after access checks: it never adds or removes records.
 * A label is not worth failing a page over, so lookup errors leave them as-is.
 */
export async function markSampleRecords(db, tenantId, table, records) {
  if (!records?.length) return records;
  try {
    const sampleIds = new Set();
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.from(table).select('id')
        .eq('tenant_id', tenantId).eq('is_sample', true).order('id').range(offset, offset + 999);
      if (error) return records;
      for (const row of data || []) sampleIds.add(row.id);
      if ((data?.length || 0) < 1000) break;
    }
    if (!sampleIds.size) return records;
    return records.map((record) => (sampleIds.has(record.id) ? { ...record, is_sample: true } : record));
  } catch {
    return records;
  }
}

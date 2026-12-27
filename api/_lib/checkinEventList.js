import { sampleFlag } from './sampleMarker.js';

/** Read the complete tenant-scoped picker, rather than silently truncating at 200. */
export async function listCheckinEvents(db, tenantId) {
  const read = async (table) => {
    const rows = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await db.from(table)
        .select(`id, title, start_date, end_date, location, is_online${table === 'event' ? ', is_complex, is_sample' : ''}`)
        .eq('tenant_id', tenantId)
        .eq('is_online', false)
        .or('qr_on_confirmation.is.null,qr_on_confirmation.eq.true')
        .order('start_date', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      if (!Array.isArray(data)) throw new Error('Event list unavailable');
      rows.push(...data);
      if (data.length < pageSize) return rows;
    }
  };
  const [simple, complex] = await Promise.all([read('event'), read('complex_event')]);
  return [
    ...simple.filter(row => !row.is_complex).map(row => ({ ...row, type: 'simple' })),
    ...complex.map(row => ({ ...row, type: 'complex' })),
  ].map(({ id, title, start_date, end_date, location, type, is_sample }) => ({
    id, title, start_date, end_date, location, type, ...sampleFlag({ is_sample }),
  })).sort((a, b) => {
    const date = value => {
      const timestamp = value ? Date.parse(value) : NaN;
      return Number.isFinite(timestamp) ? timestamp : Infinity;
    };
    return (date(a.start_date) - date(b.start_date)) ||
      (a.title || '').localeCompare(b.title || '') || a.id.localeCompare(b.id);
  });
}

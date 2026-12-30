/** In-memory stand-in for the database and storage, for library tests. */
import { randomUUID } from 'node:crypto';

const MISSING = { code: 'PGRST205', message: 'no table' };

/**
 * `cascades` maps a table to the [child, column] rows the database deletes with
 * it. `rpcs` answers database functions by name.
 */
export function fakeDb({ missing = [], cascades = {}, rpcs = {} } = {}) {
  const tables = {};
  const files = new Map();
  const failures = [];
  const rows = (name) => (tables[name] ||= []);
  const condition = (text) => {
    const [, column, operator, value] = text.match(/^([a-z_]+)\.(eq|neq|is|lt|not\.in)\.(.*)$/);
    if (operator === 'eq') return (row) => String(row[column]) === value;
    if (operator === 'neq') return (row) => String(row[column]) !== value;
    if (operator === 'is') return (row) => row[column] == null;
    if (operator === 'lt') return (row) => row[column] != null && row[column] < value;
    const list = value.slice(1, -1).split(',');
    return (row) => row[column] != null && !list.includes(String(row[column]));
  };
  function remove(name, hit) {
    tables[name] = rows(name).filter((r) => !hit.includes(r));
    const ids = hit.map((r) => r.id);
    for (const [child, column] of cascades[name] || []) remove(child, rows(child).filter((r) => ids.includes(r[column])));
  }
  function from(name) {
    const filters = [];
    let action = 'select', payload, options = {}, window, one = false, sort;
    const query = {
      select: (_c, opts) => { if (action === 'select') options = opts || {}; return query; },
      insert: (value) => { action = 'insert'; payload = [value].flat(); return query; },
      upsert: (value, opts) => { action = 'upsert'; payload = [value].flat(); options = opts; return query; },
      update: (value) => { action = 'update'; payload = value; return query; },
      delete: (opts) => { action = 'delete'; options = opts || {}; return query; },
      eq: (c, v) => { filters.push((r) => r[c] === v); return query; },
      neq: (c, v) => { filters.push((r) => r[c] !== v); return query; },
      match: (m) => { Object.entries(m).forEach(([c, v]) => filters.push((r) => r[c] === v)); return query; },
      in: (c, v) => { filters.push((r) => v.includes(r[c])); return query; },
      ilike: (c, v) => { filters.push((r) => String(r[c]).toLowerCase() === v.toLowerCase()); return query; },
      gte: (c, v) => { filters.push((r) => r[c] >= v); return query; },
      not: (c, op, v) => { filters.push(op === 'is' ? (r) => r[c] != null : condition(`${c}.not.in.${v}`)); return query; },
      or: (text) => { const parts = text.split(/,(?![^(]*\))/).map(condition); filters.push((r) => parts.some((p) => p(r))); return query; },
      order: (column) => { sort ||= column; return query; },
      range: (a, b) => { window = [a, b + 1]; return query; },
      limit: (n) => { window = [0, n]; return query; },
      single: () => { one = true; return query; },
      maybeSingle: () => { one = true; return query; },
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    };
    function run() {
      if (missing.includes(name)) return { data: null, error: MISSING };
      // A failure with `when` refuses every matching write; otherwise it happens once.
      const failure = failures.findIndex((f) => f.table === name && f.action === action && (!f.when || (payload || []).some(f.when)));
      if (failure !== -1) {
        const { code = 'XX000', when } = failures[failure];
        if (!when) failures.splice(failure, 1);
        return { data: null, error: { code, message: `simulated failure on ${name}` } };
      }
      if (action === 'insert' || action === 'upsert') {
        const keys = (options.onConflict || 'id').split(',');
        const added = [];
        for (const value of payload) {
          const existing = rows(name).find((r) => keys.every((k) => r[k] !== undefined && r[k] === value[k]));
          if (existing) { if (!options.ignoreDuplicates) Object.assign(existing, value); continue; }
          added.push({ ...(keys.includes('id') ? { id: randomUUID() } : {}), ...structuredClone(value) });
        }
        rows(name).push(...added);
        // As the database triggers do, queue CPD awards for bookings and check-ins.
        if (['booking', 'complex_event_booking', 'complex_event_session_checkin'].includes(name)) {
          for (const row of added) {
            rows('event_cpd_points_outbox').push({ id: randomUUID(), booking_id: row.booking_id || row.id });
          }
        }
        return { data: one ? added[0] : added, error: null };
      }
      let hit = rows(name).filter((r) => filters.every((f) => f(r)));
      if (action === 'update') { hit.forEach((r) => Object.assign(r, structuredClone(payload))); return { data: structuredClone(hit), error: null }; }
      if (action === 'delete') { remove(name, hit); return { count: hit.length, error: null }; }
      if (options.head) return { count: hit.length, data: null, error: null };
      if (sort) hit = [...hit].sort((a, b) => String(a[sort]).localeCompare(String(b[sort])));
      if (window) hit = hit.slice(...window);
      const data = structuredClone(hit);
      return { data: one ? data[0] ?? null : data, error: null };
    }
    return query;
  }
  return {
    tables, files, failures, from, rows, remove,
    rpc: async (name, args) => {
      if (missing.includes(name)) return { data: null, error: { code: 'PGRST202', message: 'no function' } };
      if (rpcs[name]) return rpcs[name](args, { rows, remove });
      if (name === 'increment_tenant_storage_bytes') {
        const tenant = rows('tenant').find((t) => t.id === args.p_tenant_id);
        tenant.storage_used_bytes = (tenant.storage_used_bytes || 0) + args.p_delta;
      }
      return { data: [], error: null };
    },
    storage: { from: (bucket) => ({
      download: async (path) => (files.has(`${bucket}/${path}`)
        ? { data: new Blob([files.get(`${bucket}/${path}`)]), error: null } : { data: null, error: { message: 'Object not found' } }),
      upload: async (path, body) => {
        if (files.has(`${bucket}/${path}`)) return { error: { message: 'The resource already exists', statusCode: '409' } };
        files.set(`${bucket}/${path}`, body); return { error: null };
      },
      info: async (path) => (files.has(`${bucket}/${path}`)
        ? { data: { size: files.get(`${bucket}/${path}`).length }, error: null }
        : { data: null, error: { message: 'Object not found', statusCode: '404' } }),
      copy: async (from, to, { destinationBucket }) => {
        if (files.has(`${destinationBucket}/${to}`)) return { error: { message: 'The resource already exists', statusCode: '409' } };
        files.set(`${destinationBucket}/${to}`, files.get(`${bucket}/${from}`)); return { data: {}, error: null };
      },
      remove: async (paths) => { paths.forEach((p) => files.delete(`${bucket}/${p}`)); return { error: null }; },
      getPublicUrl: (path) => ({ data: { publicUrl: `https://files.test/${bucket}/${path}` } }),
    }) },
  };
}

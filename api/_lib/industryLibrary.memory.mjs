// In-memory stand-in for the library tables, for tests. The SQL itself is
// covered by industryLibrary.postgres.test.mjs.
import { randomUUID } from 'node:crypto';

export function createMemoryLibrary() {
  const tables = { industry: [], industry_content_item: [], industry_content_asset: [], industry_content_audit: [], industry_generation_job: [], ai_usage_event: [], plan: [
    { code: 'starter', name: 'Core', features: ['membership', 'website-builder', 'news-resources-blogs', 'standard-events'], is_full_access: false, display_order: 1 },
    { code: 'enterprise', name: 'Pro', features: [], is_full_access: true, display_order: 3 },
  ] };
  const now = () => new Date().toISOString();
  const stamp = (row) => ({ id: randomUUID(), revision: 1, created_at: now(), updated_at: now(), ...row });

  function from(name) {
    const filters = [];
    let action = 'select';
    let payload;
    let single = false;
    let slice;
    let newestFirst = false;
    const query = {
      select: () => query,
      insert: (value) => { action = 'insert'; payload = value; return query; },
      update: (value) => { action = 'update'; payload = value; return query; },
      eq: (key, value) => { filters.push((r) => r[key] === value); return query; },
      in: (key, values) => { filters.push((r) => values.includes(r[key])); return query; },
      order: (_key, options) => { newestFirst = options?.ascending === false; return query; },
      range: (a, b) => { slice = [a, b + 1]; return query; },
      limit: () => query,
      single: () => { single = true; return query; },
      maybeSingle: () => { single = true; return query; },
      then(done, failed) {
        let rows;
        // The unique indexes the callers rely on.
        const clash = action === 'insert' && (
          (name === 'industry_content_item' && tables[name].some((r) => r.industry_id === payload.industry_id && r.library_key === payload.library_key))
          || (name === 'industry_generation_job' && tables[name].some((r) => r.industry_id === payload.industry_id && r.status === 'running')));
        if (clash) return Promise.resolve({ data: null, error: { code: '23505' } }).then(done, failed);
        if (action === 'insert') {
          rows = [stamp(payload)];
          tables[name].push(...rows);
        } else {
          rows = tables[name].filter((r) => filters.every((f) => f(r)));
          if (action === 'update') rows.forEach((r) => Object.assign(r, payload));
          if (newestFirst) rows = [...rows].reverse();
          if (slice) rows = rows.slice(...slice);
        }
        const data = structuredClone(single ? rows[0] ?? null : rows);
        return Promise.resolve({ data, error: null }).then(done, failed);
      },
    };
    return query;
  }

  const items = () => tables.industry_content_item;
  const chosen = (a) => (r) => r.industry_id === a.p_industry && a.p_ids.includes(r.id);
  const rpcs = {
    industry_content_overview: () => tables.industry.map((i) => {
      const own = items().filter((r) => r.industry_id === i.id);
      return { ...i, item_count: own.length, active_count: own.filter((r) => r.status === 'active').length, last_updated: i.updated_at };
    }),
    industry_content_set_status: (a) => items().filter(chosen(a)).map((r) => Object.assign(r, { status: a.p_status, revision: r.revision + 1 })).length,
    industry_content_delete: (a) => {
      const before = items().length;
      tables.industry_content_item = items().filter((r) => !chosen(a)(r));
      return before - items().length;
    },
    industry_duplicate: (a) => {
      const source = tables.industry.find((i) => i.id === a.p_source);
      const copy = stamp({ ...source, id: randomUUID(), code: a.p_code, name: a.p_name, active: false });
      tables.industry.push(copy);
      items().filter((r) => r.industry_id === source.id).forEach((r) => items().push({ ...structuredClone(r), id: randomUUID(), industry_id: copy.id }));
      return copy.id;
    },
  };

  const files = new Map();
  return {
    from,
    rpc: async (name, args) => ({ data: structuredClone(rpcs[name](args)), error: null }),
    rows: (name) => tables[name],
    storage: { from: () => ({
      upload: async (path, body, options) => { files.set(path, `data:${options.contentType};base64,${Buffer.from(body).toString('base64')}`); return { error: null }; },
      createSignedUploadUrl: async (path) => ({ data: { signedUrl: `/mock-upload/${path}` }, error: null }),
      createSignedUrls: async (paths) => ({ data: paths.map((path) => ({ path, signedUrl: files.get(path) || `/mock-file/${path}`, error: null })), error: null }),
      createSignedUrl: async (path) => ({ data: { signedUrl: files.get(path) || `/mock-file/${path}` }, error: null }),
    }) },
    addAsset: async (kind) => {
      const asset = stamp({ kind, file_name: `${kind}.file`, content_type: 'x', storage_path: randomUUID() });
      tables.industry_content_asset.push(asset);
      return asset;
    },
  };
}

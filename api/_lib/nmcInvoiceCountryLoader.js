import { NMC_TENANT, NMC_SHEETS, NMC_COUNTRY_SOURCES, nmcCountryValues,
  projectNmcInvoiceCountries } from './nmcMembershipReport.js';

// Export-only, demand-driven reads. Never load lower-priority country data for
// recipients already resolved, or change the report's membership authority.
export async function loadNmcInvoiceCountries(db, report, members, readAll) {
  const onlineIds = report.rows.filter(r => r.sheet === NMC_SHEETS[1]).map(r => r.memberId);
  if (!onlineIds.length) return report;
  const unique = ids => [...new Set(ids.filter(Boolean))];
  async function owners(table, ids, columns) {
    const found = new Map();
    ids = unique(ids);
    for (let index = 0; index < ids.length; index += 100) {
      const batch = ids.slice(index, index + 100);
      const rows = await readAll(() => db.from(table).select(columns, { count: 'exact' })
        .eq('tenant_id', NMC_TENANT).in('id', batch));
      for (const row of rows) {
        if (row.tenant_id !== NMC_TENANT || !batch.includes(row.id) || found.has(row.id)) {
          throw new Error('Invoice country relationship ownership mismatch');
        }
        found.set(row.id, row);
      }
    }
    return found;
  }
  async function country(scope, ids) {
    ids = unique(ids);
    if (!ids.length) return { fields: [], values: [], countries: new Map() };
    const { name, owner } = NMC_COUNTRY_SOURCES[scope];
    const fields = await readAll(() => db.from('preference_field')
      .select('id,tenant_id,name,entity_scope,is_active', { count: 'exact' })
      .eq('tenant_id', NMC_TENANT).eq('name', name).eq('entity_scope', scope).eq('is_active', true));
    nmcCountryValues(scope, ids, fields, []);
    const values = [];
    for (let index = 0; index < ids.length && fields.length; index += 100) {
      const batch = ids.slice(index, index + 100);
      const rows = await readAll(() => {
        let q = db.from(`${scope}_preference_value`)
          .select(`id,${scope === 'organization_group' ? 'tenant_id,' : ''}${owner},field_id,value`, { count: 'exact' })
          .in(owner, batch).eq('field_id', fields[0].id);
        // Legacy member/organisation values have no guaranteed tenant column;
        // ownership is established through tenant-validated owner IDs instead.
        if (scope === 'organization_group') q = q.eq('tenant_id', NMC_TENANT);
        return q;
      });
      nmcCountryValues(scope, batch, fields, rows);
      values.push(...rows);
    }
    return { fields, values, countries: nmcCountryValues(scope, ids, fields, values) };
  }
  const own = await country('member', onlineIds);
  const memberMap = new Map(members.map(m => [m.id, m]));
  let unresolved = onlineIds.filter(id => !own.countries.get(id)).map(id => memberMap.get(id));
  if (unresolved.some(m => !m || m.tenant_id !== NMC_TENANT)) {
    throw new Error('Invoice country relationship ownership mismatch');
  }
  const fallback = new Map();
  const orgs = await owners('organization', unresolved.map(m => m.organization_id),
    'id,tenant_id,organization_group_id');
  const orgCountries = await country('organization', [...orgs.keys()]);
  for (const m of unresolved) {
    const value = orgCountries.countries.get(m.organization_id);
    if (value) fallback.set(m.id, value);
  }
  unresolved = unresolved.filter(m => !fallback.has(m.id));
  // Only unorganised members may use a direct group. A stale direct assignment
  // cannot replace a missing organisation parent or a broken organisation link.
  const direct = await owners('member', unresolved.filter(m => !m.organization_id).map(m => m.id),
    'id,tenant_id,organization_id,organization_group_id');
  for (const m of unresolved.filter(m => !m.organization_id)) {
    if (!direct.has(m.id) || direct.get(m.id).organization_id) {
      throw new Error('Invoice country relationships changed during loading; retry');
    }
  }
  const effective = m => m.organization_id
    ? orgs.get(m.organization_id)?.organization_group_id : direct.get(m.id)?.organization_group_id;
  const groups = await owners('organization_group', unresolved.map(effective), 'id,tenant_id');
  const groupCountries = await country('organization_group', [...groups.keys()]);
  for (const m of unresolved) {
    const value = groupCountries.countries.get(effective(m));
    if (value) fallback.set(m.id, value);
  }
  return projectNmcInvoiceCountries(report, own.fields, own.values, fallback);
}

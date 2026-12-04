// Closed SQL vocabulary: no caller-supplied SQL, RPCs, writes or application imports.
import assert from 'node:assert/strict';
import { TENANT, keys } from './bnms-invoice-address-preview.mjs';

export const SQL = Object.freeze({
  begin: 'begin isolation level repeatable read read only',
  settings: "select current_setting('transaction_read_only') read_only, current_setting('transaction_isolation') isolation, current_database() database, current_user db_user, clock_timestamp() captured_at, (select ssl from pg_stat_ssl where pid=pg_backend_pid()) tls",
  tenant: 'select id,name,slug from public.tenant where id=$1',
  catalog: `select table_name,column_name,data_type from information_schema.columns
    where table_schema='public' and (table_name in ('invoicing_address_private','member','organization','role','member_role','member_roles','member_secondary_role')
    or table_name in (select table_name from information_schema.columns where table_schema='public'
      and column_name='member_id' and table_name ilike '%role%')) order by table_name,column_name`,
  privacy: `select c.relrowsecurity rls,c.relforcerowsecurity force_rls,
    has_table_privilege('anon',c.oid,'SELECT') anon_read,
    has_table_privilege('authenticated',c.oid,'SELECT') authenticated_read,
    (select count(*)::int from information_schema.column_privileges p where p.table_schema='public'
      and p.table_name='invoicing_address_private' and p.grantee in ('PUBLIC','anon','authenticated')) exposed_column_grants
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname='invoicing_address_private'`,
  memberCount: 'select count(*)::int total from public.member where id=any($1::uuid[])',
  members: `select m.id,m.tenant_id,m.organization_id,m.role_id,m.status,o.tenant_id organization_tenant_id
    from public.member m left join public.organization o on o.id=m.organization_id
    where m.id=any($1::uuid[]) order by m.id`,
  addresses: `select tenant_id,owner_type,owner_id,${keys.join(',')} from public.invoicing_address_private
    where owner_type='member' and owner_id=any($1::uuid[]) order by tenant_id,owner_id`,
  secondary: 'select member_id,role_id from public.member_role where member_id=any($1::uuid[]) order by member_id,role_id',
  roles: 'select id,name,tenant_id from public.role order by id',
  rollback: 'rollback',
});

// Only named statements above can reach the client. Unknown names (including
// arbitrary SELECT function calls) fail before query dispatch.
export function reader(client, journal) {
  return async (name, parameters = []) => {
    assert.ok(Object.hasOwn(SQL, name), 'Forbidden preview statement');
    const result = await client.query(SQL[name], parameters);
    journal.push({ statement: name, rows: result.rows.length });
    return result.rows;
  };
}

export async function captureSnapshot(client, ids) {
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(id => /^[0-9a-f-]{36}$/.test(id)));
  const journal = [], q = reader(client, journal);
  await q('begin');
  try {
    const [settings] = await q('settings');
    assert.equal(settings.read_only, 'on');
    assert.equal(settings.isolation, 'repeatable read');
    assert.equal(settings.tls, true, 'Verified TLS required');
    const tenants = await q('tenant', [TENANT]);
    assert.equal(tenants.length, 1);
    const tenant = tenants[0];
    assert.equal(tenant.name, 'BNMS'); assert.equal(tenant.slug, 'bnms');
    const catalog = await q('catalog');
    const columns = table => catalog.filter(c => c.table_name === table);
    for (const key of keys) assert.ok(columns('invoicing_address_private').some(c => c.column_name === key && c.data_type === 'text'), 'Protected address schema mismatch');
    for (const table of ['member', 'organization']) assert.ok(!columns(table).some(c => keys.includes(c.column_name)), 'Unexpected public owner billing columns');
    const privacy = await q('privacy');
    assert.equal(privacy.length, 1);
    assert.deepEqual(privacy[0], { rls: true, force_rls: true, anon_read: false, authenticated_read: false, exposed_column_grants: 0 }, 'Private storage access mismatch');
    // These reviewed schemas describe invitations, historical role transitions,
    // term-specific override evidence or Sales contact roles, not a member's
    // simultaneous tenant role assignments. Retain catalog evidence, not tokens.
    const ancillaryRoles = {
      member_group_role_invitation: ['group_role', 'assignment_id', 'status'],
      membership_arrears_role_action: ['previous_role_id', 'assigned_role_id', 'restored_at'],
      membership_post_grace_role_override: ['target_role_id', 'history_id', 'effective_from'],
      opportunity_contact_role: ['opportunity_id', 'role', 'is_primary'],
    };
    const discoveredRoles = [...new Set(catalog.filter(c => c.column_name === 'member_id' && c.table_name.includes('role')).map(c => c.table_name))];
    for (const table of discoveredRoles.filter(t => Object.hasOwn(ancillaryRoles, t))) {
      assert.ok(ancillaryRoles[table].every(key => columns(table).some(c => c.column_name === key)), 'Ancillary role schema drift');
    }
    const secondaryTables = discoveredRoles.filter(t => !Object.hasOwn(ancillaryRoles, t));
    assert.ok(secondaryTables.every(t => t === 'member_role'), 'Unrecognised secondary role schema requires review');
    assert.ok(columns('member').filter(c => c.column_name.includes('role')).every(c => ['role_id', 'role_effective_from'].includes(c.column_name)), 'Unrecognised member role columns');
    const members = [], addresses = [], secondary = [], batches = [];
    // Every identity is queried globally, not filtered to BNMS before matching.
    for (let offset = 0; offset < ids.length; offset += 200) {
      const batch = ids.slice(offset, offset + 200);
      const [{ total }] = await q('memberCount', [batch]);
      const found = await q('members', [batch]);
      assert.equal(found.length, total, 'Incomplete member batch');
      assert.equal(new Set(found.map(m => m.id)).size, found.length);
      assert.ok(found.every(m => batch.includes(m.id)));
      const saved = await q('addresses', [batch]);
      const assignments = secondaryTables.length ? await q('secondary', [batch]) : [];
      members.push(...found); addresses.push(...saved); secondary.push(...assignments);
      batches.push({ requested: batch.length, matched: found.length, addresses: saved.length, secondary: assignments.length });
    }
    // Direct SQL has no REST row cap. PK/unique checks plus independent counts
    // reconcile all bounded identities, including explicit unmatched outcomes.
    const roles = await q('roles');
    assert.equal(roles.filter(r => r.tenant_id === TENANT && r.name === 'CPD Guest').length, 1, 'CPD Guest role missing/ambiguous');
    return { tenant, settings, catalog, privacy, secondaryTables, members, addresses, secondary,
      roles, batches, requested: ids.length, capturedAt: new Date(settings.captured_at).toISOString(), journal };
  } finally { await q('rollback'); }
}

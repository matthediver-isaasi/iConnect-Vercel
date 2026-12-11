// Keep this helper self-contained (no imports outside api/_lib) so isolated
// membership test sandboxes that copy api/_lib/ continue to load cleanly.
const INVOICING_ADDRESS_KEYS = [
  'invoicing_address_line1',
  'invoicing_address_line2',
  'invoicing_city',
  'invoicing_region',
  'invoicing_postal_code',
  'invoicing_country',
];

const ENTITY_TABLES = {
  member: { table: 'member', prefTable: 'member_preference_value', entityCol: 'member_id' },
  organization: { table: 'organization', prefTable: 'organization_preference_value', entityCol: 'organization_id' },
  organization_group: { table: 'organization_group', prefTable: 'organization_group_preference_value', entityCol: 'organization_group_id' },
};

function formatStructuredInvoicingAddress(row) {
  if (!row || typeof row !== 'object') return null;
  const values = INVOICING_ADDRESS_KEYS.map(key => typeof row[key] === 'string' ? row[key].trim() : '');
  if (!values[0]) return null;
  return values.filter(Boolean).join('\n');
}

async function fetchPrivateInvoicingAddress(supabase, entityType, entityId, tenantId, columns = INVOICING_ADDRESS_KEYS.join(',')) {
  let query = supabase
    .from('invoicing_address_private')
    .select(columns)
    .eq('owner_type', entityType)
    .eq('owner_id', entityId);
  if (tenantId) {
    query = query.eq('tenant_id', tenantId);
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function resolveInvoiceAddress(supabase, config, entityId, entityType) {
  if (!config) return null;

  const target = ENTITY_TABLES[entityType];
  if (!target) return null;

  const fieldName = config.invoice_address_field_name;
  const fieldId = config.invoice_address_field_id;

  if (fieldName) {
    try {
      if (INVOICING_ADDRESS_KEYS.includes(fieldName)) {
        const data = await fetchPrivateInvoicingAddress(supabase, entityType, entityId, config.tenant_id, fieldName);
        return data?.[fieldName] || null;
      }
      const { data } = await supabase
        .from(target.table)
        .select(fieldName)
        .eq('id', entityId)
        .maybeSingle();
      return data?.[fieldName] || null;
    } catch (err) {
      console.error('[InvoiceAddressResolver] Error fetching core field:', err.message);
      return null;
    }
  }

  if (fieldId) {
    try {
      const { data } = await supabase
        .from(target.prefTable)
        .select('value')
        .eq(target.entityCol, entityId)
        .eq('field_id', fieldId)
        .maybeSingle();
      return data?.value || null;
    } catch (err) {
      console.error('[InvoiceAddressResolver] Error fetching custom field:', err.message);
      return null;
    }
  }

  if (entityType === 'organization') {
    try {
      const { data } = await supabase
        .from('organization')
        .select('invoicing_address')
        .eq('id', entityId)
        .maybeSingle();
      return data?.invoicing_address || null;
    } catch (err) {
      console.error('[InvoiceAddressResolver] Error fetching default org address:', err.message);
      return null;
    }
  }

  if (entityType === 'organization_group') {
    try {
      const data = await fetchPrivateInvoicingAddress(supabase, 'organization_group', entityId, config.tenant_id);
      return formatStructuredInvoicingAddress(data);
    } catch (err) {
      console.error('[InvoiceAddressResolver] Error fetching default group address:', err.message);
      return null;
    }
  }

  return null;
}

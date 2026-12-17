import {
  DEFAULT_SALES_SETTINGS,
  SALES_SEQUENCE_KINDS,
  mapSalesSettingsRow,
} from '../../shared/salesContracts.js';
import { SalesHttpError } from './salesAccess.js';

const SETTINGS_COLUMNS = [
  'partnership_terms_html',
  'tenant_id', 'quote_prefix', 'quote_number_padding', 'default_currency',
  'default_tax_rate_bps', 'default_terms', 'module_enabled', 'version', 'updated_at', 'quote_task_list_name',
  'show_internal_code', 'show_sku',
  'quote_singular_name', 'quote_plural_name', 'quote_url_segment',
  'billing_presets',
].join(',');

export async function getSalesSettings(db, tenantId) {
  const result = await db.from('sales_settings').select(SETTINGS_COLUMNS)
    .eq('tenant_id', tenantId).maybeSingle();
  if (result.error) throw result.error;
  if (result.data) return mapSalesSettingsRow(result.data);
  return { ...DEFAULT_SALES_SETTINGS, updatedAt: null };
}

export async function allocateSalesNumber(db, tenantId, actor, kind = 'quote') {
  if (!SALES_SEQUENCE_KINDS.includes(kind)) throw new SalesHttpError(400, 'Unsupported Sales sequence kind');
  const { data, error } = await db.rpc('allocate_sales_identifier', {
    p_tenant_id: tenantId,
    p_kind: kind,
    p_actor_id: actor.actorId,
    p_actor_type: actor.actorType,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.identifier) throw new Error('Identifier allocation returned no value');
  return { kind, identifier: row.identifier, sequenceValue: Number(row.sequence_value) };
}

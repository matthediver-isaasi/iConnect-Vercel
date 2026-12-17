import {
  mapSalesSettingsRow,
} from '../../shared/salesContracts.js';
import { SalesHttpError } from './salesAccess.js';
import { sanitizeAgreementHtml } from './salesAgreementHtml.js';
import { getSalesSettings, allocateSalesNumber } from './salesSettingsRead.js';
export { getSalesSettings, allocateSalesNumber };

export async function patchSalesSettings(db, tenantId, actor, patch) {
  const { data, error } = await db.rpc('patch_sales_settings', {
    p_tenant_id: tenantId,
    p_expected_version: patch.expectedVersion,
    p_patch: {
      ...(patch.partnershipTermsHtml !== undefined ? { partnershipTermsHtml: sanitizeAgreementHtml(patch.partnershipTermsHtml) } : {}),
      ...(patch.billingPresets !== undefined ? { billingPresets: patch.billingPresets } : {}),
      ...(patch.showInternalCode !== undefined ? { showInternalCode: patch.showInternalCode } : {}),
      ...(patch.showSku !== undefined ? { showSku: patch.showSku } : {}),
      ...(patch.quoteSingularName !== undefined ? { quoteSingularName: patch.quoteSingularName.trim() } : {}),
      ...(patch.quotePluralName !== undefined ? { quotePluralName: patch.quotePluralName.trim() } : {}),
      ...(patch.quoteUrlSegment !== undefined ? { quoteUrlSegment: patch.quoteUrlSegment } : {}),
      ...(patch.quotePrefix !== undefined ? { quotePrefix: patch.quotePrefix } : {}),
      ...(patch.quoteNumberPadding !== undefined ? { quoteNumberPadding: patch.quoteNumberPadding } : {}),
      ...(patch.defaultCurrency !== undefined ? { defaultCurrency: patch.defaultCurrency } : {}),
      ...(patch.defaultTaxRateBps !== undefined ? { defaultTaxRateBps: patch.defaultTaxRateBps } : {}),
      ...(patch.defaultTerms !== undefined ? { defaultTerms: patch.defaultTerms } : {}),
      ...(patch.moduleEnabled !== undefined ? { moduleEnabled: patch.moduleEnabled } : {}),
      ...(patch.quoteTaskListName !== undefined ? { quoteTaskListName: patch.quoteTaskListName.trim() } : {}),
    },
    p_actor_id: actor.actorId,
    p_actor_type: actor.actorType,
  });
  if (error) {
    if (error.code === 'PT409' || error.code === '40001') {
      const conflict = new SalesHttpError(409, 'Sales settings were changed; reload and retry');
      conflict.code = 'SALES_SETTINGS_VERSION_CONFLICT';
      throw conflict;
    }
    if (error.code === '22023' && patch.billingPresets !== undefined) throw new SalesHttpError(400, 'Invalid billing presets; refresh settings and check names, defaults and whole calendar days');
    throw error;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error('Settings update returned no row');
  return mapSalesSettingsRow(row);
}

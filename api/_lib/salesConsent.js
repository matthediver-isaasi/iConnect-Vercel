/**
 * Cookie consent and Google Analytics for isaasi.co.uk. The sales website is not
 * a workspace: its measurement ID comes only from the platform's own setting,
 * never from a workspace's settings.
 */
import { supabase } from './database.js';
import { cachedRead } from './shortTtlCache.js';
import { CONSENT_DEFAULTS, validateConsentOverrides } from '../../shared/cookieConsent.js';
import { SALES_ANALYTICS_KEY, isMeasurementId } from '../../shared/salesAnalytics.js';

// isaasi's own workspace only holds the visitors' consent records; its settings are never read.
const RECORD_HOLDER_SLUG = 'isaasi';

function privacyLink(value) {
  try {
    return validateConsentOverrides({ privacyUrl: String(value || '').trim() }).privacyUrl;
  } catch {
    return '';
  }
}

export async function loadSalesConsent(db = supabase) {
  const read = async () => {
    const [preference, holder] = await Promise.all([
      db.from('platform_preferences').select('value').eq('key', SALES_ANALYTICS_KEY).maybeSingle(),
      db.from('tenant').select('id').eq('slug', RECORD_HOLDER_SLUG).maybeSingle(),
    ]);
    if (preference.error || holder.error) throw preference.error || holder.error;
    return { value: preference.data?.value || {}, holderId: holder.data?.id || null };
  };
  const { value, holderId } = db === supabase
    ? await cachedRead(`platform_preferences:${SALES_ANALYTICS_KEY}`, read, { ttlMs: 60_000 })
    : await read();
  const measurementId = isMeasurementId(value.measurementId) ? value.measurementId : null;
  const active = !!(measurementId && holderId);
  return {
    tenant: { id: holderId, slug: null, settings: { ga4_measurement_id: measurementId } },
    active,
    effective: {
      ...CONSENT_DEFAULTS,
      enabled: active,
      analyticsEnabled: active,
      description: 'Necessary storage keeps this website working. With your permission we also use Google Analytics to see how the website is used.',
      privacyUrl: privacyLink(value.privacyUrl),
    },
  };
}

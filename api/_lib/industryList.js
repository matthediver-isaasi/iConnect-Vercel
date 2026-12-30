/**
 * The one industry list, as the setup wizard reads it. Until the library is
 * installed (or if it cannot be read) the built-in organisation types are used.
 */
import { ONBOARDING_PERSONAS, normalizePersona } from '../../shared/onboardingOptions.js';

const builtIn = ONBOARDING_PERSONAS.map((p) => ({ code: p.code, label: p.label, text: p.text }));

/** Active industries, plus the one already saved so it still shows as chosen. */
export async function loadWizardIndustries(db, saved) {
  try {
    const { data, error } = await db.from('industry')
      .select('code, name, description, icon, active').order('display_order').order('name');
    if (error) throw error;
    const chosen = normalizePersona(saved);
    const offered = (data || []).filter((row) => row.active || row.code === chosen)
      .map((row) => ({ code: row.code, label: row.name, text: row.description, icon: row.icon }));
    return offered.length ? offered : builtIn;
  } catch (error) {
    if (!['42P01', 'PGRST205'].includes(error.code)) console.warn('[industries] could not read the list:', error.message);
    return builtIn;
  }
}

/** Any code the list has ever held stays valid, including switched-off ones. */
export async function isKnownIndustry(db, value) {
  const code = normalizePersona(value);
  if (builtIn.some((p) => p.code === code)) return true;
  if (typeof code !== 'string' || !/^[a-z0-9_]{2,60}$/.test(code)) return false;
  const { data, error } = await db.from('industry').select('code').eq('code', code).maybeSingle();
  return !error && Boolean(data);
}

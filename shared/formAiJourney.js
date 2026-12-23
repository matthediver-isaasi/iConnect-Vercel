/**
 * Shared configuration and field classification for Form-Graph AI Membership Journey.
 *
 * Pure, React-free module shared by the server graph/endpoint, portal routing,
 * FormSettings admin UI, and FormView conversational UI.
 */

export const FORM_AI_JOURNEY_MODES = Object.freeze(['ai', 'standard']);

export const DEFAULT_FORM_AI_JOURNEY_SETTINGS = Object.freeze({
  enabled: false,
  default_mode: 'ai',
  allow_standard_fallback: true,
  assistant_name: '',
  welcome_message: '',
});

const MAX_ASSISTANT_NAME_LENGTH = 100;
const MAX_WELCOME_MESSAGE_LENGTH = 1000;

export const DISPLAY_ONLY_FIELD_TYPES = new Set([
  'instructions',
  'image',
  'section_header',
  'heading',
  'paragraph',
  'divider',
  'spacer',
  'html',
  'sales_cart_view',
]);

export const PAYMENT_FIELD_TYPES = new Set([
  'payment',
  'membership_payment',
]);

export const QUICK_REPLY_FIELD_TYPES = new Set([
  'radio',
  'select',
  'boolean',
  'checkbox',
]);

/**
 * Field types that must be completed through an inline structured FormRenderer
 * control inside the chat rather than free-text LLM extraction.
 */
export const INLINE_STRUCTURED_FIELD_TYPES = new Set([
  'organization_dropdown',
  'organisation_dropdown',
  'organisation_group_dropdown',
  'relationship_dropdown',
  'address_lookup',
  'repeatable_rows',
  'file',
  'communication_preferences',
  'terms_conditions',
  'signature',
  'contact',
  'grouped_question',
  'category_multiselect',
  'countries',
]);

/**
 * Field types that can be filled either via natural language OR via an inline
 * picker control when focused directly.
 */
export const HYBRID_PICKER_FIELD_TYPES = new Set([
  'country',
  'date',
]);

/**
 * Normalize raw `form.ai_journey_settings` into a clean, bounded object.
 */
export function normalizeFormAiJourneySettings(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_FORM_AI_JOURNEY_SETTINGS };
  }
  const enabled = raw.enabled === true;
  const default_mode = FORM_AI_JOURNEY_MODES.includes(raw.default_mode)
    ? raw.default_mode
    : 'ai';
  const allow_standard_fallback = raw.allow_standard_fallback !== false;
  const assistant_name = typeof raw.assistant_name === 'string'
    ? raw.assistant_name.trim().slice(0, MAX_ASSISTANT_NAME_LENGTH)
    : '';
  const welcome_message = typeof raw.welcome_message === 'string'
    ? raw.welcome_message.trim().slice(0, MAX_WELCOME_MESSAGE_LENGTH)
    : '';

  return {
    enabled,
    default_mode,
    allow_standard_fallback,
    assistant_name,
    welcome_message,
  };
}

/**
 * AI Journey is only eligible on standard (non-survey, non-contract) forms with
 * `ai_journey_settings.enabled === true`. Standard membership application forms
 * that trigger post-submission Due Diligence (`due_diligence_required: true`)
 * remain eligible.
 */
export function isFormEligibleForAiJourney(form) {
  if (!form || typeof form !== 'object') return false;
  if (![null, undefined, 'standard'].includes(form.form_type)) return false;
  if (form.is_contract === true) return false;
  return true;
}

export function isFormAiJourneyEnabled(form) {
  if (!isFormEligibleForAiJourney(form)) return false;
  return normalizeFormAiJourneySettings(form.ai_journey_settings).enabled === true;
}

/**
 * Build the canonical `/FormView` href for a joining or renewal root form.
 * Preserves the exact legacy `/FormView?slug=<slug>` format when AI Journey
 * is not enabled on the form, and appends `&mode=ai` when enabled.
 */
export function buildFormAiJourneyEntryHref(slug, aiJourneySettings, { forceStandard = false } = {}) {
  const base = `/FormView?slug=${encodeURIComponent(String(slug || ''))}`;
  if (forceStandard) return base;
  const settings = normalizeFormAiJourneySettings(aiJourneySettings);
  if (!settings.enabled || settings.default_mode !== 'ai') return base;
  return `${base}&mode=ai`;
}

/**
 * Determine whether a field should be rendered as an inline structured widget
 * inside the AI Journey chat.
 */
export function isInlineStructuredField(field) {
  if (!field?.type) return false;
  return INLINE_STRUCTURED_FIELD_TYPES.has(field.type);
}

/**
 * Determine whether a field can safely be populated from LLM extraction.
 * Specialised widgets, payment fields, hidden fields, and terms acceptance
 * must never be silently filled by the LLM.
 */
export function isLlmExtractableField(field) {
  if (!field?.id || !field?.type) return false;
  if (field.type === 'hidden') return false;
  if (DISPLAY_ONLY_FIELD_TYPES.has(field.type)) return false;
  if (PAYMENT_FIELD_TYPES.has(field.type)) return false;
  if (INLINE_STRUCTURED_FIELD_TYPES.has(field.type)) return false;
  return true;
}

/**
 * Determine whether a field is an interactive answerable input (excluding
 * display-only and payment fields).
 */
export function isCollectibleFormField(field) {
  if (!field?.id || !field?.type) return false;
  if (field.type === 'hidden') return false;
  if (DISPLAY_ONLY_FIELD_TYPES.has(field.type)) return false;
  if (PAYMENT_FIELD_TYPES.has(field.type)) return false;
  if (field.repeatable_field_id || field.parent_repeatable_field_id) return false;
  return true;
}

/**
 * Check whether a field currently has a non-empty answer in `formValues`.
 */
export function isFormFieldAnswered(field, value) {
  if (!field) return false;
  if (value === undefined || value === null) return false;
  if (field.type === 'boolean' || field.type === 'terms_conditions') {
    if (field.type === 'terms_conditions') {
      if (typeof value === 'boolean') return value === true;
      if (value && typeof value === 'object') return value.accepted === true || value.checked === true;
      return String(value).toLowerCase() === 'true';
    }
    return typeof value === 'boolean' || value === 'true' || value === 'false';
  }
  if (field.type === 'address_lookup') {
    if (typeof value === 'string') return value.trim().length > 0;
    if (value && typeof value === 'object') {
      return Boolean(
        (value.line_1 || value.line1 || value.address_line_1 || '').toString().trim()
        && (value.post_town || value.city || value.town || value.postcode || value.postal_code || '').toString().trim()
      );
    }
    return false;
  }
  if (field.type === 'file') {
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    if (value && typeof value === 'object') return Boolean(value.file_url || value.storage_path || value.url);
    return false;
  }
  if (field.type === 'repeatable_rows') {
    return Array.isArray(value) && value.length > 0;
  }
  if (field.type === 'communication_preferences') {
    return Array.isArray(value) || (value && typeof value === 'object');
  }
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') {
    if ('value' in value) return isFormFieldAnswered({ ...field, type: 'text' }, value.value);
    return Object.values(value).some((v) => v !== undefined && v !== null && String(v).trim() !== '');
  }
  return String(value).trim().length > 0;
}

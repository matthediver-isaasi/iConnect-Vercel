import { validateAnonymousCompletionConfiguration } from './surveyCompletionPolicy.js';
// Portable, dependency-free semantics. This module is also the renderer profile,
// not a promise that a particular mobile build has implemented the profile.
export const NATIVE_SURVEY_CONTRACT = 'native-session-surveys/2.0.0';
export const NATIVE_SURVEY_PROFILE = 'static-session-feedback/1.0.0';
export const NATIVE_SURVEY_RULES = 'survey-rules/1.0.0';
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const populated = value => value !== null && value !== undefined && value !== false && value !== ''
  && (!Array.isArray(value) || value.length > 0) && (!plain(value) || Object.keys(value).length > 0);
export const NATIVE_TYPES = ['text', 'textarea', 'email', 'url', 'tel', 'number',
  'percentage', 'currency', 'date', 'time', 'boolean', 'terms_conditions',
  'dropdown', 'select', 'radio', 'checkbox', 'list', 'score'];
const choices = ['dropdown', 'select', 'radio', 'checkbox'];
const fieldKeys = new Set(('id type label description placeholder required page_id default_value starts_hidden '
  + 'width score_style score_min score_max score_labels allow_na na_label weight reverse_scoring '
  + 'include_in_overall reporting_name reporting_category show_question_number '
  + 'options min_selections max_selections limit_type max_characters max_words currency_symbol').split(' '));
const formMetadata = new Set(('id tenant_id name slug description form_type fields pages visibility_rules '
  + 'survey_settings is_active access_policy created_at created_date updated_at updated_date created_by '
  + 'survey_audit_log layout_type form_width submit_button_text success_message redirect_url '
  + 'deactivate_at entity_action allow_save_continue_later prefill_source').split(' '));
const settingsKeys = new Set(('status lifecycle_state current_version has_unpublished_changes '
  + 'response_identity anonymous_completion_version one_submission_per_respondent anonymity_threshold '
  + 'show_progress show_intro intro_text success_message').split(' '));
const operators = ['equals', 'not_equals', 'is_empty', 'is_not_empty', 'contains',
  'greater_than', 'greater_than_or_equal', 'less_than', 'less_than_or_equal'];
export const optionValue = option => typeof option === 'string' ? option
  : String(option?.value ?? option?.id ?? '');
const missing = value => value === undefined || value === null || value === ''
  || typeof value === 'string' && !value.trim() || Array.isArray(value) && !value.length;
const scalar = value => plain(value) && typeof value.score === 'number' ? value.score : value;
const cloneJSON = value => JSON.parse(JSON.stringify(value));
const emptyPipelines = value => Array.isArray(value) ? value.length === 0
  : plain(value) && Object.keys(value).every(k => ['members', 'organisations'].includes(k))
    && ['members', 'organisations'].every(k => Array.isArray(value[k]) && value[k].length === 0);
const contractDefaults = {
  timeout_days: 30, organization_id: null, reminders: [], require_signature: true, signers: [],
  timeout_email_template_id: null, source_dd_form_id: null, applicant_name_field: null,
  applicant_email_field: null, alternative_signer_form_id: null,
};
const dormantScoreDefaults = {
  score_style: 'stars', score_min: 1, score_max: 5, weight: 1,
  allow_na: false, reverse_scoring: false, include_in_overall: true,
};
function dormantFormValue(form, key, value) {
  if (key === 'submission_count') return Number.isInteger(value) && value >= 0;
  if (key === 'entity_pipelines') return emptyPipelines(value);
  if (['application_level', 'create_entity_type'].includes(key))
    return emptyPipelines(form.entity_pipelines) && ['member', 'organization', 'both'].includes(value);
  if (['member_entity_action', 'organization_entity_action'].includes(key)) return value === 'none';
  if (key === 'structured_actions') return plain(value) && value.version === 1
    && Array.isArray(value.actions) && value.actions.length === 0
    && Object.keys(value).every(k => ['version', 'actions'].includes(k));
  if (key === 'contract_settings') return form.is_contract !== true && plain(value)
    && Object.entries(value).every(([k, v]) => Object.hasOwn(contractDefaults, k)
      && (Array.isArray(contractDefaults[k]) ? Array.isArray(v) && !v.length : v === contractDefaults[k]));
  if (key === 'deactivate_timezone' && !populated(form.deactivate_at) && typeof value === 'string') {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
  }
  return false;
}
export function surveyValueFilled(field, value) {
  if (field.type === 'terms_conditions') return value === true;
  if (field.type === 'boolean') return typeof value === 'boolean';
  if (field.type === 'score') return plain(value) && (value.na === true && field.allow_na === true
    || Number.isInteger(value.score) && value.score >= ((field.score_style === 'nps' ? 0 : field.score_min) ?? 1)
      && value.score <= ((field.score_style === 'nps' ? 10 : field.score_max) ?? 5));
  return !missing(value);
}

// Unknown non-empty configuration is unsupported, including internal columns
// added later. An empty/default dependency must not hide a configured side effect.
export function assessNativeSurvey(form, snapshot, { sessionAssignment = true } = {}) {
  const reasons = [];
  const reject = (code, path) => reasons.push({ code, path });
  if (!sessionAssignment) reject('SESSION_ASSIGNMENT_REQUIRED', 'assignment');
  if (form?.form_type !== 'survey') reject('SURVEY_REQUIRED', 'form_type');
  if (!['standard', undefined, null, ''].includes(form?.layout_type)) reject('LAYOUT_UNSUPPORTED', 'layout_type');
  if (form?.allow_save_continue_later !== false) reject('REMOTE_DRAFTS_UNSUPPORTED', 'allow_save_continue_later');
  if (populated(form?.prefill_source) && form.prefill_source !== 'none') reject('PREFILL_UNSUPPORTED', 'prefill_source');
  // Modern, explicitly empty pipelines override legacy entity-action defaults.
  if (['create', 'update', 'upsert'].includes(form?.entity_action)
    && !emptyPipelines(form?.entity_pipelines))
    reject('PROCESSING_UNSUPPORTED', 'entity_action');
  if (populated(form?.entity_action) && !['none', 'create', 'update', 'upsert'].includes(form.entity_action))
    reject('PROCESSING_UNSUPPORTED', 'entity_action');
  if (populated(form?.redirect_url)) reject('REDIRECT_UNSUPPORTED', 'redirect_url');
  for (const [key, value] of Object.entries(form || {}))
    if (!formMetadata.has(key) && populated(value) && !dormantFormValue(form, key, value))
      reject('INTERNAL_CONFIGURATION_UNSUPPORTED', key);
  const settings = snapshot?.survey_settings || {};
  for (const [key, value] of Object.entries(settings))
    if (!settingsKeys.has(key) && populated(value)
      && !(key === 'invitation_prefill_config' && plain(value) && value.source === 'none'
        && Object.keys(value).length === 1))
      reject('SURVEY_CONFIGURATION_UNSUPPORTED', `survey_settings.${key}`);
  const identity = settings.response_identity || 'identified';
  for (const key of ['one_submission_per_respondent', 'show_progress', 'show_intro'])
    if (settings[key] != null && typeof settings[key] !== 'boolean')
      reject('SURVEY_CONFIGURATION_UNSUPPORTED', `survey_settings.${key}`);
  if (!['identified', 'anonymous', 'anonymous_dedupe'].includes(identity)) reject('IDENTITY_UNSUPPORTED', 'survey_settings.response_identity');
  if (identity !== 'identified' && settings.anonymous_completion_version !== 1)
    reject('ENHANCED_ANONYMOUS_REQUIRED', 'survey_settings.anonymous_completion_version');
  const fields = Array.isArray(snapshot?.fields) ? snapshot.fields : [];
  const pages = Array.isArray(snapshot?.pages) ? snapshot.pages : [];
  if (populated(snapshot?.pages) && !Array.isArray(snapshot.pages)) reject('INVALID_PAGES', 'pages');
  if (populated(snapshot?.visibility_rules) && !Array.isArray(snapshot.visibility_rules))
    reject('INVALID_RULES', 'visibility_rules');
  if (identity !== 'identified') for (const message of validateAnonymousCompletionConfiguration({
    ...form, ...snapshot, form_type: 'survey',
  })) reasons.push({ code: 'ANONYMOUS_CONFIGURATION_UNSUPPORTED', path: 'form', message });
  if (!fields.length || fields.length > 200) reject('QUESTION_COUNT_UNSUPPORTED', 'fields');
  const ids = new Set(), pageIds = new Set();
  for (const [i, page] of pages.entries()) {
    if (!plain(page) || typeof page.id !== 'string' || !page.id || pageIds.has(page.id))
      reject('INVALID_PAGE_ID', `pages.${i}`);
    pageIds.add(page?.id);
    if (['__proto__', 'constructor', 'prototype'].includes(page?.id)) reject('INVALID_PAGE_ID', `pages.${i}`);
    if (page?.starts_hidden != null && typeof page.starts_hidden !== 'boolean'
      || ['title', 'description'].some(k => page?.[k] != null && typeof page[k] !== 'string'))
      reject('PAGE_CONFIGURATION_UNSUPPORTED', `pages.${i}`);
    for (const [key, value] of Object.entries(page || {}))
      if (!['id', 'title', 'description', 'starts_hidden'].includes(key) && populated(value))
        reject('PAGE_CONFIGURATION_UNSUPPORTED', `pages.${i}.${key}`);
  }
  for (const [i, f] of fields.entries()) {
    const path = `fields.${i}`;
    if (!plain(f)) { reject('INVALID_QUESTION', path); continue; }
    if (!plain(f) || typeof f.id !== 'string' || !f.id || ids.has(f.id) || pageIds.has(f.id))
      reject('INVALID_QUESTION_ID', path);
    ids.add(f?.id);
    if (['__proto__', 'constructor', 'prototype'].includes(f.id)) reject('INVALID_QUESTION_ID', path);
    if (!NATIVE_TYPES.includes(f?.type)) reject('CONTROL_UNSUPPORTED', `${path}.type`);
    if (['label', 'description', 'placeholder', 'page_id', 'reporting_name', 'reporting_category', 'currency_symbol', 'na_label']
      .some(k => f[k] != null && typeof f[k] !== 'string')
      || ['required', 'starts_hidden', 'allow_na', 'reverse_scoring', 'include_in_overall', 'show_question_number']
        .some(k => f[k] != null && typeof f[k] !== 'boolean'))
      reject('FIELD_CONFIGURATION_UNSUPPORTED', path);
    if (f.width != null && !['', 'full', '100%', 100].includes(f.width)) reject('FIELD_LAYOUT_UNSUPPORTED', `${path}.width`);
    for (const [key, value] of Object.entries(f || {}))
      if (!fieldKeys.has(key) && populated(value) && !(key === 'column_index' && value === 0))
        reject('FIELD_CONFIGURATION_UNSUPPORTED', `${path}.${key}`);
    if (f?.page_id && !pageIds.has(f.page_id)) reject('UNKNOWN_PAGE', `${path}.page_id`);
    if (identity !== 'identified' && ['email', 'tel'].includes(f?.type))
      reject('ANONYMOUS_IDENTITY_CONTROL', path);
    if (choices.includes(f?.type)) {
      const values = Array.isArray(f.options) ? f.options.map(optionValue) : [];
      if (!values.length || values.some(v => !v) || new Set(values).size !== values.length)
        reject('INVALID_STATIC_OPTIONS', `${path}.options`);
      for (const option of Array.isArray(f.options) ? f.options : []) {
        if (typeof option !== 'string' && (!plain(option)
          || Object.keys(option).some(k => !['id', 'value', 'label', 'name'].includes(k))
          || ['label', 'name'].some(k => option[k] != null && typeof option[k] !== 'string')
          || ['id', 'value'].some(k => option[k] != null && !['string', 'number'].includes(typeof option[k]))))
          reject('OPTION_DEPENDENCY_UNSUPPORTED', `${path}.options`);
      }
    }
    if (!choices.includes(f.type) && populated(f.options)) reject('OPTIONS_UNSUPPORTED', `${path}.options`);
    if (f.type !== 'score' && ['score_style', 'score_min', 'score_max', 'score_labels', 'allow_na',
      'na_label', 'weight', 'reverse_scoring', 'include_in_overall', 'reporting_name', 'reporting_category',
      'show_question_number'].some(key => populated(f[key])
        && !(Object.hasOwn(dormantScoreDefaults, key) && f[key] === dormantScoreDefaults[key])
        && !(key === 'score_style' && ['stars', 'smileys', 'numbers', 'descriptive', 'slider', 'nps'].includes(f[key]))))
      reject('SCORE_CONFIGURATION_UNSUPPORTED', path);
    if (f?.type === 'score') {
      const min = f.score_style === 'nps' ? 0 : f.score_min ?? 1, max = f.score_style === 'nps' ? 10 : f.score_max ?? 5;
      if (!['stars', 'smileys', 'numbers', 'descriptive', 'slider', 'nps'].includes(f.score_style || 'stars')
        || !Number.isInteger(min) || !Number.isInteger(max) || max <= min || max - min > 100
        || f.weight != null && (!Number.isFinite(f.weight) || f.weight <= 0))
        reject('INVALID_SCORE_CONFIGURATION', path);
    }
    for (const key of ['min_selections', 'max_selections', 'max_characters', 'max_words'])
      if (f?.[key] != null && (!Number.isInteger(f[key]) || f[key] < 0))
        reject('INVALID_LIMIT', `${path}.${key}`);
    if (f.min_selections !== undefined && f.max_selections !== undefined && f.min_selections > f.max_selections)
      reject('INVALID_LIMIT', path);
    if (!['checkbox', 'list'].includes(f.type) && (f.min_selections != null || f.max_selections != null)
      || ['checkbox', 'list', 'score', 'boolean', 'terms_conditions'].includes(f.type)
        && ['max_characters', 'max_words', 'limit_type'].some(k => populated(f[k])))
      reject('LIMIT_FIELD_TYPE_UNSUPPORTED', path);
    if (f.score_labels != null && (!plain(f.score_labels)
      || Object.keys(f.score_labels).some(k => !['low', 'high', 'values'].includes(k))
      || ['low', 'high'].some(k => f.score_labels[k] !== undefined && typeof f.score_labels[k] !== 'string')
      || f.score_labels.values !== undefined && (!plain(f.score_labels.values)
        || Object.entries(f.score_labels.values).some(([k, v]) => !/^-?\d+$/.test(k) || typeof v !== 'string'))))
      reject('SCORE_LABELS_UNSUPPORTED', path);
    if (f?.limit_type && !['characters', 'words'].includes(f.limit_type)) reject('LIMIT_UNSUPPORTED', path);
    if (f?.type === 'terms_conditions' && f.default_value === true) reject('PREACCEPTED_CONSENT_UNSUPPORTED', path);
  }
  for (const [i, rule] of (Array.isArray(snapshot?.visibility_rules) ? snapshot.visibility_rules : []).entries()) {
    const path = `visibility_rules.${i}`;
    if (!plain(rule) || !['AND', 'OR', undefined].includes(rule.logic) || !Array.isArray(rule.conditions)
      || !rule.conditions.length || !Array.isArray(rule.actions) || !rule.actions.length)
      { reject('RULE_CONFIGURATION_UNSUPPORTED', path); continue; }
    if (Object.keys(rule).some(k => !['id', 'name', 'rule_type', 'logic', 'conditions', 'actions'].includes(k)))
      reject('RULE_CONFIGURATION_UNSUPPORTED', path);
    for (const c of rule.conditions) {
      if (!plain(c)) { reject('CONDITION_UNSUPPORTED', path); continue; }
      if (!ids.has(c.field_id) || !operators.includes(c.operator)
        || Object.keys(c).some(k => !['field_id', 'operator', 'value'].includes(k)) || populated(c.value) && typeof c.value === 'object')
        reject('CONDITION_UNSUPPORTED', path);
    }
    for (const action of rule.actions) {
      if (!plain(action) || action.action_type !== 'visibility' || !plain(action.field_states)
        || Object.keys(action).some(k => !['action_type', 'field_states'].includes(k)))
        { reject('ACTION_UNSUPPORTED', path); continue; }
      for (const [id, state] of Object.entries(action.field_states))
        if (!ids.has(id) && !pageIds.has(id) || !plain(state) || typeof state.visible !== 'boolean'
          || Object.keys(state).some(k => k !== 'visible')) reject('STATE_UNSUPPORTED', path);
    }
  }
  // Deterministic defaults must themselves satisfy the same value validator.
  // Condition sources must always be visible. This rules out hidden-value
  // dependency cycles and makes the stored, pruned response reproducible.
  const rules = Array.isArray(snapshot?.visibility_rules) ? snapshot.visibility_rules : [];
  for (const rule of rules) for (const c of Array.isArray(rule?.conditions) ? rule.conditions : []) {
    const source = fields.find(f => f?.id === c?.field_id);
    if (!source) continue;
    const targetIds = new Set([source.id, source.page_id].filter(Boolean));
    if (source.starts_hidden || pages.some(p => p?.id === source.page_id && p.starts_hidden)
      || rules.some(r => (Array.isArray(r?.actions) ? r.actions : []).some(a =>
        Object.keys(a?.field_states || {}).some(id => targetIds.has(id)))))
      reject('CONDITIONAL_SOURCE_UNSUPPORTED', 'visibility_rules');
    if (['greater_than', 'greater_than_or_equal', 'less_than', 'less_than_or_equal'].includes(c.operator)
      && (source.type !== 'score' || typeof c.value !== 'number'))
      reject('CONDITION_TYPE_UNSUPPORTED', 'visibility_rules');
  }
  for (const f of fields) if (plain(f) && !missing(f.default_value)
    && nativeFieldError({ ...f, required: false }, f.default_value))
    reject('INVALID_DEFAULT', `fields.${fields.indexOf(f)}.default_value`);
  return { contractVersion: NATIVE_SURVEY_CONTRACT, profileVersion: NATIVE_SURVEY_PROFILE,
    rulesVersion: NATIVE_SURVEY_RULES, compatible: reasons.length === 0, unsupported: reasons };
}

function matches(c, values) {
  const a = scalar(values[c.field_id]), b = c.value;
  switch (c.operator) {
    case 'is_empty': return missing(a);
    case 'is_not_empty': return !missing(a);
    case 'equals': return a === b;
    case 'not_equals': return a !== b;
    case 'contains': return Array.isArray(a) ? a.includes(b) : typeof a === 'string' && typeof b === 'string' && a.includes(b);
    case 'greater_than': return typeof a === 'number' && typeof b === 'number' && a > b;
    case 'greater_than_or_equal': return typeof a === 'number' && typeof b === 'number' && a >= b;
    case 'less_than': return typeof a === 'number' && typeof b === 'number' && a < b;
    case 'less_than_or_equal': return typeof a === 'number' && typeof b === 'number' && a <= b;
    default: return false;
  }
}
export function nativeDefaults(snapshot) {
  return Object.fromEntries((snapshot.fields || []).filter(f => !f.starts_hidden
    && (f.default_value !== undefined || ['boolean', 'terms_conditions'].includes(f.type)))
    .map(f => [f.id, f.type === 'terms_conditions' ? false
      : f.type === 'boolean' ? f.default_value === true : cloneJSON(f.default_value)]));
}
export function nativeSurveyState(snapshot, values = {}) {
  const targets = [...(snapshot.pages || []), ...(snapshot.fields || [])], hidden = new Set();
  for (const target of targets) {
    const votes = [];
    for (const rule of snapshot.visibility_rules || []) {
      const results = rule.conditions.map(c => matches(c, values));
      if (rule.logic === 'OR' ? results.some(Boolean) : results.every(Boolean))
        for (const a of rule.actions) if (a.field_states?.[target.id]) votes.push(a.field_states[target.id].visible);
    }
    if (votes.includes(false) || !votes.includes(true) && target.starts_hidden) hidden.add(target.id);
  }
  for (const f of snapshot.fields || []) if (hidden.has(f.page_id)) hidden.add(f.id);
  return { hiddenIds: [...hidden], visiblePageIds: (snapshot.pages || []).filter(p => !hidden.has(p.id)).map(p => p.id),
    disabledIds: [], readOnlyIds: [], submitDisabled: false };
}
export function nativeFieldError(f, value) {
  const err = (code, message) => ({ questionId: f.id, code, message });
  if (missing(value)) return f.required ? err('REQUIRED', 'Please answer this question.') : null;
  if (f.type === 'boolean' || f.type === 'terms_conditions') return typeof value !== 'boolean'
    ? err('INVALID_BOOLEAN', 'Choose yes or no.') : f.type === 'terms_conditions' && f.required && value !== true
      ? err('CONSENT_REQUIRED', 'Please accept the terms.') : null;
  if (f.type === 'score') {
    if (!plain(value) || Object.keys(value).some(k => !['score', 'na'].includes(k))
      || (Object.hasOwn(value, 'score') && Object.hasOwn(value, 'na')) || !surveyValueFilled(f, value))
      return err('INVALID_SCORE', 'Choose a rating within the available range.');
    return null;
  }
  if (['checkbox', 'list'].includes(f.type)) {
    if (!Array.isArray(value) || value.some(v => typeof v !== 'string' || !v.trim())
      || new Set(value).size !== value.length) return err('INVALID_LIST', 'Choose valid, distinct answers.');
    if (f.type === 'checkbox' && value.some(v => !f.options.map(optionValue).includes(v)))
      return err('INVALID_OPTION', 'Choose an available answer.');
    if (value.length < (f.min_selections ?? 0) || value.length > (f.max_selections ?? 1000))
      return err('SELECTION_LIMIT', 'Choose the permitted number of answers.');
    return null;
  }
  if (typeof value !== 'string') return err('INVALID_TEXT', 'Enter a valid text answer.');
  if (choices.includes(f.type) && !f.options.map(optionValue).includes(value))
    return err('INVALID_OPTION', 'Choose an available answer.');
  const patterns = { email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, tel: /^\d+$/, number: /^\d+$/,
    percentage: /^\d+(?:\.\d*)?$/, currency: /^\d+(?:\.\d{0,2})?$/, time: /^(?:[01]\d|2[0-3]):[0-5]\d$/,
    date: /^\d{4}-\d{2}-\d{2}$/ };
  if (patterns[f.type] && !patterns[f.type].test(value)) return err('INVALID_FORMAT', 'Enter an answer in the required format.');
  if (f.type === 'date' && (!Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value))
    return err('INVALID_DATE', 'Enter a valid calendar date.');
  if (f.type === 'url') { try { if (!['https:', 'http:'].includes(new URL(value).protocol)) throw Error(); }
    catch { return err('INVALID_URL', 'Enter a valid http or https URL.'); } }
  if (value.length > (f.max_characters ?? 100000) || value.trim().split(/\s+/u).length > (f.max_words ?? 100000))
    return err('TEXT_LIMIT', 'Shorten this answer to the permitted length.');
  return null;
}
// Defaults initialise a new UI once; NEVER merge defaults into a submitted or
// restored answer map. Hidden answers are retained in local state for branching,
// but omitted from accepted data. No transforms, conditional options or disabled
// states are supported by this profile: the assessor explicitly rejects them.
export function validateNativeSurvey(snapshot, values, { pageId } = {}) {
  const fieldErrors = [], answers = {};
  const fail = (questionId, code, message) => fieldErrors.push({ questionId, code, message });
  if (!plain(values)) return { answers, fieldErrors: [{ questionId: null, code: 'INVALID_ANSWERS', message: 'Answers must be an object.' }] };
  const fields = snapshot.fields || [], known = new Set(fields.map(f => f.id));
  for (const key of Object.keys(values)) if (!known.has(key)) fail(key, 'UNKNOWN_QUESTION', 'This question is not in the questionnaire.');
  const state = nativeSurveyState(snapshot, values), hidden = new Set(state.hiddenIds);
  const pageScoped = pageId != null;
  if (pageScoped && !state.visiblePageIds.includes(pageId)) fail(null, 'UNKNOWN_PAGE', 'This page is not available.');
  for (const f of fields) {
    if (hidden.has(f.id) || pageScoped && f.page_id !== pageId && !(!f.page_id && pageId === state.visiblePageIds[0])) continue;
    const value = values[f.id], error = nativeFieldError(f, value);
    if (error) fieldErrors.push(error);
    if (!missing(value)) answers[f.id] = cloneJSON(value);
  }
  return { answers, fieldErrors, ...state, canContinue: !fieldErrors.length,
    canSubmit: !pageScoped && !fieldErrors.length && !state.submitDisabled };
}
export function nativeSessionBoundary(sessionFeedback) {
  return { readOnly: sessionFeedback?.canAnswer !== true,
    submitDisabled: sessionFeedback?.canAnswer !== true || sessionFeedback?.canSubmit !== true };
}

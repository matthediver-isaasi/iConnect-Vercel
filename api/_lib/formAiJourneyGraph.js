/**
 * Server-side Form-Graph & Membership Eligibility Resolver for AI Journey.
 *
 * Traverses a root form's `open_form` links, evaluates visibility, `set_value`,
 * LMIC country, and `membership_structure` rules deterministically against live
 * `form_values`, and resolves the authoritative membership rate quote strictly
 * from active membership tier configurations.
 */

import { COUNTRIES, resolveCountryToIso2 } from '../../shared/countries.js';
import { FORM_NO_RELATIONSHIP_VALUE } from '../../shared/formNoRelationshipChoice.js';
import {
  MAX_FORM_TRANSITIONS,
  OPEN_FORM_ACTION_TYPE,
  mapFormTransitionValues,
  normalizeFormTransitionMappings,
} from '../../shared/formOpenTransition.js';
import {
  isCollectibleFormField,
  isFormAiJourneyEnabled,
  isFormEligibleForAiJourney,
  isFormFieldAnswered,
  isInlineStructuredField,
  isLlmExtractableField,
  normalizeFormAiJourneySettings,
} from '../../shared/formAiJourney.js';
import { evaluateFormLogicCondition } from '../../client/src/lib/formLogicConditions.js';
import { evaluateScoreCondition } from '../../client/src/lib/surveyConditions.js';
import { evaluateLmicCondition, rulesUseLmicOperators } from './formLmicConditions.js';
import { loadTenantLmicCodes } from './tenantLmicCodes.js';
import { computeHiddenFieldIds } from './formFieldVisibility.js';
import { resolveSubmitControl } from './formSubmitControl.js';
import { isFormScheduleAvailable } from './formAvailability.js';
import {
  autoResolveMembershipConfig,
  buildMembershipFieldOverrides,
  isMembershipStructureAction,
  resolveMembershipAction,
} from './formMembershipAction.js';
import { getAllActiveConfigs } from './membershipConfigResolver.js';
import { quoteMembershipForNewApplicant } from './membershipQuote.js';

const MAX_SET_VALUE_PASSES = 8;
const MAX_GRAPH_FORMS = 32;

const COUNTRY_NAME_BY_CODE = new Map(
  COUNTRIES.map((c) => [String(c.code || '').toUpperCase(), c.name]),
);

/**
 * Evaluate a single condition against live answers using the exact same
 * semantics as `api/_routes/public/form-transition.js` and `FormView`.
 */
export function evaluateGraphCondition(answers, condition, lmicCodes, fieldsById = null) {
  if (!condition?.field_id) return false;
  let triggerValue = answers?.[condition.field_id];
  const relationshipEmpty = triggerValue === FORM_NO_RELATIONSHIP_VALUE;
  const lmic = evaluateLmicCondition(triggerValue, condition.operator, lmicCodes);
  if (lmic !== undefined) return lmic;
  const field = fieldsById?.get(String(condition.field_id));
  if (field?.type === 'country' && typeof triggerValue === 'string' && /^[A-Z]{2}$/.test(triggerValue.trim().toUpperCase())) {
    const code = triggerValue.trim().toUpperCase();
    triggerValue = COUNTRY_NAME_BY_CODE.get(code) || triggerValue;
  }
  const score = evaluateScoreCondition(triggerValue, condition.operator, condition.value);
  if (score !== undefined) return score;
  return evaluateFormLogicCondition(triggerValue, condition.operator, condition.value, {
    relationshipEmpty,
  });
}

export function evaluateGraphRule(answers, rule, lmicCodes, fieldsById = null) {
  if (!rule) return false;
  if (Array.isArray(rule.conditions) && rule.conditions.length > 0) {
    const results = rule.conditions.map((condition) =>
      evaluateGraphCondition(answers, condition, lmicCodes, fieldsById));
    return String(rule.logic || 'and').toLowerCase() === 'or'
      ? results.some(Boolean)
      : results.every(Boolean);
  }
  if (rule.trigger_field_id) {
    return evaluateGraphCondition(answers, {
      field_id: rule.trigger_field_id,
      operator: rule.operator,
      value: rule.value,
    }, lmicCodes, fieldsById);
  }
  return false;
}

function coerceSetValue(targetField, rawValue) {
  if (!targetField) return rawValue;
  if (targetField.type === 'boolean') {
    if (typeof rawValue === 'boolean') return rawValue;
    const lower = String(rawValue ?? '').trim().toLowerCase();
    if (lower === 'true' || lower === 'yes' || lower === '1') return true;
    if (lower === 'false' || lower === 'no' || lower === '0') return false;
  }
  return rawValue;
}

/**
 * Deterministic server-side evaluator for `set_value` rules (static and
 * field-copy sources), iterated to convergence (bounded at 8 passes).
 */
export function evaluateSetValueRules(form, formValues, lmicCodes = []) {
  const fieldsById = new Map((form?.fields || []).map((f) => [String(f?.id), f]));
  const rules = Array.isArray(form?.visibility_rules) ? form.visibility_rules : [];
  const next = { ...(formValues || {}) };

  for (let pass = 0; pass < MAX_SET_VALUE_PASSES; pass += 1) {
    let changed = false;
    for (const rule of rules) {
      if (!rule) continue;
      if (!rule.trigger_field_id && !(Array.isArray(rule.conditions) && rule.conditions.length > 0)) {
        continue;
      }
      if (!evaluateGraphRule(next, rule, lmicCodes, fieldsById)) continue;

      if (Array.isArray(rule.actions) && rule.actions.length > 0) {
        for (const action of rule.actions) {
          const type = action?.action_type || action?.rule_type || action?.action;
          if (type !== 'set_value' || !action.target_field_id) continue;
          const sourceType = action.set_value_source || 'static';
          let computed;
          if (sourceType === 'static') {
            computed = action.set_value;
          } else if (sourceType === 'field' && action.set_value_field_id) {
            computed = next[action.set_value_field_id];
          } else {
            continue;
          }
          if (computed === undefined) continue;
          const coerced = coerceSetValue(fieldsById.get(String(action.target_field_id)), computed);
          if (next[action.target_field_id] !== coerced) {
            next[action.target_field_id] = coerced;
            changed = true;
          }
        }
      } else if ((rule.rule_type === 'set_value' || rule.action === 'set_value') && rule.target_field_id) {
        const sourceType = rule.set_value_source || 'static';
        let computed;
        if (sourceType === 'static') {
          computed = rule.set_value;
        } else if (sourceType === 'field' && rule.set_value_field_id) {
          computed = next[rule.set_value_field_id];
        } else {
          continue;
        }
        if (computed === undefined) continue;
        const coerced = coerceSetValue(fieldsById.get(String(rule.target_field_id)), computed);
        if (next[rule.target_field_id] !== coerced) {
          next[rule.target_field_id] = coerced;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  return next;
}

function extractOpenFormActions(form) {
  const results = [];
  for (const rule of Array.isArray(form?.visibility_rules) ? form.visibility_rules : []) {
    if (!rule) continue;
    for (const action of Array.isArray(rule.actions) ? rule.actions : []) {
      const type = action?.action_type || action?.rule_type || action?.action;
      if (type === OPEN_FORM_ACTION_TYPE && action?.destination_form_id) {
        results.push({ rule, action });
      }
    }
  }
  return results;
}

function extractRuleConditionFieldIds(rule) {
  const ids = [];
  if (Array.isArray(rule?.conditions) && rule.conditions.length > 0) {
    for (const c of rule.conditions) {
      if (c?.field_id) ids.push(String(c.field_id));
    }
  } else if (rule?.trigger_field_id) {
    ids.push(String(rule.trigger_field_id));
  }
  return ids;
}

function formHasMembershipRules(form) {
  if (form?.date_membership_config_id) return true;
  for (const rule of Array.isArray(form?.visibility_rules) ? form.visibility_rules : []) {
    if (Array.isArray(rule?.actions) && rule.actions.some(isMembershipStructureAction)) {
      return true;
    }
  }
  return (form?.fields || []).some((f) => f?.type === 'membership_payment');
}

const SCALAR_DEFAULT_FIELD_TYPES = new Set([
  'radio',
  'select',
  'text',
  'textarea',
  'hidden',
  'number',
  'currency',
  'country',
  'boolean',
]);

function applyScalarFieldDefaults(form, values) {
  const next = { ...(values || {}) };
  for (const field of Array.isArray(form?.fields) ? form.fields : []) {
    if (!field?.id || !SCALAR_DEFAULT_FIELD_TYPES.has(field.type)) continue;
    const existing = next[field.id];
    const isEmpty = existing === undefined || existing === null || existing === '';
    if (!isEmpty) continue;
    const def = field.default_value;
    if (def !== undefined && def !== null && def !== '') {
      next[field.id] = coerceSetValue(field, def);
    }
  }
  return next;
}

async function fetchFormRow(db, tenantId, formId) {
  const { data, error } = await db
    .from('form')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', formId)
    .is('archived_at', null)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * Load a tenant-scoped form graph starting at `rootFormId`, following
 * `open_form` links via BFS up to `maxDepth` transitions.
 */
export async function loadFormJourneyGraph({
  db,
  tenantId,
  rootFormId,
  isAuthenticated = false,
  requireEnabled = true,
  maxDepth = MAX_FORM_TRANSITIONS,
  loadLmicCodes = loadTenantLmicCodes,
  loadActiveConfigs = getAllActiveConfigs,
  checkFormAccess = null,
  now = new Date(),
}) {
  if (!db || !tenantId || !rootFormId) {
    return { ok: false, status: 400, error: 'Workspace and root form are required' };
  }

  const rootForm = await fetchFormRow(db, tenantId, rootFormId);
  if (!rootForm || rootForm.is_active !== true || !isFormScheduleAvailable(rootForm, now)) {
    return { ok: false, status: 404, error: 'Form not found or inactive' };
  }
  if (!isFormEligibleForAiJourney(rootForm)) {
    return { ok: false, status: 400, error: 'AI Journey is only supported on standard forms' };
  }
  if (requireEnabled && !isFormAiJourneyEnabled(rootForm)) {
    return { ok: false, status: 403, error: 'AI Journey is not enabled for this form' };
  }
  if (rootForm.require_authentication && !isAuthenticated) {
    return { ok: false, status: 401, error: 'Authentication required' };
  }

  const formsById = new Map();
  const edgesBySourceId = new Map();
  const queue = [{ form: rootForm, depth: 0 }];
  formsById.set(String(rootForm.id), rootForm);

  while (queue.length > 0 && formsById.size < MAX_GRAPH_FORMS) {
    const { form, depth } = queue.shift();
    const sourceId = String(form.id);
    const openActions = extractOpenFormActions(form);
    const edges = [];

    for (const { rule, action } of openActions) {
      const targetId = String(action.destination_form_id);
      if (targetId === sourceId) continue;

      let targetForm = formsById.get(targetId) || null;
      let targetAccess = { allowed: true };
      if (!targetForm && depth < maxDepth && formsById.size < MAX_GRAPH_FORMS) {
        const fetched = await fetchFormRow(db, tenantId, targetId);
        if (fetched && fetched.is_active === true && isFormScheduleAvailable(fetched, now)
            && isFormEligibleForAiJourney(fetched)) {
          targetForm = fetched;
          if (typeof checkFormAccess === 'function') {
            targetAccess = await checkFormAccess(fetched);
          }
          if ((!fetched.require_authentication || isAuthenticated) && targetAccess.allowed) {
            formsById.set(targetId, fetched);
            queue.push({ form: fetched, depth: depth + 1 });
          }
        }
      } else if (targetForm && typeof checkFormAccess === 'function') {
        targetAccess = await checkFormAccess(targetForm);
      }

      if (!targetForm) continue;
      if (targetForm.require_authentication && !isAuthenticated) {
        edges.push({
          actionId: String(action.id || ''),
          rule,
          targetFormId: targetId,
          targetSlug: targetForm.slug || null,
          targetName: targetForm.name || null,
          requiresAuthentication: true,
          accessDenied: null,
          mappings: [],
        });
        continue;
      }
      if (!targetAccess.allowed) {
        const isAnonymousDenial = targetAccess.reason === 'anonymous' || targetAccess.anonymous === true;
        edges.push({
          actionId: String(action.id || ''),
          rule,
          targetFormId: targetId,
          targetSlug: targetForm.slug || null,
          targetName: targetForm.name || null,
          requiresAuthentication: isAnonymousDenial && !isAuthenticated,
          accessDenied: targetAccess,
          mappings: [],
        });
        continue;
      }

      const normalized = normalizeFormTransitionMappings(
        action,
        form.fields || [],
        targetForm.fields || [],
      );
      edges.push({
        actionId: String(action.id || ''),
        rule,
        targetFormId: targetId,
        targetSlug: targetForm.slug || null,
        targetName: targetForm.name || null,
        requiresAuthentication: false,
        accessDenied: null,
        mappings: normalized.valid ? normalized.mappings : [],
      });
    }

    edgesBySourceId.set(sourceId, edges);
  }

  let needsLmic = false;
  let needsConfigs = false;
  for (const form of formsById.values()) {
    if (rulesUseLmicOperators(form.visibility_rules)) needsLmic = true;
    if (formHasMembershipRules(form)) needsConfigs = true;
  }

  const [lmicCodes, activeConfigs] = await Promise.all([
    needsLmic ? loadLmicCodes(db, tenantId) : Promise.resolve([]),
    needsConfigs ? loadActiveConfigs(tenantId) : Promise.resolve([]),
  ]);

  return {
    ok: true,
    graph: {
      tenantId,
      rootFormId: String(rootForm.id),
      rootForm,
      aiJourneySettings: normalizeFormAiJourneySettings(rootForm.ai_journey_settings),
      isAuthenticated,
      formsById,
      edgesBySourceId,
      lmicCodes: Array.isArray(lmicCodes) ? lmicCodes : [...(lmicCodes || [])],
      activeConfigs: Array.isArray(activeConfigs) ? activeConfigs : [],
    },
  };
}

/**
 * Deterministically traverse the loaded form graph for the current answers,
 * evaluating `set_value`, `open_form`, visibility, submit-control, and
 * `membership_structure` rules.
 */
export function evaluateFormGraphState({
  graph,
  rootAnswers = {},
  destinationAnswers = {},
}) {
  const lmicCodes = graph.lmicCodes || [];
  let currentFormId = graph.rootFormId;
  let currentForm = graph.formsById.get(currentFormId);
  let currentValues = evaluateSetValueRules(
    currentForm,
    applyScalarFieldDefaults(currentForm, rootAnswers),
    lmicCodes,
  );
  const visited = new Set([currentFormId]);
  const traversalPath = [{ formId: currentFormId, slug: currentForm.slug, name: currentForm.name }];
  let transitioned = false;
  let authRequiredForDestination = null;
  let accessDeniedForDestination = null;

  for (let hop = 0; hop < MAX_FORM_TRANSITIONS; hop += 1) {
    const edges = graph.edgesBySourceId.get(currentFormId) || [];
    const currentFieldsById = new Map((currentForm?.fields || []).map((f) => [String(f?.id), f]));
    const matchedEdge = edges.find((edge) => evaluateGraphRule(currentValues, edge.rule, lmicCodes, currentFieldsById));
    if (!matchedEdge) break;

    if (matchedEdge.requiresAuthentication && !graph.isAuthenticated) {
      authRequiredForDestination = {
        formId: matchedEdge.targetFormId,
        slug: matchedEdge.targetSlug,
        name: matchedEdge.targetName,
      };
      break;
    }

    if (matchedEdge.accessDenied && !matchedEdge.accessDenied.allowed) {
      accessDeniedForDestination = matchedEdge.accessDenied;
      break;
    }

    if (visited.has(matchedEdge.targetFormId)) break;
    const nextForm = graph.formsById.get(matchedEdge.targetFormId);
    if (!nextForm) break;

    const mapped = mapFormTransitionValues(matchedEdge.mappings, currentValues);
    visited.add(matchedEdge.targetFormId);
    currentFormId = matchedEdge.targetFormId;
    currentForm = nextForm;
    transitioned = true;
    const merged = applyScalarFieldDefaults(currentForm, mapped);
    for (const [k, v] of Object.entries(destinationAnswers || {})) {
      if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)) {
        merged[k] = v;
      }
    }
    currentValues = evaluateSetValueRules(currentForm, merged, lmicCodes);
    traversalPath.push({
      formId: currentFormId,
      slug: currentForm.slug,
      name: currentForm.name,
      actionId: matchedEdge.actionId,
    });
  }

  const hiddenFieldIds = computeHiddenFieldIds(currentForm, currentValues, { lmicCodes });
  const submitControl = resolveSubmitControl(currentForm.visibility_rules, currentValues, { lmicCodes });

  const allFields = Array.isArray(currentForm.fields) ? currentForm.fields : [];
  const visibleFields = allFields.filter((f) => f?.id && !hiddenFieldIds.has(f.id));
  const collectibleFields = visibleFields.filter(isCollectibleFormField);

  const missingRequiredFields = collectibleFields.filter(
    (f) => f.required === true && !isFormFieldAnswered(f, currentValues[f.id]),
  );
  const unansweredFields = collectibleFields.filter(
    (f) => !isFormFieldAnswered(f, currentValues[f.id]),
  );

  // When still on a routing form (has open_form edges and hasn't transitioned
  // yet), prioritize unanswered visible fields referenced by open_form rules.
  const currentEdges = graph.edgesBySourceId.get(currentFormId) || [];
  const isRoutingForm = currentEdges.length > 0;
  let nextField = null;
  if (isRoutingForm && !authRequiredForDestination) {
    const routingFieldOrder = [];
    const seen = new Set();
    for (const edge of currentEdges) {
      for (const fid of extractRuleConditionFieldIds(edge.rule)) {
        if (!seen.has(fid)) {
          seen.add(fid);
          routingFieldOrder.push(fid);
        }
      }
    }
    const visibleById = new Map(collectibleFields.map((f) => [String(f.id), f]));
    for (const fid of routingFieldOrder) {
      const candidate = visibleById.get(fid);
      if (candidate && !isFormFieldAnswered(candidate, currentValues[candidate.id])) {
        nextField = candidate;
        break;
      }
    }
  }
  if (!nextField) {
    nextField = missingRequiredFields[0] || (isRoutingForm ? unansweredFields[0] : null) || null;
  }

  const paymentField = visibleFields.find(
    (f) => f.type === 'payment' || f.type === 'membership_payment',
  ) || null;

  const membershipAction = resolveMembershipAction(
    currentForm.visibility_rules,
    currentValues,
    { lmicCodes },
  );

  const readyForPayment = !isRoutingForm
    && !authRequiredForDestination
    && !accessDeniedForDestination
    && missingRequiredFields.length === 0
    && !submitControl.disabled;

  return {
    activeForm: currentForm,
    activeFormId: currentFormId,
    activeValues: currentValues,
    transitioned,
    isRoutingForm,
    authRequiredForDestination,
    accessDeniedForDestination,
    traversalPath,
    hiddenFieldIds,
    visibleFields,
    collectibleFields,
    missingRequiredFields,
    nextField,
    paymentField,
    membershipAction,
    submitControl,
    readyForPayment,
  };
}

/**
 * Shape an authoritative quote returned by `quoteMembershipForNewApplicant`
 * into the clean display payload sent to the AI Journey UI and prompt.
 */
export function shapeAuthoritativeQuote(quote) {
  if (!quote) return null;
  const totalWithVat = Number(quote.total_with_vat ?? quote.final_cost ?? 0);
  const ddOffer = quote.direct_debit_offer || null;
  const cardOffer = quote.monthly_card_offer || null;
  return {
    config_id: quote.config_id || null,
    config_name: quote.config_name || null,
    tier_label: quote.tier_label || null,
    currency: quote.currency || 'GBP',
    annual_cost: Number(quote.annual_cost ?? 0),
    final_cost: Number(quote.final_cost ?? 0),
    vat_rate_percent: quote.vat_rate_percent ?? null,
    vat_amount: Number(quote.vat_amount ?? 0),
    total_with_vat: totalWithVat,
    billing_period: quote.billing_period || 'annual',
    membership_year: quote.membership_year || null,
    membership_year_start: quote.membership_year_start || null,
    membership_year_end: quote.membership_year_end || null,
    is_free: totalWithVat <= 0,
    direct_debit_allowed: quote.direct_debit_allowed === true && Boolean(ddOffer),
    direct_debit_offer: ddOffer
      ? {
          monthly_amount: Number(ddOffer.monthlyAmount ?? (ddOffer.monthlyAmountMinor != null ? ddOffer.monthlyAmountMinor / 100 : 0)),
          currency: ddOffer.currency || quote.currency || 'GBP',
          instalments: ddOffer.instalmentCount ?? ddOffer.instalments ?? null,
        }
      : null,
    monthly_card_offer: cardOffer
      ? {
          monthly_amount: Number(cardOffer.monthlyAmount ?? (cardOffer.monthlyAmountMinor != null ? cardOffer.monthlyAmountMinor / 100 : 0)),
          currency: cardOffer.currency || quote.currency || 'GBP',
        }
      : null,
  };
}

/**
 * Resolve the live membership rate quote for the currently active form and
 * answers, strictly from active membership tier configurations.
 */
export async function resolveJourneyLiveQuote({
  tenantId,
  form,
  formValues,
  lmicCodes = [],
  activeConfigs = [],
  quoteNewApplicant = quoteMembershipForNewApplicant,
  now = new Date(),
}) {
  const action = resolveMembershipAction(form?.visibility_rules, formValues, { lmicCodes });
  if (!action) {
    const dateConfigId = typeof form?.date_membership_config_id === 'string'
      ? form.date_membership_config_id.trim()
      : '';
    if (!dateConfigId) {
      return { matched: false, quote: null, error: null };
    }
    const result = await quoteNewApplicant({
      tenantId,
      configId: dateConfigId,
      fieldOverrides: {},
      now,
    });
    if (!result?.success || !result.quote) {
      return { matched: true, quote: null, error: result?.error || 'Membership fee could not be calculated yet' };
    }
    return {
      matched: true,
      quote: shapeAuthoritativeQuote(result.quote),
      error: null,
    };
  }

  const fieldOverrides = buildMembershipFieldOverrides(action.fieldMappings, formValues);
  let configId = action.configId;
  if (action.autoResolve) {
    let resolved = autoResolveMembershipConfig(activeConfigs, fieldOverrides, { scope: 'member' });
    if (resolved.error) {
      const orgResolved = autoResolveMembershipConfig(activeConfigs, fieldOverrides, { scope: 'organization' });
      if (orgResolved.config) resolved = orgResolved;
    }
    if (!resolved.config) {
      return { matched: true, quote: null, error: resolved.error || 'Membership structure could not be resolved yet' };
    }
    configId = resolved.config.id;
  }

  if (!configId) {
    return { matched: true, quote: null, error: 'Membership structure could not be determined' };
  }

  const result = await quoteNewApplicant({
    tenantId,
    configId,
    fieldOverrides,
    now,
  });

  if (!result?.success || !result.quote) {
    return { matched: true, quote: null, error: result?.error || 'Membership fee could not be calculated yet' };
  }

  return {
    matched: true,
    quote: shapeAuthoritativeQuote(result.quote),
    error: null,
  };
}

/**
 * Build a read-only rate catalog from active membership tier configurations
 * referenced in the form graph so the assistant can answer applicant questions
 * about available categories/rates without ever inventing prices.
 */
export async function buildGraphRateCatalog({
  graph,
  quoteNewApplicant = quoteMembershipForNewApplicant,
  now = new Date(),
}) {
  const configIds = new Set();
  for (const form of graph.formsById.values()) {
    if (form?.date_membership_config_id) {
      configIds.add(String(form.date_membership_config_id).trim());
    }
    for (const rule of Array.isArray(form.visibility_rules) ? form.visibility_rules : []) {
      for (const action of Array.isArray(rule?.actions) ? rule.actions : []) {
        if (isMembershipStructureAction(action) && action.config_id) {
          configIds.add(String(action.config_id).trim());
        }
      }
    }
  }
  for (const cfg of graph.activeConfigs || []) {
    if (cfg?.id && cfg.structure_scope_type === 'member' && cfg.pricing_model === 'flat') {
      configIds.add(String(cfg.id));
    }
  }

  const catalog = [];
  for (const configId of [...configIds].slice(0, 16)) {
    try {
      const quoted = await quoteNewApplicant({
        tenantId: graph.tenantId,
        configId,
        fieldOverrides: {},
        now,
      });
      if (quoted?.success && quoted.quote) {
        catalog.push(shapeAuthoritativeQuote(quoted.quote));
      }
    } catch {
      // Banded configs without basis answers simply omit from the flat catalog.
    }
  }
  return catalog;
}

function normalizeFieldOptions(field) {
  const raw = Array.isArray(field?.options) ? field.options : [];
  return raw
    .map((opt) => {
      if (typeof opt === 'string') return { value: opt, label: opt };
      if (opt && typeof opt === 'object') {
        const value = opt.value ?? opt.label;
        const label = opt.label ?? opt.value;
        if (value != null) return { value: String(value), label: String(label ?? value) };
      }
      return null;
    })
    .filter(Boolean);
}

function matchOptionValue(options, rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  const candidate = String(rawValue).trim();
  if (!candidate) return null;
  const exact = options.find((o) => o.value === candidate || o.label === candidate);
  if (exact) return exact.value;
  const lower = candidate.toLowerCase();
  const ci = options.find(
    (o) => o.value.toLowerCase() === lower || o.label.toLowerCase() === lower,
  );
  return ci ? ci.value : null;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Deterministically validate and normalize LLM-extracted answers against the
 * active form's visible extractable fields. Rejects unknown, hidden, inline-only
 * structured, or out-of-domain option values.
 */
export function validateExtractedAnswers({ form, hiddenFieldIds, extracted }) {
  const accepted = {};
  const rejected = [];
  if (!extracted || typeof extracted !== 'object' || Array.isArray(extracted)) {
    return { accepted, rejected };
  }

  const fieldsById = new Map((form?.fields || []).map((f) => [String(f?.id), f]));
  const hidden = hiddenFieldIds instanceof Set ? hiddenFieldIds : new Set();

  for (const [fieldId, rawValue] of Object.entries(extracted)) {
    if (rawValue === undefined || rawValue === null || rawValue === '') continue;
    const field = fieldsById.get(String(fieldId));
    if (!field || hidden.has(field.id) || hidden.has(String(field.id))) {
      rejected.push({ fieldId, reason: 'unknown_or_hidden' });
      continue;
    }
    if (!isLlmExtractableField(field)) {
      rejected.push({ fieldId, reason: 'inline_widget_required' });
      continue;
    }

    if (field.type === 'radio' || field.type === 'select') {
      const options = normalizeFieldOptions(field);
      const matched = matchOptionValue(options, rawValue);
      if (matched !== null) {
        accepted[field.id] = matched;
      } else {
        rejected.push({ fieldId, reason: 'invalid_option' });
      }
      continue;
    }

    if (field.type === 'checkbox') {
      const options = normalizeFieldOptions(field);
      const rawList = Array.isArray(rawValue) ? rawValue : [rawValue];
      const matched = rawList
        .map((item) => matchOptionValue(options, item))
        .filter((v) => v !== null);
      if (matched.length > 0) {
        accepted[field.id] = [...new Set(matched)];
      } else {
        rejected.push({ fieldId, reason: 'invalid_option' });
      }
      continue;
    }

    if (field.type === 'boolean') {
      if (typeof rawValue === 'boolean') {
        accepted[field.id] = rawValue;
      } else {
        const lower = String(rawValue).trim().toLowerCase();
        if (['true', 'yes', '1'].includes(lower)) accepted[field.id] = true;
        else if (['false', 'no', '0'].includes(lower)) accepted[field.id] = false;
        else rejected.push({ fieldId, reason: 'invalid_boolean' });
      }
      continue;
    }

    if (field.type === 'country') {
      const iso2 = resolveCountryToIso2(rawValue);
      if (iso2) {
        accepted[field.id] = COUNTRY_NAME_BY_CODE.get(iso2) || iso2;
      } else {
        rejected.push({ fieldId, reason: 'invalid_country' });
      }
      continue;
    }

    if (field.type === 'email') {
      const trimmed = String(rawValue).trim();
      if (EMAIL_REGEX.test(trimmed)) {
        accepted[field.id] = trimmed;
      } else {
        rejected.push({ fieldId, reason: 'invalid_email' });
      }
      continue;
    }

    if (field.type === 'number' || field.type === 'currency') {
      const cleaned = String(rawValue).replace(/[^0-9.\-]/g, '').trim();
      const num = cleaned !== '' ? Number(cleaned) : NaN;
      if (cleaned !== '' && Number.isFinite(num)) {
        accepted[field.id] = num;
      } else {
        rejected.push({ fieldId, reason: 'invalid_number' });
      }
      continue;
    }

    if (field.type === 'date') {
      const trimmed = String(rawValue).trim();
      if (ISO_DATE_REGEX.test(trimmed) && Number.isFinite(Date.parse(`${trimmed}T00:00:00Z`))) {
        accepted[field.id] = trimmed;
      } else {
        rejected.push({ fieldId, reason: 'invalid_date' });
      }
      continue;
    }

    // Standard text / textarea / tel / phone / url
    const str = String(rawValue).trim();
    if (str) {
      accepted[field.id] = str.slice(0, 4000);
    }
  }

  return { accepted, rejected };
}

/**
 * Summarize a field for client UI rendering (quick-reply chips / inline widget
 * prompts) and LLM prompting.
 */
export function describeFieldForJourney(field, currentValue) {
  const options = normalizeFieldOptions(field);
  return {
    id: field.id,
    label: field.label || field.name || field.id,
    type: field.type,
    required: field.required === true,
    description: typeof field.description === 'string' ? field.description.slice(0, 300) : '',
    options: options.length > 0 ? options : undefined,
    inline_widget: isInlineStructuredField(field),
    answered: isFormFieldAnswered(field, currentValue),
    value: isFormFieldAnswered(field, currentValue) ? currentValue : undefined,
  };
}

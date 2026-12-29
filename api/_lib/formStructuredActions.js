import { organizationNameError } from '../../shared/organizationNameValidation.js';
import { INVOICING_ADDRESS_KEYS } from '../../shared/invoicingAddress.js';
import { takeOrganizationInvoicingAddress, saveFormOrganizationInvoicingAddress } from './formOrganizationInvoicingAddress.js';

import {
  computeAuthoritativeHiddenFieldIds,
  computeHiddenFieldIds,
} from './formFieldVisibility.js';
import { rulesUseLmicOperators } from './formLmicConditions.js';
import { loadTenantLmicCodes } from './tenantLmicCodes.js';
import { createFormRelationshipService } from './formRelationshipOptions.js';
import {
  effectiveRepeatableRowSubmissionData,
  validateRepeatableRowSubmission,
} from './formRepeatableRowValidation.js';
import { coercePreferenceValueForStorage } from './preferenceValueStorage.js';
import {
  effectiveRepeatableRowAnswers,
  getRepeatableRowHiddenChildIds,
  isRepeatableRowField,
  repeatableRowChildren,
  isRepeatableRowEmpty,
} from '../../shared/formRepeatableRows.js';
import { createHash } from 'node:crypto';
import {
  resolveCustomObjectDisplayValue,
  validateCustomObjectRecordData,
} from './customObjectDomain.js';
import { createCustomObjectService } from './customObjectService.js';
import {
  addressLookupVisibleComponents,
  isAddressLookupComponent,
} from '../../shared/formAddressLookup.js';
import {
  coalesceExplicitFallbackMappings,
  isExplicitFallbackMapping,
  validateExplicitFallbackGroups,
} from './formMappingFallbacks.js';
import {
  FORM_NOT_LISTED_TEXT_KEY,
  FORM_NOT_LISTED_VALUE,
  isFormNotListedValue,
} from '../../shared/formNotListedChoice.js';
import { isRelationshipMultiSelect } from '../../shared/formRelationshipSelection.js';
import {
  RECORD_REFERENCE_CUSTOM_IDENTITY_FIELD_TYPES,
  RESOLVE_RECORD_REFERENCES_OPERATION,
  recordReferencePickerCapability,
  recordReferencePickerCompatibility,
} from '../../shared/formRecordReferenceResolver.js';
import {
  isCustomObjectRowSource,
  isDistinctRowSource,
} from '../../shared/formCustomObjectRowSources.js';
import {
  isOrganisationGroupDropdownField,
  validateMemberOrganizationGroupWrite,
  MemberOrganizationGroupValidationError,
} from './formMemberOrganizationGroup.js';

export const STRUCTURED_ACTIONS_VERSION = 1;

const ENTITY_ALIASES = {
  organisation: 'organization',
  organisation_group: 'organization_group',
};
const ENTITIES = new Set(['member', 'organization', 'organization_group', 'custom_object']);
const OPERATIONS = new Set(['create', 'update_selected', 'upsert', 'link_relationship', 'resolve_record_reference', RESOLVE_RECORD_REFERENCES_OPERATION]);
const CORE_COLUMNS = {
  member: new Set(['email', 'first_name', 'last_name', 'job_title', 'mobile', 'landline', 'organization_id', 'organization_group_id', 'role_id', 'login_enabled', 'show_in_directory']),
  organization: new Set(['name', 'description', 'logo_url', 'invoicing_email', 'invoicing_address', 'phone', 'website_url', 'email', 'address', 'tags', 'organization_group_id', ...INVOICING_ADDRESS_KEYS]),
  organization_group: new Set(['name', 'description', 'logo_url']),
};
const CORE_FIELD_TYPES = {
  member: {
    first_name: 'text', last_name: 'text', email: 'email', mobile: 'text',
    landline: 'text', job_title: 'text', organization_id: 'reference:organization',
    organization_group_id: 'reference:organization_group',
    show_in_directory: 'boolean',
  },
  organization: {
    ...Object.fromEntries(INVOICING_ADDRESS_KEYS.map(key => [key, 'text'])),
    name: 'text', description: 'text', logo_url: 'text', invoicing_email: 'email',
    invoicing_address: 'text', phone: 'text', website_url: 'text', tags: 'list',
    organization_group_id: 'reference:organization_group',
  },
  organization_group: { name: 'text', description: 'text' },
};
// Keep aligned with FormBuilder's structuredUpsertFields Custom Object
// eligibility. These are scalar identity destinations whose submitted
// Not-listed text is validated/coerced by the normal target domain service.
const RECORD_REFERENCE_CUSTOM_IDENTITY_TYPES = new Set(
  RECORD_REFERENCE_CUSTOM_IDENTITY_FIELD_TYPES,
);
const RECORD_REFERENCE_CORE_IDENTITY_FAMILIES = new Set([
  'text', 'email', 'number', 'date', 'choice',
]);
const TABLES = {
  member: 'member',
  organization: 'organization',
  organization_group: 'organization_group',
  custom_object: 'custom_object_record',
};
const PREF_TABLES = {
  member: ['member_preference_value', 'member_id'],
  organization: ['organization_preference_value', 'organization_id'],
  organization_group: ['organization_group_preference_value', 'organization_group_id'],
};

export class StructuredActionContractError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'StructuredActionContractError';
    this.code = 'INVALID_STRUCTURED_ACTIONS';
    this.status = 400;
    this.details = details;
  }
}

export class StructuredActionAuthorizationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StructuredActionAuthorizationError';
    this.code = 'STRUCTURED_ACTION_FORBIDDEN';
    this.status = 403;
  }
}

const entityName = (action) => {
  const value = action?.target?.kind || action?.entity_type || action?.target_entity;
  return ENTITY_ALIASES[value] || value;
};
const operationName = (action) => {
  const value = action?.operation || action?.entity_action || action?.action;
  return value === 'update_selected' ? 'update' : value;
};
const actionMappings = (action) => {
  if (['resolve_record_reference', RESOLVE_RECORD_REFERENCES_OPERATION].includes(action?.operation)
    && (action?.identity_mapping || Array.isArray(action?.companion_mappings))) {
    return [
      ...(action?.identity_mapping ? [action.identity_mapping] : []),
      ...(Array.isArray(action?.companion_mappings) ? action.companion_mappings : []),
    ];
  }
  return Array.isArray(action?.mappings) ? action.mappings : [];
};
const repeatableId = (action) => action?.source?.repeatable_field_id || action?.repeatable_field_id || action?.source_repeatable_field_id || action?.container_field_id || null;
const actionObjectId = (action) => action?.target?.custom_object_id || action?.custom_object_id || action?.target_custom_object_id || null;
const targetField = (mapping) => mapping?.target_field_id || mapping?.target_field;
const isRelationshipAction = (action) => action?.operation === 'link_relationship';
const isRecordReferenceAction = (action) => ['resolve_record_reference', RESOLVE_RECORD_REFERENCES_OPERATION].includes(action?.operation);
const isMultiRecordReferenceAction = (action) => action?.operation === RESOLVE_RECORD_REFERENCES_OPERATION;
const recordReferenceFieldId = (action) => action?.record_reference_field_id
  || action?.reference_field_id
  || action?.selector_field_id
  || action?.source?.field_id
  || null;
const notListedOperation = (action) => action?.not_listed_operation || null;
const NOT_LISTED_POLICIES = new Set(['include', 'skip']);
// Record-reference actions historically created/upserted an entered value. A
// Related Records link historically ignored it. Keep those defaults at their
// respective persisted-contract boundaries rather than making a missing
// setting mean something different after a form is reopened.
const structuredNotListedPolicy = (action) => action?.not_listed_policy ?? 'include';
const relatedRecordNotListedPolicy = (link) => link?.not_listed_policy ?? 'skip';
const isNotListedPolicySkip = (action) => structuredNotListedPolicy(action) === 'skip';
const relationshipEndpoints = (action) => ({
  source: action?.source_endpoint,
  target: action?.target_endpoint,
});
const isResolvedRecordLabelsMapping = (mapping) => mapping?.source_type === 'resolved_record_labels';
const resolvedRecordLabelSources = (mapping) => Array.isArray(mapping?.record_sources)
  ? mapping.record_sources
  : [];
const organizationGroupSource = (action) => action?.organization_group_source || null;
const isOrganizationGroupMultiSelect = field => (
  isOrganisationGroupDropdownField(field)
  && ['multiple', 'multi', 'multiselect', 'multi_select'].includes(field?.selection_mode)
);
const endpointInput = (endpoint) => endpoint?.source || endpoint?.record_source || {};
const endpointDescriptor = (endpoint) => ({
  kind: ENTITY_ALIASES[endpoint?.kind] || endpoint?.kind,
  customObjectId: endpoint?.custom_object_id || null,
});

export function recordReferenceFieldCapability(field) {
  const capability = recordReferencePickerCapability(field);
  if (!capability?.target) return null;
  return {
    kind: ENTITY_ALIASES[capability.target.kind] || capability.target.kind,
    customObjectId: capability.target.custom_object_id || null,
    cardinality: capability.selection_cardinality,
    supportsNotListed: capability.supports_not_listed,
  };
}

// Server-side target adapters own the security boundary. Shared picker
// metadata only describes editor compatibility; these adapters perform all
// database-facing selection and writable-target checks.
const RECORD_REFERENCE_TARGET_ADAPTERS = [
  {
    supports: action => entityName(action) !== 'custom_object',
    async validateSelected({ db, tenantId, action, recordId }) {
      const { data, error } = await db.from(TABLES[entityName(action)]).select('id')
        .eq('tenant_id', tenantId).eq('id', recordId).maybeSingle();
      if (error) throw error;
      if (!data) throw new StructuredActionContractError('Record reference is unavailable or cross-workspace');
    },
    assertWritable() {},
  },
  {
    supports: action => entityName(action) === 'custom_object',
    async validateSelected({ db, tenantId, action, recordId }) {
      const { data, error } = await db.from('custom_object_record').select('id')
        .eq('tenant_id', tenantId).eq('custom_object_id', actionObjectId(action))
        .eq('id', recordId).is('archived_at', null).maybeSingle();
      if (error) throw error;
      if (!data) throw new StructuredActionContractError('Record reference is unavailable, archived, or cross-workspace');
    },
    assertWritable({ action, preferenceFields, tenantId }) {
      for (const mapping of actionMappings(action).filter(mapping => mapping.target_type === 'custom')) {
        const field = preferenceFields.get(String(targetField(mapping)));
        if (!field || String(field.tenant_id) !== String(tenantId)
          || field.entity_scope !== 'custom_object'
          || String(field.custom_object_id) !== String(actionObjectId(action))) {
          throw new StructuredActionContractError(`Custom field ${targetField(mapping)} is not active for this action target`);
        }
      }
    },
  },
];

function recordReferenceTargetAdapter(action) {
  const adapter = RECORD_REFERENCE_TARGET_ADAPTERS.find(candidate => candidate.supports(action));
  if (!adapter) throw new StructuredActionContractError('No server adapter supports this record-reference target');
  return adapter;
}
const sourceFieldsFor = (action, fields) => action?.source?.scope === 'repeatable_row'
  ? repeatableRowChildren((fields || []).find(field => String(field?.id) === String(repeatableId(action))))
  : (fields || []);
const endpointFieldScope = (action, input) => input?.scope || (action?.source?.scope === 'repeatable_row' ? 'row' : 'form');
const endpointFieldFor = (action, input, fields) => {
  const scope = endpointFieldScope(action, input);
  const candidates = scope === 'form' ? (fields || []) : sourceFieldsFor(action, fields);
  return candidates.find(field => String(field?.id) === String(input?.field_id));
};

export function assertStructuredMutationAuthorized({ action, recordId, authorization = {} }) {
  const entity = entityName(action);
  if (authorization.isAdmin === true) return true;
  if (entity === 'custom_object'
    && authorization.allowPersistedCustomObjectCreates === true
    && action?.operation === 'create') {
    return true;
  }
  if (entity === 'organization_group'
    && authorization.allowPersistedOrganizationGroupActions === true
    && ['create', 'upsert'].includes(action?.operation)) {
    return true;
  }
  if (['custom_object', 'organization_group'].includes(entity)) {
    throw new StructuredActionAuthorizationError(
      `Creating or updating ${entity.replaceAll('_', ' ')} records requires administrator access`,
    );
  }
  if (!recordId) return true;
  // Populated only from the service-only applicant grant's issuance snapshot,
  // intersected with current tenant/organization membership by the processor.
  if (entity === 'member' && Array.isArray(authorization.verifiedApplicantMemberIds)
    && authorization.verifiedApplicantMemberIds.includes(String(recordId))) return true;
  const allowedId = entity === 'member'
    ? authorization.verifiedMemberId
    : entity === 'organization'
      ? authorization.verifiedOrganizationId
      : null;
  if (!allowedId || String(allowedId) !== String(recordId)) {
    throw new StructuredActionAuthorizationError(
      `Updating the selected ${entity.replaceAll('_', ' ')} record requires administrator access or verified ownership`,
    );
  }
  return true;
}

export function assertStructuredRelationshipParentAuthorized({
  parentDescriptor,
  parentId,
  authorization = {},
}) {
  // Reference authority is deliberately separate from record write authority.
  // Only the signed processor grants this capability, and its persisted-action
  // executor validates selectors/options, tenant and definition compatibility
  // before reaching either relationship insertion path. Never pass this
  // exception through assertStructuredMutationAuthorized.
  if (authorization.allowPersistedRelationshipLinks === true) return true;
  return assertStructuredMutationAuthorized({
    action: { target: { kind: parentDescriptor?.kind } },
    recordId: parentId,
    authorization,
  });
}

export function validateStructuredActionsContract(input, fields = []) {
  if (input == null) return null;
  const contract = Array.isArray(input) ? { version: 1, actions: input } : input;
  const errors = [];
  if (!contract || typeof contract !== 'object') errors.push('structured_actions must be an object');
  const version = Number(contract?.version ?? contract?.contract_version);
  if (version !== STRUCTURED_ACTIONS_VERSION) errors.push(`unsupported structured_actions version ${contract?.version ?? contract?.contract_version}`);
  if (!Array.isArray(contract?.actions)) errors.push('actions must be an array');
  const fieldMap = new Map((fields || []).filter(f => f?.id).map(f => [String(f.id), f]));
  const ids = new Set();
  const priorActions = new Map();
  for (const [index, action] of (contract?.actions || []).entries()) {
    const prefix = `actions[${index}]`;
    const id = String(action?.id || '');
    const entity = entityName(action);
    const operation = action?.operation;
    const sourceScope = action?.source?.scope;
    if (!id) errors.push(`${prefix}.id is required`);
    else if (ids.has(id)) errors.push(`${prefix}.id is duplicated`);
    else ids.add(id);
    if (!OPERATIONS.has(operation)) errors.push(`${prefix}.operation is invalid`);
    if (!isRelationshipAction(action) && !ENTITIES.has(entity)) errors.push(`${prefix}.entity_type is invalid`);
    if (action?.record_id || action?.target_record_id) {
      errors.push(`${prefix} cannot contain a direct target record ID`);
    }
    if (!['top_level', 'repeatable_row'].includes(sourceScope)) {
      errors.push(`${prefix}.source.scope must be top_level or repeatable_row`);
    }
    if (!isRelationshipAction(action) && entity === 'custom_object' && !actionObjectId(action)) errors.push(`${prefix}.custom_object_id is required`);
    if (action?.operation === 'update_selected' && (!action.relationship_definition_id || !action.selector_field_id)) {
      errors.push(`${prefix}.relationship_definition_id and selector_field_id are required for update_selected`);
    }
    const containerId = repeatableId(action);
    if (sourceScope === 'repeatable_row' && !containerId) {
      errors.push(`${prefix}.source.repeatable_field_id is required for repeatable_row scope`);
    }
    if (containerId) {
      const container = fieldMap.get(String(containerId));
      if (!container || !['repeatable_row', 'repeatable_rows'].includes(container.type)) {
        errors.push(`${prefix}.repeatable_field_id does not identify a repeatable field`);
      }
    }
    if (isRelationshipAction(action)) {
      if (organizationGroupSource(action)) {
        errors.push(`${prefix}.organization_group_source is not allowed for link_relationship`);
      }
      if (!action?.relationship_definition_id) errors.push(`${prefix}.relationship_definition_id is required`);
      if (actionMappings(action).length) errors.push(`${prefix}.mappings are not allowed for link_relationship`);
      let collectionEndpointCount = 0;
      for (const [side, endpoint] of Object.entries(relationshipEndpoints(action))) {
        const ep = `${prefix}.${side}_endpoint`;
        const descriptor = endpointDescriptor(endpoint);
        const input = endpointInput(endpoint);
        if (!ENTITIES.has(descriptor.kind)) errors.push(`${ep}.kind is invalid`);
        if (descriptor.kind === 'custom_object' && !descriptor.customObjectId) {
          errors.push(`${ep}.custom_object_id is required`);
        }
        if (!['field', 'action_output', 'primary_pipeline_output'].includes(input.type)) {
          errors.push(`${ep}.source.type must be field, action_output, or primary_pipeline_output`);
        } else if (input.type === 'field') {
          if (!input.field_id) errors.push(`${ep}.source.field_id is required`);
          const fieldScope = endpointFieldScope(action, input);
          if (!['form', 'row'].includes(fieldScope)
            || (sourceScope !== 'repeatable_row' && fieldScope !== 'form')) {
            errors.push(`${ep}.source.scope must be form or the current repeatable row`);
          }
          const field = endpointFieldFor(action, input, fields);
          const fieldDescriptor = fieldRecordDescriptor(field);
          if (!field || !fieldDescriptor
            || fieldDescriptor.kind !== descriptor.kind
            || (descriptor.kind === 'custom_object'
              && String(fieldDescriptor.customObjectId) !== String(descriptor.customObjectId))) {
            errors.push(`${ep}.source.field_id must identify a compatible record field in the action source scope`);
          }
          if (sourceScope === 'repeatable_row' && fieldScope === 'form' && field) {
            const fieldIndex = (fields || []).findIndex(candidate => String(candidate?.id) === String(field.id));
            const containerIndex = (fields || []).findIndex(candidate => String(candidate?.id) === String(containerId));
            if (fieldIndex < 0 || fieldIndex >= containerIndex) {
              errors.push(`${ep}.source.form field must precede the repeatable container`);
            }
          }
        } else if (input.type === 'action_output') {
          const dependency = priorActions.get(String(input.action_id || ''));
          if (!input.action_id) errors.push(`${ep}.source.action_id is required`);
          if (!dependency || isRelationshipAction(dependency)) {
            errors.push(`${ep}.source.action_id must identify an earlier record action`);
          } else {
            if (isMultiRecordReferenceAction(dependency)) collectionEndpointCount += 1;
            const dependencyScope = dependency?.source?.scope;
            if (dependencyScope !== sourceScope
              || (sourceScope === 'repeatable_row'
                && String(repeatableId(dependency)) !== String(containerId))) {
              errors.push(`${ep}.source.action_id must use the same top-level or repeatable-row scope`);
            }
            if (entityName(dependency) !== descriptor.kind
              || (descriptor.kind === 'custom_object'
                && String(actionObjectId(dependency)) !== String(descriptor.customObjectId))) {
              errors.push(`${ep}.source.action_id output is incompatible with the endpoint descriptor`);
            }
          }
        } else if (!['member', 'organization'].includes(descriptor.kind)) {
          errors.push(`${ep}.source.type primary_pipeline_output only supports Member or Organisation endpoints`);
        }
      }
      if (collectionEndpointCount > 1) {
        errors.push(`${prefix} cannot use record collections for both relationship endpoints`);
      }
      priorActions.set(id, action);
      continue;
    }
    if (isRecordReferenceAction(action)) {
      const sourceFields = sourceFieldsFor(action, fields);
      const selectorId = recordReferenceFieldId(action);
      const selector = sourceFields.find(field => String(field?.id) === String(selectorId));
      const capability = recordReferenceFieldCapability(selector);
      const expectedCardinality = isMultiRecordReferenceAction(action) ? 'multiple' : 'single';
      const compatibility = recordReferencePickerCompatibility(selector, action?.target, expectedCardinality);
      if (!selectorId) errors.push(`${prefix}.record_reference_field_id is required`);
      if (!capability || compatibility.code === 'unsupported_picker'
        || compatibility.code === 'ambiguous_target') {
        errors.push(`${prefix}.record_reference_field_id must identify a compatible record-reference picker in the action source scope`);
      } else {
        if (compatibility.code === 'multiple_selection') {
          errors.push(`${prefix}.record_reference_field_id must use a single-record picker`);
        }
        if (compatibility.code === 'single_selection') {
          errors.push(`${prefix}.record_reference_field_id must use a multi-record picker`);
        }
        if (compatibility.code === 'not_listed_disabled') {
          errors.push(`${prefix}.record_reference_field_id must have an enabled labelled Not listed choice`);
        }
        if (compatibility.code === 'incompatible_target'
          || capability.kind !== entity
          || (entity === 'custom_object'
            && String(capability.customObjectId) !== String(actionObjectId(action)))) {
          errors.push(`${prefix}.record_reference_field_id is incompatible with the action target`);
        }
      }
      if (!isNotListedPolicySkip(action)
        && !action?.identity_mapping
        && (action?.reference_field_id || action?.companion_mappings)) {
        errors.push(`${prefix}.identity_mapping is required`);
      }
      if (action?.identity_mapping
        && (action.identity_mapping.source_type !== 'not_listed_text'
          || String(action.identity_mapping.source_field_id) !== String(selectorId))) {
        errors.push(`${prefix}.identity_mapping must explicitly map this picker's Not listed text`);
      }
      if (!NOT_LISTED_POLICIES.has(structuredNotListedPolicy(action))) {
        errors.push(`${prefix}.not_listed_policy must be include or skip`);
      }
      if (!isNotListedPolicySkip(action) && !['create', 'upsert'].includes(notListedOperation(action))) {
        errors.push(`${prefix}.not_listed_operation must be create or upsert`);
      }
      if (action?.relationship_definition_id || action?.relationship_parent_field_id) {
        errors.push(`${prefix} cannot create a relationship as part of record-reference resolution`);
      }
    }
    if (actionMappings(action).length === 0
      && !(isRecordReferenceAction(action) && isNotListedPolicySkip(action))) {
      errors.push(`${prefix}.mappings must not be empty`);
    }
    const mappedTargets = new Set();
    const mappingIds = new Set();
    const sourceFields = sourceFieldsFor(action, fields);
    const selector = sourceFields.find(field => String(field?.id) === String(action?.selector_field_id));
    const selectorDescriptor = fieldRecordDescriptor(selector);
    if (action?.selector_field_id && (!selector || !isRelationshipField(selector)
      || String(selector.relationship_definition_id || '') !== String(action.relationship_definition_id || '')
      || selectorDescriptor?.kind !== entity
      || (entity === 'custom_object'
        && String(selectorDescriptor?.customObjectId) !== String(actionObjectId(action))))) {
      errors.push(`${prefix}.selector_field_id must be a compatible relationship dropdown in the action source scope`);
    }
    if (action?.selector_field_id && isRelationshipMultiSelect(selector)) {
      errors.push(`${prefix}.selector_field_id must use a single-select relationship field`);
    }
    const groupSource = organizationGroupSource(action);
    if (groupSource) {
      if (entity !== 'organization') {
        errors.push(`${prefix}.organization_group_source is only valid for organisation actions`);
      }
      if (!['field', 'action_output'].includes(groupSource.type)) {
        errors.push(`${prefix}.organization_group_source.type must be field or action_output`);
      } else if (groupSource.type === 'field') {
        if (!groupSource.field_id) errors.push(`${prefix}.organization_group_source.field_id is required`);
        const scope = endpointFieldScope(action, groupSource);
        if (!['form', 'row'].includes(scope)
          || (sourceScope !== 'repeatable_row' && scope !== 'form')) {
          errors.push(`${prefix}.organization_group_source.scope must be form or the current repeatable row`);
        }
        const field = endpointFieldFor(action, groupSource, fields);
        if (fieldRecordDescriptor(field)?.kind !== 'organization_group') {
          errors.push(`${prefix}.organization_group_source.field_id must identify an Organisation Group field`);
        }
        if (sourceScope === 'repeatable_row' && scope === 'form' && field) {
          const fieldIndex = (fields || []).findIndex(candidate => String(candidate?.id) === String(field.id));
          const containerIndex = (fields || []).findIndex(candidate => String(candidate?.id) === String(containerId));
          if (fieldIndex < 0 || fieldIndex >= containerIndex) {
            errors.push(`${prefix}.organization_group_source form field must precede the repeatable container`);
          }
        }
      } else {
        const dependency = priorActions.get(String(groupSource.action_id || ''));
        if (!groupSource.action_id) {
          errors.push(`${prefix}.organization_group_source.action_id is required`);
        } else if (!dependency || isRelationshipAction(dependency)
          || entityName(dependency) !== 'organization_group') {
          errors.push(`${prefix}.organization_group_source.action_id must identify an earlier Organisation Group record action`);
        } else if (isMultiRecordReferenceAction(dependency)) {
          errors.push(`${prefix}.organization_group_source.action_id cannot use a record collection`);
        } else {
          const dependencyScope = dependency?.source?.scope;
          if (dependencyScope !== sourceScope
            || (sourceScope === 'repeatable_row'
              && String(repeatableId(dependency)) !== String(containerId))) {
            errors.push(`${prefix}.organization_group_source.action_id must use the same top-level or repeatable-row scope`);
          }
        }
      }
    }
    if (action?.relationship_definition_id && action?.operation !== 'update_selected') {
      const parentField = sourceFields.find(field =>
        String(field?.id) === String(action.relationship_parent_field_id));
      if (!parentField || !fieldRecordDescriptor(parentField)) {
        errors.push(`${prefix}.relationship_parent_field_id must identify a record field in the action source scope`);
      }
    }
    const mappings = actionMappings(action);
    for (const detail of validateExplicitFallbackGroups(mappings)) errors.push(`${prefix}.${detail}`);
    for (const [mappingIndex, mapping] of mappings.entries()) {
      const mp = `${prefix}.mappings[${mappingIndex}]`;
      if (!mapping?.id || mappingIds.has(String(mapping.id))) {
        errors.push(`${mp}.id is required and must be unique within the action`);
      } else {
        mappingIds.add(String(mapping.id));
      }
      const targetType = mapping?.target_type || 'core';
      const mappedTargetKey = `${targetType}:${targetField(mapping) || ''}`;
      if (mappedTargets.has(mappedTargetKey) && !isExplicitFallbackMapping(mapping)) errors.push(`${mp} duplicates another target mapping`);
      else mappedTargets.add(mappedTargetKey);
      if (!targetField(mapping)) errors.push(`${mp}.target_field_id is required`);
      if (entity === 'organization' && targetType === 'core' && INVOICING_ADDRESS_KEYS.includes(targetField(mapping))
        && (mapping.is_match || mapping.match || action.uniqueness_field === targetField(mapping)
          || (action.match_by || []).includes(targetField(mapping)))) {
        errors.push(`${mp}: private invoicing fields cannot be used to match organisations`);
      }
      if (!mapping?.source_field_id
        && !['static', 'clear', 'resolved_record_labels'].includes(mapping?.source_type)
        && mapping?.static_value === undefined) {
        errors.push(`${mp}.source_field_id is required`);
      }
      if (isResolvedRecordLabelsMapping(mapping)) {
        if (entity !== 'custom_object' || action?.operation !== 'create') {
          errors.push(`${mp}.resolved_record_labels is only supported for Custom Object create actions`);
        }
        const labelSources = resolvedRecordLabelSources(mapping);
        if (labelSources.length < 1 || labelSources.length > 4) {
          errors.push(`${mp}.record_sources must contain between one and four record sources`);
        }
        for (const [sourceIndex, input] of labelSources.entries()) {
          const sp = `${mp}.record_sources[${sourceIndex}]`;
          if (input?.type === 'primary_pipeline_output') {
            if (!['member', 'organization'].includes(input.kind)) errors.push(`${sp}.kind must be member or organization`);
          } else if (input?.type === 'action_output') {
            const dependency = priorActions.get(String(input.action_id || ''));
            if (!dependency || isRelationshipAction(dependency) || isMultiRecordReferenceAction(dependency)) {
              errors.push(`${sp}.action_id must identify an earlier single-record action`);
            } else if (dependency?.source?.scope !== action?.source?.scope
              || (action?.source?.scope === 'repeatable_row'
                && String(repeatableId(dependency)) !== String(repeatableId(action)))) {
              errors.push(`${sp}.action_id must use the same top-level or repeatable-row scope`);
            }
          } else {
            errors.push(`${sp}.type must be action_output or primary_pipeline_output`);
          }
        }
      }
      const sourceField = sourceFields.find(field => String(field?.id) === String(mapping?.source_field_id));
      if (mapping?.source_field_id && !sourceField) {
        errors.push(`${mp}.source_field_id is not in the persisted action source scope`);
      }
      if (mapping?.source_component !== undefined) {
        if (!sourceField || sourceField.type !== 'address_lookup' || !isAddressLookupComponent(mapping.source_component)) {
          errors.push(`${mp}.source_component must be a valid address_lookup component`);
        } else if (!addressLookupVisibleComponents(sourceField).includes(mapping.source_component)) {
          errors.push(`${mp}.source_component must identify a visible address_lookup component`);
        }
      }
      if (sourceField?.type === 'address_lookup' && mapping?.source_component === undefined) {
        errors.push(`${mp}.source_component is required for an address_lookup source`);
      }
      if (sourceField && isRelationshipField(sourceField)) {
        const permitted = isRecordReferenceAction(action) && mapping.source_type === 'not_listed_text'
          && String(sourceField.id) === String(recordReferenceFieldId(action))
          ? true
          : ['organisation_dropdown', 'organization_dropdown'].includes(sourceField.type)
          ? entity === 'member' && targetType === 'core' && targetField(mapping) === 'organization_id'
          : ['organisation_group_dropdown', 'organization_group_dropdown'].includes(sourceField.type)
            ? ['member', 'organization'].includes(entity)
              && targetType === 'core' && targetField(mapping) === 'organization_group_id'
            : false;
        if (!permitted) errors.push(`${mp} relationship/record selector can only map to a compatible reference core target`);
      }
      if (entity === 'member'
        && targetType === 'core'
        && targetField(mapping) === 'organization_group_id') {
        const isPersistedGroupDropdown = isOrganisationGroupDropdownField(sourceField);
        if (!isPersistedGroupDropdown || (
          mapping.source_type && mapping.source_type !== 'field'
        )
          || isRelationshipMultiSelect(sourceField)
          || isOrganizationGroupMultiSelect(sourceField)) {
          errors.push(`${mp}.organization_group_id must map a single-select persisted organisation_group_dropdown field`);
        }
      }
      if (targetType === 'core' && entity !== 'custom_object' && !CORE_COLUMNS[entity]?.has(targetField(mapping))) {
        errors.push(`${mp}.target_field is not writable for ${entity}`);
      }
      if (!['core', 'custom'].includes(targetType)) errors.push(`${mp}.target_type is invalid`);
    }
    if (groupSource && mappings.some(mapping =>
      (mapping.target_type || 'core') === 'core' && targetField(mapping) === 'organization_group_id')) {
      errors.push(`${prefix} cannot configure organization_group_source and map organization_group_id separately`);
    }
    const effectiveCreateOperation = isRecordReferenceAction(action) ? notListedOperation(action) : action?.operation;
    if (isRecordReferenceAction(action) && !isNotListedPolicySkip(action)
      && effectiveCreateOperation === 'upsert') {
      if (!action?.identity_mapping
        || String(action.uniqueness_field || '') !== String(action.identity_mapping.target_field_id || '')) {
        errors.push(`${prefix}.uniqueness_field must equal identity_mapping.target_field_id for record-reference upsert`);
      }
      if (entity === 'custom_object' && action.identity_mapping?.target_type !== 'custom') {
        errors.push(`${prefix}.identity_mapping.target_type must be custom for a Custom Object target`);
      }
      if (entity !== 'custom_object'
        && action.identity_mapping?.target_type === 'core'
        && !CORE_COLUMNS[entity]?.has(targetField(action.identity_mapping))) {
        errors.push(`${prefix}.identity_mapping.target_type does not match the target field metadata`);
      }
    }
    if (!isRecordReferenceAction(action) || !isNotListedPolicySkip(action)) {
      if (effectiveCreateOperation === 'upsert') {
      if (!action.uniqueness_field) errors.push(`${prefix}.uniqueness_field is required for upsert`);
      const uniqueMappings = actionMappings(action).filter(mapping =>
        String(targetField(mapping)) === String(action.uniqueness_field));
      const uniqueGroups = new Set(uniqueMappings.map(mapping => isExplicitFallbackMapping(mapping)
        ? `group:${mapping.fallback_group.id}`
        : `mapping:${mapping.id}`));
      if (uniqueGroups.size !== 1) {
        errors.push(`${prefix}.uniqueness_field must identify exactly one mapped target field`);
      }
      if (entity === 'member' && action.uniqueness_field !== 'email') {
        errors.push(`${prefix}.uniqueness_field must be email for member upsert`);
      }
      if (['organization', 'organization_group'].includes(entity) && action.uniqueness_field !== 'name') {
        errors.push(`${prefix}.uniqueness_field must be name for ${entity} upsert`);
      }
      if (entity === 'custom_object' && uniqueMappings[0]?.target_type !== 'custom') {
        errors.push(`${prefix}.custom object uniqueness_field must be a custom field`);
      }
      }
    }
    if (action?.operation !== 'update_selected'
      && !(isRecordReferenceAction(action) && isNotListedPolicySkip(action))) {
      const requiredCore = entity === 'member' ? 'email'
        : ['organization', 'organization_group'].includes(entity) ? 'name' : null;
      if (requiredCore && !actionMappings(action).some(mapping =>
        (mapping.target_type || 'core') === 'core' && targetField(mapping) === requiredCore)) {
        errors.push(`${prefix} must map required core field ${requiredCore}`);
      }
    }
    priorActions.set(id, action);
  }
  if (errors.length) throw new StructuredActionContractError('Invalid persisted structured_actions contract', errors);
  return { version, actions: contract.actions };
}

function sourceValue(mapping, values, resolvedValues = null) {
  let value = mapping.source_type === 'not_listed_text'
    ? values?.[FORM_NOT_LISTED_TEXT_KEY]?.[mapping.source_field_id]
    : isResolvedRecordLabelsMapping(mapping)
    ? resolvedValues?.get(String(mapping.id))
    : mapping.source_type === 'clear'
    ? '__clear__'
    : mapping.source_type === 'static' || mapping.static_value !== undefined
    ? mapping.static_value
    : values?.[mapping.source_field_id];
  if (mapping.source_component !== undefined) {
    value = value && typeof value === 'object' && !Array.isArray(value)
      ? value[mapping.source_component]
      : undefined;
  }
  if (mapping.source_category_id && value && typeof value === 'object' && !Array.isArray(value)) {
    value = value[mapping.source_category_id];
  }
  if (value == null) return value;
  const transformation = mapping.transformation;
  if (!transformation || transformation === 'none') return value;
  const text = String(value);
  if (transformation === 'trim') return text.trim();
  if (transformation === 'lowercase') return text.toLowerCase();
  if (transformation === 'uppercase') return text.toUpperCase();
  if (transformation === 'titlecase') return text.replace(/\w\S*/g, s => s[0].toUpperCase() + s.slice(1).toLowerCase());
  if (transformation === 'current_date') return new Date().toISOString().slice(0, 10);
  if (transformation === 'extract_domain') return text.split('@').pop().replace(/^www\./i, '').toLowerCase();
  if (transformation === 'numbers_only') return text.replace(/\D/g, '');
  return value;
}

function isBlankPersistedActionValue(value) {
  if (value == null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function isRequiredPersistedFormField(field) {
  const flags = [field?.required, field?.is_required]
    .filter(value => value !== undefined && value !== null);
  // The form renderer only has unconditional `required` today. Treat any
  // future conditional-required metadata as required until this processor
  // understands its rule language; an unknown requirement must not widen the
  // no-op path.
  const conditionalFlags = [
    field?.conditional_required,
    field?.required_if,
    field?.required_when,
    field?.required_conditions,
    field?.required_rules,
  ].filter(value => value !== undefined && value !== null);
  return flags.some(value => value !== false)
    || conditionalFlags.length > 0;
}

// A top-level Organisation Group action is often backed by an optional text
// field (for example, an applicant's optional group name).  An unanswered
// field means that there is no record to create/upsert, not a malformed record
// with a missing required name.  The persisted source field must be present and
// optional; missing/unknown fields and required fields stay fail-closed. Keep
// this narrow: static mappings and actions with any populated mapping must
// still take the normal required-field path.
export function shouldSkipUnansweredOrganizationGroupAction(invocation) {
  const action = invocation?.action;
  if (entityName(action) !== 'organization_group'
    || action?.source?.scope !== 'top_level'
    || !['create', 'upsert'].includes(operationName(action))) {
    return false;
  }
  const mappings = actionMappings(action);
  if (mappings.length === 0) return false;

  const sourceFields = sourceFieldsFor(action, invocation.formFields || []);
  let foundFieldMapping = false;
  for (const mapping of mappings) {
    if ((mapping.source_type && mapping.source_type !== 'field')
      || mapping.static_value !== undefined) return false;
    if (!mapping.source_field_id) return false;
    const sourceField = sourceFields.find(field =>
      String(field?.id) === String(mapping.source_field_id));
    if (!sourceField || isRequiredPersistedFormField(sourceField)) return false;
    foundFieldMapping = true;
    if (!isBlankPersistedActionValue(sourceValue(
      mapping,
      invocation.values,
      invocation.resolvedMappingValues,
    ))) {
      return false;
    }
  }
  return foundFieldMapping;
}

function visibilityForm(form) {
  const fields = Array.isArray(form?.fields) ? form.fields : [];
  return {
    ...form,
    fields: fields.flatMap(field => [field, ...repeatableRowChildren(field)]),
  };
}

function structuredHiddenFieldIds(
  form,
  submissionData,
  visibilityOptions = {},
  authoritativeHiddenFieldIds = null,
) {
  const hidden = computeHiddenFieldIds(visibilityForm(form), submissionData || {}, visibilityOptions);
  if (authoritativeHiddenFieldIds instanceof Set) {
    for (const id of authoritativeHiddenFieldIds) hidden.add(id);
  }
  return hidden;
}

function visibleValues(values, hidden) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return {};
  return Object.fromEntries(Object.entries(values).filter(([key]) => !hidden.has(String(key))));
}

function visibleSubmissionValues(values, hidden) {
  const visible = visibleValues(values, hidden);
  // The canonical Not-listed text is stored under one metadata key rather
  // than alongside its picker. Keep metadata for visible pickers, while
  // removing stale text belonging to a hidden picker.
  const notListedText = visible[FORM_NOT_LISTED_TEXT_KEY];
  if (notListedText && typeof notListedText === 'object' && !Array.isArray(notListedText)) {
    visible[FORM_NOT_LISTED_TEXT_KEY] = Object.fromEntries(
      Object.entries(notListedText).filter(([fieldId]) => !hidden.has(String(fieldId))),
    );
  }
  return visible;
}

export function expandStructuredActionInvocations(contract, form, submissionData, visibilityOptions = {}, authoritativeHiddenFieldIds = null) {
  const hidden = structuredHiddenFieldIds(form, submissionData, visibilityOptions, authoritativeHiddenFieldIds);
  const rootValues = visibleSubmissionValues(submissionData, hidden);
  const fields = new Map((form?.fields || []).filter(f => f?.id).map(f => [String(f.id), f]));
  const invocations = [];
  for (const action of contract.actions) {
    const containerId = repeatableId(action);
    if (!containerId) {
      const values = rootValues;
      const selectedRecordId = selectedRelationshipRecordId(action, form?.fields || [], values);
      const sourceHidden = isRecordReferenceAction(action)
        && hidden.has(String(recordReferenceFieldId(action)));
      const base = {
        action, rowIndex: null, values, rootValues, selectedRecordId,
        invocationKey: `${action.id}:top`,
        ...(sourceHidden ? { hiddenRecordReferenceSource: true } : {}),
      };
      if (sourceHidden && isMultiRecordReferenceAction(action)) {
        invocations.push({
          ...base,
          recordReferenceItemIdentity: 'hidden-source',
          recordReferenceItemValue: null,
        });
        continue;
      }
      invocations.push(...expandRecordReferenceItems(base));
      continue;
    }
    if (hidden.has(containerId)) continue;
    const container = fields.get(String(containerId));
    const rawRows = submissionData?.[containerId];
    if (!container || !Array.isArray(rawRows)) continue;
    // The source answers must remain raw until every row condition has been
    // evaluated. Each projected row is then the only row value an action can
    // map, resolve, or otherwise use for a side effect.
    const rows = effectiveRepeatableRowAnswers(container, rawRows, {
      hiddenFieldIds: hidden,
    });
    rows.forEach((row, rowIndex) => {
      const rawRow = rawRows[rowIndex];
      if (!rawRow || typeof rawRow !== 'object' || rawRow._deleted === true
          || rawRow.deleted === true || rawRow.active === false) return;
      const rowHidden = getRepeatableRowHiddenChildIds(container, rawRow, {
        hiddenFieldIds: hidden,
      });
      const visibleChildren = repeatableRowChildren(container)
        .filter(child => !rowHidden.has(String(child?.id)));
      const values = visibleSubmissionValues(row, rowHidden);
      if (isRepeatableRowEmpty(values, visibleChildren)) return;
      if (!rawRow._row_id) throw new StructuredActionContractError(`Repeatable action ${action.id} requires persisted row._row_id`);
      const selectedRecordId = selectedRelationshipRecordId(action, visibleChildren, values);
      const sourceHidden = isRecordReferenceAction(action)
        && rowHidden.has(String(recordReferenceFieldId(action)));
      const base = {
        action, rowIndex, rowId: String(rawRow._row_id), values, rootValues, selectedRecordId,
        invocationKey: `${action.id}:row:${rawRow._row_id}`,
        ...(sourceHidden ? { hiddenRecordReferenceSource: true } : {}),
      };
      if (sourceHidden && isMultiRecordReferenceAction(action)) {
        invocations.push({
          ...base,
          recordReferenceItemIdentity: 'hidden-source',
          recordReferenceItemValue: null,
        });
        return;
      }
      invocations.push(...expandRecordReferenceItems(base));
    });
  }
  return invocations;
}

function expandRecordReferenceItems(invocation) {
  if (!isMultiRecordReferenceAction(invocation.action)) return [invocation];
  const selectorId = recordReferenceFieldId(invocation.action);
  const raw = invocation.values?.[selectorId];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new StructuredActionContractError('Resolve several record references requires at least one selected value');
  }
  const seen = new Set();
  return raw.map((value) => {
    const identity = isFormNotListedValue(value) ? 'not-listed' : `record:${String(value)}`;
    if (seen.has(identity)) throw new StructuredActionContractError('Resolve several record references cannot contain duplicate selections');
    seen.add(identity);
    const token = createHash('sha256').update(identity).digest('hex').slice(0, 24);
    return {
      ...invocation,
      selectedRecordId: isFormNotListedValue(value) ? null : value,
      recordReferenceItemValue: value,
      recordReferenceItemIdentity: identity,
      invocationKey: `${invocation.invocationKey}:item:${token}`,
    };
  });
}

function selectedRelationshipRecordId(action, fields, values) {
  const selectorId = isRecordReferenceAction(action)
    ? recordReferenceFieldId(action)
    : action?.selector_field_id;
  if (!['update_selected', 'resolve_record_reference', RESOLVE_RECORD_REFERENCES_OPERATION].includes(action?.operation) || !selectorId) return null;
  const value = values?.[selectorId];
  if (isFormNotListedValue(value)) return null;
  return Array.isArray(value) ? value[0] || null : value || null;
}

function noteArray(notes) {
  if (Array.isArray(notes)) return notes;
  return notes ? [{ at: new Date().toISOString(), kind: 'legacy_processing_note', message: String(notes) }] : [];
}

function isRelationshipField(field) {
  return ['member_dropdown', 'organisation_dropdown', 'organization_dropdown', 'organisation_group_dropdown', 'organization_group_dropdown', 'relationship_dropdown', 'custom_object_relationship'].includes(field?.type);
}

function fieldRecordDescriptor(field) {
  if (['organisation_dropdown', 'organization_dropdown'].includes(field?.type)) {
    return { kind: 'organization', customObjectId: null };
  }
  if (['organisation_group_dropdown', 'organization_group_dropdown'].includes(field?.type)) {
    return { kind: 'organization_group', customObjectId: null };
  }
  if (field?.type === 'member_dropdown') return { kind: 'member', customObjectId: null };
  if (['relationship_dropdown', 'custom_object_relationship'].includes(field?.type)) {
    if (isDistinctRowSource(field)
        || (field.option_source !== undefined && !isCustomObjectRowSource(field))) return null;
    const sourceObjectId = isCustomObjectRowSource(field)
      ? field.option_source.custom_object_id : null;
    return {
      kind: field.related_kind || 'custom_object',
      customObjectId: sourceObjectId
        || field.related_custom_object_id || field.custom_object_id || null,
    };
  }
  return null;
}

function primaryPipelineFor(pipelines) {
  if (!Array.isArray(pipelines) || pipelines.length === 0) return null;
  return pipelines.find(pipeline => pipeline?.isPrimary || pipeline?.is_primary) || pipelines[0];
}

function primaryPipelineEndpointKinds(contract, form = null) {
  const kinds = new Set(contract.actions.flatMap(action => {
    const relationshipKinds = isRelationshipAction(action)
      ? Object.values(relationshipEndpoints(action))
        .filter(endpoint => endpointInput(endpoint).type === 'primary_pipeline_output')
        .map(endpoint => endpointDescriptor(endpoint).kind)
      : [];
    const labelKinds = actionMappings(action)
      .filter(isResolvedRecordLabelsMapping)
      .flatMap(resolvedRecordLabelSources)
      .filter(input => input.type === 'primary_pipeline_output')
      .map(input => input.kind);
    return [...relationshipKinds, ...labelKinds];
  }));
  // Organisation Group actions are evaluated after the configured primary
  // entity plans. This implicit ordering is deliberately narrow: infer a
  // wait only for primary pipelines that actually exist in the persisted
  // form, rather than inventing a dependency for a missing entity plan.
  if (contract.actions.some(action =>
    entityName(action) === 'organization_group'
    && action?.source?.scope === 'top_level'
    && ['create', 'upsert'].includes(operationName(action)))) {
    if (primaryPipelineFor(form?.entity_pipelines?.members)) kinds.add('member');
    if (primaryPipelineFor(form?.entity_pipelines?.organisations)) kinds.add('organization');
  }
  return kinds;
}

function assertPrimaryPipelineEndpointsConfigured(contract, form) {
  const required = primaryPipelineEndpointKinds(contract, form);
  const missing = [...required].filter(kind => {
    const pipelines = kind === 'member'
      ? form?.entity_pipelines?.members
      : form?.entity_pipelines?.organisations;
    return !primaryPipelineFor(pipelines);
  });
  if (missing.length) {
    throw new StructuredActionContractError(
      `Primary pipeline outputs require configured primary pipelines: ${missing.join(', ')}`,
    );
  }
  return required;
}

function pipelineRelatedRecords(pipeline) {
  return Array.isArray(pipeline?.related_records) ? pipeline.related_records : [];
}

function relatedRecordResolverAction(kind, link, field) {
  const descriptor = fieldRecordDescriptor(field);
  return {
    // This is intentionally a synthetic structured action, not persisted form
    // structured_actions. It allows Related Records to use the same target
    // validation and write adapters while keeping its creation settings on the
    // relationship link where the builder stores them.
    id: `primary-related:${kind}:${link.id}`,
    source: { scope: 'top_level' },
    target: {
      kind: descriptor?.kind,
      ...(descriptor?.kind === 'custom_object'
        ? { custom_object_id: descriptor.customObjectId }
        : {}),
    },
    // Related Records can be backed by the builder's multiple-selection
    // Relationship Dropdown. Match the saved picker cardinality so contract
    // validation and Not-listed invocation semantics stay aligned.
    operation: isRelationshipMultiSelect(field)
      ? RESOLVE_RECORD_REFERENCES_OPERATION
      : 'resolve_record_reference',
    record_reference_field_id: link.source_field_id,
    not_listed_policy: relatedRecordNotListedPolicy(link),
    not_listed_operation: link.not_listed_operation,
    uniqueness_field: link.uniqueness_field,
    identity_mapping: link.identity_mapping,
    companion_mappings: link.companion_mappings,
  };
}

export function validatePrimaryPipelineRelatedRecordsContract(form) {
  const errors = [];
  const fields = Array.isArray(form?.fields) ? form.fields : [];
  const definitions = [
    ['member', primaryPipelineFor(form?.entity_pipelines?.members)],
    ['organization', primaryPipelineFor(form?.entity_pipelines?.organisations)],
  ];
  for (const [kind, pipeline] of definitions) {
    const ids = new Set();
    for (const [index, link] of pipelineRelatedRecords(pipeline).entries()) {
      const prefix = `${kind}.related_records[${index}]`;
      if (!link?.id || ids.has(String(link.id))) errors.push(`${prefix}.id is required and must be unique`);
      else ids.add(String(link.id));
      if (!link?.relationship_definition_id) errors.push(`${prefix}.relationship_definition_id is required`);
      const field = fields.find(candidate => String(candidate?.id) === String(link?.source_field_id));
      if (!field || field.type !== 'relationship_dropdown' || !fieldRecordDescriptor(field)) {
        errors.push(`${prefix}.source_field_id must identify a submitted Relationship Dropdown field`);
        continue;
      }
      if (!NOT_LISTED_POLICIES.has(relatedRecordNotListedPolicy(link))) {
        errors.push(`${prefix}.not_listed_policy must be include or skip`);
        continue;
      }
      if (relatedRecordNotListedPolicy(link) === 'include') {
        // The link itself owns resolver configuration. Do not accept the
        // obsolete nested creation object: a saved link must be inspectable
        // and executable without lossy shape translation.
        if (!link?.identity_mapping
          || link.identity_mapping.source_type !== 'not_listed_text'
          || String(link.identity_mapping.source_field_id) !== String(link.source_field_id)) {
          errors.push(`${prefix}.identity_mapping must explicitly map this field's Not listed text`);
          continue;
        }
        if (!Array.isArray(link.companion_mappings)) {
          errors.push(`${prefix}.companion_mappings must be an array when not_listed_policy is include`);
          continue;
        }
        try {
          validateStructuredActionsContract({
            version: STRUCTURED_ACTIONS_VERSION,
            actions: [relatedRecordResolverAction(kind, link, field)],
          }, fields);
        } catch (error) {
          for (const detail of error.details || [error.message]) {
            errors.push(`${prefix}.${String(detail).replace(/^actions\[0\]\.?/, '')}`);
          }
        }
      }
    }
  }
  if (errors.length) {
    throw new StructuredActionContractError('Invalid primary pipeline Related Records configuration', errors);
  }
  return definitions.filter(([, pipeline]) => pipelineRelatedRecords(pipeline).length > 0);
}

async function resolvePrimaryPipelineRelatedNotListedRecord({
  db,
  tenantId,
  kind,
  link,
  field,
  form,
  submission,
  preferenceFields,
  authorization,
}) {
  const action = relatedRecordResolverAction(kind, link, field);
  if (authorization?.allowPersistedRecordReferenceWrites !== true) {
    throw new StructuredActionAuthorizationError(
      'Creating a Related Records target from a Not-listed reference requires trusted persisted processing',
    );
  }
  const answers = submission?.submission_data || {};
  const invocation = {
    action,
    values: answers,
    rootValues: answers,
    formFields: form?.fields || [],
    invocationKey: `${action.id}:not-listed`,
    primaryRecords: {},
    contractActions: [action],
    // The Related Records processor links listed selections itself and calls
    // this resolver only for its one Other item. Multi-reference structured
    // actions therefore need the same item-local sentinel expanded by
    // expandRecordReferenceItems, without reprocessing listed IDs.
    ...(isMultiRecordReferenceAction(action) ? {
      recordReferenceItemValue: FORM_NOT_LISTED_VALUE,
      recordReferenceItemIdentity: 'not-listed',
    } : {}),
  };
  // This is intentionally before the durable ledger claim. Otherwise an
  // invalid current required-field configuration could reserve a creation
  // identity and leave a retryable row despite no permissible target write.
  assertRequiredRelatedRecordPreferenceValues({
    action,
    entity: entityName(action),
    payload: mappedPayload(invocation, entityName(action), preferenceFields),
    preferenceFields,
  });
  const fingerprint = createHash('sha256').update(JSON.stringify({
    version: STRUCTURED_ACTIONS_VERSION,
    action,
    values: invocationFingerprintValues(invocation),
  })).digest('hex');
  const rowIdentity = 'not-listed';
  let claimedRecordId = null;
  let claimToken = null;
  if (typeof db.rpc === 'function') {
    const { data: rawClaim, error: claimError } = await db.rpc('claim_form_structured_action', {
      p_tenant_id: tenantId,
      p_submission_id: submission?.id,
      p_action_id: action.id,
      p_row_identity: rowIdentity,
      p_fingerprint: fingerprint,
    });
    if (claimError) throw claimError;
    const claim = Array.isArray(rawClaim) ? rawClaim[0] : rawClaim;
    claimedRecordId = claim?.record_id || null;
    claimToken = claim?.claim_token || null;
    if (claim?.status === 'completed') {
      if (!claimedRecordId) {
        throw new StructuredActionContractError('Completed Related Records resolver has no target record');
      }
      await recordReferenceTargetAdapter(action).validateSelected({
        db, tenantId, action, recordId: claimedRecordId,
      });
      return {
        status: 'already_completed',
        record_id: claimedRecordId,
        entity_type: entityName(action),
        record_reference: canonicalRecordReference(action, claimedRecordId),
      };
    }
    if (claim && claim.claimed === false) {
      return {
        status: 'already_running',
        reason: 'related_record_resolver_running',
        retryable: true,
      };
    }
  }
  let outcome;
  try {
    outcome = await executeInvocation(
      db,
      tenantId,
      invocation,
      preferenceFields,
      claimedRecordId,
      null,
      authorization,
    );
    if (outcome.status !== 'completed') {
      throw new StructuredActionContractError('Related Records resolver did not create a target record');
    }
  } catch (error) {
    if (typeof db.rpc === 'function' && claimToken) {
      const { error: finalizeError } = await db.rpc('finalize_form_structured_action', {
        p_tenant_id: tenantId,
        p_submission_id: submission?.id,
        p_action_id: action.id,
        p_row_identity: rowIdentity,
        p_status: 'failed',
        p_record_id: null,
        p_outcome: { status: 'failed', error: error.message || String(error) },
        p_claim_token: claimToken,
      });
      if (finalizeError) throw finalizeError;
    }
    throw error;
  }
  if (typeof db.rpc === 'function' && claimToken) {
    const { error: finalizeError } = await db.rpc('finalize_form_structured_action', {
      p_tenant_id: tenantId,
      p_submission_id: submission?.id,
      p_action_id: action.id,
      p_row_identity: rowIdentity,
      p_status: 'completed',
      p_record_id: outcome.record_id,
      p_outcome: outcome,
      p_claim_token: claimToken,
    });
    if (finalizeError) throw finalizeError;
  }
  return outcome;
}

export async function processPrimaryPipelineRelatedRecords({
  db,
  tenantId,
  form,
  submission,
  memberId = null,
  organizationId = null,
  serverCreatedOrganizations,
  authorization = {},
}) {
  let configured;
  try {
    configured = validatePrimaryPipelineRelatedRecordsContract(form);
  } catch (error) {
    return {
      success: false,
      partial: false,
      outcomes: [{
        status: 'failed',
        // Keep individual contract details visible to processing callers. The
        // generic heading alone is not actionable for a persisted form an
        // administrator must repair.
        error: [error.message || String(error), ...(error.details || [])].join(': '),
        details: error.details || [],
        reason: 'invalid_configuration',
      }],
      linked_count: 0,
      skipped_count: 0,
      failed_count: 1,
    };
  }
  if (configured.length === 0) return null;
  // Rules must see the respondent's original Not-listed choice. Resolve the
  // server-created identity only at the relationship reference boundary.
  const answers = submission?.submission_data || {};
  const fields = Array.isArray(form?.fields) ? form.fields : [];
  const outcomes = [];
  let visibilityOptions;
  let hidden;
  try {
    visibilityOptions = rulesUseLmicOperators(form?.visibility_rules)
      ? { lmicCodes: await loadTenantLmicCodes(db, tenantId) }
      : {};
    hidden = await computeAuthoritativeHiddenFieldIds({
      db,
      tenantId,
      form,
      formValues: answers,
      visibilityOptions,
    });
  } catch (error) {
    return {
      success: false,
      partial: false,
      outcomes: [{ status: 'failed', error: error.message || String(error), reason: 'visibility_resolution_failed' }],
      linked_count: 0,
      skipped_count: 0,
      failed_count: 1,
    };
  }
  const resolverAnswers = visibleSubmissionValues(
    effectiveRepeatableRowSubmissionData(form, answers, { hiddenFieldIds: hidden }),
    hidden,
  );
  const resolverSubmission = {
    ...submission,
    submission_data: resolverAnswers,
  };
  try {
    await createFormRelationshipService({ db, tenantId }).validateSubmission({
      form,
      submissionData: answers,
      hiddenFieldIds: hidden,
      visibilityOptions,
      serverCreatedOrganizations,
    });
  } catch (error) {
    return {
      success: false,
      partial: false,
      outcomes: [{ status: 'failed', error: error.message || String(error), reason: 'submitted_relationship_invalid' }],
      linked_count: 0,
      skipped_count: 0,
      failed_count: 1,
    };
  }
  const includeResolvers = configured.flatMap(([kind, pipeline]) =>
    pipelineRelatedRecords(pipeline)
      .filter(link => relatedRecordNotListedPolicy(link) === 'include')
      .map(link => {
        const field = fields.find(candidate => String(candidate?.id) === String(link.source_field_id));
        return relatedRecordResolverAction(kind, link, field);
      }));
  let resolverPreferenceFields = null;
  if (includeResolvers.length) {
    try {
      resolverPreferenceFields = await loadPreferenceFields(db, tenantId);
      validateRuntimeMappingCompatibility(
        { version: STRUCTURED_ACTIONS_VERSION, actions: includeResolvers },
        fields,
        resolverPreferenceFields,
      );
    } catch (error) {
      return {
        success: false,
        partial: false,
        outcomes: [{
          status: 'failed',
          error: error.message || String(error),
          details: error.details || [],
          reason: 'invalid_not_listed_creation_configuration',
        }],
        linked_count: 0,
        skipped_count: 0,
        failed_count: 1,
      };
    }
  }
  for (const [kind, pipeline] of configured) {
    const primaryId = kind === 'member' ? memberId : organizationId;
    for (const link of pipelineRelatedRecords(pipeline)) {
      const base = {
        id: link.id,
        entity_type: kind,
        source_field_id: link.source_field_id,
        relationship_definition_id: link.relationship_definition_id,
      };
      if (!primaryId) {
        outcomes.push({ ...base, status: 'skipped', reason: 'primary_record_unavailable' });
        continue;
      }
      const field = (form.fields || []).find(candidate => String(candidate?.id) === String(link.source_field_id));
      const relatedDescriptor = fieldRecordDescriptor(field);
      if (hidden.has(String(link.source_field_id))) {
        outcomes.push({ ...base, status: 'skipped', reason: 'source_field_hidden' });
        continue;
      }
      const selected = resolverAnswers?.[link.source_field_id];
      const selectedValues = [...new Set(
        (Array.isArray(selected) ? selected : [selected]).filter(Boolean),
      )];
      const selectedIds = selectedValues.filter(value => !isFormNotListedValue(value));
      const includesNotListed = selectedValues.some(isFormNotListedValue);
      if (selectedValues.length === 0) {
        outcomes.push({ ...base, status: 'skipped', reason: 'relationship_selection_missing' });
        continue;
      }
      try {
        const { data: definition, error: definitionError } = await db
          .from('custom_object_relationship_definition').select('*')
          .eq('tenant_id', tenantId).eq('id', link.relationship_definition_id)
          .eq('status', 'active').maybeSingle();
        if (definitionError) throw definitionError;
        const primarySide = ['source', 'target'].find(side =>
          definition?.[`${side}_kind`] === kind && definition?.[`${side}_custom_object_id`] == null);
        const relatedSide = primarySide === 'source' ? 'target' : primarySide === 'target' ? 'source' : null;
        const compatible = definition && relatedSide
          && definition[`${relatedSide}_kind`] === relatedDescriptor?.kind
          && String(definition[`${relatedSide}_custom_object_id`] || '')
            === String(relatedDescriptor?.customObjectId || '');
        if (!compatible) throw new StructuredActionContractError('Related Records relationship is inactive, cross-workspace, or incompatible');
        if (includesNotListed) {
          if (relatedRecordNotListedPolicy(link) === 'skip') {
            outcomes.push({
              ...base,
              status: 'skipped',
              reason: 'not_listed_policy_skip',
              intentional: true,
            });
          } else {
            try {
              const resolved = await resolvePrimaryPipelineRelatedNotListedRecord({
                db,
                tenantId,
                kind,
                link,
                field,
                form,
                submission: resolverSubmission,
                preferenceFields: resolverPreferenceFields,
                authorization,
              });
              if (resolved.status === 'already_running') {
                outcomes.push({
                  ...base,
                  status: 'skipped',
                  reason: resolved.reason,
                  retryable: true,
                });
              } else if (resolved.record_id) {
                selectedIds.push(resolved.record_id);
              }
            } catch (error) {
              outcomes.push({
                ...base,
                status: 'failed',
                reason: 'not_listed_record_resolution_failed',
                error: error.message || String(error),
              });
            }
          }
        }
        for (const selectedId of selectedIds) {
          let endpointQuery = db.from(TABLES[relatedDescriptor.kind]).select('id')
            .eq('tenant_id', tenantId).eq('id', selectedId);
          if (relatedDescriptor.kind === 'custom_object') {
            endpointQuery = endpointQuery.eq('custom_object_id', relatedDescriptor.customObjectId).is('archived_at', null);
          }
          const { data: endpoint, error: endpointError } = await endpointQuery.maybeSingle();
          if (endpointError || !endpoint) throw new StructuredActionContractError('Submitted related record is unavailable');
          const sourceId = primarySide === 'source' ? primaryId : selectedId;
          const targetId = primarySide === 'target' ? primaryId : selectedId;
          const { data: existing, error: existingError } = await db.from('custom_object_relationship')
            .select('id').eq('tenant_id', tenantId).eq('relationship_definition_id', definition.id)
            .eq('source_record_id', sourceId).eq('target_record_id', targetId)
            .is('archived_at', null).maybeSingle();
          if (existingError) throw existingError;
          const inserted = existing
            ? { created: false, edge: existing }
            : await insertCanonicalRelationshipEdge(
              db, tenantId, definition.id, sourceId, targetId,
            );
          outcomes.push({ ...base, status: inserted.created ? 'linked' : 'already_linked', record_id: selectedId, primary_record_id: primaryId });
        }
      } catch (error) {
        outcomes.push({
          ...base,
          status: 'failed',
          reason: 'relationship_link_failed',
          error: error.message || String(error),
        });
      }
    }
  }
  const failed = outcomes.filter(outcome => outcome.status === 'failed');
  const incomplete = outcomes.filter(outcome => outcome.reason === 'related_record_resolver_running');
  return {
    success: failed.length === 0 && incomplete.length === 0,
    partial: (failed.length > 0 || incomplete.length > 0)
      && outcomes.some(outcome => ['linked', 'already_linked'].includes(outcome.status)),
    outcomes,
    linked_count: outcomes.filter(outcome => outcome.status === 'linked').length,
    skipped_count: outcomes.filter(outcome => ['skipped', 'already_linked'].includes(outcome.status)).length,
    failed_count: failed.length,
    incomplete_count: incomplete.length,
  };
}

function mappingFamily(field) {
  const descriptor = fieldRecordDescriptor(field);
  if (descriptor) return `reference:${descriptor.kind}`;
  const type = String(field?.type || field?.field_type || '').toLowerCase();
  if (type === 'address_lookup') return 'text';
  if (['text', 'textarea', 'url', 'tel', 'phone', 'contact'].includes(type)) return 'text';
  if (type === 'email') return 'email';
  if (['number', 'percentage', 'currency', 'decimal'].includes(type)) return 'number';
  if (['date', 'time'].includes(type)) return type;
  if (type === 'boolean') return 'boolean';
  if (['checkbox', 'checkboxes', 'list', 'multiselect', 'countries', 'category_multiselect'].includes(type)) return 'list';
  return 'choice';
}

function compatibleFamilies(sourceFamily, targetFamily) {
  if (sourceFamily.startsWith('reference:') || targetFamily.startsWith('reference:')) {
    return sourceFamily === targetFamily;
  }
  if (targetFamily === 'text' || targetFamily === 'choice') {
    return ['text', 'email', 'choice'].includes(sourceFamily);
  }
  return sourceFamily === targetFamily;
}

function validateRuntimeMappingCompatibility(contract, formFields, preferenceFields) {
  for (const action of contract.actions) {
    if (isRelationshipAction(action)) continue;
    const sourceFields = sourceFieldsFor(action, formFields);
    for (const mapping of actionMappings(action)) {
      if (!mapping.source_field_id) continue;
      const source = sourceFields.find(field => String(field.id) === String(mapping.source_field_id));
      let targetFamily;
      if ((mapping.target_type || 'core') === 'core') {
        targetFamily = CORE_FIELD_TYPES[entityName(action)]?.[targetField(mapping)];
      } else {
        const preference = preferenceFields.get(String(targetField(mapping)));
        targetFamily = preference ? mappingFamily(preference) : null;
      }
      const identityMapping = isRecordReferenceAction(action)
        && action.identity_mapping
        && String(mapping.id) === String(action.identity_mapping.id)
        && mapping.source_type === 'not_listed_text';
      let compatibleIdentity = false;
      if (identityMapping) {
        if ((mapping.target_type || 'core') === 'custom') {
          const preference = preferenceFields.get(String(targetField(mapping)));
          compatibleIdentity = Boolean(preference)
            && RECORD_REFERENCE_CUSTOM_IDENTITY_TYPES.has(
              String(preference.field_type || preference.type || '').toLowerCase(),
            );
        } else {
          compatibleIdentity = RECORD_REFERENCE_CORE_IDENTITY_FAMILIES.has(targetFamily);
        }
        if ((mapping.target_type || 'core') === 'core') {
          compatibleIdentity = compatibleIdentity
            && CORE_COLUMNS[entityName(action)]?.has(targetField(mapping));
        }
      }
      const sourceFamily = mapping.source_type === 'not_listed_text'
        ? 'text'
        : mappingFamily(source);
      if (!source || !targetFamily
        || (identityMapping ? !compatibleIdentity : !compatibleFamilies(sourceFamily, targetFamily))) {
        throw new StructuredActionContractError(
          `Action ${action.id} contains an incompatible mapping for ${targetField(mapping)}`,
        );
      }
    }
    const effectiveOperation = isRecordReferenceAction(action)
      ? notListedOperation(action)
      : action.operation;
    if (effectiveOperation === 'upsert' && entityName(action) === 'custom_object') {
      const uniqueField = preferenceFields.get(String(action.uniqueness_field));
      const ownsUniqueField = uniqueField
        && uniqueField.is_active !== false
        && uniqueField.entity_scope === 'custom_object'
        && String(uniqueField.custom_object_id) === String(actionObjectId(action));
      if (!ownsUniqueField || !RECORD_REFERENCE_CUSTOM_IDENTITY_TYPES.has(String(uniqueField.field_type || uniqueField.type || '').toLowerCase())) {
        throw new StructuredActionContractError(`Action ${action.id} uses an ineligible Custom Object uniqueness field`);
      }
    }
  }
}

/**
 * PostgreSQL date columns accept full YYYY-MM-DD values only. Do not let a
 * repeatable month/year answer reach a custom date field: depending on the
 * destination adapter, it would either be rejected with an opaque database
 * error or be interpreted as a different calendar value. Text destinations
 * intentionally retain the submitted partial answer verbatim.
 */
function assertDateMappingPreservesPrecision({ source, target, value }) {
  if (source?.type !== 'date' || String(target?.field_type || target?.type || '').toLowerCase() !== 'date') {
    return;
  }
  if (typeof value !== 'string' || value.trim() === '') return;
  // Detect the persisted value's precision, not today's author setting.
  const precision = /^\d{4}-\d{2}$/.test(value) ? 'month' : /^\d{4}$/.test(value) ? 'year' : null;
  if (precision) {
    throw new StructuredActionContractError(
      `Partial ${precision} date answer cannot be mapped to full-date destination ${target.id || target.field_key || 'field'}`,
    );
  }
}

async function validateDirectSelectors(
  db,
  tenantId,
  form,
  submissionData,
  visibilityOptions = {},
  authoritativeHiddenFieldIds = null,
) {
  const hidden = authoritativeHiddenFieldIds instanceof Set
    ? authoritativeHiddenFieldIds
    : await computeAuthoritativeHiddenFieldIds({
      db,
      tenantId,
      form,
      formValues: submissionData,
      visibilityOptions,
    });
  const relationshipService = createFormRelationshipService({ db, tenantId });
  // Structured actions are another submission side-effect path, so repeatable
  // answers must pass the same structural and dynamic validation as ordinary,
  // paid, manual and amendment submissions. Run this before iterating rows:
  // malformed non-array answers must be rejected rather than throwing from
  // `.entries()`, and hidden containers/children retain the central validator's
  // established treatment.
  const structuralSubmissionData = { ...(submissionData || {}) };
  for (const container of form.fields || []) {
    if (!isRepeatableRowField(container)) continue;
    const key = Object.prototype.hasOwnProperty.call(structuralSubmissionData, container.id)
      ? container.id : container.name;
    const rows = key != null ? structuralSubmissionData[key] : undefined;
    if (!Array.isArray(rows)) continue;
    // Structured-action processing has always treated persisted soft-deleted
    // rows as tombstones. Exclude those rows from answer validation rather than
    // weakening the shared repeatable schema to accept action-only metadata.
    structuralSubmissionData[key] = rows.filter(row => !(
      row && typeof row === 'object' && !Array.isArray(row)
      && (row._deleted === true || row.deleted === true || row.active === false)
    ));
  }
  await validateRepeatableRowSubmission({
    db,
    tenantId,
    form,
    submissionData: structuralSubmissionData,
    relationshipService,
    visibilityOptions,
    hiddenFieldIds: hidden,
  });
  const effectiveSubmissionData = effectiveRepeatableRowSubmissionData(
    form,
    submissionData || {},
    { hiddenFieldIds: hidden },
  );
  const checks = [];
  const inspect = (field, value, context) => {
    if (!field || hidden.has(field.id) || value == null || value === '') return;
    if (isRelationshipField(field)) checks.push({ field, value, context });
  };
  for (const field of form.fields || []) {
    if (['repeatable_row', 'repeatable_rows'].includes(field?.type)) {
      if (hidden.has(field.id)) continue;
      const rawRows = submissionData?.[field.id] || [];
      const effectiveRows = effectiveSubmissionData?.[field.id] || [];
      for (const [rowIndex, rawRow] of rawRows.entries()) {
        const rowHidden = getRepeatableRowHiddenChildIds(field, rawRow, { hiddenFieldIds: hidden });
        const row = effectiveRows[rowIndex];
        for (const child of repeatableRowChildren(field)) {
          if (!rowHidden.has(String(child?.id))) {
            inspect(child, row?.[child.id], `${field.id}[${rowIndex}].${child.id}`);
          }
        }
      }
    } else inspect(field, effectiveSubmissionData?.[field.id], field.id);
  }
  const tableFor = field => {
    if (field.type === 'member_dropdown') return ['member', null];
    if (['organisation_dropdown', 'organization_dropdown'].includes(field.type)) return ['organization', null];
    if (['organisation_group_dropdown', 'organization_group_dropdown'].includes(field.type)) return ['organization_group', null];
    const objectId = isCustomObjectRowSource(field) && !isDistinctRowSource(field)
      ? field.option_source.custom_object_id
      : field.related_custom_object_id || field.custom_object_id;
    return objectId ? ['custom_object_record', objectId] : [null, null];
  };
  for (const { field, value, context } of checks) {
    const values = Array.isArray(value) ? value : [value];
    const [table, objectId] = tableFor(field);
    if (!table) continue; // The relationship service below validates chained relationship selectors.
    for (const id of values.filter(id => id && !isFormNotListedValue(id))) {
      let query = db.from(table).select('id').eq('tenant_id', tenantId).eq('id', id);
      if (objectId) query = query.eq('custom_object_id', objectId).is('archived_at', null);
      const { data, error } = await query.maybeSingle();
      if (error || !data) throw new StructuredActionContractError(`Invalid relationship selector at ${context}`);
    }
  }
  await relationshipService.validateSubmission({
    form,
    submissionData: effectiveSubmissionData,
    hiddenFieldIds: hidden,
    visibilityOptions,
  });
  for (const container of form.fields || []) {
    if (!['repeatable_row', 'repeatable_rows'].includes(container?.type)
      || hidden.has(String(container.id))) continue;
    const children = repeatableRowChildren(container);
    const rawRows = submissionData?.[container.id] || [];
    const effectiveRows = effectiveSubmissionData?.[container.id] || [];
    for (const [rowIndex, rawRow] of rawRows.entries()) {
      const row = effectiveRows[rowIndex];
      const rowHidden = getRepeatableRowHiddenChildIds(container, rawRow, {
        hiddenFieldIds: hidden,
      });
      const visibleChildren = children.filter(child => !rowHidden.has(String(child?.id)));
      if (!rawRow || typeof rawRow !== 'object' || rawRow._deleted === true
        || rawRow.deleted === true || rawRow.active === false
        || isRepeatableRowEmpty(row, visibleChildren)) continue;
      await relationshipService.validateSubmission({
        // Rule resolution needs the full raw row and all child definitions:
        // a hidden source can reveal this visible target. The row-local hidden
        // set prevents the service from validating/acting on hidden targets.
        form: { ...form, fields: children },
        submissionData: rawRow,
        rootForm: form,
        rootSubmissionData: submissionData,
        containerFieldId: container.id,
        hiddenFieldIds: rowHidden,
        visibilityOptions,
      });
    }
  }
}

async function loadPreferenceFields(db, tenantId) {
  const { data, error } = await db.from('preference_field').select('*').eq('tenant_id', tenantId).eq('is_active', true);
  if (error) throw error;
  return new Map((data || []).map(field => [String(field.id), field]));
}

export function mappedPayload(invocation, entity, preferenceFields) {
  const core = {};
  const custom = {};
  const clearCustom = new Set();
  const match = [];
  const mappings = coalesceExplicitFallbackMappings(
    actionMappings(invocation.action),
    invocation.values,
  );
  for (const mapping of mappings) {
    let value = sourceValue(mapping, invocation.values, invocation.resolvedMappingValues);
    if (value === undefined) continue;
    const targetType = mapping.target_type || (entity === 'custom_object' ? 'custom' : 'core');
    if (entity === 'member' && targetType === 'core'
      && targetField(mapping) === 'organization_group_id') {
      if (value === '__clear__') {
        throw new StructuredActionContractError(
          'A member Organisation Group assignment cannot be explicitly cleared by a structured action',
        );
      }
      if (value == null || value === ''
        || (Array.isArray(value) && value.length === 0)) {
        // An optional group picker is a no-op when it is unanswered or hidden.
        // In particular, do not turn a hidden/empty source into a NULL update
        // that would discard an existing direct assignment.
        continue;
      }
      if (Array.isArray(value)) {
        if (value.length !== 1) {
          throw new StructuredActionContractError(
            'A member Organisation Group assignment must select exactly one group',
          );
        }
        [value] = value;
      }
    }
    if (targetType === 'custom') {
      const mappedTarget = targetField(mapping);
      const field = preferenceFields.get(String(mappedTarget));
      const source = sourceFieldsFor(invocation.action, invocation.formFields || []).find(candidate =>
        String(candidate?.id) === String(mapping.source_field_id));
      assertDateMappingPreservesPrecision({
        source,
        target: field,
        value,
      });
      const key = entity === 'custom_object'
        ? (field?.field_key || field?.name || mappedTarget)
        : mappedTarget;
      if (value === '__clear__') {
        clearCustom.add(key);
        delete custom[key];
      } else {
        custom[key] = value;
      }
    } else {
      // A file answer remains intact in the submission and in file-capable
      // custom fields. Only URL-typed core destinations take its URL.
      const destination = targetField(mapping);
      if (['logo_url', 'website_url'].includes(destination) && value !== '__clear__') {
        let file = value;
        if (typeof file === 'string' && file.trim().startsWith('{')) {
          try { file = JSON.parse(file); } catch { /* Preserve non-file strings. */ }
        }
        if (file && typeof file === 'object' && !Array.isArray(file)
            && typeof file.file_url === 'string') value = file.file_url;
      }
      core[destination] = value === '__clear__' ? null : value;
    }
    if (mapping.is_match === true || mapping.match === true
      || invocation.action.uniqueness_field === targetField(mapping)
      || (invocation.action.match_by || []).includes(targetField(mapping))) {
      const matchField = targetType === 'custom' && entity === 'custom_object'
        ? (preferenceFields.get(String(targetField(mapping)))?.field_key
          || preferenceFields.get(String(targetField(mapping)))?.name
          || targetField(mapping))
        : targetField(mapping);
      match.push({
        targetType,
        field: matchField,
        targetFieldId: targetField(mapping),
        value: value === '__clear__' ? null : value,
      });
    }
  }
  if (match.length === 0) {
    const fallback = entity === 'member' ? 'email' : entity === 'custom_object' ? null : 'name';
    if (fallback && core[fallback] != null && core[fallback] !== '') match.push({ targetType: 'core', field: fallback, value: core[fallback] });
  }
  const uniquenessMappings = actionMappings(invocation.action).filter(mapping =>
    targetField(mapping) === invocation.action.uniqueness_field);
  if (invocation.action.operation === 'upsert'
    && uniquenessMappings.some(isExplicitFallbackMapping)
    && !match.some(item => item.targetFieldId === invocation.action.uniqueness_field
      && item.value !== undefined
      && item.value !== null
      && item.value !== ''
      && !(Array.isArray(item.value) && item.value.length === 0))) {
    throw new StructuredActionContractError('Upsert fallback uniqueness field has no visible, non-empty value');
  }
  if (entity === 'organization') {
    const nameError = organizationNameError(core);
    if (nameError) throw new StructuredActionContractError(nameError);
  }
  return { core, custom, clearCustom, match };
}

function isMissingRequiredPreferenceValue(value) {
  return value == null
    || value === ''
    || (typeof value === 'string' && value.trim() === '')
    || (Array.isArray(value) && value.length === 0);
}

// Related Records creation is configured independently of the ordinary
// primary-pipeline mappings. Re-read current active field metadata at the
// execution boundary so an administrator cannot create a new Member or
// Organisation missing a field made required after the form was saved.
function assertRequiredRelatedRecordPreferenceValues({
  action,
  entity,
  payload,
  preferenceFields,
}) {
  if (!['member', 'organization'].includes(entity)) return;
  const missing = [...preferenceFields.values()]
    .filter(field => field?.entity_scope === entity
      && field?.is_active !== false
      && !field?.archived_at
      && (field?.is_required === true || field?.required === true))
    .filter(field => isMissingRequiredPreferenceValue(payload.custom?.[String(field.id)]));
  if (missing.length) {
    throw new StructuredActionContractError(
      `Related Records resolver ${action.id} is missing active required ${entity} field mappings or values`,
      missing.map(field => String(field.label || field.name || field.id)),
    );
  }
}

async function findExisting(db, tenantId, entity, action, payload) {
  const explicitId = action.record_id || action.target_record_id || payload.core.id;
  let query = db.from(TABLES[entity]).select('*').eq('tenant_id', tenantId);
  if (entity === 'custom_object') query = query.eq('custom_object_id', actionObjectId(action)).is('archived_at', null);
  if (explicitId) return (await query.eq('id', explicitId).maybeSingle()).data || null;
  if (!payload.match.length) return null;
  for (const criterion of payload.match) {
    if (criterion.value == null || criterion.value === '') return null;
    if (entity === 'custom_object' || criterion.targetType === 'custom') {
      if (entity !== 'custom_object') return null;
      const field = criterion.field;
      query = query.contains('data', { [field]: criterion.value });
    } else if (criterion.field === 'email' || criterion.field === 'name') {
      query = query.ilike(criterion.field, String(criterion.value).replace(/[%_]/g, '\\$&'));
    } else {
      query = query.eq(criterion.field, criterion.value);
    }
  }
  const { data, error } = await query.limit(2);
  if (error) throw error;
  if ((data || []).length > 1) throw new StructuredActionContractError(`Upsert identity is ambiguous for action ${action.id}`);
  return data?.[0] || null;
}

async function writePreferences(db, tenantId, entity, recordId, values, preferenceFields, clearFields = new Set()) {
  const target = PREF_TABLES[entity];
  if (!target) return;
  const [table, parentColumn] = target;
  for (const fieldId of clearFields) {
    const field = preferenceFields.get(String(fieldId));
    if (!field || field.entity_scope !== entity || String(field.tenant_id) !== String(tenantId)) {
      throw new StructuredActionContractError(`Custom field ${fieldId} is not active for ${entity}`);
    }
    const { error } = await db.from(table).delete().eq(parentColumn, recordId).eq('field_id', fieldId);
    if (error) throw error;
  }
  for (const [fieldId, value] of Object.entries(values)) {
    const field = preferenceFields.get(String(fieldId));
    if (!field || field.entity_scope !== entity || String(field.tenant_id) !== String(tenantId)) {
      throw new StructuredActionContractError(`Custom field ${fieldId} is not active for ${entity}`);
    }
    const stored = coercePreferenceValueForStorage(value, field);
    if (stored === undefined) continue;
    const { data: existing, error: lookupError } = await db.from(table).select('id').eq(parentColumn, recordId).eq('field_id', fieldId).limit(1);
    if (lookupError) throw lookupError;
    if (existing?.[0]) {
      const { error } = await db.from(table).update({ value: stored }).eq('id', existing[0].id);
      if (error) throw error;
    } else {
      const { error } = await db.from(table).insert({ [parentColumn]: recordId, field_id: fieldId, value: stored });
      if (error) throw error;
    }
  }
}

function relationshipLinkContext(invocation, definition) {
  if (!definition || invocation.action.operation === 'update_selected') return;
  const parentId = invocation.values?.[invocation.action.relationship_parent_field_id];
  if (!parentId) throw new StructuredActionContractError('A relationship parent selection is required');
  const entity = entityName(invocation.action);
  const objectId = actionObjectId(invocation.action);
  const endpoint = side => ({
    kind: definition[`${side}_kind`],
    customObjectId: definition[`${side}_custom_object_id`] || null,
  });
  const targetSide = ['source', 'target'].find(side => {
    const candidate = endpoint(side);
    return candidate.kind === entity
      && (entity !== 'custom_object' || String(candidate.customObjectId) === String(objectId));
  });
  if (!targetSide) throw new StructuredActionContractError('Configured relationship does not contain the action target');
  const parentSide = targetSide === 'source' ? 'target' : 'source';
  const parentField = sourceFieldsFor(invocation.action, invocation.formFields || [])
    .find(field => String(field?.id) === String(invocation.action.relationship_parent_field_id));
  const parentDescriptor = fieldRecordDescriptor(parentField);
  const expectedParent = endpoint(parentSide);
  if (!parentDescriptor || parentDescriptor.kind !== expectedParent.kind
    || (expectedParent.kind === 'custom_object'
      && String(parentDescriptor.customObjectId) !== String(expectedParent.customObjectId))) {
    throw new StructuredActionContractError('Relationship parent field is incompatible with the configured relationship');
  }
  return { parentId, parentDescriptor, targetSide };
}

const ACTIVE_RELATIONSHIP_PAIR_UNIQUE = 'custom_object_relationship_active_pair_unique';
const RELATIONSHIP_CARDINALITY_CONSTRAINTS = new Set([
  'custom_object_relationship_source_cardinality',
  'custom_object_relationship_target_cardinality',
]);

function relationshipConstraintText(error) {
  return [
    error?.constraint,
    error?.details,
    error?.message,
    error?.hint,
  ].filter(Boolean).join(' ');
}

function isActiveRelationshipPairDuplicate(error) {
  return error?.code === '23505'
    && relationshipConstraintText(error).includes(ACTIVE_RELATIONSHIP_PAIR_UNIQUE);
}

function isRelationshipCardinalityConflict(error) {
  const constraintText = relationshipConstraintText(error);
  return error?.code === '23505'
    && [...RELATIONSHIP_CARDINALITY_CONSTRAINTS].some(constraint => constraintText.includes(constraint));
}

async function insertCanonicalRelationshipEdge(db, tenantId, definitionId, sourceId, targetId) {
  const { error } = await db.from('custom_object_relationship').insert({
    tenant_id: tenantId,
    relationship_definition_id: definitionId,
    source_record_id: sourceId,
    target_record_id: targetId,
  });
  if (!error) return { created: true, edge: null };
  if (!isActiveRelationshipPairDuplicate(error)) throw error;
  // A duplicate can only be accepted after proving the exact active canonical
  // edge exists. In particular, cardinality-trigger 23505s are not duplicates.
  const { data: edge, error: rereadError } = await db.from('custom_object_relationship')
    .select('id').eq('tenant_id', tenantId).eq('relationship_definition_id', definitionId)
    .eq('source_record_id', sourceId).eq('target_record_id', targetId)
    .is('archived_at', null).maybeSingle();
  if (rereadError) throw rereadError;
  if (!edge) throw error;
  return { created: false, edge };
}

async function ensureRelationshipLink(db, tenantId, invocation, recordId, definition, authorization = {}) {
  const context = relationshipLinkContext(invocation, definition);
  if (!context) return;
  const { parentId, parentDescriptor, targetSide } = context;
  assertStructuredRelationshipParentAuthorized({ parentDescriptor, parentId, authorization });
  const sourceId = targetSide === 'source' ? recordId : parentId;
  const targetId = targetSide === 'target' ? recordId : parentId;
  const { data: existing, error: lookupError } = await db.from('custom_object_relationship')
    .select('id').eq('tenant_id', tenantId).eq('relationship_definition_id', definition.id)
    .eq('source_record_id', sourceId).eq('target_record_id', targetId)
    .is('archived_at', null).maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) return;
  await insertCanonicalRelationshipEdge(db, tenantId, definition.id, sourceId, targetId);
}

function relationshipOutputKey(actionId, invocation) {
  return `${actionId}:${invocation.rowId ? `row:${invocation.rowId}` : 'top'}`;
}

function appendActionOutput(
  actionOutputs,
  invocation,
  recordId,
  status = 'completed',
  reason = null,
) {
  const key = relationshipOutputKey(invocation.action.id, invocation);
  if (!isMultiRecordReferenceAction(invocation.action)) {
    actionOutputs.set(key, {
      recordId,
      status,
      intentionalSkip: status === 'skipped'
        && ['not_listed_policy_skip', 'source_field_hidden'].includes(reason),
      intentionalSkipReason: reason,
    });
    return;
  }
  const current = actionOutputs.get(key) || {
    recordIds: [],
    recordReferences: [],
    itemStatuses: new Map(),
    intentionallySkippedItems: new Set(),
  };
  current.itemStatuses.set(invocation.recordReferenceItemIdentity, status);
  if (status === 'skipped' && ['not_listed_policy_skip', 'source_field_hidden'].includes(reason)) {
    current.intentionallySkippedItems.add(invocation.recordReferenceItemIdentity);
    current.intentionalSkipReason = reason;
  }
  if (recordId && !current.recordIds.includes(recordId)) {
    current.recordIds.push(recordId);
    current.recordReferences.push(canonicalRecordReference(invocation.action, recordId));
  }
  actionOutputs.set(key, current);
}

function resolvedLabelRecordReference(input, invocation, actionOutputs, primaryRecords) {
  if (input.type === 'primary_pipeline_output') {
    return {
      kind: input.kind,
      customObjectId: null,
      recordId: input.kind === 'member' ? primaryRecords.memberId : primaryRecords.organizationId,
    };
  }
  const dependencyAction = invocation.contractActions?.find(action => String(action.id) === String(input.action_id));
  const dependency = actionOutputs.get(relationshipOutputKey(String(input.action_id), invocation));
  return {
    kind: entityName(dependencyAction),
    customObjectId: actionObjectId(dependencyAction),
    recordId: dependency?.recordId,
  };
}

async function loadCanonicalRecordLabel(db, tenantId, reference) {
  if (!reference?.recordId) throw new StructuredActionContractError('Resolved record label source did not complete with a record');
  if (reference.kind === 'member') {
    const { data, error } = await db.from('member').select('id, first_name, last_name, email')
      .eq('tenant_id', tenantId).eq('id', reference.recordId).maybeSingle();
    if (error) throw error;
    if (!data) throw new StructuredActionContractError('Resolved Member label source is unavailable or cross-workspace');
    return [data.first_name, data.last_name].filter(Boolean).join(' ').trim() || data.email || data.id;
  }
  if (['organization', 'organization_group'].includes(reference.kind)) {
    const { data, error } = await db.from(TABLES[reference.kind]).select('id, name')
      .eq('tenant_id', tenantId).eq('id', reference.recordId).maybeSingle();
    if (error) throw error;
    if (!data) throw new StructuredActionContractError('Resolved record label source is unavailable or cross-workspace');
    return String(data.name || '').trim() || data.id;
  }
  if (reference.kind === 'custom_object') {
    const { data: definition, error: definitionError } = await db.from('custom_object_definition')
      .select('id, primary_display_field_id').eq('tenant_id', tenantId)
      .eq('id', reference.customObjectId).eq('status', 'active').is('archived_at', null).maybeSingle();
    if (definitionError) throw definitionError;
    const { data: field, error: fieldError } = await db.from('preference_field')
      .select('id, custom_object_id, name, label, field_type, options, is_active')
      .eq('tenant_id', tenantId).eq('id', definition?.primary_display_field_id)
      .eq('entity_scope', 'custom_object').eq('is_active', true).maybeSingle();
    if (fieldError) throw fieldError;
    const { data, error } = await db.from('custom_object_record').select('id, data')
      .eq('tenant_id', tenantId).eq('custom_object_id', reference.customObjectId)
      .eq('id', reference.recordId).is('archived_at', null).maybeSingle();
    if (error) throw error;
    if (!definition || !field || String(field.custom_object_id) !== String(definition.id) || !data) {
      throw new StructuredActionContractError('Resolved Custom Object label source is unavailable or cross-workspace');
    }
    const label = resolveCustomObjectDisplayValue({
      objectDefinition: definition,
      record: data,
      fields: [field],
    });
    if (!label || String(label) === String(data.id)) {
      throw new StructuredActionContractError('Resolved Custom Object label source has no canonical display value');
    }
    return String(label).trim();
  }
  throw new StructuredActionContractError('Resolved record label source has an unsupported record type');
}

async function resolveMappingValues(db, tenantId, invocation, actionOutputs, primaryRecords) {
  const values = new Map();
  for (const mapping of actionMappings(invocation.action).filter(isResolvedRecordLabelsMapping)) {
    const labels = [];
    for (const input of resolvedRecordLabelSources(mapping)) {
      labels.push(await loadCanonicalRecordLabel(
        db,
        tenantId,
        resolvedLabelRecordReference(input, invocation, actionOutputs, primaryRecords),
      ));
    }
    const separator = typeof mapping.separator === 'string' && mapping.separator.length <= 10
      ? mapping.separator
      : ' - ';
    values.set(String(mapping.id), labels.map(label => label.trim()).filter(Boolean).join(separator).slice(0, 500));
  }
  return values;
}

async function assertMemberOrganizationGroupAssignment({
  db,
  tenantId,
  payload,
  existingMember = null,
}) {
  if (!Object.hasOwn(payload.core, 'organization_group_id')
    || payload.core.organization_group_id == null
    || payload.core.organization_group_id === '') return;

  const effectiveOrganizationId = Object.hasOwn(payload.core, 'organization_id')
    ? payload.core.organization_id
    : existingMember?.organization_id;
  try {
    const result = await validateMemberOrganizationGroupWrite({
      db,
      tenantId,
      groupId: payload.core.organization_group_id,
      organizationId: effectiveOrganizationId,
      existingMember,
    });
    // A matching Organisation-derived group is valid but is not a direct
    // member assignment. Keep structured actions consistent with the legacy
    // member pipeline and preserve any existing direct value.
    if (!result.shouldWrite) delete payload.core.organization_group_id;
  } catch (error) {
    if (error instanceof MemberOrganizationGroupValidationError
      || error?.code === 'INVALID_MEMBER_ORGANIZATION_GROUP') {
      throw new StructuredActionContractError(error.message, error.details);
    }
    throw error;
  }
}

async function preflightMemberOrganizationGroupInvocations({
  db,
  tenantId,
  invocations,
  preferenceFields,
}) {
  for (const invocation of invocations || []) {
    if (invocation.hiddenRecordReferenceSource) continue;
    if (isRelationshipAction(invocation.action) || entityName(invocation.action) !== 'member') continue;
    // A selected record-reference invocation returns the authoritative
    // existing record before mapped companion fields are evaluated. Its
    // companion group mapping is intentionally ignored; preflighting it would
    // incorrectly reject a stale companion value against the selected
    // member's effective Organisation. This also applies independently to
    // each selected item of a multi-record reference action.
    if (isRecordReferenceAction(invocation.action) && invocation.selectedRecordId) continue;

    // Group mappings are deliberately restricted to persisted field values by
    // the contract. Mapping the payload here is therefore side-effect free and
    // lets every member-group conflict be found before the first ledger claim.
    const payload = mappedPayload(invocation, 'member', preferenceFields);
    if (!Object.hasOwn(payload.core, 'organization_group_id')
      || payload.core.organization_group_id == null
      || payload.core.organization_group_id === '') {
      continue;
    }

    const operation = isRecordReferenceAction(invocation.action)
      ? notListedOperation(invocation.action)
      : operationName(invocation.action);
    const actionForFind = invocation.selectedRecordId
      ? { ...invocation.action, target_record_id: invocation.selectedRecordId }
      : invocation.action;
    const existing = operation === 'create'
      ? null
      : await findExisting(db, tenantId, 'member', actionForFind, payload);

    // These invocations do not write a member group: create skips an existing
    // identity, while update has no target. Tenant selector validation already
    // covers the submitted group reference for both cases.
    if (operation === 'create' && existing) {
      invocation.memberOrganizationGroupPreflight = { shouldWrite: false, skipped: true };
      continue;
    }
    if (operation === 'update' && !existing) {
      invocation.memberOrganizationGroupPreflight = { shouldWrite: false, skipped: true };
      continue;
    }

    await assertMemberOrganizationGroupAssignment({
      db,
      tenantId,
      payload,
      existingMember: existing,
    });
    invocation.memberOrganizationGroupPreflight = {
      shouldWrite: Object.hasOwn(payload.core, 'organization_group_id'),
    };
  }
}

async function applyMemberOrganizationGroupPreflight({
  db,
  tenantId,
  payload,
  existingMember,
}) {
  // Always retain the freshly mapped group value through this boundary. The
  // read-only preflight marker can be stale if an Organisation is attached or
  // changed between preflight and execution; the shared guard must inspect
  // the member and effective Organisation immediately before a write (or
  // recovered-create completion). It removes the group itself only when the
  // current guard returns shouldWrite=false.
  await assertMemberOrganizationGroupAssignment({
    db,
    tenantId,
    payload,
    existingMember,
  });
}

function isImplicitOrganizationGroupAssignmentAction(action) {
  return entityName(action) === 'organization_group'
    && action?.source?.scope === 'top_level'
    && ['create', 'upsert'].includes(operationName(action));
}

/**
 * A configured Organisation Group upsert is evaluated after the primary
 * pipelines.  When the form has no Organisation output, that group is also
 * the direct group for the primary Member.  Keep this reconciliation
 * separate from the group action itself: the group action's durable ledger
 * can already be completed when an earlier invocation crashed between the
 * group write and this member write.
 *
 * The Member is always re-read in the effective tenant before deciding
 * whether to write.  An Organisation is authoritative when present, and an
 * existing direct group is left untouched (including a different group).
 * The conditional update makes a retry/race idempotent and prevents a stale
 * Organisation reference from being converted into a direct assignment.
 */
async function reconcileImplicitPrimaryMemberOrganizationGroup({
  db,
  tenantId,
  invocation,
  groupId,
}) {
  const memberId = invocation?.primaryRecords?.memberId;
  if (!memberId || !groupId) return null;

  // Do not trust a cached action record id as a cross-tenant reference. This
  // also keeps a recovered ledger entry subject to the same tenant boundary
  // as the original GroupUPSERT.
  const { data: group, error: groupError } = await db.from('organization_group')
    .select('id, tenant_id')
    .eq('tenant_id', tenantId)
    .eq('id', groupId)
    .maybeSingle();
  if (groupError) throw groupError;
  if (!group) {
    throw new StructuredActionContractError(
      'The Organisation Group output is unavailable in this workspace',
    );
  }

  const { data: member, error: memberError } = await db.from('member')
    .select('id, tenant_id, organization_id, organization_group_id')
    .eq('tenant_id', tenantId)
    .eq('id', memberId)
    .maybeSingle();
  if (memberError) throw memberError;
  if (!member) {
    throw new StructuredActionContractError(
      'The primary Member output is unavailable for Organisation Group assignment',
    );
  }

  if (member.organization_id) {
    return {
      status: 'skipped',
      reason: 'organization_backed',
      member_id: member.id,
    };
  }
  if (member.organization_group_id) {
    return {
      status: 'already_assigned',
      reason: String(member.organization_group_id) === String(groupId)
        ? 'same_group'
        : 'existing_direct_assignment',
      member_id: member.id,
      group_id: member.organization_group_id,
    };
  }

  const { data: updatedRows, error: updateError } = await db.from('member')
    .update({ organization_group_id: groupId })
    .eq('tenant_id', tenantId)
    .eq('id', member.id)
    .is('organization_id', null)
    .is('organization_group_id', null)
    .select('id, organization_id, organization_group_id');
  if (updateError) throw updateError;
  const updated = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows;
  if (updated) {
    return {
      status: 'assigned',
      member_id: member.id,
      group_id: groupId,
    };
  }

  // A concurrent pipeline may have populated either reference after the
  // authoritative read above.  Re-read before reporting a conflict, but
  // never overwrite the value that won that race.
  const { data: current, error: currentError } = await db.from('member')
    .select('id, organization_id, organization_group_id')
    .eq('tenant_id', tenantId)
    .eq('id', member.id)
    .maybeSingle();
  if (currentError) throw currentError;
  if (!current) {
    throw new StructuredActionContractError(
      'The primary Member output is unavailable for Organisation Group assignment',
    );
  }
  if (current.organization_id) {
    return {
      status: 'skipped',
      reason: 'organization_backed',
      member_id: current.id,
    };
  }
  return {
    status: 'already_assigned',
    reason: String(current.organization_group_id || '') === String(groupId)
      ? 'same_group'
      : 'existing_direct_assignment',
    member_id: current.id,
    group_id: current.organization_group_id || null,
  };
}

/**
 * Read-only preflight for process-application. The caller should invoke this
 * after persisted form/submission loading and before any lease, ledger claim,
 * entity write, or legacy pipeline work. It intentionally returns no mutable
 * payload: processPersistedStructuredActions repeats the pure mapping and
 * re-runs the shared guard at its immediate write/recovery boundary.
 */
export async function preflightPersistedStructuredMemberOrganizationGroups({
  db,
  form,
  submission,
  tenantId,
  visibilityOptions = {},
  preferenceFields = null,
} = {}) {
  const contract = validateStructuredActionsContract(form?.structured_actions, form?.fields || []);
  if (!contract || contract.actions.length === 0) return null;
  const fields = form?.fields || [];
  const preferences = preferenceFields || await loadPreferenceFields(db, tenantId);
  const authoritativeHiddenFieldIds = await computeAuthoritativeHiddenFieldIds({
    db,
    tenantId,
    form,
    formValues: submission?.submission_data || {},
    visibilityOptions,
  });
  const invocations = expandStructuredActionInvocations(
    contract,
    form,
    submission?.submission_data || {},
    visibilityOptions,
    authoritativeHiddenFieldIds,
  );
  for (const invocation of invocations) invocation.formFields = fields;
  await preflightMemberOrganizationGroupInvocations({
    db,
    tenantId,
    invocations,
    preferenceFields: preferences,
  });
  return { contract, invocations };
}

function invocationFingerprintValues(invocation, actionOutputs = new Map(), primaryRecords = {}) {
  if (isMultiRecordReferenceAction(invocation.action)) {
    const item = invocation.recordReferenceItemIdentity;
    if (!isFormNotListedValue(invocation.recordReferenceItemValue)) return { item };
    return {
      item,
      mapped_values: actionMappings(invocation.action).map(mapping => ({
        id: mapping.id,
        value: sourceValue(mapping, invocation.values),
      })),
    };
  }
  if (!isRelationshipAction(invocation.action)) {
    const resolvedLabelInputs = actionMappings(invocation.action)
      .filter(isResolvedRecordLabelsMapping)
      .map(mapping => ({
        mapping_id: mapping.id,
        records: resolvedRecordLabelSources(mapping).map(input => {
          const reference = resolvedLabelRecordReference(input, invocation, actionOutputs, primaryRecords);
          return { kind: reference.kind, custom_object_id: reference.customObjectId, record_id: reference.recordId };
        }),
      }));
    const input = organizationGroupSource(invocation.action);
    if (input?.type === 'field' && endpointFieldScope(invocation.action, input) === 'form') {
      return {
        row: invocation.values,
        form_organization_group: invocation.rootValues?.[input.field_id],
        resolved_label_inputs: resolvedLabelInputs,
      };
    }
    return resolvedLabelInputs.length
      ? { row: invocation.values, resolved_label_inputs: resolvedLabelInputs }
      : invocation.values;
  }
  const hasCollectionDependency = Object.values(relationshipEndpoints(invocation.action))
    .map(endpointInput)
    .some(input => input.type === 'action_output'
      && actionOutputs.get(relationshipOutputKey(String(input.action_id), invocation))?.itemStatuses);
  if (!hasCollectionDependency) {
    const rootEndpointValues = {};
    for (const endpoint of Object.values(relationshipEndpoints(invocation.action))) {
      const input = endpointInput(endpoint);
      if (input.type === 'field' && endpointFieldScope(invocation.action, input) === 'form') {
        rootEndpointValues[input.field_id] = invocation.rootValues?.[input.field_id];
      } else if (input.type === 'primary_pipeline_output') {
        const descriptor = endpointDescriptor(endpoint);
        rootEndpointValues[`primary:${descriptor.kind}`] = descriptor.kind === 'member'
          ? primaryRecords.memberId || null
          : primaryRecords.organizationId || null;
      }
    }
    return { row: invocation.values, form_endpoints: rootEndpointValues };
  }
  const endpointValues = {};
  for (const [side, endpoint] of Object.entries(relationshipEndpoints(invocation.action))) {
    const input = endpointInput(endpoint);
    if (input.type === 'field') {
      endpointValues[side] = endpointFieldScope(invocation.action, input) === 'form'
        ? invocation.rootValues?.[input.field_id]
        : invocation.values?.[input.field_id];
    } else if (input.type === 'action_output') {
      const dependency = actionOutputs.get(
        relationshipOutputKey(String(input.action_id), invocation),
      );
      endpointValues[side] = dependency?.recordIds?.length
        ? [...dependency.recordIds].sort()
        : dependency?.recordId || null;
    } else if (input.type === 'primary_pipeline_output') {
      const descriptor = endpointDescriptor(endpoint);
      endpointValues[side] = descriptor.kind === 'member'
        ? primaryRecords.memberId || null
        : primaryRecords.organizationId || null;
    }
  }
  return { endpoints: endpointValues };
}

function canonicalRecordReference(action, recordId) {
  return {
    record_id: recordId,
    kind: entityName(action),
    custom_object_id: actionObjectId(action),
  };
}

async function resolveSelectedRecordReference(db, tenantId, invocation) {
  const action = invocation.action;
  const selectorId = recordReferenceFieldId(action);
  const raw = isMultiRecordReferenceAction(action)
    ? invocation.recordReferenceItemValue
    : invocation.values?.[selectorId];
  if (Array.isArray(raw)) {
    throw new StructuredActionContractError('Record-reference resolution requires exactly one selected value');
  }
  if (raw == null || raw === '') {
    throw new StructuredActionContractError('A record-reference selection is required');
  }
  if (isFormNotListedValue(raw)) return null;
  const descriptor = { kind: entityName(action), customObjectId: actionObjectId(action) };
  await recordReferenceTargetAdapter(action).validateSelected({
    db, tenantId, action, recordId: raw,
  });
  return {
    status: 'completed',
    record_id: raw,
    operation: 'resolved_existing',
    entity_type: descriptor.kind,
    record_reference: canonicalRecordReference(action, raw),
  };
}

function relationshipEndpointRecordId(endpoint, invocation, actionOutputs, primaryRecords = {}) {
  const input = endpointInput(endpoint);
  let value;
  if (input.type === 'action_output') {
    const dependency = actionOutputs.get(relationshipOutputKey(String(input.action_id), invocation));
    if (!dependency?.recordId && !dependency?.recordIds?.length) {
      throw new StructuredActionContractError(
        `Relationship action is blocked: dependency ${input.action_id} did not complete with a record`,
      );
    }
    if (dependency.itemStatuses
      && [...dependency.itemStatuses.entries()].some(([item, status]) =>
        status !== 'completed' && !dependency.intentionallySkippedItems?.has(item))) {
      throw new StructuredActionContractError(
        `Relationship action is blocked: dependency ${input.action_id} has incomplete record items`,
      );
    }
    return dependency.recordIds?.length ? dependency.recordIds : dependency.recordId;
  } else if (input.type === 'primary_pipeline_output') {
    const descriptor = endpointDescriptor(endpoint);
    value = descriptor.kind === 'member'
      ? primaryRecords.memberId
      : descriptor.kind === 'organization'
        ? primaryRecords.organizationId
        : null;
  } else {
    value = endpointFieldScope(invocation.action, input) === 'form'
      ? invocation.rootValues?.[input.field_id]
      : invocation.values?.[input.field_id];
  }
  if (Array.isArray(value)) {
    if (value.length !== 1) {
      throw new StructuredActionContractError('A relationship endpoint field must select exactly one record');
    }
    return value[0] || null;
  }
  return value || null;
}

function organizationGroupRecordId(invocation, actionOutputs) {
  const input = organizationGroupSource(invocation.action);
  if (!input) return null;
  if (input.type === 'action_output') {
    const dependency = actionOutputs.get(relationshipOutputKey(String(input.action_id), invocation));
    if (!dependency?.recordId) {
      throw new StructuredActionContractError(
        `Organisation action is blocked: Organisation Group action ${input.action_id} did not complete with a record`,
      );
    }
    return dependency.recordId;
  }
  const value = endpointFieldScope(invocation.action, input) === 'form'
    ? invocation.rootValues?.[input.field_id]
    : invocation.values?.[input.field_id];
  if (Array.isArray(value)) {
    if (value.length > 1) {
      throw new StructuredActionContractError('Organisation Group assignment must select exactly one group');
    }
    return value[0] || null;
  }
  return value || null;
}

function assertInvocationDependenciesComplete(invocation, actionOutputs, primaryRecords = {}) {
  const completedPrimaryKinds = new Set(
    Array.isArray(primaryRecords.completedPrimaryKinds)
      ? primaryRecords.completedPrimaryKinds
      : [],
  );
  const dependencies = isRelationshipAction(invocation.action)
    ? Object.values(relationshipEndpoints(invocation.action)).map(endpointInput)
    : [
        organizationGroupSource(invocation.action),
        ...actionMappings(invocation.action)
          .filter(isResolvedRecordLabelsMapping)
          .flatMap(resolvedRecordLabelSources),
      ].filter(Boolean);
  for (const input of dependencies) {
    if (input?.type === 'primary_pipeline_output') {
      const endpoint = isRelationshipAction(invocation.action)
        ? Object.values(relationshipEndpoints(invocation.action))
          .find(candidate => endpointInput(candidate) === input)
        : null;
      const kind = input.kind || endpointDescriptor(endpoint).kind;
      const recordId = kind === 'member'
        ? primaryRecords.memberId
        : kind === 'organization'
          ? primaryRecords.organizationId
          : null;
      if (!recordId) {
        const error = new StructuredActionContractError(
          completedPrimaryKinds.has(kind)
            ? `Action requires a primary ${kind} pipeline record, but that optional pipeline settled without one`
            : `Action is waiting for the primary ${kind} pipeline result`,
        );
        // A settled optional pipeline is a terminal absence, not a retryable
        // dependency wait.  Keep a real action dependency fail-closed rather
        // than silently allowing it to proceed without its endpoint.
        error.code = completedPrimaryKinds.has(kind)
          ? 'PRIMARY_PIPELINE_OUTPUT_ABSENT'
          : 'PRIMARY_PIPELINE_OUTPUT_UNAVAILABLE';
        throw error;
      }
      continue;
    }
    if (input?.type !== 'action_output') continue;
    const dependency = actionOutputs.get(
      relationshipOutputKey(String(input.action_id), invocation),
    );
    const incompleteCollection = dependency?.itemStatuses
      && [...dependency.itemStatuses.entries()].some(([item, status]) =>
        status !== 'completed' && !dependency.intentionallySkippedItems?.has(item));
    const incompleteScalar = !dependency?.itemStatuses
      && (dependency?.status !== 'completed' || !dependency?.recordId);
    const intentionallySkipped = dependency?.intentionalSkip
      || (dependency?.itemStatuses
        && dependency.recordIds.length === 0
        && [...dependency.itemStatuses.keys()].every(item =>
          dependency.intentionallySkippedItems?.has(item)));
    if (intentionallySkipped && isRelationshipAction(invocation.action)) {
      const error = new StructuredActionContractError(
        `Relationship action is intentionally skipped: dependency ${input.action_id} has no visible record-reference value`,
      );
      error.code = 'DEPENDENCY_INTENTIONALLY_SKIPPED';
      error.intentionalSkipReason = dependency?.intentionalSkipReason;
      throw error;
    }
    if (!dependency || incompleteCollection || incompleteScalar) {
      throw new StructuredActionContractError(
        `Action is blocked: dependency ${input.action_id} has incomplete record items`,
      );
    }
  }
}

function assertRelationshipFieldEndpointsAuthorized(invocation, authorization) {
  for (const endpoint of Object.values(relationshipEndpoints(invocation.action))) {
    const input = endpointInput(endpoint);
    if (input.type !== 'field') continue;
    const recordId = relationshipEndpointRecordId(endpoint, invocation, new Map());
    if (isFormNotListedValue(recordId)) continue;
    assertStructuredRelationshipParentAuthorized({
      parentDescriptor: endpointDescriptor(endpoint),
      parentId: recordId,
      authorization,
    });
  }
}

async function assertRelationshipEndpointExists(db, tenantId, descriptor, recordId) {
  if (!recordId) throw new StructuredActionContractError('Both relationship endpoint records are required');
  let query = db.from(TABLES[descriptor.kind]).select('id')
    .eq('tenant_id', tenantId).eq('id', recordId);
  if (descriptor.kind === 'custom_object') {
    query = query.eq('custom_object_id', descriptor.customObjectId).is('archived_at', null);
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) throw new StructuredActionContractError('A relationship endpoint is unavailable, archived, or cross-workspace');
}

async function executeRelationshipInvocation(
  db,
  tenantId,
  invocation,
  definition,
  actionOutputs,
  authorization,
  primaryRecords,
) {
  if (!definition) throw new StructuredActionContractError('The relationship definition is unavailable');
  const endpoints = relationshipEndpoints(invocation.action);
  const sourceDescriptor = endpointDescriptor(endpoints.source);
  const targetDescriptor = endpointDescriptor(endpoints.target);
  const sourceValue = relationshipEndpointRecordId(
    endpoints.source, invocation, actionOutputs, primaryRecords,
  );
  const targetValue = relationshipEndpointRecordId(
    endpoints.target, invocation, actionOutputs, primaryRecords,
  );
  const sourceIds = Array.isArray(sourceValue) ? sourceValue : [sourceValue];
  const targetIds = Array.isArray(targetValue) ? targetValue : [targetValue];
  const sourceOutput = endpointInput(endpoints.source).type === 'action_output'
    ? actionOutputs.get(relationshipOutputKey(String(endpointInput(endpoints.source).action_id), invocation))
    : null;
  const targetOutput = endpointInput(endpoints.target).type === 'action_output'
    ? actionOutputs.get(relationshipOutputKey(String(endpointInput(endpoints.target).action_id), invocation))
    : null;
  if (sourceOutput?.itemStatuses && targetOutput?.itemStatuses) {
    throw new StructuredActionContractError('A relationship action cannot fan out both endpoints at once');
  }
  assertRelationshipFieldEndpointsAuthorized(invocation, authorization);
  const pairs = sourceIds.flatMap(sourceId => targetIds.map(targetId => ({ sourceId, targetId })));
  const linked = [];
  for (const { sourceId, targetId } of pairs) {
    await Promise.all([
      assertRelationshipEndpointExists(db, tenantId, sourceDescriptor, sourceId),
      assertRelationshipEndpointExists(db, tenantId, targetDescriptor, targetId),
    ]);
    const base = db.from('custom_object_relationship').select('id')
      .eq('tenant_id', tenantId).eq('relationship_definition_id', definition.id)
      .eq('source_record_id', sourceId).eq('target_record_id', targetId)
      .is('archived_at', null);
    const { data: existing, error: lookupError } = await base.maybeSingle();
    if (lookupError) throw lookupError;
    const inserted = existing
      ? { created: false, edge: existing }
      : await insertCanonicalRelationshipEdge(db, tenantId, definition.id, sourceId, targetId);
    linked.push({ sourceId, targetId, inserted });
  }
  const first = linked[0];
  return {
    status: 'completed',
    operation: 'linked',
    relationship_id: linked.length === 1 ? first.inserted.edge?.id || null : null,
    relationship_ids: linked.map(item => item.inserted.edge?.id).filter(Boolean),
    source_record_id: sourceIds.length === 1 ? sourceIds[0] : null,
    target_record_id: targetIds.length === 1 ? targetIds[0] : null,
    source_record_ids: sourceIds,
    target_record_ids: targetIds,
    already_linked: linked.every(item => !item.inserted.created),
    entity_type: 'relationship',
  };
}

async function executeInvocation(
  db,
  tenantId,
  invocation,
  preferenceFields,
  claimedRecordId = null,
  relationshipDefinition = null,
  authorization = {},
  actionOutputs = new Map(),
) {
  const action = invocation.action;
  const entity = entityName(action);
  if (isRecordReferenceAction(action)) {
    const resolved = await resolveSelectedRecordReference(db, tenantId, invocation);
    if (resolved) return resolved;
    if (isNotListedPolicySkip(action)) {
      return {
        status: 'skipped',
        reason: 'not_listed_policy_skip',
        intentional: true,
        entity_type: entity,
      };
    }
    const selector = sourceFieldsFor(action, invocation.formFields || [])
      .find(field => String(field?.id) === String(recordReferenceFieldId(action)));
    if (!recordReferenceFieldCapability(selector)?.supportsNotListed) {
      throw new StructuredActionContractError('Not-listed creation is not enabled for this record-reference picker');
    }
  }
  const operation = isRecordReferenceAction(action) ? notListedOperation(action) : operationName(action);
  const effectiveAction = isRecordReferenceAction(action)
    ? { ...action, operation }
    : action;
  const payloadAction = isRecordReferenceAction(action)
    ? { ...effectiveAction, mappings: actionMappings(action) }
    : effectiveAction;
  const resolvedMappingValues = await resolveMappingValues(
    db,
    tenantId,
    invocation,
    actionOutputs,
    invocation.primaryRecords || {},
  );
  const payload = mappedPayload({
    ...invocation,
    action: payloadAction,
    resolvedMappingValues,
  }, entity, preferenceFields);
  const invoicingAddress = entity === 'organization' ? takeOrganizationInvoicingAddress(payload.core) : {};
  let trustedCustomObjectService = null;
  if (isRecordReferenceAction(action)) {
    recordReferenceTargetAdapter(action).assertWritable({ action, preferenceFields, tenantId, payload });
    if (entity === 'custom_object') {
      if (authorization.allowPersistedRecordReferenceWrites !== true) {
        throw new StructuredActionAuthorizationError(
          'Creating a Custom Object reference requires trusted persisted processing',
        );
      }
      trustedCustomObjectService = createCustomObjectService({
        db,
        context: {
          isAuthenticated: true,
          tenantId,
          tenantMismatch: false,
          memberId: authorization.processingActorMemberId || null,
          tenantUserId: authorization.processingActorTenantUserId || null,
        },
        isAdmin: true,
        canViewSchema: true,
      });
      payload.custom = await trustedCustomObjectService.normalizeTrustedPersistedRecordData(
        actionObjectId(action),
        payload.custom,
      );
      // findExisting compares JSONB values; use exactly the canonical value
      // which the service will later persist (e.g. 42, not the text \"42\").
      payload.match = payload.match.map(criterion => criterion.targetType === 'custom'
        ? { ...criterion, value: payload.custom[criterion.field] }
        : criterion);
    }
  }
  delete payload.core.id;
  if (entity === 'organization' && organizationGroupSource(action)) {
    const groupId = organizationGroupRecordId(invocation, actionOutputs);
    if (groupId) payload.core.organization_group_id = groupId;
  }
  for (const mapping of actionMappings(action).filter(m => (m.target_type || (entity === 'custom_object' ? 'custom' : 'core')) === 'custom')) {
    const field = preferenceFields.get(String(targetField(mapping)));
    const ownsField = field
      && String(field.tenant_id) === String(tenantId)
      && field.entity_scope === entity
      && (entity !== 'custom_object' || String(field.custom_object_id) === String(actionObjectId(action)));
    if (!ownsField) throw new StructuredActionContractError(`Custom field ${targetField(mapping)} is not active for this action target`);
  }
  const references = [
    ['organization_id', 'organization'],
    ['organization_group_id', 'organization_group'],
    ['role_id', 'role'],
  ];
  for (const [column, table] of references) {
    const id = payload.core[column];
    if (!id) continue;
    const { data, error } = await db.from(table).select('id').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
    if (error || !data) throw new StructuredActionContractError(`Mapped ${column} does not belong to this workspace`);
  }
  const actionWithSelectedRecord = invocation.selectedRecordId
    ? { ...effectiveAction, target_record_id: invocation.selectedRecordId }
    : effectiveAction;
  if (action.operation === 'update_selected' && !invocation.selectedRecordId) {
    return { status: 'failed', reason: 'relationship_selection_missing', error: 'A selected target record is required', entity_type: entity };
  }
  // A create reserves its target UUID in the ledger before writing. If a
  // previous attempt inserted it but crashed before finalizing the ledger,
  // recover that exact row and complete the same invocation.
  if (operation === 'create' && claimedRecordId
    && !(isRecordReferenceAction(action) && entity === 'custom_object')) {
    let recoveredQuery = db.from(TABLES[entity]).select('*')
      .eq('tenant_id', tenantId).eq('id', claimedRecordId);
    if (entity === 'custom_object') {
      recoveredQuery = recoveredQuery.eq('custom_object_id', actionObjectId(action)).is('archived_at', null);
    }
    const { data: recovered, error: recoveredError } = await recoveredQuery.maybeSingle();
    if (recoveredError) throw recoveredError;
    if (recovered) {
      await applyMemberOrganizationGroupPreflight({
        db,
        tenantId,
        payload,
        existingMember: entity === 'member' ? recovered : null,
      });
      if (entity !== 'custom_object') {
        await writePreferences(db, tenantId, entity, recovered.id, payload.custom, preferenceFields, payload.clearCustom);
      }
      if (entity === 'organization') {
        await saveFormOrganizationInvoicingAddress({
          db, tenantId, organizationId: recovered.id, address: invoicingAddress,
          // This exact UUID was reserved by this invocation before creation.
          authorize: async () => {},
        });
      }
      await ensureRelationshipLink(db, tenantId, invocation, recovered.id, relationshipDefinition, authorization);
      return {
        status: 'completed',
        record_id: recovered.id,
        operation: 'created',
        recovered: true,
        entity_type: entity,
        ...(isRecordReferenceAction(action)
          ? { record_reference: canonicalRecordReference(action, recovered.id) }
          : {}),
      };
    }
  }
  const existing = operation === 'create'
    ? null
    : await findExisting(db, tenantId, entity, actionWithSelectedRecord, payload);
  if (operation === 'update' && !existing) {
    return { status: 'failed', reason: 'record_not_found', error: 'The selected target record is unavailable', entity_type: entity };
  }
  if (operation === 'create' && existing) return { status: 'skipped', reason: 'record_already_exists', record_id: existing.id };
  if (isRecordReferenceAction(action) && entity === 'custom_object') {
    const written = await trustedCustomObjectService.writeTrustedPersistedRecord(actionObjectId(action), {
      data: payload.custom,
      existingRecordId: existing?.id || null,
      reservedRecordId: existing ? null : claimedRecordId,
    });
    return {
      status: 'completed',
      record_id: written.record.id,
      operation: written.operation,
      entity_type: entity,
      record_reference: canonicalRecordReference(action, written.record.id),
    };
  }
  if (existing && !(isRecordReferenceAction(action)
    && authorization.allowPersistedRecordReferenceWrites === true)) {
    assertStructuredMutationAuthorized({ action: effectiveAction, recordId: existing.id, authorization });
  }
  await applyMemberOrganizationGroupPreflight({
    db,
    tenantId,
    payload,
    existingMember: entity === 'member' ? existing : null,
  });
  let record;
  if (existing) {
    let update;
    if (entity === 'custom_object') {
      const objectFields = [...preferenceFields.values()].filter(field =>
        field.entity_scope === 'custom_object'
        && String(field.custom_object_id) === String(actionObjectId(action)));
      const existingDataForValidation = { ...(existing.data || {}) };
      for (const key of payload.clearCustom) delete existingDataForValidation[key];
      const validation = validateCustomObjectRecordData({
        data: payload.custom,
        fields: objectFields,
        existingData: existingDataForValidation,
        mode: 'update',
      });
      if (!validation.ok) {
        throw new StructuredActionContractError('Invalid Custom Object record data', validation.errors);
      }
      update = { data: validation.data, updated_at: new Date().toISOString() };
    } else {
      update = payload.core;
    }
    if (entity === 'organization' && !Object.keys(update).length) {
      // An address-only action has no public organisation columns to update.
      record = existing;
    } else {
      const { data, error } = await db.from(TABLES[entity]).update(update)
        .eq('tenant_id', tenantId).eq('id', existing.id).select('*').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('Workspace-scoped update matched no record');
      record = data;
    }
  } else {
    if (entity === 'member' && !payload.core.email) throw new StructuredActionContractError('Member email is required');
    if ((entity === 'organization' || entity === 'organization_group') && !payload.core.name) throw new StructuredActionContractError(`${entity} name is required`);
    const reservedId = operation === 'create' && claimedRecordId ? { id: claimedRecordId } : {};
    if (entity === 'custom_object') {
      const objectFields = [...preferenceFields.values()].filter(field =>
        field.entity_scope === 'custom_object'
        && String(field.custom_object_id) === String(actionObjectId(action)));
      const validation = validateCustomObjectRecordData({
        data: payload.custom,
        fields: objectFields,
        mode: 'create',
      });
      if (!validation.ok) {
        throw new StructuredActionContractError('Invalid Custom Object record data', validation.errors);
      }
      payload.custom = validation.data;
    }
    const insert = entity === 'custom_object'
      ? { ...reservedId, tenant_id: tenantId, custom_object_id: actionObjectId(action), data: payload.custom }
      : { ...reservedId, tenant_id: tenantId, ...payload.core };
    const { data, error } = await db.from(TABLES[entity]).insert(insert).select('*').single();
    if (error) throw error;
    record = data;
  }
  if (entity === 'organization') {
    await saveFormOrganizationInvoicingAddress({
      db, tenantId, organizationId: record.id, address: invoicingAddress,
      // Existing rows passed assertStructuredMutationAuthorized above; new
      // rows were created by this invocation, not by a respondent selection.
      authorize: async () => {},
    });
  }
  if (entity !== 'custom_object') await writePreferences(db, tenantId, entity, record.id, payload.custom, preferenceFields, payload.clearCustom);
  await ensureRelationshipLink(db, tenantId, invocation, record.id, relationshipDefinition, authorization);
  return {
    status: 'completed',
    record_id: record.id,
    operation: existing ? 'updated' : 'created',
    entity_type: entity,
    ...(isRecordReferenceAction(action)
      ? { record_reference: canonicalRecordReference(action, record.id) }
      : {}),
  };
}

/**
 * Loads the persisted form and submission, validates them, and executes v1
 * structured actions. No action configuration or answers from the request are
 * trusted. A durable per-invocation ledger provides retry idempotency; notes
 * remain the administrator-facing outcome history.
 */
export async function processPersistedStructuredActions({
  db,
  formId,
  submissionId,
  tenantId,
  authorization = {},
  primaryRecords = {},
  completedPrimaryKinds = [],
}) {
  if (!formId || !submissionId) throw new StructuredActionContractError('form_id and submission_id are required');
  const [{ data: form, error: formError }, { data: submission, error: submissionError }] = await Promise.all([
    db.from('form').select('*').eq('id', formId).eq('tenant_id', tenantId).maybeSingle(),
    db.from('form_submission').select('*').eq('id', submissionId).eq('form_id', formId).eq('tenant_id', tenantId).maybeSingle(),
  ]);
  if (formError || !form) throw new StructuredActionContractError('Persisted form was not found in the workspace');
  if (submissionError || !submission) throw new StructuredActionContractError('Persisted submission was not found in the workspace');
  const contract = validateStructuredActionsContract(form.structured_actions, form.fields || []);
  if (!contract || contract.actions.length === 0) return null;
  const requiredPrimaryKinds = assertPrimaryPipelineEndpointsConfigured(contract, form);
  const objectIds = [...new Set(contract.actions.flatMap(action => isRelationshipAction(action)
    ? Object.values(relationshipEndpoints(action)).map(endpoint => endpointDescriptor(endpoint).customObjectId)
    : [actionObjectId(action)]).filter(Boolean))];
  if (objectIds.length) {
    const { data: objects, error } = await db.from('custom_object_definition').select('id')
      .eq('tenant_id', tenantId).eq('status', 'active').in('id', objectIds);
    if (error) throw error;
    const active = new Set((objects || []).map(row => String(row.id)));
    const missing = objectIds.filter(id => !active.has(String(id)));
    if (missing.length) throw new StructuredActionContractError('A structured action references an inactive or cross-workspace custom object', missing);
  }
  const relationshipIds = [...new Set(contract.actions.map(action => action.relationship_definition_id).filter(Boolean))];
  const relationshipDefinitionsById = new Map();
  if (relationshipIds.length) {
    const { data: definitions, error } = await db.from('custom_object_relationship_definition').select('*')
      .eq('tenant_id', tenantId).eq('status', 'active').in('id', relationshipIds);
    if (error) throw error;
    const byId = new Map((definitions || []).map(definition => [String(definition.id), definition]));
    for (const [id, definition] of byId) relationshipDefinitionsById.set(id, definition);
    for (const action of contract.actions.filter(item => item.relationship_definition_id)) {
      const definition = byId.get(String(action.relationship_definition_id));
      if (isRelationshipAction(action)) {
        const endpoints = relationshipEndpoints(action);
        const source = endpointDescriptor(endpoints.source);
        const target = endpointDescriptor(endpoints.target);
        const exact = definition
          && definition.source_kind === source.kind
          && String(definition.source_custom_object_id || '') === String(source.customObjectId || '')
          && definition.target_kind === target.kind
          && String(definition.target_custom_object_id || '') === String(target.customObjectId || '');
        if (!exact) {
          throw new StructuredActionContractError(
            `Relationship ${action.relationship_definition_id} is inactive, cross-workspace, or incompatible with action ${action.id}`,
          );
        }
        continue;
      }
      const kind = entityName(action);
      const objectId = actionObjectId(action);
      const compatible = definition && [
        [definition.source_kind, definition.source_custom_object_id],
        [definition.target_kind, definition.target_custom_object_id],
      ].some(([endpointKind, endpointObjectId]) =>
        endpointKind === kind && (kind !== 'custom_object' || String(endpointObjectId) === String(objectId)));
      if (!compatible) {
        throw new StructuredActionContractError(`Relationship ${action.relationship_definition_id} is inactive, cross-workspace, or incompatible with action ${action.id}`);
      }
    }
  }
  const visibilityOptions = rulesUseLmicOperators(form.visibility_rules)
    ? { lmicCodes: await loadTenantLmicCodes(db, tenantId) }
    : {};
  const authoritativeHiddenFieldIds = await computeAuthoritativeHiddenFieldIds({
    db,
    tenantId,
    form,
    formValues: submission.submission_data || {},
    visibilityOptions,
  });
  await validateDirectSelectors(
    db,
    tenantId,
    form,
    submission.submission_data || {},
    visibilityOptions,
    authoritativeHiddenFieldIds,
  );
  // Validate relationship picker definitions even for a Not-listed answer:
  // validateSubmission correctly skips option lookup for that sentinel, but a
  // resolver must never use it to bypass stale relationship metadata.
  const relationshipService = createFormRelationshipService({ db, tenantId });
  for (const action of contract.actions.filter(isRecordReferenceAction)) {
    const selector = sourceFieldsFor(action, form.fields || [])
      .find(field => String(field?.id) === String(recordReferenceFieldId(action)));
    if (selector?.type === 'relationship_dropdown') {
      await relationshipService.validateRecordReferencePicker({
        form,
        fieldId: selector.id,
        rootForm: form,
        containerFieldId: repeatableId(action) || undefined,
      });
    }
  }
  const preferenceFields = await loadPreferenceFields(db, tenantId);
  validateRuntimeMappingCompatibility(contract, form.fields || [], preferenceFields);
  const invocations = expandStructuredActionInvocations(
    contract,
    form,
    submission.submission_data || {},
    visibilityOptions,
    authoritativeHiddenFieldIds,
  );
  for (const invocation of invocations) invocation.formFields = form.fields || [];
  // Resolve every direct member-group assignment before any authorization
  // claim, ledger claim, or entity write. A later conflicting member action
  // must never leave an earlier action partially applied.
  await preflightMemberOrganizationGroupInvocations({
    db,
    tenantId,
    invocations,
    preferenceFields,
  });
  // Reject the whole run before any ledger claim or side effect when the
  // target class requires admin access or a selected update is outside the
  // caller's verified ownership.
  for (const invocation of invocations) {
    if (invocation.hiddenRecordReferenceSource) continue;
    if (isRelationshipAction(invocation.action)) {
      assertRelationshipFieldEndpointsAuthorized(invocation, authorization);
      continue;
    }
    if (!isRecordReferenceAction(invocation.action)) {
      assertStructuredMutationAuthorized({
        action: invocation.action,
        recordId: invocation.action.operation === 'update_selected'
          ? invocation.selectedRecordId
          : null,
        authorization,
      });
    } else if (!invocation.selectedRecordId
      && !isNotListedPolicySkip(invocation.action)
      && authorization.allowPersistedRecordReferenceWrites !== true) {
      throw new StructuredActionAuthorizationError(
        'Creating a record from a Not-listed reference requires trusted persisted processing',
      );
    }
    const relationshipDefinition = relationshipDefinitionsById.get(
      String(invocation.action.relationship_definition_id),
    );
    const relationshipContext = relationshipLinkContext(invocation, relationshipDefinition);
    if (relationshipContext) {
      assertStructuredRelationshipParentAuthorized({
        parentDescriptor: relationshipContext.parentDescriptor,
        parentId: relationshipContext.parentId,
        authorization,
      });
    }
  }
  const notes = noteArray(submission.processing_notes);
  // The ledger is authoritative whenever it is available because its claim
  // verifies the request fingerprint. Notes are only a compatibility fallback
  // for callers without RPC support.
  const completed = new Map((typeof db.rpc === 'function' ? [] : notes)
    .filter(n => n?.kind === 'structured_action' && n?.status === 'completed' && n?.invocation_key)
    .map(n => [n.invocation_key, n]));
  const outcomes = [];
  // `completedPrimaryKinds` distinguishes an output that is still being
  // produced from an optional primary pipeline that was intentionally
  // evaluated and settled without creating a record.  The latter must not
  // keep unrelated actions in a retry loop, while a direct dependency still
  // fails closed in assertInvocationDependenciesComplete.
  const completedPrimaryKindSet = new Set(
    [
      ...(Array.isArray(primaryRecords.completedPrimaryKinds)
        ? primaryRecords.completedPrimaryKinds
        : []),
      ...(Array.isArray(completedPrimaryKinds) ? completedPrimaryKinds : []),
    ],
  );
  const primaryRecordsForInvocation = {
    ...primaryRecords,
    completedPrimaryKinds: [...completedPrimaryKindSet],
  };
  const missingPrimaryKinds = [...requiredPrimaryKinds].filter(kind => (
    (kind === 'member' ? !primaryRecords.memberId : !primaryRecords.organizationId)
      && !completedPrimaryKindSet.has(kind)
  ));
  const actionOutputs = new Map();
  for (const invocation of invocations.filter(item => isMultiRecordReferenceAction(item.action))) {
    const key = relationshipOutputKey(invocation.action.id, invocation);
    if (!actionOutputs.has(key)) {
      actionOutputs.set(key, {
        recordIds: [],
        recordReferences: [],
        itemStatuses: new Map(),
        intentionallySkippedItems: new Set(),
      });
    }
    actionOutputs.get(key).itemStatuses.set(invocation.recordReferenceItemIdentity, 'pending');
  }
  for (const invocation of invocations) {
    invocation.contractActions = contract.actions;
    invocation.primaryRecords = primaryRecordsForInvocation;
    if (invocation.hiddenRecordReferenceSource) {
      const skipped = {
        invocation_key: invocation.invocationKey,
        action_id: invocation.action.id,
        row_index: invocation.rowIndex,
        status: 'skipped',
        reason: 'source_field_hidden',
        intentional: true,
        retryable: false,
        entity_type: entityName(invocation.action),
      };
      outcomes.push(skipped);
      appendActionOutput(
        actionOutputs,
        invocation,
        null,
        skipped.status,
        skipped.reason,
      );
      notes.push({ at: new Date().toISOString(), kind: 'structured_action', ...skipped });
      continue;
    }
    if (missingPrimaryKinds.length) {
      const blocked = {
        invocation_key: invocation.invocationKey,
        action_id: invocation.action.id,
        row_index: invocation.rowIndex,
        status: 'skipped',
        reason: 'primary_pipeline_output_unavailable',
        retryable: true,
        required_primary_kinds: missingPrimaryKinds,
        error: `Waiting for primary pipeline output: ${missingPrimaryKinds.join(', ')}`,
      };
      outcomes.push(blocked);
      notes.push({ at: new Date().toISOString(), kind: 'structured_action', ...blocked });
      continue;
    }
    const prior = completed.get(invocation.invocationKey);
    if (prior) {
      const alreadyCompleted = {
        invocation_key: invocation.invocationKey,
        action_id: invocation.action.id,
        row_index: invocation.rowIndex,
        status: 'already_completed',
        record_id: prior.record_id || null,
        entity_type: prior.entity_type || entityName(invocation.action),
        ...(isRecordReferenceAction(invocation.action) && prior.record_id
          ? { record_reference: canonicalRecordReference(invocation.action, prior.record_id) }
          : {}),
      };
      if (isImplicitOrganizationGroupAssignmentAction(invocation.action) && prior.record_id) {
        alreadyCompleted.implicit_member_assignment =
          await reconcileImplicitPrimaryMemberOrganizationGroup({
            db,
            tenantId,
            invocation,
            groupId: prior.record_id,
          });
      }
      outcomes.push(alreadyCompleted);
      if (!isRelationshipAction(invocation.action) && prior.record_id) {
        appendActionOutput(actionOutputs, invocation, prior.record_id);
      }
      continue;
    }
    if (shouldSkipUnansweredOrganizationGroupAction(invocation)) {
      const skipped = {
        invocation_key: invocation.invocationKey,
        action_id: invocation.action.id,
        row_index: invocation.rowIndex,
        status: 'skipped',
        reason: 'optional_source_unavailable',
        retryable: false,
        entity_type: entityName(invocation.action),
      };
      outcomes.push(skipped);
      notes.push({ at: new Date().toISOString(), kind: 'structured_action', ...skipped });
      continue;
    }
    try {
      assertInvocationDependenciesComplete(invocation, actionOutputs, primaryRecordsForInvocation);
    } catch (error) {
      const waitingForPrimary = error?.code === 'PRIMARY_PIPELINE_OUTPUT_UNAVAILABLE';
      const intentionallySkipped = error?.code === 'DEPENDENCY_INTENTIONALLY_SKIPPED';
      const blocked = {
        invocation_key: invocation.invocationKey,
        action_id: invocation.action.id,
        row_index: invocation.rowIndex,
        status: (waitingForPrimary || intentionallySkipped) ? 'skipped' : 'failed',
        ...(waitingForPrimary
          ? { reason: 'primary_pipeline_output_unavailable', retryable: true }
          : {}),
        ...(intentionallySkipped
          ? {
            reason: error.intentionalSkipReason === 'source_field_hidden'
              ? 'dependent_source_field_hidden'
              : 'dependent_not_listed_policy_skip',
            intentional: true,
            retryable: false,
          }
          : {}),
        error: error.message || String(error),
        ...(error?.code ? { code: error.code } : {}),
      };
      outcomes.push(blocked);
      notes.push({ at: new Date().toISOString(), kind: 'structured_action', ...blocked });
      continue;
    }
    const rowIdentity = [
      invocation.rowId || 'top',
      invocation.recordReferenceItemIdentity ? `item:${invocation.recordReferenceItemIdentity}` : null,
    ].filter(Boolean).join(':');
    const fingerprint = createHash('sha256').update(JSON.stringify({
      version: contract.version,
      action: invocation.action,
      values: invocationFingerprintValues(invocation, actionOutputs, primaryRecords),
    })).digest('hex');
    let claimedRecordId = null;
    if (typeof db.rpc === 'function') {
      const { data: claim, error: claimError } = await db.rpc('claim_form_structured_action', {
        p_tenant_id: tenantId, p_submission_id: submissionId, p_action_id: invocation.action.id,
        p_row_identity: rowIdentity, p_fingerprint: fingerprint,
      });
      if (claimError) throw claimError;
      const ledger = Array.isArray(claim) ? claim[0] : claim;
      claimedRecordId = ledger?.record_id || null;
      invocation.claimToken = ledger?.claim_token || null;
      if (ledger?.status === 'completed') {
        const alreadyCompleted = { invocation_key: invocation.invocationKey, action_id: invocation.action.id, row_identity: rowIdentity,
          status: 'already_completed', record_id: ledger.record_id || null, entity_type: entityName(invocation.action),
          ...(isRecordReferenceAction(invocation.action) && ledger.record_id
            ? { record_reference: canonicalRecordReference(invocation.action, ledger.record_id) }
            : {}) };
        if (isImplicitOrganizationGroupAssignmentAction(invocation.action) && ledger.record_id) {
          alreadyCompleted.implicit_member_assignment =
            await reconcileImplicitPrimaryMemberOrganizationGroup({
              db,
              tenantId,
              invocation,
              groupId: ledger.record_id,
            });
        }
        outcomes.push(alreadyCompleted);
        notes.push({ at: new Date().toISOString(), kind: 'structured_action', ...alreadyCompleted });
        if (!isRelationshipAction(invocation.action) && ledger.record_id) {
          appendActionOutput(actionOutputs, invocation, ledger.record_id);
        }
        continue;
      }
      if (ledger && ledger.claimed === false) {
        if (!isRelationshipAction(invocation.action)) {
          appendActionOutput(actionOutputs, invocation, null, 'already_running');
        }
        outcomes.push({ invocation_key: invocation.invocationKey, action_id: invocation.action.id, row_identity: rowIdentity,
          status: 'skipped', reason: 'already_running', entity_type: entityName(invocation.action) });
        continue;
      }
    }
    let outcome;
    try {
      const relationshipDefinition = relationshipDefinitionsById.get(
        String(invocation.action.relationship_definition_id),
      ) || null;
      outcome = isRelationshipAction(invocation.action)
        ? await executeRelationshipInvocation(
          db,
          tenantId,
          invocation,
          relationshipDefinition,
          actionOutputs,
          authorization,
          primaryRecordsForInvocation,
        )
        : await executeInvocation(
          db,
          tenantId,
          invocation,
          preferenceFields,
          claimedRecordId,
          relationshipDefinition,
          authorization,
          actionOutputs,
        );
      if (outcome.status === 'completed'
        && isImplicitOrganizationGroupAssignmentAction(invocation.action)
        && outcome.record_id) {
        outcome.implicit_member_assignment =
          await reconcileImplicitPrimaryMemberOrganizationGroup({
            db,
            tenantId,
            invocation,
            groupId: outcome.record_id,
          });
      }
    } catch (error) {
      outcome = {
        status: 'failed',
        error: error.message || String(error),
        ...(error?.code ? { code: error.code } : {}),
        ...(isRelationshipAction(invocation.action) && isRelationshipCardinalityConflict(error)
          ? { reason: 'relationship_cardinality_conflict', retryable: true }
          : {}),
      };
    }
    outcome = { invocation_key: invocation.invocationKey, action_id: invocation.action.id, row_index: invocation.rowIndex, ...outcome };
    outcomes.push(outcome);
    if (!isRelationshipAction(invocation.action)) {
      appendActionOutput(
        actionOutputs,
        invocation,
        outcome.status === 'completed' ? outcome.record_id || null : null,
        outcome.status,
          outcome.reason,
      );
    }
    if (typeof db.rpc === 'function') {
      const { error } = await db.rpc('finalize_form_structured_action', {
        p_tenant_id: tenantId, p_submission_id: submissionId, p_action_id: invocation.action.id,
        p_row_identity: rowIdentity, p_status: outcome.status === 'completed' ? 'completed' : 'failed',
        p_record_id: outcome.record_id || null, p_outcome: outcome,
        p_claim_token: invocation.claimToken,
      });
      if (error) throw error;
    }
    notes.push({ at: new Date().toISOString(), kind: 'structured_action', ...outcome });
  }
  const { error: noteError } = await db.from('form_submission').update({ processing_notes: notes })
    .eq('id', submissionId).eq('tenant_id', tenantId);
  if (noteError) throw noteError;
  const completedOutcomes = outcomes.filter(o => ['completed', 'already_completed'].includes(o.status));
  const failed = outcomes.filter(o => o.status === 'failed');
  const skipped = outcomes.filter(o => o.status === 'skipped');
  const incomplete = outcomes.filter(o => [
    'already_running',
    'primary_pipeline_output_unavailable',
  ].includes(o.reason));
  const firstMember = outcomes.find(o => o.entity_type === 'member' && o.record_id);
  const firstOrganization = outcomes.find(o => o.entity_type === 'organization' && o.record_id);
  return {
    success: failed.length === 0 && incomplete.length === 0,
    partial: (failed.length > 0 || incomplete.length > 0) && completedOutcomes.length > 0,
    structured_actions_version: contract.version,
    outcomes,
    completed_count: completedOutcomes.length,
    failed_count: failed.length,
    incomplete_count: incomplete.length,
    skipped_count: skipped.length,
    completed_primary_kinds: [...completedPrimaryKindSet],
    created_member_id: firstMember?.record_id || null,
    created_organization_id: firstOrganization?.record_id || null,
    organization_id: firstOrganization?.record_id || null,
  };
}

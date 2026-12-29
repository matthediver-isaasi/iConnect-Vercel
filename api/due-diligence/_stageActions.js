import { organizationNameError } from '../../shared/organizationNameValidation.js';

import { supabase } from '../_lib/database.js';
import { sendEmail } from '../_lib/emailService.js';
import { buildInboxDelivery } from '../_lib/transactionalInbox.js';
import { getTenantBaseUrl } from '../_lib/tenantBaseUrl.js';
import { resolveDdOwnerForSubmission } from '../_lib/ddOwner.js';
import { buildContractBracketPlaceholders, replaceContractBracketPlaceholders } from '../_lib/contractPlaceholders.js';
import { prepareMemberCustomPreferenceValue } from './_memberCustomMapping.js';
import { executeAffiliationReviewStage } from './_affiliationReviewStage.js';
import { resolveStaticTodayToken } from '../_lib/staticValueTokens.js';
import { classifyEmptyMappingSource, isEmptyMappingAnswer, summarizeMappingResults } from './_mappingEmptySource.js';
import {
  MEMBER_MAPPING_CORE_FIELDS,
  isOrganizationCoreField,
  validateMemberMappingAction,
  validateStageFieldMapping,
} from '../../shared/stageMemberMappingContract.js';
import {
  applyFieldMappingMutationWithFanout,
  dispatchFieldMappingWorkflowFanouts,
  enqueueFieldMappingWorkflowFanout,
} from './_fieldMappingWorkflowFanout.js';
import { 
  isZohoCrmConnected,
  lookupCountryInZoho,
  createZohoOrganization,
  updateZohoOrganization 
} from '../_lib/zohoCrmClient.js';

// Initialisation has a durable retry lifecycle. A failed read before an
// external action is known-safe to retry, while ordinary review transitions
// retain their existing best-effort behaviour and return an action result.
function shouldFailOnQueryError(options = {}) {
  return options.failOnQueryError === true || typeof options.onActionCompleted === 'function';
}

function createKnownQueryError(context, queryError) {
  const error = new Error(`${context}: ${queryError?.message || 'database error'}`);
  error.ddKnownQueryFailure = true;
  return error;
}

function isMissingRowError(error) {
  return error?.code === 'PGRST116';
}

function addQueryFailure(results, action, queryError, options, extra = {}) {
  const entry = {
    action,
    ...extra,
    status: 'error',
    error: queryError?.message || 'Database query failed',
    failure_kind: 'query',
  };
  results.push(entry);
  if (shouldFailOnQueryError(options)) {
    throw createKnownQueryError(`Could not load ${action} configuration`, queryError);
  }
  return entry;
}

function actionCheckpointKey(result) {
  if (!result || typeof result !== 'object') return null;
  const id = result.field_id
    || result.meeting_request_id
    || result.email_action_id
    || result.member_action_id
    || result.field_mapping_action_id
    || result.action_id;
  const prefix = {
    send_contract: 'contract',
    send_meeting_request: 'meeting',
    send_email_template: 'email',
    create_member: 'member',
    field_mapping: 'field_mapping',
    zoho_crm_create: 'zoho',
  }[result.action];
  return prefix && id ? `${prefix}:${id}` : null;
}

async function checkpointCompletedAction(options, result) {
  const actionKey = actionCheckpointKey(result);
  if (!actionKey || typeof options?.onActionCompleted !== 'function') return;
  try {
    await options.onActionCompleted(actionKey);
  } catch (error) {
    options.checkpointFailure = error;
    throw error;
  }
}

async function checkpointMemberCreation(options, memberActionId) {
  if (typeof options?.onActionCompleted !== 'function') return;
  try {
    await options.onActionCompleted(`member-created:${memberActionId}`);
  } catch (error) {
    options.checkpointFailure = error;
    throw error;
  }
}

async function sendStageEmail(options, payload) {
  return (options?.sendEmail || sendEmail)(payload);
}

function createEmailDeliveryError(emailResult) {
  const error = new Error(emailResult?.error || 'Email provider did not confirm delivery');
  if (emailResult?.ambiguousEffect === true) {
    error.ddAmbiguousEffect = true;
  }
  return error;
}

function pendingContractSigners(signers = []) {
  return signers.filter((signer) => !signer.sent_at);
}

function contractDeliveryStatus(sentCount, failedCount) {
  if (sentCount > 0 && failedCount > 0) return 'partial';
  return sentCount > 0 ? 'success' : 'failed';
}

function applyContractDelivery(signers, sentSignerEmails, now) {
  const sent = new Set(sentSignerEmails.map((email) => email.toLowerCase()));
  const updatedSigners = signers.map((signer) => (
    sent.has((signer.email || '').toLowerCase())
      ? { ...signer, sent_at: signer.sent_at || now, last_resent_at: now }
      : signer
  ));
  return {
    updatedSigners,
    allSignersSent: updatedSigners.length > 0
      && updatedSigners.every((signer) => signer.email && signer.sent_at),
  };
}

function createAmbiguousContractPersistenceError(queryError) {
  const error = new Error(
    `Could not persist contract signer delivery: ${queryError?.message || 'database error'}`,
  );
  error.ddAmbiguousFailure = true;
  return error;
}

function createAmbiguousZohoPersistenceError(context, queryError) {
  const error = new Error(`${context}: ${queryError?.message || 'database error'}`);
  error.ddAmbiguousEffect = true;
  return error;
}

// Helper to escape regex special characters
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Apply a value transformation. Mirrors FormBuilder's applyTransformation
// (api/forms/process-application.js) exactly so DD stage-action field mappings
// produce identical output for the same input/transformation.
function applyTransformation(value, transformation) {
  if (value === null || value === undefined) return value;
  const strValue = String(value);

  switch (transformation) {
    case 'trim':
      return strValue.trim();
    case 'uppercase':
      return strValue.toUpperCase();
    case 'lowercase':
      return strValue.toLowerCase();
    case 'titlecase':
      return strValue.replace(/\w\S*/g, (txt) => txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase());
    case 'extract_domain': {
      let domain = strValue.trim();
      if (domain.includes('@')) {
        domain = domain.split('@').pop() || domain;
      }
      domain = domain.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '');
      domain = domain.replace(/^www\./i, '');
      domain = domain.split(/[/?#]/)[0];
      return domain.toLowerCase() || strValue;
    }
    case 'extract_username':
      if (strValue.includes('@')) {
        return strValue.split('@')[0] || strValue;
      }
      return strValue;
    case 'first_word':
      return strValue.trim().split(/\s+/)[0] || strValue;
    case 'last_word': {
      const words = strValue.trim().split(/\s+/);
      return words[words.length - 1] || strValue;
    }
    case 'remove_spaces':
      return strValue.replace(/\s+/g, '');
    case 'numbers_only':
      return strValue.replace(/[^0-9]/g, '');
    case 'current_date':
      return new Date().toISOString().split('T')[0]; // Returns YYYY-MM-DD format
    case 'none':
    default:
      return strValue;
  }
}

// Build the set of candidate keys a value might be stored under for a given
// source field identifier. Looks up the form field definition (if provided) so
// id/name/key aliases all resolve to the same value. Only exact matches +
// the standard `field_<id>` prefix are considered — no substring matching.
function buildFieldKeyCandidates(sourceKey, sourceFormFields = []) {
  if (!sourceKey) return [];
  const candidates = new Set();
  candidates.add(String(sourceKey));
  candidates.add(`field_${sourceKey}`);
  const field = (sourceFormFields || []).find(
    (f) => f && (f.id === sourceKey || f.name === sourceKey || f.key === sourceKey)
  );
  if (field) {
    if (field.id) {
      candidates.add(String(field.id));
      candidates.add(`field_${field.id}`);
    }
    if (field.name) candidates.add(String(field.name));
    if (field.key) candidates.add(String(field.key));
  }
  return Array.from(candidates);
}

function lookupValueByCandidates(data, candidates) {
  if (!data) return { found: false, value: undefined, key: null };
  for (const k of candidates) {
    if (Object.prototype.hasOwnProperty.call(data, k) && data[k] !== undefined) {
      return { found: true, value: data[k], key: k };
    }
  }
  return { found: false, value: undefined, key: null };
}

// Shared merge helper used by create-member, field-mapping, and Zoho-CRM
// stage actions. Picks the correct value to use for a mapped source field:
//   - status === 'amended'  -> reviewed value (even if cleared/empty), so
//                              clearing a field via reviewer amendment is
//                              honoured.
//   - otherwise             -> original submission value, falling back to a
//                              reviewed value only when there is no original
//                              entry at all (covers due-diligence-only fields
//                              that never appear in the original submission).
// Returns { value, source, key } where source ∈
//   'amended' | 'original' | 'reviewed_fallback' | 'missing'.
export function resolveReviewedFieldValue({
  sourceFieldId,
  originalData = {},
  reviewedData = {},
  fieldReviewStatus = {},
  sourceFormFields = [],
}) {
  const candidates = buildFieldKeyCandidates(sourceFieldId, sourceFormFields);
  if (candidates.length === 0) {
    return { value: null, source: 'missing', key: null };
  }

  // Find a per-field review status entry across any candidate key
  let status = null;
  for (const k of candidates) {
    const s = fieldReviewStatus?.[k];
    if (s) {
      status = s;
      break;
    }
  }

  if (status === 'amended') {
    const r = lookupValueByCandidates(reviewedData, candidates);
    return {
      value: r.found ? r.value : null,
      source: 'amended',
      key: r.key || candidates[0],
    };
  }

  const o = lookupValueByCandidates(originalData, candidates);
  if (o.found) {
    return { value: o.value, source: 'original', key: o.key };
  }

  // No original entry — fall back to reviewed (e.g. due_diligence-only fields)
  const r = lookupValueByCandidates(reviewedData, candidates);
  if (r.found) {
    return { value: r.value, source: 'reviewed_fallback', key: r.key };
  }

  return { value: null, source: 'missing', key: candidates[0] };
}

// Short, log-safe preview of a resolved value (for per-field source logging)
function previewFieldValue(value) {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'object') {
    try {
      const s = JSON.stringify(value);
      return s.length > 80 ? `${s.slice(0, 80)}…` : s;
    } catch {
      return '[object]';
    }
  }
  const s = String(value);
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

// Replace [[placeholder]] style placeholders with actual values
function replaceDoubleBracketPlaceholders(text, placeholders) {
  if (!text) return text;
  let result = text;
  for (const [key, value] of Object.entries(placeholders)) {
    const placeholder = `[[${key}]]`;
    result = result.replace(new RegExp(escapeRegex(placeholder), 'g'), value || '');
  }
  return result;
}

// Fetch organization name from organization_id
async function getOrganizationName(organizationId) {
  if (!organizationId) return '';
  
  const { data: org } = await supabase
    .from('organization')
    .select('id, name')
    .eq('id', organizationId)
    .single();
  
  return org?.name || '';
}

async function addHistoryLogEntry(ddSubmissionId, tenantId, eventType, userEmail, details) {
  try {
    const { data: submission } = await supabase
      .from('form_submission_due_diligence')
      .select('history_log')
      .eq('id', ddSubmissionId)
      .eq('tenant_id', tenantId)
      .single();

    const historyLog = submission?.history_log || [];
    historyLog.push({
      timestamp: new Date().toISOString(),
      event_type: eventType,
      user_email: userEmail,
      details
    });

    await supabase
      .from('form_submission_due_diligence')
      .update({ history_log: historyLog })
      .eq('id', ddSubmissionId)
      .eq('tenant_id', tenantId);
  } catch (err) {
    console.error('[DD History] Failed to add log entry:', err);
  }
}

function extractContactFromFieldValue(fieldValue) {
  if (!fieldValue) return null;
  
  let contactData = fieldValue;
  if (typeof fieldValue === 'string') {
    try {
      contactData = JSON.parse(fieldValue);
    } catch {
      return null;
    }
  }
  
  const email = contactData.email;
  if (!email) return null;
  
  return {
    first_name: contactData.first_name || contactData.firstName || '',
    last_name: contactData.last_name || contactData.lastName || '',
    email: email,
    signed: false,
    added_at: new Date().toISOString()
  };
}

export async function executeContractSendingActions(contactFieldIds, ddSubmission, tenantId, triggeredBy, options = {}) {
  console.log('[DD Contract Send] === CONTRACT SENDING ACTIONS START ===');
  console.log('[DD Contract Send] Contact field IDs to process:', JSON.stringify(contactFieldIds));
  console.log('[DD Contract Send] DD submission ID:', ddSubmission?.id);
  console.log('[DD Contract Send] Form submission ID:', ddSubmission?.form_submission_id);
  console.log('[DD Contract Send] Tenant ID:', tenantId);
  console.log('[DD Contract Send] Triggered by:', triggeredBy);
  
  const results = [];
  
  if (!contactFieldIds || contactFieldIds.length === 0) {
    console.log('[DD Contract Send] No contact field IDs provided, returning empty results');
    return results;
  }

  const formSubmissionId = ddSubmission.form_submission_id;
  if (!formSubmissionId) {
    console.log('[DD Contract Send] No form submission ID, skipping contract sending');
    for (const fieldId of contactFieldIds) {
      results.push({ action: 'send_contract', field_id: fieldId, status: 'requires_attention', reason: 'Form submission is missing' });
    }
    return results;
  }

  try {
    const formId = ddSubmission.form_submission?.form_id || ddSubmission.form_id;
    console.log('[DD Contract Send] Initial form ID from ddSubmission:', formId);
    
    const { data: formSubmission, error: subError } = await supabase
      .from('form_submission')
      .select('form_id, submission_data, organization_id')
      .eq('id', formSubmissionId)
      .eq('tenant_id', tenantId)
      .single();
    
    if (subError || !formSubmission) {
      console.error('[DD Contract Send] Could not find form submission:', subError);
      addQueryFailure(results, 'send_contract', subError || { message: 'Form submission not found' }, options);
      return results;
    }
    
    console.log('[DD Contract Send] Form submission found, form_id:', formSubmission.form_id, 'org_id:', formSubmission.organization_id);
    console.log('[DD Contract Send] Submission has data keys:', Object.keys(formSubmission.submission_data || {}).length);
    
    if (!formId) {
      ddSubmission.form_id = formSubmission.form_id;
    }

    const { data: sourceForm, error: formError } = await supabase
      .from('form')
      .select('id, fields, name')
      .eq('id', formSubmission.form_id || ddSubmission.form_id)
      .single();

    if (formError || !sourceForm) {
      console.error('[DD Contract Send] Could not find source form:', formError);
      addQueryFailure(results, 'send_contract', formError || { message: 'Source form not found' }, options);
      return results;
    }
    
    console.log('[DD Contract Send] Source form found:', sourceForm.name, 'with', (sourceForm.fields || []).length, 'fields');

    const { data: tenant } = await supabase
      .from('tenant')
      .select('slug')
      .eq('id', tenantId)
      .single();

    const baseUrl = getTenantBaseUrl(tenant?.slug || null);

    const { data: contractInstances, error: instancesError } = await supabase
      .from('contract_instance')
      .select('*')
      .eq('form_submission_id', formSubmissionId)
      .eq('tenant_id', tenantId);

    if (instancesError) {
      console.error('[DD Stage Actions] Error fetching contract instances:', instancesError);
      addQueryFailure(results, 'send_contract', instancesError, options);
      return results;
    }

    for (const fieldId of contactFieldIds) {
      if (options.completedActionKeys?.has(`contract:${fieldId}`)) {
        continue;
      }
      console.log('[DD Contract Send] --- Processing field:', fieldId);
      const field = (sourceForm.fields || []).find(f => f.id === fieldId || f.name === fieldId);
      
      console.log('[DD Contract Send] Field lookup result:', field ? `Found: ${field.label} (type: ${field.type}, contract_form_id: ${field.contract_form_id})` : 'NOT FOUND');
      
      if (!field || field.type !== 'contact' || !field.contract_form_id) {
        console.log('[DD Contract Send] Field skipped - field exists:', !!field, 'type:', field?.type, 'contract_form_id:', field?.contract_form_id);
        results.push({
          action: 'send_contract',
          field_id: fieldId,
          status: 'requires_attention',
          reason: 'Field not found or not a contract contact field'
        });
        continue;
      }

      let contractInstance = contractInstances?.find(
        ci => ci.source_contact_field_id === fieldId && ci.form_id === field.contract_form_id
      );
      
      console.log('[DD Contract Send] Existing contract instance for this field:', contractInstance?.id || 'None');

      if (!contractInstance) {
        const candidateInstances = (contractInstances || []).filter(
          ci => ci.form_id === field.contract_form_id && !ci.sent_at && !ci.source_contact_field_id
        );
        console.log('[DD Contract Send] Candidate unsent instances:', candidateInstances.length);
        if (candidateInstances.length === 1) {
          contractInstance = candidateInstances[0];
        } else if (candidateInstances.length > 1) {
          results.push({
            action: 'send_contract',
            field_id: fieldId,
            field_label: field.label || field.name,
            status: 'requires_attention',
            reason: 'Multiple matching contract instances found - unable to determine correct one'
          });
          continue;
        }
      }

      if (!contractInstance) {
        console.log('[DD Contract Send] No existing contract instance, creating new one');
        const formValues = formSubmission.submission_data || {};
        const fieldKey = field.name || field.id;
        const fieldValue = formValues[fieldKey] || formValues[field.id];
        
        console.log('[DD Contract Send] Looking for signer data in field key:', fieldKey, 'or', field.id);
        console.log('[DD Contract Send] Field value found:', JSON.stringify(fieldValue));
        
        const signerData = extractContactFromFieldValue(fieldValue);
        console.log('[DD Contract Send] Extracted signer data:', JSON.stringify(signerData));
        
        if (!signerData) {
          console.log('[DD Contract Send] No signer data extracted, skipping');
          results.push({
            action: 'send_contract',
            field_id: fieldId,
            field_label: field.label || field.name,
            status: 'requires_attention',
            reason: 'No contact data found in form submission for this field'
          });
          continue;
        }
        
        const { data: contractFormForSettings, error: settingsError } = await supabase
          .from('form')
          .select('contract_settings')
          .eq('id', field.contract_form_id)
          .single();
        if (settingsError || !contractFormForSettings) {
          addQueryFailure(results, 'send_contract', settingsError || { message: 'Contract form settings not found' }, options, {
            field_id: fieldId,
          });
          continue;
        }

        const timeoutDays = contractFormForSettings?.contract_settings?.timeout_days || 30;
        
        const { data: newInstance, error: createError } = await supabase
          .from('contract_instance')
          .insert({
            tenant_id: tenantId,
            form_id: field.contract_form_id,
            form_submission_id: formSubmissionId,
            organization_id: formSubmission.organization_id,
            source_contact_field_id: fieldId,
            signers: [signerData],
            status: 'draft',
            timeout_days: timeoutDays,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          })
          .select()
          .single();
        
        if (createError || !newInstance) {
          console.error('[DD Stage Actions] Failed to create contract instance:', createError);
          results.push({
            action: 'send_contract',
            field_id: fieldId,
            field_label: field.label || field.name,
            status: 'failed',
            reason: 'Failed to create contract instance'
          });
          continue;
        }
        
        console.log(`[DD Contract Send] Created contract instance ${newInstance.id} for field ${fieldId}, signer email: ${signerData?.email}`);
        contractInstance = newInstance;
      }

      console.log('[DD Contract Send] Contract instance to process:', contractInstance.id, 'status:', contractInstance.status, 'sent_at:', contractInstance.sent_at);
      
      if (contractInstance.sent_at) {
        results.push({
          action: 'send_contract',
          field_id: fieldId,
          field_label: field.label || field.name,
          contract_instance_id: contractInstance.id,
          status: 'skipped',
          reason: 'Contract already sent'
        });
        continue;
      }

      const { data: contractForm, error: contractFormError } = await supabase
        .from('form')
        .select('id, name, slug, contract_settings')
        .eq('id', field.contract_form_id)
        .single();

      if (contractFormError || !contractForm) {
        results.push({
          action: 'send_contract',
          field_id: fieldId,
          field_label: field.label || field.name,
          contract_instance_id: contractInstance.id,
          status: 'failed',
          reason: 'Contract form not found'
        });
        continue;
      }

      const initialTemplateId = contractForm.contract_settings?.initial_email_template_id;
      console.log('[DD Contract Send] Contract form:', contractForm.name, 'initial_email_template_id:', initialTemplateId);
      
      if (!initialTemplateId) {
        console.log('[DD Contract Send] No initial email template configured, skipping');
        results.push({
          action: 'send_contract',
          field_id: fieldId,
          field_label: field.label || field.name,
          contract_instance_id: contractInstance.id,
          status: 'requires_attention',
          reason: 'No initial email template configured for contract form'
        });
        continue;
      }

      const { data: emailTemplate, error: templateError } = await supabase
        .from('email_template')
        .select('*')
        .eq('id', initialTemplateId)
        .eq('tenant_id', tenantId)
        .single();

      if (templateError || !emailTemplate) {
        console.log('[DD Contract Send] Email template not found:', initialTemplateId, 'error:', templateError?.message);
        results.push({
          action: 'send_contract',
          field_id: fieldId,
          field_label: field.label || field.name,
          contract_instance_id: contractInstance.id,
          status: 'failed',
          reason: 'Email template not found'
        });
        continue;
      }
      
      console.log('[DD Contract Send] Email template found:', emailTemplate.name);

      const signers = contractInstance.signers || [];
      const pendingSigners = pendingContractSigners(signers);
      console.log('[DD Contract Send] Signers to process:', signers.length, 'pending:', pendingSigners.length);
      let sentCount = 0;
      let failedCount = 0;
      const sentSignerEmails = [];
      const persistConfirmedSignerDelivery = async () => {
        if (sentCount === 0) return;
        const now = new Date().toISOString();
        const { updatedSigners, allSignersSent } = applyContractDelivery(
          signers,
          sentSignerEmails,
          now,
        );
        const { error: instanceUpdateError } = await supabase
          .from('contract_instance')
          .update({
            signers: updatedSigners,
            // Only full delivery marks the contract instance sent. A partial
            // delivery is persisted on individual signers and can be retried.
            sent_at: allSignersSent ? (contractInstance.sent_at || now) : null,
            status: 'out_for_signing',
            updated_at: now
          })
          .eq('id', contractInstance.id)
          .eq('tenant_id', tenantId);
        if (instanceUpdateError) {
          // Delivery may already have succeeded. Without the signer-level
          // record a retry could resend it, so this is deliberately ambiguous
          // rather than a safe query retry.
          throw createAmbiguousContractPersistenceError(instanceUpdateError);
        }
      };

      // Fetch organization name for [[organization.name]] placeholder
      const organizationName = await getOrganizationName(formSubmission.organization_id);
      
      // Fetch tenant name for [[tenant.name]] placeholder
      const { data: tenantData, error: tenantError } = await supabase
        .from('tenant')
        .select('name')
        .eq('id', tenantId)
        .single();
      if (tenantError || !tenantData) {
        addQueryFailure(results, 'send_contract', tenantError || { message: 'Workspace not found' }, options, {
          field_id: fieldId,
        });
        continue;
      }
      const tenantName = tenantData?.name || '';

      for (const signer of pendingSigners) {
        if (!signer.email) {
          failedCount++;
          continue;
        }

        const signingUrl = `${baseUrl}/FormView?slug=${contractForm.slug}&contract_instance=${contractInstance.id}&signer_email=${encodeURIComponent(signer.email)}`;

        let subject = emailTemplate.subject || 'Contract for Signing';
        let body = emailTemplate.body || '';

        const signerFirstName = signer.first_name || signer.name?.split(' ')[0] || '';
        const signerLastName = signer.last_name || signer.name?.split(' ').slice(1).join(' ') || '';
        const signerFullName = signer.name || [signerFirstName, signerLastName].filter(Boolean).join(' ') || '';

        // Replace {{...}} style placeholders
        subject = subject
          .replace(/\{\{signer_name\}\}/gi, signerFullName)
          .replace(/\{\{signer_first_name\}\}/gi, signerFirstName)
          .replace(/\{\{signer_last_name\}\}/gi, signerLastName)
          .replace(/\{\{signer_email\}\}/gi, signer.email)
          .replace(/\{\{contract_name\}\}/gi, contractForm.name)
          .replace(/\{\{sign_url\}\}/gi, signingUrl)
          .replace(/\{\{signing_url\}\}/gi, signingUrl)
          .replace(/\{\{sign_link\}\}/gi, `<a href="${signingUrl}">Click here to sign</a>`)
          .replace(/\{\{signing_link\}\}/gi, `<a href="${signingUrl}">Click here to sign</a>`);

        body = body
          .replace(/\{\{signer_name\}\}/gi, signerFullName)
          .replace(/\{\{signer_first_name\}\}/gi, signerFirstName)
          .replace(/\{\{signer_last_name\}\}/gi, signerLastName)
          .replace(/\{\{signer_email\}\}/gi, signer.email)
          .replace(/\{\{contract_name\}\}/gi, contractForm.name)
          .replace(/\{\{sign_url\}\}/gi, signingUrl)
          .replace(/\{\{signing_url\}\}/gi, signingUrl)
          .replace(/\{\{sign_link\}\}/gi, `<a href="${signingUrl}">Click here to sign</a>`)
          .replace(/\{\{signing_link\}\}/gi, `<a href="${signingUrl}">Click here to sign</a>`);

        // Resolve dd_owner for contract emails (shared helper)
        const { ownerName: contractOwnerName, ownerEmail: contractOwnerEmail } = await resolveDdOwnerForSubmission({
          supabase,
          tenantId,
          formSubmissionId,
          formId: formSubmission.form_id || ddSubmission.form_id,
        });
        subject = subject
          .replace(/\{\{dd_owner\}\}/gi, contractOwnerName)
          .replace(/\{\{dd_owner_email\}\}/gi, contractOwnerEmail);
        body = body
          .replace(/\{\{dd_owner\}\}/gi, contractOwnerName)
          .replace(/\{\{dd_owner_email\}\}/gi, contractOwnerEmail);

        // Replace [[...]] style placeholders (e.g., [[organization.name]], [[tenant.name]])
        // via the shared contract helper so every send path resolves the same set.
        const doubleBracketPlaceholders = await buildContractBracketPlaceholders({
          supabase,
          tenantId,
          organizationName,
          tenantName,
          signer: { name: signerFullName, first_name: signerFirstName, last_name: signerLastName, email: signer.email },
          contractName: contractForm.name,
          ownerName: contractOwnerName,
        });
        subject = replaceContractBracketPlaceholders(subject, doubleBracketPlaceholders);
        body = replaceContractBracketPlaceholders(body, doubleBracketPlaceholders);

        try {
          const inboxDelivery = await buildInboxDelivery({
            tenantId,
            email: signer.email,
            labelKey: 'automations',
          });
          const emailResult = await sendStageEmail(options, {
            to: signer.email,
            subject,
            html: body,
            from: emailTemplate.from_email,
            replyTo: emailTemplate.reply_to,
            tenantId,
            inboxDelivery
          });
          if (!emailResult?.success) throw createEmailDeliveryError(emailResult);
          sentCount++;
          sentSignerEmails.push(signer.email.toLowerCase());
          console.log(`[DD Stage Actions] Sent contract to ${signer.email}`);
        } catch (emailError) {
          if (emailError.ddAmbiguousEffect) {
            // Persist every provider-confirmed signer before surfacing the
            // unknown outcome for manual review.
            await persistConfirmedSignerDelivery();
            throw emailError;
          }
          failedCount++;
          console.error(`[DD Stage Actions] Failed to send to ${signer.email}:`, emailError);
        }
      }

      if (sentCount > 0) {
        await persistConfirmedSignerDelivery();
      }

      const resultEntry = {
        action: 'send_contract',
        field_id: fieldId,
        field_label: field.label || field.name,
        contract_instance_id: contractInstance.id,
        status: contractDeliveryStatus(sentCount, failedCount),
        sent_count: sentCount,
        failed_count: failedCount
      };
      results.push(resultEntry);

      if (sentCount > 0) {
        await addHistoryLogEntry(ddSubmission.id, tenantId, 'contract_sent', triggeredBy, {
          contract_name: contractForm?.name,
          signers: sentSignerEmails,
          sent_count: sentCount
        });
      }
      if (resultEntry.status === 'success') {
        await checkpointCompletedAction(options, resultEntry);
      }
    }
  } catch (error) {
    console.error('[DD Contract Send] ERROR executing contract sending:', error);
    console.error('[DD Contract Send] Error stack:', error.stack);
    if (error.ddKnownQueryFailure || error.ddAmbiguousFailure || error.ddAmbiguousEffect || options.checkpointFailure) throw error;
    results.push({
      action: 'send_contract',
      status: 'error',
      error: error.message
    });
  }

  console.log('[DD Contract Send] === CONTRACT SENDING ACTIONS END ===');
  console.log('[DD Contract Send] Total results:', results.length);
  console.log('[DD Contract Send] Results summary:', JSON.stringify(results));
  return results;
}

export async function executeMeetingRequestActions(stageId, ddSubmission, tenantId, triggeredBy, options = {}) {
  const { selectedAgentId } = options;
  const results = [];
  
  console.log('[DD Meeting Request] ========== START executeMeetingRequestActions ==========');
  console.log('[DD Meeting Request] Params:', { stageId, tenantId, triggeredBy, selectedAgentId });
  console.log('[DD Meeting Request] ddSubmission ID:', ddSubmission?.id);
  console.log('[DD Meeting Request] form_submission_id:', ddSubmission?.form_submission_id);
  
  try {
    // Fetch meeting request configs for this stage
    console.log('[DD Meeting Request] Querying stage_meeting_request for stageId:', stageId, 'tenantId:', tenantId);
    // First look up the form for this submission so we can scope by form_id.
    let scopedFormId = null;
    if (ddSubmission?.form_submission_id) {
      const { data: subRow, error: subRowError } = await supabase
        .from('form_submission')
        .select('form_id')
        .eq('id', ddSubmission.form_submission_id)
        .eq('tenant_id', tenantId)
        .single();
      if (subRowError) {
        addQueryFailure(results, 'send_meeting_request', subRowError, options);
        return results;
      }
      scopedFormId = subRow?.form_id || null;
    }

    let mrQuery = supabase
      .from('stage_meeting_request')
      .select(`
        *,
        meeting_template:meeting_template_id (
          id, name, slug, duration_minutes, meeting_type, email_template_id
        )
      `)
      .eq('due_diligence_stage_id', stageId)
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true });

    if (scopedFormId) {
      // Form-scoped rows take precedence; fall back to legacy form_id IS NULL
      // rows below if no form-scoped match exists.
      mrQuery = mrQuery.eq('form_id', scopedFormId);
    }

    let { data: meetingRequests, error: mrError } = await mrQuery;

    if (!mrError && scopedFormId && (!meetingRequests || meetingRequests.length === 0)) {
      const legacy = await supabase
        .from('stage_meeting_request')
        .select(`
          *,
          meeting_template:meeting_template_id (
            id, name, slug, duration_minutes, meeting_type, email_template_id
          )
        `)
        .eq('due_diligence_stage_id', stageId)
        .eq('tenant_id', tenantId)
        .is('form_id', null)
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      if (legacy.error) {
        addQueryFailure(results, 'send_meeting_request', legacy.error, options);
        return results;
      }
      meetingRequests = legacy.data;
    }

    if (mrError) {
      console.log('[DD Meeting Request] Query error:', mrError);
      addQueryFailure(results, 'send_meeting_request', mrError, options);
      return results;
    }
    if (!meetingRequests || meetingRequests.length === 0) {
      console.log('[DD Meeting Request] No meeting request configs found for this stage. Returning empty results.');
      return results;
    }
    console.log('[DD Meeting Request] Found', meetingRequests.length, 'meeting request config(s):', meetingRequests.map(m => ({ id: m.id, template_id: m.meeting_template_id, template_name: m.meeting_template?.name })));

    const formSubmissionId = ddSubmission.form_submission_id;
    if (!formSubmissionId) {
      console.log('[DD Stage Actions] No form submission ID, skipping meeting requests');
      results.push(...meetingRequests.map(mr => ({
        action: 'send_meeting_request', meeting_request_id: mr.id,
        status: 'requires_attention', reason: 'Form submission is missing',
      })));
      return results;
    }

    // Get form submission data
    const { data: formSubmission, error: subError } = await supabase
      .from('form_submission')
      .select('form_id, submission_data, organization_id')
      .eq('id', formSubmissionId)
      .eq('tenant_id', tenantId)
      .single();

    if (subError || !formSubmission) {
      console.error('[DD Stage Actions] Could not find form submission:', subError);
      addQueryFailure(results, 'send_meeting_request', subError || { message: 'Form submission not found' }, options);
      return results;
    }

    // Get tenant info for base URL
    const { data: tenant } = await supabase
      .from('tenant')
      .select('slug')
      .eq('id', tenantId)
      .single();

    const baseUrl = getTenantBaseUrl(tenant?.slug || null);

    for (const mr of meetingRequests) {
      if (options.completedActionKeys?.has(`meeting:${mr.id}`)) {
        continue;
      }
      const template = mr.meeting_template;
      if (!template) {
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          status: 'requires_attention',
          reason: 'Meeting template not found'
        });
        continue;
      }

      // Get recipient email from form values
      const formValues = formSubmission.submission_data || {};
      const recipientEmail = formValues[mr.recipient_email_field];
      const firstName = mr.first_name_field ? formValues[mr.first_name_field] : null;

      if (!recipientEmail) {
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          template_name: template.name,
          status: 'requires_attention',
          reason: `No email found in field: ${mr.recipient_email_field}`
        });
        continue;
      }

      // Get email template if configured
      if (!template.email_template_id) {
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          template_name: template.name,
          status: 'requires_attention',
          reason: 'No email template configured for meeting type'
        });
        continue;
      }

      const { data: emailTemplate, error: templateError } = await supabase
        .from('email_template')
        .select('*')
        .eq('id', template.email_template_id)
        .eq('tenant_id', tenantId)
        .single();

      if (templateError || !emailTemplate) {
        if (templateError && !isMissingRowError(templateError)) {
          addQueryFailure(results, 'send_meeting_request', templateError, options, {
            meeting_request_id: mr.id,
            template_name: template.name,
          });
          continue;
        }
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          template_name: template.name,
          status: 'requires_attention',
          reason: 'Email template not found',
        });
        continue;
      }

      // Find a booking agent assigned to this template
      const { data: agentAssignments, error: assignmentsError } = await supabase
        .from('agent_meeting_template')
        .select('identity_id')
        .eq('meeting_template_id', template.id)
        .eq('tenant_id', tenantId);
      if (assignmentsError) {
        addQueryFailure(results, 'send_meeting_request', assignmentsError, options, {
          meeting_request_id: mr.id,
          template_name: template.name,
        });
        continue;
      }

      if (!agentAssignments || agentAssignments.length === 0) {
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          template_name: template.name,
          status: 'requires_attention',
          reason: 'No booking agents assigned to this meeting type'
        });
        continue;
      }

      // Use selected agent if provided and valid, otherwise use first available
      let agentId = agentAssignments[0].identity_id;
      console.log('[DD Meeting Request] Agent assignments:', agentAssignments.map(a => a.identity_id));
      console.log('[DD Meeting Request] selectedAgentId from options:', selectedAgentId);
      if (selectedAgentId) {
        const selectedAssignment = agentAssignments.find(a => a.identity_id === selectedAgentId);
        if (selectedAssignment) {
          agentId = selectedAgentId;
          console.log('[DD Meeting Request] Using selected agent:', agentId);
        } else {
          console.log('[DD Meeting Request] Selected agent not in assignments, using first:', agentId);
        }
      } else {
        console.log('[DD Meeting Request] No agent selected, using first:', agentId);
      }
      // Get member_id from tenant_membership, then look up member data
      const { data: agentMembership, error: membershipError } = await supabase
        .from('tenant_membership')
        .select('identity_id, member_id')
        .eq('identity_id', agentId)
        .eq('tenant_id', tenantId)
        .single();
      if (membershipError) {
        addQueryFailure(results, 'send_meeting_request', membershipError, options, {
          meeting_request_id: mr.id,
          template_name: template.name,
        });
        continue;
      }

      if (!agentMembership?.member_id) {
        console.log('[DD Meeting Request] SKIPPING - Agent has no member_id');
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          template_name: template.name,
          status: 'requires_attention',
          reason: 'Booking agent is not linked to a member'
        });
        continue;
      }

      // Look up member data (name, handle)
      const { data: agentMember, error: memberError } = await supabase
        .from('member')
        .select('id, first_name, last_name, email, handle')
        .eq('id', agentMembership.member_id)
        .single();
      if (memberError) {
        addQueryFailure(results, 'send_meeting_request', memberError, options, {
          meeting_request_id: mr.id,
          template_name: template.name,
        });
        continue;
      }

      console.log('[DD Meeting Request] Agent member lookup result:', { 
        agentId, 
        member_id: agentMembership.member_id,
        found: !!agentMember, 
        handle: agentMember?.handle,
        name: agentMember ? `${agentMember.first_name} ${agentMember.last_name}` : null
      });
      
      if (!agentMember?.handle) {
        console.log('[DD Meeting Request] SKIPPING - Agent member has no handle');
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          template_name: template.name,
          status: 'requires_attention',
          reason: 'Booking agent has no handle configured'
        });
        continue;
      }

      // Build base booking URL using member handle
      const baseBookingUrl = `${baseUrl}/book/${encodeURIComponent(agentMember.handle)}?meeting=${encodeURIComponent(template.slug)}`;
      const agentName = [agentMember.first_name, agentMember.last_name].filter(Boolean).join(' ') || 'Team Member';
      
      // Keep agentIdentity-like object for backward compatibility with history logging
      const agentIdentity = {
        first_name: agentMember.first_name,
        last_name: agentMember.last_name,
        email: agentMember.email
      };
      const normalizedEmail = recipientEmail.toLowerCase();

      // Create tracking record FIRST to get the ID for the booking URL
      const { data: trackingRecord, error: trackingError } = await supabase
        .from('dd_meeting_request')
        .insert({
          tenant_id: tenantId,
          form_submission_id: formSubmissionId,
          stage_meeting_request_id: mr.id,
          meeting_template_id: template.id,
          agent_identity_id: agentId,
          recipient_email: normalizedEmail,
          recipient_first_name: firstName || null,
          recipient_last_name: null,
          status: 'pending',
          sent_at: null, // Will update after sending
          booking_url: baseBookingUrl,
          is_original: true
        })
        .select()
        .single();
      
      if (trackingError) {
        console.error('[DD Stage Actions] Failed to create meeting request tracking record:', trackingError);
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          template_name: template.name,
          recipient_email: recipientEmail,
          status: 'error',
          error: 'Failed to create tracking record'
        });
        continue;
      }

      // Build final booking URL with tracking ID
      const bookingUrl = `${baseBookingUrl}&dd_request=${trackingRecord.id}`;
      
      // Update the tracking record with the final booking URL
      await supabase
        .from('dd_meeting_request')
        .update({ booking_url: bookingUrl })
        .eq('id', trackingRecord.id);

      // Prepare email content
      let subject = emailTemplate.subject || 'Meeting Invitation';
      let body = emailTemplate.body || '';

      // Replace placeholders (use 'there' as fallback for empty names in greetings)
      const recipientName = firstName || 'there';
      subject = subject
        .replace(/\{\{recipient_name\}\}/gi, recipientName)
        .replace(/\{\{recipient_email\}\}/gi, normalizedEmail)
        .replace(/\{\{meeting_type\}\}/gi, template.name)
        .replace(/\{\{duration\}\}/gi, `${template.duration_minutes} minutes`)
        .replace(/\{\{agent_name\}\}/gi, agentName)
        .replace(/\{\{booking_url\}\}/gi, bookingUrl)
        .replace(/\{\{booking_link\}\}/gi, `<a href="${bookingUrl}">Book a meeting</a>`);

      // Resolve dd_owner for meeting request emails (shared helper)
      const { ownerName: meetingOwnerName, ownerEmail: meetingOwnerEmail } = await resolveDdOwnerForSubmission({
        supabase,
        tenantId,
        formSubmissionId,
        formId: formSubmission.form_id,
      });

      subject = subject
        .replace(/\{\{dd_owner\}\}/gi, meetingOwnerName)
        .replace(/\{\{dd_owner_email\}\}/gi, meetingOwnerEmail);

      body = body
        .replace(/\{\{recipient_name\}\}/gi, recipientName)
        .replace(/\{\{recipient_email\}\}/gi, normalizedEmail)
        .replace(/\{\{meeting_type\}\}/gi, template.name)
        .replace(/\{\{duration\}\}/gi, `${template.duration_minutes} minutes`)
        .replace(/\{\{agent_name\}\}/gi, agentName)
        .replace(/\{\{booking_url\}\}/gi, bookingUrl)
        .replace(/\{\{booking_link\}\}/gi, `<a href="${bookingUrl}">Book a meeting</a>`)
        .replace(/\{\{dd_owner\}\}/gi, meetingOwnerName)
        .replace(/\{\{dd_owner_email\}\}/gi, meetingOwnerEmail);

      try {
        console.log('[DD Meeting Request] About to send email:', {
          to: normalizedEmail,
          subject,
          from: emailTemplate.from_email,
          bookingUrl
        });
        const emailResult = await sendStageEmail(options, {
          to: normalizedEmail,
          subject,
          html: body,
          from: emailTemplate.from_email,
          replyTo: emailTemplate.reply_to,
          tenantId
        });
        if (!emailResult?.success) throw createEmailDeliveryError(emailResult);
        console.log('[DD Meeting Request] Email sent successfully!');

        // Update tracking record with sent_at timestamp
        await supabase
          .from('dd_meeting_request')
          .update({ sent_at: new Date().toISOString() })
          .eq('id', trackingRecord.id);

        console.log(`[DD Stage Actions] Sent meeting invitation to ${recipientEmail} for ${template.name}`);
        console.log(`[DD Stage Actions] Created tracking record ${trackingRecord.id} for meeting request`);
        
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          tracking_id: trackingRecord?.id,
          template_name: template.name,
          recipient_email: recipientEmail,
          status: 'success'
        });

        await addHistoryLogEntry(ddSubmission.id, tenantId, 'meeting_request_sent', triggeredBy, {
          template_name: template.name,
          recipient: recipientEmail,
          agent_name: agentIdentity?.first_name ? `${agentIdentity.first_name} ${agentIdentity.last_name || ''}`.trim() : agentIdentity?.email
        });
        await checkpointCompletedAction(options, results[results.length - 1]);
      } catch (emailError) {
        console.error(`[DD Stage Actions] Failed to send meeting invitation to ${recipientEmail}:`, emailError);
        if (emailError.ddAmbiguousEffect || options.checkpointFailure) throw emailError;
        results.push({
          action: 'send_meeting_request',
          meeting_request_id: mr.id,
          template_name: template.name,
          recipient_email: recipientEmail,
          status: 'error',
          error: emailError.message
        });
      }
    }
  } catch (error) {
    console.error('[DD Stage Actions] Error executing meeting request actions:', error);
    if (error.ddKnownQueryFailure || error.ddAmbiguousEffect || options.checkpointFailure) throw error;
    results.push({
      action: 'send_meeting_request',
      status: 'error',
      error: error.message
    });
  }

  return results;
}

export async function executeEmailTemplateActions(stageId, ddSubmission, tenantId, triggeredBy, options = {}) {
  const { customMessage } = options;
  const results = [];
  
  console.log('[DD Email Action] ========== START executeEmailTemplateActions ==========');
  console.log('[DD Email Action] customMessage from options:', customMessage);
  console.log('[DD Email Action] Params:', { stageId, tenantId, triggeredBy });
  console.log('[DD Email Action] ddSubmission ID:', ddSubmission?.id);
  console.log('[DD Email Action] form_submission_id:', ddSubmission?.form_submission_id);
  
  try {
    const formSubmissionId = ddSubmission.form_submission_id;
    if (!formSubmissionId) {
      console.log('[DD Email Action] No form submission ID, skipping email actions');
      results.push({ action: 'send_email_template', status: 'requires_attention', reason: 'Form submission is missing' });
      return results;
    }

    // Get form submission data first to determine form_id
    const { data: formSubmission, error: subError } = await supabase
      .from('form_submission')
      .select('form_id, submission_data, organization_id')
      .eq('id', formSubmissionId)
      .eq('tenant_id', tenantId)
      .single();

    if (subError || !formSubmission) {
      console.error('[DD Email Action] Could not find form submission:', subError);
      addQueryFailure(results, 'send_email_template', subError || { message: 'Form submission not found' }, options);
      return results;
    }

    const formId = formSubmission.form_id;

    const organizationName = await getOrganizationName(formSubmission.organization_id);

    const { data: tenantInfo } = await supabase
      .from('tenant')
      .select('name, slug')
      .eq('id', tenantId)
      .single();
    const tenantName = tenantInfo?.name || '';

    // Resolve owner name + email via shared helper
    const { ownerName, ownerEmail } = await resolveDdOwnerForSubmission({
      supabase,
      tenantId,
      formSubmissionId,
      formId,
    });

    console.log('[DD Email Action] Querying stage_email_action for stageId:', stageId, 'tenantId:', tenantId, 'formId:', formId);
    
    // Fetch email action configs for this stage AND form
    // First try to find form-specific actions, then fall back to global actions (form_id is null)
    let { data: emailActions, error: eaError } = await supabase
      .from('stage_email_action')
      .select(`
        *,
        email_template:email_template_id (
          id, name, subject, body, from_email, reply_to
        )
      `)
      .eq('due_diligence_stage_id', stageId)
      .eq('tenant_id', tenantId)
      .eq('form_id', formId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true });

    if (eaError) {
      console.log('[DD Email Action] Query error:', eaError);
      addQueryFailure(results, 'send_email_template', eaError, options);
      return results;
    }
    
    // If no form-specific actions found, check for global actions (form_id is null)
    if (!emailActions || emailActions.length === 0) {
      console.log('[DD Email Action] No form-specific email actions found, checking for global actions (form_id is null)');
      const { data: globalActions, error: globalError } = await supabase
        .from('stage_email_action')
        .select(`
          *,
          email_template:email_template_id (
            id, name, subject, body, from_email, reply_to
          )
        `)
        .eq('due_diligence_stage_id', stageId)
        .eq('tenant_id', tenantId)
        .is('form_id', null)
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      
      if (globalError) {
        addQueryFailure(results, 'send_email_template', globalError, options);
        return results;
      }
      if (globalActions && globalActions.length > 0) {
        console.log('[DD Email Action] Found', globalActions.length, 'global email action config(s) - WARNING: These may have incorrect field mappings for this form');
        emailActions = globalActions;
      }
    }
    
    if (!emailActions || emailActions.length === 0) {
      console.log('[DD Email Action] No email action configs found for this stage/form. Returning empty results.');
      return results;
    }
    console.log('[DD Email Action] Found', emailActions.length, 'email action config(s):', emailActions.map(ea => ({ id: ea.id, form_id: ea.form_id, template_id: ea.email_template_id, template_name: ea.email_template?.name })));

    for (const ea of emailActions) {
      if (options.completedActionKeys?.has(`email:${ea.id}`)) {
        continue;
      }
      const template = ea.email_template;
      if (!template) {
        results.push({
          action: 'send_email_template',
          email_action_id: ea.id,
          status: 'requires_attention',
          reason: 'Email template not found'
        });
        continue;
      }

      // Get recipient email from form values - try both field id and name
      const formValues = formSubmission.submission_data || {};
      let recipientEmail = formValues[ea.recipient_email_field] || formValues[`field_${ea.recipient_email_field}`];
      
      // If still not found, try to find field by searching common patterns
      if (!recipientEmail) {
        const emailFieldKey = Object.keys(formValues).find(key => 
          key === ea.recipient_email_field || 
          key.includes(ea.recipient_email_field) ||
          key.endsWith(`_${ea.recipient_email_field}`)
        );
        if (emailFieldKey) {
          recipientEmail = formValues[emailFieldKey];
        }
      }
      
      // Handle contact field type (email might be nested in an object)
      if (typeof recipientEmail === 'object' && recipientEmail !== null) {
        recipientEmail = recipientEmail.email || null;
      }
      
      // Get recipient name with same fallback logic
      let recipientName = null;
      if (ea.recipient_name_field) {
        recipientName = formValues[ea.recipient_name_field] || formValues[`field_${ea.recipient_name_field}`];
        if (!recipientName) {
          const nameFieldKey = Object.keys(formValues).find(key => 
            key === ea.recipient_name_field || 
            key.includes(ea.recipient_name_field) ||
            key.endsWith(`_${ea.recipient_name_field}`)
          );
          if (nameFieldKey) {
            recipientName = formValues[nameFieldKey];
          }
        }
      }

      if (!recipientEmail) {
        results.push({
          action: 'send_email_template',
          email_action_id: ea.id,
          template_name: template.name,
          status: 'requires_attention',
          reason: `No email found in field: ${ea.recipient_email_field}`
        });
        continue;
      }

      // Normalize email
      const normalizedEmail = recipientEmail.toLowerCase().trim();

      // Prepare email content with placeholder replacement
      let subject = template.subject || 'Notification';
      let body = template.body || '';

      // Handle name which could be a string or object
      let firstName = '';
      let lastName = '';
      let fullName = '';
      
      if (recipientName) {
        if (typeof recipientName === 'object') {
          firstName = recipientName.first_name || recipientName.firstName || '';
          lastName = recipientName.last_name || recipientName.lastName || '';
          fullName = [firstName, lastName].filter(Boolean).join(' ');
        } else {
          fullName = recipientName;
          const nameParts = recipientName.split(' ');
          firstName = nameParts[0] || '';
          lastName = nameParts.slice(1).join(' ') || '';
        }
      }

      // Get custom message - use options.customMessage if prompt_custom_message is enabled
      const customMessageValue = ea.prompt_custom_message ? (customMessage || '') : '';

      // Replace common placeholders
      const replacePlaceholders = (text) => {
        return text
          .replace(/\{\{custom_message\}\}/gi, customMessageValue)
          .replace(/\{\{recipient_name\}\}/gi, fullName || 'there')
          .replace(/\{\{recipient_first_name\}\}/gi, firstName || 'there')
          .replace(/\{\{recipient_last_name\}\}/gi, lastName)
          .replace(/\{\{recipient_email\}\}/gi, normalizedEmail)
          .replace(/\{\{first_name\}\}/gi, firstName || 'there')
          .replace(/\{\{last_name\}\}/gi, lastName)
          .replace(/\{\{name\}\}/gi, fullName || 'there')
          .replace(/\{\{email\}\}/gi, normalizedEmail)
          .replace(/\{\{dd_owner\}\}/gi, ownerName)
          .replace(/\{\{dd_owner_email\}\}/gi, ownerEmail);
      };

      subject = replacePlaceholders(subject);
      body = replacePlaceholders(body);

      const doubleBracketPlaceholders = {
        'organization.name': organizationName,
        'tenant.name': tenantName,
        'recipient.name': fullName,
        'recipient.first_name': firstName,
        'recipient.last_name': lastName,
        'recipient.email': normalizedEmail,
        'dd_owner': ownerName
      };
      subject = replaceDoubleBracketPlaceholders(subject, doubleBracketPlaceholders);
      body = replaceDoubleBracketPlaceholders(body, doubleBracketPlaceholders);

      // Preference aliases remain reserved until sendEmail knows the final
      // envelope, including configured CC/BCC recipients.

      // Build email options
      const emailOptions = {
        to: normalizedEmail,
        subject,
        html: body,
        from: template.from_email,
        replyTo: template.reply_to,
        tenantId
      };

      // Add CC if configured - validate email format
      if (ea.cc_emails) {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        const ccList = ea.cc_emails
          .split(',')
          .map(e => e.trim().toLowerCase())
          .filter(e => {
            if (!e) return false;
            if (!emailRegex.test(e)) {
              console.log(`[DD Email Action] Skipping invalid CC email: ${e}`);
              return false;
            }
            return true;
          });
        if (ccList.length > 0) {
          emailOptions.cc = ccList;
        }
      }

      try {
        console.log('[DD Email Action] About to send email:', {
          to: normalizedEmail,
          subject,
          from: template.from_email,
          cc: emailOptions.cc || null
        });
        
        const emailResult = await sendStageEmail(options, emailOptions);
        if (!emailResult?.success) throw createEmailDeliveryError(emailResult);
        
        console.log('[DD Email Action] Email sent successfully!');
        
        results.push({
          action: 'send_email_template',
          email_action_id: ea.id,
          template_name: template.name,
          recipient_email: normalizedEmail,
          status: 'success'
        });

        await addHistoryLogEntry(ddSubmission.id, tenantId, 'email_sent', triggeredBy, {
          template_name: template.name,
          recipient: normalizedEmail,
          recipients: emailOptions.cc ? [normalizedEmail, ...emailOptions.cc] : [normalizedEmail]
        });
        await checkpointCompletedAction(options, results[results.length - 1]);
      } catch (emailError) {
        console.error(`[DD Email Action] Failed to send email to ${normalizedEmail}:`, emailError);
        if (emailError.ddAmbiguousEffect || options.checkpointFailure) throw emailError;
        results.push({
          action: 'send_email_template',
          email_action_id: ea.id,
          template_name: template.name,
          recipient_email: normalizedEmail,
          status: 'error',
          error: emailError.message
        });
      }
    }
  } catch (error) {
    console.error('[DD Email Action] Error executing email template actions:', error);
    if (error.ddKnownQueryFailure || error.ddAmbiguousEffect || options.checkpointFailure) throw error;
    results.push({
      action: 'send_email_template',
      status: 'error',
      error: error.message
    });
  }

  return results;
}

export async function executeMemberCreationActions(stageId, ddSubmission, tenantId, triggeredBy, options = {}) {
  const results = [];
  const { configId } = options;
  
  console.log('[DD Member Action] ========== START executeMemberCreationActions ==========');
  console.log('[DD Member Action] Params:', { stageId, tenantId, triggeredBy, configId });
  console.log('[DD Member Action] ddSubmission ID:', ddSubmission?.id);
  
  try {
    // Fetch member creation configs for this stage, scoped to the specific DD config
    let query = supabase
      .from('stage_member_action')
      .select('*, role:role_id(id, name), welcome_email_template:welcome_email_template_id(id, name, subject, from_email, reply_to)')
      .eq('due_diligence_stage_id', stageId)
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    
    // Filter by config_id - this is required to prevent cross-form action execution
    if (configId) {
      query = query.eq('form_due_diligence_config_id', configId);
      console.log('[DD Member Action] Filtering by config_id:', configId);
    } else {
      // No configId means we cannot safely scope actions - return empty to prevent cross-form execution
      console.error('[DD Member Action] ERROR: No config_id provided - cannot execute member actions without proper scoping');
      return results;
    }
    
    const { data: memberActions, error: maError } = await query;

    if (maError) {
      console.log('[DD Member Action] Query error:', maError);
      addQueryFailure(results, 'create_member', maError, options);
      return results;
    }
    if (!memberActions || memberActions.length === 0) {
      console.log('[DD Member Action] No member action configs found for this stage.');
      return results;
    }
    console.log('[DD Member Action] Found', memberActions.length, 'member action config(s)');

    const formSubmissionId = ddSubmission.form_submission_id;
    if (!formSubmissionId) {
      console.log('[DD Member Action] No form submission ID, skipping member actions');
      results.push(...memberActions.map(ma => ({
        action: 'create_member', member_action_id: ma.id,
        status: 'requires_attention', reason: 'Form submission is missing',
      })));
      return results;
    }

    // Get form submission data
    const { data: formSubmission, error: subError } = await supabase
      .from('form_submission')
      .select('form_id, submission_data, organization_id')
      .eq('id', formSubmissionId)
      .eq('tenant_id', tenantId)
      .single();

    if (subError || !formSubmission) {
      console.error('[DD Member Action] Could not find form submission:', subError);
      addQueryFailure(results, 'create_member', subError || { message: 'Form submission not found' }, options);
      return results;
    }

    const organizationId = formSubmission.organization_id;
    if (!organizationId) {
      console.log('[DD Member Action] No organization_id on form submission, skipping');
      results.push({
        action: 'create_member',
        status: 'requires_attention',
        reason: 'Form submission has no associated organisation'
      });
      return results;
    }

    // Load source form fields so we can resolve id/name/key aliases when
    // looking up values in original / reviewed submission data.
    let sourceFormFields = [];
    if (formSubmission.form_id) {
      const { data: sourceForm, error: sourceFormError } = await supabase
        .from('form')
        .select('fields')
        .eq('id', formSubmission.form_id)
        .eq('tenant_id', tenantId)
        .single();
      if (sourceFormError || !sourceForm) {
        addQueryFailure(results, 'create_member', sourceFormError || { message: 'Source form not found' }, options);
        return results;
      }
      sourceFormFields = sourceForm?.fields || [];
    }

    const originalData = formSubmission.submission_data || {};
    const reviewedData = ddSubmission.reviewed_form_values || {};
    const fieldReviewStatus = ddSubmission.field_review_status || {};

    // Resolve a mapped field using the shared amended-vs-original merge rules
    // and log which source supplied the value.
    const resolveMappedField = (fieldKey, role) => {
      if (!fieldKey) return null;
      const { value, source, key } = resolveReviewedFieldValue({
        sourceFieldId: fieldKey,
        originalData,
        reviewedData,
        fieldReviewStatus,
        sourceFormFields,
      });
      console.log(
        `[DD Member Action] field=${fieldKey}${role ? ` (${role})` : ''} resolvedKey=${key} source=${source} value=${previewFieldValue(value)}`
      );
      return value;
    };

    for (const ma of memberActions) {
      if (options.completedActionKeys?.has(`member:${ma.id}`)) {
        continue;
      }
      // Get mandatory fields
      let firstName = resolveMappedField(ma.first_name_field, 'first_name');
      let lastName = resolveMappedField(ma.last_name_field, 'last_name');
      let email = resolveMappedField(ma.email_field, 'email');
      
      // Handle if email comes from contact field
      if (typeof email === 'object' && email !== null) {
        email = email.email;
      }
      
      // Handle if first/last names come from contact field
      if (typeof firstName === 'object' && firstName !== null) {
        const contact = firstName;
        firstName = contact.first_name || contact.firstName || '';
      }
      if (typeof lastName === 'object' && lastName !== null) {
        const contact = lastName;
        lastName = contact.last_name || contact.lastName || '';
      }

      if (!email) {
        results.push({
          action: 'create_member',
          member_action_id: ma.id,
          status: 'requires_attention',
          reason: `No email found in field: ${ma.email_field}`
        });
        continue;
      }

      const normalizedEmail = email.toLowerCase().trim();

      // Check if member already exists with this email in the tenant (not just organization)
      // This ensures uniqueness across the entire tenant
      const { data: existingMember, error: existingMemberError } = await supabase
        .from('member')
        .select('id, email, organization_id')
        .eq('tenant_id', tenantId)
        .ilike('email', normalizedEmail)
        .single();
      if (existingMemberError && !isMissingRowError(existingMemberError)) {
        addQueryFailure(results, 'create_member', existingMemberError, options, { member_action_id: ma.id });
        continue;
      }

      // A previous run can have created the member while failing to persist a
      // custom preference. Reuse that member to repair only the idempotent
      // preference writes below; do not replay welcome email/history effects.
      const memberAlreadyExists = Boolean(existingMember);

      // Build member data
      const memberData = {
        tenant_id: tenantId,
        organization_id: organizationId,
        first_name: firstName || '',
        last_name: lastName || '',
        email: normalizedEmail,
        login_enabled: ma.login_enabled === true,
        show_in_directory: true
      };

      // Get role - use configured role or find default
      if (ma.role_id) {
        memberData.role_id = ma.role_id;
      } else {
        const { data: defaultRole, error: defaultRoleError } = await supabase
          .from('role')
          .select('id')
          .eq('tenant_id', tenantId)
          .eq('is_default', true)
          .single();
        if (defaultRoleError && !isMissingRowError(defaultRoleError)) {
          addQueryFailure(results, 'create_member', defaultRoleError, options, { member_action_id: ma.id });
          continue;
        }
        
        if (defaultRole) {
          memberData.role_id = defaultRole.id;
        }
      }

      // Process core field mappings
      const fieldMappings = ma.field_mappings || { core: {}, custom: {} };
      const coreMappings = fieldMappings.core || {};
      
      for (const [coreField, mapping] of Object.entries(coreMappings)) {
        if (!mapping || !mapping.source) continue;

        let value;
        if (mapping.source === 'form_field') {
          value = resolveMappedField(mapping.value, `core:${coreField}`);
        } else if (mapping.source === 'manual') {
          value = mapping.value;
          console.log(
            `[DD Member Action] field=${mapping.value} (core:${coreField}) source=manual value=${previewFieldValue(value)}`
          );
        }

        if (value !== undefined && value !== null && value !== '') {
          // Skip fields already set (first_name, last_name, email)
          if (['first_name', 'last_name', 'email'].includes(coreField)) continue;
          memberData[coreField] = value;
        }
      }

      // Create the member - wrapped in try-catch to handle race conditions
      // If another process creates the same email between our check and insert,
      // the unique constraint will cause a database error which we handle gracefully
      let newMember = existingMember;
      if (!memberAlreadyExists) try {
        const { data, error: createError } = await supabase
          .from('member')
          .insert(memberData)
          .select()
          .single();

        if (createError) {
          // Check if this is a unique constraint violation (race condition)
          const isUniqueViolation = 
            createError.code === '23505' || // PostgreSQL unique_violation error code
            createError.message?.includes('duplicate key') ||
            createError.message?.includes('unique constraint') ||
            createError.message?.includes('member_email_tenant_unique');
          
          if (isUniqueViolation) {
            console.log(`[DD Member Action] Race condition detected - member with email ${normalizedEmail} was just created by another process`);
            results.push({
              action: 'create_member',
              member_action_id: ma.id,
              status: 'skipped',
              reason: `Member with email ${normalizedEmail} was just created (race condition handled)`
            });
            continue;
          }
          
          // Other database errors
          console.error('[DD Member Action] Failed to create member:', createError);
          results.push({
            action: 'create_member',
            member_action_id: ma.id,
            status: 'failed',
            reason: createError?.message || 'Failed to create member'
          });
          continue;
        }
        
        newMember = data;
        await checkpointMemberCreation(options, ma.id);
      } catch (err) {
        if (options.checkpointFailure) throw err;
        // Handle any unexpected errors (including constraint violations thrown as exceptions)
        const isUniqueViolation = 
          err?.code === '23505' ||
          err?.message?.includes('duplicate key') ||
          err?.message?.includes('unique constraint');
        
        if (isUniqueViolation) {
          console.log(`[DD Member Action] Race condition caught - member with email ${normalizedEmail} already exists`);
          results.push({
            action: 'create_member',
            member_action_id: ma.id,
            status: 'skipped',
            reason: `Member with email ${normalizedEmail} was just created (race condition handled)`
          });
          continue;
        }
        
        console.error('[DD Member Action] Unexpected error creating member:', err);
        results.push({
          action: 'create_member',
          member_action_id: ma.id,
          status: 'failed',
          reason: err?.message || 'Unexpected error creating member'
        });
        continue;
      }

      if (!newMember) {
        results.push({
          action: 'create_member',
          member_action_id: ma.id,
          status: 'failed',
          reason: 'Failed to create member - no data returned'
        });
        continue;
      }

      console.log(`[DD Member Action] Created member ${newMember.id} (${normalizedEmail})`);

      // Process custom field mappings (preference values)
      const customMappings = fieldMappings.custom || {};
      const customFieldErrors = [];
      const customFieldOutcomes = [];

      // Batch-fetch preference_field definitions for every mapped target so we
      // know each field's field_type before writing. Needed in particular to
      // coerce Yes/No (or equivalent) source values into the canonical
      // 'true' / 'false' strings boolean preference fields are read as.
      const customFieldIds = Object.keys(customMappings).filter(Boolean);
      const customPrefFieldMap = new Map();
      if (customFieldIds.length > 0) {
        const { data: customPrefFields, error: prefFieldsError } = await supabase
          .from('preference_field')
          .select('id, field_type, label')
          .in('id', customFieldIds)
          .eq('tenant_id', tenantId)
          .eq('entity_scope', 'member')
          .eq('is_active', true);
        if (prefFieldsError) {
          console.error('[DD Member Action] Failed to load preference_field defs:', prefFieldsError);
          if (shouldFailOnQueryError(options)) {
            throw createKnownQueryError('Could not load member preference definitions', prefFieldsError);
          }
          customFieldErrors.push(...customFieldIds);
          for (const fieldId of customFieldIds) {
            customFieldOutcomes.push({
              field_id: fieldId,
              status: 'failed',
              reason: 'preference_definition_lookup_failed',
              error: prefFieldsError.message,
            });
          }
        }
        for (const pf of customPrefFields || []) {
          customPrefFieldMap.set(pf.id, pf);
        }
      }

      for (const [prefFieldId, mapping] of Object.entries(customMappings)) {
        if (!mapping || !mapping.source) continue;

        let value;
        if (mapping.source === 'form_field') {
          value = resolveMappedField(mapping.value, `custom:${prefFieldId}`);
        } else if (mapping.source === 'manual') {
          value = mapping.value;
          console.log(
            `[DD Member Action] field=${mapping.value} (custom:${prefFieldId}) source=manual value=${previewFieldValue(value)}`
          );
        }

        const prefField = customPrefFieldMap.get(prefFieldId);
        const prepared = prepareMemberCustomPreferenceValue(value, prefField);
        if (!prepared.ok) {
          const outcome = {
            field_id: prefFieldId,
            status: 'skipped',
            reason: prepared.reason,
          };
          customFieldOutcomes.push(outcome);
          console.warn(
            `[DD Member Action] custom:${prefFieldId} skipped reason=${prepared.reason} rawValue=${previewFieldValue(value)}`
          );
          continue;
        }
        const { storedValue } = prepared;
        const fieldType = prefField.field_type;

        console.log(
          `[DD Member Action] custom:${prefFieldId} field_type=${fieldType} rawValue=${previewFieldValue(value)} storedValue=${previewFieldValue(storedValue)}`
        );

        const { error: prefError } = await supabase
          .from('member_preference_value')
          .upsert({
            member_id: newMember.id,
            field_id: prefFieldId,
            value: storedValue
          }, {
            onConflict: 'member_id,field_id'
          });

        if (prefError) {
          console.error(`[DD Member Action] Failed to set custom field ${prefFieldId}:`, prefError);
          customFieldErrors.push(prefFieldId);
          customFieldOutcomes.push({
            field_id: prefFieldId,
            status: 'failed',
            reason: 'database_write_failed',
            error: prefError.message,
          });
        } else {
          customFieldOutcomes.push({
            field_id: prefFieldId,
            status: 'success',
            stored_value: storedValue,
          });
        }
      }

      // Do not send a welcome email before all preference writes are complete:
      // otherwise a preference-write retry would have no durable indication
      // that the welcome was already delivered. An initializer retry can send
      // a previously failed welcome for an already-created member because its
      // action key remains absent from completedActionKeys.
      let welcomeEmailFailure = null;
      const memberActionKey = `member:${ma.id}`;
      const retryingCreatedMemberWelcome = memberAlreadyExists
        && options.completedActionKeys instanceof Set
        && options.completedActionKeys.has(`member-created:${ma.id}`)
        && !options.completedActionKeys.has(memberActionKey);
      if (
        customFieldErrors.length === 0
        && ma.welcome_email_template_id
        && (!memberAlreadyExists || retryingCreatedMemberWelcome)
      ) {
        try {
          // Fetch the email template
          const { data: emailTemplate, error: templateError } = await supabase
            .from('email_template')
            .select('*')
            .eq('id', ma.welcome_email_template_id)
            .eq('tenant_id', tenantId)
            .single();
          
          if (templateError || !emailTemplate) {
            console.error('[DD Member Action] Could not find welcome email template:', templateError);
            welcomeEmailFailure = new Error('Could not load welcome email template');
          } else {
            // Get tenant info for email sending
            const { data: tenant } = await supabase
              .from('tenant')
              .select('name, slug')
              .eq('id', tenantId)
              .single();
            
            // Fetch organization name for placeholders
            const orgName = await getOrganizationName(organizationId);
            
            const memberFullName = `${newMember.first_name || ''} ${newMember.last_name || ''}`.trim();

            // Resolve dd_owner for welcome emails (shared helper)
            const { ownerName: welcomeOwnerName, ownerEmail: welcomeOwnerEmail } = await resolveDdOwnerForSubmission({
              supabase,
              tenantId,
              formSubmissionId,
            });

            // Build {{...}} placeholders for the email template
            const placeholders = {
              '{{first_name}}': newMember.first_name || '',
              '{{last_name}}': newMember.last_name || '',
              '{{email}}': newMember.email || '',
              '{{full_name}}': memberFullName,
              '{{member_first_name}}': newMember.first_name || '',
              '{{member_last_name}}': newMember.last_name || '',
              '{{member_email}}': newMember.email || '',
              '{{tenant_name}}': tenant?.name || '',
              '{{organization_name}}': orgName,
              '{{dd_owner}}': welcomeOwnerName,
              '{{dd_owner_email}}': welcomeOwnerEmail,
            };
            
            // Replace {{...}} placeholders in subject and body
            let emailSubject = emailTemplate.subject || '';
            let emailBody = emailTemplate.body || '';
            
            for (const [placeholder, value] of Object.entries(placeholders)) {
              emailSubject = emailSubject.replaceAll(placeholder, value);
              emailBody = emailBody.replaceAll(placeholder, value);
            }

            // Case-insensitive pass for dd_owner tokens (matches other DD senders)
            emailSubject = emailSubject
              .replace(/\{\{dd_owner\}\}/gi, welcomeOwnerName)
              .replace(/\{\{dd_owner_email\}\}/gi, welcomeOwnerEmail);
            emailBody = emailBody
              .replace(/\{\{dd_owner\}\}/gi, welcomeOwnerName)
              .replace(/\{\{dd_owner_email\}\}/gi, welcomeOwnerEmail);

            // Replace [[...]] double-bracket placeholders (e.g. [[organization.name]], [[member.first_name]])
            const doubleBracketPlaceholders = {
              'organization.name': orgName,
              'tenant.name': tenant?.name || '',
              'member.first_name': newMember.first_name || '',
              'member.last_name': newMember.last_name || '',
              'member.email': newMember.email || '',
              'member.full_name': memberFullName,
              'first_name': newMember.first_name || '',
              'last_name': newMember.last_name || '',
              'email': newMember.email || '',
              'full_name': memberFullName,
              'dd_owner': welcomeOwnerName,
              'dd_owner_email': welcomeOwnerEmail,
            };
            emailSubject = replaceDoubleBracketPlaceholders(emailSubject, doubleBracketPlaceholders);
            emailBody = replaceDoubleBracketPlaceholders(emailBody, doubleBracketPlaceholders);
            
            // Send the email (include from and replyTo from template if available)
            const emailResult = await sendStageEmail(options, {
              to: newMember.email,
              subject: emailSubject,
              html: emailBody,
              tenantId: tenantId,
              from: emailTemplate.from_email || undefined,
              replyTo: emailTemplate.reply_to || undefined
            });
            
            if (emailResult.success) {
              console.log(`[DD Member Action] Welcome email sent to ${newMember.email}`);
            } else {
              welcomeEmailFailure = createEmailDeliveryError(emailResult);
              console.error('[DD Member Action] Failed to send welcome email:', welcomeEmailFailure.message);
            }
          }
        } catch (emailError) {
          console.error('[DD Member Action] Error sending welcome email:', emailError);
          welcomeEmailFailure = emailError;
        }
        if (welcomeEmailFailure?.ddAmbiguousEffect) {
          throw welcomeEmailFailure;
        }
      }

      results.push({
        action: 'create_member',
        member_action_id: ma.id,
        member_id: newMember.id,
        email: normalizedEmail,
        status: customFieldErrors.length > 0 || welcomeEmailFailure
          || customFieldOutcomes.some(outcome => outcome.status === 'skipped') ? 'partial' : 'success',
        custom_field_errors: customFieldErrors.length > 0 ? customFieldErrors : undefined,
        custom_field_outcomes: customFieldOutcomes.length > 0 ? customFieldOutcomes : undefined,
        welcome_email_error: welcomeEmailFailure?.message
      });

      if (!memberAlreadyExists) {
        await addHistoryLogEntry(ddSubmission.id, tenantId, 'member_created', triggeredBy, {
          member_email: normalizedEmail,
          member_name: `${newMember.first_name || ''} ${newMember.last_name || ''}`.trim() || normalizedEmail
        });
      }
      if (results[results.length - 1].status === 'success') {
        await checkpointCompletedAction(options, results[results.length - 1]);
      }
    }
  } catch (error) {
    console.error('[DD Member Action] Error executing member creation actions:', error);
    if (error.ddKnownQueryFailure || error.ddAmbiguousEffect || options.checkpointFailure) throw error;
    results.push({
      action: 'create_member',
      status: 'error',
      error: error.message
    });
  }

  return results;
}

const MEMBER_FIELD_MAPPING_CORE_FIELDS = new Set(MEMBER_MAPPING_CORE_FIELDS);

function coerceMemberCoreMappingValue(value, targetField) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'object') {
    const unwrapped = unwrapStageMappingPrimitive(value);
    return unwrapped === value ? JSON.stringify(value) : String(unwrapped);
  }
  return String(value);
}

function unwrapStageMappingPrimitive(value) {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.length > 0 ? unwrapStageMappingPrimitive(value[0]) : null;
  }
  for (const key of ['url', 'href', 'value', 'text', 'label', 'name']) {
    if (value[key] !== undefined && value[key] !== null && typeof value[key] !== 'object') {
      return value[key];
    }
  }
  return value;
}

function resolveStageMappingSource(mapping, {
  originalData,
  reviewedData,
  fieldReviewStatus,
  sourceFormFields,
}) {
  const {
    source_type: sourceType,
    source_field_id: sourceFieldId,
    static_value: staticValue,
    transformation,
  } = mapping || {};
  if (sourceType === 'clear') {
    return { value: null, source: 'clear', key: null, explicitEmpty: true };
  }
  if (sourceType === 'static') {
    const value = resolveStaticTodayToken(staticValue);
    return { value, source: 'static', key: null, explicitEmpty: value === null || value === '' };
  }
  if (sourceType === 'current_date' || transformation === 'current_date') {
    return {
      value: applyTransformation('', 'current_date'),
      source: 'current_date',
      key: null,
      explicitEmpty: false,
    };
  }
  const resolved = resolveReviewedFieldValue({
    sourceFieldId,
    originalData,
    reviewedData,
    fieldReviewStatus,
    sourceFormFields,
  });
  let value = resolved.value;
  if (!isEmptyMappingAnswer(value) && transformation && transformation !== 'none') {
    value = applyTransformation(value, transformation);
  }
  return {
    ...resolved,
    value,
    explicitEmpty: resolved.source === 'amended'
      && (value === null || value === undefined || value === ''),
  };
}

// Visibility must see the same reviewed/original answer authority as mappings,
// retaining hidden answers rather than projecting them out before evaluation.
function mappingVisibilityAnswers(sourceFormFields, context) {
  const answers = { ...context.originalData };
  for (const field of sourceFormFields) {
    const value = resolveReviewedFieldValue({
      ...context, sourceFormFields, sourceFieldId: field.id || field.name || field.key,
    }).value;
    for (const key of [field.id, field.name, field.key].filter(Boolean)) answers[key] = value;
  }
  return answers;
}

/**
 * Execute field mappings whose action target is a linked member. Member
 * mappings deliberately use the atomic mutation/outbox RPC even for ordinary
 * stage transitions: a member write without its recoverable workflow payload
 * cannot be safely retried.
 */
async function executeMemberFieldMappingActions({
  memberActions,
  formSubmission,
  ddSubmission,
  tenantId,
  formId,
  stageId,
  stageConfig,
  triggeredBy,
  options,
  sourceFormFields,
  sourceForm = { fields: sourceFormFields },
  sourceFormAvailable = true,
  originalData,
  reviewedData,
  fieldReviewStatus,
}) {
  const results = [];
  if (!memberActions.length) return results;
  const memberMappingOccurrenceId = options.stageActionOccurrenceId
    || options.executionId
    || ddSubmission?.stage_action_occurrence_id
    || ddSubmission?.id
    || 'legacy';

  const validMemberActions = [];
  for (const action of memberActions) {
    const validation = validateMemberMappingAction(action, {
      tenantId,
      formId,
      stageId,
      stageConfig,
      sourceFormFields,
      sourceFormAvailable,
    });
    if (!validation.ok) {
      results.push({
        action: 'field_mapping',
        field_mapping_action_id: action?.id,
        target_entity: 'member',
        status: 'error',
        error: 'Invalid persisted member field-mapping action',
        validation_errors: validation.errors,
      });
    } else {
      validMemberActions.push(action);
    }
  }
  memberActions = validMemberActions;
  if (!memberActions.length) return results;

  const linkedMemberId = formSubmission.created_member_id || formSubmission.member_id || null;
  if (!linkedMemberId) {
    return [...results, ...memberActions.map((action) => ({
      action: 'field_mapping',
      field_mapping_action_id: action.id,
      target_entity: 'member',
      status: 'requires_attention',
      reason: 'Form submission has no linked member',
    }))];
  }

  const { data: member, error: memberError } = await supabase
    .from('member')
    .select('*')
    .eq('id', linkedMemberId)
    .eq('tenant_id', tenantId)
    .single();
  if (memberError && !isMissingRowError(memberError) && shouldFailOnQueryError(options)) {
    throw createKnownQueryError('Could not load linked member for field mappings', memberError);
  }
  if (memberError || !member) {
    // A stale created_member_id must never cause a fallback to an unrelated
    // organization/member. It is safe to skip member actions while allowing
    // organization actions in the same stage to continue.
    return [...results, ...memberActions.map((action) => ({
      action: 'field_mapping',
      field_mapping_action_id: action.id,
      target_entity: 'member',
      status: 'requires_attention',
      reason: 'Linked member not found in this workspace',
    }))];
  }

  const customIds = [...new Set(memberActions.flatMap((action) => (
    (action.field_mappings || [])
      .filter((mapping) => mapping?.target_type === 'custom' && mapping.target_field)
      .map((mapping) => mapping.target_field)
  )))];
  const customPrefFieldMap = new Map();
  if (customIds.length) {
    const { data: fields, error } = await supabase
      .from('preference_field')
      .select('*')
      .in('id', customIds)
      .eq('tenant_id', tenantId)
      .eq('entity_scope', 'member')
      .eq('is_active', true);
    if (error) {
      if (shouldFailOnQueryError(options)) {
        throw createKnownQueryError('Could not load member preference definitions', error);
      }
    } else {
      for (const field of fields || []) customPrefFieldMap.set(field.id, field);
    }
  }

  let currentMember = { ...member };
  for (const action of memberActions) {
    if (options.completedActionKeys?.has(`field_mapping:${action.id}`)) continue;
    const mappingResults = [];
    for (const [mappingIndex, mapping] of (action.field_mappings || []).entries()) {
      const {
        target_type: targetType,
        target_field: targetField,
      } = mapping || {};
      const contractValidation = validateStageFieldMapping(mapping, {
        targetEntity: 'member',
        preferenceFields: customPrefFieldMap,
        requireCustomFieldDefinition: true,
        sourceFields: sourceFormFields,
        tenantId,
      });
      if (!contractValidation.ok) {
        mappingResults.push({
          field: targetField,
          status: 'error',
          error: contractValidation.error,
        });
        continue;
      }
      if (!targetType || !targetField || !['core', 'custom'].includes(targetType)) {
        mappingResults.push({
          field: targetField,
          status: 'error',
          error: 'Invalid member field mapping target',
        });
        continue;
      }

      const resolved = resolveStageMappingSource(mapping, {
        originalData,
        reviewedData,
        fieldReviewStatus,
        sourceFormFields,
      });
      const emptyOutcome = classifyEmptyMappingSource(mapping, resolved.value, {
        sourceForm,
        answers: mappingVisibilityAnswers(sourceFormFields, { originalData, reviewedData, fieldReviewStatus }),
        explicitEmpty: resolved.explicitEmpty,
      });
      if (emptyOutcome) {
        mappingResults.push({ field: targetField, ...emptyOutcome });
        continue;
      }

      if (targetType === 'core') {
        if (!MEMBER_FIELD_MAPPING_CORE_FIELDS.has(targetField)) {
          mappingResults.push({
            field: targetField,
            status: 'error',
            error: 'Invalid member core field',
          });
          continue;
        }
        const storedValue = resolved.explicitEmpty
          ? null
          : coerceMemberCoreMappingValue(resolved.value, targetField);
        if (currentMember[targetField] === storedValue) {
          mappingResults.push({ field: targetField, status: 'noop', type: 'core', target_entity: 'member' });
          continue;
        }
        const before = { ...currentMember };
        const persisted = await applyFieldMappingMutationWithFanout({
          tenantId,
          dueDiligenceSubmissionId: ddSubmission.id,
          eventKey: `core:member:${memberMappingOccurrenceId}:${action.id}:${mappingIndex}`,
          eventType: 'core',
          targetEntity: 'member',
          memberId: linkedMemberId,
          mutation: { [targetField]: storedValue },
        });
        if (!persisted.applied) {
          mappingResults.push({ field: targetField, status: 'noop', type: 'core', target_entity: 'member' });
        } else {
          currentMember = { ...currentMember, ...(persisted.after || { [targetField]: storedValue }) };
          mappingResults.push({ field: targetField, status: 'updated', type: 'core', target_entity: 'member' });
        }
        continue;
      }

      const prefField = customPrefFieldMap.get(targetField);
      if (!prefField) {
        mappingResults.push({
          field: targetField,
          status: 'error',
          error: 'Member preference field is not workspace-owned or active',
        });
        continue;
      }

      let storedValue;
      if (resolved.explicitEmpty) {
        storedValue = null;
      } else {
        const prepared = prepareMemberCustomPreferenceValue(resolved.value, prefField);
        if (!prepared.ok) {
          mappingResults.push({ field: targetField, status: 'requires_attention', reason: prepared.reason });
          continue;
        }
        storedValue = prepared.storedValue;
      }

      const { data: existing, error: existingError } = await supabase
        .from('member_preference_value')
        .select('id, value')
        .eq('member_id', linkedMemberId)
        .eq('field_id', targetField)
        .maybeSingle();
      if (existingError) {
        if (shouldFailOnQueryError(options)) {
          throw createKnownQueryError('Could not load member preference value', existingError);
        }
        mappingResults.push({ field: targetField, status: 'error', error: existingError.message });
        continue;
      }
      if ((existing?.value ?? null) === storedValue) {
        mappingResults.push({ field: targetField, status: 'noop', type: 'custom', target_entity: 'member' });
        continue;
      }

      const persisted = await applyFieldMappingMutationWithFanout({
        tenantId,
        dueDiligenceSubmissionId: ddSubmission.id,
        eventKey: `preference:member:${memberMappingOccurrenceId}:${action.id}:${mappingIndex}`,
        eventType: 'preference',
        targetEntity: 'member',
        memberId: linkedMemberId,
        preferenceFieldId: targetField,
        preferenceValue: storedValue,
      });
      mappingResults.push({
        field: targetField,
        status: persisted.applied ? 'updated' : 'noop',
        type: 'custom',
        target_entity: 'member',
      });
    }

    const summary = summarizeMappingResults(mappingResults);
    const result = {
      action: 'field_mapping',
      field_mapping_action_id: action.id,
      target_entity: 'member',
      member_id: linkedMemberId,
      mappings: mappingResults,
      status: summary.status,
    };
    results.push(result);
    await addHistoryLogEntry(ddSubmission.id, tenantId, 'field_mapping_executed', triggeredBy, {
      ...summary.history,
      member_id: linkedMemberId,
    });
    if (result.status === 'success') {
      await checkpointCompletedAction(options, result);
    }
  }
  return results;
}

export async function executeFieldMappingActions(stageId, ddSubmission, tenantId, triggeredBy, options = {}) {
  const results = [];
  
  try {
    // Get form submission data FIRST so we can scope the field-mapping query
    // to this submission's own form. Without that scoping, every DD form's
    // "<stage>"-stage field mapping rows on this tenant would run for every
    // submission (because stage ids like "approved" are shared across configs),
    // causing cross-form writes to clobber each other when more than one form
    // targets the same custom/core field. This mirrors the explicit
    // form-scoping guard already in place for executeMemberCreationActions.
    const { data: formSubmission, error: fsError } = await supabase
      .from('form_submission')
      .select('form_id, submission_data, organization_id, created_member_id')
      .eq('id', ddSubmission.form_submission_id)
      .eq('tenant_id', tenantId)
      .single();

    if (fsError || !formSubmission) {
      console.error('[DD Field Mapping] Form submission not found:', fsError);
      addQueryFailure(results, 'field_mapping', fsError || { message: 'Form submission not found' }, options);
      return results;
    }

    if (!formSubmission.form_id) {
      console.error('[DD Field Mapping] form_submission has no form_id — refusing to run field-mapping actions to prevent cross-form execution');
      return results;
    }

    // Fetch field mapping actions for this stage, scoped to this submission's form.
    let { data: fieldMappingActions, error: fmaError } = await supabase
      .from('stage_field_mapping_action')
      .select('*')
      .eq('due_diligence_stage_id', stageId)
      .eq('tenant_id', tenantId)
      .eq('form_id', formSubmission.form_id)
      .eq('is_active', true)
      .order('sort_order', { ascending: true });

    if (fmaError) {
      addQueryFailure(results, 'field_mapping', fmaError, options);
      return results;
    }
    if (!fieldMappingActions || fieldMappingActions.length === 0) {
      let noActionBaseUrl = options.baseUrl;
      if (!noActionBaseUrl) {
        const { data: baseUrlTenant } = await supabase
          .from('tenant')
          .select('slug')
          .eq('id', tenantId)
          .single();
        noActionBaseUrl = getTenantBaseUrl(baseUrlTenant?.slug || null);
      }
      await dispatchFieldMappingWorkflowFanouts({
        dueDiligenceSubmissionId: ddSubmission.id,
        tenantId,
        baseUrl: noActionBaseUrl,
        dependencies: options.workflowFanoutDependencies,
      });
      return results;
    }
    console.log(`[DD Field Mapping] Loaded ${fieldMappingActions.length} field-mapping action(s) scoped to form ${formSubmission.form_id} stage ${stageId}`);

    const organizationId = formSubmission.organization_id;
    const memberFieldMappingActions = fieldMappingActions.filter(
      (action) => (action.target_entity || 'organization') === 'member',
    );
    fieldMappingActions = fieldMappingActions.filter(
      (action) => (action.target_entity || 'organization') !== 'member',
    );

    if (memberFieldMappingActions.length) {
      let memberStageConfig = options.memberMappingConfigPersisted
        ? options.memberMappingStageConfig
        : null;
      if (!memberStageConfig) {
        const { data: persistedStageConfig, error: stageConfigError } = await supabase
          .from('form_due_diligence_config')
          .select('id, workflow_stages')
          .eq('form_id', formSubmission.form_id)
          .eq('tenant_id', tenantId)
          .single();
        if (stageConfigError && !isMissingRowError(stageConfigError) && shouldFailOnQueryError(options)) {
          throw createKnownQueryError(
            'Could not load due-diligence stage configuration for member mappings',
            stageConfigError,
          );
        }
        memberStageConfig = persistedStageConfig || { workflow_stages: [] };
      }

      let memberSourceFormFields = [];
      let memberSourceForm = {};
      let memberSourceFormAvailable = false;
      const memberSourceFormId = formSubmission.form_id || ddSubmission.form_id || ddSubmission.form_submission?.form_id;
      if (memberSourceFormId) {
        const { data: sourceForm, error: sourceFormError } = await supabase
          .from('form')
          .select('fields, pages, visibility_rules')
          .eq('id', memberSourceFormId)
          .eq('tenant_id', tenantId)
          .single();
        if (sourceFormError) {
          if (shouldFailOnQueryError(options)) {
            throw createKnownQueryError('Could not load source form fields for member mappings', sourceFormError);
          }
        } else {
          memberSourceFormFields = sourceForm?.fields || [];
          memberSourceForm = sourceForm || {};
          memberSourceFormAvailable = Boolean(sourceForm);
        }
      }
      results.push(...await executeMemberFieldMappingActions({
        memberActions: memberFieldMappingActions,
        formSubmission,
        ddSubmission,
        tenantId,
        formId: formSubmission.form_id,
        stageId,
        stageConfig: memberStageConfig,
        triggeredBy,
        options,
        sourceFormFields: memberSourceFormFields,
        sourceForm: memberSourceForm,
        sourceFormAvailable: memberSourceFormAvailable,
        originalData: formSubmission.submission_data || {},
        reviewedData: ddSubmission.reviewed_form_values || {},
        fieldReviewStatus: ddSubmission.field_review_status || {},
      }));
    }

    if (!organizationId && fieldMappingActions.length) {
      results.push(...fieldMappingActions.map(action => ({
        action: 'field_mapping', field_mapping_action_id: action.id,
        target_entity: 'organization', status: 'requires_attention',
        reason: 'Form submission has no associated organisation',
      })));
    }
    if (!organizationId || fieldMappingActions.length === 0) {
      let noOrganizationBaseUrl = options.baseUrl;
      if (!noOrganizationBaseUrl) {
        const { data: baseUrlTenant } = await supabase
          .from('tenant')
          .select('slug')
          .eq('id', tenantId)
          .single();
        noOrganizationBaseUrl = getTenantBaseUrl(baseUrlTenant?.slug || null);
      }
      await dispatchFieldMappingWorkflowFanouts({
        dueDiligenceSubmissionId: ddSubmission.id,
        tenantId,
        baseUrl: noOrganizationBaseUrl,
        dependencies: options.workflowFanoutDependencies,
      });
      return results;
    }

    // currentOrg is mutated in-place as successive mappings apply, so every
    // successful core mapping can persist its own exact before/after fanout.
    // A strict initializer must not write without this snapshot: otherwise a
    // retry cannot recreate the old value for a field-change workflow.
    let currentOrg = null;
    try {
      const { data: orgRow, error: orgRowErr } = await supabase
        .from('organization')
        .select('*')
        .eq('id', organizationId)
        .eq('tenant_id', tenantId)
        .single();
      if (orgRowErr || !orgRow) {
        const snapshotError = orgRowErr || { message: 'Organisation not found' };
        console.warn('[DD Field Mapping] Could not snapshot org row for workflow triggers:', snapshotError.message);
        if (shouldFailOnQueryError(options)) {
          throw createKnownQueryError('Could not snapshot organisation for field-mapping workflows', snapshotError);
        }
        return results;
      }
      currentOrg = { ...orgRow };
    } catch (snapErr) {
      console.warn('[DD Field Mapping] Error snapshotting org row:', snapErr.message);
      if (snapErr.ddKnownQueryFailure || shouldFailOnQueryError(options)) {
        throw snapErr.ddKnownQueryFailure
          ? snapErr
          : createKnownQueryError('Could not snapshot organisation for field-mapping workflows', snapErr);
      }
      return results;
    }

    // Derive baseUrl for workflow email placeholders (set_password_url etc).
    // Prefer the tenant's own subdomain over the shared fallback so links in
    // workflow emails land on the tenant's real domain (Task #3385).
    let baseUrl = options.baseUrl;
    if (!baseUrl) {
      const { data: baseUrlTenant } = await supabase
        .from('tenant')
        .select('slug')
        .eq('id', tenantId)
        .single();
      baseUrl = getTenantBaseUrl(baseUrlTenant?.slug || null);
    }
    const useAtomicWorkflowOutbox = shouldFailOnQueryError(options);

    const persistCoreMapping = async (updateData, mappingIndex, fmaId) => {
      if (useAtomicWorkflowOutbox) {
        return applyFieldMappingMutationWithFanout({
          tenantId,
          dueDiligenceSubmissionId: ddSubmission.id,
          eventKey: `core:${fmaId}:${mappingIndex}`,
          eventType: 'core',
          organizationId,
          mutation: updateData,
        });
      }
      const { error: updateError } = await supabase
        .from('organization')
        .update(updateData)
        .eq('id', organizationId)
        .eq('tenant_id', tenantId);
      if (updateError) throw updateError;
      return { applied: true, after: { ...currentOrg, ...updateData } };
    };

    const persistPreferenceMapping = async (fieldId, value, mappingIndex, fmaId) => {
      if (useAtomicWorkflowOutbox) {
        return applyFieldMappingMutationWithFanout({
          tenantId,
          dueDiligenceSubmissionId: ddSubmission.id,
          eventKey: `preference:${fmaId}:${mappingIndex}`,
          eventType: 'preference',
          organizationId,
          preferenceFieldId: fieldId,
          preferenceValue: value,
        });
      }
      return null;
    };
    
    // Original submission data (fallback)
    const originalData = formSubmission.submission_data || {};
    // Reviewed values from due diligence review (preferred when amended)
    const reviewedData = ddSubmission.reviewed_form_values || {};
    const fieldReviewStatus = ddSubmission.field_review_status || {};

    // Load source form fields so we can look up values by id, name, or key (mirrors
    // what the contract-sending action does). The Field Mapping config saves
    // source_field_id as `field.id || field.name`, but the submission data may be
    // keyed differently depending on how the form was rendered.
    const sourceFormId = formSubmission.form_id || ddSubmission.form_id || ddSubmission.form_submission?.form_id;
    let sourceFormFields = [];
    let mappingSourceForm = {};
    if (sourceFormId) {
      const { data: sourceForm, error: sourceFormError } = await supabase
        .from('form')
        .select('fields, pages, visibility_rules')
        .eq('id', sourceFormId)
        .eq('tenant_id', tenantId)
        .single();
      if (sourceFormError) {
        console.warn('[DD Field Mapping] Could not load source form fields:', sourceFormError.message);
      } else {
        sourceFormFields = sourceForm?.fields || [];
        mappingSourceForm = sourceForm || {};
      }
    }

    // Some form field types submit wrapper objects (e.g. URL pickers, text inputs that
    // serialize { url, value, href }). For simple text targets we want a plain string.
    const unwrapPrimitiveValue = (value) => {
      if (value === null || value === undefined) return value;
      if (typeof value !== 'object') return value;
      if (Array.isArray(value)) {
        return value.length > 0 ? unwrapPrimitiveValue(value[0]) : null;
      }
      // Common wrapper shapes
      const candidateKeys = ['url', 'href', 'value', 'text', 'label', 'name'];
      for (const k of candidateKeys) {
        if (value[k] !== undefined && value[k] !== null && typeof value[k] !== 'object') {
          return value[k];
        }
      }
      return value;
    };
    
    // Get preference fields for custom field lookups
    const { data: preferenceFields, error: preferenceFieldsError } = await supabase
      .from('preference_field')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('entity_scope', 'organization')
      .eq('is_active', true);
    if (preferenceFieldsError) {
      addQueryFailure(results, 'field_mapping', preferenceFieldsError, options);
      return results;
    }
    
    const prefFieldMap = new Map((preferenceFields || []).map(pf => [pf.id, pf]));
    
    const resolveFileUrl = async (url) => {
      if (!url || typeof url !== 'string') return null;
      if (url.startsWith('http')) return url;
      if (url.startsWith('/api/storage/secure-url') || url.startsWith('/api/storage/')) {
        try {
          const qs = url.split('?')[1];
          if (!qs) return null;
          const params = new URLSearchParams(qs);
          const bucket = params.get('bucket');
          const path = params.get('path') || params.get('storagePath');
          if (!bucket || !path) return null;
          const decodedPath = decodeURIComponent(path);
          const isPrivate = bucket.toLowerCase().includes('private');
          if (!isPrivate) {
            const { data: pubData } = supabase.storage.from(bucket).getPublicUrl(decodedPath);
            if (pubData?.publicUrl) return pubData.publicUrl;
          }
          const { data: signedData, error: signedErr } = await supabase.storage
            .from(bucket)
            .createSignedUrl(decodedPath, 60 * 60 * 24 * 365);
          if (!signedErr && signedData?.signedUrl) return signedData.signedUrl;
        } catch (err) {
          console.error('[DD Field Mapping] Error resolving secure-url:', err.message);
        }
      }
      return null;
    };

    // Parse a relative (or absolute) `/api/storage/secure-url?bucket=..&path=..`
    // link into { bucket, storagePath }. File-upload payloads store this
    // relative URL as `file_url`, which is NOT directly usable as a logo URL.
    const parseSecureStorageUrl = (url) => {
      if (typeof url !== 'string' || !url.includes('/api/storage/')) return null;
      const qs = url.split('?')[1];
      if (!qs) return null;
      try {
        const params = new URLSearchParams(qs);
        const bucket = params.get('bucket');
        const path = params.get('path') || params.get('storagePath');
        if (!bucket || !path) return null;
        return { bucket, storagePath: path };
      } catch {
        return null;
      }
    };

    const extractLogoFileMetadata = (value, depth = 0) => {
      if (!value || depth > 3) return null;
      if (typeof value === 'string') {
        if (value.startsWith('{') || value.startsWith('[')) {
          try { return extractLogoFileMetadata(JSON.parse(value), depth + 1); } catch { return null; }
        }
        const secure = parseSecureStorageUrl(value);
        if (secure) return secure;
        if (value.startsWith('http')) return { directUrl: value };
        return null;
      }
      if (Array.isArray(value)) {
        return value.length > 0 ? extractLogoFileMetadata(value[0], depth + 1) : null;
      }
      if (typeof value === 'object') {
        if (value.storage_path && value.bucket) {
          return { bucket: value.bucket, storagePath: value.storage_path };
        }
        const directUrl = value.file_url || value.url || value.publicUrl || value.signedUrl || value.downloadUrl || value.src;
        if (directUrl && typeof directUrl === 'string') {
          // Relative secure-url payloads carry bucket+path in the query string.
          const secure = parseSecureStorageUrl(directUrl);
          if (secure) return secure;
          if (directUrl.startsWith('http')) return { directUrl };
        }
        // storage_path present but bucket missing and file_url unparseable —
        // fall through to nested shapes rather than guessing a bucket.
        if (value.value) return extractLogoFileMetadata(value.value, depth + 1);
        if (value.data) return extractLogoFileMetadata(value.data, depth + 1);
        if (value.file) return extractLogoFileMetadata(value.file, depth + 1);
        if (value.files) return extractLogoFileMetadata(value.files, depth + 1);
        if (value.metadata?.url) return { directUrl: value.metadata.url };
        return null;
      }
      return null;
    };

    for (const fma of fieldMappingActions) {
      if (options.completedActionKeys?.has(`field_mapping:${fma.id}`)) {
        continue;
      }
      const mappings = fma.field_mappings || [];
      const mappingResults = [];
      
      for (const [mappingIndex, mapping] of mappings.entries()) {
        if (!mapping || !['core', 'custom'].includes(mapping.target_type)
          || (mapping.target_entity != null && mapping.target_entity !== 'organization')
          || (mapping.target_type === 'core' && !isOrganizationCoreField(mapping.target_field))
          || (mapping.target_type === 'custom' && !prefFieldMap.has(mapping.target_field))) {
          mappingResults.push({ field: mapping?.target_field, status: 'error', error: 'Invalid organisation field mapping target' });
          continue;
        }
        const { source_type, source_field_id, target_type, target_field, static_value, transformation } = mapping;
        if (source_type !== 'static' && transformation !== 'current_date'
          && !sourceFormFields.some((field) => field && source_field_id
            && [field.id, field.name, field.key].includes(source_field_id))) {
          mappingResults.push({ field: target_field, status: 'requires_attention', reason: 'Source field definition is missing' });
          continue;
        }
        
        let sourceValue;
        let valueSource;
        
        // Handle static vs. field-based source
        if (source_type === 'static') {
          // Use the static value directly
          sourceValue = static_value;
          valueSource = 'static';

          // Resolve dynamic {today} token to current date as YYYY-MM-DD
          // (shared resolver — keep in sync via api/_lib/staticValueTokens.js)
          const resolvedStatic = resolveStaticTodayToken(sourceValue);
          if (resolvedStatic !== sourceValue) {
            console.log(`[DD Field Mapping] Target ${target_field}: resolved {today} token to "${resolvedStatic}"`);
            sourceValue = resolvedStatic;
          }
          
          // Check if static value is usable
          if (sourceValue === undefined || sourceValue === null || sourceValue === '') {
            console.log(`[DD Field Mapping] Static value for target ${target_field}: empty, skipping`);
            mappingResults.push({ field: target_field, status: 'requires_attention', reason: 'Static source value is empty' });
            continue;
          }
          
          console.log(`[DD Field Mapping] Target ${target_field}: using static value "${sourceValue}"`);
        } else {
          // Use shared amended-vs-original merge: an 'amended' status wins
          // (even when cleared), otherwise fall back to the original value.
          const resolved = resolveReviewedFieldValue({
            sourceFieldId: source_field_id,
            originalData,
            reviewedData,
            fieldReviewStatus,
            sourceFormFields,
          });
          sourceValue = resolved.value;
          valueSource = resolved.source;

          // The current_date transformation ignores the source field entirely
          // (mirrors FormBuilder), so resolve it before the empty-value guard.
          if (transformation === 'current_date') {
            sourceValue = applyTransformation('', 'current_date');
            valueSource = 'current_date';
            console.log(`[DD Field Mapping] field=${source_field_id} -> ${target_field} resolved current_date transformation to "${sourceValue}"`);
          } else {
            // Optional absent answers (including empty collections) are not
            // clearing instructions. Zero and false remain real values.
            const emptyOutcome = classifyEmptyMappingSource(mapping, sourceValue, {
              sourceForm: mappingSourceForm,
              answers: mappingVisibilityAnswers(sourceFormFields, { originalData, reviewedData, fieldReviewStatus }),
            });
            if (emptyOutcome) {
              console.log(`[DD Field Mapping] field=${source_field_id} -> ${target_field} source=${valueSource} value=empty, skipping`);
              mappingResults.push({ field: target_field, ...emptyOutcome });
              continue;
            }

            // Apply the configured transformation (trim/uppercase/etc) to the
            // resolved value before it is converted/stored. 'none'/missing is a
            // pass-through. Matches FormBuilder's runtime behaviour exactly.
            if (transformation && transformation !== 'none') {
              sourceValue = applyTransformation(sourceValue, transformation);
            }

            console.log(`[DD Field Mapping] field=${source_field_id} -> ${target_field} resolvedKey=${resolved.key} source=${valueSource} transform=${transformation || 'none'} value=${previewFieldValue(sourceValue)}`);
          }
        }
        
        
        // Check if this is a composite field (e.g., "address.line1") for core type
        const isCompositeField = target_type === 'core' && target_field.includes('.');
        
        // Convert value for storage
        // For composite fields (stored in JSONB), keep native types; for others, stringify
        let storedValue = sourceValue;
        if (isCompositeField) {
          // For composite JSONB fields, use raw value (JSONB handles native types)
          // If sourceValue is a string, keep it as is; if object, store as-is in JSONB
          storedValue = sourceValue;
        } else if (target_type === 'core' && target_field !== 'logo_url') {
          // Simple core text/url fields (name, email, phone, website, description) need a
          // plain string. Some form field types submit a wrapper object (e.g. { url: ".." })
          // - unwrap it so we don't end up storing JSON in `organization.website`.
          const unwrapped = unwrapPrimitiveValue(sourceValue);
          if (unwrapped === null || unwrapped === undefined) {
            console.log(`[DD Field Mapping] Field ${source_field_id} -> ${target_field}: value unwrapped to null, skipping`);
            continue;
          }
          storedValue = typeof unwrapped === 'object' ? JSON.stringify(unwrapped) : String(unwrapped);
        } else if (typeof sourceValue === 'object') {
          storedValue = JSON.stringify(sourceValue);
        } else {
          storedValue = String(sourceValue);
        }
        
        if (target_type === 'core') {
          const mappingBeforeOrg = currentOrg ? { ...currentOrg } : null;
          // Valid core fields for organization
          const VALID_CORE_FIELDS = ['name', 'email', 'invoicing_email', 'phone', 'website', 'description', 'logo_url', 'invoicing_address'];
          // Composite core fields (stored as JSONB with sub-fields)
          const COMPOSITE_CORE_FIELDS = {
            address: ['line1', 'line2', 'city', 'region', 'postcode', 'country']
          };
          
          // Parse composite field parts
          let parentField = null;
          let subField = null;
          
          if (isCompositeField) {
            [parentField, subField] = target_field.split('.');
            if (!COMPOSITE_CORE_FIELDS[parentField] || !COMPOSITE_CORE_FIELDS[parentField].includes(subField)) {
              console.warn(`[DD Field Mapping] Invalid composite core field ${target_field}, skipping`);
              mappingResults.push({ field: target_field, status: 'error', error: 'Invalid composite core field' });
              continue;
            }
          } else if (!VALID_CORE_FIELDS.includes(target_field)) {
            console.warn(`[DD Field Mapping] Invalid core field ${target_field}, skipping`);
            mappingResults.push({ field: target_field, status: 'error', error: 'Invalid core field' });
            continue;
          }
          
          if (isCompositeField) {
            // Handle composite field - use latest accumulated state, merge, and update.
            // Skip the write (and trigger) entirely when the sub-field already equals
            // the incoming value, matching the entity-API no-op behaviour.
            const existingValue = (currentOrg && currentOrg[parentField]) || {};
            const existingSub = existingValue?.[subField];
            if (existingSub === storedValue || (existingSub == null && storedValue == null)) {
              console.log(`[DD Field Mapping] Composite ${target_field} already equals incoming value, skipping no-op`);
              mappingResults.push({ field: target_field, status: 'noop', type: 'core', composite: true });
              continue;
            }
            const mergedValue = { ...existingValue, [subField]: storedValue };
            
            const updateData = {};
            updateData[parentField] = mergedValue;
            
            if (useAtomicWorkflowOutbox) {
              const persisted = await persistCoreMapping(updateData, mappingIndex, fma.id);
              if (!persisted.applied) {
                mappingResults.push({ field: target_field, status: 'noop', type: 'core', composite: true });
              } else {
                currentOrg = persisted.after;
                mappingResults.push({ field: target_field, status: 'updated', type: 'core', composite: true });
              }
            } else {
              const { error: updateError } = await supabase
                .from('organization')
                .update(updateData)
                .eq('id', organizationId)
                .eq('tenant_id', tenantId);

              if (updateError) {
                console.error(`[DD Field Mapping] Error updating composite core field ${target_field}:`, updateError);
                mappingResults.push({ field: target_field, status: 'error', error: updateError.message });
              } else {
                if (currentOrg) currentOrg[parentField] = mergedValue;
                await enqueueFieldMappingWorkflowFanout({
                  dueDiligenceSubmissionId: ddSubmission.id,
                  tenantId,
                  eventKey: `core:${fma.id}:${mappingIndex}`,
                  eventType: 'core',
                  organizationId,
                  payload: { before: mappingBeforeOrg, after: { ...currentOrg } },
                });
                mappingResults.push({ field: target_field, status: 'updated', type: 'core', composite: true });
              }
            }
          } else if (target_field === 'logo_url') {
            let resolvedLogoUrl = null;

            if (typeof storedValue === 'string' && storedValue.startsWith('http')) {
              resolvedLogoUrl = storedValue;
            } else {
              const fileVal = sourceValue;
              const metadata = extractLogoFileMetadata(fileVal);
              if (metadata) {
                if (metadata.directUrl) {
                  resolvedLogoUrl = metadata.directUrl;
                } else if (metadata.bucket && metadata.storagePath) {
                  const isPrivateBucket = metadata.bucket.toLowerCase().includes('private');
                  if (!isPrivateBucket) {
                    const { data: publicData } = supabase.storage
                      .from(metadata.bucket)
                      .getPublicUrl(metadata.storagePath);
                    if (publicData?.publicUrl) {
                      resolvedLogoUrl = publicData.publicUrl;
                    }
                  }
                  if (!resolvedLogoUrl) {
                    const { data: signedData, error: signedErr } = await supabase.storage
                      .from(metadata.bucket)
                      .createSignedUrl(metadata.storagePath, 60 * 60 * 24 * 365);
                    if (!signedErr && signedData?.signedUrl) {
                      resolvedLogoUrl = signedData.signedUrl;
                    }
                  }
                }
              }

              if (!resolvedLogoUrl && source_field_id) {
                const { data: subDocs } = await supabase
                  .from('submission_document')
                  .select('file_url')
                  .eq('form_submission_id', ddSubmission.form_submission_id)
                  .eq('tenant_id', tenantId)
                  .eq('field_name', source_field_id)
                  .order('version', { ascending: false })
                  .limit(1);

                const docUrl = subDocs?.[0]?.file_url;
                if (docUrl) {
                  resolvedLogoUrl = await resolveFileUrl(docUrl);
                }
              }
            }

            if (!resolvedLogoUrl) {
              console.warn(`[DD Field Mapping] Could not resolve a usable URL for logo_url, skipping`);
              mappingResults.push({ field: target_field, status: 'error', error: 'Could not resolve file URL for logo' });
              continue;
            }

            // Skip no-op
            if (currentOrg && currentOrg.logo_url === resolvedLogoUrl) {
              console.log(`[DD Field Mapping] logo_url already equals incoming value, skipping no-op`);
              mappingResults.push({ field: target_field, status: 'noop', type: 'core' });
              continue;
            }

            console.log(`[DD Field Mapping] Resolved logo_url: ${resolvedLogoUrl.substring(0, 80)}...`);
            if (useAtomicWorkflowOutbox) {
              const persisted = await persistCoreMapping({ logo_url: resolvedLogoUrl }, mappingIndex, fma.id);
              if (!persisted.applied) {
                mappingResults.push({ field: target_field, status: 'noop', type: 'core' });
              } else {
                currentOrg = persisted.after;
                mappingResults.push({ field: target_field, status: 'updated', type: 'core' });
              }
            } else {
              const { error: updateError } = await supabase
                .from('organization')
                .update({ logo_url: resolvedLogoUrl })
                .eq('id', organizationId)
                .eq('tenant_id', tenantId);

              if (updateError) {
                console.error(`[DD Field Mapping] Error updating logo_url:`, updateError);
                mappingResults.push({ field: target_field, status: 'error', error: updateError.message });
              } else {
                if (currentOrg) currentOrg.logo_url = resolvedLogoUrl;
                await enqueueFieldMappingWorkflowFanout({
                  dueDiligenceSubmissionId: ddSubmission.id,
                  tenantId,
                  eventKey: `core:${fma.id}:${mappingIndex}`,
                  eventType: 'core',
                  organizationId,
                  payload: { before: mappingBeforeOrg, after: { ...currentOrg } },
                });
                mappingResults.push({ field: target_field, status: 'updated', type: 'core' });
              }
            }
          } else {
            // Update simple core organization field
            // NOTE: The organization table has two website columns — legacy `website_url`
            // (used by every other read/write path: org list, org detail, FormBuilder,
            // Zoho sync, replay scripts) and a newer `website` (added by
            // add-org-email-address-fields.sql but never adopted elsewhere). The user-
            // facing target key stays 'website' so existing saved mappings keep working,
            // but we route the actual column write to the canonical `website_url`.
            const columnName = target_field === 'website' ? 'website_url' : target_field;

            // Skip no-op write/trigger when current value already matches
            if (currentOrg && currentOrg[columnName] === storedValue) {
              console.log(`[DD Field Mapping] Core field ${columnName} already equals incoming value, skipping no-op`);
              mappingResults.push({ field: target_field, status: 'noop', type: 'core' });
              continue;
            }

            const updateData = {};
            updateData[columnName] = storedValue;
            const nameError = organizationNameError(updateData);
            if (nameError) {
              mappingResults.push({ field: target_field, status: 'error', error: nameError });
              continue;
            }

            const previewValue = typeof storedValue === 'string' && storedValue.length > 120
              ? `${storedValue.slice(0, 120)}…`
              : storedValue;
            console.log(`[DD Field Mapping] Updating organization ${organizationId} core field ${target_field} (column ${columnName}) = ${JSON.stringify(previewValue)}`);

            if (useAtomicWorkflowOutbox) {
              const persisted = await persistCoreMapping(updateData, mappingIndex, fma.id);
              if (!persisted.applied) {
                mappingResults.push({ field: target_field, status: 'noop', type: 'core' });
              } else {
                currentOrg = persisted.after;
                console.log(`[DD Field Mapping] Successfully updated organization ${organizationId} field ${target_field}`);
                mappingResults.push({ field: target_field, status: 'updated', type: 'core' });
              }
            } else {
              const { error: updateError } = await supabase
                .from('organization')
                .update(updateData)
                .eq('id', organizationId)
                .eq('tenant_id', tenantId);

              if (updateError) {
                console.error(`[DD Field Mapping] Error updating core field ${target_field}:`, updateError);
                mappingResults.push({ field: target_field, status: 'error', error: updateError.message });
              } else {
                if (currentOrg) currentOrg[columnName] = storedValue;
                await enqueueFieldMappingWorkflowFanout({
                  dueDiligenceSubmissionId: ddSubmission.id,
                  tenantId,
                  eventKey: `core:${fma.id}:${mappingIndex}`,
                  eventType: 'core',
                  organizationId,
                  payload: { before: mappingBeforeOrg, after: { ...currentOrg } },
                });
                console.log(`[DD Field Mapping] Successfully updated organization ${organizationId} field ${target_field}`);
                mappingResults.push({ field: target_field, status: 'updated', type: 'core' });
              }
            }
          }
        } else if (target_type === 'custom') {
          // Update custom organization preference field
          const customField = prefFieldMap.get(target_field);
          if (!customField) {
            console.warn(`[DD Field Mapping] Custom field ${target_field} not found`);
            mappingResults.push({ field: target_field, status: 'error', error: 'Custom field not found' });
            continue;
          }

          if (useAtomicWorkflowOutbox) {
            const persisted = await persistPreferenceMapping(
              target_field,
              storedValue,
              mappingIndex,
              fma.id,
            );
            if (!persisted.applied) {
              mappingResults.push({ field: customField.label, status: 'noop', type: 'custom' });
            } else {
              mappingResults.push({
                field: customField.label,
                status: persisted.created ? 'created' : 'updated',
                type: 'custom',
              });
            }
            continue;
          }
          
          // Check if value already exists and capture previous value for workflow trigger
          const { data: existing } = await supabase
            .from('organization_preference_value')
            .select('id, value')
            .eq('organization_id', organizationId)
            .eq('field_id', target_field)
            .maybeSingle();
          
          if (existing) {
            // Skip no-op
            if (existing.value === storedValue) {
              console.log(`[DD Field Mapping] Custom field ${customField.label} already equals incoming value, skipping no-op`);
              mappingResults.push({ field: customField.label, status: 'noop', type: 'custom' });
              continue;
            }
            const { error: updateError } = await supabase
              .from('organization_preference_value')
              .update({ value: storedValue, updated_at: new Date().toISOString() })
              .eq('id', existing.id);
            
            if (updateError) {
              console.error(`[DD Field Mapping] Error updating custom field ${customField.label}:`, updateError);
              mappingResults.push({ field: customField.label, status: 'error', error: updateError.message });
            } else {
              await enqueueFieldMappingWorkflowFanout({
                dueDiligenceSubmissionId: ddSubmission.id,
                tenantId,
                eventKey: `preference:${fma.id}:${mappingIndex}`,
                eventType: 'preference',
                organizationId,
                payload: {
                  field_id: target_field,
                  previous_value: existing.value,
                  new_value: storedValue,
                },
              });
              mappingResults.push({ field: customField.label, status: 'updated', type: 'custom' });
            }
          } else {
            const { error: insertError } = await supabase
              .from('organization_preference_value')
              .insert({
                organization_id: organizationId,
                field_id: target_field,
                value: storedValue
              });
            
            if (insertError) {
              console.error(`[DD Field Mapping] Error creating custom field ${customField.label}:`, insertError);
              mappingResults.push({ field: customField.label, status: 'error', error: insertError.message });
            } else {
              await enqueueFieldMappingWorkflowFanout({
                dueDiligenceSubmissionId: ddSubmission.id,
                tenantId,
                eventKey: `preference:${fma.id}:${mappingIndex}`,
                eventType: 'preference',
                organizationId,
                payload: {
                  field_id: target_field,
                  previous_value: undefined,
                  new_value: storedValue,
                },
              });
              mappingResults.push({ field: customField.label, status: 'created', type: 'custom' });
            }
          }
        }
      }
      
      const summary = summarizeMappingResults(mappingResults);
      const mappingStatus = summary.status;
      results.push({
        action: 'field_mapping',
        field_mapping_action_id: fma.id,
        mappings: mappingResults,
        status: mappingStatus
      });
      
      await addHistoryLogEntry(ddSubmission.id, tenantId, 'field_mapping_executed', triggeredBy, {
        ...summary.history,
        organization_id: organizationId
      });
      if (results[results.length - 1].status === 'success') {
        await checkpointCompletedAction(options, results[results.length - 1]);
      }
    }

    await dispatchFieldMappingWorkflowFanouts({
      dueDiligenceSubmissionId: ddSubmission.id,
      tenantId,
      baseUrl,
      dependencies: options.workflowFanoutDependencies,
    });
  } catch (error) {
    console.error('[DD Field Mapping] Error executing field mapping actions:', error);
    if (error.ddKnownQueryFailure || error.ddAmbiguousEffect || options.checkpointFailure) throw error;
    results.push({
      action: 'field_mapping',
      status: 'error',
      error: error.message
    });
  }
  
  return results;
}

// Helper to find a form field by label (case-insensitive partial match)
function findFieldByLabel(fields, labelPattern) {
  if (!fields || !labelPattern) return null;
  const pattern = labelPattern.toLowerCase().trim();
  return fields.find(f => {
    const label = (f.label || '').toLowerCase();
    return label === pattern || label.includes(pattern);
  });
}

// Transform education levels based on schooling selection
function transformEducationLevels(schoolingValues) {
  if (!schoolingValues || !Array.isArray(schoolingValues)) return [];
  
  const educationLevels = [];
  const schoolingStr = schoolingValues.join(' ').toLowerCase();
  
  // Pre-primary if contains ECED
  if (schoolingStr.includes('eced') || schoolingStr.includes('early childhood')) {
    educationLevels.push('Pre-primary');
  }
  
  // Primary if contains Grade 1-10
  const gradeNumbers = schoolingStr.match(/grade\s*(\d+)/gi) || [];
  const hasGrade1to10 = gradeNumbers.some(g => {
    const num = parseInt(g.replace(/\D/g, ''));
    return num >= 1 && num <= 10;
  });
  if (hasGrade1to10 || schoolingStr.includes('primary')) {
    educationLevels.push('Primary');
  }
  
  // Secondary if contains Grade 11 or 12
  const hasGrade11or12 = gradeNumbers.some(g => {
    const num = parseInt(g.replace(/\D/g, ''));
    return num >= 11;
  });
  if (hasGrade11or12 || schoolingStr.includes('secondary')) {
    educationLevels.push('Secondary');
  }
  
  return [...new Set(educationLevels)]; // Remove duplicates
}

// Determine organization type for Zoho (ESO or SO) based on form name/slug
function determineOrganizationType(formName, formSlug) {
  const name = (formName || '').toLowerCase();
  const slug = (formSlug || '').toLowerCase();
  
  // Use en-dash (U+2013) to match Zoho picklist values exactly
  // Zoho's picklist uses en-dashes, not regular hyphens
  if (name.includes('eso') || slug.includes('eso')) {
    return 'Member \u2013 Education Support Organisations';
  }
  if (name.includes('so') || slug.includes('so') || name.includes('school')) {
    return 'Member \u2013 School and ECED Operators';
  }
  // Default to ESO if can't determine
  return 'Member \u2013 Education Support Organisations';
}

export async function executeZohoCrmActions(stageId, ddSubmission, tenantId, triggeredBy, options = {}) {
  const results = [];
  const zohoIsConnected = options.isZohoCrmConnected || isZohoCrmConnected;
  const zohoCreateOrganization = options.createZohoOrganization || createZohoOrganization;
  const zohoLookupCountry = options.lookupCountryInZoho || lookupCountryInZoho;
  
  console.log('[DD Zoho CRM] ========== START executeZohoCrmActions ==========');
  console.log('[DD Zoho CRM] Params:', { stageId, tenantId, triggeredBy });
  console.log('[DD Zoho CRM] ddSubmission ID:', ddSubmission?.id);
  
  try {
    // Check if Zoho CRM is connected
    const isConnected = await zohoIsConnected(tenantId, {
      strictQueryErrors: shouldFailOnQueryError(options),
    });
    if (!isConnected) {
      console.log('[DD Zoho CRM] Zoho CRM not connected for tenant');
      return results;
    }
    
    const formSubmissionId = ddSubmission.form_submission_id;
    if (!formSubmissionId) {
      console.log('[DD Zoho CRM] No form submission ID, skipping');
      return results;
    }
    
    // Get form submission data
    const { data: formSubmission, error: subError } = await supabase
      .from('form_submission')
      .select('form_id, submission_data, organization_id')
      .eq('id', formSubmissionId)
      .eq('tenant_id', tenantId)
      .single();
    
    if (subError || !formSubmission) {
      console.error('[DD Zoho CRM] Could not find form submission:', subError);
      addQueryFailure(results, 'zoho_crm_create', subError || { message: 'Form submission not found' }, options);
      return results;
    }
    
    const formId = formSubmission.form_id;
    
    // Fetch Zoho CRM action configs for this stage and form
    // First try form-specific actions, then fall back to global actions (form_id IS NULL)
    console.log('[DD Zoho CRM] Querying actions for stage:', stageId, 'form:', formId);
    
    let { data: zohoCrmActions, error: zcError } = await supabase
      .from('stage_zoho_crm_action')
      .select('*')
      .eq('due_diligence_stage_id', stageId)
      .eq('tenant_id', tenantId)
      .eq('form_id', formId)
      .eq('is_active', true)
      .order('sort_order', { ascending: true });
    
    // If no form-specific actions found, check for global actions (form_id is null)
    if ((!zohoCrmActions || zohoCrmActions.length === 0) && !zcError) {
      console.log('[DD Zoho CRM] No form-specific actions found, checking for global actions (form_id is null)');
      const globalResult = await supabase
        .from('stage_zoho_crm_action')
        .select('*')
        .eq('due_diligence_stage_id', stageId)
        .eq('tenant_id', tenantId)
        .is('form_id', null)
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      
      if (globalResult.error) {
        addQueryFailure(results, 'zoho_crm_create', globalResult.error, options);
        return results;
      }
      zohoCrmActions = globalResult.data;
    }
    
    if (zcError) {
      console.log('[DD Zoho CRM] Query error:', zcError);
      addQueryFailure(results, 'zoho_crm_create', zcError, options);
      return results;
    }
    
    if (!zohoCrmActions || zohoCrmActions.length === 0) {
      console.log('[DD Zoho CRM] No Zoho CRM actions configured for this stage');
      return results;
    }
    
    console.log('[DD Zoho CRM] Found', zohoCrmActions.length, 'Zoho CRM action(s)');
    
    // Get form fields for label lookups
    const { data: form, error: formError } = await supabase
      .from('form')
      .select('id, name, slug, fields')
      .eq('id', formId)
      .single();
    
    if (formError || !form) {
      console.error('[DD Zoho CRM] Could not find form');
      addQueryFailure(results, 'zoho_crm_create', formError || { message: 'Source form not found' }, options);
      return results;
    }
    
    const formFields = form.fields || [];
    const originalData = formSubmission.submission_data || {};
    const reviewedData = ddSubmission.reviewed_form_values || {};
    const fieldReviewStatus = ddSubmission.field_review_status || {};

    // Helper to find field by label (case-insensitive partial match)
    const findFieldByLabel = (fields, labelSearch) => {
      if (!fields || !labelSearch) return null;
      const searchLower = labelSearch.toLowerCase();
      const field = fields.find(f =>
        f.label && f.label.toLowerCase().includes(searchLower)
      );
      return field?.id || field?.key || null;
    };

    // Resolve a mapped source field using the shared amended-vs-original
    // merge helper and log which source supplied the value.
    const getFieldValue = (_values, fieldKey, role) => {
      if (!fieldKey) return null;
      const { value, source, key } = resolveReviewedFieldValue({
        sourceFieldId: fieldKey,
        originalData,
        reviewedData,
        fieldReviewStatus,
        sourceFormFields: formFields,
      });
      console.log(
        `[DD Zoho CRM] field=${fieldKey}${role ? ` (${role})` : ''} resolvedKey=${key} source=${source} value=${previewFieldValue(value)}`
      );
      return value === undefined ? null : value;
    };

    // Kept for callers that pass merged formValues (none after this refactor),
    // mirrors the legacy signature `(formValues, fieldKey)`.
    const formValues = originalData;
    
    // Extract logo URL from File Upload field
    const logoField = findFieldByLabel(formFields, 'logo');
    let logoUrl = null;
    
    // Helper to extract file metadata from various file upload value structures
    // File uploads in this system store as: { file_url: "...", storage_path: "...", bucket: "...", file_name: "..." }
    // The file_url is often a relative path like /api/storage/secure-url?... which is internal
    // We need storage_path and bucket to generate a Supabase signed URL
    const extractFileMetadata = (value, depth = 0) => {
      if (!value || depth > 3) return null; // Limit recursion depth
      
      // Handle string values - might be JSON
      if (typeof value === 'string') {
        // Check if it's a JSON string (starts with { or [)
        if (value.startsWith('{') || value.startsWith('[')) {
          try {
            const parsed = JSON.parse(value);
            return extractFileMetadata(parsed, depth + 1);
          } catch (e) {
            console.log('[DD Zoho CRM] Failed to parse logo JSON string');
            return null;
          }
        }
        // Direct URL string
        if (value.startsWith('http')) {
          return { directUrl: value };
        }
        return null;
      }
      
      // Array of files - take the first one
      if (Array.isArray(value)) {
        if (value.length === 0) return null;
        return extractFileMetadata(value[0], depth + 1);
      }
      
      // Object - extract storage metadata
      if (typeof value === 'object') {
        // If we have storage_path and bucket, we can generate a signed URL
        if (value.storage_path && value.bucket) {
          console.log('[DD Zoho CRM] Found storage metadata - bucket:', value.bucket, 'path:', value.storage_path);
          return {
            bucket: value.bucket,
            storagePath: value.storage_path,
            isPrivate: value.is_private !== false // default to private
          };
        }
        
        // Direct http URL
        const directUrl = value.file_url || value.url || value.publicUrl || value.signedUrl || value.downloadUrl || value.src;
        if (directUrl && typeof directUrl === 'string' && directUrl.startsWith('http')) {
          return { directUrl };
        }
        
        // Common wrapper properties
        if (value.value) return extractFileMetadata(value.value, depth + 1);
        if (value.data) return extractFileMetadata(value.data, depth + 1);
        if (value.file) return extractFileMetadata(value.file, depth + 1);
        if (value.files) return extractFileMetadata(value.files, depth + 1);
        if (value.metadata?.url) return { directUrl: value.metadata.url };
        
        // Log what keys we found to help debug
        console.log('[DD Zoho CRM] Could not extract file metadata from object, keys:', Object.keys(value).join(', '));
        return null;
      }
      
      return null;
    };
    
    // Generate a Supabase signed URL from storage metadata
    // Note: Signed URLs can be long (500+ chars), but Zoho's limit is 450
    // For private buckets, we must use signed URLs (public URLs return 404)
    const generateSignedUrl = async (metadata) => {
      if (!metadata) return null;
      
      // Already have a direct URL
      if (metadata.directUrl) {
        console.log('[DD Zoho CRM] Using direct URL from metadata');
        return metadata.directUrl;
      }
      
      // Generate URL from bucket/path
      if (metadata.bucket && metadata.storagePath) {
        try {
          console.log('[DD Zoho CRM] Generating URL for bucket:', metadata.bucket, 'path:', metadata.storagePath);
          
          // Check if bucket is private (contains "private" in name or isPrivate flag)
          const isPrivateBucket = metadata.isPrivate || 
                                  metadata.bucket.toLowerCase().includes('private');
          
          // For public buckets only, try getPublicUrl (shorter, permanent)
          if (!isPrivateBucket) {
            const { data: publicData } = supabase.storage
              .from(metadata.bucket)
              .getPublicUrl(metadata.storagePath);
            
            if (publicData?.publicUrl && publicData.publicUrl.length <= 450) {
              console.log('[DD Zoho CRM] Using public URL, length:', publicData.publicUrl.length);
              return publicData.publicUrl;
            }
          }
          
          // For private buckets or if public URL too long, use signed URL
          console.log('[DD Zoho CRM] Generating signed URL for private bucket');
          const { data, error } = await supabase.storage
            .from(metadata.bucket)
            .createSignedUrl(metadata.storagePath, 60 * 60 * 24 * 7); // 7 days
          
          if (error) {
            console.error('[DD Zoho CRM] Failed to generate signed URL:', error.message);
            return null;
          }
          
          console.log('[DD Zoho CRM] Generated signed URL, length:', data.signedUrl.length);
          return data.signedUrl;
        } catch (err) {
          console.error('[DD Zoho CRM] Error generating URL:', err.message);
          return null;
        }
      }
      
      return null;
    };
    
    // Validate URL for Zoho's website field (max 450 chars, must be http/https)
    const validateLogoUrl = (url) => {
      if (!url || typeof url !== 'string') return null;
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        console.log('[DD Zoho CRM] Logo URL does not start with http/https:', url.substring(0, 50));
        return null;
      }
      if (url.length > 450) {
        console.log('[DD Zoho CRM] Logo URL exceeds 450 chars (length:', url.length, '), skipping');
        return null;
      }
      return url;
    };
    
    if (logoField) {
      const logoValue = getFieldValue(formValues, logoField);
      console.log('[DD Zoho CRM] Logo field found:', logoField, 'type:', typeof logoValue, 'isArray:', Array.isArray(logoValue));
      if (logoValue && typeof logoValue === 'object') {
        console.log('[DD Zoho CRM] Logo value keys:', Object.keys(logoValue).join(', '));
      } else if (logoValue && typeof logoValue === 'string') {
        console.log('[DD Zoho CRM] Logo value is string, length:', logoValue.length, 'preview:', logoValue.substring(0, 100));
      }
      const fileMetadata = extractFileMetadata(logoValue);
      if (fileMetadata) {
        const rawLogoUrl = await generateSignedUrl(fileMetadata);
        logoUrl = validateLogoUrl(rawLogoUrl);
      }
    } else {
      console.log('[DD Zoho CRM] No logo field found in form fields. Available labels:', formFields.map(f => f.label).filter(Boolean).join(', '));
    }
    
    // Fallback 1: Check submission_document table (primary source for versioned documents)
    // Logo files were migrated to public-assets bucket via submission_document
    // Known logo field ID from ESO/Partner/SO Long forms
    const LOGO_FIELD_ID = 'field_1768830324467';
    
    if (!logoUrl) {
      console.log('[DD Zoho CRM] No valid logo from form field, checking submission_document table...');
      
      // Query by exact field ID first, then fallback to field name containing 'logo'
      // Scoped by form_submission_id (which is already tenant-scoped from parent query)
      // Note: submission_document table has file_url but NOT bucket/storage_path columns
      let submissionDocs = null;
      let sdError = null;
      
      // First try exact field ID match
      const exactResult = await supabase
        .from('submission_document')
        .select('id, field_name, file_url, file_name, version, tenant_id')
        .eq('form_submission_id', formSubmissionId)
        .eq('tenant_id', tenantId)
        .eq('field_name', LOGO_FIELD_ID)
        .order('version', { ascending: false })
        .limit(1);
      
      if (exactResult.error) {
        console.log('[DD Zoho CRM] Error querying submission_document (exact):', exactResult.error.message);
      } else if (exactResult.data?.length > 0) {
        submissionDocs = exactResult.data;
        console.log('[DD Zoho CRM] Found logo by exact field ID:', LOGO_FIELD_ID);
      } else {
        // Fallback: search by field name containing 'logo' (case-insensitive)
        // Still scoped by tenant_id for multi-tenant safety
        const fuzzyResult = await supabase
          .from('submission_document')
          .select('id, field_name, file_url, file_name, version, tenant_id')
          .eq('form_submission_id', formSubmissionId)
          .eq('tenant_id', tenantId)
          .ilike('field_name', '%logo%')
          .order('version', { ascending: false })
          .limit(1);
        
        submissionDocs = fuzzyResult.data;
        sdError = fuzzyResult.error;
        if (submissionDocs?.length > 0) {
          console.log('[DD Zoho CRM] Found logo by fuzzy field name match:', submissionDocs[0].field_name);
        }
      }
      
      if (sdError) {
        console.log('[DD Zoho CRM] Error querying submission_document:', sdError.message);
      } else if (submissionDocs?.[0]) {
        const doc = submissionDocs[0];
        console.log('[DD Zoho CRM] Found logo in submission_document - file_url:', doc.file_url?.substring(0, 100));
        
        // submission_document stores the complete file_url directly
        // Check if it's already a public Supabase URL (no need for signed URL)
        if (doc.file_url) {
          const isPublicUrl = doc.file_url.includes('/storage/v1/object/public/');
          const isHttpUrl = doc.file_url.startsWith('http');
          
          if (isPublicUrl || isHttpUrl) {
            // Public Supabase URLs or direct HTTP URLs can be used directly
            console.log('[DD Zoho CRM] Using direct URL from submission_document, isPublic:', isPublicUrl, 'length:', doc.file_url.length);
            // Apply validateLogoUrl to enforce 450 char limit for Zoho compatibility
            logoUrl = validateLogoUrl(doc.file_url);
            if (!logoUrl && doc.file_url.length > 450) {
              console.log('[DD Zoho CRM] Public URL exceeds 450 chars and was rejected');
            }
          } else if (doc.file_url.startsWith('/api/storage/')) {
            // Internal API URL - need to parse and generate external URL
            console.log('[DD Zoho CRM] Internal API URL detected, attempting to extract storage info...');
            try {
              const queryString = doc.file_url.split('?')[1];
              if (!queryString) {
                console.log('[DD Zoho CRM] Internal URL has no query string, cannot parse');
              } else {
                const urlParams = new URLSearchParams(queryString);
                const bucket = urlParams.get('bucket');
                const path = urlParams.get('path');
                
                if (bucket && path) {
                  const decodedPath = decodeURIComponent(path);
                  console.log('[DD Zoho CRM] Parsed storage - bucket:', bucket, 'path:', decodedPath.substring(0, 50));
                  
                  // Generate appropriate URL based on bucket type
                  if (bucket === 'public-assets') {
                    const { data: publicData } = supabase.storage.from(bucket).getPublicUrl(decodedPath);
                    if (publicData?.publicUrl) {
                      console.log('[DD Zoho CRM] Generated public URL, length:', publicData.publicUrl.length);
                      logoUrl = validateLogoUrl(publicData.publicUrl);
                    }
                  } else {
                    // Private bucket - generate signed URL
                    const signedResult = await generateSignedUrl({ bucket, storagePath: decodedPath });
                    logoUrl = validateLogoUrl(signedResult);
                  }
                } else {
                  console.log('[DD Zoho CRM] Missing bucket or path in internal URL');
                }
              }
            } catch (parseErr) {
              console.log('[DD Zoho CRM] Failed to parse internal URL:', parseErr.message);
            }
          } else {
            console.log('[DD Zoho CRM] Unrecognized URL format:', doc.file_url.substring(0, 50));
          }
        }
        
        if (logoUrl) {
          console.log('[DD Zoho CRM] Found valid logo URL in submission_document table, length:', logoUrl.length);
        }
      }
    }
    
    // Fallback 2: Check due_diligence_document table (legacy)
    if (!logoUrl) {
      console.log('[DD Zoho CRM] No logo in submission_document, checking due_diligence_document table...');
      const { data: ddDocuments } = await supabase
        .from('due_diligence_document')
        .select('id, document_type, file_url, storage_path, bucket, tenant_id')
        .eq('form_submission_due_diligence_id', ddSubmission.id)
        .eq('tenant_id', tenantId)
        .eq('document_type', 'logo')
        .limit(1);
      
      if (ddDocuments?.[0]) {
        const doc = ddDocuments[0];
        // For public-assets bucket, use public URL directly
        if (doc.storage_path && doc.bucket) {
          console.log('[DD Zoho CRM] Found document with storage metadata');
          if (doc.bucket === 'public-assets') {
            const { data: publicData } = supabase.storage
              .from(doc.bucket)
              .getPublicUrl(doc.storage_path);
            
            if (publicData?.publicUrl) {
              logoUrl = validateLogoUrl(publicData.publicUrl);
            }
          } else {
            const rawDocUrl = await generateSignedUrl({ bucket: doc.bucket, storagePath: doc.storage_path });
            logoUrl = validateLogoUrl(rawDocUrl);
          }
        } else if (doc.file_url && doc.file_url.startsWith('http')) {
          logoUrl = validateLogoUrl(doc.file_url);
        }
        if (logoUrl) {
          console.log('[DD Zoho CRM] Found valid logo URL in due_diligence_document table');
        }
      }
    }
    
    console.log('[DD Zoho CRM] Final logo URL:', logoUrl ? `valid (${logoUrl.length} chars)` : 'null');
    
    for (const action of zohoCrmActions) {
      if (options.completedActionKeys?.has(`zoho:${action.id}`)) {
        continue;
      }
      try {
        console.log('[DD Zoho CRM] Processing action:', action.id);
        
        // Skip if already executed for this submission
        if (ddSubmission.zoho_crm_account_id) {
          console.log('[DD Zoho CRM] Zoho CRM account already created:', ddSubmission.zoho_crm_account_id);
          results.push({
            action: 'zoho_crm_create',
            action_id: action.id,
            status: 'skipped',
            reason: 'Already synced to Zoho CRM',
            zoho_account_id: ddSubmission.zoho_crm_account_id
          });
          continue;
        }
        
        // Field mappings - find by label
        const orgNameField = findFieldByLabel(formFields, 'Name of organisation') || 
                             findFieldByLabel(formFields, 'Organisation name') ||
                             findFieldByLabel(formFields, 'Organization name');
        const websiteField = findFieldByLabel(formFields, 'Organisation website') ||
                             findFieldByLabel(formFields, 'Website');
        const countriesField = findFieldByLabel(formFields, 'Countries of operation');
        const schoolingField = findFieldByLabel(formFields, 'What level of schooling');
        const servicesField = findFieldByLabel(formFields, 'what services do you provide') ||
                              findFieldByLabel(formFields, 'services provided');
        const themesField = findFieldByLabel(formFields, 'specific focus on the following') ||
                            findFieldByLabel(formFields, 'emerging or existing themes');
        
        // Extract values
        let orgName = getFieldValue(formValues, orgNameField);
        const website = getFieldValue(formValues, websiteField);
        
        // Check if orgName is a UUID (organization ID reference) and resolve to actual name
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (orgName && uuidPattern.test(orgName)) {
          console.log('[DD Zoho CRM] orgName is a UUID, looking up organization name:', orgName);
          const resolvedName = await getOrganizationName(orgName);
          if (resolvedName) {
            console.log('[DD Zoho CRM] Resolved organization name:', resolvedName);
            orgName = resolvedName;
          } else {
            console.log('[DD Zoho CRM] Could not resolve organization UUID to name, using as-is');
          }
        }
        const countriesRaw = getFieldValue(formValues, countriesField);
        const schoolingRaw = getFieldValue(formValues, schoolingField);
        const servicesRaw = getFieldValue(formValues, servicesField);
        const themesRaw = getFieldValue(formValues, themesField);
        
        // Normalize arrays
        const countries = Array.isArray(countriesRaw) ? countriesRaw : 
                          (countriesRaw ? [countriesRaw] : []);
        const schoolingLevels = Array.isArray(schoolingRaw) ? schoolingRaw :
                                (schoolingRaw ? [schoolingRaw] : []);
        const services = Array.isArray(servicesRaw) ? servicesRaw :
                         (servicesRaw ? [servicesRaw] : []);
        const themes = Array.isArray(themesRaw) ? themesRaw :
                       (themesRaw ? [themesRaw] : []);
        
        // Transform education levels
        const educationLevels = transformEducationLevels(schoolingLevels);
        
        // Determine org type based on form
        const orgType = determineOrganizationType(form.name, form.slug);
        
        console.log('[DD Zoho CRM] Field values:', {
          orgName,
          website,
          countriesCount: countries.length,
          educationLevels,
          orgType,
          servicesCount: services.length,
          themesCount: themes.length,
          logoUrl
        });
        
        if (!orgName) {
          results.push({
            action: 'zoho_crm_create',
            action_id: action.id,
            status: 'requires_attention',
            reason: 'No organisation name found in submission'
          });
          continue;
        }
        
        // Build country subform by looking up each country
        const countrySubform = [];
        for (const countryName of countries) {
          const countryRecord = await zohoLookupCountry(tenantId, countryName);
          if (countryRecord) {
            countrySubform.push({
              Countries_of_ops: { id: countryRecord.id },
              GSF_Region_Classification_1: countryRecord.GSF_Region_Classification,
              Income_Group_1: countryRecord.Income_Group,
              Flag_1: countryRecord.Flag
            });
          } else {
            console.log('[DD Zoho CRM] Country not found in Zoho:', countryName);
            // Add without lookup data
            countrySubform.push({
              Country_Name: countryName
            });
          }
        }
        
        // Build the Zoho organization record
        // Note: Field names must match exact Zoho CRM API names (case-sensitive)
        // Account_Type uses en-dash (U+2013) to match Zoho picklist values
        if (orgType) {
          console.log('[DD Zoho CRM] Account_Type value:', JSON.stringify(orgType), 'char codes:', [...orgType].map(c => c.charCodeAt(0)));
        }
        
        const orgData = {
          Account_Name: orgName,
          Lifecycle_Status: 'Current',
          Account_Type: orgType,
          Website: website || undefined,
          Org_logo_URL: logoUrl || undefined  // Note: lowercase 'l' in logo
        };
        
        // Add multi-select fields (using exact Zoho API field names)
        if (educationLevels.length > 0) {
          orgData.Education_levels = educationLevels;  // Note: lowercase 'l' in levels
        }
        if (countries.length > 0) {
          orgData.Countries_of_Operation = countries;
        }
        if (services.length > 0) {
          orgData.Services_provided_to_partner_schools = services;  // Correct API name
        }
        if (themes.length > 0) {
          orgData.Do_programs_focus_on_key_emerging_existing_themes = themes;  // Correct API name
        }
        
        // Add country subform
        if (countrySubform.length > 0) {
          orgData.Countries1 = countrySubform;  // Correct API name is Countries1
        }
        
        // Create the organization in Zoho CRM
        const createResult = await zohoCreateOrganization(tenantId, orgData);
        
        if (createResult.success) {
          // Update DD submission with Zoho account ID
          const { error: linkageError } = await supabase
            .from('form_submission_due_diligence')
            .update({ 
              zoho_crm_account_id: createResult.id,
              updated_at: new Date().toISOString()
            })
            .eq('id', ddSubmission.id)
            .eq('tenant_id', tenantId);
          if (linkageError) {
            throw createAmbiguousZohoPersistenceError(
              'Could not persist Zoho account linkage after provider success',
              linkageError,
            );
          }
          
          // Update action execution tracking
          const { error: trackingError } = await supabase
            .from('stage_zoho_crm_action')
            .update({
              last_executed_at: new Date().toISOString(),
              last_execution_result: createResult
            })
            .eq('id', action.id);
          if (trackingError) {
            throw createAmbiguousZohoPersistenceError(
              'Could not persist Zoho action execution after provider success',
              trackingError,
            );
          }
          
          results.push({
            action: 'zoho_crm_create',
            action_id: action.id,
            status: 'success',
            zoho_account_id: createResult.id,
            org_name: orgName
          });
          
          await addHistoryLogEntry(ddSubmission.id, tenantId, 'zoho_crm_synced', triggeredBy, {
            zoho_account_id: createResult.id,
            org_name: orgName
          });
          await checkpointCompletedAction(options, results[results.length - 1]);
          
          console.log('[DD Zoho CRM] Successfully created organization:', createResult.id);
        } else {
          results.push({
            action: 'zoho_crm_create',
            action_id: action.id,
            status: 'error',
            error: createResult.error,
            org_name: orgName
          });
          
          console.error('[DD Zoho CRM] Failed to create organization:', createResult.error);
        }
      } catch (actionError) {
        console.error('[DD Zoho CRM] Error executing action:', action.id, actionError);
        if (actionError.ddKnownQueryFailure || actionError.ddAmbiguousEffect || options.checkpointFailure) throw actionError;
        results.push({
          action: 'zoho_crm_create',
          action_id: action.id,
          status: 'error',
          error: actionError.message
        });
      }
    }
  } catch (error) {
    console.error('[DD Zoho CRM] Error executing Zoho CRM actions:', error);
    if (error.ddKnownQueryFailure || error.ddAmbiguousEffect || options.checkpointFailure) throw error;
    results.push({
      action: 'zoho_crm_create',
      status: 'error',
      error: error.message
    });
  }
  
  console.log('[DD Zoho CRM] ========== END executeZohoCrmActions ==========');
  return results;
}

export async function executeStageActions(stageId, ddSubmission, tenantId, triggeredBy, options = {}) {
  console.log('[DD Stage Actions] executeStageActions called:', {
    stageId,
    ddSubmissionId: ddSubmission?.id,
    formSubmissionId: ddSubmission?.form_submission_id,
    tenantId,
    triggeredBy
  });
  
  const formId = ddSubmission.form_submission?.form_id || ddSubmission.form_id;
  const stageActionOccurrenceId = options.stageActionOccurrenceId
    || options.executionId
    || ddSubmission.stage_action_occurrence_id
    || ddSubmission.id
    || `${stageId}:${formId || 'unknown'}`;
  
  if (!formId) {
    console.log('[DD Stage Actions] No formId in submission, looking up from form_submission table');
    const { data: formSub, error: formSubError } = await supabase
      .from('form_submission')
      .select('form_id')
      .eq('id', ddSubmission.form_submission_id)
      .single();
    if (formSubError) {
      const error = createKnownQueryError('Could not load form submission for due-diligence stage actions', formSubError);
      if (shouldFailOnQueryError(options)) throw error;
      return { stage_actions_results: [{
        action: 'stage_actions',
        status: 'error',
        error: error.message,
        failure_kind: 'query',
      }] };
    }
    
    if (formSub) {
      ddSubmission.form_id = formSub.form_id;
      console.log('[DD Stage Actions] Found form_id:', formSub.form_id);
    } else {
      console.log('[DD Stage Actions] Could not find form_id for submission:', ddSubmission.form_submission_id);
    }
  }

  const effectiveFormId = ddSubmission.form_submission?.form_id || ddSubmission.form_id;
  console.log('[DD Stage Actions] Querying DD config for form_id:', effectiveFormId, 'tenant_id:', tenantId);
  
  const { data: ddConfig, error: configError } = await supabase
    .from('form_due_diligence_config')
    .select('*')
    .eq('form_id', effectiveFormId)
    .eq('tenant_id', tenantId)
    .single();

  if (configError && !isMissingRowError(configError)) {
    console.error('[DD Stage Actions] Error fetching DD config:', configError);
    const error = createKnownQueryError('Could not load due-diligence stage configuration', configError);
    if (shouldFailOnQueryError(options)) throw error;
    return { stage_actions_results: [{
      action: 'stage_actions',
      status: 'error',
      error: error.message,
      failure_kind: 'query',
    }] };
  }

  if (!ddConfig) {
    console.log('[DD Stage Actions] No DD config found, returning empty results');
    return { stage_actions_results: [] };
  }

  const affiliationResult = await executeAffiliationReviewStage({
    db: supabase, config: ddConfig, stageId, submission: ddSubmission,
    tenantId, actor: triggeredBy, occurrenceId: stageActionOccurrenceId,
  });
  if (affiliationResult) return affiliationResult;
  
  console.log('[DD Stage Actions] Found DD config with', ddConfig.workflow_stages?.length || 0, 'stages');

  const workflowStages = ddConfig.workflow_stages || [];
  const stage = workflowStages.find(s => s.id === stageId);
  
  if (!stage) {
    console.log('[DD Stage Actions] Stage not found:', stageId, 'available stages:', workflowStages.map(s => s.id));
  } else {
    console.log('[DD Stage Actions] Found stage:', stageId);
  }
  
  const results = [];

  // Execute contract sending actions if stage has them configured
  if (stage) {
    // Support both "actions" and "stage_actions" keys for compatibility
    const stageActions = stage.actions || stage.stage_actions;
    const sendContracts = stageActions?.send_contracts || [];
    console.log('[DD Stage Actions] Stage has', sendContracts.length, 'send_contracts actions:', sendContracts);
    
    if (sendContracts.length > 0) {
      console.log('[DD Stage Actions] Executing contract sending for contact fields:', sendContracts);
      const contractResults = await executeContractSendingActions(
        sendContracts,
        ddSubmission,
        tenantId,
        triggeredBy,
        options
      );
      console.log('[DD Stage Actions] Contract sending results:', contractResults.length, 'contracts processed');
      results.push(...contractResults);
    }
  }

  // Execute meeting request actions (stored in stage_meeting_request table)
  // These are stored separately from workflow stage config, so always check
  const meetingResults = await executeMeetingRequestActions(
    stageId,
    ddSubmission,
    tenantId,
    triggeredBy,
    options
  );
  results.push(...meetingResults);

  // Execute email template actions (stored in stage_email_action table)
  const emailResults = await executeEmailTemplateActions(
    stageId,
    ddSubmission,
    tenantId,
    triggeredBy,
    options
  );
  results.push(...emailResults);

  // Execute member creation actions (stored in stage_member_action table)
  // Pass the config ID to ensure actions are scoped to this specific form's config
  const memberResults = await executeMemberCreationActions(
    stageId,
    ddSubmission,
    tenantId,
    triggeredBy,
    { ...options, configId: ddConfig.id }
  );
  results.push(...memberResults);

  // Execute field mapping actions (stored in stage_field_mapping_action table)
  const fieldMappingResults = await executeFieldMappingActions(
    stageId,
    ddSubmission,
    tenantId,
    triggeredBy,
    {
      ...options,
      stageActionOccurrenceId,
      memberMappingStageConfig: ddConfig,
      memberMappingConfigPersisted: true,
      memberMappingFormId: effectiveFormId,
    }
  );
  results.push(...fieldMappingResults);

  // Execute Zoho CRM actions (stored in stage_zoho_crm_action table)
  const zohoCrmResults = await executeZohoCrmActions(
    stageId,
    ddSubmission,
    tenantId,
    triggeredBy,
    options
  );
  results.push(...zohoCrmResults);

  console.log('[DD Stage Actions] Completed all stage actions, total results:', results.length);
  return { stage_actions_results: results };
}

export const __testables = {
  actionCheckpointKey,
  applyContractDelivery,
  checkpointCompletedAction,
  checkpointMemberCreation,
  coerceMemberCoreMappingValue,
  createAmbiguousContractPersistenceError,
  createEmailDeliveryError,
  contractDeliveryStatus,
  executeMemberFieldMappingActions,
  resolveStageMappingSource,
  isMissingRowError,
  pendingContractSigners,
  shouldFailOnQueryError,
};

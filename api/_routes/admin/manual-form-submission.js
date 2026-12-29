import { getSessionMember } from '../../_lib/session.js';
import { createClient } from '../../_lib/supabaseClient.js';
import { createFormRelationshipService, FormRelationshipError } from '../../_lib/formRelationshipOptions.js';
import { validateRepeatableRowSubmission } from '../../_lib/formRepeatableRowValidation.js';
import { snapshotFormNotListedLabels } from '../../../shared/formNotListedChoice.js';
import {
  validateFormOrganisationGroupAnswers,
  validateOrganisationGroupDependentOrganizationAnswers,
} from '../../_lib/formOrganisationGroups.js';
import { invalidRequiredAddressLookupFields } from '../../_lib/idealPostcodes.js';
import { computeAuthoritativeHiddenFieldIds } from '../../_lib/formFieldVisibility.js';
import { rulesUseLmicOperators } from '../../_lib/formLmicConditions.js';
import { loadTenantLmicCodes } from '../../_lib/tenantLmicCodes.js';
import { validateFutureDateFields } from '../../../shared/formFutureDates.js';
import { resolveFormBundle, FormBundleError } from '../../_lib/formBundles.js';

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;
const supabase = supabaseUrl && supabaseServiceKey 
  ? createClient(supabaseUrl, supabaseServiceKey)
  : null;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const sessionMember = await getSessionMember(req);
  
  if (!sessionMember) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  try {
    const tenantId = sessionMember.tenant_id;
    if (!tenantId) {
      return res.status(403).json({ error: 'Workspace context required' });
    }

    const roleId = sessionMember.role_id;
    if (roleId) {
      const { data: role } = await supabase
        .from('role')
        .select('excluded_features')
        .eq('id', roleId)
        .single();

      const excludedFeatures = role?.excluded_features || [];
      if (excludedFeatures.includes('page_FormSubmissions') || excludedFeatures.includes('page_FormManagement')) {
        return res.status(403).json({ error: 'Access denied - insufficient permissions' });
      }
    }

    const { form_id, form_name, submitted_by_name, submitted_by_email, submission_data } = req.body;

    if (!form_id) {
      return res.status(400).json({ error: 'Form ID is required' });
    }

    const { data: form, error: formError } = await supabase
      .from('form')
      .select('id, name, tenant_id, due_diligence_required, fields, pages, visibility_rules')
      .eq('id', form_id)
      .eq('tenant_id', tenantId)
      .single();

    if (formError || !form) {
      return res.status(404).json({ error: 'Form not found or not accessible' });
    }
    const visibilityOptions = rulesUseLmicOperators(form.visibility_rules)
      ? { lmicCodes: await loadTenantLmicCodes(supabase, tenantId) }
      : {};
    const hiddenFieldIds = await computeAuthoritativeHiddenFieldIds({
      db: supabase,
      tenantId,
      form,
      formValues: submission_data || {},
      visibilityOptions,
    });
    const invalidAddressFields = invalidRequiredAddressLookupFields(
      form.fields || [],
      submission_data || {},
      hiddenFieldIds,
    );
    if (invalidAddressFields.length) {
      return res.status(400).json({
        error: 'Required address information is missing',
        code: 'ADDRESS_COMPONENTS_REQUIRED',
        fields: invalidAddressFields,
      });
    }
    const futureDateErrors = validateFutureDateFields(
      form.fields || [],
      submission_data || {},
      { hiddenFieldIds },
    );
    if (futureDateErrors.length) {
      return res.status(400).json({
        error: 'Form answers failed validation',
        code: 'FUTURE_DATE_INVALID',
        details: futureDateErrors,
      });
    }

    try {
      await validateRepeatableRowSubmission({
        db: supabase,
        tenantId,
        form,
        submissionData: submission_data || {},
        visibilityOptions,
        hiddenFieldIds,
      });
      await createFormRelationshipService({ db: supabase, tenantId }).validateSubmission({
        form,
        submissionData: submission_data || {},
        visibilityOptions,
        hiddenFieldIds,
      });
    } catch (error) {
      if (error instanceof FormRelationshipError && error.status < 500) {
        if (error.details) {
          return res.status(400).json({
            error: 'Invalid repeatable row submission',
            code: error.code,
            details: error.details,
          });
        }
        return res.status(400).json({ error: 'Invalid relationship selection' });
      }
      console.error('[Manual Form Submission] Relationship selection validation failed:', error);
      return res.status(500).json({ error: 'Failed to validate submission' });
    }

    try {
      await validateFormOrganisationGroupAnswers({
        db: supabase,
        tenantId,
        fields: form.fields || [],
        submissionData: submission_data || {},
        hiddenFieldIds,
      });
      await validateOrganisationGroupDependentOrganizationAnswers({
        db: supabase,
        tenantId,
        fields: form.fields || [],
        submissionData: submission_data || {},
        hiddenFieldIds,
      });
    } catch (error) {
      if (error?.code === 'INVALID_ORGANISATION_GROUP') {
        return res.status(400).json({ error: 'Invalid organisation group selection' });
      }
      if (error?.code === 'INVALID_ORGANISATION_GROUP_ORGANISATION') {
        return res.status(400).json({ error: 'Invalid organisation selection for the selected group' });
      }
      console.error('[Manual Form Submission] Organisation group validation failed:', error);
      return res.status(500).json({ error: 'Failed to validate submission' });
    }

    // Recompute hidden markers and labels; manual entry cannot forge either.
    const bundleValues = { ...(submission_data || {}) };
    await resolveFormBundle(supabase, form, bundleValues, { hiddenFieldIds });
    const submissionRecord = {
      form_id,
      form_name: form_name || form.name,
      submitted_by_name: submitted_by_name || null,
      submitted_by_email: submitted_by_email || null,
      submission_data: snapshotFormNotListedLabels(form.fields || [], bundleValues),
      created_date: new Date().toISOString(),
      tenant_id: tenantId,
    };

    const { data: submission, error: insertError } = await supabase
      .from('form_submission')
      .insert(submissionRecord)
      .select('id')
      .single();

    if (insertError) {
      if (/Bundle is sold out|Bundle is unavailable/.test(insertError.message || '')) {
        return res.status(409).json({ code: 'BUNDLE_UNAVAILABLE', error: 'This bundle is no longer available. Your other answers are saved here; please choose another bundle.' });
      }
      console.error('[Manual Form Submission] Insert error:', insertError);
      return res.status(500).json({ error: 'Failed to create submission' });
    }

    console.log('[Manual Form Submission] Created submission:', submission.id, 'for form:', form_id);

    let ddRecordId = null;

    if (form.due_diligence_required) {
      console.log('[Manual Form Submission] Form requires DD, creating DD record (no stage actions)');
      
      const { data: ddConfig } = await supabase
        .from('form_due_diligence_config')
        .select('workflow_stages')
        .eq('form_id', form_id)
        .eq('tenant_id', tenantId)
        .single();
      
      const workflowStages = ddConfig?.workflow_stages || [];
      const initialStage = workflowStages.find(s => s.is_initial) || workflowStages[0];
      const initialStatus = initialStage?.id || 'new';
      
      const ddRecord = {
        form_submission_id: submission.id,
        tenant_id: tenantId,
        application_uid: `DD-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        original_form_values: submission_data || {},
        reviewed_form_values: submission_data || {},
        field_review_status: {},
        workflow_status: initialStatus,
        history_log: [{
          timestamp: new Date().toISOString(),
          event_type: 'manual_entry',
          user_email: sessionMember.email || 'Admin',
          details: {
            form_submission_id: submission.id,
            initial_status: initialStatus,
            note: 'Manually added via admin interface - no stage actions triggered'
          }
        }]
      };

      const { data: newDDRecord, error: ddInsertError } = await supabase
        .from('form_submission_due_diligence')
        .insert(ddRecord)
        .select('id')
        .single();

      if (ddInsertError) {
        console.error('[Manual Form Submission] DD record insert error:', ddInsertError);
      } else {
        ddRecordId = newDDRecord.id;
        console.log('[Manual Form Submission] Created DD record:', ddRecordId, '(no stage actions executed)');
      }
    }

    return res.status(200).json({ 
      success: true, 
      submission_id: submission.id,
      dd_record_id: ddRecordId,
      message: form.due_diligence_required 
        ? 'Submission and DD record created successfully (no workflows or stage actions triggered)'
        : 'Submission created successfully (no workflows triggered)'
    });

  } catch (error) {
    if (error instanceof FormBundleError) return res.status(error.status).json({ error: error.message, code: error.code });
    console.error('[Manual Form Submission] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

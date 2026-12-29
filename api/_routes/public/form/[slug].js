import { surveyLifecycleState, surveyUnavailable } from '../../../_lib/surveyLifecycleState.js';
import { getTenantContext, hasAdminAccess } from '../../../_lib/tenantContext.js';
import { createClient } from '../../../_lib/supabaseClient.js';
import { resolveTenantFromRequest } from '../../../_lib/tenantResolver.js';
import { getSession } from '../../../_lib/session.js';
import { rulesUseLmicOperators } from '../../../_lib/formLmicConditions.js';
import { loadTenantLmicCodes } from '../../../_lib/tenantLmicCodes.js';
import { resolveFormAccess as defaultResolveFormAccess, sendFormAccessDenied } from '../../../_lib/formAccessPolicy.js';
import { isFormScheduleAvailable } from '../../../_lib/formAvailability.js';
import { getPublicFormWidth } from '../../../../shared/formWidth.js';
import { DEPARTMENT_CURRENT_SET_FORM_ID } from '../../../_lib/departmentCurrentSet.js';
import {
  classifyFormMutationContract,
  supportsApplicantContinuationIssuance,
} from '../../../../shared/formMutationContract.js';
import { surveySignInPolicy } from '../../../../shared/surveyCompletionPolicy.js';
import { normalizeFormAiJourneySettings, isFormEligibleForAiJourney } from '../../../../shared/formAiJourney.js';

const PUBLIC_FORM_FIELDS = [
  'member_affiliation_enabled',
  'id', 'name', 'slug', 'description', 'fields', 'is_active', 
  'layout_type', 'form_width', 'submit_button_text', 'success_message', 'redirect_url',
  'send_email', 'email_templates', 'prefill_source', 'prefill_source_field_id',
  'visibility_rules', 'pages',
  'deactivate_at', 'deactivate_timezone',
  'entity_pipelines',
  'uniqueness_checks', 'application_level',
  'blank_layout',
  'require_authentication', 'updated_at',
  'allow_submitter_email_copy',
  'allow_save_continue_later',
  'mutation_access_policy',
  // Survey forms (Task #3330): the public renderer needs the type flag and
  // the presentation subset of survey settings (intro text, progress, etc.).
  'form_type', 'survey_settings'
];

const AUTHENTICATED_EXTRA_FIELDS = [
  'field_mappings', 'create_entity_type', 'default_member_role_id',
  'member_entity_action', 'organization_entity_action',
  'additional_member_creations'
];

function publicCurrentSetConfiguration(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  const workforceFieldId = config.workforce_container_field_id || config.workforce_field_id || null;
  const equipmentFieldId = config.equipment_container_field_id || config.equipment_field_id || null;
  // This is deliberately not the persisted configuration. In particular, do
  // not expose object/relationship identifiers or reconciliation controls on
  // the public form projection. The authenticated current-set endpoint
  // supplies the complete, authorized prefill contract when it is needed.
  if (typeof workforceFieldId !== 'string' || typeof equipmentFieldId !== 'string') return null;
  return {
    workforce_field_id: workforceFieldId,
    equipment_field_id: equipmentFieldId,
    // These are raw form IDs only. They let the renderer distinguish a
    // retained legacy blank from a new/cleared required field without exposing
    // any object or relationship configuration.
    equipment_existing_blank_required_field_ids: [
      config.equipment?.form_fields?.serial_number,
      config.equipment?.form_fields?.year_installed,
      ...Object.entries(config.equipment_fields || {})
        .filter(([, value]) => value === 'serial_number' || value === 'year_installed')
        .map(([fieldId]) => fieldId),
    ].filter((id, index, ids) => typeof id === 'string' && ids.indexOf(id) === index),
  };
}

export async function handlePublicForm(req, res, dependencies = {}) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { slug } = req.query;

  if (!slug) {
    return res.status(400).json({ error: 'Form slug is required' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

  if (!dependencies.db && (!supabaseUrl || !supabaseServiceKey)) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const supabase = dependencies.db || createClient(supabaseUrl, supabaseServiceKey);
  const resolveFormAccess = dependencies.resolveAccess || defaultResolveFormAccess;

  try {
    const tenant = await (dependencies.resolveTenant || resolveTenantFromRequest)(req);

    if (!tenant) {
      console.error('[Public Form API] Tenant not found');
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const { data: form, error } = await supabase
      .from('form')
      .select('*')
      .eq('slug', slug)
      .eq('tenant_id', tenant.id)
      // Archived forms retain their slug for history; only live records own
      // the public URL. maybeSingle() avoids 406 on 0 rows while still failing
      // closed with PGRST116 if conflicting live records share a slug.
      .is('archived_at', null)
      .maybeSingle();

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ error: 'Form not found or inactive' });
      }
      console.error('Error fetching form:', error);
      return res.status(500).json({ error: error.message });
    }

    if (!form) {
      return res.status(404).json({ error: 'Form not found' });
    }

    // Scheduled deactivation: once the configured time has passed, treat the
    // form as inactive even though is_active is still true.
    if (form.form_type !== 'survey' && (form.is_active !== true || !isFormScheduleAvailable(form))) {
      return res.status(404).json({ error: 'Form not found or inactive' });
    }

    const access = await resolveFormAccess({
      supabase, req, tenantId: tenant.id, policy: form.access_policy,
    });
    if (!access.allowed) return sendFormAccessDenied(res, access);
    let surveyAdminPreview = false;
    let surveyTenantSession = false;
    if (form.form_type === 'survey') {
      // Preview authority comes from the tenant's authenticated administrator,
      // not the presence of a linked member or a client-supplied query flag.
      res.setHeader('Cache-Control', 'private, no-store');
      const previewContext = await (dependencies.getTenantContext || getTenantContext)(req);
      surveyTenantSession = previewContext.isAuthenticated && previewContext.tenantId === tenant.id;
      surveyAdminPreview = surveyTenantSession
        && await (dependencies.hasAdminAccess || hasAdminAccess)(previewContext);
    }
    if (form.form_type === 'survey' && !surveyAdminPreview && (surveyLifecycleState(form) !== 'active' || !isFormScheduleAvailable(form))) {
      return res.status(409).json(surveyUnavailable(surveyLifecycleState(form) !== 'active' ? surveyLifecycleState(form) : 'closed'));
    }

    const isAuthenticatedRequest = req.query.authenticated === '1';
    let hasValidSession = surveyAdminPreview;
    if (isAuthenticatedRequest && !surveyAdminPreview) {
      try {
        const session = await (dependencies.getSession || getSession)(req);
        hasValidSession = !!session;
      } catch (e) {
        console.error('[Public Form API] Session check error:', e);
      }
    }

    // Survey forms (Task #3330): only PUBLISHED surveys are publicly
    // reachable. Authenticated viewers (admin builder preview) may still see
    // drafts; archived surveys are gone for everyone.
    if (form.form_type === 'survey') {
      const surveyStatus = form.survey_settings?.status || 'draft';
      if (surveyStatus === 'archived' || (surveyStatus !== 'published' && !surveyAdminPreview)) {
        return res.status(404).json({ error: 'Form not found or inactive' });
      }
      // Direct-access policy (Task #3331): once a survey has ACTIVE event
      // assignments, respondents must use an assignment link (/survey/:token)
      // so the event is server-resolved and dedupe scopes can't be mixed.
      // Only tenant administrators may preview without an event assignment.
      if (surveyStatus === 'published' && !surveyAdminPreview) {
        const { data: activeAssignments, error: assignmentError } = await supabase
          .from('event_survey_assignment')
          .select('id')
          .eq('form_id', form.id)
          .eq('tenant_id', form.tenant_id)
          .eq('status', 'active')
          .limit(1);
        if (assignmentError) throw new Error('Survey assignment access could not be verified');
        if (activeAssignments && activeAssignments.length > 0) {
          return res.status(409).json({
            code: 'SURVEY_EVENT_LINK_REQUIRED',
            error: 'This survey is linked to an event. Please open the survey link supplied by the event organiser. Administrators can preview it when signed in with access to this organisation.',
          });
        }
      }
      // Published surveys serve the IMMUTABLE active snapshot, never the
      // mutable live row — respondents must see exactly what server-side
      // scoring validates against. Fail closed if the pointed snapshot is
      // missing. Drafts remain reachable ONLY with a valid session
      // (authenticated builder preview) and are served live.
      if (surveyStatus === 'published') {
        const currentVersion = Number(form.survey_settings?.current_version);
        if (!Number.isInteger(currentVersion) || currentVersion < 1) {
          return res.status(404).json({ error: 'Form not found or inactive' });
        }
        const { data: snapshot } = await supabase
          .from('survey_version')
          .select('fields, pages, visibility_rules, survey_settings, version_number')
          .eq('form_id', form.id)
          .eq('tenant_id', form.tenant_id)
          .eq('version_number', currentVersion)
          .maybeSingle();
        if (!snapshot) {
          return res.status(404).json({ error: 'Form not found or inactive' });
        }
        form.fields = snapshot.fields || [];
        form.pages = snapshot.pages || [];
        form.visibility_rules = snapshot.visibility_rules || [];
        form.survey_settings = {
          ...(snapshot.survey_settings || {}),
          status: 'published',
          current_version: currentVersion
        };
      }
    }

    if (form.require_authentication && !hasValidSession) {
      // Preview shape for auth-gated forms viewed without a valid session.
      // Keep it minimal (no authenticated-only mappings / entity config), but
      // preserve everything the multi-page navigation + per-page validation
      // depends on so an embedded form never renders with collapsed pages:
      //   - per-field page_id / column_index (page assignment + layout)
      //   - required + type-specific "is filled" inputs (contact / grouped)
      //   - textarea limit config (max_characters / limit_type)
      // plus the top-level `pages` array itself.
      const previewFields = (form.fields || []).map(f => ({
        id: f.id,
        label: f.label,
        type: f.type,
        required: f.required,
        page_id: f.page_id ?? null,
        column_index: f.column_index ?? null,
        max_characters: f.max_characters ?? null,
        limit_type: f.limit_type ?? null,
        contact_sub_fields: f.contact_sub_fields ?? null,
        sub_questions: f.sub_questions ?? null,
        min_completed: f.min_completed ?? null,
        max_completed: f.max_completed ?? null
      }));
      return res.json({
        name: form.name,
        slug: form.slug,
        description: form.description,
        fields: previewFields,
        pages: form.pages || [],
        is_active: form.is_active,
        layout_type: form.layout_type,
        form_width: getPublicFormWidth(form),
        submit_button_text: form.submit_button_text,
        require_authentication: true,
        access_policy_required: access.restricted,
        access
      });
    }

    if (form.form_type === 'survey' && form.survey_settings?.status === 'published' && !surveyAdminPreview && !surveyTenantSession) {
      const signInPolicy = surveySignInPolicy(form.survey_settings, form.fields);
      if (signInPolicy.requiresSignIn) {
        return res.status(200).json({
          name: form.name,
          slug: form.slug,
          form_type: form.form_type,
          respondent_sign_in_required: true,
          respondent_sign_in_anonymous: signInPolicy.anonymous,
          access_policy_required: access.restricted,
          access,
        });
      }
    }

    const publicForm = {};
    if (surveyAdminPreview) publicForm.survey_admin_preview = true;
    for (const field of PUBLIC_FORM_FIELDS) {
      if (form[field] !== undefined) {
        publicForm[field] = form[field];
      }
    }
    publicForm.form_width = getPublicFormWidth(form);
    if (isFormEligibleForAiJourney(form) && form.ai_journey_settings) {
      publicForm.ai_journey_settings = normalizeFormAiJourneySettings(form.ai_journey_settings);
    }
    publicForm.access_policy_required = access.restricted;
    publicForm.access = access;
    // Public clients need only the safe classification, not privileged mapping
    // details, to explain why an applicant link/login is required before an
    // existing record can be changed.
    const mutationContract = classifyFormMutationContract(form);
    publicForm.mutation_contract = {
      mutationTargets: mutationContract.mutationTargets,
      hasExistingRecordMutation: mutationContract.hasExistingRecordMutation,
      canIssueApplicantContinuation: supportsApplicantContinuationIssuance(form),
      targets: Object.fromEntries(Object.entries(mutationContract.targets).map(
        ([entity, target]) => [entity, { classification: target.classification }],
      )),
    };

    // Department current-set editing is opt-in through a separately persisted
    // server contract. Project only an innocuous enablement flag and the two
    // form container IDs; never expose its privileged object mappings.
    if (form.id === DEPARTMENT_CURRENT_SET_FORM_ID) {
      const { data: currentSetConfig, error: currentSetConfigError } = await supabase
        .from('department_current_set_config')
        .select('config')
        .eq('tenant_id', tenant.id)
        .eq('form_id', form.id)
        .maybeSingle();
      // During a staged rollout an older database may not yet have this
      // optional table. It must never prevent unrelated public forms loading.
      if (currentSetConfigError && currentSetConfigError.code !== '42P01') {
        console.error('[Public Form API] Current-set configuration lookup failed:', currentSetConfigError.message);
        return res.status(503).json({ error: 'Form configuration is temporarily unavailable' });
      }
      const safeCurrentSetConfiguration = publicCurrentSetConfiguration(currentSetConfig?.config);
      if (safeCurrentSetConfiguration) {
        publicForm.current_set_enabled = true;
        publicForm.current_set_configuration = safeCurrentSetConfiguration;
      }
    }

    if (hasValidSession) {
      for (const field of AUTHENTICATED_EXTRA_FIELDS) {
        if (form[field] !== undefined) {
          publicForm[field] = form[field];
        }
      }
    }

    // Task #3477: LMIC conditional operators. When any rule uses
    // is_lmic / is_not_lmic, deliver the tenant's saved LMIC code list so
    // the public renderer can evaluate the rules live. Loaded fresh on every
    // form load, so admin edits to the LMIC list apply on next load.
    if (rulesUseLmicOperators(publicForm.visibility_rules)) {
      publicForm.lmic_country_codes = await loadTenantLmicCodes(supabase, tenant.id);
    }

    return res.json(publicForm);
  } catch (error) {
    console.error('Form fetch error:', error);
    return res.status(500).json({ error: 'Failed to fetch form' });
  }
}

export default function handler(req, res) {
  return handlePublicForm(req, res);
}

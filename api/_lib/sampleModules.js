/**
 * Removal rules for the module sample types (records built in
 * libraryModulePlan.js). Merged into SAMPLE_TYPES.
 *
 * `parts` are the rows that belong to one record: a form's responses, a
 * board's lists and cards. The record and its parts are judged together: a row
 * under it that was not seeded, or a seeded one that has since been edited,
 * keeps the whole record. Parts are only ever deleted by their seeded ids.
 *   ignore    rows the database writes by itself
 *   cascades  go with their parent, never deleted directly
 */
import { ABSENT } from './sampleGuard.js';

const at = (column, tables) => tables.split(' ').map((table) => [table, column]);
const part = (table, column, extra = {}) => ({ table, column, ...extra });
const genuine = (column, tables) => tables.split(' ').map((table) => part(table, column));
const automatic = (table, column) => part(table, column, { ignore: () => true, cascades: true });

const RPC_MISSING = new Set(['PGRST202', '42883']);
const plainDelete = (db, table, row, tenantId) => db.from(table).delete({ count: 'exact' })
  .eq('id', row.id).eq('tenant_id', tenantId);

/** A survey is deleted only through the platform's reviewed lifecycle path. */
async function removeForm(db, row, tenantId) {
  if (row.form_type !== 'survey') return plainDelete(db, 'form', row, tenantId);
  const call = (values) => db.rpc('manage_survey_lifecycle', {
    p_tenant: tenantId, p_actor: 'sample-content-removal', p_form: row.id, p_action: 'delete', ...values,
  });
  const preview = await call({ p_operation: 'preview' });
  if (preview.error) return RPC_MISSING.has(preview.error.code) ? plainDelete(db, 'form', row, tenantId) : preview;
  const { error } = await call({
    p_operation: 'execute', p_token: preview.data?.confirmation_token, p_acknowledged: true, p_delete_confirmation: 'DELETE',
  });
  return { count: error ? 0 : 1, error };
}

/** A sent campaign is deleted only through the campaign lifecycle path. */
async function removeCampaign(db, row, tenantId) {
  const { error } = await db.rpc('campaign_lifecycle', { p_campaign: row.id, p_tenant: tenantId, p_action: 'delete' });
  if (error && RPC_MISSING.has(error.code)) return plainDelete(db, 'email_campaign', row, tenantId);
  return { count: error ? 0 : 1, error };
}

/** Only an archived, never-issued draft may be deleted, so archive it first. */
async function removeQuote(db, row, tenantId) {
  const { error } = await db.from('sales_quote').update({ archived_at: row.archived_at || new Date().toISOString() })
    .eq('id', row.id).eq('tenant_id', tenantId);
  if (error) return { count: 0, error };
  return plainDelete(db, 'sales_quote', row, tenantId);
}

/** `order` runs before the core types, so members and organisations are freed first. */
export const MODULE_SAMPLE_TYPES = {
  sales_quote: {
    order: 1, editable: ['opportunity_id', 'archived_at'], remove: removeQuote,
    parts: [
      part('sales_quote_version', 'quote_id', {
        cascades: true, editable: ['status', 'notes', 'net_minor', 'organisation_snapshot'],
        parts: [
          part('sales_quote_line', 'quote_version_id', {
            editable: ['description', 'quantity', 'quoted_unit_price_minor'],
            parts: genuine('quote_line_id', 'sales_quote_bundle_component'),
          }),
          ...genuine('quote_version_id', 'sales_acceptance_task_request'),
        ],
      }),
      ...genuine('quote_id', 'sales_quote_delivery_token sales_quote_delivery_audit sales_quote_status_history sales_quote_customer_decision sales_agreement_envelope sales_agreement_signing_request sales_commercial_sale sales_space_allocation proposal_membership_entitlement'),
    ],
  },
  opportunity: {
    order: 2,
    editable: ['name', 'description', 'stage_id', 'value_minor', 'expected_close_date', 'organization_id', 'primary_contact_id', 'owner_id', 'silent_mode', 'archived_at'],
    blocking: at('opportunity_id', 'sales_quote sales_commercial_sale'),
    parts: [
      part('opportunity_task', 'opportunity_id', { editable: ['title', 'due_at', 'completed_at'] }),
      part('opportunity_note', 'opportunity_id', { editable: ['body'] }),
      ...genuine('opportunity_id', 'opportunity_document opportunity_collaborator sales_opportunity_project sales_opportunity_board_attachment sales_task_automation_config'),
      part('opportunity_contact_role', 'opportunity_id', {
        cascades: true, ignore: (row, root) => row.is_primary && row.member_id === root.primary_contact_id,
      }),
      automatic('opportunity_activity', 'opportunity_id'),
      automatic('opportunity_stage_history', 'opportunity_id'),
    ],
  },
  opportunity_stage: {
    order: 3, editable: ['name', 'color', 'probability', 'is_won', 'is_lost', 'is_active'],
    blocking: [
      ...at('stage_id', 'opportunity'),
      ...at('from_stage_id', 'opportunity_stage_history'),
      ...at('to_stage_id', 'opportunity_stage_history'),
    ],
  },
  project_board: {
    order: 4, editable: ['name', 'description', 'visibility', 'is_archived', 'member_group_id'],
    parts: [
      part('project_list', 'board_id', {
        editable: ['name', 'position', 'is_archived'],
        parts: [part('project_card', 'list_id', {
          editable: ['title', 'description', 'position', 'due_date', 'is_complete', 'is_archived'],
          parts: genuine('card_id', 'project_card_comment project_card_attachment project_card_assignee project_card_checklist project_card_label project_card_activity'),
        })],
      }),
      ...genuine('board_id', 'project_label sales_opportunity_project'),
      part('project_board_member', 'board_id', { cascades: true, ignore: (row, root) => row.identity_id === root.created_by }),
    ],
  },
  workflow: {
    order: 6, editable: ['name', 'description', 'is_active', 'trigger_type', 'trigger_config', 'conditions', 'actions'],
    parts: [part('workflow_log', 'workflow_id', { editable: [] })],
  },
  email_campaign: {
    order: 7, remove: removeCampaign,
    editable: ['name', 'subject', 'html_content', 'status', 'scheduled_at', 'target_type', 'target_ids', 'target_audiences', 'communication_category_id', 'archived_at'],
    blocking: at('campaign_id', 'campaign_survey_delivery'),
    parts: [part('email_campaign_recipient', 'campaign_id', { editable: [] })],
  },
  article_brief: {
    order: 8, editable: ['title', 'summary', 'category', 'status', 'deadline', 'external_writer_id', 'assigned_writer_id', 'instructions', 'notes'],
    parts: genuine('article_brief_id', 'article_brief_version article_brief_comment article_brief_activity article_brief_case_study_upload article_brief_inbox_item'),
  },
  fundraising_campaign: {
    order: 9, editable: ['name', 'slug', 'description', 'public_description', 'goal_amount', 'status', 'start_date', 'end_date', 'registration_open', 'cover_image_url'],
    parts: [
      part('fundraising_team_member', 'campaign_id', { editable: ['first_name', 'last_name', 'individual_goal', 'is_active', 'personal_message'] }),
      part('fundraising_donation', 'campaign_id', {
        editable: ['amount', 'payment_status', 'donor_message'],
        parts: genuine('donation_id', 'fundraising_donor_response'),
      }),
      ...genuine('campaign_id', 'fundraising_wellwisher fundraising_update'),
    ],
  },
  job_posting: {
    order: 11, editable: ['title', 'description', 'company_name', 'location', 'salary_range', 'status', 'application_value', 'contact_email', 'closing_date', 'expiry_date'],
    parts: [automatic('job_alert_publication', 'job_id'), automatic('job_alert_delivery', 'job_id')],
  },
  vacancy: {
    order: 12, editable: ['role_title', 'role_description', 'status', 'closing_date', 'positions_available', 'application_form_id', 'member_group_id'],
    parts: genuine('vacancy_id', 'vacancy_application vacancy_award vacancy_decision_email vacancy_decline'),
  },
  offline_award: {
    order: 15, editable: ['name', 'description', 'period_text', 'level', 'image_url', 'is_active'],
    parts: [
      part('offline_award_assignment', 'offline_award_id', { editable: ['member_id', 'sublevel_id', 'notes'] }),
      ...genuine('offline_award_id', 'award_sublevel'),
    ],
  },
  form: {
    order: 16, remove: removeForm,
    editable: ['name', 'description', 'fields', 'visibility_rules', 'is_active', 'survey_settings', 'is_due_diligence_enabled'],
    listed: [['audience_list', 'target_audiences'], ['email_campaign', 'target_ids']],
    blocking: [
      ...at('form_id', 'awards_form_binding contract_reminder_log department_current_set_config email_subscriber event_survey_assignment form_applicant_continuation form_cart_hold form_member_affiliation_config membership_change_form membership_joining_journey membership_renewal_journey stage_email_action stage_field_mapping_action stage_meeting_request stage_member_action stage_zoho_crm_action'),
      ...at('post_grace_form_id', 'membership_renewal_journey'),
      ...at('application_form_id', 'vacancy'),
      ...at('case_study_form_id', 'article_brief'),
      ...at('copyright_form_id', 'article_brief'),
    ],
    parts: [
      part('form_due_diligence_config', 'form_id', {
        editable: ['static_questions', 'workflow_stages', 'scoring_rules', 'custom_risk_levels', 'is_active'],
      }),
      part('form_submission', 'form_id', {
        editable: ['submission_data', 'status'],
        parts: [
          part('form_submission_due_diligence', 'form_submission_id', {
            editable: ['workflow_status', 'field_review_status', 'field_notes', 'static_question_responses', 'reviewed_form_values', 'notes'],
          }),
          ...genuine('form_submission_id', 'submission_document'),
          ...genuine('submission_id', 'form_submission_email form_submission_forward'),
        ],
      }),
      ...genuine('form_id', 'survey_version'),
    ],
  },
  email_template: {
    order: 17, editable: ['name', 'description', 'subject', 'body', 'is_active', 'design_json'],
    listed: [['workflow', 'actions'], ['form_due_diligence_config', 'workflow_stages']],
    blocking: [
      ...at('email_template_id', 'awards_message_configuration email_campaign meeting_template membership_tier_reminder stage_email_action'),
      ...at('confirmation_email_template_id', 'meeting_template'),
      ...at('submission_email_template_id', 'form'),
      ...at('case_study_email_template_id', 'article_brief'),
      ...at('copyright_email_template_id', 'article_brief'),
      ...at('approval_email_template_id', 'member_group'),
      ...at('decline_email_template_id', 'member_group'),
      ...at('fee_link_email_template_id', 'membership_tier_config'),
      ...at('welcome_email_template_id', 'stage_member_action'),
    ],
  },
  external_writer: {
    order: 18, editable: ['first_name', 'last_name', 'email', 'organisation', 'job_title'],
    blocking: at('external_writer_id', 'article_brief'),
    parts: genuine('external_writer_id', 'external_writer_document'),
  },
};

const collectParts = (rules, into = new Map()) => {
  for (const rule of rules || []) {
    if (!rule.ignore && rule.editable) into.set(rule.table, rule);
    collectParts(rule.parts, into);
  }
  return into;
};
/** Seeded part tables, each with the fields that show whether a row was edited. */
export const SAMPLE_PART_TABLES = collectParts(Object.values(MODULE_SAMPLE_TYPES).flatMap((rule) => rule.parts || []));

async function rowsUnder(db, table, column, ids) {
  const rows = [];
  for (let i = 0; i < ids.length; i += 100) {
    for (let offset = 0; ; offset += 1000) {
      // Ordered by the link itself: some of these tables have no id.
      const { data, error } = await db.from(table).select('*').in(column, ids.slice(i, i + 100))
        .order(column).range(offset, offset + 999);
      if (error) {
        if (ABSENT.has(error.code)) break;
        throw error; // Unknown means keep: stop before deleting anything.
      }
      rows.push(...(data || []));
      if ((data?.length || 0) < 1000) break;
    }
  }
  return rows;
}

/**
 * Everything under one record.
 * @returns `genuine` table names holding rows that were not seeded, `edited`
 *   whether a seeded row changed, `deletions` (children first) and `present`,
 *   every row id by table.
 */
export async function inspectParts(db, rule, root, listed, changed) {
  const found = { genuine: new Set(), edited: false, deletions: [], present: new Map() };
  const walk = async (rules, parentIds) => {
    // Later siblings are deleted first, so list them first.
    for (const child of [...rules].reverse()) {
      const rows = await rowsUnder(db, child.table, child.column, parentIds);
      const seeded = [];
      for (const row of rows) {
        if (row.id) {
          if (!found.present.has(child.table)) found.present.set(child.table, []);
          found.present.get(child.table).push(row.id);
        }
        if (child.ignore?.(row, root)) continue;
        const entry = row.id && listed.get(`${child.table}:${row.id}`);
        if (!entry) { found.genuine.add(child.table); continue; }
        if (entry.snapshot && changed(row, entry.snapshot)) found.edited = true;
        seeded.push(row.id);
      }
      const ids = rows.map((row) => row.id).filter(Boolean);
      if (child.parts && ids.length) await walk(child.parts, ids);
      if (seeded.length && !child.cascades) found.deletions.push({ table: child.table, ids: seeded });
    }
  };
  if (rule.parts) await walk(rule.parts, [root.id]);
  return found;
}

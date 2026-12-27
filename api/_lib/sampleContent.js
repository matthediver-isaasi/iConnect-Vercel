/**
 * Sample content: what was seeded, and removing it without harming real data.
 *
 * A sample record is kept when genuine data refers to it, when it no longer
 * matches what was seeded, or when either of those cannot be established.
 */
import { supabase } from './database.js';
import { getPersonaPack } from './personaSeedPacks.js';

export const SNAPSHOT_KEY = 'sample_snapshot';

// The fields an administrator edits. Counters and search columns are left out.
const EDITABLE = {
  event: ['title', 'summary', 'description', 'start_date', 'end_date', 'location', 'image_url', 'status'],
  blog_post: ['title', 'summary', 'content', 'feature_image_url', 'status'],
  resource: ['title', 'description', 'resource_type', 'target_url', 'image_url', 'status'],
  member: ['first_name', 'last_name', 'email', 'organization_id', 'role_id', 'job_title', 'mobile', 'biography', 'profile_photo_url'],
  organization: ['name', 'logo_url', 'description', 'website_url', 'phone', 'email', 'address', 'invoicing_email'],
};

// Children before parents: a kept member keeps its sample organisation.
const ORDER = ['event', 'blog_post', 'resource', 'member', 'organization'];

const pairs = (list) => list.split(' ').map((entry) => entry.split('.'));
const refs = (list, column) => list.split(' ').map((table) => [table, column]);

/** Rows that are somebody's real activity. Views, sessions and logs are not. */
const DEPENDENCIES = {
  event: [
    ...refs('booking event_waiting_entry event_waiting_registration event_rsvp event_group_booking event_funnel_event_link event_funnel_entry event_funnel_order_booking booking_cancellation_request booking_transfer_request booking_credit_attempt public_invoice_po_billing public_ticket_member_purchase form_submission discount_code event_email event_email_delivery event_survey_assignment event_agenda_item event_sponsor_assignment event_sponsor_category member_group_linked_event member_cpd_points_ledger event_cpd_points_rule event_cpd_badge_rule event_cpd_certificate_config sales_commercial_allocation sales_exhibition_space sales_catalogue_product sales_catalogue_bundle_item opportunity_activity speaker_award_grant speaker_recognition zoom_attendance event_announcement event_cost_line voucher_transaction member_badge', 'event_id'),
    ['form', 'related_event_id'],
  ],
  blog_post: [['article_comment', 'article_id']],
  resource: [],
  member: [
    ...refs('booking complex_event_booking event_waiting_entry member_membership_history member_membership_invoicing historical_member_invoice membership_payment_plans membership_billing_agreements membership_payment_quote member_membership_credit voucher voucher_transaction discount_code_usage lms_enrolment awards_application member_cpd_points_ledger member_badge engagement_award_assignment offline_award_assignment opportunity_contact_role speaker speaker_award_grant fundraising_team_member member_email crm_member_meeting_attendee member_preference_value', 'member_id'),
    ...pairs('event_waiting_entry.booker_member_id event_waiting_registration.booker_member_id membership_billing_agreements.primary_contact_member_id form_submission.created_member_id job_posting.posted_by_member_id blog_post.author_id news_post.author_id article_comment.author_member_id member_note.target_member_id opportunity.primary_contact_id voucher_transaction.owner_member_id'),
  ],
  organization: [
    ...refs('member booking complex_event_booking form_submission organisation_membership_history organisation_membership_override organisation_membership_invoicing organisation_award_assignment voucher voucher_transaction training_fund_transaction program_ticket_transaction opportunity discount_code organization_note organization_contact organization_preference_value membership_payment_plans membership_billing_agreements membership_fee_token contract_instance team_member_invitation i_edit_page event_sponsor', 'organization_id'),
    ['form_submission', 'created_organization_id'],
    ['job_posting', 'posted_by_organization_id'],
  ],
};

// This installation may simply not have the table or column.
const ABSENT = new Set(['42P01', '42703', 'PGRST204', 'PGRST205']);
const normalise = (value) => (value === null || value === undefined ? '' : JSON.stringify(value));
const pick = (table, row) => Object.fromEntries(EDITABLE[table].map((field) => [field, row[field] ?? null]));
const nameOf = (row) => row.title || row.name || `${row.first_name || ''} ${row.last_name || ''}`.trim() || row.email || 'Sample record';

async function sampleRows(db, tenantId, table) {
  const { data, error } = await db.from(table).select('*').eq('tenant_id', tenantId).eq('is_sample', true);
  if (error) throw error;
  return data || [];
}

/** Read the freshly seeded rows back, so database defaults are part of the record. */
export async function snapshotSamples(db, tenantId) {
  const snapshot = {};
  try {
    for (const table of ORDER) {
      for (const row of await sampleRows(db, tenantId, table)) snapshot[row.id] = pick(table, row);
    }
  } catch (error) {
    console.warn('[sampleContent] could not record the seeded content:', error.message);
    return null;
  }
  return snapshot;
}

/** What the persona pack seeded, for samples created before snapshots existed. */
function packValues(table, row, pack) {
  if (table === 'organization') {
    return row.name === pack.organization?.name
      ? { name: row.name, logo_url: null, description: null, website_url: null, phone: null, address: null, invoicing_email: null }
      : null;
  }
  if (table === 'member') {
    const seeded = pack.members.find((m) => m.first_name === row.first_name && m.last_name === row.last_name
      && row.email?.startsWith(`${m.email_suffix}+`) && row.email.endsWith('@example.invalid'));
    return seeded ? { job_title: null, mobile: null, biography: null } : null;
  }
  const list = { event: pack.events, blog_post: pack.blog_posts, resource: pack.resources }[table];
  const seeded = list?.find((item) => item.title === row.title);
  if (!seeded) return null;
  if (table === 'event') return { summary: seeded.summary, description: null, location: null, image_url: null, status: 'published' };
  if (table === 'blog_post') return { summary: seeded.summary, content: `<p>${seeded.summary}</p>`, feature_image_url: null, status: 'published' };
  return { description: seeded.description, target_url: 'https://example.com', resource_type: 'external_link', image_url: null };
}

function isEdited(table, row, snapshot, pack) {
  const expected = snapshot?.[row.id] || packValues(table, row, pack);
  return !expected || Object.entries(expected).some(([field, value]) => normalise(row[field]) !== normalise(value));
}

/**
 * Sample ids that genuine rows point at. `removing` holds the sample records
 * already cleared for removal, whose own rows do not count.
 */
async function referenced(db, table, ids, removing) {
  const found = new Set();
  await Promise.all(DEPENDENCIES[table].map(async ([source, column]) => {
    const own = ORDER.includes(source);
    const author = source === 'article_comment' && column === 'article_id';
    const select = [column, own && 'id', author && 'author_member_id'].filter(Boolean).join(', ');
    const { data, error } = await db.from(source).select(select).in(column, ids).limit(1000);
    if (error) {
      if (ABSENT.has(error.code)) return;
      throw error; // Unknown means keep: stop before deleting anything.
    }
    for (const row of data || []) {
      if (own && removing.has(row.id)) continue;
      if (author && removing.has(row.author_member_id)) continue;
      found.add(row[column]);
    }
  }));
  return found;
}

/** Real resources can point at an event through a list column. */
async function linkedByResources(db, tenantId, ids) {
  const { data, error } = await db.from('resource').select('linked_events')
    .eq('tenant_id', tenantId).eq('is_sample', false).not('linked_events', 'is', null);
  if (error) {
    if (ABSENT.has(error.code)) return new Set();
    throw error;
  }
  const text = JSON.stringify(data || []);
  return new Set(ids.filter((id) => text.includes(id)));
}

export async function removeSampleContent(tenantId, { db = supabase } = {}) {
  if (!tenantId || !db) return { success: false };
  const { data: tenant, error: tenantError } = await db.from('tenant')
    .select('onboarding_data').eq('id', tenantId).single();
  if (tenantError) throw tenantError;
  const snapshot = tenant?.onboarding_data?.[SNAPSHOT_KEY];
  const pack = getPersonaPack(tenant?.onboarding_data?.persona);

  // Decide everything before deleting anything.
  const removing = new Set();
  const plan = [];
  const kept = [];
  for (const table of ORDER) {
    const rows = await sampleRows(db, tenantId, table);
    if (!rows.length) continue;
    const ids = rows.map((row) => row.id);
    const used = await referenced(db, table, ids, removing);
    if (table === 'event') (await linkedByResources(db, tenantId, ids)).forEach((id) => used.add(id));
    for (const row of rows) {
      const reason = used.has(row.id) ? 'in use by your workspace data'
        : isEdited(table, row, snapshot, pack) ? 'edited since it was created' : null;
      if (reason) kept.push({ type: table, name: nameOf(row), reason });
      else {
        removing.add(row.id);
        plan.push({ table, row });
      }
    }
  }

  const removed = Object.fromEntries(ORDER.map((table) => [table, 0]));
  for (const { table, row } of plan) {
    const { count, error } = await db.from(table).delete({ count: 'exact' })
      .eq('id', row.id).eq('tenant_id', tenantId).eq('is_sample', true);
    if (error) {
      console.error(`[sampleContent] could not remove ${table}:`, error.message);
      kept.push({ type: table, name: nameOf(row), reason: 'still linked to other records' });
    } else removed[table] += count || 0;
  }
  return { success: true, removed, kept };
}

/**
 * Read-only counts of the live things a tenant has in each catalogue feature,
 * for the report-only "what would be lost" view (package Stage 3).
 *
 * These are indicators, not a complete inventory: finding nothing does not
 * prove a feature is unused. A count that cannot be read is null, never 0.
 */

const PAGE_OF_CONCURRENCY = 8;

const signal = (feature, label, table, filter = (q) => q) => ({ feature, label, table, filter });
const is = (column, value) => (q) => q.eq(column, value);
const oneOf = (column, values) => (q) => q.in(column, values);
const unset = (column) => (q) => q.is(column, null);
const notSample = (q) => q.eq('is_sample', false);
const upcoming = (q, now) => q.in('status', ['published', 'tbc', 'immediate'])
  .or(`start_date.is.null,start_date.gte.${now},end_date.gte.${now}`);

export const USAGE_SIGNALS = [
  signal('membership', 'Active membership structures', 'membership_tier_config', is('is_active', true)),
  signal('membership', 'Active payment agreements', 'membership_billing_agreements', is('status', 'active')),
  signal('membership', 'Payment plans still collecting', 'membership_payment_plans', oneOf('status', ['active', 'payment_grace_period', 'payment_overdue', 'mandate_pending'])),
  signal('directories', 'Custom directories', 'dynamic_directory', is('is_active', true)),
  signal('website-builder', 'Published pages', 'i_edit_page', is('status', 'published')),
  signal('website-builder', 'Active microsites', 'microsite', is('is_active', true)),
  signal('news-resources-blogs', 'Published news', 'news_post', is('status', 'published')),
  signal('news-resources-blogs', 'Published articles', 'blog_post', (q) => notSample(q.eq('status', 'published'))),
  signal('news-resources-blogs', 'Active resources', 'resource', (q) => notSample(q.eq('status', 'active'))),
  signal('forms', 'Active forms', 'form', (q) => q.eq('is_active', true).is('archived_at', null).or('form_type.is.null,form_type.neq.survey')),
  signal('surveys', 'Active surveys', 'form', (q) => q.eq('is_active', true).is('archived_at', null).eq('form_type', 'survey')),
  signal('project-boards', 'Project boards', 'project_board', is('is_archived', false)),
  signal('standard-events', 'Upcoming published events', 'event', (q, now) => notSample(upcoming(q, now))),
  signal('event-funnels', 'Saved event funnels', 'event_funnel_definition', unset('archived_at')),
  signal('integrations', 'Scheduled Zoom meetings', 'zoom_meeting', (q, now) => q.eq('status', 'scheduled').gte('start_time', now)),
  signal('integrations', 'Scheduled Zoom webinars', 'zoom_webinar', (q, now) => q.eq('status', 'scheduled').gte('start_time', now)),
  signal('integrations', 'Accounting connection', 'tenant_accounting_settings', oneOf('active_provider', ['xero', 'quickbooks'])),
  signal('email-campaigns', 'Active workflows', 'workflow', is('is_active', true)),
  signal('email-campaigns', 'Campaigns scheduled or sending', 'email_campaign', oneOf('status', ['scheduled', 'sending'])),
  signal('member-groups', 'Active member groups', 'member_group', is('is_active', true)),
  signal('job-boards', 'Live or pending job postings', 'job_posting', oneOf('status', ['active', 'pending_approval', 'pending_payment'])),
  signal('fundraising', 'Active campaigns', 'fundraising_campaign', (q) => notSample(q.eq('status', 'active'))),
  signal('speakers-sponsors', 'Active speakers', 'speaker', is('is_active', true)),
  signal('speakers-sponsors', 'Sponsors', 'event_sponsor'),
  signal('membership-badges', 'Active badges', 'badge', is('is_active', true)),
  signal('meeting-booking', 'Active availability profiles', 'agent_availability_profile', is('is_active', true)),
  signal('meeting-booking', 'Upcoming bookings', 'agent_booking', (q, now) => q.eq('status', 'confirmed').gte('starts_at', now)),
  signal('enhanced-events', 'Upcoming multi-day or multi-session events', 'complex_event', upcoming),
  signal('check-in-badge-printing', 'Enabled print stations', 'print_station', is('enabled', true)),
  signal('check-in-badge-printing', 'Badge templates', 'badge_template', unset('archived_at')),
  // conference-app: announcements are not readable with the service key, so
  // the report says its usage is not checked.
  signal('due-diligence', 'Active due diligence setups', 'form_due_diligence_config', is('is_active', true)),
  signal('learning-cpd', 'Published courses', 'lms_course', (q) => q.eq('status', 'published').is('archived_at', null)),
  signal('learning-cpd', 'Learners part-way through a course', 'lms_enrolment', is('status', 'active')),
  signal('awards-judging', 'Competitions past draft', 'awards_competition', (q) => q.neq('state', 'draft')),
  signal('sales', 'Unarchived opportunities', 'opportunity', unset('archived_at')),
  signal('sales', 'Quotes awaiting or holding acceptance', 'sales_quote_version', oneOf('status', ['issued', 'sent', 'accepted'])),
  signal('advanced-crm', 'Active custom objects', 'custom_object_definition', is('status', 'active')),
  signal('publications', 'Unsubmitted article briefs', 'article_brief', (q) => q.neq('status', 'submitted')),
  signal('publications', 'External writers', 'external_writer'),
  signal('ai-tools', 'Member AI assistant switched on', 'member_ai_settings', (q) => q.or('enabled.eq.true,public_enabled.eq.true')),
];

async function count(db, tenantId, table, filter, now) {
  try {
    const { count: total, error } = await filter(
      db.from(table).select('*', { count: 'exact', head: true }).eq('tenant_id', tenantId),
      now,
    );
    if (error || !Number.isInteger(total)) {
      console.warn(`[packageUsage] could not count ${table}:`, error?.code || error?.message || 'no count');
      return null;
    }
    return total;
  } catch (error) {
    console.warn(`[packageUsage] could not count ${table}:`, error.message);
    return null;
  }
}

export async function loadTenantUsage(db, tenantId, { now = new Date() } = {}) {
  const iso = now.toISOString();
  const signals = [];
  for (let i = 0; i < USAGE_SIGNALS.length; i += PAGE_OF_CONCURRENCY) {
    signals.push(...await Promise.all(USAGE_SIGNALS.slice(i, i + PAGE_OF_CONCURRENCY).map(async (s) => ({
      feature: s.feature, label: s.label, count: await count(db, tenantId, s.table, s.filter, iso),
    }))));
  }
  const members = await count(db, tenantId, 'member', notSample, iso);
  const { data: tenant, error } = await db.from('tenant').select('storage_used_bytes').eq('id', tenantId).maybeSingle();
  const storage_mb = error || !tenant ? null : Math.ceil(Number(tenant.storage_used_bytes || 0) / (1024 * 1024));
  return { signals, usage: { members, storage_mb } };
}

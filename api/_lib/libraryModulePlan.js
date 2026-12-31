/**
 * The records for the module content types (shared/industryModules.js). Pure.
 *
 * Everything here is inert when written: workflows are switched off, campaigns
 * are drafts or a record of a send that never happened, opportunities are in
 * Silent mode, donations carry no payment reference and no address can receive
 * mail. Removal rules are in sampleModules.js.
 */
import { sampleAddress } from './sampleGuard.js';
import { randomBytes } from 'node:crypto';
import { addDays, format } from 'date-fns';

/** Parents before children; appended after the core record order. */
export const MODULE_ORDER = [
  'email_template', 'form', 'form_due_diligence_config', 'form_submission', 'form_submission_due_diligence',
  'email_campaign', 'email_campaign_recipient', 'workflow', 'workflow_log',
  'offline_award', 'offline_award_assignment', 'external_writer', 'article_brief',
  'fundraising_campaign', 'fundraising_team_member', 'fundraising_donation',
  'job_posting', 'member_group', 'vacancy',
  'opportunity_stage', 'opportunity', 'opportunity_task', 'opportunity_note',
  'sales_quote', 'sales_quote_version', 'sales_quote_line',
  'project_board', 'project_list', 'project_card',
];

export const NEEDS_ADMINISTRATOR = 'The workspace has no administrator sign-in to own it';

const STAGES = [
  ['lead', 'Lead', '#64748b', 10], ['qualified', 'Qualified', '#3b82f6', 30], ['proposal', 'Proposal', '#a855f7', 60],
  ['won', 'Won', '#22c55e', 100], ['lost', 'Lost', '#ef4444', 0],
];
const REVIEW_STAGES = [
  ['new', 'New', '#f97316', true], ['in_review', 'In Review', '#a855f7', true], ['verified', 'Verified', '#3b82f6', true],
  ['approved', 'Approved', '#22c55e', false], ['rejected', 'Rejected', '#ef4444', false],
].map(([id, label, color, housekeeping], order) => ({ id, label, color, is_initial: order === 0, include_in_housekeeping: housekeeping, order }));
const RISK_LEVELS = [
  { name: 'Low Risk', threshold: 80, color: '#22c55e' }, { name: 'Medium Risk', threshold: 50, color: '#f59e0b' },
  { name: 'High Risk', threshold: 20, color: '#f97316' }, { name: 'Critical Risk', threshold: 0, color: '#ef4444' },
];
const ANSWERS = [['green', 'Green', '#22c55e', 2], ['amber', 'Amber', '#f59e0b', 1], ['red', 'Red', '#ef4444', 0]]
  .map(([id, label, color, score]) => ({ id, label, color, score }));

const linesOf = (value) => String(value || '').split('\n').map((line) => line.trim()).filter(Boolean);
const columns = (line) => line.split('|').map((part) => part.trim());
const amount = (value) => {
  const parsed = Number(String(value || '').replace(/[£,\s]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1000000 ? parsed : 0;
};

/**
 * @param kit helpers and already-built records from buildOperations
 */
export function addModuleRows(kit) {
  const {
    tenantId, context, of, has, id, add, at, today, urlOf, hex, slugify,
    members, organisationIds, adminId, stages: existingStages, skip, groupName,
  } = kit;
  const day = (days) => format(addDays(today, days), 'yyyy-MM-dd');
  const ago = (days, time = '10:00') => at(-days, time).toISOString();
  const people = [...members.values()];
  const person = (index) => (people.length ? people[index % people.length] : null);
  const fullName = (member) => `${member.first_name} ${member.last_name}`;
  const address = (name) => sampleAddress(slugify(name).replace(/-/g, '.'));

  const templates = new Map();
  for (const item of of('email_template')) {
    const { content } = item;
    templates.set(item.key, add('email_template', {
      id: id('email_template', item.key), tenant_id: tenantId, name: item.title, subject: content.subject,
      body: content.body, is_active: true,
    }, { label: item.title }));
  }

  // Forms, their simulated responses and any review of them.
  const reviews = new Map();
  for (const item of of('due_diligence')) {
    if (!has('form', item.content.form)) continue;
    if (reviews.has(item.content.form)) skip(item, 'Another review already covers that form');
    else reviews.set(item.content.form, item);
  }
  const forms = [
    ...of('form').map((item) => ({ item, survey: false })),
    ...of('survey').map((item) => ({ item, survey: true })),
  ];
  for (const { item, survey } of forms) {
    const { content } = item;
    const questions = linesOf(content.questions).slice(0, 20);
    const fields = survey
      ? [
        ...questions.map((label, i) => ({
          id: `q${i + 1}`, type: 'score', label, required: true, score_style: 'stars', score_min: 1, score_max: 5,
          reporting_name: label, reporting_category: 'General', include_in_overall: true, weight: 1,
        })),
        { id: 'comments', type: 'textarea', label: 'Any other comments?', required: false },
      ]
      : [
        { id: 'full_name', type: 'text', label: 'Your name', required: true },
        { id: 'email', type: 'email', label: 'Email address', required: true },
        ...questions.map((label, i) => ({ id: `q${i + 1}`, type: 'textarea', label, required: false })),
      ];
    const review = !survey && reviews.get(item.key);
    const responses = survey ? [] : linesOf(content.responses).slice(0, 25);
    const formId = id('form', item.key);
    add('form', {
      id: formId, tenant_id: tenantId, name: item.title, slug: `${slugify(item.title).slice(0, 48)}-${formId.slice(0, 6)}`,
      description: survey ? content.introduction : content.description, fields,
      // A draft survey has no published version, so it can still be removed.
      form_type: survey ? 'survey' : 'standard', is_active: !survey,
      survey_settings: survey
        ? { status: 'draft', lifecycle_state: 'draft', response_identity: 'identified', anonymity_threshold: 3, intro_text: content.introduction, thank_you_text: 'Thank you for your feedback.' }
        : {},
      is_due_diligence_enabled: Boolean(review), require_authentication: false, submission_count: responses.length,
    }, { label: item.title });

    const checks = review ? linesOf(review.content.checks).slice(0, 20) : [];
    if (review) {
      add('form_due_diligence_config', {
        id: id('form_due_diligence_config', review.key), tenant_id: tenantId, form_id: formId,
        static_questions: checks.map((question, i) => ({ id: `q_${i + 1}`, type: 'question', question, weight: 1, options: ANSWERS })),
        workflow_stages: REVIEW_STAGES, custom_risk_levels: RISK_LEVELS, default_review_state: 'new', is_active: true,
      }, { label: review.title });
    }

    responses.forEach((line, index) => {
      const answers = columns(line);
      const member = person(index);
      const name = member ? fullName(member) : `Sample respondent ${index + 1}`;
      const email = member ? member.email : address(name);
      const data = { full_name: name, email, ...Object.fromEntries(questions.map((_, i) => [`q${i + 1}`, answers[i] || ''])) };
      const submissionId = id('form_submission', item.key, index);
      add('form_submission', {
        id: submissionId, tenant_id: tenantId, form_id: formId, form_name: item.title,
        submitted_by_name: name, submitted_by_email: email, submission_data: data, status: 'new',
        created_date: ago(2 + index * 3),
      }, { label: name });
      if (review) {
        add('form_submission_due_diligence', {
          id: id('form_submission_due_diligence', item.key, index), tenant_id: tenantId, form_submission_id: submissionId,
          application_uid: `SMP-${submissionId.slice(0, 8).toUpperCase()}`, original_form_values: data,
          workflow_status: ['new', 'in_review', 'approved'][index % 3],
        }, { label: name });
      }
    });
  }

  for (const item of of('email_campaign')) {
    const { content } = item;
    const sent = content.state === 'sent';
    const recipients = sent ? people.slice(0, 12) : [];
    const statuses = recipients.map((_, i) => ['opened', 'delivered', 'clicked', 'opened'][i % 4]);
    const count = (...wanted) => statuses.filter((status) => wanted.includes(status)).length;
    const sentAt = sent ? ago(Number(content.sentDaysAgo || 14), '09:00') : null;
    const campaignId = id('email_campaign', item.key);
    add('email_campaign', {
      id: campaignId, tenant_id: tenantId, name: item.title, subject: content.subject, html_content: content.body,
      from_name: context.organisationName, status: sent ? 'sent' : 'draft',
      target_type: 'communication_category', target_ids: [], sent_at: sentAt, completed_at: sentAt,
      total_recipients: recipients.length, sent_count: recipients.length, delivered_count: recipients.length,
      opened_count: count('opened', 'clicked'), clicked_count: count('clicked'),
    }, { label: item.title });
    recipients.forEach((member, index) => {
      add('email_campaign_recipient', {
        id: id('email_campaign_recipient', item.key, index), campaign_id: campaignId, member_id: member.id,
        email: member.email, first_name: member.first_name, last_name: member.last_name, status: statuses[index],
        sent_at: sentAt, delivered_at: sentAt,
        opened_at: statuses[index] === 'delivered' ? null : sentAt, open_count: statuses[index] === 'delivered' ? 0 : 1,
        clicked_at: statuses[index] === 'clicked' ? sentAt : null, click_count: statuses[index] === 'clicked' ? 1 : 0,
      }, { label: fullName(member) });
    });
  }

  for (const item of of('workflow')) {
    const { content } = item;
    const template = templates.get(content.template);
    if (!template) continue;
    const welcome = content.journey === 'welcome';
    const workflowId = id('workflow', item.key);
    add('workflow', {
      id: workflowId, tenant_id: tenantId, name: item.title, description: content.description, entity_type: 'member',
      trigger_type: welcome ? 'record_create' : 'field_change',
      trigger_config: welcome ? {} : { field_id: 'status', field_type: 'core', operator: 'changed_to', value: 'inactive' },
      conditions: [],
      actions: [{ type: 'send_email', config: { mode: 'template', template_id: template.id, template_name: template.name, to_mode: 'manual', to: '{{email}}' } }],
      // Switched off: nothing is sent until an administrator turns it on.
      is_active: false,
    }, { label: item.title });
    people.slice(0, 3).forEach((member, index) => {
      add('workflow_log', {
        id: id('workflow_log', item.key, index), tenant_id: tenantId, workflow_id: workflowId,
        entity_type: 'member', entity_id: member.id, status: 'success', trigger_data: { sample: true },
        actions_executed: [{ action_type: 'send_email', status: 'success', simulated: true }],
        executed_at: ago(5 + index * 9),
      }, { label: fullName(member) });
    });
  }

  for (const item of of('recognition_award')) {
    const { content } = item;
    const awardId = id('offline_award', item.key);
    add('offline_award', {
      id: awardId, tenant_id: tenantId, name: item.title, description: content.description,
      period_text: content.period || null, level: 1, image_url: urlOf(content.image), is_active: true,
    }, { label: item.title });
    [content.recipients || []].flat().filter((key) => has('member', key)).forEach((key, index) => {
      add('offline_award_assignment', {
        id: id('offline_award_assignment', item.key, key), tenant_id: tenantId, offline_award_id: awardId,
        member_id: members.get(key).id, assigned_date: ago(60 + index * 30), notes: null,
      }, { label: fullName(members.get(key)) });
    });
  }

  const writers = new Map();
  for (const item of of('publication_author')) {
    const { content } = item;
    writers.set(item.key, add('external_writer', {
      id: id('external_writer', item.key), tenant_id: tenantId, first_name: content.firstName, last_name: content.lastName,
      email: address(`author.${item.key}.${item.title}`), job_title: content.jobTitle || null,
      organisation: content.organisationName || null,
    }, { label: item.title }));
  }
  for (const item of of('publication')) {
    const { content } = item;
    add('article_brief', {
      id: id('article_brief', item.key), tenant_id: tenantId, title: item.title, summary: content.summary,
      category: content.category, status: content.stage, priority: 'medium',
      deadline: at(Number(content.dueInDays), '17:00').toISOString(),
      external_writer_id: writers.get(content.author)?.id || null,
    }, { label: item.title });
  }

  for (const item of of('fundraising')) {
    const { content } = item;
    const campaignId = id('fundraising_campaign', item.key);
    const finished = content.state === 'completed';
    add('fundraising_campaign', {
      id: campaignId, tenant_id: tenantId, name: item.title, slug: `${slugify(item.title).slice(0, 48)}-${campaignId.slice(0, 6)}`,
      description: content.description, public_description: content.description, goal_amount: Number(content.goal) || 0,
      currency: 'GBP', status: content.state, campaign_type: 'individual', registration_open: false,
      start_date: ago(finished ? 120 : 30), end_date: at(finished ? -30 : 60, '23:00').toISOString(),
      cover_image_url: urlOf(content.image), is_sample: true,
    }, { label: item.title });
    const chosen = [content.fundraisers || []].flat().filter((key) => has('member', key)).map((key) => members.get(key));
    const fundraisers = (chosen.length ? chosen : people.slice(0, 2)).map((member, index) => add('fundraising_team_member', {
      id: id('fundraising_team_member', item.key, index), tenant_id: tenantId, campaign_id: campaignId,
      member_id: member.id, first_name: member.first_name, last_name: member.last_name, email: member.email,
      // Grants access to the fundraiser's own page, so it is never derivable.
      token: randomBytes(32).toString('hex'), is_active: true,
    }, { label: fullName(member) }));
    if (!fundraisers.length) continue;
    linesOf(content.donations).slice(0, 25).forEach((line, index) => {
      const [donor, pounds, message] = columns(line);
      if (!donor || !amount(pounds)) return;
      add('fundraising_donation', {
        id: id('fundraising_donation', item.key, index), tenant_id: tenantId, campaign_id: campaignId,
        team_member_id: fundraisers[index % fundraisers.length].id, donor_name: donor.slice(0, 120),
        donor_email: address(donor), donor_message: message || null, amount: amount(pounds), currency: 'GBP',
        payment_status: 'succeeded', created_at: ago((finished ? 40 : 1) + index),
      }, { label: donor });
    });
  }

  for (const item of of('job')) {
    const { content } = item;
    add('job_posting', {
      id: id('job_posting', item.key), tenant_id: tenantId, title: item.title, description: content.description,
      company_name: content.company, location: content.location, job_type: content.jobType,
      salary_range: content.salary || null, application_method: 'url', application_value: 'https://example.com/apply',
      contact_email: address('careers'), is_member_post: false, status: 'active',
      closing_date: at(Number(content.closesInDays), '17:00').toISOString(),
      expiry_date: at(Number(content.closesInDays), '23:00').toISOString(), created_date: ago(7),
    }, { label: item.title });
  }

  if (of('volunteering').length) {
    const groupId = id('member_group', 'volunteering');
    const name = groupName('Sample volunteering team');
    add('member_group', {
      id: groupId, tenant_id: tenantId, name,
      description: 'Sample group that holds the example volunteer opportunities.',
      is_public: false, is_active: true,
      allow_self_join: true, default_self_join_role: 'Member', roles: ['Member'],
    }, { label: name });
    for (const item of of('volunteering')) {
      const { content } = item;
      add('vacancy', {
        id: id('vacancy', item.key), tenant_id: tenantId, member_group_id: groupId, role_title: item.title,
        role_description: content.description, commitment_value: Number(content.hoursPerMonth), commitment_unit: 'hours_per_month',
        positions_available: Number(content.positions), status: 'open', closing_date: day(Number(content.closesInDays)),
      }, { label: item.title });
    }
  }

  // Sales and projects belong to the person who set the workspace up.
  if (!adminId) {
    for (const type of ['sales_opportunity', 'proposal', 'project_board']) {
      for (const item of of(type)) skip(item, NEEDS_ADMINISTRATOR);
    }
    return;
  }

  const opportunities = new Map();
  if (of('sales_opportunity').length) {
    let stageId;
    const active = (existingStages || []).filter((stage) => stage.is_active !== false)
      .sort((a, b) => a.position - b.position);
    const open = active.filter((stage) => !stage.is_won && !stage.is_lost);
    if (open.length) {
      const chosen = { lead: open[0], qualified: open[1] || open[0], proposal: open.at(-1), won: active.find((s) => s.is_won) || open.at(-1) };
      stageId = (key) => chosen[key].id;
    } else {
      const firstPosition = Math.max(-1, ...(existingStages || []).map((stage) => stage.position)) + 1;
      STAGES.forEach(([key, name, color, probability], position) => add('opportunity_stage', {
        id: id('opportunity_stage', key), tenant_id: tenantId, name, color, probability, position: firstPosition + position,
        is_won: key === 'won', is_lost: key === 'lost', is_active: true,
      }, { label: name }));
      stageId = (key) => id('opportunity_stage', key);
    }
    for (const item of of('sales_opportunity')) {
      const { content } = item;
      const organizationId = organisationIds.get(content.organisation);
      if (!organizationId || !has('organisation', content.organisation)) continue;
      const contact = has('member', content.contact) ? members.get(content.contact) : null;
      const opportunityId = id('opportunity', item.key);
      opportunities.set(item.key, { id: opportunityId, organizationId, content });
      add('opportunity', {
        id: opportunityId, tenant_id: tenantId, organization_id: organizationId, stage_id: stageId(content.stage),
        primary_contact_id: contact?.organization_id === organizationId ? contact.id : null,
        owner_kind: 'tenant_user', owner_id: adminId, created_by_kind: 'tenant_user', created_by_id: adminId,
        name: item.title, description: content.description, value_minor: Math.round((Number(content.value) || 0) * 100),
        currency: 'GBP', expected_close_date: day(Number(content.closesInDays)), priority: 'medium',
        // No automatic customer communications for a sample sale.
        silent_mode: true,
      }, { label: item.title });
      linesOf(content.tasks).slice(0, 10).forEach((title, index) => add('opportunity_task', {
        id: id('opportunity_task', item.key, index), tenant_id: tenantId, opportunity_id: opportunityId,
        title: title.slice(0, 200), due_at: at(3 + index * 4, '12:00').toISOString(),
        created_by_kind: 'tenant_user', created_by_id: adminId,
      }, { label: title }));
      linesOf(content.notes).slice(0, 10).forEach((body, index) => add('opportunity_note', {
        id: id('opportunity_note', item.key, index), tenant_id: tenantId, opportunity_id: opportunityId,
        body, author_kind: 'tenant_user', author_id: adminId,
      }, { label: item.title }));
    }
  }

  for (const item of of('proposal')) {
    const opportunity = opportunities.get(item.content.opportunity);
    if (!opportunity) continue;
    const lines = linesOf(item.content.items).slice(0, 20).map((line) => {
      const [description, quantity, price] = columns(line);
      const units = Math.round(amount(quantity) * 100) / 100 || 1;
      const unit = Math.round(amount(price) * 100);
      const net = Math.round(unit * units);
      const tax = Math.round(net * 0.2);
      return { description: description || item.title, units, unit, net, tax };
    });
    if (!lines.length) continue;
    const sum = (key) => lines.reduce((total, line) => total + line[key], 0);
    const quoteId = id('sales_quote', item.key);
    const versionId = id('sales_quote_version', item.key);
    add('sales_quote', {
      id: quoteId, tenant_id: tenantId, opportunity_id: opportunity.id,
      quote_number: `SMP-${hex(quoteId).slice(0, 8).toUpperCase()}`, created_by: adminId, updated_by: adminId,
    }, { label: item.title });
    add('sales_quote_version', {
      id: versionId, tenant_id: tenantId, quote_id: quoteId, version_number: 1, status: 'draft', currency: 'GBP',
      organisation_snapshot: { id: opportunity.organizationId }, notes: item.title, issue_date: day(0),
      net_minor: sum('net'), tax_minor: sum('tax'), gross_minor: sum('net') + sum('tax'), created_by: adminId,
    }, { label: item.title });
    lines.forEach((line, index) => add('sales_quote_line', {
      id: id('sales_quote_line', item.key, index), tenant_id: tenantId, quote_version_id: versionId,
      display_order: index, catalogue_kind: 'free_text', description: line.description, quantity: line.units,
      standard_unit_price_minor: line.unit, quoted_unit_price_minor: line.unit, price_overridden: false,
      discount_bps: 0, tax_rate_bps: 2000, net_minor: line.net, tax_minor: line.tax, gross_minor: line.net + line.tax,
    }, { label: line.description }));
  }

  for (const item of of('project_board')) {
    const boardId = id('project_board', item.key);
    add('project_board', {
      id: boardId, tenant_id: tenantId, name: item.title, description: item.content.description,
      visibility: 'private', created_by: adminId,
    }, { label: item.title });
    linesOf(item.content.lists).slice(0, 10).forEach((line, position) => {
      const [name, ...rest] = line.split(':');
      const listId = id('project_list', item.key, position);
      add('project_list', { id: listId, board_id: boardId, name: name.trim().slice(0, 120) || 'List', position }, { label: name });
      rest.join(':').split(';').map((card) => card.trim()).filter(Boolean).slice(0, 15).forEach((title, index) => {
        add('project_card', {
          id: id('project_card', item.key, position, index), board_id: boardId, list_id: listId,
          title: title.slice(0, 200), position: index, created_by: adminId,
        }, { label: title });
      });
    });
  }
}

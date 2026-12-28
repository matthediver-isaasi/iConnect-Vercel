import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCampaignEventSurvey, resolveCampaignEventSurveySelection, replaceEventSurvey, resolveEventEmailSurvey } from './campaignEventSurvey.js';
import { resolveCampaignAttendeeContent } from './campaignAttendeeContent.js';
import { sanitizeSlotHtml } from './slotHtmlSanitizer.js';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { resolveCampaignEventSponsors, replaceEventSponsors } from './eventEmailSponsors.js';
import { isStandaloneCampaignPreferencePlaceholder } from './campaignEmailComposition.js';
import { prepareCampaignSurveyDelivery, finishCampaignSurveyDelivery } from './campaignSurveyDelivery.js';

function fixture() {
  const rows = {
    tenant: [{ id: 't', slug: 'fixture', domain: 'survey.fixture.invalid' }],
    event: [{ id: 'e1', tenant_id: 't' }, { id: 'e2', tenant_id: 't' }],
    event_survey_assignment: ['1', '2'].map(n => ({
      id: `a${n}`, tenant_id: 't', event_id: `e${n}`, event_type: 'event',
      form_id: 'f', token: `private-token-${n}`, status: 'active', access_mode: 'authenticated',
    })),
    form: [{ id: 'f', tenant_id: 't', is_active: true, form_type: 'survey',
      access_policy: { mode: 'private' }, survey_settings: { status: 'published', current_version: 1 } }],
    survey_version: [{ id: 'v', tenant_id: 't', form_id: 'f', version_number: 1 }],
  };
  const db = { from(table) {
    const filters = [];
    const query = {
      select() { return query; },
      update() { return query; },
      ilike() { return query; },
      order() { return query; },
      limit() { return query; },
      eq(key, value) { filters.push([key, value]); return query; },
      result() { return (rows[table] || []).filter(row => filters.every(([key, value]) => row[key] === value)); },
      async maybeSingle() { return { data: query.result()[0] || null }; },
      then(resolve) { return Promise.resolve({ data: query.result() }).then(resolve); },
    };
    return query;
  } };
  const campaign = {
    subject: '{{event_survey_url}}',
    html_content: '<a href="[[event.survey_url]]">Survey {{event_survey_url}}</a>',
    event_survey_context: { event_type: 'event', event_id: 'e1' },
  };
  return { db, rows, campaign };
}

test('session feedback assignments never replace event-wide email survey selection', async () => {
  const f = fixture();
  f.rows.event_survey_assignment.push({ ...f.rows.event_survey_assignment[0],
    id: 'session-assignment', session_id: 'session', token: 'session-only-token' });
  const selected = await resolveCampaignEventSurveySelection(f.db, f.campaign, 't');
  assert.equal(selected.assignmentId, 'a1');
  await assert.rejects(resolveCampaignEventSurveySelection(f.db, {
    ...f.campaign, event_survey_context: { ...f.campaign.event_survey_context, assignment_id: 'session-assignment' },
  }, 't'), /no matching survey/);
});

test('one reusable template resolves two events without changing access policy or minting tokens', async () => {
  const { db, rows, campaign } = fixture();
  const before = JSON.stringify(rows);
  for (const n of [1, 2]) {
    const url = await resolveCampaignEventSurvey(db, { ...campaign,
      event_survey_context: { event_type: 'event', event_id: `e${n}` } }, 't');
    assert.equal(url, `https://survey.fixture.invalid/survey/private-token-${n}`);
    assert.equal(replaceEventSurvey(campaign.subject, url), url);
    assert.equal(replaceEventSurvey(campaign.html_content, url), `<a href="${url}">Survey ${url}</a>`);
  }
  assert.equal(JSON.stringify(rows), before);
});

test('validated selection retains assignment identity for explicit and single-survey contexts', async () => {
  const { db, campaign } = fixture();
  for (const assignment_id of [undefined, 'a1']) {
    const selected = await resolveCampaignEventSurveySelection(db, {
      ...campaign, event_survey_context: { ...campaign.event_survey_context, assignment_id },
    }, 't');
    assert.equal(selected.assignmentId, 'a1');
    assert.equal(selected.url, await resolveCampaignEventSurvey(db, campaign, 't'));
  }
});

for (const [name, mutate, expected] of [
  ['missing event', f => { f.campaign.event_survey_context = null; }, /select an event/],
  ['deleted event', f => { f.rows.event = []; }, /event is unavailable/],
  ['no assignment', f => { f.rows.event_survey_assignment = []; }, /no matching/],
  ['other tenant assignment', f => { f.rows.event_survey_assignment[0].tenant_id = 'other'; }, /no matching/],
  ['other tenant form', f => { f.rows.form[0].tenant_id = 'other'; }, /active and published/],
  ['inactive form', f => { f.rows.form[0].is_active = false; }, /active and published/],
  ['unpublished form', f => { f.rows.form[0].survey_settings.status = 'draft'; }, /active and published/],
  ['deleted form', f => { f.rows.form = []; }, /active and published/],
  ['missing version', f => { f.rows.survey_version = []; }, /published version/],
  ['expired form', f => { f.rows.form[0].deactivate_at = '2000-01-01'; }, /active and published/],
  ['closed assignment', f => { f.rows.event_survey_assignment[0].closes_at = '2000-01-01'; }, /not open/],
  ['archived selected assignment', f => {
    f.campaign.event_survey_context.assignment_id = 'a1';
    f.rows.event_survey_assignment[0].status = 'archived';
  }, /not open/],
]) {
  test(`fails closed: ${name}; errors contain no private tokens`, async () => {
    const f = fixture();
    mutate(f);
    await assert.rejects(resolveCampaignEventSurvey(f.db, f.campaign, 't'), error => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /private-token|https:/);
      return true;
    });
  });
}

test('multiple surveys require explicit matching selection', async () => {
  const f = fixture();
  f.rows.event_survey_assignment.push({ ...f.rows.event_survey_assignment[0], id: 'a3', token: 'selected' });
  await assert.rejects(resolveCampaignEventSurvey(f.db, f.campaign, 't'), /multiple surveys/);
  f.campaign.event_survey_context.assignment_id = 'a3';
  assert.match(await resolveCampaignEventSurvey(f.db, f.campaign, 't'), /\/survey\/selected$/);
  f.campaign.event_survey_context.assignment_id = 'a2';
  await assert.rejects(resolveCampaignEventSurvey(f.db, f.campaign, 't'), /no matching/);
});

test('automated event email configuration uses its own canonical event and explicit survey selection', async () => {
  const f = fixture();
  const config = { subject: '[[event.survey_url]]', body: '<a href="{{event_survey_url}}">Feedback</a>' };
  for (const event of f.rows.event) {
    const content = await resolveEventEmailSurvey(f.db, config, event, 'event');
    assert.match(content.subject, new RegExp(`private-token-${event.id.slice(1)}$`));
    assert.ok(content.body.includes(content.subject));
  }
  await assert.rejects(resolveEventEmailSurvey(f.db,
    { ...config, event_survey_assignment_id: 'a2' }, f.rows.event[0], 'event'), /no matching/);
});

test('unrelated campaigns perform no survey lookups; sanitizer preserves both token hrefs', async () => {
  assert.equal(await resolveCampaignEventSurvey({}, { subject: 'hello' }, 't'), null);
  for (const token of ['{{event_survey_url}}', '[[event.survey_url]]']) {
    assert.match(sanitizeSlotHtml(`<a href="${token}">Survey</a>`), /href=/);
    assert.ok(sanitizeSlotHtml(`<a href="${token}">Survey</a>`).includes(token));
  }
});

test('survey and sponsor tokens coexist without changing survey access rules', async () => {
  const f = fixture();
  f.rows.event_sponsor_assignment = [];
  const result = await resolveEventEmailSurvey(f.db, {
    subject: 'Feedback', body: '<p>[[event.sponsors]]</p><a href="{{event_survey_url}}">Feedback</a>',
  }, f.rows.event[0], 'event');
  assert.equal(result.body, '<a href="https://survey.fixture.invalid/survey/private-token-1">Feedback</a>');
});

test('actual per-recipient survey send rejects recipients without confirmed attendees without token logs', async () => {
  const f = fixture();
  const submissions = [];
  const logs = [];
  const source = (await readFile(new URL('./campaignService.js', import.meta.url), 'utf8'))
    .replace(/import\s+[\s\S]*?\s+from\s+['"][^'"]+['"];?/g, '')
    .replace('const supabase = preparationDatabase(rawSupabase);', '')
    .replace(/export (async )?function /g, '$1function ')
    .replace(/\bexport (?=(?:const|let|class)\b)/g, '')
    .replace(/^export \{[^}]*\};?$/gm, '');
  const { sendToRecipient } = vm.runInNewContext(`${source}\n;({sendToRecipient})`, {
    process: { env: {} }, crypto, Buffer,
    supabase: f.db, resolveCampaignEventSurvey, replaceEventSurvey, resolveCampaignEventSponsors, replaceEventSponsors, resolveCampaignAttendeeContent,
    isStandaloneCampaignPreferencePlaceholder,
    replacePlaceholders: text => text,
    prepareCampaignSurveyDelivery, finishCampaignSurveyDelivery,
    sendEmail: async payload => { submissions.push(payload); return { success: true }; },
    console: { error: (...args) => logs.push(args.join(' ')), warn: (...args) => logs.push(args.join(' ')), log() {} },
  });
  for (const n of [1, 2]) {
    const result = await sendToRecipient({ id: `r${n}`, email: 'recipient@fixture.invalid' },
      { ...f.campaign, id: 'c',
        subject: n === 1 ? '{{event_survey_url}}' : '[[event.survey_url]]',
        html_content: n === 1 ? f.campaign.html_content : '<a href="{{event_survey_url}}">Survey [[event.survey_url]]</a>',
        event_survey_context: { event_type: 'event', event_id: `e${n}` } },
      't', 'fixture', null, { hasUnsubscribeBlock: true });
    assert.equal(result, 'failed');
  }
  f.rows.event_survey_assignment[0].status = 'archived';
  assert.equal(await sendToRecipient({ id: 'retry', email: 'recipient@fixture.invalid' },
    f.campaign, 't', 'fixture', null, {}), 'failed');
  assert.equal(submissions.length, 0);
  // Each send must fail for the intended reason, not because the fixture or the
  // evaluated service is missing something.
  assert.deepEqual(logs.map(line => line.split(': Error: ')[1]), [
    'No confirmed attendee matches the selected campaign event.',
    'No confirmed attendee matches the selected campaign event.',
    'Event survey: no matching survey assignment is available.',
  ]);
  assert.doesNotMatch(logs.join('\n'), /private-token|\/survey\//);
});
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveViewer, canRead, buildLibrary, guidePayload } from './helpCentre.js';
import { cleanContent } from './helpPublishing.js';
import { chunkGuide } from './helpArticleChunker.js';
import { visibleBody, parseTranscript, timingProblem, toVtt } from '../../shared/helpContent.js';

const roleDb = (excluded) => ({ from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { excluded_features: excluded }, error: null }) }) }) }) });
const member = { id: 'm', tenant_id: 't', role_id: 'r', member_excluded_features: [] };
const viewerFor = (excluded, features = null) => resolveViewer({}, {
  db: roleDb(excluded),
  deps: { getSessionMember: async () => member, getTenantAccess: async () => (features ? { features } : null) },
});
const guide = (extra) => ({
  id: extra.slug, status: 'published', title: extra.slug, summary: '', body: 'Text', audiences: ['members'], tags: [], chapters: [], transcript: [], related_ids: [], ...extra,
});

test('drafts, archived, role-restricted and plan-restricted guides are not readable', async () => {
  const viewer = await viewerFor(['admin.role-management', 'crm.organisations'], ['foundation']);
  assert.equal(canRead(viewer, guide({ slug: 'open' })), true);
  assert.equal(canRead(viewer, guide({ slug: 'd', status: 'draft' })), false);
  assert.equal(canRead(viewer, guide({ slug: 'a', status: 'archived' })), false);
  assert.equal(canRead(viewer, guide({ slug: 'r', required_feature: 'crm.organisations' })), false);
  assert.equal(canRead(viewer, guide({ slug: 'p', package_feature: 'events' })), false);
});

test('signed-out requests and members without Help get no viewer', async () => {
  assert.equal(await resolveViewer({}, { deps: { getSessionMember: async () => null, getTenantContext: async () => ({ isAuthenticated: false }) } }), null);
  assert.equal(await viewerFor(['admin.role-management', 'page_Help']), null);
});

test('only the /admin surface with a real team sign-in sees everything', async () => {
  const deps = { getSessionMember: async () => member, getSessionTenantUser: async () => null, getTenantAccess: async () => null };
  const viewer = await resolveViewer({}, { surface: 'admin', db: roleDb(['admin.role-management', 'crm']), deps });
  assert.equal(viewer.adminSurface, false);
  assert.equal(viewer.access.canAccessFeature('crm'), false);
});

test('search combines filters, ignores restricted sections and reports only real topics', () => {
  const body = visibleBody('Visible words\n{{feature: secret.thing}}\nhiddenword\n{{/feature}}', () => false);
  const catalogue = {
    categories: [{ id: 'c1', slug: 'events', name: 'Events' }, { id: 'c2', slug: 'empty', name: 'Empty' }],
    videos: new Map(),
    articles: [guide({ slug: 'one', category_id: 'c1', body }), guide({ slug: 'two', audiences: ['administrators'] })],
  };
  assert.equal(buildLibrary(catalogue, { q: 'hiddenword' }).total, 0);
  assert.equal(buildLibrary(catalogue, { q: 'visible', audience: 'members', category: 'events', format: 'written' }).total, 1);
  assert.equal(buildLibrary(catalogue, { format: 'video' }).total, 0);
  const all = buildLibrary(catalogue);
  assert.deepEqual(all.topics.map((t) => t.slug), ['events']);
  assert.equal(all.recommendedLabel, 'Recently published');
});

test('a written guide carries no video, chapters or transcript', () => {
  const article = guide({ slug: 'w', chapters: [{ title: 'x', start_seconds: 3 }], transcript: [{ text: 'y' }] });
  const payload = guidePayload(article, { articles: [article], categories: [], videos: new Map() }, null);
  assert.equal(payload.format, 'written');
  assert.deepEqual([payload.video, payload.chapters, payload.transcript], [null, [], []]);
});

test('transcripts keep only real times, and bad chapter times block publishing', () => {
  assert.deepEqual(parseTranscript('First paragraph.\n\nSecond.'), [
    { start: null, end: null, text: 'First paragraph.' }, { start: null, end: null, text: 'Second.' },
  ]);
  const cues = parseTranscript('WEBVTT\n\n00:00:01.500 --> 00:00:04.000\nHello there');
  assert.deepEqual(cues, [{ start: 1.5, end: 4, text: 'Hello there' }]);
  assert.ok(toVtt(cues).includes('00:00:01.500 --> 00:00:04.000'));
  assert.equal(toVtt(parseTranscript('No times')), null);
  assert.match(timingProblem([{ start_seconds: 10 }, { start_seconds: 5 }], [], 60), /order/);
  assert.match(timingProblem([{ start_seconds: 90 }], [], 60), /after the end/);
  assert.equal(timingProblem([{ start_seconds: null }], [], 60), null);
});

test('search chunks keep the guide restriction and only entered times', () => {
  const chunks = chunkGuide(guide({
    slug: 'v', video_id: 'x', required_feature: 'crm.organisations', summary: 'About', body: '## Save a view\nSteps',
    chapters: [{ title: 'Untimed', start_seconds: null }, { title: 'Timed', start_seconds: 12 }], transcript: parseTranscript('Plain words'),
  }));
  assert.ok(chunks.every((c) => c.featureGates.includes('crm.organisations')));
  assert.deepEqual(chunks.filter((c) => c.startSeconds !== null).map((c) => c.startSeconds), [12]);
  assert.ok(chunks.some((c) => c.anchor === 'save-a-view'));
});

test('editor input is limited to known fields and values', () => {
  const clean = cleanContent({ status: 'published', audiences: ['members', 'everyone'], package_feature: 'made-up', chapters: [{ title: 'a', start_seconds: '' }] });
  assert.equal('status' in clean, false);
  assert.deepEqual(clean.audiences, ['members']);
  assert.equal(clean.package_feature, null);
  assert.equal(clean.chapters[0].start_seconds, null);
});

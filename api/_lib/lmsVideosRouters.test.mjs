import test from 'node:test';
import assert from 'node:assert/strict';
import lmsRouter, { matchLmsRoute } from '../lms/router.js';
import videosRouter, { matchVideoRoute } from '../videos/router.js';

test('matchLmsRoute resolves all 28 LMS routes with exact params', () => {
  const cases = [
    [['settings'], {}],
    [['events'], {}],
    [['overview'], {}],
    [['my-learning'], {}],
    [['courses'], {}],
    [['courses', 'c-1'], { id: 'c-1' }],
    [['courses', 'c-1', 'content'], { id: 'c-1' }],
    [['courses', 'c-1', 'duplicate'], { id: 'c-1' }],
    [['courses', 'c-1', 'status'], { id: 'c-1' }],
    [['courses', 'c-1', 'access'], { id: 'c-1' }],
    [['courses', 'c-1', 'checkout'], { id: 'c-1' }],
    [['courses', 'c-1', 'enrol'], { id: 'c-1' }],
    [['courses', 'c-1', 'enrolments'], { id: 'c-1' }],
    [['courses', 'c-1', 'completion'], { id: 'c-1' }],
    [['courses', 'c-1', 'progress'], { id: 'c-1' }],
    [['catalogue'], {}],
    [['catalogue', 'intro-course'], { slugOrId: 'intro-course' }],
    [['assessments', 'a-1'], { id: 'a-1' }],
    [['assessments', 'a-1', 'attempts'], { id: 'a-1' }],
    [['marking'], {}],
    [['marking', 'att-1'], { attemptId: 'att-1' }],
    [['marking', 'att-1', 'download'], { attemptId: 'att-1' }],
    [['completions', 'comp-1', 'certificate'], { id: 'comp-1' }],
    [['learners'], {}],
    [['learners', 'enr-1'], { enrolmentId: 'enr-1' }],
    [['player', 'c-1'], { courseId: 'c-1' }],
    [['player', 'c-1', 'video-progress'], { courseId: 'c-1' }],
    [['player', 'c-1', 'lessons', 'les-1'], { courseId: 'c-1', lessonId: 'les-1' }],
  ];

  const seenHandlers = new Set();
  for (const [segments, expectedParams] of cases) {
    const matched = matchLmsRoute(segments);
    assert.ok(matched, `Expected route match for /api/lms/${segments.join('/')}`);
    assert.equal(typeof matched.handler, 'function');
    assert.deepEqual(matched.params, expectedParams);
    seenHandlers.add(matched.handler);
  }
  assert.equal(seenHandlers.size, 28);
  assert.equal(matchLmsRoute(['unknown', 'route']), null);
});

test('matchVideoRoute resolves all 7 video routes with upload-url precedence over [id]', () => {
  const cases = [
    [[], {}],
    [['upload-url'], {}],
    [['vid-123'], { id: 'vid-123' }],
    [['vid-123', 'captions'], { id: 'vid-123' }],
    [['vid-123', 'playback-token'], { id: 'vid-123' }],
    [['vid-123', 'references'], { id: 'vid-123' }],
    [['vid-123', 'usage'], { id: 'vid-123' }],
  ];

  const seenHandlers = new Set();
  for (const [segments, expectedParams] of cases) {
    const matched = matchVideoRoute(segments);
    assert.ok(matched, `Expected route match for /api/videos/${segments.join('/')}`);
    assert.equal(typeof matched.handler, 'function');
    assert.deepEqual(matched.params, expectedParams);
    seenHandlers.add(matched.handler);
  }
  assert.equal(seenHandlers.size, 7);
  assert.equal(matchVideoRoute(['vid-123', 'unknown']), null);
});

test('routers return 404 on unknown paths and ignore spoofed rewrite query params', async () => {
  const makeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (body) => { res.body = body; return res; };
    return res;
  };

  // Unknown URL path must 404 even if caller tries to pass __lmsPath=settings
  const res1 = makeRes();
  await lmsRouter({ method: 'GET', url: '/api/lms/nonexistent?__lmsPath=settings', query: { __lmsPath: 'settings' } }, res1);
  assert.equal(res1.statusCode, 404);

  // Unknown video path must 404 even if caller tries to pass __videoPath=upload-url
  const res2 = makeRes();
  await videosRouter({ method: 'GET', url: '/api/videos/a/b/c?__videoPath=upload-url', query: { __videoPath: 'upload-url' } }, res2);
  assert.equal(res2.statusCode, 404);
});

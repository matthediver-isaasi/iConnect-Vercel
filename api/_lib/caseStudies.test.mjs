import test from 'node:test';
import assert from 'node:assert/strict';
import { readStudy, studyFromRow } from '../../shared/caseStudies.js';
import { loadPublishedStudies, reorderStudies, saveStudy } from './caseStudies.js';
import { caseStudyPageHtml } from './salesPrerender.js';

const study = { organisationName: 'Graduate Futures Institute', headline: 'h', summary: 's', published: true };

test('a case study needs safe addresses and enough to publish', () => {
  assert.equal(readStudy(study).row.slug, 'graduate-futures-institute');
  assert.match(readStudy({ ...study, headline: '' }).error, /Before publishing/);
  assert.match(readStudy({ ...study, pdfUrl: 'javascript:alert(1)' }).error, /secure/);
  assert.match(readStudy({ ...study, stats: [{ value: '1' }] }).error, /statistic/);
});

test('the video side defaults to left, and saving leaves the order and the old featured column alone', () => {
  const { row } = readStudy({ ...study, featured: true, displayOrder: 9 });
  assert.equal(row.video_side, 'left');
  assert.equal(readStudy({ ...study, videoSide: 'right' }).row.video_side, 'right');
  assert.ok(!('featured' in row) && !('display_order' in row));
  assert.equal(studyFromRow({}).videoSide, 'left');
});

/** Just enough of the query builder; records what would be written. */
function fakeDb(rows) {
  const writes = [];
  const query = (result) => {
    const q = { then: (ok, fail) => Promise.resolve(result).then(ok, fail) };
    for (const name of ['select', 'order', 'limit', 'eq', 'single']) q[name] = () => q;
    return q;
  };
  return {
    writes,
    from: () => ({
      select: () => query({ data: rows }),
      insert: (row) => { writes.push(row); return query({ data: { id: 'new' } }); },
      update: (row) => { writes.push(row); return query({ data: [{ id: 'x' }] }); },
    }),
    rpc: async (name, args) => { writes.push({ name, ...args }); return { error: args.p_ids[0] === args.p_previous[0] ? { code: 'PT409' } : null }; },
  };
}

test('a new story goes last and an edit never writes the order', async () => {
  const db = fakeDb([{ display_order: 4 }]);
  await saveStudy(db, { study }, { by: 'owner' });
  await saveStudy(db, { study: { ...study, id: 'x', revision: 1 } }, { by: 'owner' });
  assert.equal(db.writes[0].display_order, 5);
  assert.ok(!('display_order' in db.writes[1]));
});

test('reordering needs every story once and reports an out-of-date list', async () => {
  const [a, b] = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
  const db = fakeDb([]);
  for (const bad of [{ ids: [a], previous: [a, b] }, { ids: [a, a], previous: [a, b] }, { ids: ['x'], previous: ['x'] }, {}]) {
    await assert.rejects(reorderStudies(db, bad), { status: 400 });
  }
  assert.equal(db.writes.length, 0);
  await reorderStudies(db, { ids: [b, a], previous: [a, b] });
  await assert.rejects(reorderStudies(db, { ids: [a, b], previous: [a, b] }), { status: 409 });
});

test('the crawler page keeps the admin order with each story, and an unknown story is not rendered', async () => {
  const rows = ['second', 'first'].map((slug) => ({ slug, headline: slug, published: true, impact: `${slug} impact` }));
  const html = caseStudyPageHtml(await loadPublishedStudies(fakeDb(rows)), '');
  assert.ok(html.indexOf('second impact') < html.indexOf('first impact'));
  assert.equal(caseStudyPageHtml([], 'missing'), null);
});

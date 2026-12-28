import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, readStudy } from '../../shared/caseStudies.js';
import { caseStudyPageHtml } from './salesPrerender.js';

const study = { organisationName: 'Graduate Futures Institute', headline: 'h', summary: 's', published: true };

test('a case study needs safe addresses and enough to publish', () => {
  assert.equal(readStudy(study).row.slug, 'graduate-futures-institute');
  assert.match(readStudy({ ...study, headline: '' }).error, /Before publishing/);
  assert.match(readStudy({ ...study, pdfUrl: 'javascript:alert(1)' }).error, /secure/);
  assert.match(readStudy({ ...study, published: false, featured: true }).error, /published/);
  assert.match(readStudy({ ...study, stats: [{ value: '1' }] }).error, /statistic/);
});

test('the featured story leads and an unknown story is not rendered', () => {
  const list = [{ slug: 'a' }, { slug: 'b', featured: true }];
  assert.equal(arrange(list).featured.slug, 'b');
  assert.equal(arrange(list).others.length, 1);
  assert.equal(caseStudyPageHtml([], 'missing'), null);
});

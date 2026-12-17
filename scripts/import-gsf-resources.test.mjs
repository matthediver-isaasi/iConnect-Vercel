import assert from 'node:assert/strict';
import test from 'node:test';
import { extractVideoEmbedSrc } from '../client/src/lib/resourceVideoEmbed.mjs';
import {
  cleanTargetUrl,
  excelSerialToIso,
  inferResourceType,
  parseWorkbook,
  planCategoryUpdates,
  planResourceOperations,
} from './import-gsf-resources.mjs';

test('cleanTargetUrl strips malformed iframe tail and preserves valid URLs', () => {
  const malformed =
    'https://www.youtube.com/embed/uVPbgCpoJaI?si=VcL7sTlCn37-rg--" title="YouTube video player" frameborder="0" allowfullscreen></iframe>';
  const res = cleanTargetUrl(malformed);
  assert.equal(res.cleaned, true);
  assert.equal(res.url, 'https://www.youtube.com/embed/uVPbgCpoJaI?si=VcL7sTlCn37-rg--');
  assert.equal(
    extractVideoEmbedSrc(res.url),
    'https://www.youtube.com/embed/uVPbgCpoJaI?si=VcL7sTlCn37-rg--',
  );

  assert.deepEqual(cleanTargetUrl('NULL'), { url: '', cleaned: false });
  assert.deepEqual(cleanTargetUrl('  '), { url: '', cleaned: false });
});

test('inferResourceType classifies wp uploads, YouTube videos, and external links', () => {
  assert.equal(
    inferResourceType('https://www.globalschoolsforum.org/wp-content/uploads/report.pdf'),
    'download',
  );
  assert.equal(inferResourceType('https://www.youtube.com/watch?v=JXrwM9W8UmM'), 'video');
  assert.equal(inferResourceType('https://youtu.be/JXrwM9W8UmM'), 'video');
  assert.equal(inferResourceType('https://www.unesco.org/en/articles/ai'), 'external_link');
});

test('excelSerialToIso converts Excel serial dates cleanly to UTC ISO strings', () => {
  assert.equal(excelSerialToIso(46079.57527777777), '2026-02-26T13:48:24.000Z');
  assert.equal(excelSerialToIso(''), null);
});

test('parseWorkbook produces exact expected counts, dedupes, skips, and review flags', () => {
  const parsed = parseWorkbook();
  assert.equal(parsed.ignoredCollectionHeaders.length, 9);
  assert.equal(parsed.skippedDrafts.length, 2);
  assert.equal(parsed.skippedMissingUrl.length, 11);
  assert.equal(parsed.collapsedDuplicates.length, 3);
  assert.equal(parsed.cleanedUrls.length, 1);
  assert.equal(parsed.resources.length, 184);
  assert.equal(parsed.sharedUrlPairs.length, 2);
  assert.equal(parsed.sharedTitlePairs.length, 1);

  // All video resources must extract cleanly through resourceVideoEmbed.mjs
  const videos = parsed.resources.filter((r) => r.resource_type === 'video');
  assert.equal(videos.length, 23);
  for (const v of videos) {
    assert.ok(extractVideoEmbedSrc(v.target_url), `Video failed embed extraction: ${v.title}`);
  }

  // 10 private resources (11 private rows minus MEL Description which had NULL URL)
  const privateRows = parsed.resources.filter((r) => !r.is_public);
  assert.equal(privateRows.length, 10);

  // Verify collapsed duplicate merged subcategories
  const financing = parsed.resources.find(
    (r) => r.title === 'Exploring Outcomes-Based Financing in Education',
  );
  assert.ok(financing);
  assert.ok(financing.subcategories.includes('Financing for Low-fee Private Schools'));
  assert.ok(financing.subcategories.includes('Government Partnerships'));
  assert.ok(financing.subcategories.includes('Gov-Non-State Partnerships'));
});

test('planCategoryUpdates appends only missing subcategories in order', () => {
  const parsed = parseWorkbook();
  const existing = [
    { id: 'c1', name: 'Collection', subcategories: ['All Hands on Deck', 'Other'] },
    { id: 'c2', name: 'Focus Area', subcategories: [...parsed.usedByCategory['Focus Area']] },
    { id: 'c3', name: 'Education Phase', subcategories: [...parsed.usedByCategory['Education Phase']] },
    { id: 'c4', name: 'Resource Type', subcategories: ['Case Study', 'Report'] },
  ];
  const updates = planCategoryUpdates(existing, parsed.usedByCategory);
  const colUpdate = updates.find((u) => u.name === 'Collection');
  assert.ok(colUpdate);
  assert.equal(colUpdate.newSubcategories[0], 'All Hands on Deck');
  assert.equal(colUpdate.newSubcategories[1], 'Other');
  assert.ok(colUpdate.toAppend.includes('AI and Education'));

  const rtUpdate = updates.find((u) => u.name === 'Resource Type');
  assert.ok(rtUpdate);
  assert.ok(rtUpdate.toAppend.includes('Note'));
  assert.ok(rtUpdate.toAppend.includes('Table'));
});

test('planResourceOperations preserves Supabase storage URLs and is zero-write idempotent', () => {
  const parsed = parseWorkbook();
  const existing = [
    {
      id: 'test-row',
      title: 'Test resource',
      description: 'keep me',
      target_url: 'bbc.com',
      resource_type: 'external_link',
      open_in_new_tab: true,
      release_date: null,
      is_public: false,
      subcategories: ['Learning Differences Evidence Hub'],
      status: 'active',
    },
    {
      id: 'malawi-row',
      title: 'Building Education Foundations through Innovation & Technology, Malawi',
      description: 'old desc',
      target_url:
        'https://vault.iconn.app/storage/v1/object/public/public-assets/21296ad6-1350-483a-a90c-1b06ece70501/uploads/CS_BEFIT_Malawi_Final.pdf',
      resource_type: 'download',
      open_in_new_tab: true,
      release_date: '2025-12-25T07:13:00+00:00',
      is_public: false,
      subcategories: ['Gov-Non-State Partnerships', 'Case Study'],
      status: 'active',
    },
  ];

  const first = planResourceOperations(parsed.resources, existing);
  assert.equal(first.updates.length, 1);
  assert.equal(first.updates[0].id, 'malawi-row');
  assert.equal(first.updates[0].preservedStorageUrl, true);
  assert.equal(first.updates[0].patch.target_url, undefined);
  assert.ok(first.updates[0].patch.subcategories.includes('Government Partnerships'));
  assert.equal(first.inserts.length, 183);
  assert.equal(first.untouchedExisting.length, 1);
  assert.equal(first.untouchedExisting[0].id, 'test-row');

  // Simulate state after first apply -> second plan must produce zero writes
  const afterApply = [
    existing[0],
    { ...existing[1], ...first.updates[0].patch },
    ...first.inserts.map((ins, idx) => ({ id: `ins-${idx}`, ...ins.payload })),
  ];
  const second = planResourceOperations(parsed.resources, afterApply);
  assert.equal(second.inserts.length, 0);
  assert.equal(second.updates.length, 0);
  assert.equal(second.noops.length, 184);
  assert.equal(second.untouchedExisting.length, 1);
});

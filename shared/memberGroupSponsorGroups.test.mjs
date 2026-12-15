import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupMemberGroupSponsors,
  sanitizeSponsorWebsiteUrl,
} from './memberGroupSponsorGroups.js';
import { syncMemberGroupSponsorAssignments } from '../client/src/lib/memberGroupSponsorSync.mjs';

test('groupMemberGroupSponsors orders categories by display_order, attaches trimmed notes, and appends uncategorised', () => {
  const sponsors = [
    { id: 's1', name: 'Zeta', description: 'Desc Z' },
    { id: 's2', name: 'Alpha', description: 'Desc A' },
    { id: 's3', name: 'Gamma', description: 'Desc G' },
  ];
  const categories = [
    { id: 'c2', name: 'Silver', display_order: 2 },
    { id: 'c1', name: 'Gold', display_order: 1 },
  ];
  const assignments = [
    { sponsor_id: 's1', category_id: 'c1', sponsorship_detail: '  Headline partner  ' },
    { sponsor_id: 's2', category_id: 'c1', sponsorship_detail: '   ' },
    { sponsor_id: 's3', category_id: null, sponsorship_detail: 'Community supporter' },
  ];

  const grouped = groupMemberGroupSponsors(sponsors, assignments, categories);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].name, 'Gold');
  assert.deepEqual(
    grouped[0].sponsors.map((s) => ({ id: s.id, note: s.sponsorship_detail })),
    [
      { id: 's2', note: null },
      { id: 's1', note: 'Headline partner' },
    ],
  );
  assert.equal(grouped[1].id, '__none__');
  assert.equal(grouped[1].name, 'Other Sponsors');
  assert.equal(grouped[1].sponsors[0].sponsorship_detail, 'Community supporter');
});

test('groupMemberGroupSponsors omits category heading when only uncategorised sponsors exist', () => {
  const grouped = groupMemberGroupSponsors(
    [{ id: 's1', name: 'Acme' }],
    [{ sponsor_id: 's1', category_id: null, sponsorship_detail: null }],
    [],
  );
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].name, '');
});

test('sanitizeSponsorWebsiteUrl permits only http/https URLs', () => {
  assert.equal(sanitizeSponsorWebsiteUrl('https://example.com/sponsor'), 'https://example.com/sponsor');
  assert.equal(sanitizeSponsorWebsiteUrl('http://example.com'), 'http://example.com/');
  assert.equal(sanitizeSponsorWebsiteUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSponsorWebsiteUrl('   '), null);
  assert.equal(sanitizeSponsorWebsiteUrl(null), null);
});

test('syncMemberGroupSponsorAssignments diffs cleanly without touching other groups or failing on load errors', async () => {
  const rows = [
    { id: 'a1', group_id: 'g1', sponsor_id: 's1', category_id: 'c1', sponsorship_detail: 'Old note' },
    { id: 'a2', group_id: 'g1', sponsor_id: 's2', category_id: null, sponsorship_detail: null },
    { id: 'b1', group_id: 'g2', sponsor_id: 's1', category_id: 'c-other', sponsorship_detail: 'Group 2 note' },
  ];
  const writes = [];
  const assignmentApi = {
    async listAll({ filter }) {
      return rows.filter((r) => r.group_id === filter.group_id).map((r) => ({ ...r }));
    },
    async create(data) {
      writes.push(['create', data]);
      rows.push({ id: `new-${rows.length}`, ...data });
    },
    async update(id, data) {
      writes.push(['update', id, data]);
      Object.assign(rows.find((r) => r.id === id), data);
    },
    async delete(id) {
      writes.push(['delete', id]);
      rows.splice(rows.findIndex((r) => r.id === id), 1);
    },
  };

  // Load failed or uninitialized must skip without modifying rows.
  const failedResult = await syncMemberGroupSponsorAssignments({
    assignmentApi,
    groupId: 'g1',
    isEditMode: true,
    selectedSponsorIds: [],
    sponsorsInitialized: false,
    sponsorsLoadFailed: true,
  });
  assert.equal(failedResult.skipped, true);
  assert.equal(writes.length, 0);

  // Diff-sync: remove s2, update s1 category to null & note to 'Updated note', add s3.
  const syncResult = await syncMemberGroupSponsorAssignments({
    assignmentApi,
    groupId: 'g1',
    isEditMode: true,
    selectedSponsorIds: ['s1', 's3'],
    sponsorDetails: { s1: 'Updated note', s3: 'New note' },
    sponsorCategories: { s1: null, s3: 'c1' },
    sponsorsInitialized: true,
    sponsorsLoadFailed: false,
  });
  assert.equal(syncResult.skipped, false);
  assert.equal(syncResult.deleted, 1);
  assert.equal(syncResult.updated, 1);
  assert.equal(syncResult.created, 1);

  assert.equal(rows.find((r) => r.id === 'a1').category_id, null);
  assert.equal(rows.find((r) => r.id === 'a1').sponsorship_detail, 'Updated note');
  assert.equal(rows.some((r) => r.id === 'a2'), false);
  assert.equal(rows.find((r) => r.group_id === 'g1' && r.sponsor_id === 's3').category_id, 'c1');
  // Group 2 untouched.
  assert.deepEqual(rows.find((r) => r.id === 'b1'), {
    id: 'b1',
    group_id: 'g2',
    sponsor_id: 's1',
    category_id: 'c-other',
    sponsorship_detail: 'Group 2 note',
  });
});

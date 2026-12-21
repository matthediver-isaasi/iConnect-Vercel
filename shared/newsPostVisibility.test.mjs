import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isNewsPostArchived,
  isNewsPostEligibleForTicker,
  isNewsPostExpired,
  isNewsPostPubliclyVisible,
  isNewsPostVisibleInListing,
  validateNewsPostExpiryDate,
} from './newsPostVisibility.js';

const NOW = new Date('2026-12-21T12:00:00.000Z');

test('isNewsPostExpired evaluates expiry_date <= now', () => {
  assert.equal(isNewsPostExpired(null, NOW), false);
  assert.equal(isNewsPostExpired({ expiry_date: null }, NOW), false);
  assert.equal(isNewsPostExpired({ expiry_date: '' }, NOW), false);
  assert.equal(isNewsPostExpired({ expiry_date: 'not-a-date' }, NOW), false);
  assert.equal(isNewsPostExpired({ expiry_date: '2026-12-21T12:00:01.000Z' }, NOW), false);
  assert.equal(isNewsPostExpired({ expiry_date: '2026-12-21T12:00:00.000Z' }, NOW), true);
  assert.equal(isNewsPostExpired({ expiry_date: '2026-12-20T12:00:00.000Z' }, NOW), true);
});

test('isNewsPostArchived covers manual archived status and expired published articles', () => {
  assert.equal(isNewsPostArchived({ status: 'archived' }, NOW), true);
  assert.equal(isNewsPostArchived({ status: 'archived', expiry_date: '2027-01-01T00:00:00Z' }, NOW), true);
  assert.equal(isNewsPostArchived({ status: 'published', published_date: '2026-12-01T00:00:00Z', expiry_date: '2026-12-21T11:59:59Z' }, NOW), true);
  assert.equal(isNewsPostArchived({ status: 'published', published_date: '2026-12-01T00:00:00Z', expiry_date: '2026-12-21T12:00:00Z' }, NOW), true);
  assert.equal(isNewsPostArchived({ status: 'published', published_date: '2026-12-01T00:00:00Z', expiry_date: '2026-12-22T00:00:00Z' }, NOW), false);
  assert.equal(isNewsPostArchived({ status: 'published', published_date: '2026-12-01T00:00:00Z', expiry_date: null }, NOW), false);
  // Drafts with past expiry remain drafts, not archived published news
  assert.equal(isNewsPostArchived({ status: 'draft', expiry_date: '2026-12-01T00:00:00Z' }, NOW), false);
});

test('isNewsPostPubliclyVisible hides drafts, archived, future-scheduled, and expired posts', () => {
  const base = { status: 'published', published_date: '2026-12-01T00:00:00Z' };
  assert.equal(isNewsPostPubliclyVisible(base, NOW), true);
  assert.equal(isNewsPostPubliclyVisible({ ...base, expiry_date: '2026-12-25T00:00:00Z' }, NOW), true);
  assert.equal(isNewsPostPubliclyVisible({ ...base, expiry_date: '2026-12-21T12:00:00Z' }, NOW), false);
  assert.equal(isNewsPostPubliclyVisible({ ...base, expiry_date: '2026-12-20T00:00:00Z' }, NOW), false);
  assert.equal(isNewsPostPubliclyVisible({ ...base, status: 'archived' }, NOW), false);
  assert.equal(isNewsPostPubliclyVisible({ ...base, status: 'draft' }, NOW), false);
  assert.equal(isNewsPostPubliclyVisible({ ...base, published_date: '2026-12-25T00:00:00Z' }, NOW), false);
});

test('isNewsPostVisibleInListing respects includeArchived while keeping drafts and scheduled hidden', () => {
  const live = { status: 'published', published_date: '2026-12-01T00:00:00Z' };
  const expired = { status: 'published', published_date: '2026-12-01T00:00:00Z', expiry_date: '2026-12-10T00:00:00Z' };
  const manualArchived = { status: 'archived', published_date: '2026-12-01T00:00:00Z' };
  const draft = { status: 'draft', published_date: '2026-12-01T00:00:00Z' };
  const scheduled = { status: 'published', published_date: '2026-12-30T00:00:00Z' };

  assert.equal(isNewsPostVisibleInListing(live, { includeArchived: false, now: NOW }), true);
  assert.equal(isNewsPostVisibleInListing(expired, { includeArchived: false, now: NOW }), false);
  assert.equal(isNewsPostVisibleInListing(manualArchived, { includeArchived: false, now: NOW }), false);
  assert.equal(isNewsPostVisibleInListing(draft, { includeArchived: false, now: NOW }), false);
  assert.equal(isNewsPostVisibleInListing(scheduled, { includeArchived: false, now: NOW }), false);

  assert.equal(isNewsPostVisibleInListing(live, { includeArchived: true, now: NOW }), true);
  assert.equal(isNewsPostVisibleInListing(expired, { includeArchived: true, now: NOW }), true);
  assert.equal(isNewsPostVisibleInListing(manualArchived, { includeArchived: true, now: NOW }), true);
  assert.equal(isNewsPostVisibleInListing(draft, { includeArchived: true, now: NOW }), false);
  assert.equal(isNewsPostVisibleInListing(scheduled, { includeArchived: true, now: NOW }), false);
});

test('isNewsPostEligibleForTicker excludes expired articles and ticker-expired articles', () => {
  const live = { status: 'published', published_date: '2026-12-01T00:00:00Z' };
  assert.equal(isNewsPostEligibleForTicker(live, NOW), true);
  assert.equal(isNewsPostEligibleForTicker({ ...live, expiry_date: '2026-12-25T00:00:00Z', ticker_expiry_date: '2026-12-23T00:00:00Z' }, NOW), true);
  // Article expiry hides it from ticker even when ticker_expiry_date is in the future
  assert.equal(isNewsPostEligibleForTicker({ ...live, expiry_date: '2026-12-20T00:00:00Z', ticker_expiry_date: '2026-12-25T00:00:00Z' }, NOW), false);
  // Ticker expiry hides it from ticker even when article itself is not expired
  assert.equal(isNewsPostEligibleForTicker({ ...live, expiry_date: '2026-12-25T00:00:00Z', ticker_expiry_date: '2026-12-20T00:00:00Z' }, NOW), false);
  assert.equal(isNewsPostEligibleForTicker({ status: 'published', published_date: null }, NOW), false);
});

test('validateNewsPostExpiryDate enforces strict ordering after published_date', () => {
  assert.deepEqual(validateNewsPostExpiryDate({ expiry_date: undefined, published_date: '2026-12-01T00:00:00Z' }), {
    valid: true,
    normalizedExpiryDate: undefined,
  });
  assert.deepEqual(validateNewsPostExpiryDate({ expiry_date: null, published_date: '2026-12-01T00:00:00Z' }), {
    valid: true,
    normalizedExpiryDate: null,
  });
  assert.deepEqual(validateNewsPostExpiryDate({ expiry_date: '', published_date: '2026-12-01T00:00:00Z' }), {
    valid: true,
    normalizedExpiryDate: null,
  });

  const invalidDate = validateNewsPostExpiryDate({ expiry_date: 'not-a-date', published_date: '2026-12-01T00:00:00Z' });
  assert.equal(invalidDate.valid, false);

  const missingPublished = validateNewsPostExpiryDate({ expiry_date: '2026-12-10T00:00:00Z', published_date: null });
  assert.equal(missingPublished.valid, false);

  const equalDates = validateNewsPostExpiryDate({
    expiry_date: '2026-12-10T10:00:00.000Z',
    published_date: '2026-12-10T10:00:00.000Z',
  });
  assert.equal(equalDates.valid, false);

  const beforePublished = validateNewsPostExpiryDate({
    expiry_date: '2026-12-09T10:00:00.000Z',
    published_date: '2026-12-10T10:00:00.000Z',
  });
  assert.equal(beforePublished.valid, false);

  const validAfter = validateNewsPostExpiryDate({
    expiry_date: '2026-12-10T10:01:00.000Z',
    published_date: '2026-12-10T10:00:00.000Z',
  });
  assert.deepEqual(validAfter, {
    valid: true,
    normalizedExpiryDate: '2026-12-10T10:01:00.000Z',
  });
});

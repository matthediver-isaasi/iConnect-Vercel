import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePayoutRowSources,
  buildMissingInvoiceRecoveryGuide,
} from './stripePayoutRecoveryGuide.mjs';

test('parsePayoutRowSources parses source kinds, human labels, and FormSubmission links', () => {
  const parsed = parsePayoutRowSources([
    'form_submission: a9756239-a0d5-4be7-8935-e188d24615cf',
    'booking: BK-1042',
    'member_membership_history: 11111111-1111-1111-1111-111111111111',
  ]);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].label, 'Form submission');
  assert.equal(parsed[0].recordPath, '/FormSubmission/a9756239-a0d5-4be7-8935-e188d24615cf');
  assert.equal(parsed[1].label, 'Event booking');
  assert.equal(parsed[1].recordPath, null);
  assert.equal(parsed[2].label, 'Individual membership');
  assert.equal(parsed[2].recordPath, null);
});

test('buildMissingInvoiceRecoveryGuide tailors non-technical steps to row sources and refund flag', () => {
  const formGuide = buildMissingInvoiceRecoveryGuide({
    sources: ['form_submission: a9756239-a0d5-4be7-8935-e188d24615cf'],
    refundId: null,
  });
  assert.equal(formGuide.isRefund, false);
  assert.equal(formGuide.steps.length, 4);
  assert.match(formGuide.steps[1].title, /form submission/i);
  assert.match(formGuide.steps[3].title, /automatic recovery sweep/i);

  const refundGuide = buildMissingInvoiceRecoveryGuide({
    sources: ['booking: BK-999'],
    refundId: 're_123',
  });
  assert.equal(refundGuide.isRefund, true);
  assert.match(refundGuide.steps[1].title, /event booking/i);

  const fallbackGuide = buildMissingInvoiceRecoveryGuide({ sources: [] });
  assert.equal(fallbackGuide.steps.length, 4);
  assert.match(fallbackGuide.steps[1].title, /linked portal record/i);
});

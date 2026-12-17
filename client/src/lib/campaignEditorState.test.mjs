import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { isCampaignEditable, isCampaignSendableStatus } from './campaignEditorState.js';

test('draft and scheduled campaigns are editable and sendable; active/terminal statuses are read-only', () => {
  for (const status of ['draft', 'scheduled']) {
    assert.equal(isCampaignEditable({ status }), true, `${status} should be editable`);
    assert.equal(isCampaignSendableStatus({ status }), true, `${status} should be sendable`);
  }

  for (const status of ['preparing', 'sending', 'processing', 'sent', 'failed', 'cancelled']) {
    assert.equal(isCampaignEditable({ status }), false, `${status} should be read-only`);
    assert.equal(isCampaignSendableStatus({ status }), false, `${status} should not be sendable`);
  }
});

test('paused campaigns are editable only during category-review confirmation and never directly sendable', () => {
  assert.equal(isCampaignEditable({ status: 'paused', category_review_required: false }), false);
  assert.equal(isCampaignEditable({ status: 'paused', category_review_required: true }), true);
  assert.equal(isCampaignEditable({ status: 'paused' }, { categoryReviewRequired: true }), true);
  assert.equal(isCampaignSendableStatus({ status: 'paused', category_review_required: true }), false);
});

test('archived campaigns are neither editable nor sendable', () => {
  assert.equal(isCampaignEditable({ status: 'draft', archived_at: '2026-10-01T00:00:00Z' }), false);
  assert.equal(isCampaignSendableStatus({ status: 'draft', archived_at: '2026-10-01T00:00:00Z' }), false);
});

test('EmailCampaignEdit saves unsaved changes before send, bypasses leave guard after send, and locks read-only campaigns', async () => {
  const editor = await readFile(new URL('../pages/EmailCampaignEdit.jsx', import.meta.url), 'utf8');

  const openConfirm = editor.slice(
    editor.indexOf('const handleOpenSendConfirm = async'),
    editor.indexOf('const handleSendCampaign = async'),
  );
  const sendCampaign = editor.slice(
    editor.indexOf('const handleSendCampaign = async'),
    editor.indexOf('const hasAudienceSelected'),
  );

  // Unsaved edits are saved before opening the send confirmation dialog.
  assert.match(openConfirm, /baseline\.current !== latestSnapshot\.current/);
  assert.match(openConfirm, /await handleSaveCampaign\(\{ replaceCreatedRoute: false \}\)/);

  // Send refuses dirty or read-only state and leaves without triggering the unsaved-changes dialog.
  assert.match(sendCampaign, /if \(isReadOnly \|\| !isCampaignSendableStatus\(campaign\)\)/);
  assert.match(sendCampaign, /baseline\.current !== latestSnapshot\.current/);
  assert.match(sendCampaign, /leaveGuard\.withoutBlocking\(\(\) => navigate\('\/CommunicationsManagement'\)\)/);
  assert.doesNotMatch(sendCampaign, /(?:^|\n)\s*navigate\('\/CommunicationsManagement'\);/);

  // Read-only campaigns disable form fields, save, send, and leave-guard dirty checks.
  assert.match(editor, /isDirty:\s*\(\)\s*=>\s*!isReadOnlyRef\.current/);
  assert.match(editor, /disabled=\{saving \|\| isReadOnly\}/);
  assert.match(editor, /<fieldset disabled=\{isReadOnly\}/);
  assert.match(editor, /data-testid="alert-campaign-read-only"/);
});

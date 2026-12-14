import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCampaignService } from './campaignServiceTestLoader.mjs';

test('loads campaignService as real ESM with unoverridden imports intact and cleans up global store', async () => {
  const service = await loadCampaignService();
  assert.equal(typeof service.sendToRecipient, 'function');
  assert.equal(typeof service.processSendingCampaigns, 'function');
  assert.equal(typeof service.campaignNeedsRecipientOrganization, 'function');
  assert.equal(service.ID_FILTER_BATCH_SIZE, 200);
  assert.equal(globalThis.__campaignServiceTestOverrides.size, 0);
});

test('isolates overrides across independent loads and supports function-declaration overrides', async () => {
  const firstCalls = [];
  const secondCalls = [];
  const [first, second] = await Promise.all([
    loadCampaignService({
      supabase: {
        from() {
          return {
            select() { return this; },
            eq() { return this; },
            is() { return this; },
            order() { return Promise.resolve({ data: [], error: null }); },
          };
        },
      },
      recoverStuckPreparingCampaigns: async () => { firstCalls.push('first'); },
    }),
    loadCampaignService({
      supabase: {
        from() {
          return {
            select() { return this; },
            eq() { return this; },
            is() { return this; },
            order() { return Promise.resolve({ data: [], error: null }); },
          };
        },
      },
      recoverStuckPreparingCampaigns: async () => { secondCalls.push('second'); },
    }),
  ]);
  await first.processSendingCampaigns();
  await second.processSendingCampaigns();
  assert.deepEqual(firstCalls, ['first']);
  assert.deepEqual(secondCalls, ['second']);
  assert.equal(globalThis.__campaignServiceTestOverrides.size, 0);
});

test('rejects unknown override keys loudly', async () => {
  await assert.rejects(
    loadCampaignService({ notARealCampaignServiceDependency: () => {} }),
    /Unknown campaignService test override: notARealCampaignServiceDependency/,
  );
  assert.equal(globalThis.__campaignServiceTestOverrides.size, 0);
});

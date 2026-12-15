import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RESUME_OVERLAP_SECONDS,
  SYNC_EVENT_TYPES,
  resolveEventBeginTimestamp,
  syncCampaignEvents,
} from './mailgunEventSync.js';
import {
  computePerCampaignBudget,
  orderCampaignsForSync,
} from '../cron/sync-mailgun-campaign-events.js';

test('SYNC_EVENT_TYPES processes delivery, open, bounce/failure, complaint, and unsubscribe ahead of clicked', () => {
  assert.deepEqual(SYNC_EVENT_TYPES, [
    'delivered',
    'opened',
    'failed',
    'bounced',
    'complained',
    'unsubscribed',
    'clicked',
  ]);
  assert.equal(SYNC_EVENT_TYPES.at(-1), 'clicked');
});

test('resolveEventBeginTimestamp resumes from latest synced event minus overlap and clamps to bounds', () => {
  const defaultBegin = 1_700_000_000;
  const endSec = 1_700_100_000;
  const latest = new Map([
    ['delivered', 1_700_050_000],
    ['opened', 1_700_000_100], // within overlap of defaultBegin -> clamp up to defaultBegin
    ['failed', 1_700_200_000], // beyond endSec -> clamp to endSec
  ]);

  assert.equal(
    resolveEventBeginTimestamp('delivered', defaultBegin, endSec, latest, 600),
    1_700_049_400
  );
  assert.equal(
    resolveEventBeginTimestamp('opened', defaultBegin, endSec, latest, 600),
    defaultBegin
  );
  assert.equal(
    resolveEventBeginTimestamp('failed', defaultBegin, endSec, latest, 600),
    endSec
  );
  assert.equal(
    resolveEventBeginTimestamp('unsubscribed', defaultBegin, endSec, latest, 600),
    defaultBegin
  );
});

test('syncCampaignEvents resumes per event type incrementally, preserves priority order, and retains clicked evidence', async () => {
  const sentAtMs = Date.parse('2026-12-14T15:00:00Z');
  const nowMs = Date.parse('2026-12-15T15:00:00Z');
  const defaultBeginSec = Math.floor((sentAtMs - 3600_000) / 1000);
  const deliveredLatestSec = Math.floor(Date.parse('2026-12-14T18:00:00Z') / 1000);

  const fetchedCalls = [];
  const insertedRows = [];
  let flushRecipientsCalled = 0;
  let flushCountersCalled = 0;
  let flushBounceUnsubCalled = 0;

  const recipients = [
    {
      id: 'rec-1',
      campaign_id: 'camp-1',
      member_id: 'mem-1',
      email: 'alice@example.org',
      mailgun_message_id: 'msg-1@mail.example.org',
      status: 'sent',
      delivered_at: null,
      opened_at: null,
      clicked_at: null,
      open_count: 0,
      click_count: 0,
    },
  ];

  const existingEventIds = new Set(['ev-delivered-old']);
  const latestTimestampByType = new Map([['delivered', deliveredLatestSec]]);

  const result = await syncCampaignEvents(
    { id: 'camp-1', sent_at: new Date(sentAtMs).toISOString() },
    'mail.example.org',
    'tenant-1',
    30_000,
    {
      deps: {
        now: () => nowMs,
        loadAllRecipients: async () => recipients,
        loadExistingEventState: async () => ({ existingEventIds, latestTimestampByType }),
        fetchMailgunEvents: async (_domain, params) => {
          fetchedCalls.push({ event: params.event, begin: Number(params.begin), end: Number(params.end) });
          if (params.event === 'delivered') {
            return {
              items: [
                {
                  id: 'ev-delivered-old',
                  event: 'delivered',
                  recipient: 'alice@example.org',
                  timestamp: deliveredLatestSec,
                  message: { headers: { 'message-id': '<msg-1@mail.example.org>' } },
                },
                {
                  id: 'ev-delivered-new',
                  event: 'delivered',
                  recipient: 'alice@example.org',
                  timestamp: deliveredLatestSec + 120,
                  message: { headers: { 'message-id': '<msg-1@mail.example.org>' } },
                },
              ],
            };
          }
          if (params.event === 'opened') {
            return {
              items: [
                {
                  id: 'ev-opened-1',
                  event: 'opened',
                  recipient: 'alice@example.org',
                  timestamp: deliveredLatestSec + 300,
                  message: { headers: { 'message-id': '<msg-1@mail.example.org>' } },
                },
              ],
            };
          }
          if (params.event === 'clicked') {
            return {
              items: [
                {
                  id: 'ev-clicked-1',
                  event: 'clicked',
                  recipient: 'alice@example.org',
                  timestamp: deliveredLatestSec + 400,
                  message: { headers: { 'message-id': '<msg-1@mail.example.org>' } },
                },
              ],
            };
          }
          return { items: [] };
        },
        insertEventBatch: async (batch) => { insertedRows.push(...batch); },
        flushRecipientUpdates: async () => { flushRecipientsCalled++; },
        flushCampaignCounters: async () => { flushCountersCalled++; },
        flushBounceAndUnsubscribe: async () => { flushBounceUnsubCalled++; },
      },
    }
  );

  // Verify exact event-type priority order
  assert.deepEqual(
    fetchedCalls.map(c => c.event),
    SYNC_EVENT_TYPES
  );

  // Verify delivered resumed from latest - overlap, while opened (no prior events) started from defaultBeginSec
  const deliveredCall = fetchedCalls.find(c => c.event === 'delivered');
  const openedCall = fetchedCalls.find(c => c.event === 'opened');
  assert.equal(deliveredCall.begin, deliveredLatestSec - DEFAULT_RESUME_OVERLAP_SECONDS);
  assert.equal(openedCall.begin, defaultBeginSec);

  // Verify duplicate in overlap window was skipped, new delivered/opened/clicked rows were all persisted
  assert.equal(result.skipped, 1);
  assert.equal(result.totalEvents, 3);
  assert.deepEqual(
    insertedRows.map(r => r.mailgun_event_id),
    ['ev-delivered-new', 'ev-opened-1', 'ev-clicked-1']
  );
  assert.equal(flushRecipientsCalled, 1);
  assert.equal(flushCountersCalled, 1);
  assert.equal(flushBounceUnsubCalled, 1);
});

test('syncCampaignEvents processes delivered/opened/failed before timing out ahead of clicked', async () => {
  const sentAtMs = Date.parse('2026-12-14T15:00:00Z');
  let clock = Date.parse('2026-12-15T15:00:00Z');
  const fetchedTypes = [];

  const result = await syncCampaignEvents(
    { id: 'camp-timeout', sent_at: new Date(sentAtMs).toISOString() },
    'mail.example.org',
    'tenant-1',
    15_000, // fetchBudgetMs = 7000ms
    {
      deps: {
        now: () => clock,
        loadAllRecipients: async () => [{
          id: 'rec-1',
          campaign_id: 'camp-timeout',
          member_id: 'mem-1',
          email: 'bob@example.org',
          mailgun_message_id: 'msg-b@mail.example.org',
          status: 'sent',
        }],
        loadExistingEventState: async () => ({ existingEventIds: new Set(), latestTimestampByType: new Map() }),
        fetchMailgunEvents: async (_domain, params) => {
          fetchedTypes.push(params.event);
          clock += 1_500; // 5 event types = 7500ms -> times out before clicked
          return { items: [] };
        },
        insertEventBatch: async () => {},
        flushRecipientUpdates: async () => {},
        flushCampaignCounters: async () => {},
        flushBounceAndUnsubscribe: async () => {},
      },
    }
  );

  assert.equal(result.timedOut, true);
  assert.ok(fetchedTypes.includes('delivered'));
  assert.ok(fetchedTypes.includes('opened'));
  assert.ok(fetchedTypes.includes('failed'));
  assert.ok(!fetchedTypes.includes('clicked'));
});

test('computePerCampaignBudget caps per-campaign budget when multiple campaigns remain and allows full cap for a single campaign', () => {
  // Single remaining campaign gets up to 45s cap
  assert.equal(computePerCampaignBudget(55_000, 1), 45_000);
  // Two remaining campaigns: first gets capped at 18s instead of consuming 45s
  assert.equal(computePerCampaignBudget(55_000, 2), 18_000);
  // Three remaining campaigns: fair share 53_000 / 3 = 17_666ms
  assert.equal(computePerCampaignBudget(55_000, 3), 17_666);
  // Many campaigns: clamped at MIN_USEFUL_BUDGET_MS (12_000ms) so multiple campaigns run
  assert.equal(computePerCampaignBudget(55_000, 10), 12_000);
  // Insufficient remaining budget returns 0
  assert.equal(computePerCampaignBudget(13_000, 2), 0);
});

test('orderCampaignsForSync keeps sending first and rotates recent and older campaigns across cron slots', () => {
  const baseNow = Date.parse('2026-12-15T00:00:00Z');
  const sixHours = 6 * 60 * 60 * 1000;
  const campaigns = [
    { id: 'recent-1', status: 'sent', sent_at: '2026-12-14T22:00:00Z' },
    { id: 'recent-2', status: 'sent', sent_at: '2026-12-14T15:00:00Z' },
    { id: 'sending-1', status: 'sending', sent_at: '2026-12-14T12:00:00Z' },
    { id: 'older-1', status: 'sent', sent_at: '2026-12-10T10:00:00Z' },
    { id: 'older-2', status: 'sent', sent_at: '2026-12-08T10:00:00Z' },
    { id: 'older-3', status: 'sent', sent_at: '2026-12-05T10:00:00Z' },
  ];

  const run0 = orderCampaignsForSync(campaigns, baseNow, sixHours).map(c => c.id);
  const run1 = orderCampaignsForSync(campaigns, baseNow + sixHours, sixHours).map(c => c.id);

  // Sending always stays first
  assert.equal(run0[0], 'sending-1');
  assert.equal(run1[0], 'sending-1');

  // Recent campaigns stay ahead of older campaigns, and rotate which one goes first
  assert.deepEqual(new Set(run0.slice(1, 3)), new Set(['recent-1', 'recent-2']));
  assert.deepEqual(new Set(run1.slice(1, 3)), new Set(['recent-1', 'recent-2']));
  assert.notEqual(run0[1], run1[1]);

  // Older campaigns also rotate across runs
  assert.notEqual(run0[3], run1[3]);
});

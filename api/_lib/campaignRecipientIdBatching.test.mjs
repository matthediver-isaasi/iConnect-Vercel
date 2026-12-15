import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Supabase echoes the full request URL in a Content-Location response header.
// Node's fetch rejects response headers over 16 KB, so `in` filters carrying
// 400+ UUIDs fail with UND_ERR_HEADERS_OVERFLOW ("fetch failed"). This fixture
// reproduces that header echo to prove recipient previews stay under the limit.
const TENANT = '00000000-0000-4000-8000-000000000001';
const CATEGORY = '00000000-0000-4000-8000-000000000002';
const SUBSCRIBERS = 450; // one batch of 450 IDs (old size 500) overflowed
const memberId = (index) => `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

function startFakePostgrest() {
  const inFilterSizes = [];
  const server = http.createServer({ maxHeaderSize: 256 * 1024 }, (req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const url = new URL(req.url, 'http://localhost');
      const table = url.pathname.split('/').pop();
      const offset = Number(url.searchParams.get('offset') || 0);
      const idFilter = url.searchParams.get('id') || url.searchParams.get('member_id');
      const ids = idFilter?.startsWith('in.(') ? idFilter.slice(4, -1).split(',') : null;
      if (ids) inFilterSizes.push(ids.length);

      let rows = [];
      if (table === 'member_lifecycle_operational_ready') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('true');
        return;
      }
      if (table === 'campaign_category_email_eligibility') {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        rows = (body.p_recipients || []).map((_, index) => ({ ordinal: index + 1, allowed: true }));
      } else if (table === 'member_communication_preference' && !ids && offset === 0) {
        rows = Array.from({ length: SUBSCRIBERS }, (_, index) => ({
          id: `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
          member_id: memberId(index), category_id: CATEGORY, is_subscribed: true,
        }));
      } else if (table === 'member_communication_preference' && ids) {
        rows = ids.map((member_id) => ({ member_id }));
      } else if (table === 'member' && ids) {
        rows = ids.map((id) => ({
          id, email: `${id.slice(-6)}@example.test`, first_name: 'A', last_name: 'B',
          role_id: null, login_enabled: true, communications_opted_out_all: false,
        }));
      }
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-location': req.url,
        'content-range': `0-${Math.max(rows.length - 1, 0)}/*`,
      });
      res.end(JSON.stringify(rows));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, inFilterSizes })));
}

test('category recipient preview batches member ID filters below the response-header limit', async () => {
  const { server, inFilterSizes } = await startFakePostgrest();
  try {
    process.env.SUPABASE_URL = `http://127.0.0.1:${server.address().port}`;
    process.env.SUPABASE_SERVICE_KEY = 'fixture-service-key';
    const { getTargetRecipients, ID_FILTER_BATCH_SIZE } = await import('./campaignService.js');

    const result = await getTargetRecipients({
      target_audiences: [{ type: 'communication_category', ids: [CATEGORY] }],
    }, TENANT);

    assert.equal(result.success, true, result.error);
    assert.equal(result.recipients.length, SUBSCRIBERS);
    assert.ok(ID_FILTER_BATCH_SIZE <= 200);
    assert.ok(inFilterSizes.length > 0);
    assert.ok(Math.max(...inFilterSizes) <= ID_FILTER_BATCH_SIZE,
      `largest id filter was ${Math.max(...inFilterSizes)}`);
  } finally {
    server.close();
  }
});

test('concurrent read batches keep batch order, cap concurrency and fail as a whole', async () => {
  process.env.SUPABASE_URL ||= 'http://127.0.0.1:9';
  process.env.SUPABASE_SERVICE_KEY ||= 'fixture-service-key';
  const { mapBatchesConcurrently } = await import('./campaignService.js');
  let active = 0, peak = 0;
  const items = Array.from({ length: 25 }, (_, index) => index);
  const result = await mapBatchesConcurrently(items, 2, async (batch, index) => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, (13 - index) % 5));
    active--;
    return batch;
  }, 3);
  assert.deepEqual(result.flat(), items);
  assert.equal(peak, 3);
  await assert.rejects(mapBatchesConcurrently(items, 5, async (_, index) => {
    if (index === 2) throw new Error('batch failed');
    return [];
  }), /batch failed/);
});

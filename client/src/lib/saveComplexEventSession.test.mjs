import test from 'node:test';
import assert from 'node:assert/strict';
import { saveComplexEventSession } from './saveComplexEventSession.js';

const url = '/api/complex-event-sessions/s40?skipOverlapCheck=true';
const payload = { title: 'Draft session', start_time: '2099-06-01T09:00' };
const position = { index: 39, total: 64, title: payload.title };

test('successful session saves use the existing scoped PATCH without retrying', async () => {
  let calls = 0;
  await saveComplexEventSession(url, payload, position, {
    fetchImpl: async (path, options) => {
      calls++;
      assert.equal(path, url);
      assert.equal(options.method, 'PATCH');
      assert.equal(options.credentials, 'include');
      assert.deepEqual(JSON.parse(options.body), payload);
      return new Response('{}');
    },
  });
  assert.equal(calls, 1);
});

test('only a confirmed pre-write authentication outage is retried once', async () => {
  const requests = [];
  await saveComplexEventSession(url, payload, position, {
    wait: async ms => assert.equal(ms, 300),
    fetchImpl: async (...args) => {
      requests.push(args);
      return requests.length === 1
        ? Response.json({ code: 'SESSION_UNAVAILABLE', error: 'Session verification is temporarily unavailable.' }, { status: 503 })
        : new Response('{}');
    },
  });
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
});

test('persistent pre-write outage stops after one retry', async () => {
  let calls = 0;
  await assert.rejects(saveComplexEventSession(url, payload, position, {
    wait: async () => {},
    fetchImpl: async () => {
      calls++;
      return Response.json({ code: 'SESSION_UNAVAILABLE', error: 'Temporarily unavailable' }, { status: 503 });
    },
  }), /session 40 of 64.*Temporarily unavailable/);
  assert.equal(calls, 2);
});

test('platform invocation failures retain the reference and never retry ambiguous writes', async () => {
  let calls = 0;
  await assert.rejects(saveComplexEventSession(url, payload, position, {
    fetchImpl: async () => {
      calls++;
      return new Response('<html>FUNCTION_INVOCATION_FAILED</html>', { status: 500, headers: { 'x-vercel-id': 'cdg1::example' } });
    },
  }), error => {
    assert.match(error.message, /session 40 of 64/);
    assert.match(error.message, /reference: cdg1::example/);
    assert.match(error.message, /Earlier changes may already be saved/);
    assert.doesNotMatch(error.message, /<html>/);
    return true;
  });
  assert.equal(calls, 1);
});

test('ordinary 503, forbidden, validation and network errors do not retry', async () => {
  for (const status of [503, 403, 400, 409, null]) {
    let calls = 0;
    await assert.rejects(saveComplexEventSession(url, payload, position, {
      fetchImpl: async () => {
        calls++;
        if (status === null) throw new Error('network failure');
        return Response.json({ error: 'Rejected' }, { status });
      },
    }), /session 40 of 64/);
    assert.equal(calls, 1);
  }
});

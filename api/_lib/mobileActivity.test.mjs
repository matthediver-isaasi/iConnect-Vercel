import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../_routes/auth/mobile-activity.js';
import { MOBILE_ACTIVITY_THROTTLE_SECONDS, recordMobileActivity } from './mobileActivity.js';

function mockRes() {
  const headers = {};
  const state = { statusCode: 200, body: null, ended: false, headers };
  return {
    state,
    setHeader(key, value) { headers[key.toLowerCase()] = value; },
    status(code) { state.statusCode = code; return this; },
    json(payload) { state.body = payload; state.ended = true; return this; },
    end() { state.ended = true; return this; },
  };
}

function makeMemberDb({ row = { id: 'member-1', last_mobile_activity: null }, readError = null, updateError = null } = {}) {
  const updates = [];
  const db = {
    from(table) {
      assert.equal(table, 'member');
      return {
        select(cols) {
          assert.equal(cols, 'id, last_mobile_activity');
          return {
            eq(col, val) {
              assert.equal(col, 'id');
              return {
                maybeSingle: async () => ({
                  data: row && row.id === val ? row : null,
                  error: readError,
                }),
              };
            },
          };
        },
        update(payload) {
          return {
            eq: async (col, val) => {
              updates.push({ col, val, payload });
              if (!updateError && row && row.id === val) {
                row.last_mobile_activity = payload.last_mobile_activity;
              }
              return { error: updateError };
            },
          };
        },
      };
    },
  };
  return { db, updates, row };
}

test('HTTP handler sets CORS/cache headers, handles OPTIONS, and rejects non-POST', async () => {
  const optRes = mockRes();
  await handler({ method: 'OPTIONS', headers: { origin: 'https://app.example.test' } }, optRes);
  assert.equal(optRes.state.statusCode, 200);
  assert.equal(optRes.state.ended, true);
  assert.equal(optRes.state.headers['access-control-allow-origin'], 'https://app.example.test');
  assert.equal(optRes.state.headers['access-control-allow-methods'], 'POST, OPTIONS');
  assert.equal(optRes.state.headers['cache-control'], 'private, no-store, must-revalidate');
  assert.equal(optRes.state.headers['vary'], 'Origin, Authorization, Host');

  const getRes = mockRes();
  await handler({ method: 'GET', headers: {} }, getRes);
  assert.equal(getRes.state.statusCode, 405);
  assert.equal(getRes.state.headers['allow'], 'POST, OPTIONS');
  assert.equal(getRes.state.body.success, false);
});

test('rejects unauthenticated and cookie-only requests with 401', async () => {
  for (const headers of [
    {},
    { cookie: 'iconnect.sid=s%3Avalid-web-cookie.sig' },
    { authorization: 'Basic dXNlcjpwYXNz' },
  ]) {
    const res = mockRes();
    let sessionCalled = false;
    await handler(
      { method: 'POST', headers },
      res,
      { readSession: async () => { sessionCalled = true; return null; } },
    );
    assert.equal(res.state.statusCode, 401);
    assert.equal(res.state.body.code, 'BEARER_AUTH_REQUIRED');
    assert.equal(sessionCalled, false);
  }
});

test('strips cookie header before session lookup and requires authMethod === bearer', async () => {
  let seenCookie = 'not-called';
  const res = mockRes();
  await handler(
    {
      method: 'POST',
      headers: {
        cookie: 'iconnect.sid=s%3Acookie-session.sig',
        authorization: 'Bearer token-123',
      },
    },
    res,
    {
      readSession: async req => {
        seenCookie = req.headers.cookie;
        return { id: 'token-123', data: { userType: 'member', memberId: 'member-1', authMethod: 'cookie' } };
      },
    },
  );
  assert.equal(seenCookie, '');
  assert.equal(res.state.statusCode, 401);
  assert.equal(res.state.body.code, 'AUTHENTICATION_REQUIRED');
});

test('returns non-error no-op for staff-only and masquerading bearer sessions without DB writes', async () => {
  const throwingDb = { from() { throw new Error('must not touch DB'); } };
  for (const sessionData of [
    { userType: 'tenant_user', tenantUserId: 'staff-1', tenantId: 't1', authMethod: 'bearer' },
    { userType: 'member', memberId: 'member-1', tenantId: 't1', isMasquerading: true, authMethod: 'bearer' },
  ]) {
    const result = await recordMobileActivity(
      { headers: { authorization: 'Bearer staff-token' } },
      {
        db: throwingDb,
        readSession: async () => ({ id: 'staff-token', data: sessionData }),
      },
    );
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, {
      success: true,
      recorded: false,
      reason: 'non_member_session',
    });
  }
});

test('records server time (ignoring client body timestamp) and enforces server-side throttle window', async () => {
  let currentMs = Date.parse('2026-12-18T10:00:00.000Z');
  const { db, updates } = makeMemberDb({ row: { id: 'member-1', last_mobile_activity: null } });
  const deps = {
    db,
    readSession: async () => ({
      id: 'member-token',
      data: { userType: 'member', memberId: 'member-1', tenantId: 't1', authMethod: 'bearer' },
    }),
    now: () => new Date(currentMs),
  };

  // First ping records server time (client body timestamp is ignored)
  const res1 = mockRes();
  await handler(
    {
      method: 'POST',
      headers: { authorization: 'Bearer member-token' },
      body: { timestamp: '2020-01-01T00:00:00.000Z' },
    },
    res1,
    deps,
  );
  assert.equal(res1.state.statusCode, 200);
  assert.deepEqual(res1.state.body, {
    success: true,
    recorded: true,
    throttled: false,
    lastMobileActivity: '2026-12-18T10:00:00.000Z',
    throttleWindowSeconds: MOBILE_ACTIVITY_THROTTLE_SECONDS,
  });
  assert.equal(updates.length, 1);

  // Second ping 2 minutes later is throttled without a DB write
  currentMs += 2 * 60 * 1000;
  const res2 = mockRes();
  await handler({ method: 'POST', headers: { authorization: 'Bearer member-token' } }, res2, deps);
  assert.equal(res2.state.statusCode, 200);
  assert.deepEqual(res2.state.body, {
    success: true,
    recorded: false,
    throttled: true,
    lastMobileActivity: '2026-12-18T10:00:00.000Z',
    throttleWindowSeconds: MOBILE_ACTIVITY_THROTTLE_SECONDS,
  });
  assert.equal(updates.length, 1);

  // Third ping 5 minutes after first ping records the new server time
  currentMs += 3 * 60 * 1000;
  const res3 = mockRes();
  await handler({ method: 'POST', headers: { authorization: 'Bearer member-token' } }, res3, deps);
  assert.equal(res3.state.statusCode, 200);
  assert.deepEqual(res3.state.body, {
    success: true,
    recorded: true,
    throttled: false,
    lastMobileActivity: '2026-12-18T10:05:00.000Z',
    throttleWindowSeconds: MOBILE_ACTIVITY_THROTTLE_SECONDS,
  });
  assert.equal(updates.length, 2);
});

test('handles pre-migration missing column and session service unavailability cleanly', async () => {
  const { db } = makeMemberDb({
    readError: { code: '42703', message: 'column member.last_mobile_activity does not exist' },
  });
  const unmigrated = await recordMobileActivity(
    { headers: { authorization: 'Bearer member-token' } },
    {
      db,
      readSession: async () => ({
        id: 'member-token',
        data: { userType: 'member', memberId: 'member-1', tenantId: 't1', authMethod: 'bearer' },
      }),
    },
  );
  assert.equal(unmigrated.status, 200);
  assert.deepEqual(unmigrated.body, {
    success: true,
    recorded: false,
    reason: 'schema_not_ready',
  });

  const unavailable = await recordMobileActivity(
    { headers: { authorization: 'Bearer member-token' } },
    {
      readSession: async () => {
        const err = new Error('Session lookup timed out');
        err.code = 'SESSION_UNAVAILABLE';
        err.status = 503;
        throw err;
      },
    },
  );
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.code, 'SERVICE_UNAVAILABLE');
});

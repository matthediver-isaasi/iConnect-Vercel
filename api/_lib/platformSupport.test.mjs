// Handler rules for workspace support requests, against an in-memory database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPlatformSupport } from './platformSupport.js';
import { apiRequirement, allowedWhilePaused, ALWAYS } from '../../shared/packageApiRules.js';

const A = randomUUID();
const B = randomUUID();

function fakeDb() {
  const tables = {
    platform_support_ticket: [], platform_support_reply: [],
    platform_owner: [{ email: 'team@isaasi.test', is_active: true }, { email: 'gone@isaasi.test', is_active: false }],
    tenant: [{ id: A, name: 'Alpha' }, { id: B, name: 'Beta' }],
  };
  const files = new Set();
  let number = 1000;
  const from = (name) => {
    const rows = tables[name];
    assert.ok(rows, `unexpected table ${name}`);
    const filters = [];
    let action = 'select', payload, options = {}, one = false, window_;
    const run = () => {
      if (action === 'insert') {
        const row = {
          id: randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          ...(name === 'platform_support_ticket' ? { ticket_number: ++number, status: 'open', awaiting_team: true } : {}),
          ...payload,
        };
        rows.push(row);
        return { data: one ? row : [row], error: null };
      }
      let found = rows.filter((row) => filters.every((f) => f(row)));
      if (action === 'update') found.forEach((row) => Object.assign(row, payload));
      const count = found.length;
      if (window_) found = found.slice(window_[0], window_[1] + 1);
      const data = options.head ? null : one ? found[0] || null : found.map((row) => ({ ...row }));
      return { data, count, error: null };
    };
    const query = {
      select(_c, o) { if (o) options = o; return query; },
      insert(value) { action = 'insert'; payload = value; return query; },
      update(value) { action = 'update'; payload = value; return query; },
      eq(k, v) { filters.push((row) => row[k] === v); return query; },
      neq(k, v) { filters.push((row) => row[k] !== v); return query; },
      in(k, v) { filters.push((row) => v.includes(row[k])); return query; },
      order() { return query; },
      limit() { return query; },
      range(a, b) { window_ = [a, b]; return query; },
      single() { one = true; return query; },
      maybeSingle() { one = true; return query; },
      then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject); },
    };
    return query;
  };
  const storage = {
    from: (bucket) => {
      assert.equal(bucket, 'platform-support');
      return {
        createSignedUploadUrl: async (path) => { files.add(path); return { data: { signedUrl: `https://store/${path}` }, error: null }; },
        createSignedUrl: async (path) => (files.has(path)
          ? { data: { signedUrl: `https://store/signed/${path}` }, error: null } : { data: null, error: new Error('missing') }),
      };
    },
  };
  return { from, storage, tables, files };
}

const contexts = {
  alpha: { isAuthenticated: true, tenantUserId: 'u1', tenantId: A },
  beta: { isAuthenticated: true, tenantUserId: 'u2', tenantId: B },
  member: { isAuthenticated: true, memberId: 'm1', roleId: 'admin-role', tenantId: A },
  stale: { isAuthenticated: true, tenantMismatch: true, tenantId: A },
  nobody: { isAuthenticated: false, tenantId: null },
};

function setup({ sendResult = { success: true } } = {}) {
  const db = fakeDb();
  const sent = [];
  const api = createPlatformSupport({
    db,
    getContext: async (req) => contexts[req.as || 'nobody'],
    getTenantUser: async (req) => ({ id: req.as, email: `${req.as}@example.test`, first_name: 'Ada', last_name: req.as }),
    getOwner: async (req) => (req.as === 'owner' ? { email: 'team@isaasi.test', name: 'Team Person' } : null),
    send: async (message) => { sent.push(message); if (sendResult instanceof Error) throw sendResult; return sendResult; },
  });
  const call = async (handler, { as, method = 'GET', query = {}, body } = {}) => {
    const res = {
      statusCode: 200, headers: {},
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; return this; },
      setHeader(k, v) { this.headers[k] = v; },
      end() { return this; },
    };
    await api[handler]({ as, method, query, body, headers: { host: 'dev.iconn.app' } }, res);
    return res;
  };
  const raise = async (as = 'alpha', extra = {}) => (await call('tenantList', {
    as, method: 'POST', body: { type: 'bug', priority: 'high', subject: 'Broken <b>', description: 'It broke', ...extra },
  }));
  return { db, sent, call, raise };
}

test('only /admin users reach the workspace endpoints, only platform owners the platform ones', async () => {
  const { call, raise } = setup();
  const id = (await raise()).body.ticket.id;
  for (const [handler, method] of [['tenantList', 'GET'], ['tenantTicket', 'GET'], ['tenantUpload', 'POST'], ['tenantAttachment', 'GET']]) {
    const options = { method, query: { ticketId: id, index: 0 }, body: { size: 1 } };
    assert.equal((await call(handler, options)).statusCode, 401, handler);
    assert.equal((await call(handler, { ...options, as: 'member' })).statusCode, 403, `${handler} admin-role member`);
    assert.equal((await call(handler, { ...options, as: 'owner' })).statusCode, 401, `${handler} platform session`);
    assert.equal((await call(handler, { ...options, as: 'stale' })).statusCode, 409, handler);
  }
  for (const [handler, method] of [['platformList', 'GET'], ['platformTicket', 'GET'], ['platformTicket', 'PATCH'], ['platformUpload', 'POST'], ['platformAttachment', 'GET']]) {
    for (const as of [undefined, 'alpha', 'member']) {
      assert.equal((await call(handler, { as, method, query: { ticketId: id }, body: { status: 'closed' } })).statusCode, 403, handler);
    }
  }
});

test('a workspace sees and answers only its own requests', async () => {
  const { call, raise, db } = setup();
  const id = (await raise('alpha')).body.ticket.id;
  await raise('beta');
  const list = await call('tenantList', { as: 'alpha' });
  assert.deepEqual(list.body.tickets.map((t) => t.id), [id]);
  assert.equal((await call('tenantTicket', { as: 'beta', query: { ticketId: id } })).statusCode, 404);
  assert.equal((await call('tenantTicket', { as: 'beta', method: 'POST', query: { ticketId: id }, body: { message: 'hi' } })).statusCode, 404);
  assert.equal((await call('tenantAttachment', { as: 'beta', query: { ticketId: id, index: 0 } })).statusCode, 404);
  assert.equal(db.tables.platform_support_reply.length, 0);
  // The tenant comes from the session, never the request.
  const forged = await raise('alpha', { tenant_id: B, status: 'closed' });
  assert.equal(db.tables.platform_support_ticket.find((t) => t.id === forged.body.ticket.id).tenant_id, A);
  assert.equal(forged.body.ticket.status, 'open');
});

test('internal notes and their files never reach the workspace', async () => {
  const { call, raise, sent } = setup();
  const id = (await raise()).body.ticket.id;
  const upload = await call('platformUpload', { as: 'owner', method: 'POST', body: { ticketId: id, fileName: 'secret.txt', size: 5 } });
  sent.length = 0;
  const noted = await call('platformTicket', {
    as: 'owner', method: 'POST', query: { ticketId: id },
    body: { message: 'PRIVATE NOTE', internal: true, attachments: [{ path: upload.body.path, name: 'secret.txt' }] },
  });
  assert.equal(noted.statusCode, 201);
  assert.equal(sent.length, 0);
  const noteId = noted.body.replies[0].id;
  const view = await call('tenantTicket', { as: 'alpha', query: { ticketId: id } });
  assert.deepEqual(view.body.replies, []);
  assert.doesNotMatch(JSON.stringify(view.body), /PRIVATE NOTE|secret\.txt/);
  assert.equal((await call('tenantAttachment', { as: 'alpha', query: { ticketId: id, replyId: noteId, index: 0 } })).statusCode, 404);
  const teamDownload = await call('platformAttachment', { as: 'owner', query: { ticketId: id, replyId: noteId, index: 0 } });
  assert.equal(teamDownload.statusCode, 302);
  await call('platformTicket', { as: 'owner', method: 'PATCH', query: { ticketId: id }, body: { status: 'resolved' } });
  assert.doesNotMatch(sent.map((m) => m.html).join(), /PRIVATE NOTE/);
});

test('attachments must be uploaded into the caller\'s own folder', async () => {
  const { call, raise, db } = setup();
  const mine = (await call('tenantUpload', { as: 'alpha', method: 'POST', body: { fileName: '../a b.png', size: 9 } })).body;
  assert.match(mine.path, new RegExp(`^tenant/${A}/[0-9a-f-]{36}-\\.\\._a_b\\.png$`));
  assert.equal((await call('tenantUpload', { as: 'alpha', method: 'POST', body: { size: 11 * 1024 * 1024 } })).statusCode, 400);
  const ok = await raise('alpha', { attachments: [{ path: mine.path, name: 'a b.png' }] });
  assert.equal(ok.statusCode, 201);
  const down = await call('tenantAttachment', { as: 'alpha', query: { ticketId: ok.body.ticket.id, index: 0 } });
  assert.equal(down.statusCode, 302);
  assert.match(down.headers.Location, /signed/);
  assert.equal((await raise('beta', { attachments: [{ path: mine.path }] })).statusCode, 400);
  assert.equal((await raise('alpha', { attachments: [{ path: `tenant/${A}/${randomUUID()}-never-uploaded` }] })).statusCode, 400);
  db.files.add(`tenant/${A}/../x`);
  assert.equal((await raise('alpha', { attachments: [{ path: `tenant/${A}/../x` }] })).statusCode, 400);
});

test('emails go to active owners or the requester, with links to the right screen', async () => {
  const { call, raise, sent } = setup();
  const id = (await raise()).body.ticket.id;
  assert.deepEqual(sent.map((m) => m.to), ['team@isaasi.test']);
  assert.match(sent[0].html, new RegExp(`https://dev\\.iconn\\.app/platform/admin\\?ticket=${id}`));
  assert.match(sent[0].html, /Broken &lt;b&gt;/);
  sent.length = 0;
  await call('tenantTicket', { as: 'alpha', method: 'POST', query: { ticketId: id }, body: { message: 'More detail' } });
  assert.deepEqual(sent.map((m) => m.to), ['team@isaasi.test']);
  sent.length = 0;
  await call('platformTicket', { as: 'owner', method: 'POST', query: { ticketId: id }, body: { message: 'Try this' } });
  assert.deepEqual(sent.map((m) => m.to), ['alpha@example.test']);
  assert.match(sent[0].html, new RegExp(`https://dev\\.iconn\\.app/admin/support/${id}\\?org=${A}`));
  sent.length = 0;
  await call('platformTicket', { as: 'owner', method: 'PATCH', query: { ticketId: id }, body: { status: 'resolved' } });
  await call('platformTicket', { as: 'owner', method: 'PATCH', query: { ticketId: id }, body: { status: 'resolved' } });
  assert.equal(sent.length, 1, 'resolution is emailed once');
  assert.match(sent[0].subject, /^Resolved: SUP-1001/);
});

test('a failed email does not fail the ticket action', async () => {
  for (const sendResult of [{ success: false, error: 'rejected' }, new Error('network')]) {
    const { call, raise } = setup({ sendResult });
    const created = await raise();
    assert.equal(created.statusCode, 201);
    const reply = await call('platformTicket', { as: 'owner', method: 'POST', query: { ticketId: created.body.ticket.id }, body: { message: 'ok' } });
    assert.equal(reply.statusCode, 201);
  }
});

test('the platform queue shows tenant and requester, filters, and counts those awaiting the team', async () => {
  const { call, raise } = setup();
  const first = (await raise('alpha')).body.ticket.id;
  await raise('beta');
  let queue = (await call('platformList', { as: 'owner' })).body;
  assert.equal(queue.awaiting, 2);
  assert.deepEqual(queue.tickets.map((t) => t.tenant_name).sort(), ['Alpha', 'Beta']);
  assert.ok(queue.tickets.every((t) => t.requester_email));
  assert.equal((await call('platformList', { as: 'owner', query: { tenantId: B } })).body.total, 1);
  await call('platformTicket', { as: 'owner', method: 'PATCH', query: { ticketId: first }, body: { status: 'closed' } });
  queue = (await call('platformList', { as: 'owner', query: { status: 'closed' } })).body;
  assert.deepEqual([queue.total, queue.awaiting], [1, 1]);
});

test('support is never blocked by package or billing state', () => {
  for (const path of ['admin/platform-support', 'admin/platform-support/upload', 'admin/platform-support/x', 'platform/support']) {
    assert.equal(apiRequirement(path), ALWAYS, path);
    assert.equal(allowedWhilePaused(path), true, path);
  }
  assert.equal(allowedWhilePaused('help/ask'), true);
});

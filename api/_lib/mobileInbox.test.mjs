import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import handler from '../mobile/inbox/index.js';
import { __setRoleAccessOverlayForTests } from './roleVisibility.js';

__setRoleAccessOverlayForTests([]);

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '22222222-2222-4222-8222-222222222222';
const ROLE_ID = '33333333-3333-4333-8333-333333333333';
const MEMBER_ID = '44444444-4444-4444-8444-444444444444';
const OTHER_MEMBER_ID = '55555555-5555-4555-8555-555555555555';
const IDENTITY_ID = '66666666-6666-4666-8666-666666666666';
const PROJECT_MSG_ID = '77777777-7777-4777-8777-777777777777';
const FOLDER_ID = '88888888-8888-4888-8888-888888888888';

function createResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function getNested(row, col) {
  if (!col.includes('.')) return row[col];
  const [head, ...rest] = col.split('.');
  return row[head] ? getNested(row[head], rest.join('.')) : undefined;
}

function createFakeDb(tables) {
  let seq = 1;
  return {
    async rpc(name, args) {
      if (name === 'campaign_inbox_unread_summary') {
        const states = new Map(
          (tables.member_inbox_message_state || [])
            .filter((s) => s.tenant_id === args.p_tenant && s.member_id === args.p_member)
            .map((s) => [s.recipient_id, s]),
        );
        const eligible = (tables.campaign_inbox_recipient || [])
          .filter((r) => r.member_id === args.p_member && r.email_campaign?.tenant_id === args.p_tenant)
          .filter((r) => {
            const st = states.get(r.id);
            return !(st?.is_read) && !(st?.is_archived);
          })
          .sort((a, b) => new Date(b.sent_at || 0).getTime() - new Date(a.sent_at || 0).getTime());
        const latest = eligible[0] || null;
        return {
          data: [{
            unread_count: eligible.length,
            latest_recipient_id: latest?.id || null,
            latest_subject: latest ? (latest.inbox_subject ?? latest.email_campaign?.subject ?? '') : null,
            latest_sent_at: latest?.sent_at || null,
          }],
          error: null,
        };
      }
      return { data: null, error: null };
    },
    from(table) {
      const filters = [];
      const orderings = [];
      let limitCount = null;
      let rangeBounds = null;
      let wantsCount = false;
      let headOnly = false;
      let mode = 'select';
      let writePayload = null;

      const matchRows = () => (tables[table] || []).filter((row) => filters.every((fn) => fn(row)));

      const query = {
        select(_cols, opts = {}) {
          if (opts?.count === 'exact') wantsCount = true;
          if (opts?.head) headOnly = true;
          return query;
        },
        eq(col, val) { filters.push((row) => getNested(row, col) === val); return query; },
        in(col, vals) { filters.push((row) => vals.includes(getNested(row, col))); return query; },
        is(col, val) {
          filters.push((row) => (val === null ? (getNested(row, col) === null || getNested(row, col) === undefined) : getNested(row, col) === val));
          return query;
        },
        not(col, op, val) {
          if (op === 'is' && val === null) {
            filters.push((row) => getNested(row, col) !== null && getNested(row, col) !== undefined);
          }
          return query;
        },
        filter(col, op, pattern) {
          if (op === 'imatch') {
            const re = new RegExp(pattern, 'i');
            filters.push((row) => re.test(String(getNested(row, col) ?? '')));
          }
          return query;
        },
        order(col, opts = {}) { orderings.push({ col, ascending: opts.ascending !== false }); return query; },
        limit(n) { limitCount = n; return query; },
        range(from, to) { rangeBounds = [from, to]; return query; },
        insert(payload) { mode = 'insert'; writePayload = payload; return query; },
        update(payload) { mode = 'update'; writePayload = payload; return query; },
        upsert(payload) { mode = 'upsert'; writePayload = payload; return query; },
        delete() { mode = 'delete'; return query; },
        async maybeSingle() {
          const result = await query;
          return { data: result.data?.[0] || null, error: result.error };
        },
        then(resolve, reject) {
          try {
            if (mode === 'insert') {
              const rows = (Array.isArray(writePayload) ? writePayload : [writePayload]).map((r) => ({
                id: r.id || `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
                ...r,
              }));
              tables[table] = tables[table] || [];
              tables[table].push(...rows);
              return resolve({ data: rows, error: null });
            }
            if (mode === 'upsert') {
              const rows = Array.isArray(writePayload) ? writePayload : [writePayload];
              tables[table] = tables[table] || [];
              const out = [];
              for (const r of rows) {
                const idx = tables[table].findIndex((x) => x.member_id === r.member_id && x.recipient_id === r.recipient_id);
                if (idx >= 0) {
                  tables[table][idx] = { ...tables[table][idx], ...r };
                  out.push(tables[table][idx]);
                } else {
                  tables[table].push(r);
                  out.push(r);
                }
              }
              return resolve({ data: out, error: null });
            }
            if (mode === 'update') {
              const matched = matchRows();
              for (const row of matched) Object.assign(row, writePayload);
              if (table === 'project_mention_inbox') {
                // Keep view in sync with base table for tests
                for (const row of matched) {
                  const v = (tables.project_mention_inbox_visible || []).find((x) => x.id === row.id);
                  if (v) Object.assign(v, writePayload);
                }
              }
              return resolve({ data: matched, error: null });
            }
            if (mode === 'delete') {
              const matched = matchRows();
              const ids = new Set(matched.map((r) => r.id));
              tables[table] = (tables[table] || []).filter((r) => !ids.has(r.id));
              return resolve({ data: matched, error: null });
            }

            let list = matchRows();
            const totalCount = list.length;
            if (orderings.length > 0) {
              list = [...list].sort((a, b) => {
                for (const { col, ascending } of orderings) {
                  const av = getNested(a, col) ?? '';
                  const bv = getNested(b, col) ?? '';
                  const cmp = String(av).localeCompare(String(bv));
                  if (cmp !== 0) return ascending ? cmp : -cmp;
                }
                return 0;
              });
            }
            if (rangeBounds) list = list.slice(rangeBounds[0], rangeBounds[1] + 1);
            if (limitCount !== null) list = list.slice(0, limitCount);
            return resolve({
              data: headOnly ? null : list,
              error: null,
              ...(wantsCount ? { count: totalCount } : {}),
            });
          } catch (err) {
            return reject(err);
          }
        },
      };
      return query;
    },
  };
}

function createFixture() {
  const tables = {
    role: [{ id: ROLE_ID, tenant_id: TENANT_ID, excluded_features: [], is_admin: false }],
    tenant_mobile_navigation: [],
    member: [{ id: MEMBER_ID, tenant_id: TENANT_ID, identity_id: IDENTITY_ID }],
    communication_category: [{ id: 'cat-1', tenant_id: TENANT_ID, name: 'Policy Updates' }],
    member_inbox_folder: [{ id: FOLDER_ID, tenant_id: TENANT_ID, member_id: MEMBER_ID, name: 'Saved', created_at: '2026-12-01T10:00:00.000Z' }],
    campaign_inbox_recipient: [
      {
        id: 'rec-1',
        campaign_id: 'camp-1',
        member_id: MEMBER_ID,
        email: 'alice@example.com',
        first_name: 'Alice',
        last_name: 'Green',
        status: 'delivered',
        sent_at: '2026-12-18T10:00:00.000Z',
        inbox_published_at: null,
        inbox_subject: null,
        inbox_html: null,
        email_campaign: {
          id: 'camp-1',
          tenant_id: TENANT_ID,
          name: 'Q4 Policy Digest',
          subject: 'December Policy Briefing',
          from_name: 'GFI Team',
          from_email: 'hello@gfi.example.org',
          sent_at: '2026-12-18T10:00:00.000Z',
          status: 'sent',
          member_group_id: null,
          communication_category_id: 'cat-1',
          deleted_category_name: null,
          preheader: 'Key updates for December',
          html_content: '<p>Hello {{first_name}}, welcome to the December digest.</p>',
          design_json: null,
        },
      },
      {
        id: 'rec-other',
        campaign_id: 'camp-1',
        member_id: OTHER_MEMBER_ID,
        email: 'bob@example.com',
        first_name: 'Bob',
        last_name: 'Other',
        status: 'delivered',
        sent_at: '2026-12-18T11:00:00.000Z',
        email_campaign: { id: 'camp-1', tenant_id: TENANT_ID, subject: 'Not Alice' },
      },
    ],
    member_inbox_message_state: [],
    member_transactional_message: [
      {
        id: 'txn-1',
        tenant_id: TENANT_ID,
        member_id: MEMBER_ID,
        subject: 'Your Event Registration',
        preheader: 'Booking confirmed',
        from_name: 'GFI Events',
        from_email: 'events@gfi.example.org',
        sent_at: '2026-12-18T12:00:00.000Z',
        body_html: '<p>Booking confirmed for Annual Summit.</p>',
        communication_category_id: null,
        deleted_category_name: null,
        label_key: 'event_confirmation',
        is_read: false,
        is_pinned: true,
        is_archived: false,
        is_favourite: false,
        folder_id: null,
        read_at: null,
      },
    ],
    project_mention_inbox: [
      {
        id: PROJECT_MSG_ID,
        tenant_id: TENANT_ID,
        recipient_id: IDENTITY_ID,
        board_id: 'board-1',
        board_name: 'Annual Summit',
        card_id: 'card-1',
        card_title: 'Keynote Deck',
        author_name: 'Sam Staff',
        content: '@Alice please review the keynote slides',
        created_at: '2026-12-18T11:00:00.000Z',
        read_at: null,
        pinned_at: null,
        is_archived: false,
        is_favourite: false,
        folder_id: null,
      },
    ],
    project_mention_inbox_visible: [
      {
        id: PROJECT_MSG_ID,
        tenant_id: TENANT_ID,
        recipient_id: IDENTITY_ID,
        board_id: 'board-1',
        board_name: 'Annual Summit',
        card_id: 'card-1',
        card_title: 'Keynote Deck',
        author_name: 'Sam Staff',
        content: '@Alice please review the keynote slides',
        created_at: '2026-12-18T11:00:00.000Z',
        read_at: null,
        pinned_at: null,
        is_archived: false,
        is_favourite: false,
        folder_id: null,
      },
    ],
  };

  const db = createFakeDb(tables);
  const member = {
    id: MEMBER_ID,
    tenant_id: TENANT_ID,
    role_id: ROLE_ID,
    email: 'alice@example.com',
    member_excluded_features: [],
  };
  const deps = {
    db,
    readSession: async () => ({ id: 'sess-1', data: { tenantId: TENANT_ID, authMethod: 'bearer', memberId: MEMBER_ID } }),
    readMember: async () => member,
    readUser: async () => null,
  };
  return { tables, db, member, deps };
}

test('rejects unsupported HTTP methods with 405', async () => {
  const { deps } = createFixture();
  const res = createResponse();
  await handler({ method: 'PUT', query: {} }, res, deps);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, 'GET, POST, PATCH, DELETE');
});

test('access gates: unauthenticated (401), tenant-user without member (403), communication.inbox RBAC exclusion (403), and Mobile Navigation disabled (403)', async () => {
  const { tables, deps } = createFixture();

  // 401 unauthenticated
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, { ...deps, readSession: async () => null });
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.code, 'AUTHENTICATION_REQUIRED');

  // 403 tenant user without linked member record
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, {
    ...deps,
    readMember: async () => null,
    readUser: async () => ({ id: 'u1', tenant_id: TENANT_ID, email: 'unlinked@example.com' }),
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_INBOX_ACCESS_FORBIDDEN');

  // 200 unified-identity tenant user WITH linked member record in the active tenant
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'unread-count' } }, res, {
    ...deps,
    readSession: async () => ({
      id: 'sess-tu',
      data: { tenantId: TENANT_ID, authMethod: 'bearer', userType: 'tenant_user', tenantUserId: 'u1', identityId: IDENTITY_ID },
    }),
    readMember: async () => null,
    readUser: async () => ({ id: 'u1', _sessionTenantId: TENANT_ID, tenant_id: OTHER_TENANT, identity_id: IDENTITY_ID, email: 'alice@example.com' }),
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.scope.memberId, MEMBER_ID);
  assert.equal(res.body.data.unreadCount, 3);

  // 403 tenant mismatch
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, {
    ...deps,
    readSession: async () => ({ data: { tenantId: OTHER_TENANT, authMethod: 'bearer' } }),
  });
  assert.equal(res.statusCode, 403);

  // 403 communication.inbox RBAC excluded
  tables.role[0].excluded_features = ['communication.inbox'];
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_INBOX_ACCESS_FORBIDDEN');
  tables.role[0].excluded_features = [];

  // 403 Mobile Navigation disabled
  tables.tenant_mobile_navigation.push({
    tenant_id: TENANT_ID,
    items: [{ key: 'inbox', enabled: false, order: 9, label: 'Inbox', section: 'member' }],
  });
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, deps);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'MOBILE_DESTINATION_DISABLED');
  assert.equal(res.body.destination, 'inbox');
});

test('list, unread-count, and search merge campaign, transactional, and project mentions with pinned-first ordering', async () => {
  const { deps } = createFixture();

  // Capabilities
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'capabilities' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.inboxV1, true);
  assert.equal(res.body.data.readOnly, false);

  // Unread summary
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'unread-count' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.unreadCount, 3);
  assert.equal(res.body.data.latestMessageId, 'txn-1');
  assert.equal(res.body.data.latestSource, 'transactional');

  // List default view (pinned transactional first, then project mention, then campaign)
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.items.length, 3);
  assert.deepEqual(res.body.data.items.map((i) => i.key), [
    'transactional:txn-1',
    `project:${PROJECT_MSG_ID}`,
    'campaign:rec-1',
  ]);
  assert.deepEqual(res.body.data.counts, { inbox: 3, unread: 3, pinned: 1, favourites: 0, archived: 0 });
  assert.equal(res.body.data.items[2].label, 'Policy Updates');

  // Body search returns source-qualified matches
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'search', q: 'keynote' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.data.matches, [{ id: PROJECT_MSG_ID, sourceGroup: 'project', key: `project:${PROJECT_MSG_ID}` }]);
});

test('detail renders personalised HTML, respects markRead, and isolates other members', async () => {
  const { deps } = createFixture();

  // Campaign detail with markRead=false does not mark read
  let res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'rec-1', source: 'campaign', markRead: 'false' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.message.isRead, false);
  assert.match(res.body.data.message.html, /Hello Alice/);

  // Campaign detail default auto-marks read
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'rec-1', source: 'campaign' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.message.isRead, true);

  // Other member's message returns 404
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: 'rec-other', source: 'campaign' } }, res, deps);
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'MOBILE_INBOX_NOT_FOUND');

  // Project mention detail auto-marks read
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'detail', id: PROJECT_MSG_ID, source: 'project' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.message.isRead, true);
  assert.equal(res.body.data.message.boardId, 'board-1');
});

test('mixed-source bulk mutations and folder CRUD enforce ownership and update state across all backends', async () => {
  const { deps } = createFixture();

  // Create folder
  let res = createResponse();
  await handler({ method: 'POST', query: { action: 'folder' }, body: { name: 'Board Papers' } }, res, deps);
  assert.equal(res.statusCode, 201);
  const newFolderId = res.body.data.folder.id;
  assert.equal(res.body.data.folder.name, 'Board Papers');

  // Rename folder
  res = createResponse();
  await handler({ method: 'PATCH', query: { id: newFolderId }, body: { name: 'Committee Papers' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.folder.name, 'Committee Papers');

  // Bulk move across all 3 sources into the new folder
  res = createResponse();
  await handler({
    method: 'POST',
    query: {},
    body: {
      action: 'move',
      folderId: newFolderId,
      items: [
        { id: 'rec-1', source: 'campaign' },
        { id: 'txn-1', source: 'transactional' },
        { id: PROJECT_MSG_ID, source: 'project' },
      ],
    },
  }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.updated, 3);

  // List folder view returns all 3 moved messages
  res = createResponse();
  await handler({ method: 'GET', query: { action: 'list', view: 'folder', folderId: newFolderId } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.items.length, 3);

  // Archive single transactional message
  res = createResponse();
  await handler({ method: 'POST', query: {}, body: { action: 'archive', id: 'txn-1', source: 'transactional' } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.unreadCount, 2);

  // Delete folder
  res = createResponse();
  await handler({ method: 'DELETE', query: { id: newFolderId } }, res, deps);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.deleted, true);
});

test('api/mobile/inbox/index.js bundles cleanly for Vercel serverless deployment', async () => {
  const result = await build({
    entryPoints: ['api/mobile/inbox/index.js'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    external: ['@supabase/supabase-js', 'pg', 'nodemailer', 'mailgun.js', 'form-data', 'crypto'],
  });
  assert.ok(result.outputFiles[0].text.length > 0);
});

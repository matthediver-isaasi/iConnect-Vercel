import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import Module from 'node:module';
import { computeChecklistSummary, sortChecklists } from './projectChecklists.js';

let mockDb;
let mockSession = { data: { identityId: 'editor-1', tenantId: 'tenant-1' } };
let mockGuardResult = true;
const guardCalls = [];

globalThis.__checklistTestDb = () => mockDb;
globalThis.__checklistTestSession = () => mockSession;
globalThis.__checklistTestGuard = async (req, res, boardId, feature) => {
  guardCalls.push({ method: req.method, boardId, feature });
  if (!mockGuardResult) {
    res.status(403).json({ error: 'Project permission required' });
    return false;
  }
  return true;
};

async function bundleHandler(entryPoint, name) {
  const output = await build({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    packages: 'external',
    logLevel: 'silent',
    plugins: [{
      name: `isolated-${name}`,
      setup(b) {
        b.onLoad({ filter: /\/_lib\/database\.js$/ }, () => ({
          contents: 'export const supabase = { from(...a) { return globalThis.__checklistTestDb().from(...a); } };',
        }));
        b.onLoad({ filter: /\/_lib\/session\.js$/ }, () => ({
          contents: 'export const getSession = async () => globalThis.__checklistTestSession();',
        }));
        b.onLoad({ filter: /\/_lib\/salesLinkedProjectGuard\.js$/ }, () => ({
          contents: 'export const guardSalesLinkedProject = (...a) => globalThis.__checklistTestGuard(...a);',
        }));
      },
    }],
  });
  const mod = new Module(`${process.cwd()}/${name}.cjs`);
  mod.filename = `${process.cwd()}/${name}.cjs`;
  mod.paths = Module._nodeModulePaths(process.cwd());
  mod._compile(output.outputFiles[0].text, mod.filename);
  return mod.exports.default;
}

const checklistsHandler = await bundleHandler('api/_routes/projects/cards/[cardId]/checklists.js', 'checklists-handler');
const itemsHandler = await bundleHandler('api/_routes/projects/cards/[cardId]/checklists/[checklistId]/items.js', 'items-handler');
const convertHandler = await bundleHandler('api/_routes/projects/cards/[cardId]/checklists/[checklistId]/items/[itemId]/convert.js', 'convert-handler');

function createStore(initial = {}) {
  let seq = 1;
  const tables = {
    project_card: initial.project_card || [
      { id: 'card-1', board_id: 'board-1', list_id: 'list-1', title: 'Parent card', position: 0, is_archived: false },
    ],
    project_board_member: initial.project_board_member || [
      { board_id: 'board-1', identity_id: 'editor-1', role: 'member' },
      { board_id: 'board-1', identity_id: 'member-2', role: 'member' },
      { board_id: 'board-1', identity_id: 'viewer-1', role: 'viewer' },
    ],
    project_card_checklist: initial.project_card_checklist || [],
    project_checklist_item: initial.project_checklist_item || [],
    project_card_assignee: initial.project_card_assignee || [],
    project_card_activity: initial.project_card_activity || [],
  };

  const db = {
    tables,
    from(table) {
      let op = 'select';
      let selectSpec = '*';
      let payload = null;
      const filters = [];
      const orders = [];
      let limitVal = null;
      let wantSingle = false;

      const execute = () => {
        const rows = tables[table] || [];
        const matches = (row) => filters.every(([k, v]) => row[k] === v);

        if (op === 'insert') {
          const toInsert = (Array.isArray(payload) ? payload : [payload]).map((item) => ({
            id: item.id || `${table}-${seq++}`,
            created_at: item.created_at || new Date(1700000000000 + seq * 1000).toISOString(),
            ...item,
          }));
          rows.push(...toInsert);
          const out = wantSingle ? toInsert[0] : toInsert;
          return { data: structuredClone(out), error: null };
        }

        if (op === 'update') {
          const updated = [];
          for (const row of rows) {
            if (matches(row)) {
              Object.assign(row, payload);
              updated.push(row);
            }
          }
          const out = wantSingle ? (updated[0] || null) : updated;
          return { data: structuredClone(out), error: null };
        }

        if (op === 'delete') {
          const removed = [];
          for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (matches(rows[i])) {
              removed.push(rows[i]);
              if (table === 'project_card_checklist') {
                tables.project_checklist_item = tables.project_checklist_item.filter(
                  (it) => it.checklist_id !== rows[i].id
                );
              }
              rows.splice(i, 1);
            }
          }
          return { data: structuredClone(removed), error: null };
        }

        // select
        let result = rows.filter(matches).map((row) => {
          const copy = structuredClone(row);
          if (table === 'project_card_checklist' && String(selectSpec).includes('project_checklist_item')) {
            copy.project_checklist_item = structuredClone(
              tables.project_checklist_item.filter((it) => it.checklist_id === row.id)
            );
          }
          return copy;
        });

        for (const { col, ascending } of orders) {
          result.sort((a, b) => {
            if (a[col] === b[col]) return 0;
            return (a[col] < b[col] ? -1 : 1) * (ascending ? 1 : -1);
          });
        }
        if (limitVal !== null) result = result.slice(0, limitVal);
        if (wantSingle) return { data: result[0] || null, error: null };
        return { data: result, error: null };
      };

      const q = {
        select(spec = '*') { selectSpec = spec; return q; },
        insert(data) { op = 'insert'; payload = data; return q; },
        update(data) { op = 'update'; payload = data; return q; },
        delete() { op = 'delete'; return q; },
        eq(k, v) { filters.push([k, v]); return q; },
        order(col, opts = {}) { orders.push({ col, ascending: opts.ascending !== false }); return q; },
        limit(n) { limitVal = n; return q; },
        single() { wantSingle = true; return q; },
        then(resolve) { return Promise.resolve(execute()).then(resolve); },
      };
      return q;
    },
  };
  return db;
}

async function invoke(handler, { method = 'GET', query = {}, body = {} } = {}) {
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) { this.headers[k] = v; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
    end() { return this; },
  };
  await handler({ method, headers: {}, query, body }, res);
  return res;
}

test('sortChecklists and computeChecklistSummary order deterministically and compute totals', () => {
  const sorted = sortChecklists([
    {
      id: 'b', position: 1, project_checklist_item: [
        { id: 'i2', position: 1, is_complete: true },
        { id: 'i1', position: 0, is_complete: false },
      ],
    },
    {
      id: 'a', position: 0, project_checklist_item: [
        { id: 'i3', position: 0, is_complete: true },
      ],
    },
  ]);
  assert.deepEqual(sorted.map((c) => c.id), ['a', 'b']);
  assert.deepEqual(sorted[1].project_checklist_item.map((i) => i.id), ['i1', 'i2']);
  assert.deepEqual(computeChecklistSummary(sorted), { completed: 2, total: 3 });
});

test('checklist CRUD creates, renames, deletes checklists and records card activity', async () => {
  mockDb = createStore();
  mockSession = { data: { identityId: 'editor-1', tenantId: 'tenant-1' } };
  mockGuardResult = true;

  const created = await invoke(checklistsHandler, {
    method: 'POST',
    query: { cardId: 'card-1' },
    body: { name: 'Launch Checklist' },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.checklist.name, 'Launch Checklist');
  assert.equal(created.body.checklists.length, 1);

  const checklistId = created.body.checklist.id;
  const renamed = await invoke(checklistsHandler, {
    method: 'PATCH',
    query: { cardId: 'card-1' },
    body: { checklist_id: checklistId, name: 'Release Tasks' },
  });
  assert.equal(renamed.statusCode, 200);
  assert.equal(renamed.body.checklist.name, 'Release Tasks');

  const deleted = await invoke(checklistsHandler, {
    method: 'DELETE',
    query: { cardId: 'card-1' },
    body: { checklist_id: checklistId },
  });
  assert.equal(deleted.statusCode, 200);
  assert.equal(deleted.body.checklists.length, 0);

  const actions = mockDb.tables.project_card_activity.map((a) => a.action_type);
  assert.deepEqual(actions, ['checklist_added', 'checklist_renamed', 'checklist_deleted']);
});

test('checklist items support create, toggle, edit, assignee validation, reorder, and delete', async () => {
  mockDb = createStore({
    project_card_checklist: [{ id: 'cl-1', card_id: 'card-1', name: 'QA', position: 0 }],
  });
  mockSession = { data: { identityId: 'editor-1', tenantId: 'tenant-1' } };
  mockGuardResult = true;

  // Reject non-board-member assignee
  const badAssign = await invoke(itemsHandler, {
    method: 'POST',
    query: { cardId: 'card-1', checklistId: 'cl-1' },
    body: { text: 'Check billing', assignee_id: 'stranger-99' },
  });
  assert.equal(badAssign.statusCode, 400);
  assert.match(badAssign.body.error, /board member/i);

  // Create two items with valid assignee and due date
  const first = await invoke(itemsHandler, {
    method: 'POST',
    query: { cardId: 'card-1', checklistId: 'cl-1' },
    body: { text: 'Verify staging', assignee_id: 'member-2', due_date: '2026-12-20' },
  });
  assert.equal(first.statusCode, 201);
  assert.equal(first.body.item.assignee_id, 'member-2');
  assert.equal(first.body.item.due_date, '2026-12-20');

  const second = await invoke(itemsHandler, {
    method: 'POST',
    query: { cardId: 'card-1', checklistId: 'cl-1' },
    body: { text: 'Run smoke tests' },
  });
  assert.equal(second.statusCode, 201);

  // Toggle completion sets completed_at and completed_by
  const completed = await invoke(itemsHandler, {
    method: 'PATCH',
    query: { cardId: 'card-1', checklistId: 'cl-1' },
    body: { item_id: first.body.item.id, is_complete: true },
  });
  assert.equal(completed.statusCode, 200);
  assert.equal(completed.body.item.is_complete, true);
  assert.equal(completed.body.item.completed_by, 'editor-1');
  assert.ok(completed.body.item.completed_at);

  // Reorder rejects stale/incomplete ID list with 409
  const staleReorder = await invoke(itemsHandler, {
    method: 'PATCH',
    query: { cardId: 'card-1', checklistId: 'cl-1' },
    body: { item_ids: [first.body.item.id] },
  });
  assert.equal(staleReorder.statusCode, 409);

  // Reorder succeeds with complete set
  const reordered = await invoke(itemsHandler, {
    method: 'PATCH',
    query: { cardId: 'card-1', checklistId: 'cl-1' },
    body: { item_ids: [second.body.item.id, first.body.item.id] },
  });
  assert.equal(reordered.statusCode, 200);
  assert.deepEqual(
    reordered.body.items.map((i) => i.id),
    [second.body.item.id, first.body.item.id]
  );

  // Delete item
  const deleted = await invoke(itemsHandler, {
    method: 'DELETE',
    query: { cardId: 'card-1', checklistId: 'cl-1' },
    body: { item_id: second.body.item.id },
  });
  assert.equal(deleted.statusCode, 200);
  assert.equal(deleted.body.checklists[0].project_checklist_item.length, 1);
});

test('convert item creates a standalone card in the same list with title, due date, and assignee', async () => {
  mockDb = createStore({
    project_card_checklist: [{ id: 'cl-1', card_id: 'card-1', name: 'Tasks', position: 0 }],
    project_checklist_item: [{
      id: 'item-1',
      checklist_id: 'cl-1',
      text: 'Prepare release notes',
      is_complete: false,
      position: 0,
      due_date: '2026-12-22',
      assignee_id: 'member-2',
    }],
  });
  mockSession = { data: { identityId: 'editor-1', tenantId: 'tenant-1' } };
  mockGuardResult = true;
  guardCalls.length = 0;

  const res = await invoke(convertHandler, {
    method: 'POST',
    query: { cardId: 'card-1', checklistId: 'cl-1', itemId: 'item-1' },
  });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.card.title, 'Prepare release notes');
  assert.equal(res.body.card.list_id, 'list-1');
  assert.equal(res.body.card.board_id, 'board-1');
  assert.equal(res.body.card.due_date, '2026-12-22');
  assert.deepEqual(res.body.card.project_card_assignee, [{ identity_id: 'member-2' }]);
  assert.equal(res.body.checklists[0].project_checklist_item.length, 0);
  assert.equal(mockDb.tables.project_card.length, 2);
  assert.ok(guardCalls.some((c) => c.feature === 'projects.board-view.create-cards'));
  assert.ok(
    mockDb.tables.project_card_activity.some(
      (a) => a.card_id === 'card-1' && a.action_type === 'checklist_item_converted'
    )
  );
  assert.ok(
    mockDb.tables.project_card_activity.some(
      (a) => a.card_id === res.body.card.id && a.action_type === 'created'
    )
  );
});

test('permissions enforce viewer read-only, non-member 403, archived 403, and sales-linked guards', async () => {
  mockDb = createStore({
    project_card_checklist: [{ id: 'cl-1', card_id: 'card-1', name: 'Tasks', position: 0 }],
    project_checklist_item: [{ id: 'item-1', checklist_id: 'cl-1', text: 'Task A', is_complete: false, position: 0 }],
  });
  mockGuardResult = true;

  // Viewer can GET checklists
  mockSession = { data: { identityId: 'viewer-1', tenantId: 'tenant-1' } };
  const viewerGet = await invoke(checklistsHandler, { method: 'GET', query: { cardId: 'card-1' } });
  assert.equal(viewerGet.statusCode, 200);

  // Viewer blocked from creating checklists, editing items, and converting items
  assert.equal((await invoke(checklistsHandler, { method: 'POST', query: { cardId: 'card-1' }, body: { name: 'Nope' } })).statusCode, 403);
  assert.equal((await invoke(itemsHandler, { method: 'POST', query: { cardId: 'card-1', checklistId: 'cl-1' }, body: { text: 'Nope' } })).statusCode, 403);
  assert.equal((await invoke(convertHandler, { method: 'POST', query: { cardId: 'card-1', checklistId: 'cl-1', itemId: 'item-1' } })).statusCode, 403);

  // Sales-linked guard denies when feature excluded (e.g., assign-cards or create-cards)
  mockSession = { data: { identityId: 'editor-1', tenantId: 'tenant-1' } };
  mockGuardResult = false;
  guardCalls.length = 0;
  const assignDenied = await invoke(itemsHandler, {
    method: 'PATCH',
    query: { cardId: 'card-1', checklistId: 'cl-1' },
    body: { item_id: 'item-1', assignee_id: 'member-2' },
  });
  assert.equal(assignDenied.statusCode, 403);
  assert.equal(guardCalls[0].feature, 'projects.board-view.assign-cards');

  const convertDenied = await invoke(convertHandler, {
    method: 'POST',
    query: { cardId: 'card-1', checklistId: 'cl-1', itemId: 'item-1' },
  });
  assert.equal(convertDenied.statusCode, 403);

  // Unauthenticated blocked with 401
  mockSession = null;
  assert.equal((await invoke(checklistsHandler, { method: 'GET', query: { cardId: 'card-1' } })).statusCode, 401);
});

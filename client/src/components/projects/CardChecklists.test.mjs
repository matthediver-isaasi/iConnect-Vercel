import test, { after } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import { unlink } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://fixture.invalid" });
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document,
  HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
  HTMLInputElement: dom.window.HTMLInputElement, CustomEvent: dom.window.CustomEvent,
  NodeFilter: dom.window.NodeFilter, KeyboardEvent: dom.window.KeyboardEvent,
  Event: dom.window.Event, MouseEvent: dom.window.MouseEvent, MutationObserver: dom.window.MutationObserver,
  getComputedStyle: dom.window.getComputedStyle, IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true, writable: true });
dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} });
dom.window.HTMLElement.prototype.getClientRects = () => [{ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }];

const React = (await import("react")).default;
globalThis.React = React;
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, useQuery } = await import("@tanstack/react-query");

const bundlePath = path.resolve(`client/src/components/projects/.card-checklists-fixture-${process.pid}.mjs`);
await build({
  stdin: {
    contents: `export { default as CardChecklists } from "@/components/projects/CardChecklists";
      export { default as Summary } from "@/components/projects/ProjectCardTileSummary";`,
    resolveDir: path.resolve("client/src"),
    loader: "jsx",
  },
  outfile: bundlePath,
  bundle: true, format: "esm", platform: "node", packages: "external", jsx: "transform",
  alias: { "@": path.resolve("client/src") },
  define: { "import.meta.env": "{}" },
  logLevel: "silent",
  plugins: [{
    name: "checklist-test-fixtures",
    setup(builder) {
      builder.onResolve({ filter: /^sonner$/ }, () => ({ path: "sonner", namespace: "toast-fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "toast-fixture" }, () => ({
        contents: `export const toast = {
          error: (...args) => globalThis.__checklistToasts?.errors.push(args),
          success: (...args) => globalThis.__checklistToasts?.successes.push(args),
        };`,
      }));
      builder.onResolve({ filter: /^@hello-pangea\/dnd$/ }, () => ({ path: "dnd", namespace: "dnd-fixture" }));
      builder.onLoad({ filter: /.*/, namespace: "dnd-fixture" }, () => ({
        loader: "jsx",
        contents: `
          export const DragDropContext = ({ children }) => <div>{children}</div>;
          export const Droppable = ({ children }) => children({ innerRef: () => {}, droppableProps: {}, placeholder: null }, {});
          export const Draggable = ({ children }) => children({ innerRef: () => {}, draggableProps: {}, dragHandleProps: {} }, { isDragging: false });
        `,
      }));
    },
  }],
});

const { CardChecklists, Summary } = await import(pathToFileURL(bundlePath).href);
const originalFetch = globalThis.fetch;

after(async () => {
  globalThis.fetch = originalFetch;
  dom.window.close();
  await unlink(bundlePath);
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
}

async function click(container, selector) {
  const el = container.querySelector(selector);
  assert.ok(el, `Expected element: ${selector}`);
  await act(async () => el.click());
  await settle();
}

async function type(container, selector, value) {
  const input = container.querySelector(selector);
  assert.ok(input, `Expected input: ${selector}`);
  const proto = dom.window.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value").set.call(input, value);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
}

async function mount({ canEdit = true, canAssign = canEdit, canCreateCards = canEdit, initialChecklists = [] } = {}) {
  globalThis.__checklistToasts = { errors: [], successes: [] };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } },
  });

  let checklists = structuredClone(initialChecklists);
  let nextId = 1;
  const calls = [];
  const baseCard = {
    id: "card-1", board_id: "board-1", list_id: "list-1", title: "Release prep",
    project_card_checklist: checklists,
    checklist_summary: {
      completed: checklists.flatMap((c) => c.project_checklist_item || []).filter((i) => i.is_complete).length,
      total: checklists.flatMap((c) => c.project_checklist_item || []).length,
    },
  };

  client.setQueryData(["card-detail", "card-1"], { card: structuredClone(baseCard) });
  client.setQueryData(["project-board", "board-1"], { cards: [structuredClone(baseCard)] });

  globalThis.fetch = async (url, options = {}) => {
    const method = options.method || "GET";
    const body = typeof options.body === "string" ? JSON.parse(options.body) : null;
    calls.push({ url, method, body });

    if (url === "/api/projects/cards/card-1/checklists" && method === "POST") {
      const created = { id: `cl-${nextId++}`, card_id: "card-1", name: body.name, position: checklists.length, project_checklist_item: [] };
      checklists = [...checklists, created];
      return { ok: true, status: 201, json: async () => ({ checklist: created, checklists: structuredClone(checklists) }) };
    }
    if (url === "/api/projects/cards/card-1/checklists" && method === "PATCH") {
      checklists = checklists.map((c) => c.id === body.checklist_id ? { ...c, name: body.name } : c);
      return { ok: true, status: 200, json: async () => ({ checklist: checklists.find((c) => c.id === body.checklist_id), checklists: structuredClone(checklists) }) };
    }
    if (url === "/api/projects/cards/card-1/checklists" && method === "DELETE") {
      checklists = checklists.filter((c) => c.id !== body.checklist_id);
      return { ok: true, status: 200, json: async () => ({ success: true, checklists: structuredClone(checklists) }) };
    }
    const itemsMatch = url.match(/^\/api\/projects\/cards\/card-1\/checklists\/([^/]+)\/items$/);
    if (itemsMatch) {
      const clId = itemsMatch[1];
      if (method === "POST") {
        const item = {
          id: `item-${nextId++}`, checklist_id: clId, text: body.text,
          is_complete: false, position: 0, due_date: body.due_date || null, assignee_id: body.assignee_id || null,
        };
        checklists = checklists.map((c) => c.id === clId
          ? { ...c, project_checklist_item: [...(c.project_checklist_item || []), item] }
          : c);
        return { ok: true, status: 201, json: async () => ({ item, checklists: structuredClone(checklists) }) };
      }
      if (method === "PATCH") {
        checklists = checklists.map((c) => c.id === clId
          ? {
              ...c,
              project_checklist_item: (c.project_checklist_item || []).map((it) =>
                it.id === body.item_id ? { ...it, ...body } : it
              ),
            }
          : c);
        return { ok: true, status: 200, json: async () => ({ checklists: structuredClone(checklists) }) };
      }
      if (method === "DELETE") {
        checklists = checklists.map((c) => c.id === clId
          ? { ...c, project_checklist_item: (c.project_checklist_item || []).filter((it) => it.id !== body.item_id) }
          : c);
        return { ok: true, status: 200, json: async () => ({ success: true, checklists: structuredClone(checklists) }) };
      }
    }
    const convertMatch = url.match(/^\/api\/projects\/cards\/card-1\/checklists\/([^/]+)\/items\/([^/]+)\/convert$/);
    if (convertMatch && method === "POST") {
      const [, clId, itemId] = convertMatch;
      const cl = checklists.find((c) => c.id === clId);
      const item = cl?.project_checklist_item.find((it) => it.id === itemId);
      checklists = checklists.map((c) => c.id === clId
        ? { ...c, project_checklist_item: c.project_checklist_item.filter((it) => it.id !== itemId) }
        : c);
      const newCard = {
        id: `card-converted-${nextId++}`, board_id: "board-1", list_id: "list-1",
        title: item.text, due_date: item.due_date,
        project_card_assignee: item.assignee_id ? [{ identity_id: item.assignee_id }] : [],
        checklist_summary: { completed: 0, total: 0 },
      };
      return { ok: true, status: 201, json: async () => ({ card: newCard, checklists: structuredClone(checklists) }) };
    }
    if (url === "/api/projects/cards/card-1" && method === "GET") {
      return { ok: true, status: 200, json: async () => ({ card: { ...baseCard, project_card_checklist: structuredClone(checklists) } }) };
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  const members = [
    { identity_id: "member-a", first_name: "Maya", last_name: "Stone" },
    { identity_id: "member-b", first_name: "Liam", last_name: "Cole" },
  ];

  function Harness() {
    const detail = useQuery({ queryKey: ["card-detail", "card-1"], enabled: false });
    const board = useQuery({ queryKey: ["project-board", "board-1"], enabled: false });
    const tileCard = board.data?.cards?.[0] || baseCard;
    return React.createElement(
      React.Fragment,
      null,
      React.createElement("div", { "data-testid": "board-tile-wrapper" }, React.createElement(Summary, { card: tileCard })),
      React.createElement(CardChecklists, {
        cardId: "card-1",
        boardId: "board-1",
        checklists: detail.data?.card?.project_card_checklist || [],
        members,
        canEdit,
        canAssign,
        canCreateCards,
      })
    );
  }

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(QueryClientProvider, { client }, React.createElement(Harness)));
  });
  await settle();

  return {
    container,
    client,
    calls,
    close: async () => {
      await act(async () => root.unmount());
      client.clear();
      container.remove();
    },
  };
}

test("editors can add, rename, populate with assignee/due date, toggle progress, hide completed, convert to card, and delete checklists", async () => {
  const app = await mount();
  try {
    // Add checklist
    await click(app.container, '[data-testid="button-add-checklist"]');
    await type(app.container, '[data-testid="input-new-checklist-name"]', "Launch steps");
    await click(app.container, '[data-testid="button-create-checklist"]');
    assert.match(app.container.textContent, /Launch steps/);

    // Rename checklist inline
    await click(app.container, '[data-testid="button-rename-checklist-cl-1"]');
    await type(app.container, '[data-testid="input-checklist-name-cl-1"]', "Go-live tasks");
    await click(app.container, '[data-testid="button-save-checklist-name-cl-1"]');
    assert.match(app.container.textContent, /Go-live tasks/);

    // Add item with assignee and due date via Trello composer
    await type(app.container, '[data-testid="input-new-item-cl-1"]', "Configure DNS");
    await click(app.container, '[data-testid="button-new-item-assign-cl-1"]');
    const mayaBtn = [...app.container.querySelectorAll('[data-testid="new-item-assign-picker-cl-1"] button')]
      .find((btn) => btn.textContent.includes("Maya Stone"));
    await act(async () => mayaBtn.click());
    await settle();
    await click(app.container, '[data-testid="button-new-item-due-cl-1"]');
    await type(app.container, '[data-testid="input-new-item-due-cl-1"]', "2026-12-28");
    await click(app.container, '[data-testid="button-submit-new-item-cl-1"]');

    assert.match(app.container.textContent, /Configure DNS/);
    assert.match(app.container.querySelector('[data-testid="checklist-item-assignee-badge-item-2"]').textContent, /Maya Stone/);
    assert.equal(app.container.querySelector('[data-testid="tile-checklist-badge"]').textContent, "0/1");

    // Add second item
    await type(app.container, '[data-testid="input-new-item-cl-1"]', "Announce launch");
    await click(app.container, '[data-testid="button-submit-new-item-cl-1"]');
    assert.equal(app.container.querySelector('[data-testid="tile-checklist-badge"]').textContent, "0/2");

    // Toggle first item complete -> 50% progress, tile badge updates to 1/2
    await click(app.container, '[data-testid="checklist-item-checkbox-item-2"]');
    assert.equal(app.container.querySelector('[data-testid="checklist-progress-text-cl-1"]').textContent, "50%");
    assert.equal(app.container.querySelector('[data-testid="tile-checklist-badge"]').textContent, "1/2");

    // Hide completed items hides item-2 while keeping item-3 visible
    await click(app.container, '[data-testid="button-toggle-hide-completed-cl-1"]');
    assert.equal(app.container.querySelector('[data-testid="checklist-item-item-2"]'), null);
    assert.ok(app.container.querySelector('[data-testid="checklist-item-item-3"]'));
    await click(app.container, '[data-testid="button-toggle-hide-completed-cl-1"]');
    assert.ok(app.container.querySelector('[data-testid="checklist-item-item-2"]'));

    // Convert second item to standalone card -> board cache gains new card, remaining 1/1 turns green!
    await click(app.container, '[data-testid="button-item-convert-item-3"]');
    const boardCards = app.client.getQueryData(["project-board", "board-1"]).cards;
    assert.equal(boardCards.length, 2);
    assert.equal(boardCards[1].title, "Announce launch");
    assert.equal(app.container.querySelector('[data-testid="checklist-progress-text-cl-1"]').textContent, "100%");
    const tileBadge = app.container.querySelector('[data-testid="tile-checklist-badge"]');
    assert.equal(tileBadge.textContent, "1/1");
    assert.ok(tileBadge.classList.contains("bg-[#5a7f23]"));

    // Delete checklist with confirmation dialog
    await click(app.container, '[data-testid="button-delete-checklist-cl-1"]');
    const confirmDialog = document.querySelector('[data-testid="checklist-delete-confirmation"]');
    assert.ok(confirmDialog);
    await click(document, '[data-testid="button-confirm-delete-checklist"]');
    assert.equal(app.container.querySelector('[data-testid="checklist-cl-1"]'), null);
    assert.equal(app.container.querySelector('[data-testid="tile-checklist-badge"]'), null);
  } finally {
    await app.close();
  }
});

test("board viewers see checklists in read-only mode with all edit, assign, and convert controls hidden or disabled", async () => {
  const app = await mount({
    canEdit: false,
    canAssign: false,
    canCreateCards: false,
    initialChecklists: [{
      id: "cl-ro",
      card_id: "card-1",
      name: "Read-only Checklist",
      position: 0,
      project_checklist_item: [
        { id: "it-1", checklist_id: "cl-ro", text: "Done task", is_complete: true, position: 0, assignee_id: "member-a", due_date: "2026-12-20" },
        { id: "it-2", checklist_id: "cl-ro", text: "Open task", is_complete: false, position: 1 },
      ],
    }],
  });
  try {
    assert.match(app.container.textContent, /Read-only Checklist/);
    assert.equal(app.container.querySelector('[data-testid="checklist-progress-text-cl-ro"]').textContent, "50%");
    assert.equal(app.container.querySelector('[data-testid="button-add-checklist"]'), null);
    assert.equal(app.container.querySelector('[data-testid="button-rename-checklist-cl-ro"]'), null);
    assert.equal(app.container.querySelector('[data-testid="button-delete-checklist-cl-ro"]'), null);
    assert.equal(app.container.querySelector('[data-testid="button-open-add-item-cl-ro"]'), null);
    assert.equal(app.container.querySelector('[data-testid="button-item-assign-it-2"]'), null);
    assert.equal(app.container.querySelector('[data-testid="button-item-due-it-2"]'), null);
    assert.equal(app.container.querySelector('[data-testid="button-item-convert-it-2"]'), null);
    assert.equal(app.container.querySelector('[data-testid="button-item-delete-it-2"]'), null);
    assert.equal(app.container.querySelector('[data-testid="checklist-item-checkbox-it-2"]').disabled, true);

    // Viewers can still toggle hide completed locally for readability
    await click(app.container, '[data-testid="button-toggle-hide-completed-cl-ro"]');
    assert.equal(app.container.querySelector('[data-testid="checklist-item-it-1"]'), null);
    assert.ok(app.container.querySelector('[data-testid="checklist-item-it-2"]'));
  } finally {
    await app.close();
  }
});

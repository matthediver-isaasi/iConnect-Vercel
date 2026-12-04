import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ASSIGNED_TO_ME, UNASSIGNED, emptyBoardFilters, filterBoardCards,
  filteredInsertionPosition, groupBoardCards, normalizeSearchDocuments, completedCardSections, sectionInsertionPosition,
} from "./projectBoardFilters.mjs";

const card = (id, position, patch = {}) => ({
  id, position, list_id: "work", title: id, description: "",
  project_card_label: [], project_card_assignee: [], ...patch,
});
const cards = [
  card("a", 0, { title: "Membership [review]", project_card_label: [{ label_id: "red" }], project_card_assignee: [{ identity_id: "me" }, { identity_id: "other" }] }),
  card("b", 1, { description: "Renewal summary", project_card_label: [{ label_id: "blue" }], is_complete: true }),
  card("c", 2, { project_card_label: [{ label_id: "red" }], project_card_assignee: [{ identity_id: "other" }] }),
  card("d", 3),
];
const ids = items => items.map(item => item.id);
const filter = (patch, documents) => filterBoardCards(cards, { ...emptyBoardFilters(), ...patch }, "me", documents);

test("defaults preserve all cards and combinations are OR within / AND across types", () => {
  assert.deepEqual(ids(filter({})), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(filter({ labels: ["red", "blue"] })), ["a", "b", "c"]);
  assert.deepEqual(ids(filter({ assignees: [ASSIGNED_TO_ME] })), ["a"]);
  assert.deepEqual(ids(filter({ assignees: [UNASSIGNED] })), ["b", "d"]);
  assert.deepEqual(ids(filter({ assignees: [ASSIGNED_TO_ME, UNASSIGNED] })), ["a", "b", "d"]);
  assert.deepEqual(ids(filter({ assignees: ["other"] })), ["a", "c"]);
  assert.deepEqual(ids(filter({ labels: ["red", "blue"], assignees: [ASSIGNED_TO_ME, UNASSIGNED], hideCompleted: true, keyword: "review" })), ["a"]);
  assert.deepEqual(filterBoardCards(cards, { ...emptyBoardFilters(), assignees: [ASSIGNED_TO_ME] }, undefined), []);
});

test("literal, case-insensitive partial search includes description, comments and activity", () => {
  const documents = normalizeSearchDocuments([
    { cardId: "c", text: "Comment: Invoice adjustment requested" },
    { cardId: "d", text: "Activity: Received sponsor confirmation" },
  ]);
  assert.deepEqual(ids(filter({ keyword: "  [REVIEW] " }, documents)), ["a"]);
  assert.deepEqual(ids(filter({ keyword: "ewal sum" }, documents)), ["b"]);
  assert.deepEqual(ids(filter({ keyword: "VOICE ADJ" }, documents)), ["c"]);
  assert.deepEqual(ids(filter({ keyword: "sponsor" }, documents)), ["d"]);
  assert.deepEqual(ids(filter({ keyword: ".*" }, documents)), []);
  const changed = { ...cards[2], title: "Fresh client title" };
  assert.deepEqual(ids(filterBoardCards([changed], { ...emptyBoardFilters(), keyword: "fresh" }, "me", documents)), ["c"]);
});

test("filters and grouping never mutate cards or nested assignments", () => {
  const original = JSON.stringify(cards);
  filter({ hideCompleted: true, labels: ["red"] });
  assert.deepEqual(ids(groupBoardCards([...cards].reverse()).get("work")), ["a", "b", "c", "d"]);
  assert.equal(JSON.stringify(cards), original);
});

test("filtered insertion preserves leading, middle and trailing hidden cards", () => {
  const full = ["h0", "v1", "h2", "v3", "h4"].map((id, i) => card(id, i));
  const visible = full.filter(item => item.id.startsWith("v"));
  assert.equal(filteredInsertionPosition(full, visible, "external", 0), 1);
  assert.equal(filteredInsertionPosition(full, visible, "external", 1), 3);
  assert.equal(filteredInsertionPosition(full, visible, "external", 2), 4);
  assert.equal(filteredInsertionPosition(full, [], "external", 0), 5);
  assert.equal(filteredInsertionPosition([], [], "external", 0), 0);
  assert.equal(filteredInsertionPosition(full, visible, "v1", 1), 3);
  assert.equal(filteredInsertionPosition(full, visible, "v3", 0), 1);
  const position = filteredInsertionPosition(full, visible, "v1", 1);
  const moved = full.filter(item => item.id !== "v1");
  moved.splice(position, 0, full[1]);
  assert.deepEqual(ids(moved), ["h0", "h2", "v3", "v1", "h4"]);
  assert.deepEqual(ids(moved.filter(item => item.id.startsWith("h"))), ["h0", "h2", "h4"]);
  assert.equal(filteredInsertionPosition(cards, cards, "a", 2), 2);
});

test("completed sections preserve per-section saved order without mutating the source", () => {
  const input = [card("c", 2), card("done1", 1, { is_complete: true }), card("a", 0),
    card("done2", 3, { is_complete: true })];
  const original = JSON.stringify(input);
  const collapsed = completedCardSections(input);
  assert.deepEqual(ids(collapsed.open), ["a", "c"]);
  assert.deepEqual(ids(collapsed.completed), ["done1", "done2"]);
  assert.deepEqual(ids(collapsed.rendered), ["a", "c"]);
  assert.deepEqual(ids(completedCardSections(input, true).rendered), ["a", "c", "done1", "done2"]);
  assert.deepEqual(completedCardSections([]), { open: [], completed: [], rendered: [] });
  assert.equal(completedCardSections(input.filter(c => c.is_complete)).rendered.length, 0);
  assert.equal(JSON.stringify(input), original);
});

test("matching completed counts follow combined labels, assignees, keyword and Hide completed", () => {
  const all = [
    ...cards,
    card("done", 4, { is_complete: true, title: "Renewal", project_card_label: [{ label_id: "blue" }],
      project_card_assignee: [{ identity_id: "me" }] }),
  ];
  const matching = patch => completedCardSections(filterBoardCards(all,
    { ...emptyBoardFilters(), ...patch }, "me")).completed;
  assert.equal(matching({}).length, 2);
  assert.equal(matching({ labels: ["blue"], assignees: [ASSIGNED_TO_ME], keyword: "renewal" }).length, 1);
  assert.equal(matching({ labels: ["red"] }).length, 0);
  assert.equal(matching({ hideCompleted: true }).length, 0);
  assert.equal(all.length, 5);
});

test("grouped drops use section-relative anchors, not grouped indices as saved positions", () => {
  const full = [
    card("done1", 0, { is_complete: true }), card("a", 1),
    card("done2", 2, { is_complete: true }), card("b", 3),
    card("hidden", 4), card("done3", 5, { is_complete: true }),
  ];
  const visible = full.filter(c => c.id !== "hidden");
  const rendered = completedCardSections(visible, true).rendered;
  const movedOpen = card("external", 0), movedDone = { ...movedOpen, is_complete: true };
  const position = (moved, index, view = rendered) => sectionInsertionPosition(full, view, moved, index);
  assert.deepEqual(ids(rendered), ["a", "b", "done1", "done2", "done3"]);
  assert.equal(position(movedOpen, 0), 1);
  assert.equal(position(movedOpen, 1), 3);
  assert.equal(position(movedOpen, 2), 4);
  assert.equal(position(movedOpen, 5), 4); // no implicit completion
  assert.equal(position(movedDone, 0), 0); // no implicit reopening
  assert.equal(position(movedDone, 3), 2);
  assert.equal(position(movedDone, 5), 6);
  assert.equal(position(full[1], 1), 3); // a after b, with hidden completed between them
  assert.equal(position(full[2], 4), 5); // done2 after done3, despite saved order
  assert.equal(position(movedDone, 2, completedCardSections(visible).rendered), full.length);
  assert.equal(sectionInsertionPosition([], [], movedDone, 0), 0);
});

test("all grouped drop permutations retain hidden order and the requested same-status rank", () => {
  const full = Array.from({ length: 9 }, (_, i) => card(String(i), i, { is_complete: i % 2 === 0 }));
  for (const expanded of [false, true]) {
    const filtered = full.filter(c => !["2", "5", "6"].includes(c.id));
    const rendered = completedCardSections(filtered, expanded).rendered;
    for (const moved of [...rendered, card("external", 0), card("externalDone", 0, { is_complete: true })]) {
      const remainingRendered = rendered.filter(c => c.id !== moved.id);
      for (let index = 0; index <= remainingRendered.length; index++) {
        const position = sectionInsertionPosition(full, rendered, moved, index);
        const reordered = full.filter(c => c.id !== moved.id);
        reordered.splice(position, 0, moved);
        assert.deepEqual(ids(reordered.filter(c => c.id !== moved.id)), ids(full.filter(c => c.id !== moved.id)));
        const visibleSame = new Set(remainingRendered.filter(c => Boolean(c.is_complete) === Boolean(moved.is_complete)).map(c => c.id));
        const actualRank = reordered.slice(0, reordered.indexOf(moved)).filter(c => visibleSame.has(c.id)).length;
        const expectedRank = remainingRendered.slice(0, index).filter(c => visibleSame.has(c.id)).length;
        assert.equal(actualRank, expectedRank);
      }
    }
  }
});

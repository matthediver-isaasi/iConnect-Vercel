import { funnelPresentationIssue } from './eventFunnelPresentation.mjs';
import { funnelPaymentSettingsIssue } from './eventFunnelPayment.mjs';

/**
 * Version-one domain graph, independent of React Flow positions and edges.
 * This pure evaluator does NOT authorize purchases or reserve inventory.
 * Runtime callers must supply server-owned, eligibility-checked selections.
 */
export class FunnelGraphError extends Error {
  constructor(message) { super(message); this.name = 'FunnelGraphError'; }
}
const fail = message => { throw new FunnelGraphError(message); };
const key = event => JSON.stringify([event.kind, event.id]);
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const isEvent = event => event && ['simple', 'complex'].includes(event.kind) && identifier(event.id);
const purchasing = node => ['source', 'event', 'addon'].includes(node.type);
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/**
 * Complimentary membership offer: a non-purchasing, non-charging stage. It
 * grants eligibility for one base-fee period only after a confirmed checkout;
 * conditions can never reference it and it never reserves inventory.
 */
export function validateMembershipStage(node) {
  const m = node.membership;
  if (!m || typeof m !== 'object' || Array.isArray(m)
    || Object.keys(m).some(field => !['scheduleId', 'scope', 'recipientMode', 'description'].includes(field))) {
    fail('Membership stages require a membership tier');
  }
  if (!uuid(m.scheduleId)) fail('Membership stages require a membership tier');
  if (!['organization', 'member'].includes(m.scope)) fail('Invalid membership tier type');
  if (m.scope === 'organization' ? m.recipientMode !== 'purchaser' : !['purchaser', 'attendees'].includes(m.recipientMode)) {
    fail('Invalid membership recipient');
  }
  if (m.description != null && (typeof m.description !== 'string' || m.description.length > 1000)) {
    fail('Membership descriptions must be 1000 characters or fewer');
  }
  if (!Array.isArray(node.requires) || node.requires.some(id => !identifier(id))
    || new Set(node.requires).size !== node.requires.length) fail('Invalid prerequisites');
  if (['event', 'ticketIds', 'unlisted', 'funnelOnly'].some(field => node[field] !== undefined)) {
    fail('Membership stages cannot sell tickets');
  }
}
const destinations = node => ['checkout', 'continue'].includes(node.type) ? []
  : node.type === 'condition' ? [...node.rules.map(rule => rule.to), node.fallback]
    : ['source', 'start', 'checkout_stage'].includes(node.type) ? [node.accept] : [node.accept, node.skip];
// checkout_stage: a mid-journey checkout that pays for the items reserved
// since the previous checkout, then continues. The final checkout stays unique.
const FUNNEL_TYPES = ['source', 'event', 'addon', 'membership', 'condition', 'checkout_stage', 'checkout'];
const BLOCK_TYPES = ['start', 'event', 'addon', 'membership', 'condition', 'continue'];

/**
 * Purchaser funnels only. A graph containing "Go to step block" links is an
 * authored form; it must be expanded server-side (eventFunnelBlocks.mjs)
 * before it can be validated, previewed or published as a funnel.
 */
export function validateFunnelGraph(graph) { return validateGraph(graph, false); }

/**
 * Step blocks: a reusable sequence with one Start step and Continue exits.
 * Prerequisites may point only to purchase steps inside the block. Conditions
 * may test selections made earlier in a linking funnel, so their "offered
 * earlier" rule is checked against each linking funnel's expanded graph.
 */
export function validateFunnelBlock(graph) { return validateGraph(graph, true); }

function validateGraph(graph, block) {
  if (!graph || graph.version !== 1 || !identifier(graph.tenantId)) fail('Invalid graph version or workspace');
  if (block) {
    if (graph.kind !== 'block') fail('Invalid step block');
    if (['entryMode', 'reservationSeconds', 'invoiceMode'].some(field => graph[field] !== undefined)) {
      fail('Step blocks use the entry, reservation and invoice settings of each funnel that links to them');
    }
  } else {
    if (graph.kind !== undefined) fail('Step blocks cannot be used as purchaser funnels');
    if (graph.entryMode !== undefined && graph.entryMode !== 'ticket_single') fail('Invalid entry mode');
    if (!Number.isInteger(graph.reservationSeconds) || graph.reservationSeconds < 60 || graph.reservationSeconds > 3600) {
      fail('Reservation duration must be between 60 and 3600 seconds');
    }
    if (!['per_event', 'consolidated'].includes(graph.invoiceMode)) fail('Invalid invoice mode');
  }
  if (!Array.isArray(graph.nodes) || !graph.nodes.length || graph.nodes.length > 100) fail('A graph requires 1–100 nodes');
  const nodes = new Map();
  for (const node of graph.nodes) {
    if (!node || !identifier(node.id) || nodes.has(node.id)) fail('Invalid or duplicate node ID');
    if (node.type === 'link') fail(block ? 'Step blocks cannot contain other step blocks' : 'Step block links must be expanded before use');
    if (block && node.type === 'source') fail('Step blocks begin with a Start step, not a ticket purchase');
    if (block && ['checkout', 'checkout_stage'].includes(node.type)) fail('Step blocks end with Continue steps, not checkout');
    if (!(block ? BLOCK_TYPES : FUNNEL_TYPES).includes(node.type)) fail('Unknown node type');
    if (node.type === 'start' && (Object.keys(node).some(field => !['id', 'type', 'accept'].includes(field)) || !identifier(node.accept))) {
      fail('Invalid Start step');
    }
    if (node.type === 'continue' && Object.keys(node).some(field => !['id', 'type'].includes(field))) fail('Invalid Continue step');
    if (node.type === 'checkout_stage' && (Object.keys(node).some(field => !['id', 'type', 'accept', 'name', 'payment'].includes(field))
      || !identifier(node.accept) || (node.name !== undefined && (typeof node.name !== 'string' || node.name.length > 120)))) {
      fail('Invalid mid-journey checkout step');
    }
    const presentationIssue = funnelPresentationIssue(node);
    if (presentationIssue) fail(presentationIssue);
    const paymentIssue = funnelPaymentSettingsIssue(node);
    if (paymentIssue) fail(paymentIssue);
    nodes.set(node.id, node);
    if (node.type === 'membership') validateMembershipStage(node);
    if (purchasing(node)) {
      if (node.selectionMode !== undefined && !['single', 'multiple'].includes(node.selectionMode)) fail('Invalid ticket selection mode');
      if (graph.entryMode === 'ticket_single' && node.type === 'source' && node.selectionMode !== 'single') {
        fail('Ticket-routed funnels require a single-choice source');
      }
      if (!isEvent(node.event) || node.event.tenantId !== graph.tenantId) fail('Invalid or cross-workspace event');
      if (!Array.isArray(node.ticketIds) || !node.ticketIds.length || node.ticketIds.length > 100
        || node.ticketIds.some(id => !identifier(id)) || new Set(node.ticketIds).size !== node.ticketIds.length) {
        fail('Each purchase node requires distinct ticket IDs');
      }
      if (!Array.isArray(node.requires) || node.requires.some(id => !identifier(id))
        || new Set(node.requires).size !== node.requires.length) fail('Invalid prerequisites');
      if (node.type === 'source' && node.requires.length) fail('Source cannot require another purchase');
      if (node.unlisted != null && (typeof node.unlisted !== 'boolean' || node.type !== 'event')) {
        fail('Only an optional event can change calendar visibility');
      }
      if (node.funnelOnly != null && (typeof node.funnelOnly !== 'boolean' || node.type === 'source')) {
        fail('Only optional offers can require a same-checkout purchase');
      }
      if (node.funnelOnly && !node.requires.length) fail('Same-checkout offers require at least one prerequisite');
    }
    if (node.type === 'condition') {
      if (node.name !== undefined && (typeof node.name !== 'string' || node.name.length > 120)) {
        fail('Condition names must be 120 characters or fewer');
      }
      if (!Array.isArray(node.rules) || !node.rules.length || node.rules.length > 100) fail('Conditions require rules');
      const priorities = new Set();
      for (const rule of node.rules) {
        if (!rule || !Number.isInteger(rule.priority) || rule.priority < 0 || priorities.has(rule.priority)) fail('Rule priorities must be distinct non-negative integers');
        priorities.add(rule.priority);
        if (!['any', 'all'].includes(rule.match) || !Array.isArray(rule.tests) || !rule.tests.length || rule.tests.length > 100) fail('Invalid any/all condition');
        for (const test of rule.tests) {
          if (!test || !isEvent(test.event) || test.event.tenantId !== graph.tenantId || typeof test.selected !== 'boolean'
            || (test.ticketId !== undefined && !identifier(test.ticketId))) fail('Invalid selection condition');
        }
      }
    }
  }
  const sources = graph.nodes.filter(node => node.type === (block ? 'start' : 'source'));
  const checkouts = graph.nodes.filter(node => node.type === (block ? 'continue' : 'checkout'));
  if (block) {
    if (sources.length !== 1 || sources[0].id !== graph.entry || !checkouts.length) fail('A step block requires one Start step and at least one Continue step');
  } else if (sources.length !== 1 || sources[0].id !== graph.entry || checkouts.length !== 1) fail('Exactly one source and checkout are required');
  for (const node of graph.nodes) {
    if (destinations(node).some(id => !nodes.has(id))) fail('Missing destination or fallback');
    for (const id of node.requires || []) {
      if (!purchasing(nodes.get(id) || {}) || id === node.id) fail('Invalid purchase prerequisite');
    }
  }
  const visiting = new Set(), visited = new Set(), order = [];
  function visit(id) {
    if (visiting.has(id)) fail('Graph contains a cycle');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const next of destinations(nodes.get(id))) visit(next);
    visiting.delete(id); visited.add(id); order.unshift(id);
  }
  visit(graph.entry);
  if (visited.size !== nodes.size) fail('Graph contains unreachable nodes');
  // Propagate potential ancestors (not full paths: joins must remain bounded),
  // plus "not selected" facts that hold on EVERY route reaching a node.
  const ancestors = new Map(order.map(id => [id, new Set()]));
  // Earlier nodes separated from this node by a mid-journey checkout on at
  // least one path: anything they reserve is paid before this node is reached.
  const paidEarlier = new Map(order.map(id => [id, new Set()]));
  const facts = new Map([[graph.entry, new Map()]]);
  const reofferGuards = new Map();
  for (const id of order) {
    const node = nodes.get(id), prior = ancestors.get(id), known = facts.get(id) || new Map();
    for (const required of node.requires || []) {
      if (!prior.has(required)) fail('Prerequisites must be earlier purchases');
    }
    if (node.type === 'addon' && !(node.requires || []).some(required =>
      ['source', 'event'].includes(nodes.get(required).type) && key(nodes.get(required).event) === key(node.event))) {
      fail('An add-on requires an earlier purchase of the same event');
    }
    if (purchasing(node)) {
      for (const previousId of prior) {
        const previous = nodes.get(previousId);
        if (!purchasing(previous) || key(previous.event) !== key(node.event)) continue;
        if (node.type !== 'addon') fail('A purchasing path contains duplicate event or ticket offers');
        for (const ticket of previous.ticketIds.filter(ticket => node.ticketIds.includes(ticket))) {
          const origins = excludedBy(known, node.event, ticket);
          if (!origins) {
            fail(`The add-on ${node.id} offers ${ticket} again after an earlier step offers it. `
              + `Every route into this add-on must pass a condition rule that continues only when ${ticket} is not selected.`);
          }
          const guards = reofferGuards.get(id) || new Map();
          guards.set(ticket, [...new Set([...(guards.get(ticket) || []), ...origins])]);
          reofferGuards.set(id, guards);
        }
      }
    }
    if (node.type === 'condition' && !block) {
      for (const [ruleIndex, rule] of node.rules.entries()) for (const test of rule.tests) {
        if (![...prior].some(previousId => {
          const previous = nodes.get(previousId);
          return purchasing(previous) && key(previous.event) === key(test.event)
            && (test.ticketId === undefined || previous.ticketIds.includes(test.ticketId));
        })) {
          fail(`${node.id}, rule ${ruleIndex + 1}: a test checks ${test.ticketId ? `the ticket ${test.ticketId}` : 'an event'} that no earlier step offers. `
            + 'Conditions may reference only earlier offered selections.');
        }
      }
    }
    // Positive tests imply exclusions only when exactly one earlier offer can
    // account for the tested ticket, and no other earlier offer could hold the
    // excluded ticket. This deliberately loses information at unsafe joins.
    const implied = test => {
      if (!test.selected || !test.ticketId) return new Map();
      const offers = [...prior].map(id => nodes.get(id)).filter(previous =>
        purchasing(previous) && key(previous.event) === key(test.event));
      const origins = offers.filter(previous => previous.ticketIds.includes(test.ticketId));
      if (origins.length !== 1 || origins[0].selectionMode !== 'single') return new Map();
      return new Map(origins[0].ticketIds.filter(ticket => ticket !== test.ticketId
        && !offers.some(other => other.id !== origins[0].id && other.ticketIds.includes(ticket)))
        .map(ticket => [factKey(test.event, ticket), new Set([node.id])]));
    };
    // A membership offer is granted by the checkout that ends its segment, and
    // that checkout must itself pay for a qualifying booking. A qualifying
    // purchase that a mid-journey checkout may already have paid for can never
    // be linked to the offer, so the offer could never be granted.
    if (node.type === 'membership') {
      const qualifying = node.requires?.length ? node.requires : [graph.entry];
      if (qualifying.some(required => paidEarlier.get(id).has(required))) {
        fail('A membership offer must come before any mid-journey checkout that pays for its qualifying booking. '
          + 'Move the offer before that checkout, or make it require a purchase offered after it.');
      }
    }
    for (const [next, established] of edgeFacts(node, known, implied)) {
      const target = ancestors.get(next);
      target.add(id);
      for (const previous of prior) target.add(previous);
      const paid = paidEarlier.get(next);
      for (const previous of paidEarlier.get(id)) paid.add(previous);
      if (node.type === 'checkout_stage') for (const previous of prior) paid.add(previous);
      facts.set(next, facts.has(next) ? intersectFacts(facts.get(next), established) : established);
    }
  }
  return { nodes, checkoutId: checkouts[0].id, terminalIds: new Set(checkouts.map(node => node.id)), order, reofferGuards };
}

// A fact means "no selection retained so far on this route includes this
// ticket" (or any ticket of the event, for '*'). Values are the condition
// steps that establish it.
const factKey = (event, ticket) => JSON.stringify([event.kind, event.id, ticket ?? '*']);
function excludedBy(known, event, ticket) {
  const origins = [...(known.get(factKey(event, ticket)) || []), ...(known.get(factKey(event)) || [])];
  return known.has(factKey(event, ticket)) || known.has(factKey(event)) ? [...new Set(origins)] : null;
}
const unionFacts = (...sets) => {
  const result = new Map();
  for (const set of sets) for (const [fact, origins] of set) result.set(fact, new Set([...(result.get(fact) || []), ...origins]));
  return result;
};
function intersectFacts(...sets) {
  if (!sets.length) return new Map();
  const result = new Map();
  for (const [fact] of sets[0]) {
    if (sets.every(set => set.has(fact))) result.set(fact, new Set(sets.flatMap(set => [...set.get(fact)])));
  }
  return result;
}
// A test establishes exclusion when it requires "not selected" and holds, or
// requires "selected" and is known to have failed.
const testFacts = (test, holds, origin, implied) => test.selected !== holds
  ? new Map([[factKey(test.event, test.ticketId), new Set([origin])]])
  : holds && test.selected ? implied(test) : new Map();
const ruleMatched = (rule, origin, implied) => rule.match === 'all'
  ? unionFacts(...rule.tests.map(test => testFacts(test, true, origin, implied)))
  : intersectFacts(...rule.tests.map(test => testFacts(test, true, origin, implied)));
const ruleFailed = (rule, origin, implied) => rule.match === 'all'
  ? intersectFacts(...rule.tests.map(test => testFacts(test, false, origin, implied)))
  : unionFacts(...rule.tests.map(test => testFacts(test, false, origin, implied)));
function edgeFacts(node, known, implied) {
  if (['checkout', 'continue'].includes(node.type)) return [];
  if (['start', 'checkout_stage'].includes(node.type)) return [[node.accept, known]];
  if (node.type === 'condition') {
    const sorted = [...node.rules].sort((a, b) => a.priority - b.priority);
    const edges = sorted.map((rule, index) => [rule.to, unionFacts(known, ruleMatched(rule, node.id, implied),
      ...sorted.slice(0, index).map(earlier => ruleFailed(earlier, node.id, implied)))]);
    return [...edges, [node.fallback, unionFacts(known, ...sorted.map(rule => ruleFailed(rule, node.id, implied)))]];
  }
  if (node.type === 'membership') return [[node.accept, known], [node.skip, known]];
  // Accepting an offer may retain any of its tickets; skipping retains none.
  const accepted = new Map([...known].filter(([fact]) => {
    const [kind, eventId, ticket] = JSON.parse(fact);
    return kind !== node.event.kind || eventId !== node.event.id || (ticket !== '*' && !node.ticketIds.includes(ticket));
  }));
  return node.type === 'source' ? [[node.accept, accepted]] : [[node.accept, accepted], [node.skip, known]];
}

/** Tickets of the same event that each retained selection already holds. */
function heldTickets(nodes, selected, ids) {
  const held = new Set();
  for (const id of ids) for (const ticket of selected.get(id).tickets) held.add(factKey(nodes.get(id).event, ticket.id));
  return held;
}
const overlaps = (node, selection, held) => selection.tickets.some(ticket => held.has(factKey(node.event, ticket.id)));


/**
 * Selections: [{nodeId, tickets:[{id, quantity}]}]; decisions: {nodeId:'skip'}
 * for purchase offers, {nodeId:'accept'|'skip'} for membership offers.
 * Only selections encountered on the current route can satisfy conditions.
 * Unanswered offers pause traversal; missing prerequisites automatically skip.
 */
export function evaluateFunnelRoute(graph, input) { return evaluateRoute(graph, input, false); }
/** Administrator preview of a step block on its own; `atCheckout` means a Continue exit was reached. */
export function evaluateFunnelBlockRoute(graph, input) { return evaluateRoute(graph, input, true); }

function evaluateRoute(graph, { selections = [], decisions = {}, checkoutNow = false, settledNodeIds = [], settledStageIds = [] } = {}, block) {
  const { nodes, checkoutId, terminalIds, order } = validateGraph(graph, block);
  if (typeof checkoutNow !== 'boolean') fail('Invalid checkout decision');
  // Purchases already paid at an earlier mid-journey checkout of THIS journey.
  // They stay on the route (and satisfy prerequisites) but are never charged again.
  if (!Array.isArray(settledNodeIds) || settledNodeIds.some(id => !purchasing(nodes.get(id) || {}))
    || !Array.isArray(settledStageIds) || settledStageIds.some(id => nodes.get(id)?.type !== 'checkout_stage')) {
    fail('Invalid completed checkout');
  }
  const settled = new Set(settledNodeIds), settledStages = new Set(settledStageIds);
  if (!Array.isArray(selections) || selections.length > graph.nodes.length) fail('Invalid selections');
  const selected = new Map();
  for (const selection of selections) {
    const node = nodes.get(selection?.nodeId);
    if (!node || !purchasing(node) || selected.has(node.id)) fail('Unknown or duplicate purchase selection');
    if (!Array.isArray(selection.tickets) || !selection.tickets.length
      || node.selectionMode === 'single' && selection.tickets.length !== 1
      || new Set(selection.tickets.map(ticket => ticket?.id)).size !== selection.tickets.length
      || selection.tickets.some(ticket => !ticket || !node.ticketIds.includes(ticket.id)
        || !Number.isSafeInteger(ticket.quantity) || ticket.quantity <= 0)) fail('Invalid selected tickets');
    selected.set(node.id, selection);
  }
  if (!decisions || typeof decisions !== 'object' || Array.isArray(decisions)) fail('Invalid decisions');
  for (const [id, decision] of Object.entries(decisions)) {
    const type = nodes.get(id)?.type;
    if (!(type === 'membership' ? ['accept', 'skip'].includes(decision) : ['event', 'addon'].includes(type) && decision === 'skip')) {
      fail('Invalid skip decision');
    }
    if (selected.has(id)) fail('A selected offer cannot also be skipped');
  }
  for (const id of settled) if (!selected.has(id)) fail('Invalid completed checkout');
  const route = [], retained = new Set(), matchedRules = [], accepted = [], conflicts = new Set();
  let current = graph.entry, stageId = null;
  const matches = test => {
    const found = [...retained].some(id => {
      const node = nodes.get(id);
      return key(node.event) === key(test.event)
        && (test.ticketId === undefined || selected.get(id).tickets.some(ticket => ticket.id === test.ticketId));
    });
    return test.selected ? found : !found;
  };
  while (current) {
    const node = nodes.get(current);
    route.push(current);
    if (terminalIds.has(current)) break;
    if (node.type === 'start') { current = node.accept; continue; }
    if (node.type === 'checkout_stage') {
      // Pause for payment only when something reserved since the previous
      // checkout is still unpaid; empty or completed stages pass through.
      if (!settledStages.has(current) && [...retained].some(id => !settled.has(id))) { stageId = current; break; }
      current = node.accept; continue;
    }
    if (node.type === 'condition') {
      const rule = [...node.rules].sort((a, b) => a.priority - b.priority)
        .find(rule => rule.match === 'all' ? rule.tests.every(matches) : rule.tests.some(matches));
      matchedRules.push({ nodeId: node.id, priority: rule?.priority ?? null });
      current = rule?.to ?? node.fallback;
    } else {
      if (!node.requires.every(id => retained.has(id))) { current = node.skip; continue; }
      if (node.type === 'membership') {
        if (decisions[current] === 'accept') { accepted.push(current); current = node.accept; }
        else if (decisions[current] === 'skip') current = node.skip;
        else break;
        continue;
      }
      if (selected.has(current) && overlaps(node, selected.get(current), heldTickets(nodes, selected, retained))) {
        // Defence in depth: never retain a ticket twice for the same event,
        // even if a stored definition bypassed authoring validation.
        conflicts.add(current);
        break;
      }
      if (selected.has(current)) {
        retained.add(current);
        // Source-only checkout deliberately removes every optional selection.
        current = checkoutNow && node.type === 'source' ? checkoutId : node.accept;
      } else if (decisions[current] === 'skip') current = node.skip;
      else break;
    }
  }
  // A newly encountered unanswered offer must not erase an already held shared
  // later purchase. Preserve potentially reachable drafts until its answer
  // resolves the route; they are NOT yet eligible for payable checkout.
  const pending = new Set();
  // At a mid-journey checkout every unpaid reservation must be on that
  // checkout, so drafts beyond it are released rather than kept pending.
  if (!terminalIds.has(route.at(-1)) && !stageId) {
    const possible = new Set();
    const collect = id => {
      if (possible.has(id)) return;
      possible.add(id);
      for (const next of destinations(nodes.get(id))) collect(next);
    };
    collect(route.at(-1));
    for (const id of selected.keys()) if (possible.has(id) && !retained.has(id) && !conflicts.has(id)) pending.add(id);
    let changed;
    do {
      changed = false;
      for (const id of pending) {
        if (!nodes.get(id).requires.every(required => retained.has(required) || pending.has(required))) {
          pending.delete(id); changed = true;
        }
      }
    } while (changed);
    // A pending draft may never duplicate a held ticket of the same event.
    const held = heldTickets(nodes, selected, retained);
    for (const id of order.filter(candidate => pending.has(candidate))) {
      if (overlaps(nodes.get(id), selected.get(id), held)) { pending.delete(id); conflicts.add(id); continue; }
      for (const ticket of selected.get(id).tickets) held.add(factKey(nodes.get(id).event, ticket.id));
    }
    do {
      changed = false;
      for (const id of pending) {
        if (!nodes.get(id).requires.every(required => retained.has(required) || pending.has(required))) {
          pending.delete(id); changed = true;
        }
      }
    } while (changed);
  }
  const atCheckout = terminalIds.has(route.at(-1)) || !!stageId;
  // Membership offers belong to the checkout that ends their route segment.
  const lastStage = route.findLastIndex((id, index) => index < route.length - 1 && nodes.get(id).type === 'checkout_stage');
  return {
    route, matchedRules, currentNodeId: route.at(-1),
    atCheckout,
    checkoutStageId: stageId,
    retainedNodeIds: [...retained],
    // Unpaid retained selections: exactly what the current checkout charges.
    payableNodeIds: [...retained].filter(id => !settled.has(id)),
    settledNodeIds: [...settled],
    // Accepted offers are eligibility requests only; checkout re-verifies them.
    acceptedMembershipNodeIds: atCheckout ? accepted.filter(id => route.indexOf(id) > lastStage) : [],
    pendingNodeIds: [...pending],
    removed: [...selected.keys()].filter(id => !retained.has(id) && !pending.has(id)).map(nodeId => ({
      nodeId, reason: conflicts.has(nodeId) ? 'These tickets are already included earlier in your selection.'
        : 'This selection is no longer reachable from your current choices.',
    })),
  };
}

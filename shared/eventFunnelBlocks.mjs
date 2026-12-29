import { FunnelGraphError, validateFunnelBlock, validateFunnelGraph } from './eventFunnelGraph.mjs';

/**
 * Reusable step blocks. A normal funnel may contain "Go to step block" link
 * steps ({id, type:'link', blockId, accept}). Expansion inlines the block's
 * steps with namespaced IDs, removes its Start step and wires each Continue
 * exit to the link's continue destination. The result is an ordinary
 * version-one funnel graph; runtime code never sees links or blocks.
 *
 * Expansion is pure. Callers that publish must supply server-loaded block
 * graphs (published versions) and never a client-expanded graph.
 */
const fail = message => { throw new FunnelGraphError(message); };
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const FUNNEL_BLOCK_SEPARATOR = '__';
export const MAX_EXPANDED_FUNNEL_STEPS = 100;

export const isFunnelBlock = graph => graph?.kind === 'block';
export const funnelLinkNodes = graph => (graph?.nodes || []).filter(node => node?.type === 'link');
export const linkedBlockIds = graph => [...new Set(funnelLinkNodes(graph).map(node => node.blockId))];
export const expandedNodeId = (linkId, nodeId) => `${linkId}${FUNNEL_BLOCK_SEPARATOR}${nodeId}`;
// Steps a block contributes to a linking funnel (Start and Continue are wiring only).
export const blockStepCount = graph => (graph?.nodes || []).filter(node => !['start', 'continue'].includes(node?.type)).length;

export function validateFunnelLink(node) {
  if (!node || node.type !== 'link' || !identifier(node.id)
    || Object.keys(node).some(field => !['id', 'type', 'blockId', 'accept'].includes(field))) fail('Invalid step block link');
  if (!uuid(node.blockId)) fail('Choose a step block');
  if (!identifier(node.accept)) fail('Choose where to continue after the step block');
}

const getBlock = (blocks, id) => blocks instanceof Map ? blocks.get(id) : blocks?.[id];

/**
 * @param graph authored funnel graph (may contain link steps)
 * @param blocks Map|object of blockId -> block graph
 * @returns expanded, fully validated version-one funnel graph
 */
export function expandFunnelBlocks(graph, blocks = new Map(), { validate = true } = {}) {
  if (isFunnelBlock(graph)) fail('Step blocks cannot contain other step blocks');
  const links = new Map(funnelLinkNodes(graph).map(node => [node.id, node]));
  if (!links.size) {
    if (validate) validateFunnelGraph(graph);
    return graph;
  }
  if (!Array.isArray(graph.nodes)) fail('A graph requires 1–100 nodes');
  const blockOf = new Map();
  for (const link of links.values()) {
    validateFunnelLink(link);
    const block = getBlock(blocks, link.blockId);
    if (!block) fail('A linked step block is no longer available. Choose another step block.');
    if (funnelLinkNodes(block).length) fail('Step blocks cannot contain other step blocks');
    validateFunnelBlock(block);
    if (block.tenantId !== graph.tenantId) fail('Invalid or cross-workspace step block');
    blockOf.set(link.id, block);
  }
  const namespaced = (link, id) => {
    const value = expandedNodeId(link.id, id);
    if (!identifier(value)) fail('Step identifiers are too long after expanding a step block');
    return value;
  };
  // Parent destinations that name a link enter the block's first real step;
  // block destinations that name a Continue exit leave through the link.
  const resolve = (id, seen) => {
    const link = links.get(id);
    if (!link) return id;
    if (seen.has(id)) fail('Graph contains a cycle');
    const block = blockOf.get(id);
    const start = block.nodes.find(node => node.id === block.entry);
    return inner(link, start.accept, new Set([...seen, id]));
  };
  const inner = (link, id, seen) => {
    const node = blockOf.get(link.id).nodes.find(item => item.id === id);
    return node?.type === 'continue' ? resolve(link.accept, seen) : namespaced(link, id);
  };
  const rewire = (node, map) => {
    const next = { ...node };
    for (const field of ['accept', 'skip', 'fallback']) if (typeof next[field] === 'string') next[field] = map(next[field]);
    if (Array.isArray(next.rules)) next.rules = next.rules.map(rule => rule && typeof rule.to === 'string' ? { ...rule, to: map(rule.to) } : rule);
    return next;
  };
  const nodes = [];
  for (const node of graph.nodes) {
    const link = links.get(node?.id);
    if (!link) { nodes.push(rewire(node, id => resolve(id, new Set()))); continue; }
    for (const step of blockOf.get(link.id).nodes) {
      if (['start', 'continue'].includes(step.type)) continue;
      const copy = rewire(step, id => inner(link, id, new Set([link.id])));
      copy.id = namespaced(link, step.id);
      if (Array.isArray(step.requires)) copy.requires = step.requires.map(id => namespaced(link, id));
      nodes.push(copy);
    }
  }
  if (new Set(nodes.map(node => node.id)).size !== nodes.length) fail('Step identifiers collide after expanding a step block');
  if (nodes.length > MAX_EXPANDED_FUNNEL_STEPS) {
    fail(`This funnel has ${nodes.length} steps after expanding step blocks; the limit is ${MAX_EXPANDED_FUNNEL_STEPS}`);
  }
  const expanded = { ...graph, nodes };
  if (validate) validateFunnelGraph(expanded);
  return expanded;
}

/** Maps an expanded node ID back to its authored link and block step. */
export function expandedNodeOrigin(graph, id) {
  for (const link of funnelLinkNodes(graph)) {
    const prefix = `${link.id}${FUNNEL_BLOCK_SEPARATOR}`;
    if (typeof id === 'string' && id.startsWith(prefix)) return { linkId: link.id, blockId: link.blockId, nodeId: id.slice(prefix.length) };
  }
  return null;
}

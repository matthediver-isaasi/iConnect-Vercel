/** Getting started steps a workspace can say it does not need. */
export const OPTIONAL_STEPS = ['connect_direct_debit', 'connect_payments', 'connect_accounting', 'connect_zoom'];

/**
 * A connection is left out of the count when the admin said so on the
 * checklist, or, until they change it there, in the setup wizard. A connected
 * service always counts as done.
 */
export function isNotNeeded(step, choices) {
  if (!OPTIONAL_STEPS.includes(step.key) || step.done) return false;
  return choices?.[step.key] ?? step.intent === 'not_needed';
}

export function setupProgress(steps) {
  const counted = steps.filter((step) => step.tracked !== false && !step.notNeeded);
  return { done: counted.filter((step) => step.done).length, total: counted.length };
}

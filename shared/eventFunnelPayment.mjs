/**
 * Per-checkout payment options for event funnels.
 *
 * A `checkout` or `checkout_stage` node may carry
 *   payment: { invoiceTo?: Kind[], cardInvoiceTo?: Kind[] }
 * restricting which invoice customers a signed-in member may choose for
 * "Pay by Invoice" (method `account`) and "Pay by card" (method `card`).
 * An omitted list allows every kind (the behaviour before this setting
 * existed); an empty list turns that payment method off for the checkout.
 * Guest checkouts (no invoice customer choice) are not affected.
 */
export const FUNNEL_PAYMENT_CUSTOMER_KINDS = ['member', 'organization', 'organization_group'];
const LISTS = { account: 'invoiceTo', card: 'cardInvoiceTo' };

export function funnelPaymentSettingsIssue(node) {
  if (node.payment === undefined) return null;
  if (!['checkout', 'checkout_stage'].includes(node.type)) return 'Payment options can be set only on checkout steps.';
  const value = node.payment;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !Object.values(LISTS).includes(key))) return 'Invalid checkout payment options.';
  for (const key of Object.values(LISTS)) {
    const list = value[key];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some(kind => !FUNNEL_PAYMENT_CUSTOMER_KINDS.includes(kind))
      || new Set(list).size !== list.length) return 'Invalid checkout payment options.';
  }
  if (Object.values(LISTS).every(key => Array.isArray(value[key]) && !value[key].length)) {
    return 'A checkout must allow at least one payment option.';
  }
  return null;
}

/** The checkout node that is currently charging: a mid-journey step or the final checkout. */
export function funnelActiveCheckoutNode(graph, checkoutStageId) {
  const nodes = graph?.nodes || [];
  return checkoutStageId ? nodes.find(node => node.id === checkoutStageId) || null
    : nodes.find(node => node.type === 'checkout') || null;
}

/** Customer kinds allowed for a method at this checkout; null means unrestricted. */
export function funnelAllowedCustomerKinds(node, method) {
  const key = LISTS[method];
  if (!key) return null;
  const list = node?.payment?.[key];
  return Array.isArray(list) ? list : null;
}

export function funnelCustomerAllowed(node, method, kind) {
  const kinds = funnelAllowedCustomerKinds(node, method);
  return !kinds || kinds.includes(kind);
}

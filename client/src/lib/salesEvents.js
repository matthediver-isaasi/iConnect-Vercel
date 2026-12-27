/** Sales funnel events for Google Analytics. Does nothing until analytics is set up and consented to. */
export function trackSalesEvent(name, params) {
  window.gtag?.("event", name, params);
}

/**
 * The Event Funnels package check for public and checkout requests, using the
 * organisation the funnel handler has already resolved. Money and orders
 * already started are never checked here: only new funnel journeys and
 * purchases.
 */
import { packageGate } from './packageGate.js';
import { FunnelJourneyError } from '../../shared/eventFunnelJourney.mjs';

export const funnelEntitled = (tenantId) => packageGate.allows(tenantId, 'event-funnels');

export async function requireFunnelPackage(entitled, tenantId) {
  if (!await entitled(tenantId)) {
    throw new FunnelJourneyError('Event funnels are not available for this organisation.', 'PACKAGE_FEATURE_UNAVAILABLE', 403);
  }
}

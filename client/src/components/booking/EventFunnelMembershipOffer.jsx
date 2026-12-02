import React from 'react';
import { BadgeCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';

const recipientCopy = (offer, guest, email) => offer.scope === 'organization'
  ? 'It is added to your organisation’s membership record.'
  : offer.recipientMode === 'attendees'
    ? 'Each named attendee on your qualifying booking receives it. Attendees without a member record have it saved against their email address.'
    : guest ? `It is saved against the email address you booked with${email ? ` (${email})` : ''}. When a membership is set up for that email address, the base fee is waived.`
      : 'It is added to your own membership record.';

/**
 * Complimentary membership offer in the public journey. Accepting records an
 * eligibility request only: it adds no charge and does not start a membership.
 */
export default function EventFunnelMembershipOffer({ node, offer, change, pending, guest = false, email = '' }) {
  const available = offer?.available === true;
  // Organisation tiers need a signed-in member with an organisation.
  const needsSignIn = available && guest && offer.scope === 'organization';
  return <div className="event-reservation-notice" data-testid="journey-membership-offer" role="group"
    aria-labelledby={`membership-offer-${node.id}`}>
    <h3 id={`membership-offer-${node.id}`} className="flex items-center gap-2">
      <BadgeCheck size={18} aria-hidden="true" />
      {available ? `Complimentary membership: ${offer.name}` : 'Complimentary membership unavailable'}
    </h3>
    {available ? <>
      <p>This covers one membership period at no charge. {recipientCopy(offer, guest, email)}</p>
      {needsSignIn && <p className="mt-2 font-medium" data-testid="journey-membership-sign-in">Sign in as a member of your organisation to accept this membership.</p>}
      {offer.description && <p className="mt-2 whitespace-pre-line">{offer.description}</p>}
      <p className="mt-2 text-sm text-muted-foreground">Accepting adds nothing to your checkout total. The membership is not started now: the base fee is waived once, when that membership period is next created. Any add-ons and later periods are charged normally.</p>
    </> : <p>This membership offer is no longer available. Decline it to continue with your booking.</p>}
    <div className="mt-4 flex flex-wrap gap-2">
      {available && !needsSignIn && <Button type="button" disabled={pending} data-testid="journey-membership-accept"
        onClick={() => change({ type: 'membership', nodeId: node.id, decision: 'accept' })}>Accept complimentary membership</Button>}
      <Button type="button" variant="outline" disabled={pending} data-testid="journey-membership-decline"
        onClick={() => change({ type: 'membership', nodeId: node.id, decision: 'skip' })}>No thanks</Button>
    </div>
  </div>;
}

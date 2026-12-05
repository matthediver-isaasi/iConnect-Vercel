import React from 'react';
import { Badge } from '@/components/ui/badge';
import { getEffectiveTicketPrice, formatTicketPrice } from '@/lib/ticketPricing';
import { useTicketReleaseClock } from '@/hooks/useTicketReleaseClock';

// Held offers arrive with their saved amount and early_bird_enabled=false.
// Never infer a historical saving from the remaining catalogue fields.
export default function FunnelTicketPrice({ ticket, soldOut = false }) {
  useTicketReleaseClock([ticket]);
  const price = getEffectiveTicketPrice(ticket);
  if (soldOut) return <span className="shrink-0 font-semibold">Sold out</span>;
  return <span className="shrink-0 text-right">
    <span className="block font-semibold">{formatTicketPrice(price.price, ticket.currency)}</span>
    {price.isEarlyBird && <>
      <Badge variant="secondary" className="border-warning/30 bg-warning/10 text-xs text-warning">Early Bird</Badge>
      <span className="block text-xs text-slate-500">
        <span className="sr-only">Standard price </span>
        <del>{formatTicketPrice(price.standardPrice, ticket.currency)}</del>
      </span>
    </>}
  </span>;
}

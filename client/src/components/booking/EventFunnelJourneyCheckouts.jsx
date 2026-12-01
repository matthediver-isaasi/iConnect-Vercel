import React from 'react';
import {funnelJourneyCheckoutRows} from '@/lib/eventFunnelJourneyCheckouts';

/** Admin view of every checkout (order) in a funnel booking. Journeys with
 * Checkout steps take several separate payments; cancellations and refunds
 * apply to the checkout that paid for the registration and nothing else. */
export default function EventFunnelJourneyCheckouts({summary,compact=false,testId='funnel-journey-checkouts'}){
  if(!summary?.orderId)return null;
  if(summary.checkoutsUnavailable){
    return <p className="text-xs text-warning" role="status" data-testid={`${testId}-unavailable`}>
      The other checkouts in this booking could not be loaded. Cancelling or refunding here still affects only the checkout that paid for this registration.
    </p>;
  }
  const rows=funnelJourneyCheckoutRows(summary);
  if(rows.length<2)return null;
  return <div className={compact?'text-xs space-y-1':'text-xs space-y-1 rounded border p-2 bg-slate-50'} data-testid={testId}>
    <p className="font-medium">This booking was paid in {rows.length} separate checkouts.</p>
    <p className="text-muted-foreground">Cancellations and refunds apply only to the checkout that paid for the registration. Other checkouts stay paid.</p>
    <ul className="space-y-0.5">
      {rows.map(row=><li key={row.orderId} title={`Checkout ${row.orderId}`}
        data-testid={`${testId}-row-${row.position}`} className={row.current?'font-medium':''}>
        {row.text}{row.current&&<span className="ml-1 rounded bg-primary/10 px-1 text-primary">this registration</span>}
      </li>)}
    </ul>
  </div>;
}

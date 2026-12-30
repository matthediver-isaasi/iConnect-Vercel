import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { Alert, AlertDescription } from '../ui/alert';
import { Button } from '../ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';

const ENDPOINT = '/api/admin/event-funnel-invoice-issues';

async function request(options) {
  const response = await fetch(ENDPOINT, { credentials: 'include', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Checkout invoices could not be checked.');
  return data;
}

const money = order => new Intl.NumberFormat('en-GB', { style: 'currency', currency: order.currency || 'GBP' }).format(order.amount);

/** Shown only when a checkout order has not been invoiced. */
export default function EventFunnelInvoiceIssues({ scope }) {
  const queryClient = useQueryClient();
  const [queued, setQueued] = useState({});
  const queryKey = ['event-funnel-invoice-issues', scope];
  const { data, error } = useQuery({ queryKey, queryFn: () => request(), staleTime: 0, retry: false });
  const retry = useMutation({
    mutationFn: workId => request({
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ workId }),
    }),
    onSuccess: (_result, workId) => {
      setQueued(current => ({ ...current, [workId]: true }));
      queryClient.invalidateQueries({ queryKey });
    },
  });

  if (error) {
    return <Alert variant="destructive" data-testid="alert-funnel-invoice-issues-error">
      <AlertCircle className="h-4 w-4" /><AlertDescription>{error.message}</AlertDescription>
    </Alert>;
  }
  if (!data?.orders?.length) return null;

  return <Card data-testid="card-funnel-invoice-issues">
    <CardHeader className="pb-3">
      <CardTitle className="text-base">Checkout orders not yet invoiced ({data.orders.length})</CardTitle>
    </CardHeader>
    <CardContent className="space-y-3">
      {retry.error && <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" /><AlertDescription>{retry.error.message}</AlertDescription>
      </Alert>}
      <ul className="max-h-96 divide-y overflow-y-auto">
        {data.orders.map(order => <li key={order.orderId} className="space-y-1 py-3 text-sm" data-testid={`row-funnel-invoice-issue-${order.orderId}`}>
          <p className="font-medium break-words">
            {money(order)} · {order.paymentMethod === 'card' ? 'Card' : 'On account'} · {order.payer || order.bookedBy || 'Unknown payer'}
          </p>
          <p className="text-muted-foreground break-all">
            Order {order.orderId} · {new Date(order.createdAt).toLocaleDateString('en-GB')}
            {order.bookedBy ? ` · Booked by ${order.bookedBy}` : ''}
          </p>
          {order.cancelled && <p>Cancelled. Decide whether an invoice is still needed.</p>}
          {!order.invoices.length && <p>Invoicing has not started or is still retrying.</p>}
          {order.invoices.map(invoice => <div key={invoice.id} className="space-y-1">
            <p>{invoice.reason || 'Still waiting to be invoiced.'}</p>
            {invoice.detail && <p className="break-words">{invoice.detail}</p>}
            {invoice.firstReason && <p className="text-muted-foreground">First failure: {invoice.firstReason}</p>}
            {queued[invoice.id] && <p role="status">Retry queued. It runs within a few minutes.</p>}
            {invoice.retryable && !queued[invoice.id] && <Button size="sm" variant="outline" disabled={retry.isPending}
              onClick={() => retry.mutate(invoice.id)} data-testid={`button-retry-funnel-invoice-${invoice.id}`}>
              {retry.isPending && retry.variables === invoice.id
                ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Retry invoice
            </Button>}
          </div>)}
        </li>)}
      </ul>
    </CardContent>
  </Card>;
}

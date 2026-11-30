import React, { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ticketConfirmation, requiresTicketConfirmation } from '@shared/ticketConfirmation.js';

// Keep actions in a ref and consume synchronously: repeated clicks cannot commit twice.
export function useTicketConfirmation({ scope, tickets, isAvailable }) {
  const [pending, setPending] = useState(null);
  const action = useRef(null);
  const latest = useRef(null);
  latest.current = { scope, tickets, isAvailable };
  const trigger = useRef(null);
  const signature = ticket => JSON.stringify([ticket.name, ticketConfirmation(ticket)]);
  const currentTicket = pending && scope === pending.scope
    ? tickets.find(ticket => String(ticket.id) === pending.id && signature(ticket) === pending.signature) : null;
  const valid = currentTicket && isAvailable(currentTicket);
  const dismiss = () => { action.current = null; setPending(null); };
  const request = (ticket, commit, initiatingControl) => {
    if (action.current || !isAvailable(ticket)) return;
    if (!requiresTicketConfirmation(ticket)) { commit(ticket); return; }
    trigger.current = initiatingControl || document.activeElement;
    action.current = commit;
    setPending({ scope, id: String(ticket.id), signature: signature(ticket) });
  };
  // An invalidated prompt must never reappear if the viewer switches back.
  React.useEffect(() => {
    if (pending && !valid) dismiss();
  }, [pending, valid]);
  const confirm = () => {
    const commit = action.current;
    action.current = null;
    setPending(null);
    const state = latest.current;
    const ticket = pending && state.scope === pending.scope && state.tickets.find(ticket =>
      String(ticket.id) === pending.id && signature(ticket) === pending.signature);
    if (commit && ticket && state.isAvailable(ticket)) commit(ticket);
  };
  const config = ticketConfirmation(currentTicket || {});
  const dialog = <Dialog open={Boolean(valid)} onOpenChange={open => { if (!open) dismiss(); }}>
    <DialogContent className="max-w-md max-h-[85dvh] overflow-y-auto" data-testid="ticket-confirmation-dialog"
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (trigger.current?.isConnected) trigger.current.focus();
      }}>
      <DialogHeader>
        <DialogTitle className="break-words">{currentTicket?.name}</DialogTitle>
        <DialogDescription className="whitespace-pre-wrap break-words text-slate-700">{config.confirmation_explainer}</DialogDescription>
      </DialogHeader>
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" className="h-auto whitespace-normal break-words" onClick={dismiss}>{config.confirmation_negative_label}</Button>
        <Button type="button" className="h-auto whitespace-normal break-words" onClick={confirm}>{config.confirmation_positive_label}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
  return { request, dialog };
}

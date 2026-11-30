import React, { useId } from 'react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { requiresTicketConfirmation } from '@shared/ticketConfirmation.js';

export default function TicketConfirmationFields({ ticket, onChange }) {
  const id = useId();
  const enabled = ticket._confirmationEnabled ?? requiresTicketConfirmation(ticket);
  return <div className="space-y-3 rounded-md border p-3">
    <div className="flex items-center gap-2">
      <Switch id={`${id}-enabled`} checked={enabled} onCheckedChange={checked => onChange({
        _confirmationEnabled: checked,
        confirmation_explainer: checked ? ticket.confirmation_explainer || '' : '',
        confirmation_positive_label: ticket.confirmation_positive_label || 'Confirm',
        confirmation_negative_label: ticket.confirmation_negative_label || 'Cancel',
      })} />
      <Label htmlFor={`${id}-enabled`}>Ask for ticket confirmation</Label>
    </div>
    <p className="text-xs text-slate-500">Optional self-declaration before selecting this ticket. This does not verify age or eligibility.</p>
    {enabled && <>
      <div className="space-y-1">
        <Label htmlFor={`${id}-explanation`}>Confirmation explanation *</Label>
        <Textarea id={`${id}-explanation`} value={ticket.confirmation_explainer || ''}
          onChange={event => onChange({ confirmation_explainer: event.target.value })} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-positive`}>Positive response *</Label>
          <Input id={`${id}-positive`} value={ticket.confirmation_positive_label ?? 'Confirm'}
            onChange={event => onChange({ confirmation_positive_label: event.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-negative`}>Negative response *</Label>
          <Input id={`${id}-negative`} value={ticket.confirmation_negative_label ?? 'Cancel'}
            onChange={event => onChange({ confirmation_negative_label: event.target.value })} />
        </div>
      </div>
    </>}
  </div>;
}

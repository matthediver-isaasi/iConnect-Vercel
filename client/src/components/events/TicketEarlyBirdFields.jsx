// Early bird pricing for one ticket class, shared by Create Event and Edit Event.
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Bird, PoundSterling } from "lucide-react";

export default function TicketEarlyBirdFields({ ticket, onChange }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Switch
          id={`ticket-early-bird-${ticket.id}`}
          checked={ticket.early_bird_enabled || false}
          onCheckedChange={(checked) => {
            onChange('early_bird_enabled', checked);
            if (!checked) {
              onChange('early_bird_price', '');
              onChange('early_bird_deadline', '');
            }
          }}
          data-testid={`switch-early-bird-${ticket.id}`}
        />
        <Label htmlFor={`ticket-early-bird-${ticket.id}`} className="text-sm font-medium flex items-center gap-1.5">
          <Bird className="h-4 w-4 text-warning" />
          Early Bird Pricing
        </Label>
      </div>
      {ticket.early_bird_enabled && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pl-2 border-l-2 border-warning/30 ml-1">
          <div className="space-y-1.5">
            <Label htmlFor={`ticket-early-bird-price-${ticket.id}`} className="text-sm">
              Early Bird Price (£) *
            </Label>
            <div className="relative w-28">
              <PoundSterling className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-slate-400" />
              <Input
                id={`ticket-early-bird-price-${ticket.id}`}
                type="number"
                step="0.01"
                min="0"
                value={ticket.early_bird_price || ''}
                onChange={(e) => onChange('early_bird_price', e.target.value)}
                placeholder="0.00"
                className="pl-9"
                data-testid={`input-early-bird-price-${ticket.id}`}
              />
            </div>
            {ticket.early_bird_price && ticket.price && Number(ticket.early_bird_price) >= Number(ticket.price) && (
              <p className="text-xs text-red-500">Must be less than standard price (£{ticket.price})</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`ticket-early-bird-deadline-${ticket.id}`} className="text-sm">
              Deadline *
            </Label>
            <Input
              id={`ticket-early-bird-deadline-${ticket.id}`}
              type="datetime-local"
              value={ticket.early_bird_deadline ? ticket.early_bird_deadline.slice(0, 16) : ''}
              onChange={(e) => onChange('early_bird_deadline', e.target.value || '')}
              data-testid={`input-early-bird-deadline-${ticket.id}`}
            />
            <p className="text-xs text-slate-500">Price reverts to standard after this date/time</p>
          </div>
        </div>
      )}
    </div>
  );
}

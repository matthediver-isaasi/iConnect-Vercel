import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { AlertTriangle, Loader2, Ticket } from "lucide-react";

export function formatSwapAvailability(option) {
  if (option.unlimited) return "Unlimited";
  if (option.soldOut) return "Sold out";
  return `${option.remaining} left`;
}

// Whether the current selection can be submitted as a swap.
export function canConfirmSwap(option, overrideConfirmed) {
  if (!option || option.soldOut) return false;
  return option.eligible || overrideConfirmed === true;
}

/**
 * Target-ticket picker for the "Swap to a different ticket" choice in the
 * Approve Cancellation dialog. Options come from the server, which applies the
 * same-price rule, shared capacity and ticket eligibility rules.
 */
export default function CancellationSwapPanel({ requestId, targetId, onTargetChange, overrideConfirmed, onOverrideChange }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["cancellation-swap-options", requestId],
    queryFn: async () => {
      const response = await fetch(`/api/booking-cancellation-requests/${requestId}?view=swap-options`, { credentials: "include" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Failed to load swap options");
      return body;
    },
    enabled: !!requestId,
    staleTime: 0,
  });

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="swap-options-loading">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading tickets…
      </div>
    );
  }
  if (error) {
    return <p className="text-sm text-destructive" role="alert" data-testid="swap-options-error">{error.message}</p>;
  }
  if (data?.unavailableReason) {
    return (
      <p className="text-sm text-muted-foreground p-3 border rounded-md" data-testid="swap-unavailable">
        Swap unavailable: {data.unavailableReason}
      </p>
    );
  }
  const options = data?.options || [];
  if (options.length === 0) {
    return (
      <p className="text-sm text-muted-foreground p-3 border rounded-md" data-testid="swap-no-options">
        No other tickets for this event cost the same as {data?.currentTicket?.name || "the current ticket"}.
      </p>
    );
  }
  const selected = options.find(o => o.id === targetId) || null;

  return (
    <div className="space-y-3" data-testid="section-swap-target">
      <p className="text-sm text-muted-foreground">
        Current ticket: <span className="font-medium text-foreground">{data?.currentTicket?.name || "Unknown"}</span>.
        The booking stays confirmed and nothing is refunded.
      </p>
      <div role="radiogroup" aria-label="Swap to ticket" className="space-y-2">
        {options.map(option => {
          const checked = option.id === targetId;
          return (
            <label
              key={option.id}
              className={`flex items-center gap-3 p-2 border rounded-md text-sm ${option.soldOut ? "opacity-60 cursor-not-allowed" : "cursor-pointer"} ${checked ? "border-primary bg-primary/5" : ""}`}
              data-testid={`swap-option-${option.id}`}
            >
              <input
                type="radio"
                name="swap-target"
                className="accent-primary"
                value={option.id}
                checked={checked}
                disabled={option.soldOut}
                onChange={() => { onTargetChange(option); onOverrideChange(false); }}
              />
              <Ticket className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="flex-1 min-w-0 truncate">{option.name}</span>
              {!option.eligible && (
                <Badge variant="outline" className="text-warning border-warning/30 text-xs">Not eligible</Badge>
              )}
              <Badge
                variant="outline"
                className={option.soldOut ? "bg-red-50 text-red-700 border-red-200 text-xs" : "text-xs"}
                data-testid={`swap-availability-${option.id}`}
              >
                {formatSwapAvailability(option)}
              </Badge>
            </label>
          );
        })}
      </div>
      {selected && !selected.eligible && (
        <div className="p-3 border border-warning/30 bg-warning/10 rounded-md space-y-2" data-testid="swap-eligibility-warning">
          <div className="flex items-start gap-2 text-sm text-warning">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>The member is not eligible for this ticket. {selected.ineligibleReason}</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              id="swap-override"
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={overrideConfirmed}
              onChange={e => onOverrideChange(e.target.checked)}
              data-testid="checkbox-swap-override"
            />
            <Label htmlFor="swap-override" className="text-sm cursor-pointer">
              I confirm this swap as an admin override
            </Label>
          </div>
        </div>
      )}
    </div>
  );
}

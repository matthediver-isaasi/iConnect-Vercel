import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Check, AlertTriangle, CalendarDays } from "lucide-react";
import { formatTicketDay, normalizeValidDays } from "../../../../shared/complexTicketSessionScope.js";
import { toggleTicketDay } from "@/lib/complexTicketDays";

// "All days" toggle plus one checkbox per event day (from the session
// schedule, in the event timezone). Saved days that no longer have sessions
// are still listed and flagged, never removed automatically.
export default function TicketValidDaysControl({ ticket, ticketKey, scheduleDays = [], staleDays = [], onChange }) {
  const allDays = ticket.all_days !== false;
  const selected = normalizeValidDays(ticket.valid_days);
  const days = normalizeValidDays([...scheduleDays, ...selected]);
  const stale = new Set(staleDays);

  return (
    <div className="border rounded-md p-3 space-y-3" data-testid={`ticket-valid-days-${ticketKey}`}>
      <h5 className="font-medium text-sm text-slate-700 flex items-center gap-1.5">
        <CalendarDays className="h-4 w-4" /> Valid Days
      </h5>
      <div className="flex items-center gap-1.5">
        <Switch
          id={`ticket-all-days-${ticketKey}`}
          checked={allDays}
          onCheckedChange={(val) => onChange(val
            ? { all_days: true, valid_days: [] }
            : { all_days: false, valid_days: selected })}
          data-testid={`switch-all-days-${ticketKey}`}
        />
        <Label htmlFor={`ticket-all-days-${ticketKey}`} className="text-sm">All days</Label>
      </div>
      {!allDays && (
        <div className="space-y-1.5">
          {days.length === 0 ? (
            <p className="text-sm text-slate-400">No session days yet. Add sessions in the Schedule tab.</p>
          ) : days.map((day) => {
            const isSelected = selected.includes(day);
            return (
              <div
                key={day}
                role="checkbox"
                aria-checked={isSelected}
                tabIndex={0}
                className="flex items-center gap-2 p-1.5 cursor-pointer hover-elevate rounded"
                onClick={() => onChange({ all_days: false, valid_days: toggleTicketDay(selected, day) })}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    onChange({ all_days: false, valid_days: toggleTicketDay(selected, day) });
                  }
                }}
                data-testid={`checkbox-ticket-day-${ticketKey}-${day}`}
              >
                <div className={`w-4 h-4 rounded border flex items-center justify-center ${isSelected ? 'bg-blue-500 border-blue-500' : 'border-slate-300'}`}>
                  {isSelected && <Check className="w-3 h-3 text-white" />}
                </div>
                <span className="text-sm">{formatTicketDay(day)}</span>
                {stale.has(day) && (
                  <span className="text-xs text-warning flex items-center gap-1">
                    <AlertTriangle className="h-3 w-3" /> no sessions on this day
                  </span>
                )}
              </div>
            );
          })}
          {selected.length === 0 && days.length > 0 && (
            <div className="p-2 bg-warning/10 border border-warning/30 rounded text-sm text-warning" data-testid={`warning-no-days-${ticketKey}`}>
              No days selected. Attendees with this ticket won't have access to any sessions.
            </div>
          )}
          {staleDays.length > 0 && (
            <div className="p-2 bg-warning/10 border border-warning/30 rounded text-sm text-warning" data-testid={`warning-stale-days-${ticketKey}`}>
              {staleDays.map(formatTicketDay).join(", ")} {staleDays.length === 1 ? "no longer has" : "no longer have"} any sessions. The saved choice is kept until you change it.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

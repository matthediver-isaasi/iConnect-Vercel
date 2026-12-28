import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { longDate } from "@shared/launchWorkshop.js";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const pad = (n) => String(n).padStart(2, "0");

export const thisMonth = () => new Date().toISOString().slice(0, 7);
export const addMonths = (month, step) => {
  const [year, m] = month.split("-").map(Number);
  return new Date(Date.UTC(year, m - 1 + step, 1)).toISOString().slice(0, 7);
};

/** Classes that join the days of one event into a single bar. */
export const joined = (day, start, end) => [
  day > start ? "-ml-0.5 rounded-l-none border-l-0" : "",
  day < end ? "-mr-0.5 rounded-r-none border-r-0" : "",
].join(" ");

/**
 * A Monday-first month of days such as 2027-01-19. `dayProps(day)` returns the
 * button's props (and optional `marks` shown under the number).
 */
export default function WorkshopCalendar({ month, onMonth, min, max, dayProps }) {
  const [year, m] = month.split("-").map(Number);
  const offset = (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const title = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, m - 1, 1)));

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold" aria-live="polite" data-testid="text-calendar-month">{title}</p>
        <span className="flex gap-1">
          <Button type="button" size="icon" variant="outline" aria-label="Previous month" disabled={Boolean(min) && month <= min} onClick={() => onMonth(addMonths(month, -1))} data-testid="button-month-previous">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button type="button" size="icon" variant="outline" aria-label="Next month" disabled={Boolean(max) && month >= max} onClick={() => onMonth(addMonths(month, 1))} data-testid="button-month-next">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </span>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1 text-center">
        {WEEKDAYS.map((day) => <span key={day} aria-hidden="true" className="pb-1 text-xs font-semibold text-muted-foreground">{day}</span>)}
        {Array.from({ length: offset }, (_, i) => <span key={`blank-${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const day = `${month}-${pad(i + 1)}`;
          const { marks, className = "", ...props } = dayProps(day);
          return (
            <button key={day} type="button" aria-label={longDate(day)} data-testid={`day-${day}`}
              className={`flex min-h-10 flex-col items-center justify-center rounded-md border border-transparent text-sm ${className}`} {...props}>
              {i + 1}
              {marks}
            </button>
          );
        })}
      </div>
    </div>
  );
}

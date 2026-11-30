// Editor helpers for a complex-event ticket's Valid days setting. The rule
// itself lives in shared/complexTicketSessionScope.js.
import { normalizeValidDays } from "../../../shared/complexTicketSessionScope.js";

// Form state from a saved ticket class. Remembers whether the day columns
// exist on the saved row, so saving can omit them until the database
// migration that adds them is installed.
export function ticketDayFormState(tc = {}) {
  return {
    all_days: tc.all_days !== false,
    valid_days: normalizeValidDays(tc.valid_days),
    _dayColumnsPresent: Object.prototype.hasOwnProperty.call(tc, "all_days"),
  };
}

// Day fields for a ticket save payload. An all-days ticket on a database
// without the day columns sends nothing (missing columns already mean "all
// days"); any day restriction is always sent, so it is never silently lost.
export function serializeTicketDays(ticket = {}) {
  if (ticket.all_days === false) {
    return { all_days: false, valid_days: normalizeValidDays(ticket.valid_days) };
  }
  if (ticket._dayColumnsPresent) return { all_days: true, valid_days: [] };
  return {};
}

export function isMissingTicketDayColumnError(error) {
  const text = String(error?.message || error || "");
  return /all_days|valid_days/.test(text);
}

export const TICKET_DAYS_UNAVAILABLE_MESSAGE =
  "Valid days can't be saved yet: the database update that adds ticket days hasn't been installed. Turn \"All days\" back on for this ticket, or ask an administrator to install the update.";

// Toggle one day in a ticket's valid days.
export function toggleTicketDay(validDays, day) {
  const days = normalizeValidDays(validDays);
  return days.includes(day) ? days.filter(d => d !== day) : normalizeValidDays([...days, day]);
}

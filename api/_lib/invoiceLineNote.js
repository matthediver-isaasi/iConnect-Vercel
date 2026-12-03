// Pure helper shared by the Xero and QuickBooks adapters: append an
// explanatory note to the invoice line that belongs to one attendee's ticket.
// The invoice is never voided or recreated; only a description changes.

const norm = value => String(value ?? '').trim().toLowerCase();

function descriptionMentions(description, needle) {
  const n = norm(needle);
  if (!n) return false;
  return String(description).split('\n').some(line => norm(line).includes(n));
}

/**
 * @param {Array<object>} lines  Provider line items with a `Description` string.
 * @param {object} opts
 * @param {string} opts.note            e.g. "Ticket swapped to Day Pass".
 * @param {string} [opts.attendeeName]
 * @param {string} [opts.attendeeEmail]
 * @param {string} [opts.fromTicketName]
 * @param {(line:object)=>boolean} [opts.isItemLine] Lines eligible for a note.
 * @returns {{ lines: Array<object>, matched: boolean, alreadyNoted?: boolean, index?: number, reason?: string }}
 */
export function applyInvoiceLineNote(lines, { note, attendeeName, attendeeEmail, fromTicketName, isItemLine = () => true }) {
  if (!note || typeof note !== 'string') throw new Error('note is required');
  const list = Array.isArray(lines) ? lines : [];
  const items = list
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line && isItemLine(line));
  if (items.length === 0) return { lines: list, matched: false, reason: 'no-lines' };

  const withText = items.filter(({ line }) => typeof line.Description === 'string' && line.Description);
  const pick = predicate => {
    const hits = withText.filter(({ line }) => predicate(line.Description));
    return hits.length === 1 ? hits[0] : null;
  };
  let target = null;
  let byAttendee = false;
  for (const needle of [attendeeEmail, attendeeName]) {
    if (!needle) continue;
    target = pick(d => descriptionMentions(d, needle));
    if (target) { byAttendee = true; break; }
  }
  if (!target && fromTicketName) target = pick(d => descriptionMentions(d, fromTicketName));
  if (!target && items.length === 1) target = items[0];
  if (!target) return { lines: list, matched: false, reason: 'no-match' };

  // A line covering several places needs the attendee to say which one moved.
  const quantity = Number(target.line.Quantity ?? target.line.SalesItemLineDetail?.Qty ?? 1);
  const who = attendeeName || attendeeEmail;
  const text = quantity > 1 && who ? `${note} (${who})` : note;
  const current = typeof target.line.Description === 'string' ? target.line.Description : '';
  if (current.split('\n').some(line => line.trim() === text)) {
    return { lines: list, matched: true, alreadyNoted: true, index: target.index, byAttendee };
  }
  const next = list.slice();
  next[target.index] = { ...target.line, Description: current ? `${current}\n${text}` : text };
  return { lines: next, matched: true, index: target.index, byAttendee };
}

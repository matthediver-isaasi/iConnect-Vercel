export const STATE_LABELS = {
  available: "Not yet redeemed",
  reserved: "Being redeemed",
  redeemed: "Redeemed",
  withdrawn: "Withdrawn",
  revoked: "Revoked",
};

// Email matches the recipient or the booker; event matches any linked event.
export function filterComplimentaryMemberships(items, { email = "", eventId = null, state = "all" } = {}) {
  const term = email.trim().toLowerCase();
  return items.filter(item => (state === "all" || item.state === state)
    && (!eventId || item.award.events.some(event => event.id === eventId))
    && (!term || [item.recipient.email, item.award.purchaserEmail].some(value => value && value.includes(term))));
}

// Whole calendar days from today (local) to a YYYY-MM-DD date; negative once past.
export function daysUntil(date, now = new Date()) {
  const [y, m, d] = String(date).slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  const end = Date.UTC(y, m - 1, d);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((end - today) / 86400000);
}

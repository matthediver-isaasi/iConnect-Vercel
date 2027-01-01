// Early bird rules shared by the Create Event and Edit Event save checks and saved values.

// Free and group-limited tickets never take early bird; their settings are hidden.
function earlyBirdApplies(ticket, { isGroupLimited }) {
  return !isGroupLimited && !ticket.is_free;
}

export function ticketEarlyBirdValues(ticket, options) {
  const enabled = earlyBirdApplies(ticket, options) && Boolean(ticket.early_bird_enabled);
  return {
    early_bird_enabled: enabled && ticket.early_bird_enabled === true,
    early_bird_price: enabled && ticket.early_bird_price ? parseFloat(ticket.early_bird_price) : null,
    early_bird_deadline: enabled && ticket.early_bird_deadline ? ticket.early_bird_deadline : null,
  };
}

export function validateTicketEarlyBird(ticket, options) {
  if (!earlyBirdApplies(ticket, options) || !ticket.early_bird_enabled) return null;
  const ebPrice = parseFloat(ticket.early_bird_price);
  if (!ticket.early_bird_price || isNaN(ebPrice) || ebPrice <= 0) {
    return `Early bird price for "${ticket.name}" must be greater than zero`;
  }
  const stdPrice = parseFloat(ticket.price);
  if (!isNaN(stdPrice) && ebPrice >= stdPrice) {
    return `Early bird price for "${ticket.name}" must be less than the standard price (£${stdPrice})`;
  }
  if (!ticket.early_bird_deadline) {
    return `Please set an early bird deadline for "${ticket.name}"`;
  }
  if (new Date(ticket.early_bird_deadline) <= new Date()) {
    return `Early bird deadline for "${ticket.name}" must be in the future`;
  }
  return null;
}

// Early bird rules shared by the Create Event and Edit Event save checks.
export function validateTicketEarlyBird(ticket) {
  if (!ticket.early_bird_enabled) return null;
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

// Display-only self-declaration, not verified eligibility or a consent receipt.
export function ticketConfirmation(ticket = {}) {
  return {
    confirmation_explainer: typeof ticket.confirmation_explainer === 'string' ? ticket.confirmation_explainer.trim() : '',
    confirmation_positive_label: typeof ticket.confirmation_positive_label === 'string' && ticket.confirmation_positive_label.trim()
      ? ticket.confirmation_positive_label.trim() : 'Confirm',
    confirmation_negative_label: typeof ticket.confirmation_negative_label === 'string' && ticket.confirmation_negative_label.trim()
      ? ticket.confirmation_negative_label.trim() : 'Cancel',
  };
}

export function requiresTicketConfirmation(ticket) {
  return Boolean(ticketConfirmation(ticket).confirmation_explainer);
}

export function validateTicketConfirmations(tickets) {
  return tickets.flatMap((ticket, index) => {
    const enabled = ticket._confirmationEnabled ?? requiresTicketConfirmation(ticket);
    if (!enabled) return [];
    const name = ticket.name || `Ticket ${index + 1}`;
    if (!ticketConfirmation(ticket).confirmation_explainer) return [`${name}: Enter a confirmation explanation or disable the prompt.`];
    if (['confirmation_positive_label', 'confirmation_negative_label'].some(key =>
      typeof ticket[key] === 'string' && !ticket[key].trim())) return [`${name}: Enter both confirmation button labels.`];
    return [];
  });
}

export function serializeTicketConfirmation(ticket) {
  const errors = validateTicketConfirmations([ticket]);
  if (errors.length) throw new Error(errors[0]);
  const config = ticketConfirmation(ticket);
  return { ...config, confirmation_explainer: ticket._confirmationEnabled === false ? '' : config.confirmation_explainer };
}

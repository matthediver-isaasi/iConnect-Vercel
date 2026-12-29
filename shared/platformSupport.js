/** Support requests from workspace administrators to the isaasi team. */
export const TICKET_TYPES = [
  { value: 'bug', label: 'Bug report' },
  { value: 'feature_request', label: 'Feature request' },
  { value: 'how_to', label: 'How-to question' },
  { value: 'general', label: 'General message' },
];
export const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
];
export const STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
];
export const LIMITS = { subject: 200, text: 10000, files: 5, fileBytes: 10 * 1024 * 1024 };
export const PAGE_SIZE = 25;

export const labelOf = (list, value) => list.find((item) => item.value === value)?.label || value;
export const ticketReference = (ticket) => `SUP-${ticket.ticket_number}`;

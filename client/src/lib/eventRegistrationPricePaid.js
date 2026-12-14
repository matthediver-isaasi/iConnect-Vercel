import { financialAmount } from './eventRegistrationFinancial.js';

export function formatRegistrationPricePaid(attendee) {
  const status = attendee?.price_paid_status;
  if (status !== 'net' && status !== 'proposal_attributed') return '0.00';
  const amount = financialAmount(attendee?.price_paid);
  if (amount === null || amount <= 0) return '0.00';
  return amount.toFixed(2);
}
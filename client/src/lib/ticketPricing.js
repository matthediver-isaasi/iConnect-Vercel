// Returns effective price considering early bird deadlines
export function getEffectiveTicketPrice(ticketClass) {
  if (!ticketClass) {
    return { price: 0, isEarlyBird: false, earlyBirdDeadline: null };
  }

  const now = new Date();
  const standardPrice = ticketClass.is_free ? 0 : Number(ticketClass.price) || 0;

  if (
    !ticketClass.is_free &&
    ticketClass.early_bird_enabled &&
    ticketClass.early_bird_price != null &&
    Number.isFinite(Number(ticketClass.early_bird_price)) &&
    Number(ticketClass.early_bird_price) > 0 &&
    ticketClass.early_bird_deadline
  ) {
    const deadline = new Date(ticketClass.early_bird_deadline);
    if (deadline > now) {
      return {
        price: Number(ticketClass.early_bird_price),
        isEarlyBird: true,
        earlyBirdDeadline: deadline,
        standardPrice,
      };
    }
  }

  return { price: standardPrice, isEarlyBird: false, earlyBirdDeadline: null, standardPrice };
}

export function formatTicketPrice(amount, currency = 'GBP') {
  if (amount === 0) return 'Free';
  const code = typeof currency === 'string' && currency ? currency.toUpperCase() : 'GBP';
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: code }).format(amount); }
  catch { return `£${amount.toFixed(2)}`; }
}

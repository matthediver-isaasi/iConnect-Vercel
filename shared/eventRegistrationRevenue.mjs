// The report's canonical totalAfterDiscount is source-aware: standard code
// discounts are separate; complex ticket prices already include them. It is
// booking value BEFORE voucher/fund/account settlement, not total_paid.
// This report is GBP-only. Never convert foreign credit evidence implicitly.
function pennies(value) {
  if (!['number', 'string'].includes(typeof value) || String(value).trim() === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return null;
  const result = Math.round((number + Number.EPSILON) * 100);
  return Number.isSafeInteger(result) ? result : null;
}

export function registrationGroupRevenue(group) {
  const payment = group?.groupPayment;
  const base = pennies(payment?.totalAfterDiscount);
  if (base === null) {
    // Admin imports stored without a financial snapshot are a distinct,
    // plain-language exclusion; every other missing value stays generic.
    return {
      amount: null,
      reason: payment?.totalsStatus === 'unavailable_import_financials' ? 'imported_without_price' : 'missing_base',
    };
  }
  if (payment?.currency && String(payment.currency).toUpperCase() !== 'GBP') {
    return { amount: null, reason: 'currency' };
  }
  const credits = group?.credits;
  const credit = pennies(credits?.amount);
  if (credits?.status !== 'confirmed' || credit === null) {
    return { amount: null, reason: 'unverified_credits' };
  }
  if ((credits.currency && String(credits.currency).toUpperCase() !== 'GBP')
    || (!credits.currency && credit !== 0)) {
    return { amount: null, reason: 'currency' };
  }
  // Consume the authoritative projection, never sum its overlapping legs.
  return { amount: Math.max(0, base - credit) / 100, reason: null };
}

function groupBookingCount(group) {
  if (Array.isArray(group?.attendees)) return group.attendees.length;
  const count = Number(group?.attendeeCount);
  return Number.isSafeInteger(count) && count >= 0 ? count : 1;
}

// Totals every countable group. Groups that cannot be counted are excluded
// and reported per reason, making the total explicitly partial. The figure is
// withheld (null) only when nothing could be counted or the sum overflows.
export function summarizeRegistrationRevenue(groups = []) {
  let total = 0;
  let countedGroups = 0;
  let excludedGroups = 0;
  let excludedBookings = 0;
  const reasons = {};
  const excludedByReason = {};
  for (const group of groups) {
    const result = registrationGroupRevenue(group);
    if (result.reason) {
      const bookings = groupBookingCount(group);
      excludedGroups++;
      excludedBookings += bookings;
      reasons[result.reason] = (reasons[result.reason] || 0) + 1;
      const entry = excludedByReason[result.reason] || (excludedByReason[result.reason] = { groups: 0, bookings: 0 });
      entry.groups++;
      entry.bookings += bookings;
    } else {
      countedGroups++;
      total += pennies(result.amount);
    }
  }
  const outOfRange = !Number.isSafeInteger(total);
  const nothingCounted = countedGroups === 0 && excludedGroups > 0;
  const unavailable = outOfRange || nothingCounted;
  const allReasons = outOfRange ? { ...reasons, amount_range: 1 } : reasons;
  return {
    totalRevenue: unavailable ? null : total / 100,
    hasUnavailableRevenue: unavailable,
    isPartialRevenue: !unavailable && excludedGroups > 0,
    revenueUnavailableReason: outOfRange ? 'amount_range' : nothingCounted ? 'no_countable_groups' : null,
    revenueCountedGroups: countedGroups,
    revenueUnavailableGroups: excludedGroups,
    revenueExcludedBookings: excludedBookings,
    revenueUnavailableReasons: allReasons,
    revenueExcludedByReason: excludedByReason,
  };
}

const REASON_LABELS = {
  imported_without_price: 'imported with no recorded price',
  missing_base: 'with no recorded booking value',
  unverified_credits: 'with unconfirmed credits',
  currency: 'with incompatible or missing currency',
};

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

// Plain-English exclusion line, e.g.
// "Partial — excludes 24 bookings (24 imported with no recorded price)".
export function registrationRevenueExclusionText(summary) {
  const byReason = summary?.revenueExcludedByReason || {};
  const parts = Object.keys(REASON_LABELS)
    .filter(reason => byReason[reason]?.bookings > 0 || byReason[reason]?.groups > 0)
    .map(reason => `${byReason[reason].bookings} ${REASON_LABELS[reason]}`);
  for (const reason of Object.keys(byReason)) {
    if (!REASON_LABELS[reason]) parts.push(`${byReason[reason].bookings} with unavailable evidence`);
  }
  const bookings = summary?.revenueExcludedBookings || 0;
  return `excludes ${plural(bookings, 'booking')}${parts.length ? ` (${parts.join('; ')})` : ''}`;
}

export function registrationRevenueExplanation(summary) {
  const labels = {
    ...REASON_LABELS,
    unverified_credits: 'missing local credit amounts, unresolved outcomes or allocations',
    amount_range: 'amount exceeds the supported range',
  };
  return Object.entries(summary?.revenueUnavailableReasons || {})
    .map(([reason, count]) => `${count}: ${labels[reason] || 'unavailable evidence'}`).join('; ');
}

/**
 * Launch Partnership rules, shared by platform admin, its API and the public
 * feed so that they agree on what is valid and on every stage amount.
 */
export const PARTNERSHIP_PLAN_CODES = ['starter', 'growth', 'enterprise'];
export const CURRENCIES = ['gbp', 'eur', 'usd'];
export const DELIVERY_OPTIONS = [
  { key: 'premises', label: 'At the customer’s premises' },
  { key: 'online', label: 'Online' },
  { key: 'agreed_location', label: 'At a mutually agreed location' },
];
const MAX_FEE_MINOR = 10_000_000_000;
const MAX_STAGES = 24;

// Percentages have up to two decimals, so they are added as whole hundredths.
const hundredths = (percentage) => Math.round(percentage * 100);
const isPercentage = (value) => Number.isFinite(value) && value > 0 && value <= 100
  && Math.abs(value * 100 - hundredths(value)) < 1e-7;

export const percentageTotal = (stages) =>
  stages.reduce((sum, stage) => sum + (isPercentage(stage.percentage) ? hundredths(stage.percentage) : 0), 0) / 100;

/**
 * Each stage's amount in minor units. Rounding the running total means the
 * amounts always add up to exactly the fee when the percentages total 100.
 * A stage without a usable percentage or fee is null.
 */
export function stageAmounts(feeMinor, stages) {
  let running = 0;
  let paid = 0;
  return stages.map((stage) => {
    if (!Number.isSafeInteger(feeMinor) || !isPercentage(stage.percentage)) return null;
    running += hundredths(stage.percentage);
    const upTo = Math.round((feeMinor * running) / 10_000);
    const amount = upTo - paid;
    paid = upTo;
    return amount;
  });
}

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const tooLong = (value, max) => typeof value !== 'string' || value.length > max;
const blankOr = (value, ok) => value === null || ok(value);
const whole = (max) => (value) => Number.isInteger(value) && value > 0 && value <= max;

/** A message when the offering cannot be saved, otherwise ''. */
export const validateOffering = (offering) => (typeof offering.enabled === 'boolean' ? '' : 'Choose enabled or disabled');

/** What stops a plan's package being published. */
export function publicationGaps(pkg) {
  const gaps = [];
  if (!text(pkg.name)) gaps.push('a package name');
  if (!text(pkg.offeringName)) gaps.push('an offering name');
  if (!text(pkg.shortDescription)) gaps.push('a short description');
  if (!text(pkg.fullDescription)) gaps.push('a full description');
  if (!pkg.includedServices?.some(text)) gaps.push('at least one included service');
  if (!text(pkg.workshopName)) gaps.push('a workshop name');
  if (!text(pkg.workshopDescription)) gaps.push('a workshop description');
  if (!pkg.deliveryOptions?.length) gaps.push('a workshop delivery option');
  if (pkg.feeMinor === null) gaps.push('a project fee');
  if (pkg.durationDays === null) gaps.push('an implementation duration');
  if (pkg.workshopHalfDays === null) gaps.push('a workshop duration');
  if (!pkg.stages.length) gaps.push('at least one payment stage');
  else {
    if (pkg.stages.some((s) => !text(s.name) || !text(s.milestone))) gaps.push('a name and milestone for every stage');
    if (pkg.stages.some((s) => s.percentage === null)) gaps.push('a percentage for every stage');
    else if (percentageTotal(pkg.stages) !== 100) gaps.push(`stage percentages totalling 100% (currently ${percentageTotal(pkg.stages)}%)`);
    else if (pkg.feeMinor !== null && stageAmounts(pkg.feeMinor, pkg.stages).some((amount) => !(amount > 0))) {
      gaps.push('stages large enough to have an amount');
    }
  }
  return gaps;
}

/** A message when the package cannot be saved, otherwise ''. Drafts may be incomplete, never malformed. */
export function validatePackage(pkg) {
  if (typeof pkg.enabled !== 'boolean' || typeof pkg.published !== 'boolean' || typeof pkg.annualBillingEligible !== 'boolean') {
    return 'Choose the status and billing eligibility';
  }
  if (tooLong(pkg.name, 100)) return 'The package name must be 100 characters or fewer';
  if (tooLong(pkg.offeringName, 100) || tooLong(pkg.workshopName, 100)) return 'Offering and workshop names must be 100 characters or fewer';
  if (tooLong(pkg.shortDescription, 300)) return 'The short description must be 300 characters or fewer';
  if (tooLong(pkg.fullDescription, 5000) || tooLong(pkg.workshopDescription, 5000)) return 'Descriptions must be 5,000 characters or fewer';
  if (tooLong(pkg.workshopTerms, 20000)) return 'The workshop terms must be 20,000 characters or fewer';
  const services = pkg.includedServices;
  if (!Array.isArray(services) || services.length > 30 || services.some((s) => !text(s) || s.length > 200)) {
    return 'List up to 30 included services, each between 1 and 200 characters';
  }
  const known = new Set(DELIVERY_OPTIONS.map((o) => o.key));
  if (!Array.isArray(pkg.deliveryOptions) || pkg.deliveryOptions.some((key) => !known.has(key))) return 'Choose valid delivery options';
  if (!blankOr(pkg.feeMinor, whole(MAX_FEE_MINOR))) return 'The project fee must be more than zero';
  if (!CURRENCIES.includes(pkg.currency)) return 'Choose a currency';
  if (!['fixed', 'from'].includes(pkg.pricePresentation)) return 'Choose a fixed or “from” price';
  if (!blankOr(pkg.durationDays, whole(730))) return 'The duration must be a whole number of days, up to 730';
  if (!['calendar', 'working'].includes(pkg.durationType)) return 'Choose calendar or working days';
  if (!blankOr(pkg.workshopHalfDays, whole(60))) return 'The workshop duration must be in half days, up to 30 days';
  if (!Array.isArray(pkg.stages) || pkg.stages.length > MAX_STAGES) return `Add no more than ${MAX_STAGES} payment stages`;
  if (pkg.stages.some((s) => !s || tooLong(s.name, 100) || tooLong(s.milestone, 500))) {
    return 'Stage names must be 100 characters or fewer and milestones 500';
  }
  if (pkg.stages.some((s) => !blankOr(s.percentage, isPercentage))) {
    return 'Each percentage must be more than 0, at most 100, with up to two decimal places';
  }
  const gaps = pkg.published ? publicationGaps(pkg) : [];
  return gaps.length ? `Before publishing, add ${gaps.join(', ')}` : '';
}

// The shared offering is only an on/off switch; wording belongs to each package.
export const offeringFromRow = (row) => ({ enabled: row.enabled });

export const offeringToRow = (o) => ({ enabled: o.enabled });

export const packageFromRow = (row) => ({
  planCode: row.plan_code,
  enabled: row.enabled,
  published: row.published,
  name: row.name,
  offeringName: row.offering_name || '',
  shortDescription: row.short_description || '',
  fullDescription: row.full_description || '',
  includedServices: row.included_services || [],
  workshopName: row.workshop_name || '',
  workshopDescription: row.workshop_description || '',
  deliveryOptions: row.workshop_delivery_options || [],
  workshopTerms: row.workshop_terms || '',
  feeMinor: row.fee_minor === null ? null : Number(row.fee_minor),
  currency: row.currency,
  pricePresentation: row.price_presentation,
  durationDays: row.duration_days,
  durationType: row.duration_type,
  workshopHalfDays: row.workshop_half_days,
  annualBillingEligible: row.annual_billing_eligible,
  stages: (row.stages || []).map((s) => ({ name: s.name || '', milestone: s.milestone || '', percentage: s.percentage ?? null })),
});

export const packageToRow = (p) => ({
  enabled: p.enabled,
  published: p.published,
  name: p.name.trim(),
  offering_name: p.offeringName.trim(),
  short_description: p.shortDescription.trim(),
  full_description: p.fullDescription.trim(),
  included_services: p.includedServices.map((s) => s.trim()),
  workshop_name: p.workshopName.trim(),
  workshop_description: p.workshopDescription.trim(),
  workshop_delivery_options: DELIVERY_OPTIONS.map((d) => d.key).filter((key) => p.deliveryOptions.includes(key)),
  workshop_terms: p.workshopTerms.trim(),
  fee_minor: p.feeMinor,
  currency: p.currency,
  price_presentation: p.pricePresentation,
  duration_days: p.durationDays,
  duration_type: p.durationType,
  workshop_half_days: p.workshopHalfDays,
  annual_billing_eligible: p.annualBillingEligible,
  stages: p.stages.map((s) => ({ name: s.name.trim(), percentage: s.percentage, milestone: s.milestone.trim() })),
});

/** Reads and saves the Launch Partnership. It is information only: nothing here bills anyone. */
import {
  DELIVERY_OPTIONS, offeringFromRow, offeringToRow, packageFromRow, packageToRow,
  PARTNERSHIP_PLAN_CODES, publicationGaps, stageAmounts, validateOffering, validatePackage,
} from '../../shared/launchPartnership.js';

const NOT_INSTALLED = new Set(['42P01', 'PGRST205']);

export class PartnershipError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

async function readRows(db) {
  const [offering, packages] = await Promise.all([
    db.from('launch_partnership').select('*').eq('id', true).maybeSingle(),
    db.from('launch_partnership_package').select('*').in('plan_code', PARTNERSHIP_PLAN_CODES),
  ]);
  const error = offering.error || packages.error;
  if (error) throw error;
  const rows = [...(packages.data || [])];
  rows.sort((a, b) => PARTNERSHIP_PLAN_CODES.indexOf(a.plan_code) - PARTNERSHIP_PLAN_CODES.indexOf(b.plan_code));
  return { offering: offering.data, packages: rows };
}

/** For platform admin, drafts included. */
export async function loadAdminPartnership(db) {
  try {
    const { offering, packages } = await readRows(db);
    if (!offering) return { installed: false };
    return {
      installed: true,
      offering: { ...offeringFromRow(offering), revision: offering.revision },
      packages: packages.map((row) => ({ ...packageFromRow(row), revision: row.revision })),
    };
  } catch (error) {
    // This section must never stop the rest of package administration loading.
    if (!NOT_INSTALLED.has(error.code)) console.error('[launch-partnership]', error.message);
    return { installed: false, unreadable: !NOT_INSTALLED.has(error.code) };
  }
}

/**
 * What visitors may see: an enabled offering with its enabled, published and
 * complete packages, or null. Fields are listed one by one so that nothing
 * about administration can slip out.
 */
export async function loadPublicPartnership(db) {
  let rows;
  let plans;
  try {
    rows = await readRows(db);
    if (!rows.offering?.enabled) return null;
    const result = await db.from('plan').select('code, name, is_offered, is_full_access').in('code', PARTNERSHIP_PLAN_CODES);
    if (result.error) throw result.error;
    plans = new Map((result.data || []).map((plan) => [plan.code, plan]));
  } catch (error) {
    // The same feed carries subscription prices, which must still be returned.
    if (!NOT_INSTALLED.has(error.code)) console.error('[launch-partnership]', error.message);
    return null;
  }
  const packages = rows.packages.flatMap((row) => {
    const pkg = packageFromRow(row);
    const plan = plans.get(pkg.planCode);
    if (!plan || plan.is_offered === false || plan.is_full_access) return [];
    if (!pkg.enabled || !pkg.published || validatePackage(pkg) || publicationGaps(pkg).length) return [];
    const amounts = stageAmounts(pkg.feeMinor, pkg.stages);
    return [{
      planCode: pkg.planCode,
      planName: plan.name,
      name: pkg.name,
      offeringName: pkg.offeringName,
      shortDescription: pkg.shortDescription,
      fullDescription: pkg.fullDescription,
      includedServices: pkg.includedServices,
      available: true,
      feeMinor: pkg.feeMinor,
      currency: pkg.currency,
      vat: 'excluded',
      pricePresentation: pkg.pricePresentation,
      durationDays: pkg.durationDays,
      durationType: pkg.durationType,
      annualBillingEligible: pkg.annualBillingEligible,
      workshop: {
        name: pkg.workshopName,
        description: pkg.workshopDescription,
        complimentary: true,
        durationDays: pkg.workshopHalfDays / 2,
        deliveryOptions: DELIVERY_OPTIONS.filter((o) => pkg.deliveryOptions.includes(o.key)),
      },
      paymentStages: pkg.stages.map((stage, i) => ({
        name: stage.name, milestone: stage.milestone, percentage: stage.percentage, amountMinor: amounts[i],
      })),
    }];
  });
  if (!packages.length) return null;
  // Places that cover every plan use the lowest plan's wording, and promise only
  // the services that every published plan includes.
  const [first] = packages;
  return {
    name: first.offeringName,
    shortDescription: first.shortDescription,
    includedServices: first.includedServices.filter((s) => packages.every((p) => p.includedServices.includes(s))),
    workshop: first.workshop,
    packages,
  };
}

async function saveRow(db, table, key, value, revision, values, by) {
  if (!Number.isInteger(revision)) throw new PartnershipError('Reload and try again.');
  const { data, error } = await db.from(table)
    .update({ ...values, revision: revision + 1, updated_by_email: by, updated_at: new Date().toISOString() })
    .eq(key, value).eq('revision', revision).select(key);
  if (error && NOT_INSTALLED.has(error.code)) {
    throw new PartnershipError('The Launch Partnership database update has not been installed yet.', 503);
  }
  if (error) throw error;
  if (!data?.length) throw new PartnershipError('Someone else changed this. Reload the page and try again.', 409);
}

export async function saveOffering(db, body, { by }) {
  const offering = body.offering || {};
  const problem = validateOffering(offering);
  if (problem) throw new PartnershipError(problem);
  await saveRow(db, 'launch_partnership', 'id', true, body.revision, offeringToRow(offering), by);
}

export async function savePartnershipPackage(db, body, { by }) {
  if (!PARTNERSHIP_PLAN_CODES.includes(body.planCode)) throw new PartnershipError('Choose a plan');
  const pkg = body.package || {};
  const problem = validatePackage(pkg);
  if (problem) throw new PartnershipError(problem);
  await saveRow(db, 'launch_partnership_package', 'plan_code', body.planCode, body.revision, packageToRow(pkg), by);
}

import {
  SALES_QUOTE_TRANSITIONS, calculateQuoteLine, calculateQuoteTotals,
} from '../../shared/salesContracts.js';
import { SalesHttpError } from './salesAccess.js';
import { mapSalesInvoiceLink } from './salesAccounting.js';
import { resolveSalesTaxCode } from './salesCatalogueTaxOptions.js';
import { resolveCatalogueQuoteTax } from './salesQuoteCatalogueTax.js';
import { quoteSalespersonSnapshot } from './quoteSalespeople.js';
import { randomUUID } from 'node:crypto';
import { buildBillingSchedule, resolveBillingTimezone } from '../../shared/salesBilling.js';
import { resolvePercentageInstalments } from '../../shared/salesBillingConfiguration.js';
import { sanitizeAgreementHtml } from './salesAgreementHtml.js';
import { resolveEventTicketReference } from './salesCatalogue.js';
import { assertSalesTicketEventSelectable } from './salesTicketEventOptions.js';
import { resolveSalesTicketLinePricing } from './salesTicketPricing.js';
import { prepareExhibitionLine, exhibitionError } from './salesExhibition.js';
import { resolveProposalMembershipSchedule } from './proposalMembershipCatalogue.js';
import { collectProposalMembershipBenefits, membershipBenefitLabel } from '../../shared/proposalMembershipEntitlements.js';

const VERSION_SELECT = '*,sales_quote_line(*,sales_quote_bundle_component(*))';

async function one(db, table, tenantId, id, label) {
  const { data, error } = await db.from(table).select('*')
    .eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new SalesHttpError(400, `${label} was not found in this workspace`);
  return data;
}

async function snapshotReferences(db, tenantId, actor, draft, previousSalesperson) {
  const opportunity = draft.opportunityId ? await one(db, 'opportunity', tenantId, draft.opportunityId, 'Opportunity') : null;
  const organisationId = draft.organisationId || opportunity?.organization_id || null;
  const [organisation, customer, billing, salesperson, settings] = await Promise.all([
    organisationId ? one(db, 'organization', tenantId, organisationId, 'Organisation') : null,
    draft.customerContactId ? one(db, 'member', tenantId, draft.customerContactId, 'Customer contact') : null,
    draft.billingContactId ? one(db, 'member', tenantId, draft.billingContactId, 'Billing contact') : null,
    quoteSalespersonSnapshot(db, tenantId, actor, draft, previousSalesperson),
    db.from('sales_settings').select('default_terms').eq('tenant_id', tenantId).maybeSingle(),
  ]);
  if (settings.error) throw settings.error;
  let event = draft.event || (draft.eventId ? { id: draft.eventId, kind: 'simple' } : null);
  if (event?.id) {
    const kind = event.kind === 'complex' ? 'complex' : 'simple';
    const table = event.kind === 'complex' ? 'complex_event' : 'event';
    event = await one(db, table, tenantId, event.id, 'Event');
    event = { ...event, kind };
  }
  return {
    organisationSnapshot: organisation,
    customerContactSnapshot: customer, billingContactSnapshot: billing,
    addressSnapshot: draft.address || null,
    eventSnapshot: event,
    termsSnapshot: { text: draft.scheduledBilling === true
      ? 'Payment terms are specified per invoice in the billing schedule.'
      : draft.terms ?? settings.data?.default_terms ?? '', legalHtml: sanitizeAgreementHtml(draft.legalHtml) },
    salespersonSnapshot: salesperson,
  };
}

export async function freezeQuoteTicketProduct(db, tenantId, product, reference, quantity, previousSnapshot) {
  const membershipBenefit = previousSnapshot?.membershipBenefit
    || await resolveProposalMembershipSchedule(db, tenantId, product.membership_schedule_id);
  if (membershipBenefit && (reference || product.space_requirement_id)) throw new SalesHttpError(400, 'A membership product cannot also be a ticket or exhibition space.');
  if (reference && (!['simple', 'complex'].includes(reference.kind) || !reference.eventId || !reference.ticketTypeId)) {
    throw new SalesHttpError(400, 'Select an event and ticket type for the product line');
  }
  const resolved = await resolveEventTicketReference(db, tenantId, reference);
  const sameReference = resolved && previousSnapshot?.event_reference_kind === resolved.kind
    && previousSnapshot.event_id === resolved.eventId && previousSnapshot.ticket_type_id === resolved.ticketTypeId;
  if (resolved && !sameReference) await assertSalesTicketEventSelectable(db, tenantId, resolved);
  const delegateCapacity = sameReference && previousSnapshot.capacity_metadata?.delegate_capacity
    ? previousSnapshot.capacity_metadata.delegate_capacity : resolved?.delegateCapacity || 1;
  if (resolved && (!Number.isSafeInteger(Number(quantity)) || Number(quantity) <= 0
    || Number(quantity) * delegateCapacity > 2147483647)) {
    throw new SalesHttpError(400, 'Ticket quantity must be a positive whole number of tickets');
  }
  return { ...product, ...(membershipBenefit ? { membershipBenefit } : {}), event_reference_kind: resolved?.kind || null,
    event_id: resolved?.eventId || null, ticket_type_id: resolved?.ticketTypeId || null,
    ...(resolved?.eventTitle ? { event_title: sameReference ? previousSnapshot.event_title || resolved.eventTitle : resolved.eventTitle } : {}),
    ...(resolved?.ticketName ? { ticket_name: sameReference ? previousSnapshot.ticket_name || resolved.ticketName : resolved.ticketName } : {}),
    capacity_metadata: { ...product.capacity_metadata, delegate_capacity: delegateCapacity } };
}

const productTicketReference = product => product?.event_reference_kind ? {
  kind: product.event_reference_kind, eventId: product.event_id, ticketTypeId: product.ticket_type_id,
} : null;

const sameTicketReference = (a, b) => Boolean(a && b) && a.kind === b.kind
  && String(a.eventId) === String(b.eventId) && String(a.ticketTypeId) === String(b.ticketTypeId);
const sameOptionalTicketReference = (a, b) => (!a && !b) || sameTicketReference(a, b);

async function ticketTaxCodeIsFallback(db, tenantId, reference, currency, dependencies) {
  try {
    const pricing = await resolveSalesTicketLinePricing(db, tenantId, reference, currency, dependencies);
    return !pricing.taxCode;
  } catch (error) {
    // A saved ticket that can no longer be priced keeps its recorded VAT.
    if (error instanceof SalesHttpError && error.status === 400) return false;
    throw error;
  }
}

/**
 * Ticket lines are priced from the ticket itself. Browser-supplied standard
 * prices, VAT rates and descriptions are ignored. An unchanged saved ticket
 * keeps its recorded description, standard price and tax evidence.
 */
async function resolveTicketLine(db, tenantId, line, allowPriceOverride, previous, dependencies) {
  const reference = line.eventReference;
  if (!reference) throw new SalesHttpError(400, 'Select an event and ticket type');
  const previousSnapshot = previous?.catalogue_kind === 'ticket' ? previous.catalogue_snapshot : null;
  const unchanged = sameTicketReference(productTicketReference(previousSnapshot), reference);
  let standard; let taxCode; let taxRateBps; let description; let ticketPricing = null;
  const explicitTaxCode = line.taxCode && !(unchanged && line.taxCode.provider === previousSnapshot?.tax_code?.provider
    && line.taxCode.id === previousSnapshot?.tax_code?.id) ? line.taxCode : null;
  if (unchanged) {
    standard = Number(previous.standard_unit_price_minor);
    description = previous.description;
    taxCode = previousSnapshot.tax_code || null;
    taxRateBps = Number(previous.tax_rate_bps);
    // VAT stays ticket-owned: a different provider code is accepted only as
    // the fallback for a ticket whose VAT setting has no synced provider code.
    if (explicitTaxCode && await ticketTaxCodeIsFallback(db, tenantId, reference, line.currency, dependencies)) {
      taxCode = await resolveSalesTaxCode(db, tenantId, explicitTaxCode, dependencies);
      taxRateBps = taxCode.rateBps;
    }
  } else {
    const pricing = await resolveSalesTicketLinePricing(db, tenantId, reference, line.currency, dependencies);
    standard = pricing.unitPriceMinor;
    description = `${pricing.eventTitle} — ${pricing.ticketName}`;
    if (pricing.taxCode) {
      taxCode = pricing.taxCode;
    } else if (explicitTaxCode) {
      taxCode = await resolveSalesTaxCode(db, tenantId, explicitTaxCode, dependencies);
    } else if (pricing.taxCodeRequired) {
      throw new SalesHttpError(400, `The VAT setting on ${description} does not match a synced provider VAT code. Choose a provider VAT code for this ticket line.`);
    } else taxCode = null;
    taxRateBps = taxCode ? taxCode.rateBps : pricing.vat.rateBps || 0;
    ticketPricing = { gross_unit_price_minor: pricing.grossUnitPriceMinor, net_unit_price_minor: pricing.unitPriceMinor,
      currency: pricing.priceCurrency, is_early_bird: pricing.isEarlyBird, vat: pricing.vat };
  }
  if (!Number.isSafeInteger(standard) || standard < 0) throw new SalesHttpError(400, 'The saved ticket price is invalid');
  const quoted = line.quotedUnitPriceMinor ?? standard;
  if ((quoted !== standard || (line.discountBps || 0) !== 0) && !allowPriceOverride) {
    throw new SalesHttpError(403, 'Catalogue price override capability required');
  }
  const amounts = calculateQuoteLine({ quantity: line.quantity, quotedUnitPriceMinor: quoted, discountBps: line.discountBps || 0, taxRateBps });
  const snapshot = await freezeQuoteTicketProduct(db, tenantId, { name: description || 'Event ticket', tax_code: taxCode,
    component_kind: 'ticket', standard_price_minor: standard, currency: line.currency,
    ...(ticketPricing ? { ticket_pricing: ticketPricing } : previousSnapshot?.ticket_pricing ? { ticket_pricing: previousSnapshot.ticket_pricing } : {}) },
  reference, amounts.quantity, previousSnapshot);
  if (!snapshot.event_id) throw new SalesHttpError(400, 'Select an event and ticket type');
  return { kind: 'ticket', catalogueId: null, catalogueSnapshot: snapshot,
    description: description || `${snapshot.event_title || 'Event'} — ${snapshot.ticket_name || 'Ticket'}`,
    quantity: amounts.quantity, standardUnitPriceMinor: standard, quotedUnitPriceMinor: quoted,
    priceOverridden: quoted !== standard, discountBps: line.discountBps || 0, taxRateBps, ...amounts, components: [] };
}

async function resolveLine(db, tenantId, line, index, allowPriceOverride, previous, categories, dependencies = {}) {
  if (line.kind === 'ticket') return resolveTicketLine(db, tenantId, line, allowPriceOverride, previous, dependencies);
  const preserveTax = previous && previous.catalogue_kind === line.kind
    && (previous.catalogue_id || null) === (line.catalogueId || null)
    && (!line.taxCode || (line.taxCode.provider === previous.catalogue_snapshot?.tax_code?.provider
      && line.taxCode.id === previous.catalogue_snapshot?.tax_code?.id));
  if (line.kind === 'free_text') {
    const taxCode = preserveTax ? previous.catalogue_snapshot?.tax_code || null
      : line.taxCode ? await resolveSalesTaxCode(db, tenantId, line.taxCode, dependencies) : null;
    if (preserveTax || taxCode) line = { ...line, taxRateBps: preserveTax ? Number(previous.tax_rate_bps) : taxCode.rateBps };
    if ((line.standardUnitPriceMinor !== line.quotedUnitPriceMinor || (line.discountBps || 0) !== 0) && !allowPriceOverride) {
      throw new SalesHttpError(403, 'Catalogue price override capability required');
    }
    const amounts = calculateQuoteLine(line);
    const snapshot = taxCode ? { tax_code: taxCode } : null;
    return { kind: line.kind, catalogueId: null, catalogueSnapshot: snapshot,
      description: line.description || '',
      quantity: amounts.quantity, standardUnitPriceMinor: line.standardUnitPriceMinor,
      quotedUnitPriceMinor: line.quotedUnitPriceMinor, priceOverridden: line.standardUnitPriceMinor !== line.quotedUnitPriceMinor,
      discountBps: line.discountBps || 0, taxRateBps: line.taxRateBps || 0, ...amounts, components: [] };
  }
  const table = line.kind === 'bundle' ? 'sales_catalogue_bundle' : 'sales_catalogue_product';
  const item = await one(db, table, tenantId, line.catalogueId, line.kind === 'bundle' ? 'Bundle' : 'Product');
  if (!item.is_active) throw new SalesHttpError(400, `Quote line ${index + 1} references an archived catalogue item`);
  if (item.currency !== line.currency && line.currency) throw new SalesHttpError(400, `Quote line ${index + 1} currency mismatch`);
  const spaceProduct = line.kind === 'product' && item.space_requirement_id;
  const standard = Number((spaceProduct || previous?.catalogue_snapshot?.exhibition) && previous?.catalogue_id === item.id ? previous.standard_unit_price_minor : line.kind === 'bundle' ? item.selling_price_minor : item.standard_price_minor);
  if (!Number.isSafeInteger(standard) || standard < 0) {
    throw new SalesHttpError(400, `Quote line ${index + 1} catalogue price exceeds the supported safe minor-unit range`);
  }
  const quoted = spaceProduct ? standard : line.quotedUnitPriceMinor ?? standard;
  // Persist unit-price changes separately from discounts. Both require permission,
  // but the database's price_overridden invariant compares unit prices only.
  const overridden = quoted !== standard;
  if ((overridden || (line.discountBps || 0) !== 0) && !allowPriceOverride) throw new SalesHttpError(403, 'Catalogue price override capability required');
  const minimum = item.minimum_price_minor == null ? null : Number(item.minimum_price_minor);
  if (minimum != null && (!Number.isSafeInteger(minimum) || minimum < 0)) {
    throw new SalesHttpError(400, `Quote line ${index + 1} minimum price is invalid`);
  }
  const discounted = calculateQuoteLine({
    quantity: '1', quotedUnitPriceMinor: quoted, discountBps: line.discountBps || 0, taxRateBps: 0,
  }).discountedUnitPriceMinor;
  if (!spaceProduct && minimum != null && discounted < minimum) throw new SalesHttpError(400, `Quote line ${index + 1} is below its minimum price`);
  // Catalogue tax is authoritative. A quote editor may display and submit the
  // rate it read from the catalogue, but it must not be able to alter the
  // financial tax treatment of a catalogue-backed line.
  const { taxCode, taxRateBps } = await resolveCatalogueQuoteTax(db, tenantId, item, line, preserveTax ? previous : null);
  const amounts = calculateQuoteLine({ quantity: line.quantity, quotedUnitPriceMinor: quoted, discountBps: line.discountBps || 0, taxRateBps });
  let components = [];
  let snapshot = item;
  if (line.kind === 'product') {
    const previousProduct = previous?.catalogue_kind === 'product' && previous.catalogue_id === item.id
      ? previous.catalogue_snapshot : null;
    // Product lines inherit the catalogue product's own ticket link. A saved
    // proposal-local reference (legacy behaviour) survives only unchanged.
    const catalogueReference = productTicketReference(item);
    const savedReference = previousProduct ? productTicketReference(previousProduct) : undefined;
    const fallback = previousProduct ? savedReference : catalogueReference;
    const reference = line.eventReference === undefined ? fallback : line.eventReference;
    if (line.eventReference !== undefined && !sameOptionalTicketReference(reference, catalogueReference)
      && !(previousProduct && sameOptionalTicketReference(reference, savedReference))) {
      throw new SalesHttpError(400, `Quote line ${index + 1} ticket link must match the catalogue product. Add an Event ticket line to sell a different ticket.`);
    }
    snapshot = await freezeQuoteTicketProduct(db, tenantId, item, reference, amounts.quantity, previousProduct);
  }
  if (line.kind === 'bundle') {
    const { data, error } = await db.from('sales_catalogue_bundle_item').select('*')
      .eq('tenant_id', tenantId).eq('bundle_id', item.id).order('display_order');
    if (error) throw error;
    components = await Promise.all((data || []).map(async (component) => {
      const previousComponents = previous?.catalogue_kind === 'bundle' && previous.catalogue_id === item.id
        && Number(previous.quantity) === Number(amounts.quantity)
        ? previous.sales_quote_bundle_component || [] : [];
      const matches = previousComponents.filter(saved =>
        Number(saved.quantity) === Number(component.quantity) &&
        (component.component_kind === 'ticket'
          ? saved.product_snapshot?.billing_component_id === component.id
          : saved.product_id === component.product_id));
      const previousComponent = matches.length === 1 ? matches[0].product_snapshot : undefined;
      if (component.component_kind === 'ticket') {
        const reference = { kind: component.event_reference_kind, eventId: component.event_id, ticketTypeId: component.ticket_type_id };
        const event = await one(db, reference.kind === 'complex' ? 'complex_event' : 'event', tenantId, reference.eventId, 'Ticket event');
        const ticket = reference.kind === 'complex'
          ? await one(db, 'complex_event_ticket_class', tenantId, reference.ticketTypeId, 'Ticket type')
          : event.pricing_config?.ticket_classes?.find(t => String(t.id) === reference.ticketTypeId);
        return { productId: null, componentId: component.id, quantity: component.quantity,
          productSnapshot: await freezeQuoteTicketProduct(db, tenantId, {
            component_kind: 'ticket', billing_component_id: component.id,
            name: `${event.title} — ${ticket?.name || 'Ticket'}`, categoryName: 'Ticket',
            // No inferred bundle value: existing pending attribution policy applies.
            standard_price_minor: null,
          }, reference, Number(amounts.quantity) * Number(component.quantity), previousComponent) };
      }
      const product = await one(db, 'sales_catalogue_product', tenantId, component.product_id, 'Bundle product');
      if (product.category_id && !categories.has(product.category_id)) {
        categories.set(product.category_id, one(db, 'sales_catalogue_category', tenantId, product.category_id, 'Bundle product category'));
      }
      const category = product.category_id ? await categories.get(product.category_id) : null;
      const categoryProduct = { ...product, categoryId: product.category_id || null,
        categoryName: category?.name || 'Uncategorised' };
      return {
        productId: component.product_id, quantity: component.quantity,
        productSnapshot: await freezeQuoteTicketProduct(db, tenantId, categoryProduct, productTicketReference(product),
          Number(amounts.quantity) * Number(component.quantity), previousComponent),
      };
    }));
  }
  let resolved = {
    kind: line.kind, catalogueId: item.id, catalogueSnapshot: { ...snapshot, tax_code: taxCode },
    description: line.description ?? item.description ?? item.name,
    quantity: amounts.quantity, standardUnitPriceMinor: standard, quotedUnitPriceMinor: quoted,
    priceOverridden: overridden, discountBps: line.discountBps || 0, taxRateBps, ...amounts, components,
  };
  resolved = await prepareExhibitionLine(db, tenantId, resolved, line, previous);
  if (spaceProduct && resolved.catalogueSnapshot.exhibition?.selections.length) {
    const price = resolved.catalogueSnapshot.exhibition.selections.reduce((sum, p) => sum + p.priceMinor, 0);
    resolved = { ...resolved, standardUnitPriceMinor: price, quotedUnitPriceMinor: price, priceOverridden: false,
      ...calculateQuoteLine({ quantity: '1', quotedUnitPriceMinor: price, discountBps: line.discountBps || 0, taxRateBps }) };
  }
  if (resolved.catalogueSnapshot.exhibition) {
    const ex = resolved.catalogueSnapshot.exhibition;
    const base = previous?.description === resolved.description
      ? previous.catalogue_snapshot?.exhibition?.baseDescription ?? resolved.description : resolved.description;
    ex.baseDescription = base;
    resolved.description = ex.selections.length
      ? `${base}\nExhibition spaces: ${ex.selections.map(p => `${p.reference} (${p.currency} ${(p.priceMinor / 100).toFixed(2)}${line.kind === 'bundle' ? ', included' : ''})`).join(', ')}` : base;
  }
  return resolved;
}

export async function prepareQuoteDraft(db, tenantId, actor, draft, allowPriceOverride = false, previousLines = new Map(), previousSalesperson, previousBillingSchedule, previousLegalHtml, dependencies = {}) {
  if (draft.legalHtml === undefined && previousLegalHtml !== undefined) draft = { ...draft, legalHtml: previousLegalHtml };
  const snapshots = await snapshotReferences(db, tenantId, actor, draft, previousSalesperson);
  const expanded = [];
  for (const line of draft.lines) {
    const product = line.kind === 'product' ? await one(db, 'sales_catalogue_product', tenantId, line.catalogueId, 'Product') : null;
    if (product?.space_requirement_id) {
      const quantity = Number(line.quantity);
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) throw new SalesHttpError(400, 'Exhibition quantities must be whole numbers from 1 to 1000');
      for (let unit = 0; unit < quantity; unit++) expanded.push({ ...line, quantity: '1', ...(unit ? { id: undefined, exhibitionSelections: [] } : {}) });
    } else expanded.push(line);
  }
  const categories = new Map();
  const lines = await Promise.all(expanded.map(async (line, index) => ({ ...await resolveLine(
    db, tenantId, { ...line, currency: draft.currency }, index, allowPriceOverride, previousLines.get(line.id), categories, dependencies,
  ), sourceLineId: line.id })));
  let membershipBenefits;
  try { membershipBenefits = collectProposalMembershipBenefits(lines, snapshots.organisationSnapshot, tenantId); }
  catch (error) { throw new SalesHttpError(400, error.message); }
  // Descriptions reach editor previews, public proposals, accepted versions and
  // PDFs without depending on a renderer knowing the new snapshot property.
  for (const { lineIndex, benefit } of membershipBenefits) {
    const label = membershipBenefitLabel(benefit);
    if (!lines[lineIndex].description.includes(label)) lines[lineIndex].description += `\n${label}`;
  }
  let billingSchedule = null;
  if (draft.scheduledBilling === true) {
    const [settings, tenant] = await Promise.all([
      db.from('sales_settings').select('billing_presets').eq('tenant_id', tenantId).maybeSingle(),
      db.from('tenant').select('*').eq('id', tenantId).single(),
    ]);
    if (settings.error) throw settings.error;
    if (tenant.error) throw tenant.error;
    const previousTerms = previousBillingSchedule?.remainderPaymentTerms
      || previousBillingSchedule?.groups?.find(g => g.linePosition === null)?.paymentTerms;
    const presets = settings.data?.billing_presets?.paymentTerms || [];
    const terms = previousTerms && previousTerms.id === draft.remainderPaymentTermsId ? previousTerms
      : presets.find(p => p.id === draft.remainderPaymentTermsId && p.isActive);
    if (draft.billingMode !== 'percentage' && draft.remainderPaymentTermsId && !terms) throw new SalesHttpError(400, 'Select active payment terms for the remainder group');
    const contact = [snapshots.billingContactSnapshot, snapshots.customerContactSnapshot]
      .find(c => c?.email || c?.email_address) || {};
    const org = snapshots.organisationSnapshot || {};
    try {
      billingSchedule = buildBillingSchedule({ lines, currency: draft.currency, newId: randomUUID,
        billingMode: draft.billingMode || 'groups',
        percentageInstalments: draft.billingMode === 'percentage'
          ? resolvePercentageInstalments(draft.percentageInstalments, settings.data?.billing_presets,
            previousBillingSchedule?.mode === 'percentage' ? previousBillingSchedule.percentageInstalments : []) : undefined,
        ...resolveBillingTimezone(tenant.data?.settings?.timezone || tenant.data?.timezone),
        recipient: { email: contact.email || contact.email_address || org.email || null,
          name: contact.name || [contact.first_name, contact.last_name].filter(Boolean).join(' ') || org.name || null },
        remainderPaymentTerms: terms ? { id: terms.id, name: terms.name, days: terms.days } : null });
      // Keep group identity through ordinary edits/reordering of an existing
      // draft. Never identify repeated bundles by catalogue ID alone.
      for (const group of billingSchedule.groups) {
        if (draft.billingMode === 'percentage' || previousBillingSchedule?.mode === 'percentage') continue;
        const oldPosition = group.linePosition === null ? null
           : previousLines.get(expanded[group.linePosition]?.id)?.display_order;
        const oldGroup = previousBillingSchedule?.groups?.find(g => g.linePosition === oldPosition
          && (group.linePosition === null || g.sourceGroupId === group.sourceGroupId));
        if (oldGroup) group.id = oldGroup.id;
      }
    } catch (error) { throw new SalesHttpError(400, error.message); }
  }
  return {
    billingSchedule,
    currency: draft.currency, opportunityId: draft.opportunityId || null,
    issueDate: draft.issueDate || null, validUntil: draft.validUntil || null, notes: draft.notes || null,
    purchaseOrderReference: draft.purchaseOrderReference || null, customerReference: draft.customerReference || null,
    taxTreatment: draft.taxTreatment || null, paymentTerms: billingSchedule ? null : draft.paymentTerms || null,
    ...snapshots, lines, totals: calculateQuoteTotals(lines),
  };
}

function rpcError(error) {
  if (['40001', 'PT409','23505','40P01','23514','22023','23503','22P02','23502'].includes(error?.code)) exhibitionError(error);
  if (['40001', 'PT409'].includes(error?.code)) throw new SalesHttpError(409, 'Quote was updated by another user');
  if (error?.code === 'P0002') throw new SalesHttpError(404, 'Quote not found');
  if (error?.code === '22023' || error?.code === '23514') throw new SalesHttpError(400, error.message);
  throw error;
}

async function quoteRpc(db, name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error) rpcError(error);
  return Array.isArray(data) ? data[0] : data;
}

export async function loadQuoteDraftState(db, tenantId, id) {
  const previousLines = new Map();
  let previousSalesperson;
  let previousBillingSchedule;
  let previousLegalHtml;
  if (id) {
    const { data: version, error } = await db.from('sales_quote_version').select('id,salesperson_snapshot,billing_schedule,terms_snapshot')
      .eq('tenant_id', tenantId).eq('quote_id', id).eq('status', 'draft').maybeSingle();
    if (error) throw error;
    if (version) {
      previousSalesperson = version.salesperson_snapshot;
      previousBillingSchedule = version.billing_schedule;
      previousLegalHtml = version.terms_snapshot?.legalHtml;
      const result = await db.from('sales_quote_line').select('*,sales_quote_bundle_component(*)').eq('tenant_id', tenantId).eq('quote_version_id', version.id);
      if (result.error) throw result.error;
      for (const line of result.data || []) previousLines.set(line.id, line);
    }
  }
  return { previousLines, previousSalesperson, previousBillingSchedule, previousLegalHtml };
}

export async function saveQuoteDraft(db, tenantId, actor, id, expectedVersion, draft, allowOverride) {
  const { previousLines, previousSalesperson, previousBillingSchedule, previousLegalHtml } = await loadQuoteDraftState(db, tenantId, id);
  for (const line of draft.lines) if (line.id && !previousLines.has(line.id)) {
    throw new SalesHttpError(409, 'A quote line is no longer part of this draft. Reload before saving.');
  }
  const payload = await prepareQuoteDraft(db, tenantId, actor, draft, allowOverride, previousLines, previousSalesperson, previousBillingSchedule, previousLegalHtml);
  for (let i = 0; i < payload.lines.length; i++) {
    if (!previousLines.has(payload.lines[i].sourceLineId) && !payload.lines[i].catalogueSnapshot?.tax_code) {
      throw new SalesHttpError(400, `Select a provider tax code for new quote line ${i + 1}${draft.lines[i].kind === 'product' ? ' on its catalogue product' : ''}.`);
    }
  }
  return quoteRpc(db, 'save_sales_quote_draft', {
    p_tenant_id: tenantId, p_quote_id: id || null, p_expected_version: expectedVersion || null,
    p_payload: payload, p_actor_id: actor.actorId, p_actor_type: actor.actorType,
  });
}

export const issueQuote = (db, tenantId, actor, id, expectedVersion) => quoteRpc(db, 'issue_sales_quote', {
  p_tenant_id: tenantId, p_quote_id: id, p_expected_version: expectedVersion,
  p_actor_id: actor.actorId, p_actor_type: actor.actorType,
});

export const amendQuote = (db, tenantId, actor, id, expectedVersion) => quoteRpc(db, 'amend_sales_quote', {
  p_tenant_id: tenantId, p_quote_id: id, p_expected_version: expectedVersion,
  p_actor_id: actor.actorId, p_actor_type: actor.actorType,
});

export async function transitionQuote(db, tenantId, actor, id, expectedVersion, status, note) {
  const current = await getQuote(db, tenantId, id);
  if (!SALES_QUOTE_TRANSITIONS[current.currentVersion.status]?.includes(status)) {
    throw new SalesHttpError(409, `Quote cannot transition from ${current.currentVersion.status} to ${status}`);
  }
  return quoteRpc(db, 'transition_sales_quote', {
    p_tenant_id: tenantId, p_quote_id: id, p_expected_version: expectedVersion,
    p_status: status, p_note: status === 'accepted'
      ? `Accepted by staff on behalf of the customer.${note ? ` ${note}` : ''}`
      : note || null,
    p_actor_id: actor.actorId, p_actor_type: actor.actorType,
  });
}

export async function confirmQuoteSale(db, tenantId, actor, id, input) {
  const { confirmQuoteSale: confirm } = await import('./salesCommercialAllocation.js');
  return confirm(db, tenantId, actor, id, input);
}

export async function listQuotes(db, tenantId, filters = {}) {
  let query = db.from('sales_quote').select('*').eq('tenant_id', tenantId).order('updated_at', { ascending: false });
  if (filters.opportunityId) query = query.eq('opportunity_id', filters.opportunityId);
  const page = Math.max(1, Number(filters.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(filters.pageSize || filters.limit) || 25));
  const { data, error } = await query;
  if (error) throw error;
  const ids = (data || []).map((row) => row.id);
  if (!ids.length) return { items: [], total: 0, page, pageSize, totalPages: 1 };
  const { data: versions, error: versionError } = await db.from('sales_quote_version').select('*').eq('tenant_id', tenantId).in('quote_id', ids);
  if (versionError) throw versionError;
  const filtered = (data || []).filter(root => !root.exhibition_deleted_at
    && Boolean(root.archived_at) === (filters.archived === true || filters.archived === 'true')).map((root) => {
    const currentVersion = (versions || []).find((v) => v.quote_id === root.id && v.version_number === root.current_version);
    return { ...root, ...currentVersion, id: root.id, versionId: currentVersion?.id, currentVersion };
  })
    .filter((row) => !filters.status || row.currentVersion?.status === filters.status)
    .filter((row) => !filters.search || `${row.quote_number || ''} ${row.currentVersion?.customer_reference || ''} ${row.currentVersion?.organisation_snapshot?.name || ''}`.toLowerCase().includes(String(filters.search).toLowerCase()));
  const total = filtered.length;
  const pageItems = filtered.slice((page - 1) * pageSize, page * pageSize);
  const items = await attachQuoteListInvoices(db, tenantId, pageItems);
  return { items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

async function attachQuoteListInvoices(db, tenantId, items) {
  const quoteIds = items.map((item) => item.id).filter(Boolean);
  if (!quoteIds.length) return items;
  const { data: sales, error: salesError } = await db
    .from('sales_commercial_sale')
    .select('id,quote_id,created_at')
    .eq('tenant_id', tenantId)
    .in('quote_id', quoteIds)
    .order('created_at', { ascending: true });
  if (salesError) throw salesError;
  const saleIdByQuoteId = new Map();
  for (const sale of sales || []) {
    if (sale?.id && sale?.quote_id) saleIdByQuoteId.set(sale.quote_id, sale.id);
  }
  const saleIds = [...new Set(saleIdByQuoteId.values())];
  const invoicesBySaleId = new Map();
  if (saleIds.length) {
    const { data: links, error: linkError } = await db
      .from('sales_accounting_invoice_link')
      .select('id,sale_id,quote_version_id,schedule_id,provider,provider_invoice_id,provider_invoice_number,provider_invoice_url,provider_status,provider_status_raw,provider_created_at,status_refreshed_at,created_at')
      .eq('tenant_id', tenantId)
      .in('sale_id', saleIds)
      .order('created_at', { ascending: true });
    if (linkError) throw linkError;
    for (const link of links || []) {
      if (!link?.id || !link?.sale_id || !link?.provider_invoice_id) continue;
      const mapped = mapSalesInvoiceLink(link);
      const list = invoicesBySaleId.get(link.sale_id) || [];
      list.push(mapped);
      invoicesBySaleId.set(link.sale_id, list);
    }
  }
  return items.map((item) => {
    const saleId = saleIdByQuoteId.get(item.id) || null;
    const invoices = saleId ? (invoicesBySaleId.get(saleId) || []) : [];
    return { ...item, saleId, invoices, invoice: invoices[0] || null };
  });
}

export async function getQuote(db, tenantId, id) {
  const { data: root, error } = await db.from('sales_quote').select('*')
    .eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!root || root.exhibition_deleted_at) throw new SalesHttpError(404, 'Quote not found');
  const { data: versions, error: versionError } = await db.from('sales_quote_version')
    .select(VERSION_SELECT).eq('tenant_id', tenantId).eq('quote_id', id)
    .order('version_number', { ascending: false });
  if (versionError) throw versionError;
  const hydrated = (versions || []).map(version => ({ ...version,
    scheduledBilling: Boolean(version.billing_schedule),
    remainderPaymentTermsId: version.billing_schedule?.remainderPaymentTerms?.id
      || version.billing_schedule?.groups?.find(g => g.linePosition === null)?.paymentTerms?.id || null }));
  return { ...root, currentVersion: hydrated.find((v) => v.version_number === root.current_version), versions: hydrated };
}

export async function getQuoteHistory(db, tenantId, id) {
  await one(db, 'sales_quote', tenantId, id, 'Quote');
  const { data, error } = await db.from('sales_quote_status_history').select('*')
    .eq('tenant_id', tenantId).eq('quote_id', id).order('created_at', { ascending: true });
  if (error) throw error;
  const { data: versions, error: versionError } = await db.from('sales_quote_version')
    .select('id,version_number').eq('tenant_id', tenantId).eq('quote_id', id);
  if (versionError) throw versionError;
  const versionById = new Map((versions || []).map((version) => [version.id, version.version_number]));
  return (data || []).map((item) => ({ ...item, version_number: versionById.get(item.quote_version_id) }));
}

export async function compareQuoteVersions(db, tenantId, id, from, to) {
  const quote = await getQuote(db, tenantId, id);
  const left = quote.versions.find((version) => version.version_number === from);
  const right = quote.versions.find((version) => version.version_number === to);
  if (!left || !right) throw new SalesHttpError(404, 'Quote version not found');
  return { from: left, to: right };
}
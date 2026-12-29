import { randomUUID } from 'node:crypto';
import { validateBundleStockEdit } from '../../shared/salesContracts.js';
import { resolveSalesTaxCode } from './salesCatalogueTaxOptions.js';
import { SalesHttpError } from './salesAccess.js';
import { getSalesSettings } from './salesSettingsRead.js';
import { bundleBillingGroupErrors, resolveBillingGroups } from '../../shared/salesBillingConfiguration.js';
import { formCartReady } from './formCart.js';
import { assertSalesTicketEventSelectable } from './salesTicketEventOptions.js';
import { resolveProposalMembershipSchedule } from './proposalMembershipCatalogue.js';

const TABLES = {
  categories: 'sales_catalogue_category',
  products: 'sales_catalogue_product',
  bundles: 'sales_catalogue_bundle',
};

export const throwDb = (error) => {
  if (!error) return;
  if (error.code === '23505') {
    const constraint = String(error.constraint || error.details || error.message || '');
    if (constraint.includes('sales_catalogue_category_code_unique')) {
      throw new SalesHttpError(409, 'This category code is already in use, including by an archived category');
    }
    throw new SalesHttpError(409, 'Catalogue code or SKU already exists');
  }
  if (error.code === '23503') throw new SalesHttpError(409, 'Catalogue record is still referenced');
  if (error.code === '22023') throw new SalesHttpError(400, error.message);
  if (['40001', 'PT409'].includes(error.code)) throw new SalesHttpError(409, 'Bundle changed elsewhere; reload and retry');
  throw error;
};

export const generateCatalogueCode = (type) => `${type === 'bundles' ? 'BND' : 'PRD'}_${randomUUID().replaceAll('-', '').toUpperCase()}`;

// PostgREST supplies the constraint in message, whereas pg supplies constraint.
// Never retry SKU, component, audit, or unrelated uniqueness failures.
const isCodeCollision = (error, type) => error?.code === '23505' && (
  error.constraint === `sales_catalogue_${type.slice(0, -1)}_code_unique`
  || String(error.message || '').includes(`"sales_catalogue_${type.slice(0, -1)}_code_unique"`)
);

export function delegateCapacityFromTicket(ticket) {
  return ticket?.is_group_ticket === true && Number.isInteger(Number(ticket.group_size))
    && Number(ticket.group_size) > 0 ? Number(ticket.group_size) : 1;
}

export async function resolveEventTicketReference(db, tenantId, reference) {
  if (!reference) return null;
  if (reference.kind === 'simple') {
    const result = await db.from('event').select('id,tenant_id,title,pricing_config')
      .eq('id', reference.eventId).eq('tenant_id', tenantId).maybeSingle();
    throwDb(result.error);
    if (!result.data) throw new SalesHttpError(400, 'Event reference does not belong to this workspace');
    const tickets = Array.isArray(result.data.pricing_config?.ticket_classes)
      ? result.data.pricing_config.ticket_classes : [];
    const ticket = tickets.find((candidate) => String(candidate.id) === reference.ticketTypeId);
    if (!ticket) throw new SalesHttpError(400, 'Ticket type does not belong to the referenced event');
    return { ...reference, delegateCapacity: delegateCapacityFromTicket(ticket),
      ...(result.data.title ? { eventTitle: result.data.title } : {}),
      ...(ticket.name ? { ticketName: ticket.name } : {}) };
  }
  const eventResult = await db.from('complex_event').select('id,tenant_id,title')
    .eq('id', reference.eventId).eq('tenant_id', tenantId).maybeSingle();
  throwDb(eventResult.error);
  if (!eventResult.data) throw new SalesHttpError(400, 'Complex event reference does not belong to this workspace');
  const ticketResult = await db.from('complex_event_ticket_class')
    .select('id,tenant_id,complex_event_id,name,is_group_ticket,group_size')
    .eq('id', reference.ticketTypeId).eq('tenant_id', tenantId)
    .eq('complex_event_id', reference.eventId).maybeSingle();
  throwDb(ticketResult.error);
  if (!ticketResult.data) throw new SalesHttpError(400, 'Ticket class does not belong to the referenced complex event');
  return { ...reference, delegateCapacity: delegateCapacityFromTicket(ticketResult.data),
    ...(eventResult.data.title ? { eventTitle: eventResult.data.title } : {}),
    ...(ticketResult.data.name ? { ticketName: ticketResult.data.name } : {}) };
}

const mapCategory = (row) => ({
  id: row.id, code: row.code, name: row.name, description: row.description,
  displayOrder: row.display_order, isActive: row.is_active, archivedAt: row.archived_at,
  createdAt: row.created_at, updatedAt: row.updated_at,
});
const mapProduct = (row) => ({
  membershipScheduleId: row.membership_schedule_id || null,
  spaceRequirementId: row.space_requirement_id || null,
  createTaskOnAcceptance: row.create_task_on_acceptance === true,
  id: row.id, categoryId: row.category_id, code: row.code, sku: row.sku, name: row.name,
  shortDescription: row.short_description, description: row.description, currency: row.currency,
  standardPriceMinor: Number(row.standard_price_minor),
  minimumPriceMinor: row.minimum_price_minor == null ? null : Number(row.minimum_price_minor),
  costMinor: row.cost_minor == null ? null : Number(row.cost_minor),
  taxTreatment: row.tax_treatment, taxRateBps: row.tax_rate_bps, taxCode: row.tax_code || null,
  availableFrom: row.available_from, availableTo: row.available_to,
  capacityMetadata: row.capacity_metadata || {}, displayOrder: row.display_order,
  eventReference: row.event_reference_kind ? {
    kind: row.event_reference_kind, eventId: row.event_id, ticketTypeId: row.ticket_type_id,
  } : null,
  delegateCapacity: row.delegateCapacity ?? null,
  eventReferenceAvailable: row.event_reference_kind ? row.eventReferenceAvailable !== false : null,
  isActive: row.is_active, archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at,
});
const mapBundle = (row) => ({
  categoryId: row.category_id || null,
  taxOverride: row.tax_override || null,
  billingGroups: row.billing_groups || [],
  id: row.id, code: row.code, name: row.name, description: row.description, currency: row.currency,
  sellingPriceMinor: Number(row.selling_price_minor),
  minimumPriceMinor: row.minimum_price_minor == null ? null : Number(row.minimum_price_minor),
  presentationMode: row.presentation_mode, availableFrom: row.available_from, availableTo: row.available_to,
  displayOrder: row.display_order, items: row.items || [], isActive: row.is_active,
  archivedAt: row.archived_at, createdAt: row.created_at, updatedAt: row.updated_at,
});
const mapper = (type) => ({ categories: mapCategory, products: mapProduct, bundles: mapBundle }[type]);

async function hydrateProduct(db, tenantId, row) {
  if (!row.event_reference_kind) return mapProduct(row);
  try {
    const reference = await resolveEventTicketReference(db, tenantId, {
      kind: row.event_reference_kind, eventId: row.event_id, ticketTypeId: row.ticket_type_id,
    });
    return mapProduct({
      ...row,
      delegateCapacity: reference.delegateCapacity,
      eventReferenceAvailable: true,
    });
  } catch (error) {
    // Ticket definitions can be retired independently of the catalogue. Keep
    // historical products readable, but mark the stale reference unavailable
    // so downstream quote creation can fail closed.
    if (error instanceof SalesHttpError && error.status === 400) {
      return mapProduct({ ...row, eventReferenceAvailable: false });
    }
    throw error;
  }
}

async function hydrateBundles(db, tenantId, rows) {
  if (!rows.length) return [];
  const stockResult = await db.from('form_bundle_stock').select('bundle_id,remaining,reserved,version')
    .eq('tenant_id', tenantId).in('bundle_id', rows.map(row => row.id));
  throwDb(stockResult.error);
  const holdResult = await db.from('form_bundle_allocation').select('bundle_id,last_error')
    .eq('tenant_id', tenantId).eq('state', 'held').in('bundle_id', rows.map(row => row.id));
  throwDb(holdResult.error);
  let cartHolds = [];
  if (await formCartReady(db)) {
    const result = await db.from('form_cart_receipt').select('terms,last_error')
      .eq('tenant_id', tenantId).eq('state', 'held').not('last_error', 'is', null);
    throwDb(result.error);
    cartHolds = result.data || [];
  }
  const itemResult = await db.from('sales_catalogue_bundle_item')
    .select('*')
    .eq('tenant_id', tenantId).in('bundle_id', rows.map((row) => row.id))
    .order('display_order', { ascending: true });
  throwDb(itemResult.error);
  return rows.map((row) => ({ ...mapBundle({
    ...row,
    items: (itemResult.data || []).filter((item) => item.bundle_id === row.id).map((item) => ({
      id: item.id, productId: item.product_id, quantity: item.quantity, displayOrder: item.display_order,
      ...(item.component_kind === 'ticket' ? { kind: 'ticket', componentId: item.id,
        eventReference: { kind: item.event_reference_kind, eventId: item.event_id, ticketTypeId: item.ticket_type_id } } : {}),
    })),
  }), bundleStock: (() => {
    const stock = stockResult.data?.find(s => s.bundle_id === row.id);
    return stock ? { remaining: stock.remaining, reserved: stock.reserved, version: Number(stock.version),
      requiresAttention: (holdResult.data || []).some(h => h.bundle_id === row.id && h.last_error)
        || cartHolds.some(h => h.terms?.lines?.some(line => line.kind === 'bundle' && line.id === row.id)) }
      : { remaining: null, reserved: 0, version: 0 };
  })() }));
}

export async function updateBundleStock(db, tenantId, actor, id, body) {
  if (!validateBundleStockEdit(body)) {
    throw new SalesHttpError(400, 'Stock must be Unlimited or a nonnegative whole number; reload before editing.');
  }
  const { data, error } = await db.rpc('set_form_bundle_stock', { p_tenant_id: tenantId,
    p_bundle_id: id, p_expected_version: body.expectedVersion, p_remaining: body.remaining,
    p_actor_id: actor.actorId });
  if (error?.code === 'P0002') throw new SalesHttpError(404, 'Bundle not found');
  throwDb(error);
  return { remaining: data.remaining, reserved: data.reserved, version: Number(data.version) };
}

export async function updateProductStock(db, tenantId, actor, id, body) {
  if (!await formCartReady(db)) throw new SalesHttpError(503, 'Product stock requires a database update.');
  if (!validateBundleStockEdit(body)) throw new SalesHttpError(400, 'Stock must be Unlimited or a nonnegative whole number; reload before editing.');
  const { data, error } = await db.rpc('set_form_product_stock', { p_tenant_id: tenantId,
    p_product_id: id, p_expected_version: body.expectedVersion, p_remaining: body.remaining, p_actor_id: actor.actorId });
  if (error?.code === 'P0002') throw new SalesHttpError(404, 'Product not found');
  throwDb(error);
  return { remaining: data.remaining, reserved: data.reserved, version: Number(data.version) };
}

export async function listCatalogue(db, tenantId, type, options = {}) {
  let query = db.from(TABLES[type]).select('*').eq('tenant_id', tenantId);
  if (!options.includeInactive) query = query.eq('is_active', true);
  if (options.q) query = query.or(`name.ilike.%${options.q.replace(/[%_,()]/g, '')}%,code.ilike.%${options.q.replace(/[%_,()]/g, '')}%`);
  query = query.order('display_order', { ascending: true });
  const result = await query;
  throwDb(result.error);
  if (type === 'products') {
    const products = await Promise.all((result.data || []).map((row) => hydrateProduct(db, tenantId, row)));
    if (!products.length || !await formCartReady(db)) return products;
    const stocks = await db.from('form_product_stock').select('product_id,remaining,reserved,version')
      .eq('tenant_id', tenantId).in('product_id', products.map(product => product.id));
    throwDb(stocks.error);
    const holds = await db.from('form_cart_receipt').select('terms,last_error')
      .eq('tenant_id', tenantId).eq('state', 'held').not('last_error', 'is', null);
    throwDb(holds.error);
    return products.map(product => {
      const stock = stocks.data?.find(stock => stock.product_id === product.id);
      return { ...product, cartStockReady: true, productStock: stock ? { remaining: stock.remaining, reserved: stock.reserved,
        version: Number(stock.version), requiresAttention: (holds.data || []).some(hold =>
          hold.terms?.lines?.some(line => line.kind === 'product' && line.id === product.id)) }
        : { remaining: null, reserved: 0, version: 0 } };
    });
  }
  if (type === 'bundles') return hydrateBundles(db, tenantId, result.data || []);
  return (result.data || []).map(mapper(type));
}

/**
 * This is deliberately a read-only projection of the Event ticket models.
 * It does not recreate availability or registration rules: group capacity is
 * read from the ticket data exactly as product reference validation does.
 */
export async function listCatalogueEventOptions(db, tenantId, search = '') {
  const [simpleResult, complexResult, ticketResult] = await Promise.all([
    db.from('event').select('id,title,pricing_config').eq('tenant_id', tenantId),
    db.from('complex_event').select('id,title').eq('tenant_id', tenantId),
    db.from('complex_event_ticket_class').select('id,name,complex_event_id,is_group_ticket,group_size')
      .eq('tenant_id', tenantId),
  ]);
  throwDb(simpleResult.error);
  throwDb(complexResult.error);
  throwDb(ticketResult.error);
  const term = String(search || '').trim().toLowerCase();
  const matches = (...values) => !term || values.some((value) => String(value || '').toLowerCase().includes(term));
  const simple = (simpleResult.data || []).map((event) => ({
    id: event.id, eventId: event.id, name: event.title, kind: 'simple',
    ticketOptions: (Array.isArray(event.pricing_config?.ticket_classes) ? event.pricing_config.ticket_classes : [])
      .map((ticket) => ({
        id: String(ticket.id), name: ticket.name || 'Unnamed ticket',
        isGroupTicket: ticket.is_group_ticket === true,
        groupSize: ticket.is_group_ticket === true ? Number(ticket.group_size) || null : null,
        delegateCapacity: delegateCapacityFromTicket(ticket),
      }))
      .filter((ticket) => matches(event.title, ticket.name)),
  })).filter((event) => event.ticketOptions.length > 0 && matches(event.name, ...event.ticketOptions.map((ticket) => ticket.name)));
  const byEvent = new Map((ticketResult.data || []).reduce((groups, ticket) => {
    const values = groups.get(ticket.complex_event_id) || [];
    values.push({
      id: ticket.id, name: ticket.name || 'Unnamed ticket',
      isGroupTicket: ticket.is_group_ticket === true,
      groupSize: ticket.is_group_ticket === true ? Number(ticket.group_size) || null : null,
      delegateCapacity: delegateCapacityFromTicket(ticket),
    });
    groups.set(ticket.complex_event_id, values);
    return groups;
  }, new Map()));
  const complex = (complexResult.data || []).map((event) => ({
    id: event.id, eventId: event.id, name: event.title, kind: 'complex',
    ticketOptions: (byEvent.get(event.id) || []).filter((ticket) => matches(event.title, ticket.name)),
  })).filter((event) => event.ticketOptions.length > 0 && matches(event.name, ...event.ticketOptions.map((ticket) => ticket.name)));
  return [...simple, ...complex];
}

const categoryRow = (value) => ({
  code: value.code, name: value.name.trim(), description: value.description ?? null,
  ...(value.displayOrder !== undefined ? { display_order: value.displayOrder } : {}),
});
const productRow = (value) => ({
  ...('membershipScheduleId' in value ? { membership_schedule_id: value.membershipScheduleId } : {}),
  ...('spaceRequirementId' in value ? { space_requirement_id: value.spaceRequirementId } : {}),
  ...('createTaskOnAcceptance' in value ? { create_task_on_acceptance: value.createTaskOnAcceptance } : {}),
  ...('taxCode' in value ? { tax_code: value.taxCode } : {}),
  code: value.code, sku: value.sku ?? null, name: value.name.trim(),
  short_description: value.shortDescription ?? null, description: value.description ?? null,
  category_id: value.categoryId ?? null, currency: value.currency,
  standard_price_minor: value.standardPriceMinor, minimum_price_minor: value.minimumPriceMinor ?? null,
  cost_minor: value.costMinor ?? null, tax_treatment: value.taxCode ? 'standard' : value.taxTreatment,
  tax_rate_bps: value.taxRateBps ?? 0, available_from: value.availableFrom ?? null,
  available_to: value.availableTo ?? null, capacity_metadata: value.capacityMetadata ?? {},
  display_order: value.displayOrder ?? 0,
  event_reference_kind: value.eventReference?.kind ?? null, event_id: value.eventReference?.eventId ?? null,
  ticket_type_id: value.eventReference?.ticketTypeId ?? null,
});
const bundleRow = (value) => ({
  category_id: value.categoryId ?? null,
  ...('taxOverride' in value ? { tax_override: value.taxOverride } : {}),
  ...(value.copySourceId ? { copy_source_id: value.copySourceId } : {}),
  billing_groups: value.billingGroups || [],
  code: value.code, name: value.name.trim(), description: value.description ?? null,
  currency: value.currency, selling_price_minor: value.sellingPriceMinor,
  minimum_price_minor: value.minimumPriceMinor ?? null, presentation_mode: value.presentationMode,
  available_from: value.availableFrom ?? null, available_to: value.availableTo ?? null,
  display_order: value.displayOrder ?? 0,
});

async function ensureCategory(db, tenantId, id) {
  if (!id) return;
  const result = await db.from(TABLES.categories).select('id,is_active').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  throwDb(result.error);
  if (!result.data) throw new SalesHttpError(400, 'Category does not belong to this workspace');
  if (!result.data.is_active) throw new SalesHttpError(400, 'Select an active category');
}

async function ensureBundleProducts(db, tenantId, items) {
  if (!items) return;
  for (const item of items.filter(item => item.kind === 'ticket')) {
    await assertSalesTicketEventSelectable(db, tenantId, item.eventReference);
    await resolveEventTicketReference(db, tenantId, item.eventReference);
  }
  items = items.filter(item => item.kind !== 'ticket');
  if (!items.length) return;
  const result = await db.from(TABLES.products).select('id,is_active').eq('tenant_id', tenantId)
    .in('id', items.map((item) => item.productId));
  throwDb(result.error);
  if ((result.data || []).length !== items.length) throw new SalesHttpError(400, 'Bundle contains a product from another workspace or an unknown product');
  if (result.data.some((row) => !row.is_active)) throw new SalesHttpError(400, 'New bundle composition cannot contain inactive products');
}

async function replaceBundleItems(db, tenantId, bundleId, items) {
  const result = await db.rpc('replace_sales_catalogue_bundle_items', {
    p_tenant_id: tenantId,
    p_bundle_id: bundleId,
    p_items: items,
  });
  throwDb(result.error);
}

async function audit(db, tenantId, actor, action, type, id, before, after) {
  const result = await db.from('sales_audit_event').insert({
    tenant_id: tenantId, actor_id: actor.actorId, actor_type: actor.actorType,
    action, entity_type: `sales_catalogue_${type.slice(0, -1)}`, entity_id: id,
    before_data: before, after_data: after,
  });
  throwDb(result.error);
}

async function assertBundleTaxOverrideInstalled(db, tenantId, value) {
  if (!('taxOverride' in value)) return;
  const { error } = await db.from(TABLES.bundles).select('tax_override').eq('tenant_id', tenantId).limit(0);
  if (error?.code === '42703' || error?.code === 'PGRST204') {
    throw new SalesHttpError(409, 'The bundle VAT override database update must be installed before saving this setting.');
  }
  throwDb(error);
}

export async function createCatalogueRecord(db, tenantId, actor, type, value, options = {}) {
  if (type === 'bundles') await assertBundleTaxOverrideInstalled(db, tenantId, value);
  if (type === 'bundles' && value.taxOverride != null) {
    value = { ...value, taxOverride: await resolveSalesTaxCode(db, tenantId, value.taxOverride, options) };
  }
  let eventReference;
  if (type === 'products') {
    if (value.eventReference?.kind || value.eventReference?.eventId || value.eventReference?.ticketTypeId) {
      throw new SalesHttpError(400, 'Add tickets directly to a bundle or proposal instead of creating a ticket product.');
    }
    await resolveProposalMembershipSchedule(db, tenantId, value.membershipScheduleId);
    const taxCode = await resolveSalesTaxCode(db, tenantId, value.taxCode, options);
    value = { ...value, taxCode, taxRateBps: taxCode.rateBps };
    await ensureCategory(db, tenantId, value.categoryId);
    eventReference = await resolveEventTicketReference(db, tenantId, value.eventReference);
  }
  if (type === 'bundles') {
    await ensureCategory(db, tenantId, value.categoryId);
    await ensureBundleProducts(db, tenantId, value.items);
    let previous = [];
    if (value.copySourceId) {
      const source = await db.from(TABLES.bundles).select('billing_groups').eq('tenant_id', tenantId).eq('id', value.copySourceId).maybeSingle();
      throwDb(source.error);
      if (!source.data) throw new SalesHttpError(400, 'Bundle copy source is unavailable');
      previous = (value.billingGroups || []).flatMap(group => {
        if (!group.sourceGroupId) return [];
        const saved = (source.data.billing_groups || []).find(item => item.id === group.sourceGroupId);
        if (!saved || saved.id === group.id) throw new SalesHttpError(400, 'Copied groups require a valid source and fresh identities');
        return [{ ...saved, id: group.id }];
      });
    }
    value = { ...value, billingGroups: await prepareBillingGroups(db, tenantId, value.billingGroups || [], value.items, value.sellingPriceMinor, previous) };
  }
  const toRow = { categories: categoryRow, products: productRow, bundles: bundleRow }[type];
  if (type !== 'categories') {
    const row = toRow(value);
    const generateCode = options.generateCode || generateCatalogueCode;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await db.rpc('create_sales_catalogue_record', {
        p_tenant_id: tenantId, p_type: type, p_record: row,
        p_items: type === 'bundles' ? value.items : null,
        p_actor_id: actor.actorId, p_actor_type: actor.actorType,
      });
      if (options.generatedCode && isCodeCollision(result.error, type) && attempt < 2) {
        row.code = generateCode(type);
        continue;
      }
      throwDb(result.error);
      if (!result.data) throw new Error('Catalogue creation returned no record');
      return type === 'products'
        ? mapProduct({ ...result.data, delegateCapacity: eventReference?.delegateCapacity })
        : mapBundle(result.data);
    }
  }
  const result = await db.from(TABLES[type]).insert({
    tenant_id: tenantId, ...toRow(value), created_by: actor.actorId, updated_by: actor.actorId,
  }).select('*').single();
  throwDb(result.error);
  await audit(db, tenantId, actor, `${type.slice(0, -1)}.created`, type, result.data.id, null, result.data);
  return mapCategory(result.data);
}

export async function updateCatalogueRecord(db, tenantId, actor, type, id, value) {
  const current = await db.from(TABLES[type]).select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  throwDb(current.error);
  if (!current.data) throw new SalesHttpError(404, 'Catalogue record not found');
  if (type === 'bundles') await assertBundleTaxOverrideInstalled(db, tenantId, value);
  if (type === 'bundles' && 'taxOverride' in value && value.taxOverride !== null) {
    value = { ...value, taxOverride: await resolveSalesTaxCode(db, tenantId, value.taxOverride) };
  }
  if (type === 'products') {
    const membershipId = 'membershipScheduleId' in value ? value.membershipScheduleId : current.data.membership_schedule_id;
    const event = 'eventReference' in value ? value.eventReference : current.data.event_reference_kind;
    const space = 'spaceRequirementId' in value ? value.spaceRequirementId : current.data.space_requirement_id;
    if (membershipId && (event || space)) throw new SalesHttpError(400, 'A membership product cannot also be a ticket or exhibition space.');
    if ('membershipScheduleId' in value) await resolveProposalMembershipSchedule(db, tenantId, membershipId);
    if ('taxCode' in value) {
      const taxCode = await resolveSalesTaxCode(db, tenantId, value.taxCode);
      value = { ...value, taxCode, taxRateBps: taxCode.rateBps };
    } else if (('taxRateBps' in value && value.taxRateBps !== current.data.tax_rate_bps)
      || ('taxTreatment' in value && value.taxTreatment !== current.data.tax_treatment)) {
      throw new SalesHttpError(400, 'Select a synced tax code to change the tax treatment.');
    }
    await ensureCategory(db, tenantId, value.categoryId);
    if ('eventReference' in value) await resolveEventTicketReference(db, tenantId, value.eventReference);
  }
  if (type === 'bundles') {
    if ('categoryId' in value && value.categoryId !== current.data.category_id) await ensureCategory(db, tenantId, value.categoryId);
    await ensureBundleProducts(db, tenantId, value.items);
  }
  if (type === 'products') {
    const standard = value.standardPriceMinor ?? Number(current.data.standard_price_minor);
    const minimum = 'minimumPriceMinor' in value ? value.minimumPriceMinor
      : current.data.minimum_price_minor == null ? null : Number(current.data.minimum_price_minor);
    const from = 'availableFrom' in value ? value.availableFrom : current.data.available_from;
    const to = 'availableTo' in value ? value.availableTo : current.data.available_to;
    if (minimum != null && minimum > standard) throw new SalesHttpError(400, 'minimumPriceMinor must not exceed standardPriceMinor');
    if (from && to && Date.parse(from) > Date.parse(to)) throw new SalesHttpError(400, 'availableFrom must not be after availableTo');
  }
  if (type === 'bundles') {
    const selling = value.sellingPriceMinor ?? Number(current.data.selling_price_minor);
    const minimum = 'minimumPriceMinor' in value ? value.minimumPriceMinor
      : current.data.minimum_price_minor == null ? null : Number(current.data.minimum_price_minor);
    const from = 'availableFrom' in value ? value.availableFrom : current.data.available_from;
    const to = 'availableTo' in value ? value.availableTo : current.data.available_to;
    if (minimum != null && minimum > selling) throw new SalesHttpError(400, 'minimumPriceMinor must not exceed sellingPriceMinor');
    if (from && to && Date.parse(from) > Date.parse(to)) throw new SalesHttpError(400, 'availableFrom must not be after availableTo');
    const hydrated = (await hydrateBundles(db, tenantId, [current.data]))[0];
    const merged = { ...hydrated, ...value };
    merged.billingGroups = (await prepareBillingGroups(db, tenantId, merged.billingGroups, merged.items, selling, hydrated.billingGroups))
      .map(({ sourceGroupId, ...group }) => group);
    const result = await db.rpc('update_sales_catalogue_bundle', {
      p_tenant_id: tenantId, p_bundle_id: id, p_expected_updated_at: current.data.updated_at,
      p_record: bundleRow(merged), p_items: merged.items,
      p_actor_id: actor.actorId, p_actor_type: actor.actorType,
    });
    throwDb(result.error);
    if (!result.data) throw new Error('Bundle update returned no record');
    return mapBundle(result.data);
  }
  const complete = type === 'categories' ? categoryRow({ ...mapCategory(current.data), ...value })
    : type === 'products' ? productRow({ ...mapProduct(current.data), ...value })
      : bundleRow({ ...mapBundle(current.data), ...value });
  const result = await db.from(TABLES[type]).update({ ...complete, updated_by: actor.actorId, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('id', id).select('*').single();
  throwDb(result.error);
  if (type === 'bundles' && value.items) {
    await replaceBundleItems(db, tenantId, id, value.items);
  }
  await audit(db, tenantId, actor, `${type.slice(0, -1)}.updated`, type, id, current.data, result.data);
  if (type === 'products') return hydrateProduct(db, tenantId, result.data);
  if (type === 'bundles') return (await hydrateBundles(db, tenantId, [result.data]))[0];
  return mapCategory(result.data);
}

async function prepareBillingGroups(db, tenantId, groups, items, selling, previous = []) {
  const errors = bundleBillingGroupErrors(groups, items, selling);
  if (errors.length) throw new SalesHttpError(400, errors.join('; '));
  if (!groups.length) return [];
  const settings = await getSalesSettings(db, tenantId);
  try { return resolveBillingGroups(groups, settings.billingPresets, previous); }
  catch (error) { throw new SalesHttpError(400, error.message); }
}

export async function setCatalogueActive(db, tenantId, actor, type, id, active) {
  const current = await db.from(TABLES[type]).select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle();
  throwDb(current.error);
  if (!current.data) throw new SalesHttpError(404, 'Catalogue record not found');
  if (!active && type === 'categories') {
    const products = await db.from(TABLES.products).select('id').eq('tenant_id', tenantId)
      .eq('category_id', id).eq('is_active', true).limit(1);
    throwDb(products.error);
    if (products.data?.length) throw new SalesHttpError(409, 'Archive active products in this category first');
  }
  if (!active && type === 'products') {
    const itemResult = await db.from('sales_catalogue_bundle_item').select('bundle_id')
      .eq('tenant_id', tenantId).eq('product_id', id);
    throwDb(itemResult.error);
    const bundleIds = [...new Set((itemResult.data || []).map((item) => item.bundle_id))];
    if (bundleIds.length) {
      const bundles = await db.from(TABLES.bundles).select('id').eq('tenant_id', tenantId)
        .eq('is_active', true).in('id', bundleIds).limit(1);
      throwDb(bundles.error);
      if (bundles.data?.length) throw new SalesHttpError(409, 'Archive active bundles containing this product first');
    }
  }
  if (active && type === 'bundles') {
    const items = await db.from('sales_catalogue_bundle_item').select('*').eq('tenant_id', tenantId).eq('bundle_id', id);
    throwDb(items.error);
    if (!items.data?.length) throw new SalesHttpError(409, 'An empty bundle cannot be restored');
    await ensureBundleProducts(db, tenantId, items.data.map((item) => ({ productId: item.product_id,
      kind: item.component_kind, eventReference: { kind: item.event_reference_kind, eventId: item.event_id, ticketTypeId: item.ticket_type_id } })));
  }
  if (active && type === 'products') {
    await ensureCategory(db, tenantId, current.data.category_id);
    if (current.data.event_reference_kind) {
      await resolveEventTicketReference(db, tenantId, {
        kind: current.data.event_reference_kind,
        eventId: current.data.event_id,
        ticketTypeId: current.data.ticket_type_id,
      });
    }
  }
  const result = await db.from(TABLES[type]).update({
    is_active: active, archived_at: active ? null : new Date().toISOString(),
    archived_by: active ? null : actor.actorId, updated_by: actor.actorId, updated_at: new Date().toISOString(),
  }).eq('tenant_id', tenantId).eq('id', id).select('*').single();
  throwDb(result.error);
  await audit(db, tenantId, actor, `${type.slice(0, -1)}.${active ? 'restored' : 'archived'}`, type, id, current.data, result.data);
  if (type === 'products') return hydrateProduct(db, tenantId, result.data);
  if (type === 'bundles') return (await hydrateBundles(db, tenantId, [result.data]))[0];
  return mapCategory(result.data);
}

export async function reorderCatalogue(db, tenantId, actor, type, ids) {
  const found = await db.from(TABLES[type]).select('id').eq('tenant_id', tenantId).in('id', ids);
  throwDb(found.error);
  if ((found.data || []).length !== ids.length) throw new SalesHttpError(400, 'Reorder contains unknown or cross-workspace records');
  for (let index = 0; index < ids.length; index += 1) {
    const result = await db.from(TABLES[type]).update({
      display_order: index, updated_by: actor.actorId, updated_at: new Date().toISOString(),
    }).eq('tenant_id', tenantId).eq('id', ids[index]);
    throwDb(result.error);
  }
  await audit(db, tenantId, actor, `${type.slice(0, -1)}.reordered`, type, ids[0], null, { ids });
  return { ids };
}
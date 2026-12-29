// Xero invoice pre-flight verification and reassignment for member merges (Option A).
//
// Rules (fail-closed):
// 1. Discover every Xero invoice linked to the source member across local tables
//    (including immutable audit link tables, which are read-only).
// 2. If the source member has zero Xero invoices, no Xero call is required.
// 3. If the source member has >= 1 Xero invoice:
//    - Xero must be connected and reachable.
//    - The target (kept) member must resolve unambiguously to exactly one ACTIVE
//      Xero contact matching their email address. Missing, archived-only, or
//      duplicate/ambiguous contacts block the merge in full.
//    - Every source Xero invoice is inspected live in Xero:
//      * Already assigned to the target Xero contact -> no Xero change needed.
//      * DRAFT / SUBMITTED / AUTHORISED with zero payments, credit notes,
//        prepayments, or overpayments -> eligible for reassignment via Xero API.
//      * PAID, partially paid, credit-noted, VOIDED, DELETED, or otherwise
//        non-reassignable while on another Xero contact -> blocks the merge in
//        full with exact invoice numbers & source contact names so the admin can
//        merge contacts in Xero (Contacts -> Merge) before retrying.
// 4. On execute, pre-flight runs live again and every reassignable invoice is
//    updated in Xero BEFORE any local member/history mutations occur.

import { getValidXeroAccessToken } from './xero.js';
import { xeroRateLimitedFetch } from './xeroRateLimit.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPTIONAL_MISSING_CODES = new Set(['42P01', 'PGRST205', '42703', 'PGRST204']);
const REASSIGNABLE_STATUSES = new Set(['DRAFT', 'SUBMITTED', 'AUTHORISED']);

function cleanStr(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function escapeXeroWhere(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function formatMemberLabel(member) {
  const name = `${member?.first_name || ''} ${member?.last_name || ''}`.trim();
  const email = cleanStr(member?.email);
  if (name && email) return `${name} (${email})`;
  return name || email || member?.id || 'member';
}

async function safeSelect(queryPromise, { optional = false } = {}) {
  const { data, error } = await queryPromise;
  if (!error) return data || [];
  if (optional && OPTIONAL_MISSING_CODES.has(error.code)) return [];
  throw new Error(error.message || 'Database query failed while loading member Xero invoices');
}

/**
 * Collect all unique Xero invoices referenced by the source member across local tables.
 * Returns an array of `{ invoiceId, invoiceNumber, sources }`.
 */
export async function discoverSourceXeroInvoices(db, { tenantId, sourceId }) {
  const byKey = new Map();
  const add = ({ invoiceId, invoiceNumber, source }) => {
    const id = cleanStr(invoiceId);
    const num = cleanStr(invoiceNumber);
    if (!id && !num) return;
    const key = id ? `id:${id.toLowerCase()}` : `num:${num.toLowerCase()}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        invoiceId: id || null,
        invoiceNumber: num || null,
        sources: [source],
      });
    } else {
      const existing = byKey.get(key);
      if (!existing.invoiceId && id) existing.invoiceId = id;
      if (!existing.invoiceNumber && num) existing.invoiceNumber = num;
      if (!existing.sources.includes(source)) existing.sources.push(source);
    }
  };

  const [
    historyRows,
    historicalRows,
    bookingRows,
    complexBookingRows,
    publicPoRows,
    alphaLinkRows,
    betaLinkRows,
    agreementRows,
    planRows,
  ] = await Promise.all([
    safeSelect(
      db.from('member_membership_history')
        .select('id, accounting_provider, accounting_invoice_id, accounting_invoice_number, xero_invoice_id, xero_invoice_number')
        .eq('tenant_id', tenantId)
        .eq('member_id', sourceId),
    ),
    safeSelect(
      db.from('historical_member_invoice')
        .select('id, record_kind, invoice_number, xero_document_id, xero_document_type')
        .eq('tenant_id', tenantId)
        .eq('member_id', sourceId),
      { optional: true },
    ),
    safeSelect(
      db.from('booking')
        .select('id, xero_invoice_id, xero_invoice_number, accounting_invoice_id, accounting_invoice_number')
        .eq('member_id', sourceId),
      { optional: true },
    ),
    safeSelect(
      db.from('complex_event_booking')
        .select('id, xero_invoice_id, xero_invoice_number, accounting_invoice_id, accounting_invoice_number')
        .eq('member_id', sourceId),
      { optional: true },
    ),
    safeSelect(
      db.from('public_invoice_po_billing')
        .select('id, provider, invoice_id, invoice_number')
        .eq('tenant_id', tenantId)
        .eq('member_id', sourceId),
      { optional: true },
    ),
    safeSelect(
      db.from('bnms_dd_alpha_invoice_link')
        .select('xero_invoice_id, xero_invoice_number')
        .eq('tenant_id', tenantId)
        .eq('member_id', sourceId),
      { optional: true },
    ),
    safeSelect(
      db.from('bnms_dd_beta_invoice_link')
        .select('xero_invoice_id, xero_invoice_number')
        .eq('tenant_id', tenantId)
        .eq('member_id', sourceId),
      { optional: true },
    ),
    safeSelect(
      db.from('membership_billing_agreements')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('member_id', sourceId),
      { optional: true },
    ),
    safeSelect(
      db.from('membership_payment_plans')
        .select('id')
        .eq('tenant_id', tenantId)
        .eq('member_id', sourceId),
      { optional: true },
    ),
  ]);

  for (const row of historyRows) {
    const provider = cleanStr(row.accounting_provider).toLowerCase();
    const isXero = provider === 'xero' || (!provider && Boolean(row.xero_invoice_id));
    if (!isXero) continue;
    add({
      invoiceId: row.accounting_invoice_id || row.xero_invoice_id,
      invoiceNumber: row.accounting_invoice_number || row.xero_invoice_number,
      source: 'member_membership_history',
    });
  }

  for (const row of historicalRows) {
    const kind = cleanStr(row.record_kind).toLowerCase();
    const docType = cleanStr(row.xero_document_type).toUpperCase();
    if (kind && kind !== 'invoice' && docType !== 'ACCREC') continue;
    add({
      invoiceId: row.xero_document_id,
      invoiceNumber: row.invoice_number,
      source: 'historical_member_invoice',
    });
  }

  for (const row of bookingRows) {
    if (!row.xero_invoice_id && !row.xero_invoice_number) continue;
    add({
      invoiceId: row.xero_invoice_id || row.accounting_invoice_id,
      invoiceNumber: row.xero_invoice_number || row.accounting_invoice_number,
      source: 'booking',
    });
  }

  for (const row of complexBookingRows) {
    if (!row.xero_invoice_id && !row.xero_invoice_number) continue;
    add({
      invoiceId: row.xero_invoice_id || row.accounting_invoice_id,
      invoiceNumber: row.xero_invoice_number || row.accounting_invoice_number,
      source: 'complex_event_booking',
    });
  }

  for (const row of publicPoRows) {
    if (cleanStr(row.provider).toLowerCase() !== 'xero') continue;
    add({
      invoiceId: row.invoice_id,
      invoiceNumber: row.invoice_number,
      source: 'public_invoice_po_billing',
    });
  }

  for (const row of alphaLinkRows) {
    add({
      invoiceId: row.xero_invoice_id,
      invoiceNumber: row.xero_invoice_number,
      source: 'bnms_dd_alpha_invoice_link',
    });
  }

  for (const row of betaLinkRows) {
    add({
      invoiceId: row.xero_invoice_id,
      invoiceNumber: row.xero_invoice_number,
      source: 'bnms_dd_beta_invoice_link',
    });
  }

  const agreementIds = [...new Set(agreementRows.map(r => r.id).filter(Boolean))];
  const planIds = [...new Set(planRows.map(r => r.id).filter(Boolean))];
  const instalmentPromises = [];
  for (let i = 0; i < agreementIds.length; i += 100) {
    instalmentPromises.push(safeSelect(
      db.from('membership_instalment_invoices')
        .select('id, accounting_provider, accounting_invoice_id, accounting_invoice_number, xero_invoice_id, xero_invoice_number')
        .eq('tenant_id', tenantId)
        .in('billing_agreement_id', agreementIds.slice(i, i + 100)),
      { optional: true },
    ));
  }
  for (let i = 0; i < planIds.length; i += 100) {
    instalmentPromises.push(safeSelect(
      db.from('membership_instalment_invoices')
        .select('id, accounting_provider, accounting_invoice_id, accounting_invoice_number, xero_invoice_id, xero_invoice_number')
        .eq('tenant_id', tenantId)
        .in('plan_id', planIds.slice(i, i + 100)),
      { optional: true },
    ));
  }
  if (instalmentPromises.length) {
    const batches = await Promise.all(instalmentPromises);
    for (const batch of batches) {
      for (const row of batch) {
        const provider = cleanStr(row.accounting_provider).toLowerCase();
        const isXero = provider === 'xero' || (!provider && Boolean(row.xero_invoice_id));
        if (!isXero) continue;
        add({
          invoiceId: row.accounting_invoice_id || row.xero_invoice_id,
          invoiceNumber: row.accounting_invoice_number || row.xero_invoice_number,
          source: 'membership_instalment_invoices',
        });
      }
    }
  }

  // Merge any num-only entries that match an id-backed entry by invoiceNumber.
  const idEntries = [...byKey.values()].filter(e => e.invoiceId);
  const byNumber = new Map(
    idEntries.filter(e => e.invoiceNumber).map(e => [e.invoiceNumber.toLowerCase(), e]),
  );
  const result = [...idEntries];
  for (const entry of byKey.values()) {
    if (entry.invoiceId) continue;
    const match = entry.invoiceNumber && byNumber.get(entry.invoiceNumber.toLowerCase());
    if (match) {
      for (const s of entry.sources) {
        if (!match.sources.includes(s)) match.sources.push(s);
      }
    } else {
      result.push(entry);
    }
  }
  return result;
}

async function xeroJson(response, label) {
  const contentType = response.headers?.get?.('content-type') || '';
  if (!response.ok) {
    let detail = '';
    if (contentType.includes('application/json')) {
      const data = await response.json().catch(() => null);
      const valErrors = data?.Elements?.flatMap(e => (e.ValidationErrors || []).map(v => v.Message)).filter(Boolean);
      detail = valErrors?.length ? valErrors.join('; ') : (data?.Message || JSON.stringify(data || {}).slice(0, 300));
    } else {
      detail = (await response.text().catch(() => '')).slice(0, 300);
    }
    const err = new Error(`[Xero ${label}] HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
    err.status = response.status;
    err.xeroDetail = detail;
    throw err;
  }
  return response.json();
}

/**
 * Strictly resolve the target member's Xero contact by email address.
 * Never auto-creates a contact; blocks on missing, archived-only, or ambiguous matches.
 */
export async function resolveTargetXeroContact({ target, accessToken, xeroTenantId, fetcher = xeroRateLimitedFetch }) {
  const email = cleanStr(target?.email).toLowerCase();
  const label = formatMemberLabel(target);
  if (!email) {
    return {
      ok: false,
      code: 'XERO_TARGET_EMAIL_MISSING',
      status: 409,
      error: `Cannot verify Xero contact: the kept member (${label}) has no email address. Add an email address and matching active Xero contact before merging.`,
    };
  }

  const where = `EmailAddress!=null AND EmailAddress.ToLower()=="${escapeXeroWhere(email)}"`;
  const url = `https://api.xero.com/api.xro/2.0/Contacts?where=${encodeURIComponent(where)}&includeArchived=true`;
  const resp = await fetcher(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'xero-tenant-id': xeroTenantId,
      Accept: 'application/json',
    },
  });
  const data = await xeroJson(resp, 'merge-target-contact');
  const contacts = Array.isArray(data?.Contacts) ? data.Contacts : [];

  const exactEmailMatches = contacts.filter(
    c => cleanStr(c.EmailAddress).toLowerCase() === email,
  );
  const activeMatches = exactEmailMatches.filter(
    c => cleanStr(c.ContactStatus).toUpperCase() !== 'ARCHIVED',
  );
  const archivedMatches = exactEmailMatches.filter(
    c => cleanStr(c.ContactStatus).toUpperCase() === 'ARCHIVED',
  );

  if (activeMatches.length === 1) {
    const c = activeMatches[0];
    return {
      ok: true,
      contact: {
        contactId: c.ContactID,
        name: c.Name || label,
        email: c.EmailAddress || email,
        status: c.ContactStatus || 'ACTIVE',
      },
    };
  }

  if (activeMatches.length > 1) {
    const names = activeMatches.map(c => `"${c.Name || c.ContactID}"`).join(', ');
    return {
      ok: false,
      code: 'XERO_TARGET_CONTACT_AMBIGUOUS',
      status: 409,
      matches: activeMatches.map(c => ({ contactId: c.ContactID, name: c.Name, email: c.EmailAddress, status: c.ContactStatus })),
      error: `Target member ${label} matches ${activeMatches.length} active Xero contacts (${names}). Merge or archive the duplicate contact in Xero so only one active contact uses ${email}, then retry the merge.`,
    };
  }

  if (archivedMatches.length > 0) {
    const names = archivedMatches.map(c => `"${c.Name || c.ContactID}"`).join(', ');
    return {
      ok: false,
      code: 'XERO_TARGET_CONTACT_ARCHIVED',
      status: 409,
      error: `The Xero contact for target member ${label} is archived in Xero (${names}). Restore or create a single active Xero contact with email ${email} before merging.`,
    };
  }

  return {
    ok: false,
    code: 'XERO_TARGET_CONTACT_NOT_FOUND',
    status: 409,
    error: `No active Xero contact was found for target member ${label}. Create or update their contact in Xero with email ${email} before attempting to merge.`,
  };
}

/**
 * Determine whether Xero's API permits reassigning Contact on an invoice.
 */
export function classifyXeroInvoiceReassignability(invoice) {
  const status = cleanStr(invoice?.Status).toUpperCase();
  const amountPaid = Number(invoice?.AmountPaid || 0);
  const amountCredited = Number(invoice?.AmountCredited || 0);
  const hasPayments = Array.isArray(invoice?.Payments) && invoice.Payments.length > 0;
  const hasCreditNotes = Array.isArray(invoice?.CreditNotes) && invoice.CreditNotes.length > 0;
  const hasPrepayments = Array.isArray(invoice?.Prepayments) && invoice.Prepayments.length > 0;
  const hasOverpayments = Array.isArray(invoice?.Overpayments) && invoice.Overpayments.length > 0;

  if (!REASSIGNABLE_STATUSES.has(status)) {
    return { reassignable: false, reason: `Invoice status is ${status || 'UNKNOWN'}` };
  }
  if (amountPaid > 0 || hasPayments) {
    return { reassignable: false, reason: 'Invoice has payments allocated' };
  }
  if (amountCredited > 0 || hasCreditNotes) {
    return { reassignable: false, reason: 'Invoice has credit notes allocated' };
  }
  if (hasPrepayments || hasOverpayments) {
    return { reassignable: false, reason: 'Invoice has prepayments or overpayments allocated' };
  }
  return { reassignable: true, reason: null };
}

async function fetchLiveXeroInvoice({ invoiceRef, accessToken, xeroTenantId, fetcher }) {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'xero-tenant-id': xeroTenantId,
    Accept: 'application/json',
  };
  if (invoiceRef.invoiceId && UUID_RE.test(invoiceRef.invoiceId)) {
    const resp = await fetcher(
      `https://api.xero.com/api.xro/2.0/Invoices/${encodeURIComponent(invoiceRef.invoiceId)}`,
      { method: 'GET', headers },
    );
    const data = await xeroJson(resp, 'merge-invoice-get');
    return (data?.Invoices || [])[0] || null;
  }
  if (invoiceRef.invoiceNumber) {
    const resp = await fetcher(
      `https://api.xero.com/api.xro/2.0/Invoices?InvoiceNumbers=${encodeURIComponent(invoiceRef.invoiceNumber)}`,
      { method: 'GET', headers },
    );
    const data = await xeroJson(resp, 'merge-invoice-by-number');
    const list = data?.Invoices || [];
    if (list.length > 1) {
      throw new Error(`Multiple Xero invoices matched number ${invoiceRef.invoiceNumber}`);
    }
    return list[0] || null;
  }
  return null;
}

/**
 * Read-only Option A pre-flight verification for merging source -> target.
 */
export async function preflightMemberMergeXeroInvoices({
  db,
  tenantId,
  source,
  target,
  getXeroToken = getValidXeroAccessToken,
  fetcher = xeroRateLimitedFetch,
}) {
  let invoiceRefs;
  try {
    invoiceRefs = await discoverSourceXeroInvoices(db, { tenantId, sourceId: source.id });
  } catch (err) {
    return {
      ok: false,
      blocked: true,
      code: 'XERO_LOCAL_DISCOVERY_FAILED',
      status: 503,
      invoiceCount: null,
      targetContact: null,
      alreadyOnTarget: [],
      reassignable: [],
      blockingInvoices: [],
      error: `Could not verify source member Xero invoices: ${err.message}. Merge is blocked until verification succeeds.`,
    };
  }

  if (invoiceRefs.length === 0) {
    return {
      ok: true,
      blocked: false,
      code: null,
      status: 200,
      invoiceCount: 0,
      targetContact: null,
      alreadyOnTarget: [],
      reassignable: [],
      blockingInvoices: [],
      error: null,
    };
  }

  let accessToken;
  let xeroTenantId;
  try {
    const token = await getXeroToken(tenantId);
    accessToken = token?.accessToken;
    xeroTenantId = token?.tenantId;
    if (!accessToken || !xeroTenantId) throw new Error('Missing Xero access token or Xero organisation ID');
  } catch (err) {
    return {
      ok: false,
      blocked: true,
      code: 'XERO_UNAVAILABLE',
      status: 503,
      invoiceCount: invoiceRefs.length,
      targetContact: null,
      alreadyOnTarget: [],
      reassignable: [],
      blockingInvoices: [],
      error: `This member has ${invoiceRefs.length} Xero invoice${invoiceRefs.length === 1 ? '' : 's'}, but Xero could not be reached (${err.message}). Reconnect Xero before merging.`,
    };
  }

  let contactResolution;
  try {
    contactResolution = await resolveTargetXeroContact({ target, accessToken, xeroTenantId, fetcher });
  } catch (err) {
    return {
      ok: false,
      blocked: true,
      code: 'XERO_CONTACT_LOOKUP_FAILED',
      status: 503,
      invoiceCount: invoiceRefs.length,
      targetContact: null,
      alreadyOnTarget: [],
      reassignable: [],
      blockingInvoices: [],
      error: `Could not verify the kept member's contact in Xero (${err.message}). Retry once Xero is reachable.`,
    };
  }

  if (!contactResolution.ok) {
    return {
      ok: false,
      blocked: true,
      code: contactResolution.code,
      status: contactResolution.status || 409,
      invoiceCount: invoiceRefs.length,
      targetContact: null,
      alreadyOnTarget: [],
      reassignable: [],
      blockingInvoices: [],
      error: contactResolution.error,
    };
  }

  const targetContact = contactResolution.contact;
  const alreadyOnTarget = [];
  const reassignable = [];
  const blockingInvoices = [];

  for (const ref of invoiceRefs) {
    let liveInvoice;
    try {
      liveInvoice = await fetchLiveXeroInvoice({ invoiceRef: ref, accessToken, xeroTenantId, fetcher });
    } catch (err) {
      blockingInvoices.push({
        invoiceId: ref.invoiceId,
        invoiceNumber: ref.invoiceNumber || ref.invoiceId,
        status: 'LOOKUP_ERROR',
        currentContactId: null,
        currentContactName: null,
        reason: `Could not retrieve invoice from Xero (${err.message})`,
      });
      continue;
    }

    if (!liveInvoice) {
      blockingInvoices.push({
        invoiceId: ref.invoiceId,
        invoiceNumber: ref.invoiceNumber || ref.invoiceId,
        status: 'NOT_FOUND',
        currentContactId: null,
        currentContactName: null,
        reason: 'Invoice not found in Xero',
      });
      continue;
    }

    const invoiceId = liveInvoice.InvoiceID || ref.invoiceId;
    const invoiceNumber = liveInvoice.InvoiceNumber || ref.invoiceNumber || invoiceId;
    const currentContactId = liveInvoice.Contact?.ContactID || null;
    const currentContactName = liveInvoice.Contact?.Name || null;
    const status = cleanStr(liveInvoice.Status).toUpperCase();

    if (currentContactId && currentContactId === targetContact.contactId) {
      alreadyOnTarget.push({ invoiceId, invoiceNumber, status });
      continue;
    }

    const check = classifyXeroInvoiceReassignability(liveInvoice);
    if (check.reassignable) {
      reassignable.push({
        invoiceId,
        invoiceNumber,
        status,
        currentContactId,
        currentContactName,
      });
    } else {
      blockingInvoices.push({
        invoiceId,
        invoiceNumber,
        status,
        amountPaid: Number(liveInvoice.AmountPaid || 0),
        amountCredited: Number(liveInvoice.AmountCredited || 0),
        currentContactId,
        currentContactName,
        reason: check.reason,
      });
    }
  }

  if (blockingInvoices.length > 0) {
    const contactNames = [...new Set(blockingInvoices.map(i => i.currentContactName).filter(Boolean))];
    const sample = blockingInvoices.slice(0, 5).map(i => `${i.invoiceNumber} (${i.status})`).join(', ');
    const more = blockingInvoices.length > 5 ? ` and ${blockingInvoices.length - 5} more` : '';
    const hasLookupFailure = blockingInvoices.some(i => i.status === 'LOOKUP_ERROR' || i.status === 'NOT_FOUND');
    const contactHint = contactNames.length
      ? ` In Xero, go to Contacts → Merge to merge ${contactNames.map(n => `"${n}"`).join(', ')} into "${targetContact.name}" first, then retry the merge.`
      : ` Update or merge the source contact into "${targetContact.name}" in Xero first, then retry the merge.`;
    return {
      ok: false,
      blocked: true,
      code: hasLookupFailure ? 'XERO_INVOICE_VERIFICATION_FAILED' : 'XERO_INVOICES_NOT_REASSIGNABLE',
      status: hasLookupFailure ? 503 : 409,
      invoiceCount: invoiceRefs.length,
      targetContact,
      alreadyOnTarget,
      reassignable,
      blockingInvoices,
      error: `Merge blocked: ${blockingInvoices.length} Xero invoice${blockingInvoices.length === 1 ? '' : 's'} cannot be reassigned via the Xero API (${sample}${more}).${hasLookupFailure ? ' Check Xero and retry.' : contactHint}`,
    };
  }

  return {
    ok: true,
    blocked: false,
    code: null,
    status: 200,
    invoiceCount: invoiceRefs.length,
    targetContact,
    alreadyOnTarget,
    reassignable,
    blockingInvoices: [],
    error: null,
    _credentials: { accessToken, xeroTenantId },
  };
}

/**
 * Execute Option A Xero invoice reassignment BEFORE local member/history mutations.
 * Re-runs live pre-flight; aborts with zero local changes if blocked or if Xero
 * rejects any invoice update (e.g. accounting period lock date).
 */
export async function reassignMemberXeroInvoices({
  db,
  tenantId,
  source,
  target,
  getXeroToken = getValidXeroAccessToken,
  fetcher = xeroRateLimitedFetch,
}) {
  const preflight = await preflightMemberMergeXeroInvoices({
    db, tenantId, source, target, getXeroToken, fetcher,
  });

  const publicPreflight = { ...preflight };
  delete publicPreflight._credentials;

  if (!preflight.ok || preflight.blocked) {
    return {
      ok: false,
      status: preflight.status || 409,
      error: preflight.error || 'Xero invoice verification blocked this merge.',
      preflight: publicPreflight,
      reassignedInvoices: [],
      alreadyOnTargetInvoices: preflight.alreadyOnTarget || [],
    };
  }

  if (!preflight.reassignable.length) {
    return {
      ok: true,
      status: 200,
      targetContact: preflight.targetContact,
      reassignedInvoices: [],
      alreadyOnTargetInvoices: preflight.alreadyOnTarget || [],
      preflight: publicPreflight,
    };
  }

  const { accessToken, xeroTenantId } = preflight._credentials;
  const targetContactId = preflight.targetContact.contactId;
  const reassignedInvoices = [];

  for (const inv of preflight.reassignable) {
    try {
      const resp = await fetcher(
        `https://api.xero.com/api.xro/2.0/Invoices/${encodeURIComponent(inv.invoiceId)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'xero-tenant-id': xeroTenantId,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            Invoices: [{
              InvoiceID: inv.invoiceId,
              Contact: { ContactID: targetContactId },
            }],
          }),
        },
      );
      const data = await xeroJson(resp, 'merge-invoice-reassign');
      const updated = (data?.Invoices || []).find(row => row.InvoiceID === inv.invoiceId) || data?.Invoices?.[0];
      if (!updated || updated.HasValidationErrors || updated.Contact?.ContactID !== targetContactId) {
        const valMsg = (updated?.ValidationErrors || []).map(v => v.Message).filter(Boolean).join('; ');
        throw new Error(valMsg || 'Xero did not confirm the updated invoice contact');
      }
      reassignedInvoices.push({
        invoiceId: inv.invoiceId,
        invoiceNumber: inv.invoiceNumber,
        status: updated.Status || inv.status,
      });
    } catch (err) {
      const partialNote = reassignedInvoices.length
        ? ` (${reassignedInvoices.length} earlier invoice${reassignedInvoices.length === 1 ? '' : 's'} were already reassigned to "${preflight.targetContact.name}" in Xero: ${reassignedInvoices.map(i => i.invoiceNumber).join(', ')}.)`
        : '';
      return {
        ok: false,
        status: 409,
        error: `Merge blocked: Xero rejected reassigning invoice ${inv.invoiceNumber} to "${preflight.targetContact.name}" (${err.xeroDetail || err.message}). No local member records were changed.${partialNote} Update Xero and retry the merge.`,
        failedInvoice: inv,
        reassignedInvoices,
        alreadyOnTargetInvoices: preflight.alreadyOnTarget || [],
        preflight: publicPreflight,
      };
    }
  }

  return {
    ok: true,
    status: 200,
    targetContact: preflight.targetContact,
    reassignedInvoices,
    alreadyOnTargetInvoices: preflight.alreadyOnTarget || [],
    preflight: publicPreflight,
  };
}

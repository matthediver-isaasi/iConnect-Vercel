import { getValidXeroAccessToken } from './xero.js';
import { xeroRateLimitedFetch as defaultFetch } from './xeroRateLimit.js';
import { PAYOUT_SOURCES } from '../../shared/stripePayoutReport.mjs';
import { invoicingAddressError } from '../../shared/invoicingAddress.js';
import { unifiedBookingChoices } from './unifiedBookingContract.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SOURCE_LABELS = {
  form_submission: 'Form submission',
  booking: 'Event booking',
  complex_event_booking: 'Conference booking',
  member_membership_history: 'Individual membership',
  organisation_membership_history: 'Organisation membership',
  training_fund_purchase: 'Training fund purchase',
  membership_instalment_invoices: 'Monthly membership instalment',
};

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function fullName(first, last) {
  return [clean(first), clean(last)].filter(Boolean).join(' ');
}

function escapeXeroWhere(value) {
  return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function extractFormContact(submission, member) {
  const data = submission?.data && typeof submission.data === 'object' ? submission.data : {};
  const email = clean(member?.email)
    || clean(data.email)
    || clean(data.Email)
    || clean(data.email_address)
    || clean(data.contact_email)
    || clean(submission?.submitter_email);
  const name = fullName(member?.first_name, member?.last_name)
    || fullName(data.first_name || data.firstName, data.last_name || data.lastName)
    || clean(data.full_name || data.fullName || data.name || data.Name);
  return { name: name || null, email: email || null };
}

async function lookupRecord(db, tenantId, source, reference) {
  if (!PAYOUT_SOURCES.includes(source)) return null;
  const ref = clean(reference);
  if (!ref) return null;

  if (source === 'booking' || source === 'complex_event_booking') {
    if (UUID_RE.test(ref)) {
      const { data, error } = await db
        .from(source)
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('id', ref)
        .maybeSingle();
      if (error) throw new Error(`Could not load ${source} record.`);
      return data;
    }
    // Try booking_reference first, then booking_group_reference (taking the first
    // row for multi-attendee groups so .maybeSingle() never fails on group refs).
    const byRef = await db
      .from(source)
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('booking_reference', ref)
      .order('created_at', { ascending: true })
      .limit(1);
    if (byRef.error) throw new Error(`Could not load ${source} record.`);
    if (byRef.data?.[0]) return byRef.data[0];

    const byGroup = await db
      .from(source)
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('booking_group_reference', ref)
      .order('created_at', { ascending: true })
      .limit(1);
    if (byGroup.error) throw new Error(`Could not load ${source} record.`);
    return byGroup.data?.[0] || null;
  }

  if (!UUID_RE.test(ref)) return null;
  const { data, error } = await db
    .from(source)
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', ref)
    .maybeSingle();
  if (error) throw new Error(`Could not load ${source} record.`);
  return data;
}

async function lookupMember(db, tenantId, memberId) {
  if (!memberId || !UUID_RE.test(memberId)) return null;
  const { data } = await db
    .from('member')
    .select('id, first_name, last_name, email')
    .eq('tenant_id', tenantId)
    .eq('id', memberId)
    .maybeSingle();
  return data || null;
}

async function lookupOrganization(db, tenantId, orgId) {
  if (!orgId || !UUID_RE.test(orgId)) return null;
  const { data } = await db
    .from('organization')
    .select('id, name, email, billing_email')
    .eq('tenant_id', tenantId)
    .eq('id', orgId)
    .maybeSingle();
  return data || null;
}

async function lookupBillingAgreement(db, tenantId, agreementId) {
  if (!agreementId || !UUID_RE.test(agreementId)) return null;
  const { data } = await db
    .from('membership_billing_agreements')
    .select('id, member_id, organization_id')
    .eq('tenant_id', tenantId)
    .eq('id', agreementId)
    .maybeSingle();
  return data || null;
}

export function formatAccountingQueueError(code) {
  const raw = clean(code);
  if (!raw) return null;
  if (raw.includes('XERO_CONTACT_IDENTITY_REVIEW_REQUIRED')) {
    return 'Blocked in Xero contact check: a Xero contact with this name exists with a different email address. Update the email in Xero or iConnect so they match, then retry.';
  }
  if (raw.includes('QUOTE_ACCOUNTING_EXISTING_INVOICE_REQUIRES_REVIEW')) {
    return 'Blocked: a matching invoice already exists in Xero for this contact and amount. Review Xero before creating another invoice.';
  }
  if (raw.includes('QUOTE_ACCOUNTING_PURCHASER_CHANGED_REVIEW_REQUIRED')) {
    return 'Blocked: the member name or email changed after payment was taken. Review the membership record before invoicing.';
  }
  if (raw.includes('ACCOUNTING_QUEUE_SOURCE_OR_BINDING_UNAVAILABLE')) {
    return 'Blocked: accounting connection or source record could not be verified.';
  }
  return raw;
}

export function formatEventInvoiceReason(code, { contact = null, hasMember = false } = {}) {
  const raw = clean(code);
  if (!raw) return null;
  if (raw === 'invoice_address_required') {
    const steps = [
      contact?.email
        ? `Option 1: Create the contact in Xero with email ${contact.email} (matching the booking contact), then click Retry invoice now.`
        : 'Option 1: Create the billing contact in Xero with the matching email address, then click Retry invoice now.',
      hasMember
        ? 'Option 2: Add a complete invoicing address (street, city, postcode, and country) on the member record in iConnect, then click Retry invoice now.'
        : 'Option 2: Add a complete invoicing address (street, city, postcode, and country) for the payer in Xero, then click Retry invoice now.',
    ];
    return {
      summary: 'No matching Xero contact was found and creating a new Xero contact requires a complete billing address (street, city, postcode, country), which was missing.',
      steps,
    };
  }
  if (raw === 'invoice_customer_identity_unverified') {
    return {
      summary: 'Xero contact identity could not be verified — either an existing Xero contact with this name has a different email address, or multiple conflicting contacts were found.',
      steps: [
        'Review the Xero contact check below and ensure the contact name and email address match in Xero and iConnect.',
        'If the contact is archived in Xero, unarchive it or update the active contact email.',
        'Once resolved, click Retry invoice now.',
      ],
    };
  }
  if (raw === 'invoice_address_policy_binding_invalid') {
    return {
      summary: 'The saved invoicing address policy binding did not match the current Xero connection or member record.',
      steps: [
        'Verify the workspace Xero connection is active and connected to the expected Xero organisation.',
        'Review the member invoicing address, then click Retry invoice now.',
      ],
    };
  }
  if (raw === 'snapshot_unavailable') {
    return {
      summary: 'Frozen checkout invoice evidence was unavailable for automatic invoicing and cannot be blindly retried.',
      steps: [
        'Verify in Xero whether an invoice already exists for this booking.',
        'If not, create the invoice manually in Xero or contact support for a reviewed historical backfill.',
      ],
    };
  }
  if (raw === 'booking_or_lease_changed') {
    return {
      summary: 'The booking or invoice recovery lease changed while invoicing was in progress.',
      steps: [
        'Confirm the booking is still active and has no existing invoice in Xero.',
        'If no invoice exists in Xero, click Retry invoice now.',
      ],
    };
  }
  if (raw === 'payment_creation_ambiguous') {
    return {
      summary: 'The Xero invoice was created, but recording the card payment against it did not return a confirmed response. Recovery paused to avoid double-posting a payment.',
      steps: [
        'Review the live Xero invoice check below to confirm whether the invoice is still unpaid or already paid in Xero.',
        'If Xero confirms the invoice is unpaid (Amount Paid £0) or already paid in full, use the action button below to finish recording and linking the invoice.',
      ],
    };
  }
  if (raw === 'invoice_settlement_mismatch') {
    return {
      summary: 'The Xero invoice already exists, but its paid or due balance in Xero did not match the expected card settlement (for example, it was already paid manually or edited in Xero). Recovery paused to avoid posting a duplicate payment.',
      steps: [
        'Review the live Xero invoice check below to see the invoice number, Xero status, and any payments already recorded.',
        'If Xero confirms it is already paid in full for the exact amount, click Confirm paid & link invoice. If it is now unpaid for the full amount, click Record payment & link invoice.',
        'If the invoice is voided, part-paid, or has a different total in Xero, reconcile it in Xero first and then click Re-check Xero & status.',
      ],
    };
  }
  if (raw === 'invoice_evidence_mismatch') {
    return {
      summary: 'A matching Xero invoice already exists, but its contact, currency, or total in Xero did not match the original booking snapshot.',
      steps: [
        'Review the live Xero invoice check below and compare the invoice details in Xero against this booking.',
        'If the invoice was edited or voided in Xero, reconcile it in Xero and click Re-check Xero & status.',
      ],
    };
  }
  return {
    summary: `Invoice recovery paused (${raw.replace(/_/g, ' ')}).`,
    steps: [
      'Review the Xero checks below and confirm whether an invoice already exists in Xero.',
      'Once any blocker is resolved, click Re-check Xero & status.',
    ],
  };
}

async function lookupEventInvoiceRecovery(db, tenantId, source, bookingGroupReference) {
  const groupRef = clean(bookingGroupReference);
  if (!groupRef || !['booking', 'complex_event_booking'].includes(source)) return null;
  try {
    const { data, error } = await db
      .from('event_invoice_recovery')
      .select('id, source, booking_group_reference, status, reason_code, attempts, invoice_id, invoice_number, payment_id, invoice_write_started_at, payment_write_started_at, next_attempt_at, updated_at, snapshot')
      .eq('tenant_id', tenantId)
      .eq('source', source)
      .eq('booking_group_reference', groupRef)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return null;
    return data || null;
  } catch {
    return null;
  }
}

export async function inspectXeroRecoveryInvoice({
  invoiceId,
  expectedAmount = null,
  tenantId,
  xeroDeps = {},
}) {
  const cleanId = clean(invoiceId);
  if (!cleanId) return null;

  const deadlineAt = Date.now() + 5000;
  let credentials;
  try {
    credentials = await (xeroDeps.token || getValidXeroAccessToken)(tenantId, {
      timeoutMs: 2000,
      deadlineAt,
      signal: AbortSignal.timeout(5000),
      requireEnabled: true,
    });
  } catch {
    return {
      status: 'unavailable',
      invoiceId: cleanId,
      summary: 'Could not verify the invoice in Xero right now.',
    };
  }

  if (!credentials?.accessToken || !credentials?.tenantId || credentials.tenantId === 'PENDING_SELECTION') {
    return {
      status: 'unavailable',
      invoiceId: cleanId,
      summary: 'Xero is not connected for this workspace.',
    };
  }

  const fetcher = xeroDeps.fetch || defaultFetch;
  try {
    const url = `https://api.xero.com/api.xro/2.0/Invoices/${encodeURIComponent(cleanId)}`;
    const resp = await fetcher(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        'xero-tenant-id': credentials.tenantId,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(Math.max(1, Math.min(4000, deadlineAt - Date.now()))),
    });
    if (!resp.ok) {
      return {
        status: 'unavailable',
        invoiceId: cleanId,
        summary: `Xero returned HTTP ${resp.status} while checking the invoice.`,
      };
    }
    const data = await resp.json();
    const inv = Array.isArray(data?.Invoices) ? data.Invoices[0] : null;
    if (!inv?.InvoiceID) {
      return {
        status: 'not_found',
        invoiceId: cleanId,
        summary: 'Invoice was not found in Xero.',
      };
    }

    const invStatus = clean(inv.Status).toUpperCase() || 'UNKNOWN';
    const total = Number(inv.Total ?? 0);
    const amountPaid = Number(inv.AmountPaid ?? 0);
    const amountDue = Number(inv.AmountDue ?? 0);
    const rawPayments = Array.isArray(inv.Payments) ? inv.Payments : [];
    const activePayments = rawPayments
      .filter((p) => clean(p?.Status).toUpperCase() !== 'DELETED')
      .map((p) => ({
        paymentId: p.PaymentID || null,
        amount: Number(p.Amount ?? 0),
        date: p.DateString || p.Date || null,
        reference: clean(p.Reference) || null,
        status: clean(p.Status).toUpperCase() || 'AUTHORISED',
      }));

    const expected = expectedAmount != null && Number.isFinite(Number(expectedAmount))
      ? Number(expectedAmount)
      : null;
    const amountsMatchExpected = expected === null || Math.abs(total - expected) < 0.005;

    let checkStatus = 'mismatch';
    let summary = `Xero invoice ${inv.InvoiceNumber || cleanId} is ${invStatus} (Total ${total.toFixed(2)}, Paid ${amountPaid.toFixed(2)}, Due ${amountDue.toFixed(2)}).`;

    if (invStatus === 'VOIDED' || invStatus === 'DELETED') {
      checkStatus = 'voided_or_deleted';
      summary = `Xero invoice ${inv.InvoiceNumber || cleanId} is ${invStatus} in Xero and cannot be automatically paid.`;
    } else if (
      invStatus === 'AUTHORISED'
      && amountPaid === 0
      && activePayments.length === 0
      && amountsMatchExpected
      && Math.abs(amountDue - total) < 0.005
    ) {
      checkStatus = 'unpaid_safe_to_pay';
      summary = `Xero confirms ${inv.InvoiceNumber || cleanId} is AUTHORISED with no payment recorded yet (Amount Due ${amountDue.toFixed(2)}). Safe to record the card payment and link the invoice.`;
    } else if (
      invStatus === 'PAID'
      && amountDue === 0
      && amountsMatchExpected
      && Math.abs(amountPaid - total) < 0.005
    ) {
      checkStatus = 'already_paid';
      summary = `Xero confirms ${inv.InvoiceNumber || cleanId} is already PAID in full (${amountPaid.toFixed(2)}).`;
    }

    return {
      status: checkStatus,
      invoiceId: inv.InvoiceID,
      invoiceNumber: clean(inv.InvoiceNumber) || null,
      xeroStatus: invStatus,
      currency: clean(inv.CurrencyCode) || null,
      total,
      amountPaid,
      amountDue,
      payments: activePayments,
      summary,
    };
  } catch {
    return {
      status: 'unavailable',
      invoiceId: cleanId,
      summary: 'Could not reach Xero to verify the invoice right now.',
    };
  }
}

async function lookupAccountingRequest(db, tenantId, sourceType, sourceId) {
  if (!sourceId) return null;
  const sourceTypes = sourceType === 'member_membership_history'
    ? ['member_membership_history', 'stripe_member_quote']
    : [sourceType];
  try {
    const { data, error } = await db
      .from('accounting_request_queue')
      .select('id, source_type, state, last_error, attempts, next_attempt_at, updated_at')
      .eq('tenant_id', tenantId)
      .in('source_type', sourceTypes)
      .eq('source_id', sourceId)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return null;
    return data || null;
  } catch {
    return null;
  }
}

async function fetchXeroContacts(where, credentials, fetcher, deadlineAt) {
  const url = `https://api.xero.com/api.xro/2.0/Contacts?where=${encodeURIComponent(where)}&includeArchived=true`;
  const resp = await fetcher(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${credentials.accessToken}`,
      'xero-tenant-id': credentials.tenantId,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(Math.max(1, Math.min(3500, deadlineAt - Date.now()))),
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  return Array.isArray(data?.Contacts) ? data.Contacts : [];
}

function summarizeXeroContact(c) {
  return {
    contactId: c.ContactID || null,
    name: clean(c.Name) || null,
    email: clean(c.EmailAddress) || null,
    status: clean(c.ContactStatus).toUpperCase() || 'ACTIVE',
  };
}

export async function inspectXeroContact({ name, email, tenantId, xeroDeps = {} }) {
  const iconnectName = clean(name) || null;
  const iconnectEmail = clean(email) || null;
  if (!iconnectEmail && !iconnectName) {
    return {
      status: 'no_contact_details',
      iconnectName,
      iconnectEmail,
      xeroContacts: [],
      summary: 'No customer name or email is saved on this iConnect record.',
    };
  }

  const deadlineAt = Date.now() + 5000;
  let credentials;
  try {
    credentials = await (xeroDeps.token || getValidXeroAccessToken)(tenantId, {
      timeoutMs: 2000,
      deadlineAt,
      signal: AbortSignal.timeout(5000),
      requireEnabled: true,
    });
  } catch {
    return {
      status: 'unavailable',
      iconnectName,
      iconnectEmail,
      xeroContacts: [],
      summary: 'Could not check Xero right now.',
    };
  }

  if (!credentials?.accessToken || !credentials?.tenantId || credentials.tenantId === 'PENDING_SELECTION') {
    return {
      status: 'unavailable',
      iconnectName,
      iconnectEmail,
      xeroContacts: [],
      summary: 'Could not check Xero right now.',
    };
  }

  const fetcher = xeroDeps.fetch || defaultFetch;
  try {
    let raw = null;
    if (iconnectEmail) {
      const where = `EmailAddress!=null AND EmailAddress.ToLower()=="${escapeXeroWhere(iconnectEmail.toLowerCase())}"`;
      raw = await fetchXeroContacts(where, credentials, fetcher, deadlineAt);
    }
    if ((!raw || raw.length === 0) && iconnectName && Date.now() < deadlineAt) {
      const where = `Name=="${escapeXeroWhere(iconnectName)}"`;
      raw = await fetchXeroContacts(where, credentials, fetcher, deadlineAt);
    }
    if (raw === null) {
      return {
        status: 'unavailable',
        iconnectName,
        iconnectEmail,
        xeroContacts: [],
        summary: 'Xero did not return contact details in time.',
      };
    }

    const contacts = raw.map(summarizeXeroContact);
    if (!contacts.length) {
      return {
        status: 'not_found',
        iconnectName,
        iconnectEmail,
        xeroContacts: [],
        summary: 'No matching contact in Xero yet — retrying will create one using the iConnect name.',
      };
    }

    const active = contacts.filter((c) => c.status !== 'ARCHIVED');
    const archived = contacts.filter((c) => c.status === 'ARCHIVED');

    if (active.length === 0 && archived.length > 0) {
      return {
        status: 'archived',
        iconnectName,
        iconnectEmail,
        xeroContacts: archived,
        summary: 'This contact is Archived in Xero. Restore it in Xero, then retry the invoice.',
      };
    }

    if (active.length > 1) {
      return {
        status: 'multiple_contacts',
        iconnectName,
        iconnectEmail,
        xeroContacts: active,
        summary: 'Multiple active contacts in Xero match this email. Merge or archive duplicates in Xero, then retry.',
      };
    }

    const primary = active[0];
    const namesMatch = iconnectName && primary.name
      && primary.name.toLowerCase() === iconnectName.toLowerCase();
    const emailsMatch = iconnectEmail && primary.email
      && primary.email.toLowerCase() === iconnectEmail.toLowerCase();

    if (iconnectEmail && !emailsMatch) {
      return {
        status: 'email_mismatch',
        iconnectName,
        iconnectEmail,
        xeroContacts: [primary],
        summary: primary.email
          ? 'A Xero contact with this name already exists with a different email address. Update the email in Xero or iConnect so they match, then wait for the next sweep.'
          : 'A Xero contact with this name already exists without an email address. Add the member’s email to that Xero contact, then wait for the next sweep.',
      };
    }

    if (iconnectName && primary.name && !namesMatch) {
      return {
        status: 'name_mismatch',
        iconnectName,
        iconnectEmail,
        xeroContacts: [primary],
        summary: 'The contact name in Xero differs from iConnect. Update the name if Xero is rejecting the invoice, then retry.',
      };
    }

    return {
      status: 'matched',
      iconnectName,
      iconnectEmail,
      xeroContacts: [primary],
      summary: 'Active Xero contact matches iConnect.',
    };
  } catch {
    return {
      status: 'unavailable',
      iconnectName,
      iconnectEmail,
      xeroContacts: [],
      summary: 'Could not check Xero right now.',
    };
  }
}

export async function diagnoseMissingInvoice({ db, tenantId, source, reference, xeroDeps = {} }) {
  const row = await lookupRecord(db, tenantId, source, reference);
  if (!row) {
    return {
      found: false,
      source,
      sourceLabel: SOURCE_LABELS[source] || source,
      reference,
      error: 'Linked portal record could not be found.',
    };
  }

  let contact = { name: null, email: null };
  let recordSummary = null;
  let retryAction = null;
  let recordLink = null;
  let invoiceId = clean(row.accounting_invoice_id) || clean(row.xero_invoice_id) || null;
  let invoiceNumber = clean(row.accounting_invoice_number) || clean(row.xero_invoice_number) || null;
  let syncStatus = clean(row.accounting_sync_status) || null;
  let syncError = clean(row.accounting_sync_error) || null;
  let queueRow = await lookupAccountingRequest(db, tenantId, source, row.id);

  let eventRecoveryRow = null;
  let addressCandidates = [];
  let xeroInvoiceCheck = null;
  if (source === 'member_membership_history') {
    const member = await lookupMember(db, tenantId, row.member_id);
    contact = {
      name: fullName(member?.first_name, member?.last_name) || null,
      email: clean(member?.email) || null,
    };
    const tierName = clean(row.commitment_snapshot?.config?.name) || clean(row.tier_label) || 'Membership';
    recordSummary = {
      title: tierName,
      subtitle: row.term_start_date && row.term_end_date
        ? `${row.term_start_date} to ${row.term_end_date}`
        : clean(row.membership_year) || null,
      status: clean(row.status) || null,
      paymentStatus: clean(row.payment_status) || null,
      notes: clean(row.notes) || null,
    };
    if (!invoiceId && row.payment_status !== 'unverified') {
      retryAction = {
        endpoint: '/api/admin/membership-invoice-retry',
        body: { recordId: row.id, table: 'member_membership_history' },
        label: 'Retry invoice now',
      };
    }
  } else if (source === 'organisation_membership_history') {
    const org = await lookupOrganization(db, tenantId, row.organization_id);
    contact = {
      name: clean(org?.name) || null,
      email: clean(org?.billing_email) || clean(org?.email) || null,
    };
    const tierName = clean(row.commitment_snapshot?.config?.name) || clean(row.tier_label) || 'Organisation membership';
    recordSummary = {
      title: tierName,
      subtitle: row.term_start_date && row.term_end_date
        ? `${row.term_start_date} to ${row.term_end_date}`
        : clean(row.membership_year) || null,
      status: clean(row.status) || null,
      paymentStatus: clean(row.payment_status) || null,
      notes: clean(row.notes) || null,
    };
    if (!invoiceId && row.status !== 'replaced' && !row.replaces_record_id) {
      retryAction = {
        endpoint: '/api/admin/membership-invoice-retry',
        body: { recordId: row.id, table: 'organisation_membership_history' },
        label: 'Retry invoice now',
      };
    }
  } else if (source === 'form_submission') {
    const member = await lookupMember(db, tenantId, row.member_id);
    contact = extractFormContact(row, member);
    const meta = row.payment_meta && typeof row.payment_meta === 'object' ? row.payment_meta : {};
    const mr = meta.membership_result || {};
    const ir = meta.invoice_result || {};
    invoiceId = invoiceId || clean(ir.accounting_invoice_id) || clean(ir.xero_invoice_id)
      || clean(mr.accounting_invoice_id) || clean(mr.xero_invoice_id) || null;
    invoiceNumber = invoiceNumber || clean(ir.accounting_invoice_number) || clean(ir.xero_invoice_number)
      || clean(mr.accounting_invoice_number) || clean(mr.xero_invoice_number) || null;
    syncError = syncError || clean(meta.invoice_error) || clean(ir.error) || clean(mr.error) || null;
    recordLink = { href: `/FormSubmission/${encodeURIComponent(row.id)}`, label: 'Open form submission' };
    recordSummary = {
      title: 'Paid form submission',
      subtitle: null,
      status: clean(row.status) || null,
      paymentStatus: clean(row.payment_status) || null,
      notes: null,
    };
    if (!invoiceId && mr.history_id && UUID_RE.test(mr.history_id)) {
      const historyTable = mr.scope === 'organization' || mr.history_table === 'organisation_membership_history'
        ? 'organisation_membership_history'
        : 'member_membership_history';
      retryAction = {
        endpoint: '/api/admin/membership-invoice-retry',
        body: { recordId: mr.history_id, table: historyTable },
        label: 'Retry invoice now',
      };
      if (!queueRow) {
        queueRow = await lookupAccountingRequest(db, tenantId, historyTable, mr.history_id);
      }
    }
  } else if (source === 'booking' || source === 'complex_event_booking') {
    const member = await lookupMember(db, tenantId, row.member_id);
    const invoiceCustomer = row.purchaser_context?.invoice_customer && typeof row.purchaser_context.invoice_customer === 'object'
      ? row.purchaser_context.invoice_customer
      : null;
    const attendeeFullName = fullName(row.attendee_first_name, row.attendee_last_name);
    contact = {
      name: clean(invoiceCustomer?.name) || clean(row.attendee_name) || attendeeFullName || clean(row.customer_name) || fullName(member?.first_name, member?.last_name) || null,
      email: clean(invoiceCustomer?.email) || clean(row.attendee_email) || clean(row.customer_email) || clean(member?.email) || null,
    };
    const groupRef = clean(row.booking_group_reference) || clean(row.booking_reference) || null;
    eventRecoveryRow = groupRef ? await lookupEventInvoiceRecovery(db, tenantId, source, groupRef) : null;
    if (eventRecoveryRow?.status === 'complete') {
      if (eventRecoveryRow?.invoice_id && !invoiceId) invoiceId = clean(eventRecoveryRow.invoice_id);
      if (eventRecoveryRow?.invoice_number && !invoiceNumber) invoiceNumber = clean(eventRecoveryRow.invoice_number);
    }
    if (row.member_id && UUID_RE.test(row.member_id)) {
      recordLink = { href: `/MemberDetail?id=${encodeURIComponent(row.member_id)}`, label: 'Open member profile' };
      if (eventRecoveryRow?.reason_code === 'invoice_address_required') {
        try {
          const { choices } = await unifiedBookingChoices(db, tenantId, row.member_id);
          addressCandidates = (choices || [])
            .filter((c) => c.kind === 'organization' || c.kind === 'organization_group')
            .map((c) => {
              const addr = c.invoicingAddress?.address || null;
              const missingFields = [];
              if (!addr?.invoicing_address_line1) missingFields.push('Street');
              if (!addr?.invoicing_city) missingFields.push('City');
              if (!addr?.invoicing_postal_code) missingFields.push('Postcode');
              if (!addr?.invoicing_country) missingFields.push('Country');
              const hasCompleteAddress = Boolean(
                addr
                && missingFields.length === 0
                && !invoicingAddressError(addr),
              );
              const formatted = addr
                ? [
                    addr.invoicing_address_line1,
                    addr.invoicing_address_line2,
                    addr.invoicing_city,
                    addr.invoicing_region,
                    addr.invoicing_postal_code,
                    addr.invoicing_country,
                  ].filter(Boolean).join(', ')
                : null;
              return {
                kind: c.kind,
                id: c.id,
                name: c.name,
                email: c.email || null,
                hasCompleteAddress,
                missingFields,
                address: addr ? {
                  invoicing_address_line1: addr.invoicing_address_line1 || '',
                  invoicing_address_line2: addr.invoicing_address_line2 || '',
                  invoicing_city: addr.invoicing_city || '',
                  invoicing_region: addr.invoicing_region || '',
                  invoicing_postal_code: addr.invoicing_postal_code || '',
                  invoicing_country: addr.invoicing_country || '',
                } : null,
                formatted,
              };
            });
        } catch {
          addressCandidates = [];
        }
      }
    }
    recordSummary = {
      title: SOURCE_LABELS[source],
      subtitle: groupRef || clean(row.booking_reference) || null,
      status: clean(row.status) || null,
      paymentStatus: clean(row.payment_status) || clean(row.payment_method) || null,
      notes: null,
    };
    const canSafeRetry = Boolean(
      !invoiceId
      && eventRecoveryRow
      && eventRecoveryRow.status === 'needs_review'
      && eventRecoveryRow.reason_code !== 'snapshot_unavailable'
      && !eventRecoveryRow.invoice_id
      && !eventRecoveryRow.payment_id
      && !eventRecoveryRow.invoice_write_started_at
      && !eventRecoveryRow.payment_write_started_at
      && groupRef,
    );
    if (canSafeRetry) {
      retryAction = {
        endpoint: '/api/admin/event-invoice-retry',
        body: { source, bookingGroupReference: groupRef },
        label: 'Retry invoice now',
      };
    } else if (
      !invoiceId
      && eventRecoveryRow
      && eventRecoveryRow.status === 'needs_review'
      && eventRecoveryRow.invoice_id
      && groupRef
    ) {
      xeroInvoiceCheck = await inspectXeroRecoveryInvoice({
        invoiceId: eventRecoveryRow.invoice_id,
        expectedAmount: eventRecoveryRow.snapshot?.amount ?? null,
        tenantId,
        xeroDeps,
      });
      const canRecoverExistingInvoice = Boolean(
        !eventRecoveryRow.payment_id
        && (
          (eventRecoveryRow.reason_code === 'payment_creation_ambiguous' && eventRecoveryRow.payment_write_started_at)
          || (eventRecoveryRow.reason_code === 'invoice_settlement_mismatch' && !eventRecoveryRow.payment_write_started_at)
        ),
      );
      if (canRecoverExistingInvoice && xeroInvoiceCheck?.status === 'unpaid_safe_to_pay') {
        retryAction = {
          endpoint: '/api/admin/event-invoice-retry',
          body: { source, bookingGroupReference: groupRef },
          label: 'Record payment & link invoice',
        };
      } else if (
        canRecoverExistingInvoice
        && xeroInvoiceCheck?.status === 'already_paid'
        && xeroInvoiceCheck.payments?.[0]?.paymentId
      ) {
        retryAction = {
          endpoint: '/api/admin/event-invoice-retry',
          body: { source, bookingGroupReference: groupRef, mode: 'link_paid' },
          label: 'Confirm paid & link invoice',
        };
      }
    }
  } else if (source === 'training_fund_purchase') {
    const member = await lookupMember(db, tenantId, row.member_id);
    contact = {
      name: fullName(member?.first_name, member?.last_name) || null,
      email: clean(member?.email) || null,
    };
    recordSummary = {
      title: 'Training fund purchase',
      subtitle: null,
      status: clean(row.status) || null,
      paymentStatus: clean(row.payment_status) || null,
      notes: null,
    };
  } else if (source === 'membership_instalment_invoices') {
    let memberId = row.member_id || null;
    let orgId = row.organization_id || null;
    if (!memberId && !orgId && row.billing_agreement_id) {
      const agreement = await lookupBillingAgreement(db, tenantId, row.billing_agreement_id);
      memberId = agreement?.member_id || null;
      orgId = agreement?.organization_id || null;
    }
    const member = await lookupMember(db, tenantId, memberId);
    const org = !member ? await lookupOrganization(db, tenantId, orgId) : null;
    contact = {
      name: fullName(member?.first_name, member?.last_name) || clean(org?.name) || null,
      email: clean(member?.email) || clean(org?.billing_email) || clean(org?.email) || null,
    };
    recordSummary = {
      title: 'Monthly membership instalment',
      subtitle: row.instalment_number
        ? `Instalment ${row.instalment_number}`
        : clean(row.external_payment_id) || null,
      status: clean(row.status) || null,
      paymentStatus: clean(row.payment_status) || null,
      notes: null,
    };
  }

  const xeroCheck = await inspectXeroContact({
    name: contact.name,
    email: contact.email,
    tenantId,
    xeroDeps,
  });

  const queueState = clean(queueRow?.state) || null;
  const queueError = clean(queueRow?.last_error) || null;
  const eventReasonInfo = eventRecoveryRow?.reason_code
    ? formatEventInvoiceReason(eventRecoveryRow.reason_code, { contact, hasMember: Boolean(row.member_id) })
    : null;

  return {
    found: true,
    source,
    sourceLabel: SOURCE_LABELS[source] || source,
    reference,
    recordId: row.id,
    contact,
    record: {
      ...recordSummary,
      invoiceId,
      invoiceNumber,
      accountingSyncStatus: syncStatus || clean(eventRecoveryRow?.status) || (queueState ? `queue_${queueState}` : null),
      accountingSyncError: syncError || queueError || eventReasonInfo?.summary || null,
    },
    accountingQueue: queueRow ? {
      id: queueRow.id,
      sourceType: queueRow.source_type || null,
      state: queueState,
      attempts: Number.isFinite(Number(queueRow.attempts)) ? Number(queueRow.attempts) : 0,
      lastError: queueError,
      humanError: formatAccountingQueueError(queueError),
      nextAttemptAt: queueRow.next_attempt_at || null,
      updatedAt: queueRow.updated_at || null,
    } : null,
    eventInvoiceRecovery: eventRecoveryRow ? {
      id: eventRecoveryRow.id,
      source: eventRecoveryRow.source,
      bookingGroupReference: eventRecoveryRow.booking_group_reference,
      status: clean(eventRecoveryRow.status) || null,
      reasonCode: clean(eventRecoveryRow.reason_code) || null,
      humanError: eventReasonInfo?.summary || null,
      actionSteps: eventReasonInfo?.steps || [],
      attempts: Number.isFinite(Number(eventRecoveryRow.attempts)) ? Number(eventRecoveryRow.attempts) : 0,
      invoiceId: clean(eventRecoveryRow.invoice_id) || null,
      invoiceNumber: clean(eventRecoveryRow.invoice_number) || null,
      writeStarted: Boolean(eventRecoveryRow.invoice_write_started_at || eventRecoveryRow.payment_write_started_at),
      nextAttemptAt: eventRecoveryRow.next_attempt_at || null,
      updatedAt: eventRecoveryRow.updated_at || null,
    } : null,
    addressCandidates,
    retryAction,
    recordLink,
    xeroCheck,
    xeroInvoiceCheck,
  };
}

// Non-technical manual recovery guidance for Stripe Payout Report rows
// marked "Missing invoice", tailored to the row's matched portal record type(s).

const SOURCE_LABELS = {
  form_submission: 'Form submission',
  booking: 'Event booking',
  complex_event_booking: 'Conference / multi-day event booking',
  member_membership_history: 'Individual membership',
  organisation_membership_history: 'Organisation membership',
  training_fund_purchase: 'Training fund purchase',
  membership_instalment_invoices: 'Monthly membership instalment',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parsePayoutRowSources(sources = []) {
  return (Array.isArray(sources) ? sources : [])
    .map((entry) => {
      const raw = String(entry || '').trim();
      if (!raw) return null;
      const sep = raw.indexOf(':');
      const kind = sep === -1 ? raw : raw.slice(0, sep).trim();
      const reference = sep === -1 ? '' : raw.slice(sep + 1).trim();
      const label = SOURCE_LABELS[kind] || kind.replace(/_/g, ' ');
      const recordPath = kind === 'form_submission' && UUID_RE.test(reference)
        ? `/FormSubmission/${encodeURIComponent(reference)}`
        : null;
      return { kind, reference, label, recordPath, raw };
    })
    .filter(Boolean);
}

function recordSpecificSteps(kinds) {
  const steps = [];
  if (kinds.has('form_submission')) {
    steps.push({
      title: 'Check the form submission and form invoicing settings',
      items: [
        'Open the form submission (use the link above) and check whether an invoice error message is shown or whether View Invoice is already available.',
        'Open the form in Form Builder and check its payment/invoicing settings: make sure a valid accounting account (nominal) code and tax rate are selected.',
        'Check that the person who submitted the form has a valid name and email address (and billing address if required by your accounting setup).',
      ],
    });
  }
  if (kinds.has('booking') || kinds.has('complex_event_booking')) {
    steps.push({
      title: 'Check the event booking and event accounting settings',
      items: [
        'Open the event and find this booking reference in the registrations/bookings list.',
        'In the event (and ticket) settings, confirm a valid accounting account (nominal) code and tax rate are set.',
        'Check that the purchaser has a complete name, email address, and billing details on the booking.',
      ],
    });
  }
  if (kinds.has('member_membership_history') || kinds.has('organisation_membership_history')) {
    steps.push({
      title: 'Check the membership record and tier accounting settings',
      items: [
        'Open the member or organisation profile and go to the Membership tab to locate this membership year.',
        'In Membership Tiers, confirm this tier has a valid accounting account (nominal) code and tax rate.',
        'If a Retry Invoice / Sync button is available on the membership record, you can trigger it immediately after fixing the details.',
      ],
    });
  }
  if (kinds.has('membership_instalment_invoices')) {
    steps.push({
      title: 'Check the monthly instalment record',
      items: [
        'Open the member or organisation payment plan and check this monthly instalment for any accounting sync error.',
        'Confirm the membership tier has a valid accounting account (nominal) code and tax rate that are still active in your accounting software.',
      ],
    });
  }
  if (kinds.has('training_fund_purchase')) {
    steps.push({
      title: 'Check the training fund purchase',
      items: [
        'Open Training Funds and locate this purchase record.',
        'Confirm the training fund has a valid accounting account (nominal) code, tax rate, and purchaser email address.',
      ],
    });
  }
  if (!steps.length) {
    steps.push({
      title: 'Check the linked portal record',
      items: [
        'Open the linked record using the reference shown above and check for any saved invoicing error.',
        'Confirm the product, form, event, or tier has a valid accounting account (nominal) code and tax rate, and that the customer has a valid name and email address.',
      ],
    });
  }
  return steps;
}

export function buildMissingInvoiceRecoveryGuide(row) {
  const parsedSources = parsePayoutRowSources(row?.sources);
  const kinds = new Set(parsedSources.map((s) => s.kind));
  const steps = [
    {
      title: 'Check your accounting integration is connected',
      items: [
        'Go to Settings → Integrations and confirm your accounting provider (such as Xero) shows as Connected with no re-authorise warning.',
        'If the connection has expired, reconnect it first so the next automatic sweep can create the invoice.',
      ],
    },
    ...recordSpecificSteps(kinds),
    {
      title: 'Check for an archived contact or manual duplicate in your accounting software',
      items: [
        'Search your accounting software (e.g. Xero) for the customer’s email address.',
        'If their contact is Archived, restore it — accounting software rejects new invoices for archived contacts.',
        'Check whether an invoice was already created manually for this exact payment date and amount. If it already exists, do not create a second invoice; note the invoice number so it can be linked rather than duplicated.',
      ],
    },
    {
      title: 'Let the next automatic recovery sweep repair the row',
      items: [
        'Once the connection, settings, or contact issue is fixed, no manual database action is needed — the portal’s scheduled recovery sweep automatically retries missing invoices (typically within 15–60 minutes).',
        'Return to Stripe Payout Reconciliation after the next sweep and reload this payout to confirm the status updates from Missing invoice to Matched.',
      ],
    },
  ];

  return {
    sources: parsedSources,
    isRefund: Boolean(row?.refundId),
    steps,
  };
}

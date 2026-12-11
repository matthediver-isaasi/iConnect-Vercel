import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import PublicInvoicePoBilling from "@/components/events/PublicInvoicePoBilling";

const PAGE_SIZE = 10;
const attendeeFields = {
  attendee_first_name: 'First name', attendee_last_name: 'Last name',
  attendee_email: 'Email', attendee_job_title: 'Job title',
  attendee_phone: 'Phone', attendee_organization: 'Submitted organisation',
  ticket_class_name: 'Ticket', ticket_price: 'Ticket price (£)',
  total_cost: 'Registration value (£)', status: 'Status',
  booking_reference: 'Booking reference', created_at: 'Registration date',
  purchase_order_number: 'Purchase Order Number', track_access: 'Track access',
  third_party_consent: 'Third-party consent', dietary_selections: 'Dietary requirements',
  allergy_selections: 'Allergies', accessibility_selections: 'Accessibility requirements',
  designation: 'Designation', buddy: 'Buddy', badge: 'Badge',
};

function display(value) {
  if (value == null || value === '') return 'Not supplied';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map(v => typeof v === 'object' ? `${v.name || ''}${v.severity ? ` (${v.severity})` : ''}` : String(v)).join(', ') || 'None';
  return String(value);
}

function Details({ entries }) {
  return <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
    {entries.map(([label, value]) => <div key={label} className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap break-words">{display(value)}</dd>
    </div>)}
  </dl>;
}

function hasActiveAttendee(group) {
  return Array.isArray(group?.attendees)
    && group.attendees.some(attendee => String(attendee?.status || '').trim().toLowerCase() !== 'cancelled');
}

export default function PublicInvoicePoRegistrations({ groups = [], allGroups = groups, organizations = {}, renderFormAnswers = () => null, canCreateGuestMember = false, onCreateMember, canManageInvoice = true, tenantId, viewerId }) {
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [billingOpen, setBillingOpen] = useState(false);
  const matching = groups.filter(group => (group.isPublicInvoicePo || group.isNonMemberBooking) && hasActiveAttendee(group));
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  useEffect(() => { setPage(1); }, [groups]);
  useEffect(() => {
    // Report refreshes after account creation must not close the billing panel,
    // but a booking that refreshes to fully cancelled (or disappears) closes cleanly.
    setSelected(previous => {
      if (!previous) return null;
      const refreshed = allGroups.find(group => group.eventId === previous.eventId
        && group.bookingSource === previous.bookingSource
        && (previous.groupRef ? group.groupRef === previous.groupRef : group.attendees.some(attendee => attendee.id === previous.attendees[0]?.id)));
      return refreshed && hasActiveAttendee(refreshed) ? refreshed : null;
    });
  }, [allGroups]);
  useEffect(() => {
    if (!selected) setBillingOpen(false);
  }, [selected]);
  const openDetails = (group, invoice = false) => {
    // Filters may hide individual attendees. Both entry points use the complete booking.
    setSelected(allGroups.find(g => g.eventId === group.eventId && g.bookingSource === group.bookingSource
      && (group.groupRef ? g.groupRef === group.groupRef : g.attendees.some(a => a.id === group.attendees[0]?.id))) || group);
    setBillingOpen(invoice && canManageInvoice);
  };
  const date = value => value ? new Date(value).toLocaleString() : 'Not recorded';
  return <>
    <Card data-testid="public-invoice-po-registrations">
      <CardHeader><CardTitle>Non-member registrations and Public Invoice / PO</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">New checkout invoices are automatic; card bookings are paid and Invoice / PO bookings remain unpaid. Historical invoice intentions retain their original approval requirements.</p>
        {matching.length === 0 ? <p className="text-sm">No public Invoice / PO registrations match the current filters.</p> :
          <div className="divide-y">{matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(group => {
            const first = group.attendees[0];
            const purchaser = group.publicInvoicePurchaser || {};
            return <div key={`${group.eventId}-${first.id}`} className="flex flex-col sm:flex-row sm:items-center gap-2 py-2">
              <button type="button" className="w-full min-w-0 flex-1 text-left rounded-md p-3 hover:bg-muted focus-visible:outline focus-visible:outline-2" onClick={() => openDetails(group)}>
              <p className="font-medium">{[purchaser.first_name, purchaser.last_name].filter(Boolean).join(' ') || [first.attendee_first_name, first.attendee_last_name].filter(Boolean).join(' ')}</p>
              <p className="text-sm break-words">{purchaser.email || first.attendee_email}</p>
              <p className="text-sm text-muted-foreground">{group.eventTitle} · {[...new Set(group.attendees.map(a => a.ticket_class_name).filter(Boolean))].join(', ')}</p>
              <p className="text-sm">PO: {group.groupPayment.purchaseOrderNumber || 'Not supplied'} · {date(first.created_at)}</p>
              </button>
               {canManageInvoice && group.groupPayment.invoiceRecoveryStatus !== 'not_applicable' && <Button variant="outline" className="shrink-0 self-start sm:self-auto mx-3" onClick={() => openDetails(group, true)}>Manage invoice</Button>}
            </div>;
          })}</div>}
        <div className="flex items-center justify-between gap-2 text-sm">
          <span>{matching.length} registrations · Page {page} of {pages}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</Button>
          </div>
        </div>
      </CardContent>
    </Card>
    <Dialog open={!!selected} onOpenChange={open => { if (!open) setSelected(null); }}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Non-member registration</DialogTitle>
          <DialogDescription>{selected?.eventTitle} — registration details and submitted form answers.</DialogDescription>
        </DialogHeader>
        {selected && <div className="space-y-6">
          <Details entries={[['Payment method', selected.groupPayment.paymentMethod], ['Invoice customer', selected.invoiceCustomer?.name], ['Invoice status', selected.groupPayment.invoiceRecoveryStatus], ['Optional member creation', selected.provisionState], ['Purchase Order Number', selected.groupPayment.purchaseOrderNumber], ['Booking group', selected.groupRef], ['Event', selected.eventTitle]]} />
          {selected.invoiceRecoveryReason && <p role="status" className="text-sm">{selected.invoiceRecoveryReason}</p>}
          {selected.provisionState === 'needs_review' && <p role="status" className="text-sm">Optional member creation needs review. Registration and invoice instructions remain unchanged.</p>}
          {selected.isNonMemberBooking && !selected.bookerCreatedMemberId && canCreateGuestMember && onCreateMember && <Button variant="outline"
            onClick={() => onCreateMember({ bookingId: selected.attendees[0].id, isComplex: selected.bookingSource === "complex_event_booking", identity: "purchaser" })}>Create original booker member</Button>}
          {canManageInvoice && selected.groupPayment.invoiceRecoveryStatus !== 'not_applicable' && selected.attendees[0] && <div className="space-y-3">
            <Button variant="outline" onClick={() => setBillingOpen(open => !open)} aria-expanded={billingOpen}>{billingOpen ? "Hide invoice" : "Manage invoice"}</Button>
            {billingOpen && <PublicInvoicePoBilling bookingId={selected.attendees[0].id}
              isComplex={selected.bookingSource === "complex_event_booking"} tenantId={tenantId} viewerId={viewerId}
              canCreateGuestMember={canCreateGuestMember} onCreateMember={onCreateMember} />}
          </div>}
          <section className="space-y-3"><h3 className="font-semibold">Purchaser contact details</h3>
            <Details entries={Object.entries(selected.publicInvoicePurchaser || {}).map(([key, value]) => [key.replaceAll('_', ' '), value])} />
            {renderFormAnswers(selected, selected.publicInvoicePurchaser?.email)}
          </section>
          {selected.attendees.map((attendee, index) => <section key={attendee.id} className="border-t pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Attendee {index + 1}</h3>
              {(attendee.member_id || attendee.linked_member_id) ? <span className="text-sm text-muted-foreground">Member account linked</span> : canCreateGuestMember && onCreateMember && <Button size="sm" variant="outline"
                onClick={() => onCreateMember({ bookingId: attendee.id, isComplex: selected.bookingSource === "complex_event_booking", identity: "attendee" })}>Create member</Button>}
            </div>
            <Details entries={[...Object.entries(attendeeFields).map(([key, label]) => [label, attendee[key]]), ['Organisation', organizations[attendee.organization_id]], ['Payment method', attendee.payment_method === 'public_invoice_po' ? 'Invoice / PO' : attendee.payment_method]]} />
            {attendee.attendee_email?.toLowerCase() !== selected.publicInvoicePurchaser?.email?.toLowerCase() && renderFormAnswers(selected, attendee.attendee_email)}
          </section>)}
        </div>}
      </DialogContent>
    </Dialog>
  </>;
}
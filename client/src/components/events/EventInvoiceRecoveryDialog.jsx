import React, { useEffect, useState } from 'react';
import { AlertCircle, Building2, CheckCircle2, ExternalLink, Loader2, RefreshCw, Wrench } from 'lucide-react';
import { Alert, AlertDescription } from '../ui/alert';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Skeleton } from '../ui/skeleton';
import { COUNTRIES, resolveCountryToIso2 } from '../../../../shared/countries.js';

const DEFAULT_COUNTRY = 'United Kingdom';
const ORDERED_COUNTRIES = [
  ...COUNTRIES.filter((c) => c.name === DEFAULT_COUNTRY),
  ...COUNTRIES.filter((c) => c.name !== DEFAULT_COUNTRY),
];

function resolveCountryOption(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '';
  const match = COUNTRIES.find((c) => c.code === resolveCountryToIso2(raw));
  return match ? match.name : raw;
}

function xeroStatusMeta(status) {
  switch (status) {
    case 'matched':
      return { label: 'Contact matches in Xero', className: 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100' };
    case 'email_mismatch':
      return { label: 'Name found with different email', className: 'bg-red-100 text-red-800 hover:bg-red-100' };
    case 'archived':
      return { label: 'Contact archived in Xero', className: 'bg-amber-100 text-amber-900 hover:bg-amber-100' };
    case 'not_found':
      return { label: 'Not yet in Xero', className: 'bg-slate-100 text-slate-800 hover:bg-slate-100' };
    case 'missing_contact_info':
      return { label: 'Missing contact details', className: 'bg-amber-100 text-amber-900 hover:bg-amber-100' };
    case 'xero_not_connected':
      return { label: 'Xero not connected', className: 'bg-slate-100 text-slate-800 hover:bg-slate-100' };
    default:
      return { label: 'Xero check unavailable', className: 'bg-slate-100 text-slate-800 hover:bg-slate-100' };
  }
}

export default function EventInvoiceRecoveryDialog({ target, open, onOpenChange, onResolved }) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [diagnosis, setDiagnosis] = useState(null);
  const [checkTick, setCheckTick] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [selectedAddressKey, setSelectedAddressKey] = useState('');
  const [addressDraft, setAddressDraft] = useState({
    invoicing_address_line1: '',
    invoicing_address_line2: '',
    invoicing_city: '',
    invoicing_region: '',
    invoicing_postal_code: '',
    invoicing_country: DEFAULT_COUNTRY,
  });
  const [alsoSaveToSource, setAlsoSaveToSource] = useState(true);

  useEffect(() => {
    if (!open || !target) return;
    setFeedback(null);
    setSelectedAddressKey('');
    setAlsoSaveToSource(true);
    setAddressDraft({
      invoicing_address_line1: '',
      invoicing_address_line2: '',
      invoicing_city: '',
      invoicing_region: '',
      invoicing_postal_code: '',
      invoicing_country: DEFAULT_COUNTRY,
    });
  }, [open, target?.source, target?.reference]);

  function selectAddressCandidate(candidate) {
    const key = `${candidate.kind}:${candidate.id}`;
    setSelectedAddressKey(key);
    const a = candidate.address || {};
    const resolvedCountry = resolveCountryOption(a.invoicing_country) || DEFAULT_COUNTRY;
    setAddressDraft({
      invoicing_address_line1: a.invoicing_address_line1 || '',
      invoicing_address_line2: a.invoicing_address_line2 || '',
      invoicing_city: a.invoicing_city || '',
      invoicing_region: a.invoicing_region || '',
      invoicing_postal_code: a.invoicing_postal_code || '',
      invoicing_country: resolvedCountry,
    });
    setAlsoSaveToSource(!candidate.hasCompleteAddress);
  }

  useEffect(() => {
    if (!open || !target?.source || !target?.reference) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    const params = new URLSearchParams({
      source: target.source,
      reference: target.reference,
    });
    fetch(`/api/admin/event-invoice-diagnose?${params.toString()}`, {
      credentials: 'include',
      signal: controller.signal,
    })
      .then(async (resp) => {
        const payload = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(payload.error || 'Could not inspect this booking invoice.');
        return payload;
      })
      .then((payload) => {
        if (!controller.signal.aborted) {
          setDiagnosis(payload);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoadError(err?.message || 'Could not inspect this booking invoice.');
        setLoading(false);
      });
    return () => controller.abort();
  }, [open, target?.source, target?.reference, checkTick]);

  async function handleRetry(applyAddress = null) {
    const action = diagnosis?.retryAction;
    if (!action) return;
    setRetrying(true);
    setFeedback(null);
    try {
      const requestBody = applyAddress
        ? { ...action.body, applyAddress }
        : action.body;
      const resp = await fetch(action.endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setFeedback({ type: 'error', message: data.error || 'Invoice retry failed.' });
        setCheckTick((t) => t + 1);
      } else if (data.accounting_pending) {
        setFeedback({
          type: 'queued',
          message: data.message || 'Invoice retry queued. Refresh the report in a minute to confirm.',
        });
        setCheckTick((t) => t + 1);
      } else {
        const invNum = data.invoiceNumber || data.accounting_invoice_number || data.xero_invoice_number;
        setFeedback({
          type: 'success',
          message: data.linkedExistingPaid
            ? (invNum ? `Existing paid invoice ${invNum} verified and linked.` : 'Existing paid invoice verified and linked.')
            : (invNum ? `Invoice ${invNum} created and linked.` : 'Invoice created and linked.'),
        });
        setCheckTick((t) => t + 1);
        onResolved?.();
      }
    } catch {
      setFeedback({ type: 'error', message: 'Network error while retrying invoice.' });
    } finally {
      setRetrying(false);
    }
  }

  if (!target) return null;

  const hasInvoiceNow = Boolean(diagnosis?.record?.invoiceId || diagnosis?.record?.invoiceNumber);
  const recovery = diagnosis?.eventInvoiceRecovery || null;
  const xero = diagnosis?.xeroCheck || null;
  const xeroInvoice = diagnosis?.xeroInvoiceCheck || null;
  const xeroBadge = xero ? xeroStatusMeta(xero.status) : null;
  const addressCandidates = Array.isArray(diagnosis?.addressCandidates) ? diagnosis.addressCandidates : [];
  const selectedCandidate = addressCandidates.find((c) => `${c.kind}:${c.id}` === selectedAddressKey) || null;
  const draftComplete = Boolean(
    addressDraft.invoicing_address_line1.trim()
    && addressDraft.invoicing_city.trim()
    && addressDraft.invoicing_postal_code.trim()
    && addressDraft.invoicing_country.trim(),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-muted-foreground" />
            Investigate &amp; fix invoice
          </DialogTitle>
          <DialogDescription>
            Live status of the event booking invoice recovery job and Xero contact check.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <div className="rounded-md border bg-muted/40 p-3 text-xs flex flex-wrap gap-x-6 gap-y-1">
            {target.eventTitle && (
              <span>Event: <strong>{target.eventTitle}</strong></span>
            )}
            <span>Reference: <strong className="font-mono">{target.reference}</strong></span>
            {target.payment?.paymentMethod && (
              <span>Payment: <strong className="capitalize">{target.payment.paymentMethod}</strong></span>
            )}
          </div>

          {loading && !diagnosis ? (
            <div className="space-y-2 py-2">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          ) : loadError ? (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="flex items-center justify-between gap-2 text-xs">
                <span>{loadError}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => setCheckTick((t) => t + 1)}>
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          ) : diagnosis ? (
            <div className="space-y-3">
              {/* Record & recovery summary */}
              <div className="rounded-md border p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-muted-foreground">{diagnosis.sourceLabel}</div>
                    <div className="font-semibold text-foreground">
                      {diagnosis.contact?.name || diagnosis.record?.title || diagnosis.reference}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {[diagnosis.contact?.email, diagnosis.record?.subtitle].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {hasInvoiceNow ? (
                      <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
                        Invoice {diagnosis.record.invoiceNumber || 'linked'}
                      </Badge>
                    ) : recovery?.status ? (
                      <Badge variant={recovery.status === 'needs_review' ? 'destructive' : 'outline'} className="capitalize">
                        {recovery.status.replace(/_/g, ' ')}
                      </Badge>
                    ) : (
                      <Badge variant="outline">No invoice</Badge>
                    )}
                  </div>
                </div>

                {!diagnosis.found && (
                  <p className="text-xs text-destructive">{diagnosis.error}</p>
                )}

                {!hasInvoiceNow && recovery && (
                  <div className={`rounded border px-3 py-2.5 text-xs space-y-2 ${
                    recovery.status === 'needs_review'
                      ? 'bg-red-50 border-red-200 text-red-950'
                      : 'bg-blue-50 border-blue-200 text-blue-950'
                  }`}>
                    <div className="flex items-start gap-2">
                      {recovery.status === 'needs_review'
                        ? <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        : <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
                      <div className="space-y-1">
                        <div className="font-medium">
                          {recovery.status === 'needs_review'
                            ? `Invoice paused for review${recovery.reasonCode ? ` (${recovery.reasonCode})` : ''}`
                            : `Invoice recovery queued (${recovery.status}${recovery.attempts ? `, attempt ${recovery.attempts}` : ''})`}
                        </div>
                        {recovery.humanError && <div>{recovery.humanError}</div>}
                      </div>
                    </div>

                    {recovery.actionSteps?.length > 0 && (
                      <div className="pl-5 space-y-1">
                        <div className="font-medium">How to resolve:</div>
                        <ul className="list-disc pl-4 space-y-1">
                          {recovery.actionSteps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {!hasInvoiceNow && !recovery && diagnosis.record?.accountingSyncError && (
                  <div className="rounded bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-950">
                    {diagnosis.record.accountingSyncError}
                  </div>
                )}

                {!hasInvoiceNow && recovery?.reasonCode === 'invoice_address_required' && diagnosis.retryAction && (
                  <div className="rounded-md border bg-muted/30 p-3 space-y-3" data-testid="related-address-candidates">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                      {addressCandidates.length > 0
                        ? 'Select or complete a billing address'
                        : 'Enter a billing address for this member'}
                    </div>

                    {addressCandidates.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs text-muted-foreground">
                          Select a related organisation or organisation group to pre-fill its billing address (you can complete any missing fields below before retrying):
                        </p>
                        {addressCandidates.map((candidate) => {
                          const key = `${candidate.kind}:${candidate.id}`;
                          const isSelected = selectedAddressKey === key;
                          return (
                            <label
                              key={key}
                              className={`flex items-start gap-2.5 rounded border p-2.5 text-xs transition-colors cursor-pointer ${
                                isSelected
                                  ? 'border-[#246574] bg-[#246574]/5'
                                  : 'border-border bg-background hover:bg-muted/40'
                              }`}
                            >
                              <input
                                type="radio"
                                name="event-invoice-address-candidate"
                                value={key}
                                disabled={retrying}
                                checked={isSelected}
                                onChange={() => selectAddressCandidate(candidate)}
                                className="mt-0.5"
                              />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-medium text-foreground">{candidate.name}</span>
                                  <Badge variant="outline" className="text-[10px] py-0 px-1.5 font-normal">
                                    {candidate.kind === 'organization_group' ? 'Organisation Group' : 'Organisation'}
                                  </Badge>
                                  {!candidate.hasCompleteAddress && candidate.missingFields?.length > 0 && (
                                    <Badge variant="outline" className="text-[10px] py-0 px-1.5 font-normal text-amber-800 border-amber-300 bg-amber-50">
                                      Missing: {candidate.missingFields.join(', ')}
                                    </Badge>
                                  )}
                                </div>
                                {candidate.formatted ? (
                                  <div className="text-muted-foreground">{candidate.formatted}</div>
                                ) : (
                                  <div className="italic text-muted-foreground">No invoicing address on file — select to enter one</div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {(selectedCandidate || addressCandidates.length === 0) && (
                      <div className="space-y-2.5 rounded border bg-background p-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="sm:col-span-2 space-y-1">
                            <Label htmlFor="inv-addr-line1" className="text-xs">Street address line 1 *</Label>
                            <Input
                              id="inv-addr-line1"
                              value={addressDraft.invoicing_address_line1}
                              onChange={(e) => setAddressDraft((d) => ({ ...d, invoicing_address_line1: e.target.value }))}
                              placeholder="Street address"
                              className="h-8 text-xs"
                              disabled={retrying}
                            />
                          </div>
                          <div className="sm:col-span-2 space-y-1">
                            <Label htmlFor="inv-addr-line2" className="text-xs">Street address line 2 (optional)</Label>
                            <Input
                              id="inv-addr-line2"
                              value={addressDraft.invoicing_address_line2}
                              onChange={(e) => setAddressDraft((d) => ({ ...d, invoicing_address_line2: e.target.value }))}
                              placeholder="Building, floor, suite"
                              className="h-8 text-xs"
                              disabled={retrying}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="inv-addr-city" className="text-xs">City *</Label>
                            <Input
                              id="inv-addr-city"
                              value={addressDraft.invoicing_city}
                              onChange={(e) => setAddressDraft((d) => ({ ...d, invoicing_city: e.target.value }))}
                              placeholder="City"
                              className="h-8 text-xs"
                              disabled={retrying}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="inv-addr-region" className="text-xs">County / Region (optional)</Label>
                            <Input
                              id="inv-addr-region"
                              value={addressDraft.invoicing_region}
                              onChange={(e) => setAddressDraft((d) => ({ ...d, invoicing_region: e.target.value }))}
                              placeholder="County or state"
                              className="h-8 text-xs"
                              disabled={retrying}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="inv-addr-postcode" className="text-xs">Postcode *</Label>
                            <Input
                              id="inv-addr-postcode"
                              value={addressDraft.invoicing_postal_code}
                              onChange={(e) => setAddressDraft((d) => ({ ...d, invoicing_postal_code: e.target.value }))}
                              placeholder="Postcode"
                              className="h-8 text-xs"
                              disabled={retrying}
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="inv-addr-country" className="text-xs">Country *</Label>
                            <select
                              id="inv-addr-country"
                              value={addressDraft.invoicing_country}
                              onChange={(e) => setAddressDraft((d) => ({ ...d, invoicing_country: e.target.value }))}
                              disabled={retrying}
                              className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 py-1 text-xs ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                              data-testid="select-event-invoice-country"
                            >
                              <option value="">Select country</option>
                              {addressDraft.invoicing_country
                                && !ORDERED_COUNTRIES.some((c) => c.name === addressDraft.invoicing_country) && (
                                  <option value={addressDraft.invoicing_country}>{addressDraft.invoicing_country}</option>
                              )}
                              {ORDERED_COUNTRIES.map((c) => (
                                <option key={c.code} value={c.name}>{c.name}</option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {selectedCandidate && !selectedCandidate.hasCompleteAddress && (
                          <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                            <input
                              type="checkbox"
                              checked={alsoSaveToSource}
                              onChange={(e) => setAlsoSaveToSource(e.target.checked)}
                              disabled={retrying}
                            />
                            <span>Also save this completed address to {selectedCandidate.name}</span>
                          </label>
                        )}

                        <Button
                          type="button"
                          size="sm"
                          disabled={!draftComplete || retrying}
                          onClick={() => handleRetry({
                            ...(selectedCandidate ? { sourceKind: selectedCandidate.kind, sourceId: selectedCandidate.id } : {}),
                            address: addressDraft,
                            alsoSaveToSource: Boolean(selectedCandidate && !selectedCandidate.hasCompleteAddress && alsoSaveToSource),
                          })}
                          data-testid="button-apply-address-and-retry"
                        >
                          {retrying
                            ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Saving address &amp; retrying…</>
                            : 'Save address & retry invoice'}
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {feedback && (
                  <div className={`rounded border px-3 py-2 text-xs flex items-center gap-2 ${
                    feedback.type === 'error'
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}>
                    {feedback.type === 'error'
                      ? <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      : <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                    <span>{feedback.message}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {hasInvoiceNow ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => { onResolved?.(); onOpenChange(false); }}
                    >
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                      Refresh report
                    </Button>
                  ) : diagnosis.retryAction ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={retrying}
                      onClick={() => handleRetry(null)}
                      data-testid="button-retry-event-invoice"
                    >
                      {retrying
                        ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Retrying…</>
                        : diagnosis.retryAction.label}
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {xeroInvoice
                        ? 'Review the live Xero invoice check below, resolve any discrepancy in Xero, then click Re-check Xero & status.'
                        : recovery?.writeStarted
                          ? 'A Xero write was already started — verify Xero before taking manual action.'
                          : 'Automatic recovery will retry once any blocker below is cleared.'}
                    </span>
                  )}

                  {diagnosis.recordLink && (
                    <a
                      href={diagnosis.recordLink.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#246574] underline underline-offset-2 hover:text-[#174651]"
                    >
                      {diagnosis.recordLink.label} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>

              {/* Live Xero invoice check (for payment_creation_ambiguous / existing invoice recovery) */}
              {xeroInvoice && (
                <div className="rounded-md border p-3.5 space-y-2" data-testid="card-xero-invoice-check">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-foreground">
                      Live Xero invoice check{xeroInvoice.invoiceNumber ? ` (${xeroInvoice.invoiceNumber})` : ''}
                    </div>
                    <Badge
                      className={
                        xeroInvoice.status === 'unpaid_safe_to_pay' || xeroInvoice.status === 'already_paid'
                          ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100'
                          : xeroInvoice.status === 'voided_or_deleted' || xeroInvoice.status === 'mismatch'
                            ? 'bg-red-100 text-red-800 hover:bg-red-100'
                            : 'bg-slate-100 text-slate-800 hover:bg-slate-100'
                      }
                    >
                      {xeroInvoice.xeroStatus || xeroInvoice.status.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                  {xeroInvoice.summary && <p className="text-xs text-muted-foreground">{xeroInvoice.summary}</p>}
                  {Number.isFinite(xeroInvoice.total) && (
                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-foreground">
                      <span>Total: <strong>{xeroInvoice.currency ? `${xeroInvoice.currency} ` : ''}{Number(xeroInvoice.total).toFixed(2)}</strong></span>
                      <span>Paid: <strong>{Number(xeroInvoice.amountPaid || 0).toFixed(2)}</strong></span>
                      <span>Due: <strong>{Number(xeroInvoice.amountDue || 0).toFixed(2)}</strong></span>
                    </div>
                  )}
                  {Array.isArray(xeroInvoice.payments) && xeroInvoice.payments.length > 0 && (
                    <div className="rounded bg-muted/50 p-2 text-xs space-y-1">
                      {xeroInvoice.payments.map((p, i) => (
                        <div key={p.paymentId || i} className="flex flex-wrap justify-between gap-2">
                          <span className="font-medium">Payment {Number(p.amount || 0).toFixed(2)} ({p.status})</span>
                          <span className="text-muted-foreground">
                            {[p.date, p.reference].filter(Boolean).join(' · ') || 'No reference'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Live Xero contact check */}
              {xero && (
                <div className="rounded-md border p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-foreground">Live Xero contact check</div>
                    {xeroBadge && <Badge className={xeroBadge.className}>{xeroBadge.label}</Badge>}
                  </div>
                  {xero.summary && <p className="text-xs text-muted-foreground">{xero.summary}</p>}
                  {xero.suggestion && <p className="text-xs text-foreground">{xero.suggestion}</p>}
                  {Array.isArray(xero.matches) && xero.matches.length > 0 && (
                    <div className="rounded bg-muted/50 p-2 text-xs space-y-1">
                      {xero.matches.map((m, i) => (
                        <div key={m.contactId || i} className="flex flex-wrap justify-between gap-2">
                          <span className="font-medium">{m.name || 'Unnamed contact'}</span>
                          <span className="text-muted-foreground">
                            {m.email || 'No email'} · {m.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </div>

        <DialogFooter className="flex items-center justify-between sm:justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => setCheckTick((t) => t + 1)}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Re-check Xero &amp; status
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

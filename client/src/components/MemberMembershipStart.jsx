import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CalendarDays, Lock } from "lucide-react";
import { adminFetch } from "@/lib/adminFetch";
import { directDebitPolicyText, directDebitFirstCollectionText, directDebitCollectionPolicy } from "@/lib/directDebitConsentSummary";

const endpoint = "/api/membership/member-start";
const dateLabel = value => {
  if (!value) return "Not supplied";
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "Not supplied" : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};
const money = (value, currency) => {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "Not supplied";
  try { return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(Number(value)); }
  catch { return `${Number(value).toFixed(2)} ${currency || "(currency not supplied)"}`; }
};
const modeLabel = mode => ({ member_choice: "Allow member to choose", stripe_upfront: "Card — one-off payment", stripe_monthly: "Card — monthly payments", direct_debit: "Direct Debit — monthly payments", invoice: "Invoice — payment remains outstanding", free: "No charge — this membership period only" })[mode] || mode;
const supportedModes = ["member_choice", "stripe_upfront", "stripe_monthly", "direct_debit", "invoice", "free"];
const monthlyMode = mode => ["stripe_monthly", "direct_debit"].includes(mode);
const dynamicOffer = (offer, mode) => mode === "direct_debit" && directDebitCollectionPolicy(offer)?.pricing_policy === "dynamic";
const completeOffer = (offer, mode) => {
  if (!offer || !/^[A-Z]{3}$/.test(offer.currency || "") || !offer.activationRule) return false;
  const dynamic = dynamicOffer(offer, mode);
  const required = dynamic ? ["monthlyAmount"] : ["monthlyAmount", "instalmentCount", "planTotal"];
  return required.every(key => offer[key] != null && offer[key] !== "" && Number.isFinite(Number(offer[key])) && Number(offer[key]) > 0) &&
    (dynamic || Number.isInteger(Number(offer.instalmentCount)));
};
function paymentOptions(source) {
  if (Array.isArray(source?.paymentOptions)) return source.paymentOptions.filter(item => supportedModes.includes(item.mode));
  return (Array.isArray(source?.paymentModes) ? source.paymentModes : []).filter(mode => supportedModes.includes(mode)).map(mode => ({ mode, available: true, reason: null }));
}
function AuthorizationLink({ request, paymentUrl }) {
  const [message, setMessage] = useState("");
  const url = request?.paymentUrl || paymentUrl;
  // Only server-issued local member links are accepted, never provider URLs.
  if (!url || !/^\/(?:membership-fees\/[^/?#]+|MembershipFeePayment\?token=[^#]+)$/i.test(url)) return null;
  return <div className="space-y-2">
    <p>The member must open this saved authorization link and complete the selected payment method themselves. Creating this request does not collect payment or supply the member’s consent.</p>
    <a className="underline break-all" href={url} target="_blank" rel="noreferrer">Open member authorization link</a>
    <p className="break-all">{url}</p>
    <Button type="button" variant="outline" onClick={async () => {
      try { await navigator.clipboard.writeText(new URL(url, window.location.origin).href); setMessage("Authorization link copied."); }
      catch { setMessage("Unable to copy the link. Select and copy the displayed link instead."); }
    }}>Copy member authorization link</Button>
    {message && <p role="status">{message}</p>}
  </div>;
}
function needsSetupRecovery(request) {
  return request?.recoveryRequired === true || request?.reconciliation_required === true
    || ["reconciliation_required", "pending_invoice", "notification_pending"].includes(request?.status);
}
function setupMessage(request) {
  if (needsSetupRecovery(request)) {
    if (request?.status === "notification_pending") return "Membership created — notification needs attention";
    if (request?.status === "pending_invoice") return "Membership saved — invoice creation needs attention";
    return "Membership setup needs attention";
  }
  if (request?.accounting_pending || request?.status === "accounting_pending") return "Membership saved — accounting is processing";
  if (request?.status === "completed") return "Membership created — no payment outstanding";
  if (request?.status === "pending_payment") return request?.paymentMode === "invoice"
    ? "Membership created — invoice awaiting payment" : "Membership saved — awaiting payment";
  if (request?.status === "awaiting_member_authorization") return "Membership saved — awaiting the member’s payment setup";
  return "Membership setup status could not be confirmed";
}
function RequestState({ request }) {
  return <div className="space-y-1">
    <p>{setupMessage(request)}</p>
    {request?.status === "awaiting_member_authorization" && <p>Awaiting member authorization — no payment is confirmed. The member must authorize their saved payment choice.</p>}
  </div>;
}
function QuoteDetails({ quote }) {
  if (!quote) return null;
  if (quote.paymentMode === "member_choice") return <div className="space-y-3 text-sm">
    <p className="font-medium">Allow member to choose</p>
    <p>The member will choose from these saved payment options using their authorization link. No payment method is selected or charged now.</p>
    {(quote.paymentChoices || []).map(choice => <div key={choice.mode} className="rounded-md border p-3">
      <QuoteDetails quote={choice.quote} />
    </div>)}
  </div>;
  const dynamic = dynamicOffer(quote.paymentOffer, quote.paymentMode);
  return <div className="space-y-3 text-sm">
    <p>Tier: {quote.tierLabel || (quote.bandId == null ? "Flat price" : "Not supplied")}</p>
    <p>Term: {dateLabel(quote.termStart)} – {dateLabel(quote.termEnd)}</p>
    <p>Membership year: {quote.membershipYear || "Not supplied"}</p>
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
      {[["annualCost", "Base fee"], ["finalCost", dynamic ? "Initial quoted net fee (not a fixed term total)" : "Net fee for this term"], ["vatAmount", "VAT"], ["totalWithVat", dynamic ? "Initial quote including VAT (not a guaranteed total)" : "Total including VAT"]].map(([key, label]) => <div key={key}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{money(quote[key], quote.currency)}</dd></div>)}
    </dl>
    <p>Payment: {modeLabel(quote.paymentMode)}</p>
    {quote.paymentMode === "invoice" && quote.invoice && <section aria-label="Invoice billing snapshot" className="rounded-md border bg-muted/30 p-3 space-y-2">
      <p className="font-medium">Invoice billing details</p>
      <dl className="space-y-2">
        <div><dt className="text-muted-foreground">Billing name</dt><dd className="break-words">{quote.invoice.organizationName || "Not supplied"}</dd></div>
        <div><dt className="text-muted-foreground">Invoice email</dt><dd className="break-words">{quote.invoice.invoicingEmail || "Not supplied"}</dd></div>
        <div><dt className="text-muted-foreground">Invoice address</dt><dd className="whitespace-pre-line break-words">{quote.invoice.invoicingAddress || "Not supplied"}</dd></div>
      </dl>
      <p>The selected address updates the accounting contact address and may affect its other invoices.</p>
    </section>}
    {quote.adminWaiver && <p>Original calculated total: {money(quote.adminWaiver.originalAmounts?.totalWithVat, quote.currency)}. Waived for this period only. Amount due: {money(0, quote.currency)}. Structure prices and later renewal pricing are unchanged.</p>}
    {monthlyMode(quote.paymentMode) && <div className="space-y-1">
      {completeOffer(quote.paymentOffer, quote.paymentMode) ? <>
        {dynamic ? <>
          <p>Current monthly price (variable): {money(quote.paymentOffer.monthlyAmount, quote.paymentOffer.currency)}</p>
          <p>No guaranteed plan total or fixed instalment count is quoted for dynamic collections.</p>
        </> : <p>{quote.paymentOffer.instalmentCount} monthly payments of {money(quote.paymentOffer.monthlyAmount, quote.paymentOffer.currency)} · Plan total: {money(quote.paymentOffer.planTotal, quote.paymentOffer.currency)}</p>}
        <p>Activation rule: {quote.paymentOffer.activationRule}</p>
        {typeof quote.paymentOffer.autoRenew === "boolean" && <p>{quote.paymentOffer.autoRenew ? "Automatic renewal is enabled in the saved offer." : "Automatic renewal is not enabled in the saved offer."}</p>}
        {quote.paymentMode === "direct_debit" && <>
          <p>First collection: {quote.paymentOffer.firstCollectionRule ? directDebitFirstCollectionText(quote.paymentOffer) : "Not supplied"}.</p>
          <p>{directDebitPolicyText(quote.paymentOffer)}</p>
        </>}
      </> : <p role="alert">The server has not supplied complete monthly payment terms. Request a fresh preview before continuing.</p>}
    </div>}
    <p className="text-muted-foreground">{quote.paymentMode === "invoice" ? "Invoice does not mean paid. Accounting processing and verified settlement are separate; no card or Direct Debit payment is collected here." : quote.paymentMode === "free" ? "No charge records a free membership period with an audited reason. No invoice, payment request, subscription or collection is created." : "The member must authorize payment using their saved link. No card or Direct Debit consent is recorded here, and authorization alone does not mean paid."}</p>
  </div>;
}
function Blockers({ items = [] }) {
  if (!items.length) return null;
  return <ul className="list-disc pl-5 text-sm space-y-1" role="alert">
    {items.map((item, index) => <li key={index}>{typeof item === "string" ? item : item.message || item.code || "Unavailable following server validation."}</li>)}
  </ul>;
}
async function readResponse(response) {
  let body;
  try { body = await response.json(); }
  catch { throw new Error("The server response could not be read. No outcome has been confirmed."); }
  if (!response.ok) {
    const error = new Error(body?.error?.message || (typeof body?.error === "string" ? body.error : null) || body?.message || `Request failed (${response.status}).`);
    error.status = response.status;
    error.code = body?.code || body?.error?.code;
    throw error;
  }
  return body;
}

export default function MemberMembershipStart({ memberId, tenantId }) {
  if (!memberId) return null;
  if (!tenantId) return <Card data-testid="member-membership-start">
    <CardHeader><CardTitle className="text-base">Start / Renew membership</CardTitle></CardHeader>
    <CardContent role="status">Membership creation is unavailable until the member’s workspace has loaded. If this persists, reload the member page.</CardContent>
  </Card>;
  return <StartPanel key={`${tenantId}:${memberId}`} memberId={memberId} tenantId={tenantId} />;
}

function StartPanel({ memberId, tenantId }) {
  const queryClient = useQueryClient();
  const generation = useRef(0);
  const sending = useRef(false);
  useEffect(() => () => { generation.current += 1; }, []);
  const storageKey = `membership-start:${tenantId}:${memberId}`;
  const [attempt, setAttempt] = useState(() => {
    try {
      const stored = JSON.parse(sessionStorage.getItem(storageKey) || "null");
      return stored?.memberId === memberId && stored?.action === "create" && stored?.idempotencyKey && stored?.expectedQuote ? stored : null;
    } catch { return null; }
  });
  const [attemptQuote, setAttemptQuote] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(`${storageKey}:review`) || "null"); }
    catch { return null; }
  });
  const [form, setForm] = useState({ configId: "", bandId: "", startDate: "", reason: "" });
  const [preview, setPreview] = useState(null);
  const [paymentMode, setPaymentMode] = useState("");
  const [billingChoice, setBillingChoice] = useState({ recipientKey: "", addressSourceKey: "", addressFields: [], emailField: null });
  const [pending, setPending] = useState(null);
  const [requestError, setRequestError] = useState("");
  const [saved, setSaved] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [recoveryTarget, setRecoveryTarget] = useState(null);
  const queryKey = ["member-start", tenantId, memberId];
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey,
    queryFn: async () => readResponse(await adminFetch(`${endpoint}?memberId=${encodeURIComponent(memberId)}`, {}, tenantId)),
    retry: false,
  });
  const structures = Array.isArray(data?.structures) ? data.structures : [];
  const invoiceParties = Array.isArray(data?.invoiceParties) ? data.invoiceParties : [];
  const memberParty = invoiceParties.find(party => party.type === "member");
  const billing = { ...billingChoice, recipientKey: billingChoice.recipientKey || memberParty?.key || "", addressSourceKey: billingChoice.addressSourceKey || memberParty?.key || "" };
  const recipient = invoiceParties.find(party => party.key === billing.recipientKey);
  const addressSource = invoiceParties.find(party => party.key === billing.addressSourceKey);
  const sourceFields = Array.isArray(addressSource?.fields) ? addressSource.fields : [];
  const recipientFields = Array.isArray(recipient?.fields) ? recipient.fields : [];
  const addressValue = billing.addressFields.map(key => sourceFields.find(field => field.key === key)?.value).filter(value => value != null && String(value).trim()).join("\n");
  const emailValue = billing.emailField ? recipientFields.find(field => field.key === billing.emailField)?.value : recipient?.email;
  const billingValid = !!recipient && !!addressSource && billing.addressFields.length > 0 && billing.addressFields.length <= 7 &&
    billing.addressFields.every(key => sourceFields.some(field => field.key === key)) &&
    (billing.emailField === null || recipientFields.some(field => field.key === billing.emailField));
  const selected = structures.find(item => String(item.id) === form.configId);
  const bands = Array.isArray(selected?.bands) ? selected.bands : [];
  const isFlat = selected?.pricing_model === "flat";
  const blockers = Array.isArray(data?.blockers) ? data.blockers : [];
  const requests = (Array.isArray(data?.requests) ? data.requests : []).map(item =>
    outcome?.reconciliation_required && outcome?.request?.id === item.id
      ? { ...item, ...outcome.request, recoveryRequired: true, canResume: true }
      : item);
  const selectedBand = bands.find(item => String(item.id) === form.bandId);
  const optionSource = selectedBand && (Array.isArray(selectedBand.paymentOptions) || Array.isArray(selectedBand.paymentModes)) ? selectedBand : selected;
  const options = paymentOptions(optionSource);
  const modes = options.filter(item => item.available && !(item.mode === "invoice" && data?.capabilities?.invoiceAvailable === false)).map(item => item.mode);
  const hasOptions = structures.some(item => paymentOptions(item).length || item.bands?.some(band => paymentOptions(band).length));
  const canPreview = !isError && !!data && !blockers.length && !!hasOptions;
  const valid = !!(form.configId && (isFlat || form.bandId) && form.startDate && form.reason.trim() && modes.includes(paymentMode)) &&
    (paymentMode !== "invoice" || billingValid);
  const locked = !!pending || !!attempt || !!saved;
  const quote = preview?.quote;
  const completeSingleQuote = (item, mode) => !!item && ["annualCost", "finalCost", "vatAmount", "totalWithVat"].every(key =>
    (dynamicOffer(item.paymentOffer, mode) && item[key] == null) ||
    (item[key] != null && item[key] !== "" && Number.isFinite(Number(item[key])) && Number(item[key]) >= 0)
  ) && /^[A-Z]{3}$/.test(item.currency || "") && /^\d{4}-\d{2}-\d{2}$/.test(item.termStart || "") && /^\d{4}-\d{2}-\d{2}$/.test(item.termEnd || "") &&
    item.configId === form.configId && (item.bandId || null) === (isFlat ? null : form.bandId) &&
    item.paymentMode === mode && (mode !== "free" || Number(item.totalWithVat) === 0) &&
    (!monthlyMode(mode) || completeOffer(item.paymentOffer, mode));
  const completeQuote = paymentMode === "member_choice"
    ? quote?.paymentMode === paymentMode && Array.isArray(quote.paymentChoices) && quote.paymentChoices.length > 0 &&
      new Set(quote.paymentChoices.map(item => item.mode)).size === quote.paymentChoices.length &&
      quote.paymentChoices.every(item => ["stripe_upfront", "stripe_monthly", "direct_debit"].includes(item.mode) && completeSingleQuote(item.quote, item.mode))
    : completeSingleQuote(quote, paymentMode) && (paymentMode !== "invoice" || (
      quote?.invoice?.billing?.recipientKey === billing.recipientKey &&
      quote.invoice.billing.addressSourceKey === billing.addressSourceKey &&
      quote.invoice.billing.emailField === billing.emailField &&
      JSON.stringify(quote.invoice.billing.addressFields) === JSON.stringify(billing.addressFields)
    ));
  const canCreate = canPreview && valid && preview?.canCreate === true && !!preview?.expectedQuote && completeQuote &&
    (paymentMode !== "invoice" || data?.capabilities?.invoiceAvailable !== false);

  function edit(field, value) {
    generation.current += 1;
    setForm(previous => ({ ...previous, [field]: value, ...(field === "configId" ? { bandId: "" } : {}) }));
    setPreview(null);
    setRequestError("");
  }
  function editBilling(changes) {
    generation.current += 1;
    setBillingChoice({ ...billing, ...changes });
    setPreview(null);
    setConfirmOpen(false);
    setAcknowledged(false);
    setRequestError("");
  }
  function moveAddressField(index, direction) {
    const fields = [...billing.addressFields];
    [fields[index], fields[index + direction]] = [fields[index + direction], fields[index]];
    editBilling({ addressFields: fields });
  }
  useEffect(() => {
    if (paymentMode && !modes.includes(paymentMode)) {
      generation.current += 1;
      setPaymentMode("");
      setPreview(null);
    }
  }, [JSON.stringify(modes), paymentMode]);
  function openConfirmation(target = null) {
    setRecoveryTarget(target);
    setAcknowledged(false);
    setConfirmOpen(true);
  }
  async function submit(action) {
    const recovering = action === "resume";
    const retrying = action === "create" && !!attempt;
    if (sending.current || (!recovering && saved) || (!recovering && !retrying && (!valid || !canPreview || !!attempt))) return;
    if (action === "create" && (!acknowledged || !confirmOpen || (!retrying && !canCreate))) return;
    if (recovering && (!acknowledged || !confirmOpen || !recoveryTarget?.id || recoveryTarget.canResume !== true || !!attempt || isError)) return;
    const token = ++generation.current;
    sending.current = true;
    setPending(action);
    setRequestError("");
    if (recovering) setSaved(null);
    if (action === "preview") setPreview(null);
    try {
      let payload = { ...form, bandId: isFlat ? null : form.bandId, memberId, action, paymentMode, reason: form.reason.trim() };
      if (paymentMode === "invoice") payload.billing = billing;
      if (recovering) payload = { action: "resume", memberId, requestId: recoveryTarget.id };
      if (action === "create") {
        payload = attempt || { ...payload, expectedQuote: preview.expectedQuote, idempotencyKey: crypto.randomUUID() };
        // Persist before the first POST. A reload must not silently turn an
        // uncertain financial operation into a new request.
        if (!attempt) {
          sessionStorage.setItem(`${storageKey}:review`, JSON.stringify(quote));
          setAttemptQuote(quote);
        }
        sessionStorage.setItem(storageKey, JSON.stringify(payload));
        setAttempt(payload);
      }
      const result = await readResponse(await adminFetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }, tenantId));
      if (generation.current !== token) return;
      if (action === "preview") {
        if (typeof result?.canCreate !== "boolean") throw new Error("The server did not return a valid preview. Retry the preview before continuing.");
        setPreview(result);
      } else {
        if (!result?.request?.id) throw new Error("The server did not confirm the request outcome. Retry the original request with the same key.");
        if (recovering && result.request.id !== recoveryTarget.id) throw new Error("The server returned a different request. Recovery has not been confirmed.");
        setOutcome(result);
        setConfirmOpen(false);
        if ((result.record?.id || ["awaiting_member_authorization", "pending_payment", "completed"].includes(result.request.status)) && !result.reconciliation_required) {
          setSaved(result);
          setPreview(null);
          if (!recovering) {
            setAttempt(null);
            try {
              sessionStorage.removeItem(storageKey);
              sessionStorage.removeItem(`${storageKey}:review`);
            } catch { /* A retained key safely replays on reload. */ }
          }
        }
        if (result.record?.id) {
          // A confirmed history row may still need accounting reconciliation.
          // Refresh history without treating the row as a paid membership.
          void queryClient.invalidateQueries({ queryKey: ["member-membership", memberId] });
          void queryClient.invalidateQueries({ queryKey: ["member-amendments", tenantId, memberId] });
        }
        void queryClient.invalidateQueries({ queryKey });
      }
    } catch (failure) {
      if (generation.current === token) {
        setRequestError(failure.message || "Request failed. Please retry.");
        if (action === "create" || recovering) setConfirmOpen(false);
      }
    } finally {
      sending.current = false;
      setPending(null);
    }
  }

  return <Card data-testid="member-membership-start">
    <CardHeader>
      <CardTitle className="text-base flex items-center gap-2"><CalendarDays className="w-4 h-4" />Start / Renew membership</CardTitle>
      <p className="text-sm text-muted-foreground">Create an individual membership term. Review the dates, fees and payment method before confirming. Changes to an existing purchase belong in membership change requests below.</p>
    </CardHeader>
    <CardContent className="space-y-5">
      <div className="rounded-md border bg-muted/50 p-3 text-sm flex items-start gap-2">
        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="space-y-1"><p>A preview does not create a membership or collect money. This workflow does not record card or Direct Debit consent on the member’s behalf.</p><p>Payment options are enabled by the selected structure and tier. For card or Direct Debit, share the saved authorization link with the member after creation.</p></div>
      </div>
      {isLoading ? <div role="status" aria-label="Loading membership start options" className="space-y-2">
        <div className="h-5 w-2/3 rounded bg-muted" /><div className="h-20 rounded bg-muted" />
      </div> : isError && !data ? <div role="alert" className="text-sm space-y-2">
        <p>Membership options could not be loaded: {error?.message}</p>
        <Button variant="outline" onClick={() => refetch()} disabled={isFetching}>Retry loading options</Button>
      </div> : <>
        {isError && <div role="alert" className="text-sm space-y-2"><p>Options could not be refreshed: {error?.message}. New requests are unavailable until refreshed.</p><Button variant="outline" onClick={() => refetch()} disabled={isFetching}>Retry loading options</Button></div>}
        <Blockers items={blockers} />
        {!structures.length && <p className="text-sm text-muted-foreground">No eligible individual membership structures are available.</p>}
        {!canPreview && <p className="text-sm text-muted-foreground">Start / Renew preview is unavailable for this member or your current permissions.</p>}
        {selected && !modes.length && <p className="text-sm text-muted-foreground">The server has not enabled any available payment options for this structure / tier.</p>}
        {data?.capabilities?.invoiceAvailable === false && <p role="alert" className="text-sm">Invoice creation is unavailable: {data.capabilities.invoiceUnavailableReason || "The durable accounting queue and a connected accounting provider are required."}</p>}
        {canPreview && <form className="space-y-4" onSubmit={event => { event.preventDefault(); void submit("preview"); }}>
          <fieldset disabled={locked} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor={`start-config-${memberId}`}>Membership structure</Label>
              <select id={`start-config-${memberId}`} required className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.configId} onChange={event => edit("configId", event.target.value)}>
                <option value="">Choose a structure</option>
                {structures.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`start-band-${memberId}`}>Membership tier</Label>
              <select id={`start-band-${memberId}`} required={!isFlat} disabled={!selected || locked || isFlat} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.bandId} onChange={event => edit("bandId", event.target.value)}>
                <option value="">{isFlat ? "Flat price — no tier required" : "Choose a tier"}</option>
                {bands.map(item => <option key={item.id} value={item.id}>{item.label || item.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`start-date-${memberId}`}>Membership start date</Label>
              <Input id={`start-date-${memberId}`} required type="date" value={form.startDate} onChange={event => edit("startDate", event.target.value)} />
              <p className="text-xs text-muted-foreground">You can choose a past start date for a membership whose term has not ended. The preview checks the schedule, existing memberships and payment dates. This does not record an earlier payment.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`start-payment-${memberId}`}>Payment option</Label>
              <select id={`start-payment-${memberId}`} required value={paymentMode} onChange={event => { generation.current += 1; setPaymentMode(event.target.value); setPreview(null); setRequestError(""); }} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="">Choose a supported payment option</option>
                {options.map(item => <option key={item.mode} value={item.mode} disabled={!modes.includes(item.mode)}>{modeLabel(item.mode)}{!modes.includes(item.mode) ? ` — unavailable${item.reason ? `: ${item.reason}` : ""}` : ""}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">Invoice and No charge are admin-only. No charge waives only this purchased period, not future renewal fees.</p>
              {options.filter(item => !item.available && item.reason).map(item => <p className="text-xs text-muted-foreground" key={item.mode}>{modeLabel(item.mode)}: {item.reason}</p>)}
            </div>
            <div className="space-y-1.5 md:col-span-2">
              {paymentMode === "invoice" && <section aria-label="Invoice billing choices" className="rounded-md border p-4 space-y-4 mb-4">
                <div className="space-y-1"><h3 className="text-sm font-medium">Who receives this invoice?</h3><p className="text-xs text-muted-foreground">Choose the recipient, then build their invoice address from any available record.</p></div>
                {!invoiceParties.length && <p role="alert" className="text-sm">Invoice recipients are unavailable. Reload the member page before preparing an invoice.</p>}
                <div className="space-y-1.5">
                  <Label htmlFor={`invoice-recipient-${memberId}`}>Invoice recipient</Label>
                  <select id={`invoice-recipient-${memberId}`} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={billing.recipientKey} onChange={event => editBilling({ recipientKey: event.target.value, emailField: null })}>
                    {!recipient && <option value="">Choose an invoice recipient</option>}
                    {invoiceParties.map(party => <option key={party.key} value={party.key}>{party.label} — {party.type.replaceAll("_", " ")}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`invoice-email-${memberId}`}>Invoice email field (optional)</Label>
                  <select id={`invoice-email-${memberId}`} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={billing.emailField || ""} onChange={event => editBilling({ emailField: event.target.value || null })}>
                    <option value="">Default email{recipient?.email ? ` — ${recipient.email}` : " — not supplied"}</option>
                    {recipientFields.map(field => <option key={field.key} value={field.key}>{field.label} — {field.value || "Empty"}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`invoice-source-${memberId}`}>Address source</Label>
                  <select id={`invoice-source-${memberId}`} className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={billing.addressSourceKey} onChange={event => editBilling({ addressSourceKey: event.target.value, addressFields: [] })}>
                    {!addressSource && <option value="">Choose an address source</option>}
                    {invoiceParties.map(party => <option key={party.key} value={party.key}>{party.label} — {party.type.replaceAll("_", " ")}</option>)}
                  </select>
                </div>
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Address fields ({billing.addressFields.length}/7)</legend>
                  <p className="text-xs text-muted-foreground">Select at least one field, up to seven. Fields appear in selection order; use Move up or Move down to reorder.</p>
                  {!sourceFields.length && <p className="text-sm text-muted-foreground">This record has no available address fields. Choose another address source.</p>}
                  {sourceFields.map(field => <label key={field.key} className="flex items-start gap-2 text-sm break-words">
                    <input type="checkbox" className="mt-1" checked={billing.addressFields.includes(field.key)} disabled={locked || (!billing.addressFields.includes(field.key) && billing.addressFields.length >= 7)} onChange={event => editBilling({ addressFields: event.target.checked ? [...billing.addressFields, field.key] : billing.addressFields.filter(key => key !== field.key) })} />
                    <span>{field.label} — {field.value || "Empty"}</span>
                  </label>)}
                </fieldset>
                {!!billing.addressFields.length && <ol aria-label="Selected address fields in invoice order" className="space-y-2">
                  {billing.addressFields.map((key, index) => <li key={key} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="flex-1">{index + 1}. {sourceFields.find(field => field.key === key)?.label || "Unavailable field"}</span>
                    <Button type="button" size="sm" variant="outline" aria-label={`Move ${sourceFields.find(field => field.key === key)?.label} up`} disabled={locked || index === 0} onClick={() => moveAddressField(index, -1)}>Move up</Button>
                    <Button type="button" size="sm" variant="outline" aria-label={`Move ${sourceFields.find(field => field.key === key)?.label} down`} disabled={locked || index === billing.addressFields.length - 1} onClick={() => moveAddressField(index, 1)}>Move down</Button>
                  </li>)}
                </ol>}
                <div aria-label="Assembled invoice billing" aria-live="polite" className="rounded-md bg-muted/50 p-3 text-sm space-y-2">
                  <p className="font-medium">Selected billing details — request a preview to verify</p>
                  <dl className="space-y-2">
                    <div><dt className="text-muted-foreground">Billing name</dt><dd className="break-words">{recipient?.label || "Not supplied"}</dd></div>
                    <div><dt className="text-muted-foreground">Invoice email</dt><dd className="break-words">{emailValue || "Not supplied"}</dd></div>
                    <div><dt className="text-muted-foreground">Invoice address</dt><dd className="whitespace-pre-line break-words">{addressValue || "Select address fields to assemble the address."}</dd></div>
                  </dl>
                </div>
                <p role="note" className="text-sm">The selected address updates the accounting contact address and may affect its other invoices.</p>
              </section>}
              <Label htmlFor={`start-reason-${memberId}`}>Reason for start / renewal</Label>
              <Textarea id={`start-reason-${memberId}`} required maxLength={2000} value={form.reason} onChange={event => edit("reason", event.target.value)} placeholder="Record why this membership is being started or renewed" />
            </div>
          </fieldset>
          {!attempt && !saved && <Button type="submit" variant="outline" disabled={!valid || !!pending || !structures.length}>{pending === "preview" ? "Preparing preview…" : "Preview membership"}</Button>}
        </form>}
        {preview && <div data-testid="member-start-preview" className="rounded-md border p-4 space-y-3" aria-live="polite">
          <p className="font-medium">Preview only — no membership created</p>
          {quote && <>
            <p className="text-sm">{selected?.name} · {isFlat ? "Flat price" : bands.find(item => String(item.id) === form.bandId)?.label}</p>
            <QuoteDetails quote={quote} />
          </>}
          <Blockers items={preview.blockers} />
          {quote && !completeQuote && <p role="alert" className="text-sm">The server quote is incomplete or does not match the selected request. Request a fresh preview before confirming.</p>}
          {!preview.expectedQuote && !preview.blockers?.length && <p className="text-sm text-muted-foreground">This preview is incomplete. Please preview the membership again before confirming.</p>}
          <Button type="button" disabled={!canCreate || locked} onClick={() => openConfirmation()}>Review and confirm membership</Button>
        </div>}
      </>}
      {requestError && <div role="alert" className="text-sm space-y-2"><p>{requestError}</p></div>}
      {attempt && !saved && <div className="rounded-md border p-3 space-y-2 text-sm" role="status">
        <p className="font-medium">Previous creation outcome is unconfirmed</p>
        <p>The original request is retained in this tab, including after reload. Fields are locked. Retry the same request to check the outcome without creating a duplicate; do not start another request.</p>
        {outcome && <p>Server request status: {outcome.request?.status || "Not supplied"}. {outcome.reconciliation_required ? "Reconciliation is required. Contact your finance administrator; no successful payment is confirmed." : "Creation has not yet been confirmed. This is not a payment receipt."}</p>}
        <p className="break-all">Request key: {attempt.idempotencyKey}</p>
        <Button variant="outline" disabled={!!pending} onClick={() => openConfirmation()}>Review retry</Button>
      </div>}
      {outcome && !saved && !attempt && <div role="status" className="rounded-md border p-3 text-sm space-y-1">
        <p className="font-medium">Saved request · {outcome.request?.status || "Outcome unconfirmed"}</p>
        <p>{outcome.reconciliation_required ? "Reconciliation is required. Review and recover the same saved request below; do not create another membership." : "The request remains pending. This is not a payment receipt."}</p>
      </div>}
      {saved?.record && <div role="status" className="rounded-md border p-3 text-sm space-y-1">
        <p className="font-medium">Membership record created</p>
        <p>{saved.record.payment_status === "paid" && saved.record.total_with_vat === 0 ? "Zero-value membership recorded — no payment collected." : "Creation is not a payment receipt. Review the recorded payment status in membership history below."}</p>
        <p>Recorded payment status: {saved.record.payment_status || "Not supplied"}.{saved.accounting_pending ? " Accounting processing is pending." : ""}</p>
      </div>}
      {saved && <div role="status" className="rounded-md border p-3 text-sm space-y-2">
        {!saved.record && <p className="font-medium">Membership request saved · {saved.request.id}</p>}
        <RequestState request={saved.request} />
        <AuthorizationLink request={saved.request} paymentUrl={saved.paymentUrl} />
      </div>}
      {!isLoading && <section aria-label="Saved membership start requests" className="space-y-3">
        <details open={requests.some(item => needsSetupRecovery(item) || item.status === "awaiting_member_authorization") || isError}>
        <summary className="text-sm font-medium cursor-pointer">Membership setup history ({requests.length})</summary>
        {!requests.length ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{isError ? "Saved requests could not be confirmed. Retry loading options." : "No start / renewal requests have been recorded in this workflow."}</p> :
          <ol className="space-y-3">{requests.map(item => <li key={item.id} className="rounded-md border p-3 space-y-2 text-sm">
            <RequestState request={item} />
            <AuthorizationLink request={item} />
            <details>
            <summary className="cursor-pointer text-muted-foreground">View setup details</summary>
            {item.quote && <QuoteDetails quote={item.quote} />}
            <p className="whitespace-pre-wrap break-words">Reason: {item.reason || "Not supplied"}</p>
            <p className="break-all">Request {item.id}</p>
            <p>Request status: {item.status || "Not supplied"} · Payment status: {item.payment_status || "Not supplied"}</p>
            {item.record_id && <p className="break-all">Membership record: {item.record_id}</p>}
            </details>
            {item.accounting_pending && <p>Accounting processing is pending. This is not evidence of payment.</p>}
            {needsSetupRecovery(item) && <p role="alert">{item.status === "notification_pending"
              ? "The membership is saved, but its notification did not finish. Review the saved setup before retrying."
              : "Some setup processing could not be confirmed. Review the saved setup before retrying; do not create another membership."}</p>}
            {item.canResume === true && needsSetupRecovery(item) && <>
              <Button variant="outline" disabled={!!pending || !!attempt || isError} onClick={() => openConfirmation(item)} aria-label={`Review recovery for request ${item.id}`}>Review recovery</Button>
              <p className="text-xs text-muted-foreground">{attempt ? "Resolve the original retained request before recovering another request." : "Recovery uses the saved request, without re-pricing or creating another membership term."}</p>
            </>}
          </li>)}</ol>}
        </details>
      </section>}
      <Dialog open={confirmOpen} onOpenChange={open => { if (!pending) setConfirmOpen(open); }}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto" hideCloseButton={!!pending} onEscapeKeyDown={event => { if (pending) event.preventDefault(); }} onPointerDownOutside={event => { if (pending) event.preventDefault(); }}>
          <DialogHeader>
            <DialogTitle>{recoveryTarget ? "Recover the saved membership request?" : attempt ? "Retry the original membership request?" : "Confirm membership creation"}</DialogTitle>
            <DialogDescription>{recoveryTarget ? "Retry unfinished processing for this saved membership. This will not create another membership or change its price or dates. It may finish creating the invoice or sending a notification; it does not mark an unpaid invoice as paid." : attempt ? "This sends exactly the same request and request key. A previous attempt may already have completed." : "This creates a financial membership record. Confirm only after reviewing the term, amount and payment option."}</DialogDescription>
          </DialogHeader>
          {recoveryTarget ? <div className="text-sm space-y-2">
            <p className="break-all">Request {recoveryTarget.id}</p>
            <QuoteDetails quote={recoveryTarget.quote} />
            <p>Request status: {recoveryTarget.status || "Not supplied"} · Payment status: {recoveryTarget.payment_status || "Not supplied"}</p>
          </div> : attempt ? <div className="text-sm space-y-2">
            <QuoteDetails quote={attemptQuote} />
            {!attemptQuote && <p>The original financial breakdown is unavailable in this tab. This retry submits only the original request; it does not select a new price or initiate a card or Direct Debit payment.</p>}
            <p>Structure ID: {attempt.configId} · Tier ID: {attempt.bandId || "Flat price"}</p>
            <p>Start date: {dateLabel(attempt.startDate)} · {modeLabel(attempt.paymentMode)}</p>
            <p className="whitespace-pre-wrap break-words">Reason: {attempt.reason}</p>
            <p className="break-all">Request key: {attempt.idempotencyKey}</p>
          </div> : <><p className="text-sm font-medium">{selected?.name}</p><QuoteDetails quote={quote} /><p className="text-sm whitespace-pre-wrap break-words">Reason: {form.reason}</p></>}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={acknowledged} disabled={!!pending} onChange={event => setAcknowledged(event.target.checked)} className="mt-1" />
            <span>I have reviewed this request and explicitly authorise {recoveryTarget ? "recovery of this saved request, not a new membership purchase" : attempt ? "retrying the same membership creation request" : "creating this membership with the selected payment option"}.</span>
          </label>
          <DialogFooter>
            <Button variant="outline" disabled={!!pending} onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button disabled={!acknowledged || !!pending} onClick={() => submit(recoveryTarget ? "resume" : "create")}>{pending ? "Submitting membership…" : recoveryTarget ? "Confirm recovery" : attempt ? "Confirm retry" : "Confirm and create membership"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CardContent>
  </Card>;
}

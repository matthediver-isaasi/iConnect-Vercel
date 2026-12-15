import { reservationSelection, savedReservationAcceptance, isGuestOwnedReservation } from "@/lib/eventReservationSelection.mjs";
import { useOwnedEventReservation } from "@/contexts/EventReservationContext";
import DOMPurify from "dompurify";
import "./EventReservationIntegration.css";
import RegistrationAssociationField from "./RegistrationAssociationField";
import UnifiedBookingCustomer from "./UnifiedBookingCustomer";
import { useUnifiedBookingCapability } from "@/hooks/useUnifiedBookingCapability";
import { invoiceAddressDraft } from "@/lib/eventInvoiceAddress.mjs";
import { bookingBillingAddress } from "@/lib/bookingBillingAddress.mjs";
import { resolveCountryToIso2 } from "../../../../shared/countries.js";
import PublicInvoicePoAddressFields from "./PublicInvoicePoAddressFields";
import { normalizePublicInvoicePoAddress, publicInvoicePoAddressError } from "../../../../shared/publicInvoicePoAddress.js";
import WaitingListCheckout from "./WaitingListCheckout";
import { useEventCodeOfConduct } from "@/hooks/useEventCodeOfConduct";
import CodeOfConductAcceptance from "./CodeOfConductAcceptance";
import { offerEventRegistrationConsent, cancelEventRegistrationConsent } from "./EventRegistrationConsent";
import { v4 as uuidv4 } from "uuid";
import { requireAttendeeJobTitle, missingAttendeeJobTitle } from "../../../../shared/attendeeJobTitleRequirement.js";
import PurchaserIdentityFields from "@/components/booking/PurchaserIdentityFields";
import { ticketMemberPolicy, purchaseIdentity, validatePurchaseIdentities } from "@/utils/publicTicketMembers";

import React, { useState, useEffect, useCallback, useRef, useSyncExternalStore } from "react";
import { base44, getActiveTenantId, subscribeToActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";
import { useEventInvoiceAddress } from "./EventInvoiceAddressStep";
import { invoiceAddressRequired, invoiceAddressSelectionPayload, invoiceAddressConflictMessage } from "@/lib/eventInvoiceAddress.mjs";
import { eventPurchaseRequestFingerprint, resolveEventPurchaseRequest } from "@/lib/eventPurchaseRequest.mjs";
import { resolveProgramRegistrationAttempt, finishProgramRegistrationAttempt, hasProgramRegistrationAttempt } from '@/lib/programRegistrationAttempt.mjs';
import { getViewerProtectedWorkGeneration, subscribeToViewerProtectedWork, isViewerProtectedWorkPaused } from "@/lib/viewerProtectedWorkGate";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Loader2, Ticket, AlertCircle, PoundSterling, Wallet, CreditCard, Tag, Gift, CheckCircle, CheckCircle2, Users, Wifi, LogIn, Lock, Calendar, MapPin, Copy, ArrowRight, Heart, Receipt } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { createPageUrl } from "@/utils";
import { loadStripe } from "@stripe/stripe-js";
import { Elements, AddressElement, PaymentElement, useStripe, useElements } from "@stripe/react-stripe-js";
import VoucherSelector from "./VoucherSelector";
import { useBookingVouchers } from './useBookingVouchers';
import { normalizeVoucherSettings } from '../../../../shared/voucherPolicy.js';
import { useBalancesRealtime } from "@/hooks/useBalancesRealtime";
import { publicClient } from "@/api/publicClient";
import { getEffectiveTicketPrice } from "@/lib/ticketPricing";
import { isTbcReplacementDisplayActive, resolveTbcCtaLabel, resolveTbcSummaryTitle } from "@/lib/tbcBookingReplacement.mjs";
import {
  isPublicInvoicePoAvailable,
  isPublicInvoicePurchaserComplete,
  normalizePublicInvoicePurchaser,
} from "@/lib/publicInvoicePo.mjs";
import {
  resolveEffectiveEventPaymentSelection,
  resolveCoveredEventPaymentMethod,
  resolveSavedPaidEventPaymentSelection,
} from "@/lib/eventPaymentSelection.mjs";
import { resolveEventPaymentPolicy } from "../../../../shared/eventPaymentPolicy.js";
import { isTicketReleased, ticketReleaseMessage } from "../../../../shared/ticketRelease.js";
import { useTicketReleaseClock } from "@/hooks/useTicketReleaseClock";

// Stripe promise will be initialized dynamically
let stripePromise = null;

function InlineDonationSection({ donationConfig, event, paymentEmail, bookingReference, stripeReady }) {
  const [selectedAmount, setSelectedAmount] = useState(null);
  const [customAmount, setCustomAmount] = useState('');
  const [giftAid, setGiftAid] = useState(false);
  const [giftAidAddress1, setGiftAidAddress1] = useState('');
  const [giftAidAddress2, setGiftAidAddress2] = useState('');
  const [giftAidCity, setGiftAidCity] = useState('');
  const [giftAidPostcode, setGiftAidPostcode] = useState('');
  const [donationSubmitting, setDonationSubmitting] = useState(false);
  const [donationClientSecret, setDonationClientSecret] = useState(null);
  const [donationCompleted, setDonationCompleted] = useState(false);
  const [donationError, setDonationError] = useState(null);

  const presetAmounts = donationConfig?.preset_amounts || [5, 10, 25, 50];
  const allowCustomAmount = donationConfig?.allow_custom_amount !== false;
  const customMessage = donationConfig?.custom_message || '';
  const donationAmount = selectedAmount || parseFloat(customAmount) || 0;
  const giftAidBonus = giftAid ? donationAmount * 0.25 : 0;
  const isGiftAidValid = !giftAid || (giftAidAddress1.trim() && giftAidCity.trim() && giftAidPostcode.trim());
  const canDonate = donationAmount > 0 && isGiftAidValid && !donationSubmitting && stripeReady;

  const handleDonate = async () => {
    if (!canDonate) return;
    setDonationSubmitting(true);
    setDonationError(null);
    try {
      const response = await base44.functions.invoke('createStripePaymentIntent', {
        amount: donationAmount,
        currency: 'gbp',
        memberEmail: paymentEmail,
        metadata: {
          event_id: event.id,
          event_title: (event.title || '').substring(0, 200),
          payment_type: 'donation',
          booking_reference: bookingReference || '',
          gift_aid: giftAid ? 'true' : 'false',
          gift_aid_amount: giftAid ? giftAidBonus.toFixed(2) : '0',
          member_email: paymentEmail
        }
      });

      if (response.data.success) {
        setDonationClientSecret(response.data.clientSecret);
      } else {
        setDonationError('Could not set up donation payment. Please try again.');
        setDonationSubmitting(false);
      }
    } catch (err) {
      console.error('[InlineDonation] Error creating payment intent:', err);
      setDonationError('Something went wrong. Please try again.');
      setDonationSubmitting(false);
    }
  };

  const handleDonationPaymentSuccess = async () => {
    setDonationCompleted(true);
    setDonationClientSecret(null);
    setDonationSubmitting(false);

    try {
      await base44.functions.invoke('recordDonation', {
        event_id: event.id,
        booking_reference: bookingReference,
        amount: donationAmount,
        currency: 'gbp',
        gift_aid: giftAid,
        gift_aid_address: giftAid ? {
          address_line_1: giftAidAddress1.trim(),
          address_line_2: giftAidAddress2.trim(),
          city: giftAidCity.trim(),
          postcode: giftAidPostcode.trim()
        } : null,
        donor_email: paymentEmail
      });
    } catch (err) {
      console.error('[InlineDonation] Error recording donation:', err);
    }

    toast.success('Thank you for your generous donation!');
  };

  if (donationCompleted) {
    return (
      <div className="p-4 rounded-md border border-pink-200 bg-pink-50 dark:border-pink-800 dark:bg-pink-950/20 space-y-2 text-center">
        <div className="flex justify-center">
          <Heart className="w-6 h-6 text-pink-600" />
        </div>
        <p className="text-sm font-medium" data-testid="text-donation-thank-you">Thank you for your donation of {'\u00a3'}{donationAmount.toFixed(2)}</p>
        {giftAid && (
          <p className="text-xs text-muted-foreground">
            With Gift Aid, your total contribution is worth {'\u00a3'}{(donationAmount + giftAidBonus).toFixed(2)}
          </p>
        )}
      </div>
    );
  }

  if (donationClientSecret) {
    if (!stripePromise) {
      return (
        <div className="p-4 rounded-md border border-pink-200 bg-pink-50/50 dark:border-pink-800 dark:bg-pink-950/10 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-pink-600" />
          <span className="text-sm text-muted-foreground">Loading payment...</span>
        </div>
      );
    }
    return (
      <div className="p-4 rounded-md border border-pink-200 bg-pink-50/50 dark:border-pink-800 dark:bg-pink-950/10 space-y-3">
        <h3 className="text-sm font-medium flex items-center gap-2">
          <Heart className="w-4 h-4 text-pink-600" />
          Complete Your Donation
        </h3>
        <Elements stripe={stripePromise} options={{ clientSecret: donationClientSecret }}>
          <StripePaymentForm
            clientSecret={donationClientSecret}
            onSuccess={handleDonationPaymentSuccess}
            onCancel={() => {
              setDonationClientSecret(null);
              setDonationSubmitting(false);
            }}
            amount={donationAmount}
            returnUrl={window.location.href}
          />
        </Elements>
      </div>
    );
  }

  return (
    <div className="p-4 rounded-md border border-pink-200 bg-pink-50/50 dark:border-pink-800 dark:bg-pink-950/10 space-y-4">
      <div className="space-y-1">
        <h3 className="text-sm font-medium flex items-center gap-2">
          <Heart className="w-4 h-4 text-pink-600" />
          Would you like to make a donation?
        </h3>
        {customMessage && (
          <p className="text-xs text-muted-foreground">{customMessage}</p>
        )}
      </div>

      <div className="space-y-3">
        <div className="grid grid-cols-4 gap-2">
          {presetAmounts.map((amount) => (
            <Button
              key={amount}
              type="button"
              size="sm"
              variant={selectedAmount === amount ? 'default' : 'outline'}
              className={selectedAmount === amount ? 'ring-2 ring-pink-300' : ''}
              onClick={() => {
                setSelectedAmount(amount);
                setCustomAmount('');
              }}
              data-testid={`button-donation-amount-${amount}`}
            >
              {'\u00a3'}{amount}
            </Button>
          ))}
        </div>

        {allowCustomAmount && (
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">
              {'\u00a3'}
            </span>
            <Input
              type="number"
              min="1"
              step="0.01"
              placeholder="Custom amount"
              value={customAmount}
              onChange={(e) => {
                setCustomAmount(e.target.value);
                setSelectedAmount(null);
              }}
              className="pl-7"
              data-testid="input-custom-donation-amount"
            />
          </div>
        )}
      </div>

      {donationAmount > 0 && (
        <div className="space-y-3 pt-2 border-t border-pink-200 dark:border-pink-800">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label htmlFor="inline-gift-aid" className="text-xs flex items-center gap-1.5">
                <Gift className="w-3.5 h-3.5 text-green-600" />
                Boost with Gift Aid (25%)
              </Label>
              <p className="text-xs text-muted-foreground">UK taxpayers only</p>
            </div>
            <Switch
              id="inline-gift-aid"
              checked={giftAid}
              onCheckedChange={setGiftAid}
              data-testid="switch-donation-gift-aid"
            />
          </div>

          {giftAid && (
            <div className="space-y-2 p-3 bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
              <p className="text-xs text-green-800 dark:text-green-300 flex items-start gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                I confirm I am a UK taxpayer and understand that if I pay less Income Tax and/or Capital Gains Tax
                than the Gift Aid claimed, it is my responsibility to pay any difference.
              </p>
              <div className="space-y-1.5">
                <Input
                  placeholder="Address line 1 *"
                  value={giftAidAddress1}
                  onChange={(e) => setGiftAidAddress1(e.target.value)}
                  className="text-sm"
                  data-testid="input-donation-gift-aid-address1"
                />
                <Input
                  placeholder="Address line 2"
                  value={giftAidAddress2}
                  onChange={(e) => setGiftAidAddress2(e.target.value)}
                  className="text-sm"
                  data-testid="input-donation-gift-aid-address2"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <Input
                    placeholder="City / Town *"
                    value={giftAidCity}
                    onChange={(e) => setGiftAidCity(e.target.value)}
                    className="text-sm"
                    data-testid="input-donation-gift-aid-city"
                  />
                  <Input
                    placeholder="Postcode *"
                    value={giftAidPostcode}
                    onChange={(e) => setGiftAidPostcode(e.target.value)}
                    className="text-sm"
                    data-testid="input-donation-gift-aid-postcode"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="p-2 rounded-md bg-pink-100/50 dark:bg-pink-900/20 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Your donation</span>
              <span className="font-semibold">{'\u00a3'}{donationAmount.toFixed(2)}</span>
            </div>
            {giftAid && (
              <>
                <div className="flex items-center justify-between mt-0.5">
                  <span className="text-green-600 text-xs">Gift Aid (25%)</span>
                  <span className="text-green-600 text-xs font-semibold">+ {'\u00a3'}{giftAidBonus.toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between mt-0.5 pt-1 border-t border-pink-200 dark:border-pink-800">
                  <span className="font-medium text-xs">Total impact</span>
                  <span className="font-bold text-sm">{'\u00a3'}{(donationAmount + giftAidBonus).toFixed(2)}</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {donationError && (
        <div className="flex items-start gap-2 p-2 bg-red-50 border border-red-200 rounded-md">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 text-red-600 shrink-0" />
          <p className="text-xs text-red-800">{donationError}</p>
        </div>
      )}

      {donationAmount > 0 && (
        <Button
          type="button"
          onClick={handleDonate}
          disabled={!canDonate}
          className="w-full bg-gradient-to-r from-pink-500 to-rose-500 text-white"
          data-testid="button-confirm-donation"
        >
          {donationSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              Setting up...
            </>
          ) : (
            <>
              <Heart className="w-4 h-4 mr-1.5" />
              Donate {'\u00a3'}{donationAmount.toFixed(2)}
            </>
          )}
        </Button>
      )}
    </div>
  );
}

export function buildUnifiedStripeBillingDetails(selection, purchaser) {
  const addr = selection?.address;
  const line1 = String(addr?.invoicing_address_line1 || "").trim();
  const line2 = String(addr?.invoicing_address_line2 || "").trim();
  const city = String(addr?.invoicing_city || "").trim();
  const state = String(addr?.invoicing_region || "").trim();
  const postalCode = String(addr?.invoicing_postal_code || "").trim();
  const country = resolveCountryToIso2(addr?.invoicing_country);
  if (!line1 || !city || !postalCode || !country) return null;
  const name = [purchaser?.first_name, purchaser?.last_name]
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .join(" ");
  const email = String(purchaser?.email || "").trim();
  return {
    ...(name ? { name } : {}),
    ...(email ? { email } : {}),
    address: {
      line1,
      ...(line2 ? { line2 } : {}),
      city,
      ...(state ? { state } : {}),
      postal_code: postalCode,
      country,
    },
  };
}

// Stripe Payment Form Component
function StripePaymentForm({
  clientSecret,
  onSuccess,
  onCancel,
  amount,
  returnUrl,
  bookingBlocked = false,
  collectBillingAddress = true,
  billingDetails = null,
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState(null);
  const passBillingDetails = !collectBillingAddress && Boolean(billingDetails?.address);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!stripe || !elements || bookingBlocked) {
      return;
    }

    setProcessing(true);
    setError(null);

    try {
      const confirmParams = {
        return_url: returnUrl || window.location.href,
        ...(passBillingDetails ? { payment_method_data: { billing_details: billingDetails } } : {}),
      };
      const { error: submitError } = await stripe.confirmPayment({
        elements,
        confirmParams,
        redirect: 'if_required'
      });

      if (submitError) {
        setError(submitError.message);
        setProcessing(false);
      } else {
        onSuccess();
      }
    } catch (err) {
      console.error("Stripe confirmPayment error:", err);
      setError(err.message);
      setProcessing(false);
    }
  };

  const paymentElementOptions = collectBillingAddress || passBillingDetails
    ? { layout: "tabs", fields: { billingDetails: { address: "never" } } }
    : { layout: "tabs" };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg">
        <p className="text-sm text-blue-900">
          <strong>Amount to charge:</strong> £{amount.toFixed(2)}
        </p>
      </div>

      <div>
        {collectBillingAddress && <AddressElement options={{ mode: "billing" }} />}
        <PaymentElement options={paymentElementOptions} />
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg">
          <AlertCircle className="w-4 h-4 mr-0.5 mt-0.5 text-red-600 shrink-0" />
          <p className="text-sm text-red-800">{error}</p>
        </div>
      )}

      <div className="flex gap-3">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={processing}
          className="flex-1"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!stripe || processing || bookingBlocked}
          className="flex-1 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700"
        >
          {processing ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Processing...
            </>
          ) : (
            `Pay £${amount.toFixed(2)}`
          )}
        </Button>
      </div>
    </form>
  );
}

// Isolate waiting mode before mounting ANY payment hooks or return handlers.
export default function PaymentOptions(props) {
  const owned = useOwnedEventReservation();
  const guestOwned = isGuestOwnedReservation(owned?.snapshot);
  const checkoutProps = guestOwned ? { ...props, memberInfo: null, organizationInfo: null, isGuestCheckout: true } : props;
  if (props.reservation?.intercept && !props.reservation.active) {
    return <div className="event-reservation-notice" aria-live="polite">
      {props.reservation.error ? <>
        <h3>Registration could not be checked</h3>
        <p role="alert">We could not verify how to reserve your places. No booking or payment has been submitted.</p>
        <Button type="button" variant="outline" className="mt-3" onClick={props.reservation.retry}>Try again</Button>
      </> : <div className="event-reservation-loading" role="status">
        <span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" />
        <p>Checking registration availability…</p>
      </div>}
    </div>;
  }
  return props.event?.waiting_list_enabled === true
    ? <WaitingListCheckout key={`${props.event.id}:${props.memberInfo?.tenant_id}:${props.memberInfo?.id}`} {...props} />
    : <NormalPaymentOptions key={props.reservation?.owned ? 'reservation' : 'registration'} {...checkoutProps} />;
}

function NormalPaymentOptions({
  reservation = null,
  reservationItems = null,
  totalCost, 
  memberInfo, 
  organizationInfo, 
  attendees, 
  numberOfLinks, 
  event, 
  submitting, 
  setSubmitting, 
  registrationMode, 
  refreshOrganizationInfo,
  isOneOffEvent = false,
  oneOffCostDetails = null,
  ticketPrice = 0,
  isFeatureExcluded = () => false,
  selectedTicketClass = null,
  checkoutTicketClasses = null,
  ticketSelectionUnavailable = false,
  onCanProceedChange = null,
  isGuestCheckout = false,
  guestBookingForSelf = undefined,
  guestInfo = null,
  attendeeIsPurchaser = false,
  noTicketsForRole = false,
  isSoldOut = false,
  isRegistrationClosed = false,
  hasAttendeesWithMissingNames = false,
  hasBookingTerms: providedHasBookingTerms = false,
  bookingTerms: providedBookingTerms = '',
  termsAccepted: providedTermsAccepted = false,
  setTermsAccepted: providedSetTermsAccepted = null,
  onShowTermsModal: providedOnShowTermsModal = null,
  collectThirdPartyConsent = false,
  thirdPartyConsent = true,
  setThirdPartyConsent = null,
  checkGuestEmailIsMember = null,
  checkingMemberEmail = false,
  guestEmailIsMember = false,
  onGuestLoginRequired = null,
  isComplexEvent = false,
  complexEventApi = null,
  onComplexBookingComplete = null,
  renderAsCard = true,
  allocationContext = null,
  // TBC events with "Replace standard booking elements" on:
  // { message, ctaLabel } — hides the pricing/summary display (unless payment
  // is still required) and overrides the "Confirm Booking" button label.
  // Booking action, terms display and enforcement are unchanged.
  tbcBookingReplacement = null
}) {
  const [internalSubmitting, setInternalSubmitting] = useState(false);
  const [selectedProgramOwner, setSelectedProgramOwner] = useState(null);
  const programTicketOwner = selectedProgramOwner || (organizationInfo?.id ? 'organization' : 'member');
  const isSubmitting = submitting !== undefined ? submitting : internalSubmitting;
  const doSetSubmitting = setSubmitting || setInternalSubmitting;
  const activeTenant = useSyncExternalStore(subscribeToActiveTenantId, getActiveTenantId, () => null);
  const offerCommunications = result => offerEventRegistrationConsent(result, {
    eventId: event.id, kind: isComplexEvent ? 'complex' : 'simple', memberId: memberInfo?.id,
  });
  useEffect(() => {
    if (reservation?.active) return undefined;
    if (!allocationContext) void offerCommunications(null);
    return () => cancelEventRegistrationConsent({
      eventId: event.id, kind: isComplexEvent ? 'complex' : 'simple', memberId: memberInfo?.id,
    });
  }, [event.id, memberInfo?.id, isComplexEvent]);
  const viewerGeneration = useSyncExternalStore(subscribeToViewerProtectedWork,
    getViewerProtectedWorkGeneration, getViewerProtectedWorkGeneration);
  const checkoutIdentity = JSON.stringify([event?.id, memberInfo?.id, memberInfo?.email, memberInfo?.tenant_id,
    activeTenant, viewerGeneration, isGuestCheckout, isComplexEvent]);
  const checkoutEpoch = useRef({ identity: checkoutIdentity, epoch: 0 });
  if (checkoutEpoch.current.identity !== checkoutIdentity) {
    checkoutEpoch.current = { identity: checkoutIdentity, epoch: checkoutEpoch.current.epoch + 1 };
  }
  const checkoutScope = JSON.stringify([checkoutIdentity, checkoutEpoch.current.epoch]);
  const liveCheckoutScope = useRef(checkoutScope);
  liveCheckoutScope.current = checkoutScope;
  const stripeAttempt = useRef(null);
  const checkoutMounted = useRef(false);
  useEffect(() => {
    checkoutMounted.current = true;
    return () => { checkoutMounted.current = false; };
  }, []);
  const invoiceAddress = useEventInvoiceAddress({
    scopeKey: checkoutScope, eventId: event?.id, source: isComplexEvent ? "complex" : "simple",
    request: (url, options) => adminFetch(url, options, memberInfo?.tenant_id || activeTenant),
  });
  const unifiedDiscovery = useUnifiedBookingCapability({
    eventId: event?.id, source: isComplexEvent ? "complex" : "simple", viewerId: memberInfo?.id,
    tenantId: memberInfo?.tenant_id || activeTenant || event?.tenant_id,
    enabled: !reservation?.owned && (isOneOffEvent || isComplexEvent),
  });
  const unifiedBooking = !reservation?.owned && unifiedDiscovery.data?.version === 2 && unifiedDiscovery.data?.enabled === true;
  const [unifiedDraft, setUnifiedDraft] = useState(null);
  const firstCustomer = unifiedDiscovery.data?.choices?.[0];
  const unifiedInvoiceSelection = unifiedDraft?.scope === checkoutScope ? unifiedDraft.value
    : firstCustomer ? { kind: firstCustomer.kind, id: firstCustomer.id, address: bookingBillingAddress(invoiceAddressDraft(firstCustomer.invoicingAddress)) }
      : { kind: 'guest', address: bookingBillingAddress() };
  const unifiedBookingPayload = unifiedBooking ? { booking_contract_version: 2, unifiedInvoiceSelection } : {};

  const [selectedVouchers, setSelectedVouchers] = useState([]);
  const [voucherOrderManual, setVoucherOrderManual] = useState(false);
  const [trainingFundAmount, setTrainingFundAmount] = useState(0);
  const [remainingBalancePaymentMethod, setRemainingBalancePaymentMethod] = useState(
    isComplexEvent ? 'card' : (memberInfo ? 'account' : 'card')
  );
  const [purchaseOrderNumber, setPurchaseOrderNumber] = useState('');
  const memberCreationTickets = (checkoutTicketClasses || (selectedTicketClass ? [selectedTicketClass] : []))
    .filter(ticket => !memberInfo && ticketMemberPolicy(ticket).create_member_records);
  const ticketRequiresPurchaserIdentity = memberCreationTickets.length > 0;
  const purchaseRequestId = useRef(null);
  const purchaseRequestFingerprint = useRef(null);
  const getPurchaseRequestId = () => {
    const resolved = resolveEventPurchaseRequest({
      fingerprint: currentPurchaseFingerprint,
      key: `purchase_request_id_${isComplexEvent ? 'complex' : 'standard'}_${event.id}`,
      previous: { id: purchaseRequestId.current, fingerprint: purchaseRequestFingerprint.current },
      storage: {
        getItem: key => sessionStorage.getItem(key),
        setItem: (key, value) => sessionStorage.setItem(key, value),
      },
      createId: uuidv4,
    });
    purchaseRequestId.current = resolved.id;
    purchaseRequestFingerprint.current = resolved.fingerprint;
    return purchaseRequestId.current;
  };
  const [separatePurchaserInfo, setPurchaserInfo] = useState(() => reservation?.active
    ? purchaseIdentity(reservation.purchaser || reservation.initialAnswers?.purchaser)
    : (ticketRequiresPurchaserIdentity ? purchaseIdentity() : ({
    first_name: guestInfo?.first_name || '',
    last_name: guestInfo?.last_name || '',
    email: guestInfo?.email || '',
    organization: guestInfo?.organization || '',
    registration_association: guestInfo?.registration_association || null,
    phone: guestInfo?.phone || '',
    job_title: guestInfo?.job_title || ''
  })));
  const hasRegistrationAssociations = !unifiedBooking && !memberInfo && Boolean(guestInfo?.registration_association
    || separatePurchaserInfo.registration_association || attendees.some(person => person.registration_association));
  const requiresPurchaserIdentity = unifiedBooking && isGuestCheckout || ticketRequiresPurchaserIdentity || hasRegistrationAssociations;
  // Association-only simple/group bookings already collect the purchaser's
  // full identity in the guest form; do not introduce a hidden self-choice gate.
  const associationSelfPurchaser = hasRegistrationAssociations && !ticketRequiresPurchaserIdentity
    && (!isComplexEvent || !!event?.member_group_id);
  const selfBookingChoiceRequired = !unifiedBooking && ticketRequiresPurchaserIdentity && isGuestCheckout
    && (!isComplexEvent || !!event?.member_group_id) && guestBookingForSelf !== undefined;
  const basePurchaserInfo = associationSelfPurchaser || (selfBookingChoiceRequired && guestBookingForSelf === true)
    ? { ...purchaseIdentity(guestInfo), ...normalizePublicInvoicePoAddress(separatePurchaserInfo) } : separatePurchaserInfo;
  // Complex-event funnel layout: the single attendee is the person booking, so
  // a guest is not asked for the same details again as purchaser.
  const funnelSelfPurchaser = attendeeIsPurchaser && reservation?.active && !reservation?.purchaser
    && isGuestCheckout && attendees?.length === 1 ? purchaseIdentity(attendees[0]) : null;
  const purchaserInfo = reservation?.purchaser || funnelSelfPurchaser || (reservation?.active ? separatePurchaserInfo : unifiedBooking && isGuestCheckout
    ? { ...(requiresPurchaserIdentity ? basePurchaserInfo : { ...guestInfo, ...basePurchaserInfo,
        first_name: basePurchaserInfo.first_name || guestInfo?.first_name, last_name: basePurchaserInfo.last_name || guestInfo?.last_name,
        email: basePurchaserInfo.email || guestInfo?.email }), ...unifiedInvoiceSelection.address }
    : basePurchaserInfo);
  const showPurchaserFields = !funnelSelfPurchaser && ((reservation?.active && isGuestCheckout) || (requiresPurchaserIdentity
    && !associationSelfPurchaser && (!selfBookingChoiceRequired || guestBookingForSelf === false)));
  const [showStripeModal, setShowStripeModal] = useState(false);
  const [stripeClientSecret, setStripeClientSecret] = useState(null);
  const [stripePaymentIntentId, setStripePaymentIntentId] = useState(null);
  useEffect(() => {
    setShowStripeModal(false);
    setStripeClientSecret(null);
    setStripePaymentIntentId(null);
  }, [checkoutScope]);
  const [stripeAvailable, setStripeAvailable] = useState(false);
  const [poSupplyLater, setPoSupplyLater] = useState(true);

  const releaseTickets = checkoutTicketClasses || (selectedTicketClass ? [selectedTicketClass] : []);
  const releaseNowMs = useTicketReleaseClock(releaseTickets);
  const releaseBlockedTickets = releaseTickets.filter(ticket =>
    !(allocationContext?.ticketTypeId && String(ticket?.id) === String(allocationContext.ticketTypeId))
    && !isTicketReleased(ticket, releaseNowMs));
  const ticketBookingUnavailable = (isOneOffEvent || isComplexEvent)
    && (ticketSelectionUnavailable || releaseBlockedTickets.length > 0);
  const latestTicketGate = useRef(null);
  latestTicketGate.current = { releaseTickets, ticketSelectionUnavailable, allocationContext };
  const identityItems = isComplexEvent && complexEventApi?._getCartItems
    ? complexEventApi._getCartItems().map(item => ({
      ticketClass: releaseTickets.find(ticket => String(ticket.id) === String(item.ticket_class_id)),
      attendees: item.attendees || [],
    }))
    : [{ ticketClass: selectedTicketClass, attendees: attendees || [] }];
  const associationIdentityError = hasRegistrationAssociations
    && (!purchaserInfo.first_name?.trim() || !purchaserInfo.last_name?.trim()
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(purchaserInfo.email || "") || !purchaserInfo.organization?.trim())
    ? "Please provide first name, last name, a valid email and organisation for the purchaser." : null;
  const purchaseIdentityError = unifiedBooking && isGuestCheckout && (!purchaserInfo.first_name?.trim() || !purchaserInfo.last_name?.trim()
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(purchaserInfo.email || ""))
    ? "Please provide the booker's first name, last name and valid email address."
    : selfBookingChoiceRequired && guestBookingForSelf === null
    ? "Please choose whether you are booking for yourself."
    : (unifiedBooking || reservation?.owned ? null : associationIdentityError) || (ticketRequiresPurchaserIdentity ? validatePurchaseIdentities(purchaserInfo, identityItems, { optionalOrganization: unifiedBooking || reservation?.owned }) : null);
  const guardGuestIdentityEmails = async () => {
    if (memberInfo || !isGuestCheckout) return true;
    const emails = [...new Set([purchaserInfo, guestInfo, ...attendees]
      .map(person => person?.email?.trim().toLowerCase()).filter(Boolean))];
    try {
      for (const email of emails) {
        const result = await publicClient.checkMemberEmail(email);
        if (result?.isMember) {
          toast.error("This email belongs to an existing member. Please log in to continue.");
          onGuestLoginRequired?.();
          return false;
        }
      }
      return true;
    } catch {
      if (!hasRegistrationAssociations) return true;
      toast.error("Unable to check registration email addresses. Please retry.");
      return false;
    }
  };
  const guardPurchaseIdentity = () => {
    if (purchaseIdentityError) {
      toast.error(purchaseIdentityError);
      return false;
    }
    return true;
  };
  const guardTicketBooking = () => {
    if (!reservation?.active && (isOneOffEvent || isComplexEvent) && (unifiedDiscovery.isPending || unifiedDiscovery.isError)) {
      toast.error(unifiedDiscovery.isError ? 'Invoice customer choices could not be checked. Reload checkout before continuing.' : 'Please wait while checkout availability is checked.');
      return false;
    }
    if (!reservation?.active && unifiedBooking && isGuestCheckout && remainingBalance > 0) {
      const missingKey = ['invoicing_address_line1', 'invoicing_city', 'invoicing_postal_code', 'invoicing_country']
        .find(key => !String(unifiedInvoiceSelection.address?.[key] || '').trim());
      if (missingKey) {
        toast.error('Enter billing address line 1, city, postcode and country before continuing.');
        const field = typeof document !== 'undefined' ? document.getElementById(`unified-${missingKey}`) : null;
        if (field) {
          field.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          field.focus?.();
        }
        return false;
      }
    }
    if (!isOneOffEvent && !isComplexEvent) return true;
    const current = latestTicketGate.current;
    const blocked = current.releaseTickets.find(ticket =>
      !(current.allocationContext?.ticketTypeId && String(ticket?.id) === String(current.allocationContext.ticketTypeId))
      && !isTicketReleased(ticket));
    if (blocked || current.ticketSelectionUnavailable) {
      toast.error(blocked ? ticketReleaseMessage(blocked) : 'Please select an available ticket');
      return false;
    }
    return true;
  };

  useEffect(() => {
    if (ticketBookingUnavailable) {
      setShowStripeModal(false);
      setStripeClientSecret(null);
      setStripePaymentIntentId(null);
    }
  }, [ticketBookingUnavailable]);

  useEffect(() => {
    if (reservation?.active) return;
    if (!guestInfo || ticketRequiresPurchaserIdentity) return;
    setPurchaserInfo(previous => ({
      ...previous,
      first_name: guestInfo.first_name || '',
      last_name: guestInfo.last_name || '',
      email: guestInfo.email || '',
      organization: guestInfo.organization || '',
      registration_association: guestInfo.registration_association || null,
      phone: guestInfo.phone || '',
      job_title: guestInfo.job_title || ''
    }));
  }, [
    guestInfo?.first_name,
    guestInfo?.last_name,
    guestInfo?.email,
    guestInfo?.organization,
    guestInfo?.registration_association,
    guestInfo?.phone,
    guestInfo?.job_title,
    ticketRequiresPurchaserIdentity
  ]);
  
  // 3D Secure return handling state
  const [completingPayment, setCompletingPayment] = useState(false);
  const [paymentReturnHandled, setPaymentReturnHandled] = useState(false);
  
  // Booking confirmation state (for guest checkout)
  const [bookingConfirmation, setBookingConfirmation] = useState(null);
  useEffect(() => {
    if (!bookingConfirmation) return;
    try {
      sessionStorage.removeItem(`purchase_request_id_${isComplexEvent ? 'complex' : 'standard'}_${event.id}`);
    } catch { /* Storage may be unavailable. */ }
    purchaseRequestId.current = null;
  }, [bookingConfirmation, isComplexEvent, event.id]);

  // Duplicate registration check state
  const [showDuplicateWarning, setShowDuplicateWarning] = useState(false);
  const [duplicateAttendees, setDuplicateAttendees] = useState([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);

  // Discount code state
  const [discountCodeInput, setDiscountCodeInput] = useState("");
  const [appliedDiscount, setAppliedDiscount] = useState(null);
  const [applyingDiscount, setApplyingDiscount] = useState(false);

  const queryClient = useQueryClient();
  const {
    data: eventPaymentSettings,
    isLoading: eventPaymentSettingsLoading,
    isError: eventPaymentSettingsError,
    refetch: refetchEventPaymentSettings,
  } = useQuery({
    queryKey: ['/api/public/system-settings'],
    queryFn: () => publicClient.listSystemSettings(),
    staleTime: 5 * 60 * 1000,
  });
  // Do not treat a request which is still loading (or failed) as an empty,
  // successfully-loaded settings collection. Missing rows intentionally use
  // the shared policy's backwards-compatible defaults only after a successful
  // response.
  const eventPaymentPolicy = !eventPaymentSettingsLoading
    && !eventPaymentSettingsError
    && Array.isArray(eventPaymentSettings)
    ? resolveEventPaymentPolicy(eventPaymentSettings)
    : null;
  const codeOfConduct = useEventCodeOfConduct(eventPaymentSettings, event?.id,
    !eventPaymentSettingsLoading && !eventPaymentSettingsError && Array.isArray(eventPaymentSettings));
  // The reservation uses this surface's successfully-loaded policy version for
  // both display and submission, not a differently cached page-level copy.
  const configuredTerms = Array.isArray(eventPaymentSettings)
    ? eventPaymentSettings.find(setting => setting.setting_key === 'event_booking_terms')?.setting_value || '' : '';
  const bookingTerms = reservation?.active ? configuredTerms : providedBookingTerms;
  const hasBookingTerms = reservation?.active
    ? Boolean(bookingTerms.trim() && bookingTerms !== '<p><br></p>') : providedHasBookingTerms;
  const [reservationTerms, setReservationTerms] = useState({ content: bookingTerms, accepted: false });
  // Do not resurrect an earlier acceptance if configured content changes away
  // and later changes back while this screen remains mounted.
  if (reservation?.active && reservationTerms.content !== bookingTerms) {
    setReservationTerms({ content: bookingTerms, accepted: false });
  }
  const termsAccepted = reservation?.active
    ? reservationTerms.content === bookingTerms && reservationTerms.accepted : providedTermsAccepted;
  const setTermsAccepted = reservation?.active
    ? value => setReservationTerms({ content: bookingTerms, accepted: value === true }) : providedSetTermsAccepted;
  const [showReservationTerms, setShowReservationTerms] = useState(false);
  const onShowTermsModal = reservation?.active ? () => setShowReservationTerms(true) : providedOnShowTermsModal;
  const liveCodeOfConduct = useRef(codeOfConduct);
  liveCodeOfConduct.current = codeOfConduct;
  const restoredReservationAnswers = useRef(false);
  useEffect(() => {
    if (!reservation?.initialAnswers || restoredReservationAnswers.current || eventPaymentSettingsLoading || eventPaymentSettingsError) return;
    restoredReservationAnswers.current = true;
    const accepted = savedReservationAcceptance(reservation.initialAnswers, bookingTerms, codeOfConduct.content);
    setReservationTerms({ content: bookingTerms, accepted: accepted.terms });
    codeOfConduct.setAccepted(accepted.conduct);
  }, [reservation?.initialAnswers, eventPaymentSettingsLoading, eventPaymentSettingsError, bookingTerms, codeOfConduct.content]);
  useEffect(() => {
    // An unconfirmed card form must not outlive the conduct version it was
    // opened for. Already-paid recovery below retains its original snapshot.
    setShowStripeModal(false);
    setStripeClientSecret(null);
    setStripePaymentIntentId(null);
  }, [codeOfConduct.content, codeOfConduct.required]);
  const guardCodeOfConduct = () => {
    if (liveCodeOfConduct.current.canProceed) return true;
    toast.error('Please accept the Code of Conduct before booking.');
    return false;
  };
  const trainingFundAllowedRoles = organizationInfo?.training_fund_allowed_role_ids || [];
  const voucherAllowedRoles = organizationInfo?.voucher_allowed_role_ids || [];
  const memberRoleId = memberInfo?.role_id;
  const isTrainingFundRoleAllowed = trainingFundAllowedRoles.length === 0
    || (memberRoleId && trainingFundAllowedRoles.includes(memberRoleId));
  const isVoucherRoleAllowed = voucherAllowedRoles.length === 0
    || (memberRoleId && voucherAllowedRoles.includes(memberRoleId));
  const effectivePaymentSelection = resolveEffectiveEventPaymentSelection({
    policy: eventPaymentPolicy,
    selectedVoucherIds: selectedVouchers,
    trainingFundAmount,
    voucherEligible: !isFeatureExcluded('element_EventUseVouchers')
      && (isVoucherRoleAllowed || normalizeVoucherSettings(eventPaymentSettings).individual_vouchers_enabled),
    trainingFundEligible: !isFeatureExcluded('element_EventUseTrainingFund') && isTrainingFundRoleAllowed,
  });
  const {
    voucherEnabled: voucherPaymentEnabled,
    trainingFundEnabled: trainingFundPaymentEnabled,
    selectedVoucherIds: effectiveSelectedVouchers,
    trainingFundAmount: effectiveTrainingFundAmount,
  } = effectivePaymentSelection;

  // Realtime callbacks for balance updates during booking
  const handleVoucherUpdated = useCallback(({ eventType, voucher }) => {
    console.log('[PaymentOptions] Voucher updated via realtime:', eventType, voucher?.id);
    queryClient.invalidateQueries({ queryKey: ['vouchers', organizationInfo?.id] });
    
    if (selectedVouchers.includes(voucher?.id)) {
      toast.warning('Voucher balance changed', {
        description: 'A voucher you selected has been used. Please review your payment options.',
        duration: 5000
      });
    }
  }, [queryClient, organizationInfo?.id, selectedVouchers]);

  const handleTrainingFundUpdated = useCallback(({ oldBalance, newBalance }) => {
    console.log('[PaymentOptions] Training fund updated via realtime:', oldBalance, '->', newBalance);
    if (refreshOrganizationInfo) {
      refreshOrganizationInfo();
    }
    
    if (trainingFundAmount > 0 && newBalance < trainingFundAmount) {
      toast.warning('Training fund balance changed', {
        description: `Available balance is now £${(newBalance || 0).toFixed(2)}. Please adjust your payment.`,
        duration: 5000
      });
      setTrainingFundAmount(Math.min(trainingFundAmount, newBalance || 0));
    }
  }, [refreshOrganizationInfo, trainingFundAmount]);

  // Subscribe to realtime updates for vouchers and training fund
  const { isConnected: realtimeConnected } = useBalancesRealtime(organizationInfo?.id, {
    onVoucherUpdated: handleVoucherUpdated,
    onTrainingFundUpdated: handleTrainingFundUpdated
  });

  // Initialize Stripe by fetching the publishable key from the backend
  useEffect(() => {
    if (reservation?.active) return;
    const initStripe = async () => {
      if (stripePromise) {
        setStripeAvailable(true);
        return;
      }
      if (isComplexEvent) {
        setStripeAvailable(true);
        return;
      }
      try {
        const response = await base44.functions.invoke('getStripePublishableKey', { feature: 'events' });
        if (response.data.publishableKey) {
          stripePromise = loadStripe(response.data.publishableKey);
          setStripeAvailable(true);
        }
      } catch (error) {
        console.error('Failed to load Stripe publishable key:', error);
      }
    };
    initStripe();
  }, [isComplexEvent]);

  // Handle 3D Secure redirect return
  // When a user returns from 3D Secure bank verification, the URL will contain
  // payment_intent and redirect_status params. We detect this and auto-complete the booking.
  useEffect(() => {
    if (reservation?.active) return;
    if (paymentReturnHandled || !event?.id) return;
    
    const urlParams = new URLSearchParams(window.location.search);
    const paymentIntentFromUrl = urlParams.get('payment_intent');
    const redirectStatus = urlParams.get('redirect_status');
    
    if (!paymentIntentFromUrl) return;
    
    setPaymentReturnHandled(true);
    
    console.log('[PaymentOptions] Detected 3D Secure return:', { paymentIntentFromUrl, redirectStatus });
    
    // Clean only Stripe-specific URL params, preserving all others (id, tenant context, etc.)
    const cleanParams = new URLSearchParams(window.location.search);
    cleanParams.delete('payment_intent');
    cleanParams.delete('payment_intent_client_secret');
    cleanParams.delete('redirect_status');
    const cleanSearch = cleanParams.toString();
    window.history.replaceState({}, '', window.location.pathname + (cleanSearch ? '?' + cleanSearch : ''));
    
    if (redirectStatus !== 'succeeded') {
      const savedPayloadKey = `pending_booking_payload_${event.id}`;
      sessionStorage.removeItem(savedPayloadKey);
      toast.error('Payment was not completed. Please try again.');
      return;
    }
    
    // Retrieve saved booking payload from sessionStorage
    const savedPayloadKey = `pending_booking_payload_${event.id}`;
    const savedPayloadJson = sessionStorage.getItem(savedPayloadKey);
    
    if (!savedPayloadJson) {
      console.error('[PaymentOptions] No saved booking payload found after 3D Secure return');
      toast.error('We could not find your booking details after payment verification. Please contact support with your payment reference.');
      return;
    }
    
    let savedPayload;
    try {
      savedPayload = JSON.parse(savedPayloadJson);
    } catch (e) {
      console.error('[PaymentOptions] Failed to parse saved booking payload:', e);
      toast.error('There was an error recovering your booking details. Please contact support.');
      return;
    }
    
    // Verify the payment intent matches what we saved
    if (savedPayload.stripePaymentIntentId !== paymentIntentFromUrl) {
      console.error('[PaymentOptions] PaymentIntent mismatch:', {
        saved: savedPayload.stripePaymentIntentId,
        fromUrl: paymentIntentFromUrl
      });
      toast.error('Payment reference mismatch. Please contact support.');
      return;
    }

    console.log('[PaymentOptions] Completing booking after 3D Secure return with saved payload');
    setCompletingPayment(true);
    
    const completeBookingAfterRedirect = async () => {
      try {
        if (savedPayload.isComplexEvent && complexEventApi) {
          const savedPaymentSelection = resolveSavedPaidEventPaymentSelection(savedPayload);
          const complexPayload = {
            code_of_conduct_accepted: savedPayload.code_of_conduct_accepted,
            code_of_conduct_content: savedPayload.code_of_conduct_content,
            payment_method: 'card',
            purchaser_info: savedPayload.purchaser_info || savedPayload.purchaserInfo,
            purchase_request_id: savedPayload.purchase_request_id,
            stripe_payment_intent_id: paymentIntentFromUrl,
            _savedCartItems: savedPayload.complexCartItems || [],
            selected_voucher_ids: savedPaymentSelection.selectedVoucherIds,
            voucher_order_manual: savedPaymentSelection.voucherOrderManual,
            training_fund_amount: savedPaymentSelection.trainingFundAmount,
          };
          if (typeof savedPayload.thirdPartyConsent === 'boolean') {
            complexPayload.third_party_consent = savedPayload.thirdPartyConsent;
          }
          const result = await complexEventApi.submitBooking(complexPayload);
          if (result.success) {
            await offerCommunications(result);
            sessionStorage.removeItem(savedPayloadKey);
            const isPending = result.bookings?.some(b => b.status === 'pending');
            setBookingConfirmation({
              bookingReference: result.booking_group_reference || result.booking_reference,
              bookings: result.bookings || [],
              paymentDetails: result.payment_details || null,
              xeroInvoice: result.xero_invoice || null,
              event: event,
              guestInfo: null,
              attendees: savedPayload.attendees || attendees,
              ticketsRequired: savedPayload.ticketsRequired || attendees.length,
              totalCost: savedPayload.totalCost || totalCost,
              ticketClassName: savedPayload.ticketClassName || selectedTicketClass?.name || 'Standard',
              ticketClassPrice: savedPayload.ticketClassPrice || ticketPrice,
              pricingDetails: savedPayload.pricingDetails || oneOffCostDetails
            });
            if (isPending) {
              toast.success("Booking submitted! Your registration is pending payment confirmation.");
            } else {
              toast.success("Registration confirmed!");
            }
            onComplexBookingComplete?.();
          } else {
            toast.error(result.error || 'Failed to complete booking after payment');
          }
        } else {
          const response = await base44.functions.invoke('createOneOffEventBooking', savedPayload);
          console.log('[PaymentOptions] 3D Secure booking completed:', response.data.success);
          
          if (response.data.success) {
            await offerCommunications(response.data);
            sessionStorage.removeItem(savedPayloadKey);
            sessionStorage.removeItem(`event_registration_${event.id}`);
            
            if (refreshOrganizationInfo && !isGuestCheckout) {
              refreshOrganizationInfo();
            }
            
            const alreadyMsg = response.data.already_processed ? ' (previously confirmed)' : '';
            toast.success(`Booking confirmed${alreadyMsg}!`);
            
            if (isGuestCheckout || savedPayload.isGuestBooking) {
              setBookingConfirmation({
                bookingReference: response.data.booking_reference,
                bookings: response.data.bookings || [],
                paymentDetails: response.data.payment_details,
                xeroInvoice: response.data.xero_invoice,
                groupBooking: response.data.group_booking || null,
                event: event,
                guestInfo: savedPayload.guestInfo || guestInfo,
                attendees: savedPayload.attendees || attendees.filter(a => a.isValid),
                ticketsRequired: savedPayload.ticketsRequired || ticketsRequired,
                totalCost: savedPayload.totalCost || totalCost,
                ticketClassName: savedPayload.ticketClassName || selectedTicketClass?.name || 'Standard',
                ticketClassPrice: savedPayload.ticketClassPrice || ticketPrice,
                pricingDetails: savedPayload.pricingDetails || oneOffCostDetails
              });
            } else {
              setTimeout(() => {
                window.location.href = createPageUrl('Bookings');
              }, 1500);
            }
          } else {
            toast.error(response.data.error || 'Failed to complete booking after payment');
          }
        }
      } catch (error) {
        console.error('[PaymentOptions] Error completing booking after 3D Secure:', error);
        toast.error('Failed to complete your booking. Your payment was successful - please contact support to confirm your registration.');
      } finally {
        setCompletingPayment(false);
      }
    };
    
    completeBookingAfterRedirect();
  }, [
    event?.id,
    paymentReturnHandled,
    isGuestCheckout,
    refreshOrganizationInfo,
    isComplexEvent,
    complexEventApi,
    onComplexBookingComplete,
  ]);

  // Fetch vouchers for paid standard and complex events.
  const { data: vouchers = [] } = useBookingVouchers(
    memberInfo, organizationInfo, isOneOffEvent || isComplexEvent);

  const ticketsRequired = isComplexEvent 
    ? attendees.length 
    : (registrationMode === 'links' ? numberOfLinks : attendees.filter(a => a.isValid).length);

  // Get available program tickets for this specific event's program
  const { data: personalProgramBalances = {}, error: personalProgramError } = useQuery({
    queryKey: ['personal-program-entitlements', memberInfo?.id],
    enabled: !!memberInfo?.id,
    queryFn: async () => {
      const response = await base44.functions.invoke('getProgramEntitlements', {});
      if (response.data?.error) throw new Error(response.data.error);
      return response.data.personal_balances;
    },
  });
  const availableProgramTickets = (programTicketOwner === 'member' ? personalProgramBalances
    : organizationInfo?.program_ticket_balances || {})[event.program_tag] || 0;
  useEffect(() => {
    if (personalProgramError) toast.error(personalProgramError.message);
  }, [personalProgramError]);

  // Check if we have enough tickets (for program events)
  const programRetryAvailable = !!memberInfo?.id && hasProgramRegistrationAttempt({
    memberId: memberInfo.id, eventId: event.id, storage: sessionStorage,
    payload: { programTicketOwner, registrationMode, numberOfLinks,
      attendees: attendees.filter(a => a.isValid) },
  });
  const hasEnoughTickets = isOneOffEvent || programRetryAvailable || availableProgramTickets >= ticketsRequired;

  // Tenant setting: can a voucher pay for an event that starts after the voucher expires?
  const { data: voucherExpirySetting } = useQuery({
    queryKey: ['/api/public/system-settings', 'allow_voucher_use_after_expiry'],
    queryFn: () => publicClient.getSystemSetting('allow_voucher_use_after_expiry'),
    staleTime: 5 * 60 * 1000,
  });
  const restrictVouchersToEventDate = voucherExpirySetting?.setting_value === 'false';

  // If an administrator disables a method while this checkout is open, remove
  // the stale allocation rather than silently carrying it into a different
  // payment method. Only clear after a successful settings response.
  useEffect(() => {
    if (!eventPaymentPolicy) return;
    if (!voucherPaymentEnabled && selectedVouchers.length > 0) {
      setSelectedVouchers([]);
      setVoucherOrderManual(false);
      toast.info('Voucher payment is no longer available. Please review the updated amount due.');
    }
    if (!trainingFundPaymentEnabled && trainingFundAmount > 0) {
      setTrainingFundAmount(0);
      toast.info('Training fund payment is no longer available. Please review the updated amount due.');
    }
  }, [
    eventPaymentPolicy,
    voucherPaymentEnabled,
    trainingFundPaymentEnabled,
    selectedVouchers.length,
    trainingFundAmount,
  ]);

  // For one-off events: apply discount code FIRST against the base totalCost,
  // then cap vouchers and training fund against the discounted remainder.
  // This matches the complex-event flow (discount on base ticket price first).
  // For complex events this branch isn't used for payment math (handled elsewhere),
  // but we keep the same calculation so the displayed remainingBalance is consistent.
  const discountCodeSavings = appliedDiscount
    ? (appliedDiscount.discount_type === 'percentage'
      ? Math.min((totalCost * appliedDiscount.discount_value) / 100, totalCost)
      : Math.min(appliedDiscount.discount_value, totalCost))
    : 0;

  const costAfterDiscount = Math.max(0, totalCost - discountCodeSavings);

  // Calculate voucher amount from selected vouchers - capped at (costAfterDiscount - trainingFundAmount)
  // This ensures vouchers only cover the remaining cost after discount and training fund are applied
  const voucherAmountRaw = effectiveSelectedVouchers.reduce((sum, voucherId) => {
    const voucher = vouchers.find((v) => v.id === voucherId);
    return sum + (voucher?.value || 0);
  }, 0);
  const voucherAmount = !voucherPaymentEnabled
    ? 0
    : Math.max(0, Math.min(voucherAmountRaw, costAfterDiscount - effectiveTrainingFundAmount));

  // Max available for training fund - capped at (costAfterDiscount - voucherAmount)
  const maxTrainingFund = !trainingFundPaymentEnabled ? 0 : Math.max(0, Math.min(
    organizationInfo?.training_fund_balance || 0,
    costAfterDiscount - voucherAmount
  ));

  // Calculate remaining balance automatically (discount applied before vouchers/TF)
  const remainingBalance = Math.max(0, costAfterDiscount - voucherAmount - effectiveTrainingFundAmount);
  const currentPurchaseFingerprint = eventPurchaseRequestFingerprint({
    codeOfConduct: { content: codeOfConduct.content, required: codeOfConduct.required, accepted: codeOfConduct.accepted },
    eventId: event.id, source: isComplexEvent ? "complex" : "simple",
    tenantId: memberInfo?.tenant_id || activeTenant || event.tenant_id,
    member: !isGuestCheckout ? memberInfo : null,
    purchaser: purchaseIdentity((requiresPurchaserIdentity ? purchaserInfo : isGuestCheckout ? guestInfo : memberInfo) || {}),
    attendees: attendees.map(attendee => ({ ...purchaseIdentity(attendee), job_title: attendee.job_title || "" })),
    tickets: (checkoutTicketClasses || (selectedTicketClass ? [selectedTicketClass] : []))
      .map(ticket => ({ id: ticket.id, price: ticket.price, new_member_role_id: ticket.new_member_role_id })),
    selectedTicket: { id: selectedTicketClass?.id || null, price: ticketPrice },
    cart: isComplexEvent ? complexEventApi?._getCartItems?.() || [] : null,
    ticketCount: ticketsRequired, registrationMode,
    paymentMethod: remainingBalancePaymentMethod, amount: remainingBalance, totalCost,
    discount: appliedDiscount ? { code: appliedDiscount.code, id: appliedDiscount.discount_code_id, savings: discountCodeSavings } : null,
    voucherIds: effectiveSelectedVouchers, voucherOrderManual: voucherOrderManual && effectiveSelectedVouchers.length > 1,
    voucherAmount, trainingFundAmount: effectiveTrainingFundAmount,
    allocationTicketId: allocationContext?.ticketTypeId,
  });
  const livePurchaseFingerprint = useRef(currentPurchaseFingerprint);
  livePurchaseFingerprint.current = currentPurchaseFingerprint;
  const coveredPaymentMethod = resolveCoveredEventPaymentMethod({
    isComplexEvent,
    memberCreationEnabled: requiresPurchaserIdentity,
    voucherAmount,
    trainingFundAmount: effectiveTrainingFundAmount,
  });
  const publicInvoicePoAvailable = isPublicInvoicePoAvailable({
    event,
    isGuestCheckout,
    remainingBalance,
    ticket: selectedTicketClass,
  });
  const isPublicInvoicePo = remainingBalancePaymentMethod === 'public_invoice_po';
  const purchaserInfoComplete = isPublicInvoicePurchaserComplete(purchaserInfo, { unified: unifiedBooking });

  useEffect(() => {
    if (!publicInvoicePoAvailable && remainingBalancePaymentMethod === 'public_invoice_po') {
      setRemainingBalancePaymentMethod('card');
    }
  }, [publicInvoicePoAvailable, remainingBalancePaymentMethod]);

  // Clamp trainingFundAmount down whenever the cap shrinks (e.g. user applies
  // a discount code or selects vouchers that reduce the post-discount ceiling),
  // so the UI state never exceeds the enforceable maximum.
  useEffect(() => {
    if (trainingFundAmount > maxTrainingFund) {
      setTrainingFundAmount(maxTrainingFund);
    }
  }, [maxTrainingFund, trainingFundAmount]);

  // Handle payment allocation changes
  const handleTrainingFundChange = (value) => {
    const numValue = Math.max(0, Math.min(maxTrainingFund, parseFloat(value) || 0));
    setTrainingFundAmount(numValue);
  };

  // Handle discount code application
  const handleApplyDiscount = async () => {
    if (!discountCodeInput.trim()) {
      toast.error('Please enter a discount code');
      return;
    }

    setApplyingDiscount(true);

    try {
      if (isComplexEvent && complexEventApi?.validateDiscountCode) {
        const result = await complexEventApi.validateDiscountCode({
          code: discountCodeInput.trim().toUpperCase(),
          event_id: event?.id,
          ticket_class_id: selectedTicketClass?.id,
          attendee_count: ticketsRequired
        });
        if (result.valid) {
          setAppliedDiscount({
            ...result,
            code: discountCodeInput.trim().toUpperCase()
          });
          toast.success(`Discount code applied! You save £${result.discount_amount.toFixed(2)}`);
        } else {
          toast.error(result.error || result.reason || 'Invalid discount code');
          setAppliedDiscount(null);
        }
      } else {
        const response = await base44.functions.invoke('applyDiscountCode', {
          code: discountCodeInput.trim().toUpperCase(),
          eventId: event?.id,
          memberEmail: memberInfo?.email || guestInfo?.email,
          amount: totalCost,
          ticketClassId: selectedTicketClass?.id
        });

        if (response.data.valid) {
          setAppliedDiscount({
            ...response.data,
            code: discountCodeInput.trim().toUpperCase()
          });
          toast.success(`Discount code applied! You save £${response.data.discount_amount.toFixed(2)}`);
        } else {
          toast.error(response.data.error || 'Invalid discount code');
          setAppliedDiscount(null);
        }
      }
    } catch (error) {
      console.error('Error applying discount:', error);
      const errorMessage = error.response?.data?.error || error.message || 'Invalid discount code';
      toast.error(errorMessage);
      setAppliedDiscount(null);
    } finally {
      setApplyingDiscount(false);
    }
  };

  const handleRemoveDiscount = () => {
    setAppliedDiscount(null);
    setDiscountCodeInput("");
    toast.info('Discount code removed');
  };

  // Check if fully paid for one-off events
  const isFullyPaid = Math.abs(remainingBalance) < 0.01 || 
    (remainingBalance > 0 && (
      remainingBalancePaymentMethod === 'card' || 
      (publicInvoicePoAvailable && isPublicInvoicePo && purchaserInfoComplete) ||
      (remainingBalancePaymentMethod === 'account' && (purchaseOrderNumber.trim() || poSupplyLater))
    ));

  // Handle program event booking (existing logic)
  const handleProgramBooking = async () => {
    if (!guardCodeOfConduct()) return;
    if (!guardAttendeeJobTitles()) return;
    // Validate attendees have all required information
    if (registrationMode === 'colleagues' || registrationMode === 'self') {
      const invalidAttendees = attendees.filter(a => {
        const needsManualName = !a.isSelf && 
                               (a.validationStatus === 'unregistered_domain_match' || 
                                a.validationStatus === 'external');
        
        if (needsManualName && (!a.first_name || !a.last_name)) {
          return true;
        }
        
        return false;
      });

      if (invalidAttendees.length > 0) {
        toast.error('Please provide first and last names for all attendees');
        return;
      }
    }

    if (!hasEnoughTickets) {
      toast.error("Insufficient program tickets. Please purchase more tickets first.");
      return;
    }

    if (registrationMode === 'colleagues' && attendees.some(a => !a.isValid)) {
      toast.error("Please remove or fix invalid attendee emails");
      return;
    }

    if (ticketsRequired === 0) {
      toast.error("Please add at least one attendee or specify number of links");
      return;
    }

    doSetSubmitting(true);

    try {
      const programPayload = {
        ...codeOfConduct.payload,
        eventId: event.id,
        memberEmail: memberInfo.email,
        attendees: (registrationMode === 'colleagues' || registrationMode === 'self') ? attendees.filter(a => a.isValid) : [],
        registrationMode: registrationMode,
        numberOfLinks: registrationMode === 'links' ? numberOfLinks : 0,
        ticketsRequired: ticketsRequired,
        programTag: event.program_tag,
        programTicketOwner,
      };
      programPayload.registrationAttemptId = resolveProgramRegistrationAttempt({
        memberId: memberInfo.id, eventId: event.id, payload: programPayload,
        storage: sessionStorage, createId: () => crypto.randomUUID(),
      });
      const response = await base44.functions.invoke('createBooking', programPayload);

      if (response.data.success) {
        await offerCommunications(response.data);
        sessionStorage.removeItem(`event_registration_${event.id}`);
        
        if (refreshOrganizationInfo) {
          refreshOrganizationInfo();
        }
        
        toast.success("Booking confirmed!");
        setTimeout(() => {
          finishProgramRegistrationAttempt({
            memberId: memberInfo.id, eventId: event.id, attemptId: programPayload.registrationAttemptId, storage: sessionStorage,
          });
          window.location.href = createPageUrl('Bookings');
        }, 1500);
      } else {
        toast.error(response.data.error || "Failed to create booking");
      }
    } catch (error) {
      toast.error(error.response?.data?.error || "Failed to create booking");
    } finally {
      doSetSubmitting(false);
    }
  };

  const handleOneOffBooking = async () => {
    if (!guardCodeOfConduct()) return;
    if (!guardAttendeeJobTitles()) return;
    if (!guardTicketBooking()) return;
    console.log('[PaymentOptions] handleOneOffBooking called', {
      isGuestCheckout,
      isComplexEvent,
      ticketsRequired,
      totalCost,
      remainingBalance,
      remainingBalancePaymentMethod,
      attendeesCount: attendees?.length
    });

    if (isComplexEvent) {
      if (ticketsRequired === 0) {
        toast.error("Please add at least one attendee");
        return;
      }
    } else {
      if (isGuestCheckout && checkGuestEmailIsMember) {
        const isMember = await checkGuestEmailIsMember();
        if (isMember) return;
      }

      if (!isGuestCheckout) {
        if (registrationMode === 'colleagues' || registrationMode === 'self') {
          const invalidAttendees = attendees.filter(a => {
            const needsManualName = !a.isSelf && 
                                   (a.validationStatus === 'unregistered_domain_match' || 
                                    a.validationStatus === 'external');
            
            if (needsManualName && (!a.first_name || !a.last_name)) {
              return true;
            }
            
            return false;
          });

          if (invalidAttendees.length > 0) {
            toast.error('Please provide first and last names for all attendees');
            return;
          }
        }

        if (registrationMode === 'colleagues' && attendees.some(a => !a.isValid)) {
          toast.error("Please remove or fix invalid attendee emails");
          return;
        }
      }

      if (ticketsRequired === 0) {
        toast.error(isGuestCheckout ? "Please fill in your details" : "Please add at least one attendee");
        return;
      }
    }

    const paymentEmail = requiresPurchaserIdentity ? purchaseIdentity(purchaserInfo).email : isComplexEvent
      ? (attendees[0]?.email || memberInfo?.email)
      : (isGuestCheckout ? guestInfo?.email : memberInfo?.email);

    // If paying by card and there's a remaining balance, create Stripe payment intent.
    console.log('[PaymentOptions] Checking Stripe condition:', {
      remainingBalance,
      remainingBalancePaymentMethod,
      isGuestCheckout,
      conditionResult: remainingBalance > 0 && remainingBalancePaymentMethod === 'card'
    });

    if (remainingBalance > 0 && remainingBalancePaymentMethod === 'card') {
      if (!paymentEmail) {
        toast.error("Please provide a valid email address");
        console.log('[PaymentOptions] No payment email, returning early');
        return;
      }

      await proceedToStripePayment(paymentEmail);
      return;
    }

    if (isPublicInvoicePo && !purchaserInfoComplete) {
      toast.error(publicInvoicePoAddressError(purchaserInfo, { required: true, requireOrganization: !unifiedBooking })
        || "Please provide the purchaser's first name, last name, valid email address and organisation name");
      return;
    }

    // If paying by account and user indicated they have a PO number, require it
    if (remainingBalance > 0 && remainingBalancePaymentMethod === 'account' && !purchaseOrderNumber.trim() && !poSupplyLater) {
      toast.error("Please enter a purchase order number");
      return;
    }

    // Process the booking (for free events or when payment is fully covered)
    console.log('[PaymentOptions] Processing booking directly (no Stripe needed)', { remainingBalance, totalCost });
    await processOneOffBooking();
  };

  const proceedToStripePayment = async (paymentEmail) => {
    if (!guardCodeOfConduct()) return;
    if (stripeAttempt.current) return;
    if (!guardAttendeeJobTitles()) return;
    if (!guardTicketBooking()) return;
    if (!guardPurchaseIdentity()) return;
    if (!await guardGuestIdentityEmails()) return;
    if (requiresPurchaserIdentity) paymentEmail = purchaseIdentity(purchaserInfo).email;
    const chargeAmount = remainingBalance;
    const attempt = {};
    stripeAttempt.current = attempt;
    const assertCurrent = () => {
      if (!checkoutMounted.current || liveCheckoutScope.current !== checkoutScope ||
        livePurchaseFingerprint.current !== currentPurchaseFingerprint || isViewerProtectedWorkPaused()) {
        throw Object.assign(new Error("Checkout changed. Please retry."), { name: "AbortError" });
      }
    };
    console.log('[PaymentOptions] Creating Stripe payment intent for amount:', chargeAmount);
    doSetSubmitting(true);
    try {
      let clientSecret, paymentIntentId;
      const needsInvoiceDiscovery = !unifiedBooking && !isGuestCheckout && !!memberInfo && (isOneOffEvent || isComplexEvent);
      let invoiceAddressSelection = needsInvoiceDiscovery ? await invoiceAddress.collect() : undefined;
      assertCurrent();
      // A server-side customer/provider change can introduce the requirement
      // after discovery. Refresh and collect once, never blindly retry the PI.
      for (let addressAttempt = 0; ; addressAttempt += 1) {
      try {

      if (isComplexEvent && complexEventApi) {
        const piPayload = {
          ...unifiedBookingPayload,
          ...liveCodeOfConduct.current.payload,
          ...invoiceAddressSelectionPayload(invoiceAddressSelection),
          purchaser_info: purchaseIdentity(purchaserInfo),
          purchase_request_id: getPurchaseRequestId(),
          attendees: attendees.map(a => ({ ...purchaseIdentity(a), job_title: a.job_title || '' })),
          event_id: event.id,
          purchaser_email: paymentEmail,
          ticket_class_id: selectedTicketClass?.id,
          attendee_count: ticketsRequired,
          selected_voucher_ids: effectiveSelectedVouchers,
          voucher_order_manual: voucherOrderManual && effectiveSelectedVouchers.length > 1,
          training_fund_amount: effectiveTrainingFundAmount,
        };
        if (appliedDiscount?.code) {
          piPayload.discount_code = appliedDiscount.code;
        }
        let piResponse;
        try {
          piResponse = await complexEventApi.createPaymentIntent(piPayload);
          assertCurrent();
        } catch (piError) {
          assertCurrent();
          const errMsg = piError?.message || piError?.error || '';
          if (errMsg.includes('zero') || errMsg.includes('free registration')) {
            console.log('[PaymentOptions] Discount reduced total to zero, routing to free booking');
            await processOneOffBooking(null, false);
            return;
          }
          throw piError;
        }
        if (invoiceAddressRequired(piResponse) || invoiceAddressConflictMessage(piResponse)) throw piResponse;
        if (piResponse.invoiceDeferred) invoiceAddress.markDeferred();
        if (!piResponse.clientSecret || !piResponse.publishableKey) {
          const errMsg = piResponse?.error || '';
          if (errMsg.includes('zero') || errMsg.includes('free registration')) {
            console.log('[PaymentOptions] Discount reduced total to zero, routing to free booking');
            await processOneOffBooking(null, false);
            return;
          }
          toast.error("Unable to initialize card payment. Please try again.");
          return;
        }
        stripePromise = loadStripe(piResponse.publishableKey);
        clientSecret = piResponse.clientSecret;
        const piMatch = piResponse.clientSecret?.match(/^(pi_[^_]+)/);
        paymentIntentId = piMatch ? piMatch[1] : null;
      } else {
        const attendeeEmails = isGuestCheckout 
          ? (guestInfo?.email ? [guestInfo.email] : [])
          : attendees.filter(a => a.isValid).map(a => a.email).filter(Boolean);
        
        if (!guardTicketBooking()) return;
        const response = await base44.functions.invoke('createStripePaymentIntent', {
          ...unifiedBookingPayload,
          ...liveCodeOfConduct.current.payload,
          ...invoiceAddressSelectionPayload(invoiceAddressSelection),
          purchaserInfo: requiresPurchaserIdentity || unifiedBooking ? purchaseIdentity(purchaserInfo) : (isGuestCheckout ? purchaseIdentity(guestInfo) : purchaseIdentity(memberInfo)),
          guestInfo: isGuestCheckout ? (requiresPurchaserIdentity ? purchaseIdentity(purchaserInfo) : guestInfo) : null,
          attendees: attendees.filter(a => a.isValid).map(a => ({ ...a, ...purchaseIdentity(a) })),
          purchase_request_id: getPurchaseRequestId(),
          eventId: event.id,
          ticketClassId: selectedTicketClass?.id || null,
          amount: chargeAmount,
          discountCode: appliedDiscount?.code || null,
          currency: 'gbp',
          memberEmail: paymentEmail,
          selectedVoucherIds: effectiveSelectedVouchers,
          voucherOrderManual: voucherOrderManual && effectiveSelectedVouchers.length > 1,
          trainingFundAmount: effectiveTrainingFundAmount,
          metadata: {
            event_id: event.id,
            event_title: (event.title || '').substring(0, 200),
            organization_id: organizationInfo?.id || null,
            booking_type: isGuestCheckout ? 'guest_one_off_event' : 'one_off_event',
            is_guest: isGuestCheckout ? 'true' : 'false',
            attendee_emails: attendeeEmails.slice(0, 5).join(',').substring(0, 450),
            ticket_class: selectedTicketClass?.name || 'default',
            ticket_class_id: selectedTicketClass?.id ? String(selectedTicketClass.id) : null,
            tickets_required: String(ticketsRequired),
            member_email: paymentEmail
          }
        });
        assertCurrent();

        console.log('[PaymentOptions] Stripe payment intent response:', response.data);
        if (!response.data.success) {
          if (invoiceAddressRequired(response.data) || invoiceAddressConflictMessage(response.data)) throw response.data;
          if (response.data?.invoiceDeferred) invoiceAddress.markDeferred();
          toast.error("Failed to initialize payment: " + (response.data.error || "Unknown error"));
          return;
        }
        clientSecret = response.data.clientSecret;
        paymentIntentId = response.data.paymentIntentId;
      }
      break;
      } catch (error) {
        assertCurrent();
        if (invoiceAddressConflictMessage(error) || !needsInvoiceDiscovery || !invoiceAddressRequired(error) || addressAttempt >= 1) throw error;
        invoiceAddressSelection = await invoiceAddress.collect({ forceRequired: true });
        assertCurrent();
      }
      }

      assertCurrent();
      if (!guardTicketBooking()) return;
      setStripeClientSecret(clientSecret);
      setStripePaymentIntentId(paymentIntentId);
      
      const validAttendees = isComplexEvent 
        ? attendees 
        : attendees.filter(a => a.isValid);
      const savedPayload = {
        ...unifiedBookingPayload,
        ...liveCodeOfConduct.current.payload,
        purchaserInfo: requiresPurchaserIdentity || unifiedBooking ? purchaseIdentity(purchaserInfo) : (isGuestCheckout ? purchaseIdentity(guestInfo) : purchaseIdentity(memberInfo)),
        purchaser_info: purchaseIdentity(purchaserInfo),
        purchase_request_id: getPurchaseRequestId(),
        eventId: event.id,
        attendees: validAttendees,
        registrationMode: registrationMode,
        ticketsRequired: ticketsRequired,
        totalCost: totalCost,
        pricingDetails: oneOffCostDetails,
        paymentMethod: remainingBalance > 0 ? (isGuestCheckout ? 'card' : remainingBalancePaymentMethod) : coveredPaymentMethod,
        stripePaymentIntentId: paymentIntentId,
        ticketClassId: selectedTicketClass?.id || null,
        ticketClassName: selectedTicketClass?.name || null,
        ticketClassPrice: ticketPrice,
        isGuestBooking: isGuestCheckout,
        isComplexEvent: isComplexEvent,
        discountCodeId: appliedDiscount?.discount_code_id || null,
        discountCodeAmount: discountCodeSavings || 0,
        thirdPartyConsent: collectThirdPartyConsent ? thirdPartyConsent === true : null,
        complexCartItems: isComplexEvent ? (complexEventApi?._getCartItems?.() || []) : undefined,
        selectedVoucherIds: effectiveSelectedVouchers,
        voucherOrderManual: voucherOrderManual && effectiveSelectedVouchers.length > 1,
        trainingFundAmount: effectiveTrainingFundAmount,
      };
      
      if (!isGuestCheckout && !isComplexEvent) {
        savedPayload.memberEmail = memberInfo?.email;
        savedPayload.selectedVoucherIds = effectiveSelectedVouchers;
        savedPayload.voucherOrderManual = voucherOrderManual && savedPayload.selectedVoucherIds.length > 1;
        savedPayload.trainingFundAmount = effectiveTrainingFundAmount;
        savedPayload.accountAmount = remainingBalancePaymentMethod === 'account' ? remainingBalance : 0;
        savedPayload.purchaseOrderNumber = remainingBalancePaymentMethod === 'account' ? purchaseOrderNumber.trim() : null;
        savedPayload.poToFollow = remainingBalancePaymentMethod === 'account' ? poSupplyLater : false;
      } else if (isGuestCheckout && guestInfo) {
        savedPayload.guestInfo = {
          first_name: guestInfo.first_name,
          last_name: guestInfo.last_name,
          email: guestInfo.email,
          organization: guestInfo.organization,
          registration_association: guestInfo.registration_association || null,
          phone: guestInfo.phone || null,
          job_title: guestInfo.job_title || null,
          dietary_selections: guestInfo.dietary_selections || [],
          allergy_selections: guestInfo.allergy_selections || [],
          accessibility_selections: guestInfo.accessibility_selections || []
        };
      }
      
      const savedPayloadKey = `pending_booking_payload_${event.id}`;
      if (requiresPurchaserIdentity && isGuestCheckout) {
        savedPayload.guestInfo = { ...savedPayload.guestInfo, ...purchaseIdentity(purchaserInfo) };
      }
      sessionStorage.setItem(savedPayloadKey, JSON.stringify(savedPayload));
      console.log('[PaymentOptions] Saved booking payload to sessionStorage for 3D Secure recovery');
      
      setShowStripeModal(true);
    } catch (error) {
      if (error.name === "AbortError" || !checkoutMounted.current || liveCheckoutScope.current !== checkoutScope) return;
      console.error("[PaymentOptions] Error creating Stripe Payment Intent:", error);
      toast.error(invoiceAddressConflictMessage(error) || error.response?.data?.error || error.error || error.message || "Failed to initialize payment");
    } finally {
      if (stripeAttempt.current === attempt) {
        stripeAttempt.current = null;
        if (checkoutMounted.current) doSetSubmitting(false);
      }
    }
  };


  const processOneOffBooking = async (stripePaymentId = null, testMode = false, paidPaymentSnapshot = null) => {
    if (!stripePaymentId && !guardCodeOfConduct()) return;
    if (!stripePaymentId && !guardAttendeeJobTitles()) return;
    // Paid returns must reach server verification/compensation rather than
    // silently abandoning an already captured payment.
    if (!stripePaymentId && !guardTicketBooking()) return;
    if (!stripePaymentId && !guardPurchaseIdentity()) return;
    if (!stripePaymentId && !await guardGuestIdentityEmails()) return;
    console.log('[PaymentOptions] processOneOffBooking started');
    doSetSubmitting(true);

    try {
      // Once Stripe has confirmed payment, the booking request must retain the
      // exact credit allocation which was bound to that PaymentIntent. Current
      // policy/state may have changed while the card form was open; the server
      // must receive the original allocation so it can verify and, when needed,
      // reject with compensation rather than booking at a different amount.
      const paidPaymentSelection = paidPaymentSnapshot
        ? resolveSavedPaidEventPaymentSelection(paidPaymentSnapshot)
        : null;
      const bookingVoucherIds = paidPaymentSelection?.selectedVoucherIds ?? effectiveSelectedVouchers;
      const bookingVoucherOrderManual = paidPaymentSelection
        ? paidPaymentSelection.voucherOrderManual
        : voucherOrderManual && bookingVoucherIds.length > 1;
      const bookingTrainingFundAmount = paidPaymentSelection?.trainingFundAmount ?? effectiveTrainingFundAmount;

      if (isComplexEvent && complexEventApi) {
        const complexPayload = {
          ...(paidPaymentSnapshot?.booking_contract_version === 2 ? {
            booking_contract_version: 2, unifiedInvoiceSelection: paidPaymentSnapshot.unifiedInvoiceSelection,
          } : paidPaymentSnapshot ? {} : unifiedBookingPayload),
          ...(paidPaymentSnapshot ? {
            code_of_conduct_accepted: paidPaymentSnapshot.code_of_conduct_accepted,
            code_of_conduct_content: paidPaymentSnapshot.code_of_conduct_content,
          } : codeOfConduct.payload),
          purchaser_info: paidPaymentSnapshot?.purchaser_info || purchaseIdentity(purchaserInfo),
          purchase_request_id: paidPaymentSnapshot?.purchase_request_id || getPurchaseRequestId(),
          _savedCartItems: paidPaymentSnapshot?.complexCartItems,
          event_id: event.id,
          attendees: attendees.map(a => ({
            email: (a.email || '').toLowerCase().trim(),
            first_name: (a.first_name || '').trim(),
            last_name: (a.last_name || '').trim(),
            organization: (a.organization || '').trim(),
            ...(a.registration_association ? { registration_association: a.registration_association } : {}),
            phone: (a.phone || '').trim(),
            job_title: (a.job_title || '').trim(),
            dietary_selections: a.dietary_selections || [],
            allergy_selections: a.allergy_selections || [],
            accessibility_selections: a.accessibility_selections || []
          })),
          ticket_class_id: selectedTicketClass?.id || null,
          payment_method: remainingBalance > 0 ? remainingBalancePaymentMethod : coveredPaymentMethod,
          selected_voucher_ids: bookingVoucherIds,
          voucher_order_manual: bookingVoucherOrderManual,
          training_fund_amount: bookingTrainingFundAmount,
        };
        if (isPublicInvoicePo) {
          complexPayload.purchase_order_number = purchaseOrderNumber.trim() || null;
          complexPayload.purchaser_info = normalizePublicInvoicePurchaser(purchaserInfo);
        }
        if (stripePaymentId) {
          complexPayload.stripe_payment_intent_id = stripePaymentId;
          complexPayload.payment_method = 'card';
        }
        if (appliedDiscount?.code) {
          complexPayload.discount_code = appliedDiscount.code;
        }
        if (collectThirdPartyConsent) {
          complexPayload.third_party_consent = thirdPartyConsent === true;
        }

        const result = await complexEventApi.submitBooking(complexPayload);

        if (result.success) {
          await offerCommunications(result);
          const isPending = result.bookings?.some(b => b.status === 'pending');
          setBookingConfirmation({
            bookingReference: result.booking_group_reference || result.booking_reference,
            bookings: result.bookings || [],
            paymentDetails: result.payment_details || null,
            xeroInvoice: result.xero_invoice || null,
            event: event,
            guestInfo: null,
            attendees: attendees,
            ticketsRequired: attendees.length,
            totalCost: totalCost,
            ticketClassName: selectedTicketClass?.name || 'Standard',
            ticketClassPrice: ticketPrice,
            pricingDetails: oneOffCostDetails,
            paymentMethod: complexPayload.payment_method,
            purchaseOrderNumber: complexPayload.purchase_order_number || null
          });
          if (isPublicInvoicePo) {
            toast.success("Registration confirmed. Payment is due by Invoice / PO.");
          } else if (isPending) {
            toast.success("Booking submitted! Your registration is pending payment confirmation.");
          } else {
            toast.success("Registration confirmed!");
          }
          onComplexBookingComplete?.();
          return true;
        } else {
          toast.error(result.error || "Failed to complete booking");
          return false;
        }
      } else {
        console.log('[PaymentOptions] All attendees before filter:', JSON.stringify(attendees));
        const validAttendees = attendees.filter(a => a.isValid);
        console.log('[PaymentOptions] Valid attendees after filter:', JSON.stringify(validAttendees));
        
        const bookingPayload = {
          ...(paidPaymentSnapshot?.booking_contract_version === 2 ? {
            booking_contract_version: 2, unifiedInvoiceSelection: paidPaymentSnapshot.unifiedInvoiceSelection,
          } : paidPaymentSnapshot ? {} : unifiedBookingPayload),
          ...(paidPaymentSnapshot ? {
            code_of_conduct_accepted: paidPaymentSnapshot.code_of_conduct_accepted,
            code_of_conduct_content: paidPaymentSnapshot.code_of_conduct_content,
          } : codeOfConduct.payload),
          purchaserInfo: paidPaymentSnapshot?.purchaserInfo || (requiresPurchaserIdentity || unifiedBooking ? purchaseIdentity(purchaserInfo) : (isGuestCheckout ? purchaseIdentity(guestInfo) : purchaseIdentity(memberInfo))),
          purchaser_info: paidPaymentSnapshot?.purchaser_info || purchaseIdentity(purchaserInfo),
          purchase_request_id: paidPaymentSnapshot?.purchase_request_id || getPurchaseRequestId(),
          eventId: event.id,
          attendees: validAttendees,
          registrationMode: registrationMode,
          ticketsRequired: ticketsRequired,
          totalCost: totalCost,
          pricingDetails: oneOffCostDetails,
          paymentMethod: remainingBalance > 0 ? remainingBalancePaymentMethod : coveredPaymentMethod,
          stripePaymentIntentId: stripePaymentId,
          ticketClassId: selectedTicketClass?.id || null,
          ticketClassName: selectedTicketClass?.name || null,
          ticketClassPrice: ticketPrice,
          isGuestBooking: isGuestCheckout,
          discountCodeId: appliedDiscount?.discount_code_id || null,
          discountCodeAmount: discountCodeSavings || 0,
          thirdPartyConsent: collectThirdPartyConsent ? thirdPartyConsent === true : null,
          _testMode: testMode
        };
        if (allocationContext?.token) {
          bookingPayload.allocationInvitationToken = allocationContext.token;
          bookingPayload.allocationId = allocationContext.id || null;
        }

        if (!isGuestCheckout) {
          bookingPayload.memberEmail = memberInfo.email;
          bookingPayload.selectedVoucherIds = bookingVoucherIds;
          bookingPayload.voucherOrderManual = bookingVoucherOrderManual;
          bookingPayload.trainingFundAmount = bookingTrainingFundAmount;
          bookingPayload.accountAmount = remainingBalancePaymentMethod === 'account' ? remainingBalance : 0;
          bookingPayload.purchaseOrderNumber = remainingBalancePaymentMethod === 'account' ? purchaseOrderNumber.trim() : null;
          bookingPayload.poToFollow = remainingBalancePaymentMethod === 'account' ? poSupplyLater : false;
        } else {
          bookingPayload.guestInfo = {
            first_name: guestInfo.first_name,
            last_name: guestInfo.last_name,
            email: guestInfo.email,
            organization: guestInfo.organization,
            registration_association: guestInfo.registration_association || null,
            phone: guestInfo.phone || null,
            job_title: guestInfo.job_title || null,
            dietary_selections: guestInfo.dietary_selections || [],
            allergy_selections: guestInfo.allergy_selections || [],
            accessibility_selections: guestInfo.accessibility_selections || []
          };
          if (isPublicInvoicePo) {
            bookingPayload.purchase_order_number = purchaseOrderNumber.trim() || null;
            bookingPayload.purchaser_info = normalizePublicInvoicePurchaser(purchaserInfo);
          }
        }

        if (requiresPurchaserIdentity && isGuestCheckout) {
          bookingPayload.guestInfo = { ...bookingPayload.guestInfo, ...bookingPayload.purchaserInfo };
        }
        if (paidPaymentSnapshot) {
          bookingPayload.attendees = paidPaymentSnapshot.attendees;
          bookingPayload.guestInfo = paidPaymentSnapshot.guestInfo;
        }
        console.log('[PaymentOptions] Calling createOneOffEventBooking API with payload:', JSON.stringify(bookingPayload));
        const response = await base44.functions.invoke('createOneOffEventBooking', bookingPayload);
        console.log('[PaymentOptions] Booking completed:', response.data.success);

        if (response.data.success) {
          await offerCommunications(response.data);
          sessionStorage.removeItem(`event_registration_${event.id}`);
          
          if (refreshOrganizationInfo && !isGuestCheckout) {
            refreshOrganizationInfo();
          }
          
          if (isGuestCheckout) {
            setBookingConfirmation({
              bookingReference: response.data.booking_reference,
              bookings: response.data.bookings || [],
              paymentDetails: response.data.payment_details,
              xeroInvoice: response.data.xero_invoice,
              groupBooking: response.data.group_booking || null,
              event: event,
              guestInfo: guestInfo,
              attendees: attendees.filter(a => a.isValid),
              ticketsRequired: ticketsRequired,
              totalCost: totalCost,
              ticketClassName: selectedTicketClass?.name || 'Standard',
              ticketClassPrice: ticketPrice,
              pricingDetails: oneOffCostDetails,
              paymentMethod: bookingPayload.paymentMethod,
              purchaseOrderNumber: bookingPayload.purchase_order_number || null
            });
            toast.success(isPublicInvoicePo
              ? "Registration confirmed. Payment is due by Invoice / PO."
              : "Booking confirmed!");
          } else {
            toast.success("Booking confirmed!");
            setTimeout(() => {
              window.location.href = createPageUrl('Bookings');
            }, 1500);
          }
          return true;
        } else {
          toast.error(response.data.error || "Failed to create booking");
          return false;
        }
      }
    } catch (error) {
      console.error("Booking error:", error);
      const errMsg = error.message || "Failed to create booking";
      const errorData = error.errorData || null;
      const errText = ((errorData?.error || '') + ' ' + (errorData?.message || '')).toLowerCase();
      const isDuplicateError = isComplexEvent && error.status === 409 && errorData && 
        (Array.isArray(errorData.duplicates) || 
         errText.includes('duplicate') || errText.includes('already registered'));
      if (isDuplicateError) {
        const dupes = errorData.duplicates || [];
        if (dupes.length > 0) {
          setDuplicateAttendees(dupes.map(email => ({ email, name: email })));
        } else {
          const emailMatch = (errorData.message || '').match(/already registered:\s*(.+)/i) ||
                             (errorData.message || '').match(/^(.+?)\s+is already registered/i);
          const parsedEmails = emailMatch ? emailMatch[1].split(',').map(e => e.trim()) : [];
          setDuplicateAttendees(parsedEmails.length > 0 
            ? parsedEmails.map(email => ({ email, name: email }))
            : [{ email: 'unknown', name: 'An attendee' }]);
        }
        setShowDuplicateWarning(true);
      } else {
        toast.error(errMsg);
      }
      return false;
    } finally {
      doSetSubmitting(false);
    }
  };

  // Handle Stripe payment success (non-redirect flow)
  const handleStripePaymentSuccess = async () => {
    setShowStripeModal(false);
    const savedPayloadKey = `pending_booking_payload_${event.id}`;
    const savedPayloadJson = sessionStorage.getItem(savedPayloadKey);
    let savedPayload;
    try {
      savedPayload = savedPayloadJson ? JSON.parse(savedPayloadJson) : null;
    } catch (error) {
      console.error('[PaymentOptions] Failed to parse paid booking snapshot:', error);
    }

    if (!savedPayload || savedPayload.stripePaymentIntentId !== stripePaymentIntentId) {
      console.error('[PaymentOptions] Missing or mismatched paid booking snapshot');
      toast.error('Your payment succeeded, but the original booking details could not be verified. Please contact support with your payment reference.');
      return;
    }

    const bookingCompleted = await processOneOffBooking(stripePaymentIntentId, false, savedPayload);
    if (bookingCompleted) {
      sessionStorage.removeItem(savedPayloadKey);
    }
  };

  // Check for duplicate registrations before proceeding
  const checkForDuplicates = async () => {
    if (isComplexEvent) {
      return { hasDuplicates: false, duplicates: [] };
    }
    let emailsToCheck = [];
    
    if (isGuestCheckout && guestInfo?.email) {
      emailsToCheck = [guestInfo.email];
    } else if (attendees && attendees.length > 0) {
      emailsToCheck = attendees
        .filter(a => a.isValid && a.email)
        .map(a => a.email.toLowerCase().trim());
    }
    
    if (emailsToCheck.length === 0) {
      return { hasDuplicates: false, duplicates: [] };
    }
    
    try {
      setCheckingDuplicates(true);
      const response = await base44.functions.invoke('checkDuplicateRegistrations', {
        eventId: event.id,
        attendeeEmails: emailsToCheck
      });
      
      if (response.data.success && response.data.hasDuplicates) {
        return { hasDuplicates: true, duplicates: response.data.duplicates };
      }
      return { hasDuplicates: false, duplicates: [] };
    } catch (error) {
      console.error('Error checking for duplicates:', error);
      // If check fails, allow booking to proceed (fail open)
      return { hasDuplicates: false, duplicates: [] };
    } finally {
      setCheckingDuplicates(false);
    }
  };

  // Main submit handler with duplicate check
  const guardAttendeeJobTitles = () => {
    if (eventPaymentSettingsLoading || eventPaymentSettingsError || !Array.isArray(eventPaymentSettings)) {
      toast.error('Attendee requirements could not be loaded. Please wait or retry.');
      return false;
    }
    const message = requireAttendeeJobTitle(eventPaymentSettings) && missingAttendeeJobTitle(attendees);
    if (message) { toast.error(message); return false; }
    return true;
  };

  const handleSubmit = async () => {
    if (!guardCodeOfConduct()) return;
    if (!guardAttendeeJobTitles()) return;
    if (!guardTicketBooking()) return;
    if (!guardPurchaseIdentity()) return;
    if (reservation?.intercept) {
      if (!reservation.active || reservation.pending || reservation.loading || !termsRequirementMet
        || eventPaymentSettingsLoading || eventPaymentSettingsError || isSoldOut || isRegistrationClosed
        || hasAttendeesWithMissingNames || noTicketsForRole) return;
      const purchaser = reservation.purchaser || (memberInfo ? {
        first_name: memberInfo.first_name || '', last_name: memberInfo.last_name || '',
        email: memberInfo.email || '', organization: organizationInfo?.name || memberInfo.organization || '',
      } : funnelSelfPurchaser || separatePurchaserInfo);
      if (!purchaser.first_name?.trim() || !purchaser.last_name?.trim()
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(purchaser.email || '')) {
        toast.error("Please provide the purchaser's first name, last name and valid email address.");
        return;
      }
      if (!reservation.owned && checkGuestEmailIsMember && !memberInfo && await checkGuestEmailIsMember()) return;
      if (!reservation.owned && !await guardGuestIdentityEmails()) return;
      const selection = reservationSelection({
        items: reservationItems || [{ id: selectedTicketClass?.id || 'default', attendees }],
        purchaser, termsAccepted: !hasBookingTerms || termsAccepted, bookingTerms,
        conduct: codeOfConduct, thirdPartyConsent: collectThirdPartyConsent ? thirdPartyConsent : undefined,
      });
      if (!selection.tickets.length) return;
      const routed = await reservation.submit(selection);
      if (routed?.outcome === 'normal') toast.info('No additional journey applies to this ticket. Continue with normal checkout below.');
      return;
    }
    if (memberInfo && totalCost > 0 && !eventPaymentPolicy) {
      toast.error(eventPaymentSettingsError
        ? 'Payment options could not be loaded. Please retry before booking.'
        : 'Payment options are still loading. Please wait before booking.');
      return;
    }
    // Check for duplicate registrations first
    const { hasDuplicates, duplicates } = await checkForDuplicates();
    
    if (hasDuplicates) {
      setDuplicateAttendees(duplicates);
      setShowDuplicateWarning(true);
      return;
    }
    
    if (isComplexEvent || isOneOffEvent) {
      handleOneOffBooking();
    } else {
      handleProgramBooking();
    }
  };

  const renderOneOffPricing = () => {
    if ((!isOneOffEvent && !isComplexEvent) || !oneOffCostDetails) return null;

    return (
      <div className="space-y-4">
        {/* Ticket Pricing Card */}
        <div className="p-4 rounded-lg border-2 border-blue-200 bg-blue-50" id="booking-summary-pricing">
          <div className="flex items-center gap-2 mb-3">
            <PoundSterling className="w-5 h-5 text-blue-600" />
            <h3 className="font-semibold text-blue-900">Ticket Pricing</h3>
          </div>
          
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-blue-700 flex items-center gap-1">
                Ticket Price:
                {getEffectiveTicketPrice(selectedTicketClass).isEarlyBird && (
                  <span className="text-warning text-xs font-medium">(Early Bird)</span>
                )}
              </span>
              <span className="flex items-center gap-2">
                {getEffectiveTicketPrice(selectedTicketClass).isEarlyBird && (
                  <span className="text-xs text-slate-400 line-through">£{(Number(selectedTicketClass?.price) || 0).toFixed(2)}</span>
                )}
                <span className="font-bold text-blue-900">£{ticketPrice.toFixed(2)}</span>
              </span>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-blue-700">Attendees:</span>
              <span className="font-bold text-blue-900">{ticketsRequired}</span>
            </div>
            
            {oneOffCostDetails.freeTickets > 0 && (
              <div className="flex items-center justify-between text-sm text-green-700">
                <span className="flex items-center gap-1">
                  <Gift className="w-3 h-3" />
                  Free Tickets:
                </span>
                <span className="font-bold">-{oneOffCostDetails.freeTickets}</span>
              </div>
            )}
            
            {oneOffCostDetails.discount > 0 && (
              <div className="flex items-center justify-between text-sm text-green-700">
                <span className="flex items-center gap-1">
                  <Tag className="w-3 h-3" />
                  Discount:
                </span>
                <span className="font-bold">-£{oneOffCostDetails.discount.toFixed(2)}</span>
              </div>
            )}
            
            {oneOffCostDetails.discountDescription && (
              <div className="mt-2 p-2 bg-green-100 border border-green-200 rounded text-xs text-green-800">
                {oneOffCostDetails.discountDescription}
              </div>
            )}

            {discountCodeSavings > 0 && (
              <div className="flex items-center justify-between text-sm text-purple-700">
                <span className="flex items-center gap-1">
                  <Tag className="w-3 h-3" />
                  Discount Code ({appliedDiscount?.code}):
                </span>
                <span className="font-bold">-£{discountCodeSavings.toFixed(2)}</span>
              </div>
            )}
            
            <div className="flex items-center justify-between text-sm pt-2 border-t border-blue-200">
              <span className="text-blue-700 font-medium">Total Cost:</span>
              <span className="font-bold text-lg text-blue-900">£{(totalCost - discountCodeSavings).toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* Payment Options */}
        {totalCost > 0 && ticketsRequired > 0 && (
          <div className="space-y-4">
            {memberInfo && eventPaymentSettingsLoading && (
              <div className="flex items-center gap-2 p-3 rounded-lg border border-blue-200 bg-blue-50 text-sm text-blue-800" data-testid="event-payment-policy-loading">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                Loading available payment methods...
              </div>
            )}
            {memberInfo && eventPaymentSettingsError && (
              <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-red-200 bg-red-50" data-testid="event-payment-policy-error">
                <div className="flex items-start gap-2 text-sm text-red-800">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>Payment methods could not be loaded. Retry before booking.</span>
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => refetchEventPaymentSettings()}>
                  Retry
                </Button>
              </div>
            )}
            {/* Live updates indicator */}
            {realtimeConnected && memberInfo && (
              <div className="flex items-center gap-1.5 text-xs text-green-600" title="Live balance updates enabled">
                <Wifi className="w-3 h-3" />
                <span>Live balance updates</span>
              </div>
            )}
            
            {/* Vouchers - only for logged-in members when enabled by tenant policy and role. */}
            {memberInfo && voucherPaymentEnabled && (
              <div className="p-4 rounded-lg border border-slate-200 bg-blue-50">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Ticket className="w-4 h-4 text-blue-600" />
                    <Label className="text-sm font-medium">Available credit</Label>
                  </div>
                  {vouchers.length > 0 && (
                    <span className="text-xs text-slate-500">
                      {vouchers.length} voucher{vouchers.length !== 1 ? 's' : ''} available
                    </span>
                  )}
                </div>
                {vouchers.length > 0 ? (
                  <>
                    <VoucherSelector
                      memberInfo={memberInfo}
                      organizationInfo={organizationInfo}
                      organizationId={organizationInfo?.id}
                      selectedVouchers={selectedVouchers}
                      onVoucherToggle={setSelectedVouchers}
                      maxAmount={costAfterDiscount}
                      eventStartDate={event?.start_date || null}
                      restrictToEventDate={restrictVouchersToEventDate}
                      manualOrder={voucherOrderManual}
                      onManualOrderChange={setVoucherOrderManual}
                    />
                    {voucherAmount > 0 && (
                      <div className="mt-3 pt-3 border-t border-blue-200">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-blue-700">Voucher Value Applied:</span>
                          <span className="font-bold text-blue-900">£{voucherAmount.toFixed(2)}</span>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-slate-500">No eligible credit available</p>
                )}
              </div>
            )}

            {/* Training Fund - only for logged-in members when enabled by tenant policy and role. */}
            {memberInfo && trainingFundPaymentEnabled && (
              <div className="p-4 rounded-lg border border-slate-200 bg-green-50">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-green-600" />
                    <Label className="text-sm font-medium">Training Fund</Label>
                  </div>
                  <span className="text-xs text-slate-500">Available: £{(organizationInfo?.training_fund_balance || 0).toFixed(2)}</span>
                </div>
                <Input
                  type="number"
                  min="0"
                  max={maxTrainingFund}
                  step="0.01"
                  placeholder="Amount in £"
                  value={trainingFundAmount || ''}
                  onChange={(e) => handleTrainingFundChange(e.target.value)}
                  disabled={maxTrainingFund === 0}
                />
              </div>
            )}

            {/* Discount Code Section - for complex events, per-ticket discounts are handled in the cart ticket cards */}
            {!isComplexEvent && !isFeatureExcluded('element_EventDiscountCode') && (
              <div id="discount-code-section" className="p-4 rounded-lg border border-slate-200 bg-purple-50">
                <div className="flex items-center gap-2 mb-3">
                  <Tag className="w-4 h-4 text-purple-600" />
                  <Label className="text-sm font-medium">Discount Code</Label>
                </div>
                {appliedDiscount ? (
                  <div className="p-3 bg-green-100 border border-green-200 rounded-lg">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <CheckCircle className="w-4 h-4 text-green-600" />
                        <div>
                          <p className="text-sm font-medium text-green-900">{appliedDiscount.code}</p>
                          <p className="text-xs text-green-700">
                            {appliedDiscount.discount_type === 'percentage' 
                              ? `${appliedDiscount.discount_value}% off` 
                              : `£${appliedDiscount.discount_value} off`}
                            {' '}— Saving £{discountCodeSavings.toFixed(2)}
                          </p>
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleRemoveDiscount}
                        className="text-red-600 hover:text-red-700 hover:bg-red-50"
                        data-testid="button-remove-discount"
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Input
                      placeholder="Enter discount code"
                      value={discountCodeInput}
                      onChange={(e) => setDiscountCodeInput(e.target.value.toUpperCase())}
                      className="flex-1"
                      onKeyDown={(e) => e.key === 'Enter' && handleApplyDiscount()}
                      data-testid="input-discount-code"
                    />
                    <Button
                      onClick={handleApplyDiscount}
                      disabled={applyingDiscount || !discountCodeInput.trim()}
                      variant="outline"
                      data-testid="button-apply-discount"
                    >
                      {applyingDiscount ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        'Apply'
                      )}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Remaining Balance Payment */}
            {remainingBalance > 0 && (
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50">
                <div className="flex items-center gap-2 mb-4">
                  <CreditCard className="w-4 h-4 text-indigo-600" />
                  <Label className="text-sm font-medium">Pay Balance</Label>
                </div>
                
                <div className="mb-4 p-3 bg-white rounded-lg border border-slate-200">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-slate-600">Amount Due:</span>
                    <span className="text-lg font-bold text-slate-900">£{remainingBalance.toFixed(2)}</span>
                  </div>
                </div>

                {!memberInfo ? (
                  publicInvoicePoAvailable ? (
                    <RadioGroup value={remainingBalancePaymentMethod} onValueChange={setRemainingBalancePaymentMethod}>
                      <div className="space-y-3">
                        <div
                          className={`flex items-start space-x-3 p-3 rounded-lg border-2 transition-colors ${stripeAvailable ? 'cursor-pointer hover:bg-slate-100' : 'opacity-60 cursor-not-allowed'}`}
                          style={{ borderColor: remainingBalancePaymentMethod === 'card' ? '#6366f1' : '#e2e8f0' }}
                          onClick={() => stripeAvailable && setRemainingBalancePaymentMethod('card')}
                        >
                          <RadioGroupItem value="card" id="guest-card" className="mt-1" disabled={!stripeAvailable} />
                          <CreditCard className="w-5 h-5 text-indigo-600 mt-0.5" />
                          <div className="flex-1">
                            <Label htmlFor="guest-card" className="text-sm font-medium cursor-pointer">Pay by Credit/Debit Card</Label>
                            <p className={`text-xs mt-1 ${stripeAvailable ? 'text-slate-500' : 'text-warning'}`}>
                              {stripeAvailable ? 'Secure payment via Stripe' : 'Card payments not currently available'}
                            </p>
                          </div>
                        </div>

                        <div
                          className="flex items-start space-x-3 p-3 rounded-lg border-2 transition-colors cursor-pointer hover:bg-slate-100"
                          style={{ borderColor: isPublicInvoicePo ? '#6366f1' : '#e2e8f0' }}
                          onClick={() => setRemainingBalancePaymentMethod('public_invoice_po')}
                          data-testid="payment-option-public-invoice-po"
                        >
                          <RadioGroupItem value="public_invoice_po" id="public-invoice-po" className="mt-1" />
                          <Receipt className="w-5 h-5 text-indigo-600 mt-0.5" />
                          <div className="flex-1">
                            <Label htmlFor="public-invoice-po" className="text-sm font-medium cursor-pointer">Invoice / PO</Label>
                            <p className="text-xs text-slate-500 mt-1">Register now and request an invoice later. No online payment is taken.</p>
                          </div>
                        </div>

                        {isPublicInvoicePo && requiresPurchaserIdentity && (
                          <div className="space-y-2">
                            <Label htmlFor="member-purchase-order">Purchase Order Number (optional)</Label>
                            <Input id="member-purchase-order" value={purchaseOrderNumber} onChange={e => setPurchaseOrderNumber(e.target.value)} />
                          </div>
                        )}
                        {isPublicInvoicePo && !requiresPurchaserIdentity && (
                          <div className="space-y-3 rounded-lg border border-indigo-200 bg-white p-4" data-testid="public-invoice-po-details">
                            <p className="text-sm font-medium">Purchaser details</p>
                            <p className="text-xs text-slate-500">These details identify the person requesting the invoice and may differ from the attendees.</p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <Input
                                aria-label="Purchaser first name"
                                required
                                placeholder="First name *"
                                value={purchaserInfo.first_name}
                                onChange={(e) => setPurchaserInfo(prev => ({ ...prev, first_name: e.target.value }))}
                                data-testid="input-purchaser-first-name"
                              />
                              <Input
                                aria-label="Purchaser last name"
                                required
                                placeholder="Last name *"
                                value={purchaserInfo.last_name}
                                onChange={(e) => setPurchaserInfo(prev => ({ ...prev, last_name: e.target.value }))}
                                data-testid="input-purchaser-last-name"
                              />
                            </div>
                            <Input
                              aria-label="Purchaser email address"
                              required
                              type="email"
                              placeholder="Email address *"
                              value={purchaserInfo.email}
                              onChange={(e) => setPurchaserInfo(prev => ({ ...prev, email: e.target.value }))}
                              data-testid="input-purchaser-email"
                            />
                            <Label htmlFor="public-invoice-purchaser-organization">Organisation{unifiedBooking ? ' (optional)' : ' *'}</Label>
                            {unifiedBooking ? <Input id="public-invoice-purchaser-organization" value={purchaserInfo.organization || ''}
                              onChange={event => setPurchaserInfo(prev => ({ ...prev, organization: event.target.value }))} /> : <RegistrationAssociationField
                              id="public-invoice-purchaser-organization" required
                              eventId={event.id} eventKind={isComplexEvent ? "complex" : "simple"}
                              placeholder="Organisation"
                              value={purchaserInfo}
                              onChange={patch => setPurchaserInfo(prev => ({ ...prev, ...patch }))}
                              data-testid="input-purchaser-organization"
                            />}
                            <Input
                              placeholder="Purchase Order Number (optional)"
                              value={purchaseOrderNumber}
                              onChange={(e) => setPurchaseOrderNumber(e.target.value)}
                              data-testid="input-public-purchase-order"
                            />
                          </div>
                        )}
                        {isPublicInvoicePo && !unifiedBooking && <PublicInvoicePoAddressFields
                          value={separatePurchaserInfo}
                          onChange={patch => setPurchaserInfo(previous => ({ ...previous, ...patch }))}
                        />}
                      </div>
                    </RadioGroup>
                  ) : (
                    <div className="flex items-start space-x-3 p-3 rounded-lg border-2 border-indigo-500 bg-white">
                      <CreditCard className="w-5 h-5 text-indigo-600 mt-0.5" />
                      <div className="flex-1">
                        <Label className="text-sm font-medium">Pay by Credit/Debit Card</Label>
                        {stripeAvailable ? (
                          <p className="text-xs text-slate-500 mt-1">Secure payment via Stripe</p>
                        ) : (
                          <p className="text-xs text-warning mt-1">Card payments not currently available</p>
                        )}
                      </div>
                    </div>
                  )
                ) : (
                  <RadioGroup value={remainingBalancePaymentMethod} onValueChange={setRemainingBalancePaymentMethod}>
                    <div className="space-y-3">
                      <div
                        className={`flex items-start space-x-3 p-3 rounded-lg border-2 transition-colors ${stripeAvailable ? 'cursor-pointer hover:bg-slate-100' : 'opacity-60 cursor-not-allowed'}`}
                        style={{ borderColor: remainingBalancePaymentMethod === 'card' ? '#6366f1' : '#e2e8f0' }}
                        onClick={() => stripeAvailable && setRemainingBalancePaymentMethod('card')}
                      >
                        <RadioGroupItem value="card" id="card" className="mt-1" disabled={!stripeAvailable} />
                        <div className="flex-1">
                          <Label htmlFor="card" className={`text-sm font-medium ${stripeAvailable ? 'cursor-pointer' : 'cursor-not-allowed'}`}>Pay by Credit/Debit Card</Label>
                          {stripeAvailable ? (
                            <p className="text-xs text-slate-500 mt-1">Secure payment via Stripe</p>
                          ) : (
                            <p className="text-xs text-warning mt-1">Card payments not currently available</p>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2">
                        <div
                          className="flex items-start space-x-3 p-3 rounded-lg border-2 transition-colors cursor-pointer hover:bg-slate-100"
                          style={{ borderColor: remainingBalancePaymentMethod === 'account' ? '#6366f1' : '#e2e8f0' }}
                          onClick={() => setRemainingBalancePaymentMethod('account')}
                        >
                          <RadioGroupItem value="account" id="account" className="mt-1" />
                          <div className="flex-1">
                            <Label htmlFor="account" className="text-sm font-medium cursor-pointer">Invoice Organisation</Label>
                            <p className="text-xs text-slate-500">The remaining amount is invoiced, not deducted from a stored balance.</p>
                          </div>
                        </div>

                        {remainingBalancePaymentMethod === 'account' && (
                          <div className="space-y-3 mt-2">
                            <div className="flex items-center space-x-2">
                              <Switch
                                id="po-have-number"
                                checked={!poSupplyLater}
                                onCheckedChange={(checked) => {
                                  setPoSupplyLater(!checked);
                                  if (!checked) {
                                    setPurchaseOrderNumber('');
                                  }
                                }}
                                data-testid="switch-po-have-number"
                              />
                              <Label htmlFor="po-have-number" className="text-sm cursor-pointer">
                                I have a PO number
                              </Label>
                            </div>
                            {!poSupplyLater && (
                              <Input
                                placeholder="Purchase Order Number *"
                                value={purchaseOrderNumber}
                                onChange={(e) => setPurchaseOrderNumber(e.target.value)}
                                className="w-full"
                                data-testid="input-purchase-order"
                              />
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </RadioGroup>
                )}
              </div>
            )}

            {/* Payment Summary */}
            {(voucherAmount > 0 || effectiveTrainingFundAmount > 0) && (
              <div className="p-4 rounded-lg border-2 border-green-200 bg-green-50">
                <h4 className="text-sm font-medium text-green-900 mb-2">Payment Summary</h4>
                <div className="space-y-1 text-sm">
                  <div className="flex justify-between text-green-700">
                    <span>Total Cost:</span>
                    <span>£{totalCost.toFixed(2)}</span>
                  </div>
                  {voucherAmount > 0 && (
                    <div className="flex justify-between text-green-700">
                      <span>Vouchers:</span>
                      <span>-£{voucherAmount.toFixed(2)}</span>
                    </div>
                  )}
                  {effectiveTrainingFundAmount > 0 && (
                    <div className="flex justify-between text-green-700">
                      <span>Training Fund:</span>
                      <span>-£{effectiveTrainingFundAmount.toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-green-200 font-bold text-green-900">
                    <span>Balance to Pay:</span>
                    <span>£{remainingBalance.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // Render program event display (existing logic)
  const renderProgramEventDisplay = () => {
    if (isOneOffEvent) return null;

    return (
      <>
        {event.program_tag ? (
          <div className="p-4 rounded-lg border-2 border-purple-200 bg-purple-50" id="booking-summary-tickets">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Ticket className="w-5 h-5 text-purple-600" />
                <h3 className="font-semibold text-purple-900">Program Tickets</h3>
              </div>
              <span className="text-xs text-purple-600">
                Available: {availableProgramTickets}
              </span>
            </div>
            
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <label className="block w-full text-purple-700">Programme ticket owner
                  <select className="block mt-1 w-full rounded border p-2" value={programTicketOwner}
                    onChange={e => setSelectedProgramOwner(e.target.value)} disabled={isSubmitting}>
                    {organizationInfo?.id && <option value="organization">Organisation · {organizationInfo.program_ticket_balances?.[event.program_tag] || 0} available</option>}
                    <option value="member">Personal · {personalProgramBalances[event.program_tag] || 0} available</option>
                  </select>
                </label>
              </div>
              {programRetryAvailable && <p className="text-sm text-purple-700">Retrying recovers the existing booking without spending tickets twice.</p>}
              <div className="flex items-center justify-between text-sm">
                <span className="text-purple-700">Tickets Required:</span>
                <span className="font-bold text-purple-900">{ticketsRequired}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-purple-700">Tickets Available:</span>
                <span className="font-bold text-purple-900">{availableProgramTickets}</span>
              </div>
              <div className="flex items-center justify-between text-sm pt-2 border-t border-purple-200">
                <span className="text-purple-700">Remaining After Booking:</span>
                <span className={`font-bold ${hasEnoughTickets ? 'text-green-600' : 'text-red-600'}`}>
                  {Math.max(0, availableProgramTickets - ticketsRequired)}
                </span>
              </div>
            </div>

            {!hasEnoughTickets && (
              <div className="mt-3 p-3 bg-warning/10 border border-warning/30 rounded-lg">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-warning mt-0.5 shrink-0" />
                  <div className="text-xs text-warning">
                    <p className="font-medium mb-1">Insufficient tickets</p>
                    <p>You need {ticketsRequired - availableProgramTickets} more {event.program_tag} ticket{ticketsRequired - availableProgramTickets > 1 ? 's' : ''} to complete this booking.</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 rounded-lg border-2 border-warning/30 bg-warning/10">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-5 h-5 text-warning shrink-0" />
              <div className="text-sm text-warning">
                <p className="font-medium mb-1">No Program Required</p>
                <p>This event is not associated with a program and cannot be booked through this system.</p>
              </div>
            </div>
          </div>
        )}
      </>
    );
  };

  // Determine if booking can proceed
  // For one-off events, also block if no tickets available for user's role
  // Also block if event is sold out or if attendees are missing required names
  // Also require terms acceptance if terms exist
  const termsRequirementMet = (!hasBookingTerms || termsAccepted) && codeOfConduct.canProceed;
  const paymentPolicyReady = !memberInfo || totalCost <= 0 || eventPaymentPolicy !== null;
  const canProceed = !purchaseIdentityError && !ticketBookingUnavailable && paymentPolicyReady && !isSoldOut && !isRegistrationClosed && !hasAttendeesWithMissingNames && termsRequirementMet && (reservation?.active
    ? ticketsRequired > 0 && !isSubmitting && !reservation.pending && !reservation.loading && !noTicketsForRole
      && !eventPaymentSettingsLoading && !eventPaymentSettingsError
    : (
    (isComplexEvent || isOneOffEvent)
      ? (ticketsRequired > 0 && !isSubmitting && (totalCost === 0 || isFullyPaid) && !noTicketsForRole)
      : (hasEnoughTickets && event.program_tag && !isSubmitting && ticketsRequired > 0)
  ));

  // Notify parent component of canProceed state changes
  useEffect(() => {
    if (onCanProceedChange) {
      onCanProceedChange(canProceed);
    }
  }, [canProceed, onCanProceedChange]);

  if (completingPayment) {
    const completingContent = (
      <div className="flex flex-col items-center justify-center py-8 space-y-4">
        <Loader2 className="w-10 h-10 animate-spin text-blue-600" />
        <p className="text-sm text-slate-600 text-center">
          Your payment has been verified. We're confirming your booking now...
        </p>
      </div>
    );
    if (!renderAsCard) return completingContent;
    return (
      <Card className="border-slate-200 shadow-lg sticky top-8">
        <CardHeader className="border-b border-slate-200">
          <CardTitle className="text-xl">Completing Your Booking</CardTitle>
        </CardHeader>
        <CardContent className="pt-6">{completingContent}</CardContent>
      </Card>
    );
  }

  const confirmationModal = (() => {
    if (!bookingConfirmation) return null;
    const conf = bookingConfirmation;
    const eventDate = conf.event?.date ? new Date(conf.event.date).toLocaleDateString('en-GB', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    }) : null;
    const eventTime = conf.event?.start_time || null;
    const paymentAmount = conf.paymentDetails?.card_amount || conf.paymentDetails?.account_amount || 0;
    const donationEnabled = event?.donation_config?.enabled === true;

    return (
      <Dialog open={!!bookingConfirmation} onOpenChange={(open) => { if (!open) setBookingConfirmation(null); }}>
        <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="sr-only">Booking Confirmed</DialogTitle>
            <DialogDescription className="sr-only">Your booking confirmation details</DialogDescription>
          </DialogHeader>
          <div className="space-y-6 py-2">
            <div className="text-center space-y-3">
              <div className="flex justify-center">
                <div className="p-3 rounded-full bg-green-100">
                  <CheckCircle2 className="w-10 h-10 text-green-600" />
                </div>
              </div>
              <h2 className="text-xl font-semibold" data-testid="text-booking-confirmed">
                Registration Confirmed
              </h2>
              <p className="text-sm text-muted-foreground">
                {conf.paymentMethod === 'public_invoice_po'
                  ? 'Your registration has been confirmed. Payment is due by Invoice / PO; no online payment has been taken.'
                  : 'Your booking has been confirmed. A confirmation email will be sent to you shortly.'}
              </p>
            </div>

            {donationEnabled && (
              <InlineDonationSection
                donationConfig={event.donation_config}
                event={event}
                paymentEmail={isGuestCheckout ? guestInfo?.email : memberInfo?.email}
                bookingReference={conf.bookingReference}
                stripeReady={stripeAvailable}
              />
            )}

            <div className="p-4 rounded-md border bg-muted/30 space-y-3">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">Reference</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-semibold" data-testid="text-booking-reference">{conf.bookingReference}</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(conf.bookingReference);
                      toast.success('Reference copied');
                    }}
                    className="text-muted-foreground hover:text-foreground"
                    data-testid="button-copy-reference"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">Event</span>
                <span className="font-medium text-right" data-testid="text-event-name">{conf.event?.title}</span>
              </div>

              {eventDate && (
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> Date</span>
                  <span className="font-medium">{eventDate}{eventTime ? ` at ${eventTime}` : ''}</span>
                </div>
              )}

              {conf.event?.location && (
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> Location</span>
                  <span className="font-medium text-right">{conf.event.location}</span>
                </div>
              )}
            </div>

            {conf.totalCost > 0 && (
              <div className="p-4 rounded-md border space-y-2">
                <h3 className="text-sm font-medium flex items-center gap-2">
                  <PoundSterling className="w-4 h-4" />
                  Payment Summary
                </h3>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">
                    {conf.ticketsRequired} x {conf.ticketClassName}
                    {conf.ticketClassPrice > 0 ? ` @ ${'\u00a3'}${Number(conf.ticketClassPrice).toFixed(2)}` : ''}
                  </span>
                  <span className="font-medium">{'\u00a3'}{(conf.ticketsRequired * (conf.ticketClassPrice || 0)).toFixed(2)}</span>
                </div>
                {conf.pricingDetails?.freeTickets > 0 && (
                  <div className="flex items-center justify-between text-sm text-green-700">
                    <span>{conf.pricingDetails.discountDescription || `${conf.pricingDetails.freeTickets} free ticket(s)`}</span>
                    <span>-{'\u00a3'}{(conf.pricingDetails.freeTickets * (conf.ticketClassPrice || 0)).toFixed(2)}</span>
                  </div>
                )}
                {conf.pricingDetails?.discount > 0 && (
                  <div className="flex items-center justify-between text-sm text-green-700">
                    <span>{conf.pricingDetails.discountDescription || 'Discount'}</span>
                    <span>-{'\u00a3'}{conf.pricingDetails.discount.toFixed(2)}</span>
                  </div>
                )}
                {conf.paymentDetails?.voucher_amount > 0 && (
                  <div className="flex items-center justify-between text-sm text-green-700">
                    <span>Voucher applied</span>
                    <span>-{'\u00a3'}{conf.paymentDetails.voucher_amount.toFixed(2)}</span>
                  </div>
                )}
                {conf.paymentDetails?.training_fund_amount > 0 && (
                  <div className="flex items-center justify-between text-sm text-green-700">
                    <span>Training fund applied</span>
                    <span>-{'\u00a3'}{conf.paymentDetails.training_fund_amount.toFixed(2)}</span>
                  </div>
                )}
                {conf.paymentDetails?.discount_code_amount > 0 && (
                  <div className="flex items-center justify-between text-sm text-green-700">
                    <span>Discount code applied</span>
                    <span>-{'\u00a3'}{conf.paymentDetails.discount_code_amount.toFixed(2)}</span>
                  </div>
                )}
                {paymentAmount > 0 && (
                  <div className="flex items-center justify-between text-sm pt-2 border-t font-semibold">
                    <span>Paid by card</span>
                    <span>{'\u00a3'}{paymentAmount.toFixed(2)}</span>
                  </div>
                )}
                {conf.paymentMethod === 'public_invoice_po' && (
                  <div className="space-y-1 text-sm pt-2 border-t">
                    <div className="flex items-center justify-between font-semibold">
                      <span>Payment due by Invoice / PO</span>
                      <span>{'\u00a3'}{Number(conf.totalCost || 0).toFixed(2)}</span>
                    </div>
                    {conf.purchaseOrderNumber && (
                      <div className="flex items-center justify-between text-muted-foreground">
                        <span>Purchase Order Number</span>
                        <span>{conf.purchaseOrderNumber}</span>
                      </div>
                    )}
                  </div>
                )}
                {conf.xeroInvoice?.invoice_number && (
                  <div className="flex items-center justify-between text-sm pt-1 text-muted-foreground">
                    <span>Invoice</span>
                    <span>{conf.xeroInvoice.invoice_number}</span>
                  </div>
                )}
              </div>
            )}

            {conf.groupBooking && (
              <div className="p-4 rounded-md border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950 space-y-3">
                <h3 className="text-sm font-medium flex items-center gap-2">
                  <Users className="w-4 h-4" />
                  Group Booking
                </h3>
                <p className="text-sm text-muted-foreground">
                  You have {conf.groupBooking.group_size} places to fill. Use the link below to add your participants:
                </p>
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => window.open(conf.groupBooking.group_url, '_blank')}
                  data-testid="button-manage-group"
                >
                  <Users className="w-4 h-4 mr-2" />
                  Manage Your Group
                </Button>
                <button
                  className="text-xs text-muted-foreground hover:text-foreground w-full text-center"
                  onClick={() => {
                    navigator.clipboard.writeText(conf.groupBooking.group_url);
                    toast.success('Group link copied');
                  }}
                  data-testid="button-copy-group-link"
                >
                  Copy link to clipboard
                </button>
                {conf.groupBooking.cutoff_date && (
                  <p className="text-xs text-muted-foreground text-center">
                    Add participants before {new Date(conf.groupBooking.cutoff_date).toLocaleDateString('en-GB', { dateStyle: 'long' })}
                  </p>
                )}
              </div>
            )}

            <Button
              onClick={() => window.location.href = createPageUrl('Events')}
              className="w-full"
              size="lg"
              data-testid="button-back-to-events"
            >
              Back to Events <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    );
  })();

  // TBC "replace booking elements": hide the price/summary display and show
  // the helper message instead. If money is actually owed, keep the pricing
  // section so payment can still be completed (the replacement is intended
  // for free pre-registration interest gathering).
  const tbcReplacementActive = isTbcReplacementDisplayActive(tbcBookingReplacement, totalCost);

  const mainContent = (
    <>
      {reservation?.active ? <p className="text-sm text-muted-foreground">
        Continue to review optional extras. You will pay once at the final checkout. This does not confirm a booking.
      </p> : tbcReplacementActive ? (
        tbcBookingReplacement.message ? (
          <div className="p-4 rounded-lg border-2 border-blue-200 bg-blue-50" data-testid="card-tbc-booking-replacement">
            <p className="text-sm text-blue-900 whitespace-pre-line" data-testid="text-tbc-booking-replacement-message">
              {tbcBookingReplacement.message}
            </p>
          </div>
        ) : null
      ) : (isOneOffEvent || isComplexEvent) ? renderOneOffPricing() : renderProgramEventDisplay()}
      {reservation?.ownedGuest && <p className="text-sm text-muted-foreground">
        This reservation was started as a guest. Signing in does not change its original purchaser or ticket eligibility.
      </p>}

          {releaseBlockedTickets.map(ticket => (
            <p key={ticket.id} className="text-sm text-slate-600" role="status" data-testid={`checkout-ticket-release-${ticket.id}`}>
              {ticketReleaseMessage(ticket)}
            </p>
          ))}

          {/* Action Buttons */}
          {!reservation?.active && !isOneOffEvent && !hasEnoughTickets && event.program_tag && (
            <Button
              variant="outline"
              className="w-full"
              onClick={() => window.location.href = createPageUrl('BuyProgramTickets')}
            >
              <Ticket className="w-4 h-4 mr-2" />
              Buy {event.program_tag} Tickets
            </Button>
          )}

          {/* Member only event message for unauthenticated users with no public tickets */}
          {isGuestCheckout && noTicketsForRole ? (
            <div className="flex items-center gap-2 p-3 bg-blue-50 border border-blue-200 rounded-md">
              <Lock className="h-4 w-4 text-blue-600 shrink-0" />
              <span className="text-sm text-blue-800 font-medium">Member only event</span>
            </div>
          ) : (
            <>
              {/* Terms and Conditions Checkbox */}
              {hasBookingTerms && setTermsAccepted && (
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="terms-payment"
                    checked={termsAccepted}
                    onCheckedChange={setTermsAccepted}
                    data-testid="checkbox-terms-payment"
                  />
                  <label 
                    htmlFor="terms-payment" 
                    className="text-sm text-slate-600 leading-tight cursor-pointer"
                  >
                    I agree to the{' '}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        if (onShowTermsModal) onShowTermsModal();
                      }}
                      className="text-blue-600 hover:text-blue-800 underline"
                      data-testid="link-terms-payment"
                    >
                      terms and conditions
                    </button>
                  </label>
                </div>
              )}

              <CodeOfConductAcceptance policy={codeOfConduct} />
              {hasBookingTerms && collectThirdPartyConsent && setThirdPartyConsent && (
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="third-party-consent-payment"
                    checked={thirdPartyConsent}
                    onCheckedChange={(v) => setThirdPartyConsent(v === true)}
                    data-testid="checkbox-third-party-consent-payment"
                  />
                  <label
                    htmlFor="third-party-consent-payment"
                    className="text-sm text-slate-600 leading-tight cursor-pointer"
                  >
                    I consent to my name, organisation, email and job title being shared with relevant third-party suppliers in connection with this event.
                  </label>
                </div>
              )}
            </>
          )}

          {/* Login to register button for unauthenticated users on member-only events */}
          {isGuestCheckout && noTicketsForRole ? (
            <Button
              id="confirm-booking-button"
              onClick={() => {
                const currentPath = window.location.pathname + window.location.search;
                window.location.href = '/login?returnTo=' + encodeURIComponent(currentPath);
              }}
              className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700"
              size="lg"
              data-testid="button-login-to-register"
            >
              <LogIn className="w-5 h-5 mr-2" />
              Login to register
            </Button>
          ) : (
            <Button
              id="confirm-booking-button"
              onClick={handleSubmit}
              disabled={!canProceed || checkingDuplicates || checkingMemberEmail || guestEmailIsMember}
              className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700"
              size="lg"
            >
              {checkingMemberEmail ? (
                <>
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  Checking...
                </>
              ) : checkingDuplicates ? (
                <>
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  Checking...
                </>
              ) : isSubmitting ? (
                <>
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  Processing...
                </>
              ) : reservation?.pending ? (
                'Saving your selection…'
              ) : reservation?.active ? (
                'Continue'
              ) : isRegistrationClosed ? (
                'Registration Closed'
              ) : isSoldOut ? (
                'Sold Out'
              ) : (isOneOffEvent || isComplexEvent) ? (
                totalCost > 0
                  ? (isPublicInvoicePo ? 'Confirm Invoice / PO Registration' : `Book & Pay £${remainingBalance.toFixed(2)}`)
                  : resolveTbcCtaLabel(tbcBookingReplacement)
              ) : (
                resolveTbcCtaLabel(tbcBookingReplacement)
              )}
            </Button>
          )}

          {ticketsRequired === 0 && registrationMode === 'colleagues' && (
            <p className="text-xs text-center text-slate-500">
              Add attendees to continue
            </p>
          )}
          
          {hasAttendeesWithMissingNames && (
            <p className="text-xs text-center text-red-600 mt-2">
              Please enter first and last names for all external attendees
            </p>
          )}
    </>
  );

  return (
    <>
      {reservation?.active && <Dialog open={showReservationTerms} onOpenChange={setShowReservationTerms}>
        <DialogContent className="max-w-2xl max-h-[80dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Terms and conditions</DialogTitle>
            <DialogDescription>Booking terms for this event reservation.</DialogDescription></DialogHeader>
          <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(bookingTerms) }} />
        </DialogContent>
      </Dialog>}
      {reservation?.error && <div role="alert" className="event-reservation-notice mb-4">
        <h3>Your selection could not be saved</h3>
        <p>{reservation.error.message || 'Please try again. No booking or payment has been submitted.'}</p>
        {reservation.resume && <Button type="button" variant="outline" className="mt-3"
          onClick={reservation.resume}>Check saved reservation</Button>}
        {!reservation.owned && <Button type="button" variant="ghost" className="mt-3"
          onClick={reservation.retry}>Check registration again</Button>}
      </div>}
      {confirmationModal}
      {(() => {
        const unifiedBillingSection = !reservation?.active && unifiedBooking && remainingBalance > 0 ? (
          <>
            <UnifiedBookingCustomer
              choices={unifiedDiscovery.data.choices}
              guest={isGuestCheckout}
              value={unifiedInvoiceSelection}
              required={isGuestCheckout}
              onChange={value => setUnifiedDraft({ scope: checkoutScope, value })}
            />
            {unifiedDiscovery.data?.incomplete && (
              <p role="status" className="text-sm text-amber-800">
                Some linked customers or saved addresses could not be verified. Billing yourself remains available.
                Reload to retry; do not select a different customer unless you intend to bill them.
              </p>
            )}
          </>
        ) : null;
        return renderAsCard ? (
          <Card className="border-slate-200 shadow-lg sticky top-8">
            <CardHeader className="border-b border-slate-200">
              <CardTitle className="text-xl">{resolveTbcSummaryTitle(tbcBookingReplacement, totalCost)}</CardTitle>
            </CardHeader>
            <CardContent className="pt-6 space-y-6">
              {showPurchaserFields && <fieldset disabled={Boolean(reservation?.purchaser)} aria-label={reservation?.purchaser ? 'Original purchaser, read only' : 'Purchaser details'}>
                <PurchaserIdentityFields optionalOrganization={unifiedBooking || reservation?.owned} value={purchaserInfo} onChange={setPurchaserInfo} eventId={event.id} eventKind={isComplexEvent ? "complex" : "simple"} />
              </fieldset>}
              {purchaseIdentityError && <p role="alert" className="text-sm text-amber-700">{purchaseIdentityError}</p>}
              {unifiedBillingSection}
              {mainContent}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {showPurchaserFields && <fieldset disabled={Boolean(reservation?.purchaser)} aria-label={reservation?.purchaser ? 'Original purchaser, read only' : 'Purchaser details'}>
              <PurchaserIdentityFields optionalOrganization={unifiedBooking || reservation?.owned} value={purchaserInfo} onChange={setPurchaserInfo} eventId={event.id} eventKind={isComplexEvent ? "complex" : "simple"} />
            </fieldset>}
            {purchaseIdentityError && <p role="alert" className="text-sm text-amber-700">{purchaseIdentityError}</p>}
            {unifiedBillingSection}
            {mainContent}
          </div>
        );
      })()}

      {/* Stripe Payment Drawer */}
      {!reservation?.active && invoiceAddress.step}
      <Sheet open={showStripeModal} onOpenChange={setShowStripeModal}>
        <SheetContent side="right" className="w-full sm:max-w-md flex flex-col h-full">
          <SheetHeader className="flex-shrink-0 mb-6">
            <SheetTitle>Enter Payment Details</SheetTitle>
            <SheetDescription>
              Complete your booking by entering your card information below.
            </SheetDescription>
            {invoiceAddress.notice && <p role="status" className="text-sm text-muted-foreground">
              {invoiceAddress.notice}
            </p>}
          </SheetHeader>
          
          <div className="flex-1 overflow-y-auto pb-6">
            {stripeClientSecret && stripePromise && (
              <Elements stripe={stripePromise} options={{ clientSecret: stripeClientSecret }}>
                <StripePaymentForm
                  clientSecret={stripeClientSecret}
                  bookingBlocked={!codeOfConduct.canProceed}
                  collectBillingAddress={!unifiedBooking}
                  billingDetails={unifiedBooking ? buildUnifiedStripeBillingDetails(unifiedInvoiceSelection, isGuestCheckout ? purchaserInfo : memberInfo) : null}
                  onSuccess={handleStripePaymentSuccess}
                  onCancel={() => {
                    setShowStripeModal(false);
                    setStripeClientSecret(null);
                    setStripePaymentIntentId(null);
                    doSetSubmitting(false);
                    // Clean up saved payload when user cancels
                    const savedPayloadKey = `pending_booking_payload_${event.id}`;
                    sessionStorage.removeItem(savedPayloadKey);
                  }}
                  amount={remainingBalance}
                  returnUrl={window.location.href}
                />
              </Elements>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Duplicate Registration Warning Modal */}
      <Dialog open={showDuplicateWarning} onOpenChange={setShowDuplicateWarning}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-warning">
              <AlertCircle className="w-5 h-5" />
              Duplicate Registration Detected
            </DialogTitle>
            <DialogDescription>
              The following attendees are already registered for this event and cannot be booked again.
            </DialogDescription>
          </DialogHeader>
          
          <div className="mt-4 space-y-3">
            <div className="bg-warning/10 border border-warning/30 rounded-lg p-4">
              <div className="flex items-center gap-2 mb-3">
                <Users className="w-4 h-4 text-warning" />
                <span className="font-medium text-warning">Already Registered:</span>
              </div>
              <ul className="space-y-2">
                {duplicateAttendees.map((attendee, index) => (
                  <li key={index} className="flex items-center gap-2 text-sm text-warning">
                    <span className="w-2 h-2 rounded-full bg-warning shrink-0"></span>
                    <span className="font-medium">{attendee.name}</span>
                    <span className="text-warning">({attendee.email})</span>
                  </li>
                ))}
              </ul>
            </div>
            
            <p className="text-sm text-slate-600">
              Please remove the duplicate attendees from your registration and try again.
            </p>
          </div>

          <div className="mt-4 flex justify-end">
            <Button
              onClick={() => setShowDuplicateWarning(false)}
              className="bg-warning hover:bg-warning/90 text-warning-foreground"
              data-testid="button-close-duplicate-warning"
            >
              OK, I'll Update Attendees
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

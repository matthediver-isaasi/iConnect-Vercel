import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { v4 as uuidv4 } from "uuid";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { useEventLogin } from "@/components/auth/useEventLogin";
import { waitingListRequest } from "@/hooks/useEventWaitingList";
import { WAITING_LIST_MESSAGE, waitingListAttendee, resolveWaitingListAttempt, waitingListJoinMode } from "@/lib/eventWaitingList.mjs";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { requireAttendeeJobTitle } from "../../../../shared/attendeeJobTitleRequirement.js";
import { publicClient } from "@/api/publicClient";
import { useQuery } from "@tanstack/react-query";
import CaptchaWidget, { captchaConfig } from "@/components/security/CaptchaWidget";

const GUEST_CONFIRMATION = {
  sent: "We've emailed you a confirmation with a private link you can use to remove yourself from the waiting list.",
  already_sent: "We've already emailed your confirmation with a private link you can use to remove yourself from the waiting list.",
  pending: "Your confirmation email with a private removal link is on its way.",
};

export default function WaitingListCheckout({ event, memberInfo, attendees = [], selectedTicketClass, isComplexEvent = false, complexEventApi, waitingListItems, ticketSelectionUnavailable = false, isRegistrationClosed, hasBookingTerms, termsAccepted, setTermsAccepted, onShowTermsModal, collectThirdPartyConsent = false, thirdPartyConsent = false, setThirdPartyConsent, renderAsCard = true, editorMode = false, checkoutTicketClasses }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [complete, setComplete] = useState(null);
  const [captchaToken, setCaptchaToken] = useState('');
  const captcha = useRef(null);
  const guestBody = useRef(null);
  const attempt = useRef(null);
  const busy = useRef(false);
  const queryClient = useQueryClient();
  const { openLogin, loginModal } = useEventLogin();
  const { authResolved, sessionValidated, roleStatus } = useMemberAccess();
  const { data: settings, isLoading: settingsLoading, isError: settingsError, refetch } = useQuery({
    queryKey: ['public-system-settings'], queryFn: () => publicClient.listSystemSettings(),
  });
  const signedIn = !!memberInfo?.id && authResolved && sessionValidated && roleStatus === 'ready';
  const items = isComplexEvent ? (waitingListItems || complexEventApi?._getCartItems?.() || []) : [{
    ticket_class_id: selectedTicketClass?.id || event?.ticket_classes?.[0]?.id || 'default',
    attendees,
  }];
  const normalized = items.flatMap(item => (item.attendees || []).map(attendee =>
    waitingListAttendee(attendee, item.ticket_class_id, item.session_ids || [])));
  const invalid = !normalized.length || normalized.some(a => !a.first_name || !a.last_name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)
    || !a.ticket_class_id || (requireAttendeeJobTitle(settings) && !a.job_title));
  // Waiting-list interest is not a booking: booking agreements do not apply.
  const configuredTickets = isComplexEvent ? (checkoutTicketClasses || []) : (event?.ticket_classes || []);
  const selectedTickets = isComplexEvent
    ? items.map(item => configuredTickets.find(t => String(t?.id) === String(item.ticket_class_id))).filter(Boolean)
    : [selectedTicketClass || configuredTickets[0]].filter(Boolean);
  const mode = waitingListJoinMode({ signedIn, memberPresent: !!memberInfo?.id, authResolved, event, tickets: selectedTickets,
    hasTicketClasses: isComplexEvent ? items.length > 0 || configuredTickets.length > 0 : selectedTickets.length > 0,
    attendeeCount: normalized.length });
  const guest = mode === 'guest';
  const captchaSettings = captchaConfig();
  const captchaRequired = (guest || complete?.kind === 'guest') && !!captchaSettings;
  const blocked = invalid || ticketSelectionUnavailable || isRegistrationClosed || (captchaRequired && !captchaToken.trim());
  async function join() {
    if (busy.current || blocked || !(signedIn || guest) || settingsLoading || settingsError || editorMode) return;
    busy.current = true;
    setPending(true);
    setError('');
    const payload = { event_id: event.id, event_kind: isComplexEvent ? 'complex' : 'simple', attendees: normalized,
      third_party_consent: collectThirdPartyConsent ? thirdPartyConsent === true : null };
    attempt.current = resolveWaitingListAttempt(attempt.current, guest
      ? { guest: true, payload } : { tenant: memberInfo.tenant_id, member: memberInfo.id, payload }, uuidv4);
    try {
      if (guest) {
        guestBody.current = { ...payload, idempotency_key: attempt.current.key };
        await sendGuest();
      } else {
        await waitingListRequest('/api/member/event-waiting-list', {
          method: 'POST', body: JSON.stringify({ ...payload, idempotency_key: attempt.current.key }),
        }, memberInfo.tenant_id);
        setComplete({ kind: 'member' });
        queryClient.invalidateQueries({ queryKey: ['event-waiting-list'] });
      }
    } catch (err) { setError(err.message); }
    finally { busy.current = false; setPending(false); }
  }
  // Captcha tokens are single-use: every guest submission consumes one.
  async function sendGuest() {
    try {
      const result = await waitingListRequest('/api/public/event-waiting-list', {
        method: 'POST', body: JSON.stringify({ ...guestBody.current,
          ...(captchaRequired ? { captcha_token: captchaToken.trim() } : {}) }),
      });
      setComplete({ kind: 'guest', confirmation: result?.confirmation || (result?.email_sent ? 'sent' : 'failed') });
    } finally {
      captcha.current?.reset();
    }
  }
  // Same key and body: the server returns the existing entry and only sends a
  // fresh link when no confirmation has been delivered yet.
  async function resendGuest() {
    if (busy.current || !guestBody.current || (captchaRequired && !captchaToken.trim())) return;
    busy.current = true; setPending(true); setError('');
    try { await sendGuest(); }
    catch (err) { setError(err.message); }
    finally { busy.current = false; setPending(false); }
  }
  const captchaField = captchaRequired && <CaptchaWidget ref={captcha} provider={captchaSettings.provider}
    siteKey={captchaSettings.siteKey} onToken={setCaptchaToken} />;
  const content = complete ? <div role="status" className="space-y-3">
    <h3 className="font-semibold text-lg">You're on the waiting list!</h3>
    <p className="text-sm text-slate-600">Thanks for your interest. We'll keep you informed as more information becomes available. This is not a confirmed booking.</p>
    {complete.kind === 'guest'
      ? (complete.confirmation === 'failed' ? <div className="space-y-3" data-testid="text-guest-waiting-email-failed">
          <p role="alert" className="text-sm text-red-700">Your place on the waiting list is saved, but we couldn't send your confirmation email with your private removal link.</p>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {captchaField}
          <Button type="button" variant="outline" className="w-full" data-testid="button-resend-waiting-confirmation" onClick={resendGuest}
            disabled={pending || (captchaRequired && !captchaToken.trim())}>{pending ? 'Sending…' : 'Send my confirmation email again'}</Button>
        </div>
        : <p className="text-sm text-slate-600" data-testid="text-guest-waiting-confirmation">{GUEST_CONFIRMATION[complete.confirmation] || GUEST_CONFIRMATION.sent}</p>)
      : <Link className="text-sm font-medium text-blue-700 underline" to="/waitingList">View or remove entries in My Waiting Lists</Link>}
  </div> : <div className="space-y-4">
    <p className="text-sm text-slate-600">{WAITING_LIST_MESSAGE}</p>
    <p className="text-xs text-slate-500">Displayed prices are advertised prices, not an amount due. Your ticket and session preferences will be saved.</p>
    {collectThirdPartyConsent && <label className="flex gap-2 items-start text-sm"><Checkbox checked={thirdPartyConsent} onCheckedChange={setThirdPartyConsent} /><span>I consent to my name, organisation, email and job title being shared with relevant third-party suppliers in connection with this event.</span></label>}
    {settingsLoading && <div className="h-8 rounded bg-slate-100 animate-pulse" aria-label="Loading registration settings" />}
    {settingsError && <div role="alert" className="text-sm text-red-700">Unable to load registration settings. <button className="underline" onClick={() => refetch()}>Retry</button></div>}
    {error && <p role="alert" className="text-sm text-red-700">{error} Retry safely using the same action below.</p>}
    {mode === 'pending' ? <div className="h-8 rounded bg-slate-100 animate-pulse" aria-label="Checking sign-in" />
    : mode === 'guest-too-many' ? <p role="alert" className="text-sm text-slate-600">Guests can join the waiting list for one attendee, themselves. <button type="button" className="underline" onClick={openLogin}>Log in</button> to add colleagues.</p>
    : mode === 'login' ? <Button type="button" className="w-full" onClick={openLogin}>Log in to join the waiting list</Button> : <>
      {invalid && <p className="text-xs text-slate-500">{guest ? 'Select a ticket and add your details to continue.' : 'Select a ticket and add complete attendee details to continue.'}</p>}
      {captchaField}
      <Button type="button" data-testid="button-join-waiting-list" className="w-full" onClick={join} disabled={blocked || pending || settingsLoading || settingsError || editorMode}>{pending ? 'Adding to waiting list…' : 'Add me to the waiting list'}</Button>
    </>}
  </div>;
  return <>{renderAsCard ? <Card className="border-slate-200"><CardHeader><CardTitle>Join the waiting list</CardTitle></CardHeader><CardContent>{content}</CardContent></Card> : content}{loginModal}</>;
}

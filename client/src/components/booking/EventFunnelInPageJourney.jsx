import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { useQuery } from '@tanstack/react-query';
import { Clock3, Ticket } from 'lucide-react';
import EventFunnelJourneyFrame from './EventFunnelJourneyFrame';
import EventFunnelCheckoutSlot from './EventFunnelCheckoutSlot';
import EventFunnelMembershipOffer from './EventFunnelMembershipOffer';
import { safeAddonImageUrl } from './addonPresentation.mjs';
import FunnelStepFallback from './FunnelStepFallback';
import FunnelTicketPrice from './FunnelTicketPrice';
import FunnelStepReveal, { useFunnelStepLoading } from './FunnelStepReveal';
import FunnelBookingProgress from './FunnelBookingProgress';
import { readEventFunnelOffer } from '@/hooks/useEventFunnelEntry';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { addonSelection, restoreAddonChoices, sourceAttendeePool } from '@/lib/eventFunnelInPage.mjs';
import { FUNNEL_PRESENTATION_ATTRS, FUNNEL_PRESENTATION_TAGS } from '../../../../shared/eventFunnelPresentation.mjs';
import './EventReservationIntegration.css';

// The full event page, shown inside a further-event step. Loaded on demand:
// the event pages themselves import this journey.
const SimpleEventContent = lazy(() => import('@/pages/EventDetails').then(module => ({ default: module.EventDetailsExperience })));
const ComplexEventContent = lazy(() => import('@/pages/ComplexEventDetail').then(module => ({ default: module.ComplexEventDetailExperience })));

const sanitize = html => DOMPurify.sanitize(html, {
  ALLOWED_TAGS: FUNNEL_PRESENTATION_TAGS, ALLOWED_ATTR: FUNNEL_PRESENTATION_ATTRS,
  ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
});
const attendeeName = attendee => `${attendee.first_name || attendee.firstName || ''} ${attendee.last_name || attendee.lastName || ''}`.trim()
  || attendee.email || 'Attendee';

/**
 * Runs a funnel journey over the source event page. The page never changes:
 * optional steps repaint inside one modal, and checkout appears in place of the
 * Booking Summary. All changes still go through the owned journey commands.
 */
export default function EventFunnelInPageJourney({ sessionId, sourceLabel, onExit }) {
  return <div className="event-funnel-in-page" data-testid="event-funnel-in-page">
    <EventFunnelJourneyFrame sessionId={sessionId} sourceLabel={sourceLabel}
      renderBody={journey => <InPageBody {...journey} onExit={onExit} />} />
  </div>;
}

export function InPageBody({ snapshot, change, pending, refresh, checkoutEligibility, frozen, expired, blocked, canMutateOffer, onExit, requestError, timer, requestLeave, holding }) {
  const billingDrafts = useRef(new Map());
  const [closedNodeId, setClosedNodeId] = useState(null);
  const [checkoutClosed, setCheckoutClosed] = useState(false);
  const [bookingOwner, setBookingOwner] = useState(null);
  const bookingProgress = useCallback((owner, active) => {
    setBookingOwner(previous => active ? owner : previous === owner ? null : previous);
  }, []);
  const dialog = useRef(null);
  const lastSize = useRef(null);
  const [presentedStep, setPresentedStep] = useState(null);
  const atCheckout = snapshot.route.atCheckout;
  const current = snapshot.graph.nodes.find(node => node.id === snapshot.route.currentNodeId);
  const stepNode = !atCheckout && current && ['addon', 'event', 'membership'].includes(current.type) ? current : null;
  const modalOpen = Boolean(stepNode && !frozen && !expired && closedNodeId !== stepNode.id);
  const stepKey = stepNode ? `${snapshot.session.id}:${stepNode.id}:${snapshot.session.revision}` : null;
  const waitingForStep = presentedStep !== stepKey;
  useEffect(() => { if (!modalOpen) setPresentedStep(null); }, [modalOpen]);
  useLayoutEffect(() => {
    if (!modalOpen || waitingForStep || !dialog.current) return undefined;
    const measure = () => {
      const { width, height } = dialog.current.getBoundingClientRect();
      lastSize.current = { width, height };
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dialog.current);
    return () => observer.disconnect();
  }, [modalOpen, waitingForStep, stepKey]);
  const confirmed = snapshot.session.state === 'confirmed';
  // A released reservation (the visitor chose to leave checkout) is finished:
  // returning to the event page starts a fresh registration.
  const released = snapshot.session.state === 'cancelled';
  useEffect(() => { if (released) onExit?.(); }, [released]); // eslint-disable-line react-hooks/exhaustive-deps

  if (atCheckout) {
    return <div className="space-y-3" data-testid="event-funnel-in-page-checkout">
      <div className="event-reservation-notice" role="status">
        <p className="font-medium">{confirmed ? 'Your booking is confirmed.' : 'Checkout in progress'}</p>
        <p className="text-sm text-muted-foreground">{confirmed ? 'Your confirmation details are in the checkout window.'
          : 'Your tickets and extras are listed in the checkout window. Nothing is paid until you confirm.'}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {checkoutClosed && <Button type="button" onClick={() => setCheckoutClosed(false)} data-testid="journey-checkout-reopen">
            {confirmed ? 'View confirmation' : 'Resume checkout'}</Button>}
          {confirmed && <Button type="button" variant="outline" onClick={onExit}>Back to event</Button>}
        </div>
      </div>
      <Dialog open={!checkoutClosed} onOpenChange={open => {
        if (!open && bookingOwner) return;
        if (!open && !requestLeave?.(() => onExit?.())) setCheckoutClosed(true);
      }}>
        <DialogContent className={`flex max-h-[92dvh] w-[calc(100vw-1.5rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0 ${bookingOwner ? '[&>button:last-child]:hidden' : ''}`}
          aria-busy={Boolean(bookingOwner)}
          onEscapeKeyDown={event => { if (bookingOwner) event.preventDefault(); }}
          onInteractOutside={event => event.preventDefault()} data-testid="journey-checkout-dialog">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 bg-white px-6 py-4 pr-14 shadow-sm">
            <DialogHeader className="flex-1 space-y-0.5 text-left">
              <DialogTitle className="text-xl">{confirmed ? 'Booking confirmed' : 'Checkout'}</DialogTitle>
              <DialogDescription className="max-sm:sr-only">{holding && requestLeave
                ? 'Your places are held while you complete checkout.'
                : 'Closing this window keeps your reservation. You can resume from the event page.'}</DialogDescription>
            </DialogHeader>
            {timer && !confirmed && <span className="event-funnel-cart__timer" data-urgent={timer.urgent}
              data-testid="journey-checkout-timer">{timer.label}</span>}
          </div>
          <div className="event-funnel-checkout-modal min-h-0 flex-1 overflow-y-auto bg-slate-100 px-4 py-5 sm:px-6">
            {expired && !confirmed && <div className="event-funnel-expired-banner" role="alert" data-testid="journey-checkout-expired">
              <Clock3 className="h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1 basis-56">
                <h4>Your reservation has ended</h4>
                <p>Your places are no longer held and this checkout can't be completed. Start your registration again to check availability and prices.</p>
              </div>
              <Button type="button" className="w-full bg-red-700 text-white hover:bg-red-800 sm:w-auto" onClick={onExit} data-testid="journey-checkout-restart">Start registration again</Button>
            </div>}
            <EventFunnelCheckoutSlot snapshot={snapshot} change={change} refresh={refresh}
              checkoutEligibility={checkoutEligibility} expired={expired} billingDrafts={billingDrafts}
              onBookingProgressChange={bookingProgress} />
            {confirmed && <Button type="button" variant="outline" className="mt-4" onClick={onExit}>Back to event</Button>}
          </div>
          <FunnelBookingProgress active={Boolean(bookingOwner)} />
        </DialogContent>
      </Dialog>
    </div>;
  }
  return <div className="space-y-3">
    {stepNode && !modalOpen && !frozen && !expired && <Button type="button" className="w-full"
      onClick={() => setClosedNodeId(null)} data-testid="journey-step-reopen">Continue choosing your options</Button>}
    {!stepNode && <div className="event-reservation-notice" role="status">
      <p>Your reservation is waiting for the next step.</p>
      <Button type="button" variant="outline" className="mt-3" onClick={() => refresh()}>Check reservation</Button>
    </div>}
    <Dialog open={modalOpen} onOpenChange={open => {
      if (!open && stepNode && !requestLeave?.(() => onExit?.())) setClosedNodeId(stepNode.id);
    }}>
      <DialogContent ref={dialog} style={waitingForStep && lastSize.current ? {
        boxSizing: 'border-box',
        width: lastSize.current.width, maxWidth: lastSize.current.width,
        height: lastSize.current.height, maxHeight: lastSize.current.height,
      } : undefined} className={stepNode?.type === 'event'
        ? 'max-h-[92dvh] w-[90vw] max-w-[90vw] overflow-y-auto p-0'
        : 'max-h-[90dvh] w-[calc(100vw-1.5rem)] max-w-2xl overflow-y-auto p-0'} data-testid="journey-step-dialog">
        {stepNode && <FunnelStepReveal key={stepKey} eventId={stepNode.type === 'event' ? stepNode.event?.id : null}
          wide={stepNode.type === 'event'} onReady={() => setPresentedStep(stepKey)}>
        {stepNode?.type === 'membership' ? <div className="p-6">
          <DialogHeader className="mb-4">
            <DialogTitle>An offer for your booking</DialogTitle>
            <DialogDescription>{holding && requestLeave ? 'Your places are held while you decide.' : 'Closing this window keeps your reservation unchanged.'}</DialogDescription>
          </DialogHeader>
          <EventFunnelMembershipOffer node={stepNode} offer={snapshot.membershipOffers?.[stepNode.id]}
            guest={!snapshot.session?.member_id} email={snapshot.purchaser?.email || ''}
            change={change} pending={pending || blocked} />
        </div> : stepNode ? <StepOffer key={`${stepNode.id}:${snapshot.session.revision}`} snapshot={snapshot}
          node={stepNode} change={change} disabled={pending || blocked} canMutateOffer={canMutateOffer}
          requestError={requestError} /> : null}
        </FunnelStepReveal>}
      </DialogContent>
    </Dialog>
  </div>;
}

function StepOffer({ snapshot, node, change, disabled, canMutateOffer, requestError }) {
  const offerQuery = useQuery({
    queryKey: ['owned-event-reservation-offer', snapshot.session.id, node.id, snapshot.session.revision],
    queryFn: () => readEventFunnelOffer(snapshot.session.id, node.id),
    retry: false, staleTime: 0,
  });
  const offer = offerQuery.data;
  const sourceAnswers = snapshot.drafts?.[snapshot.graph.entry] || {};
  const pool = useMemo(() => sourceAttendeePool(sourceAnswers), [sourceAnswers]);
  const [choices, setChoices] = useState(null);
  const [failure, setFailure] = useState(null);
  useFunnelStepLoading(offerQuery.isPending || offerQuery.isFetching || Boolean(offer && choices === null));
  useEffect(() => { if (offer && choices === null) setChoices(restoreAddonChoices(pool, offer)); }, [offer, pool, choices]);

  const presentation = ['addon', 'event'].includes(node.type) && node.presentation ? node.presentation : {};
  const fullEvent = node.type === 'event';
  // A further event shows its own page (image included) below the step intro.
  const image = safeAddonImageUrl(presentation.imageUrl);
  const heading = (typeof presentation.heading === 'string' && presentation.heading.trim())
    || (fullEvent ? 'An optional event for your booking' : 'An optional extra for your booking');
  const body = typeof presentation.bodyHtml === 'string' ? presentation.bodyHtml : '';
  const single = offer?.selectionMode === 'single';
  const selected = choices || {};
  const selection = addonSelection(sourceAnswers, pool, selected);
  const failureMessage = requestError?.code ? requestError.message : failure;

  function toggle(ticketId, index, on) {
    setChoices(previous => {
      const base = single ? Object.fromEntries(Object.entries(previous || {}).filter(([id]) => id === ticketId)) : { ...(previous || {}) };
      const list = new Set(base[ticketId] || []);
      if (on) list.add(index); else list.delete(index);
      return { ...base, [ticketId]: [...list] };
    });
  }
  async function submit(command) {
    setFailure(null);
    if (command.type === 'select' && !canMutateOffer()) {
      setFailure('Your reservation cannot be changed right now. Check its status and try again.');
      return;
    }
    try {
      const result = await change(command);
      if (!result) setFailure('We could not save that choice. Your reservation is unchanged.');
    } catch (cause) {
      setFailure(cause?.message || 'We could not save that choice. Your reservation is unchanged.');
    }
  }

  const choicePanel = <>
      {offerQuery.isError ? <div className="event-reservation-notice" role="alert">
        <p>These options could not be loaded. Your reservation has not changed.</p>
        <Button type="button" variant="outline" className="mt-3" onClick={() => offerQuery.refetch()}>Try again</Button>
      </div> : !offer ? <div className="event-reservation-loading" role="status">
        <span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" /><p>Loading options…</p>
      </div> : <fieldset disabled={disabled} className="space-y-3" aria-label="Options">
        {offer.tickets.length === 0 && <p className="text-sm text-muted-foreground">No options are available to you at this step. You can skip it.</p>}
        {offer.tickets.map(ticket => {
          const id = String(ticket.id);
          const chosen = selected[id] || [];
          const remaining = Number.isFinite(ticket.remaining) ? ticket.remaining : null;
          const soldOut = ticket.is_sold_out === true;
          return <div key={id} className={`rounded-lg border-2 p-4 ${chosen.length ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}
            data-testid={`journey-step-ticket-${id}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <Ticket className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
                <div>
                  <p className="font-medium">{ticket.name}</p>
                  {ticket.description && <p className="text-sm text-slate-600">{ticket.description}</p>}
                </div>
              </div>
              <FunnelTicketPrice ticket={ticket} soldOut={soldOut} />
            </div>
            {!soldOut && pool.length > 0 && <div className="mt-3 space-y-2">
              {pool.length > 1 && <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Add for</p>}
              {pool.map((attendee, index) => {
                const checked = chosen.includes(index);
                const full = !checked && remaining !== null && chosen.length >= remaining;
                const inputId = `step-${node.id}-${id}-${index}`;
                return <div key={inputId} className="flex items-center gap-2">
                  <Checkbox id={inputId} checked={checked} disabled={full}
                    onCheckedChange={value => toggle(id, index, value === true)} />
                  <label htmlFor={inputId} className="text-sm">{pool.length > 1 ? attendeeName(attendee) : `Add ${ticket.name}`}</label>
                </div>;
              })}
            </div>}
          </div>;
        })}
        {pool.length === 0 && <p role="alert" className="text-sm text-amber-700">Your attendee details could not be found for this reservation. Skip this step or check your reservation.</p>}
      </fieldset>}

      {failureMessage && <p role="alert" className="text-sm text-red-700">{failureMessage}</p>}
      <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" disabled={disabled} onClick={() => submit({ type: 'skip', nodeId: node.id })}
          data-testid="journey-step-skip">Skip</Button>
        <Button type="button" disabled={disabled || !offer || selection.tickets.length === 0}
          onClick={() => submit({ type: 'select', nodeId: node.id, tickets: selection.tickets, answers: selection.answers })}
          data-testid="journey-step-continue">Continue</Button>
      </div>
      <p className="text-xs text-muted-foreground">No booking or payment is made until checkout.</p>
  </>;
  const intro = <>
    {image && <img src={image} alt="" className="h-48 w-full rounded-t-lg object-cover sm:h-56" data-testid="journey-step-banner" />}
    <div className={fullEvent ? 'space-y-3 px-6 pt-6' : 'space-y-4 px-6 pt-6'}>
      <DialogHeader>
        <DialogTitle className="text-xl">{heading}</DialogTitle>
        <DialogDescription className="sr-only">Choose whether to add this to your booking.</DialogDescription>
      </DialogHeader>
      {body && <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: sanitize(body) }} />}
    </div>
  </>;

  if (fullEvent) {
    const EventContent = node.event?.kind === 'complex' ? ComplexEventContent : SimpleEventContent;
    const panel = <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm" data-testid="journey-step-choices">
      <h3 className="text-lg font-semibold">Add this event</h3>
      {choicePanel}
    </div>;
    return <article data-testid="journey-step-offer" data-node-type={node.type}>
      {intro}
      <div className="mt-4 border-t bg-slate-50 p-4 sm:p-6" data-testid="journey-step-event">
        <Suspense fallback={<FunnelStepFallback loading panel={panel} />}>
          <EventContent eventId={node.event.id} funnelStepPanel={panel} />
        </Suspense>
      </div>
    </article>;
  }

  return <article data-testid="journey-step-offer" data-node-type={node.type}>
    {intro}
    <div className="space-y-4 px-6 pb-6 pt-4">
      {choicePanel}
    </div>
  </article>;
}

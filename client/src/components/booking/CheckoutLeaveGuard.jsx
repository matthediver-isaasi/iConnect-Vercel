import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { funnelLeaveHook, funnelLeaveHookVersion, funnelPaymentStarted, leavingDestination, releaseFunnelReservation,
  subscribeFunnelLeaveHooks } from '@/lib/eventFunnelLeaveGuard.mjs';

/**
 * While places are held (and payment has not started), leaving the page warns
 * that the reservation will be released, and confirming releases it at once.
 * - Links on the site and the browser Back button: our own warning.
 * - Closing the tab, refreshing or typing an address: browsers only allow
 *   their own generic prompt; the timed hold then releases the places.
 * <BrowserRouter> is not a data router, so blocking is done by hand: a click
 * listener for links and one history entry on top of the page for Back.
 */
export default function CheckoutLeaveGuard({ sessionId, active, controlRef }) {
  const navigate = useNavigate();
  const [pendingLeave, setPendingLeave] = useState(null);
  const [releasing, setReleasing] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const leavingRef = useRef(false);
  const sentinelRef = useRef(null);
  useSyncExternalStore(subscribeFunnelLeaveHooks, funnelLeaveHookVersion);
  // Also armed while an unpaid card order waits for card details: leaving
  // cancels that attempt before releasing the places.
  const cardAwaiting = Boolean(funnelLeaveHook(sessionId));
  const armed = Boolean((active || cardAwaiting) && sessionId) && !funnelPaymentStarted(sessionId);

  // Closing the checkout or an offer window (X or Escape) is also leaving.
  // Returns false when nothing is held, so the caller closes as before.
  useEffect(() => {
    if (!controlRef) return undefined;
    controlRef.current = after => {
      if (!armed || leavingRef.current || funnelPaymentStarted(sessionId)) return false;
      setPendingLeave({ close: true, after });
      return true;
    };
    return () => { controlRef.current = null; };
  }, [controlRef, armed, sessionId]);

  useEffect(() => {
    if (!armed) return undefined;
    const onClick = event => {
      if (leavingRef.current || funnelPaymentStarted(sessionId)) return;
      const destination = leavingDestination(event, window.location);
      if (!destination) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingLeave(destination);
    };
    const onBeforeUnload = event => {
      if (leavingRef.current || funnelPaymentStarted(sessionId)) return undefined;
      event.preventDefault();
      event.returnValue = '';
      return '';
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [armed, sessionId]);

  // Browser Back: keep one extra entry for this page so Back lands here and
  // opens the warning instead of leaving. Router state is kept on the entry.
  useEffect(() => {
    if (!armed) return undefined;
    const key = `${sessionId}:${Math.random().toString(36).slice(2)}`;
    const href = window.location.href;
    const arm = () => {
      window.history.pushState({ ...(window.history.state || {}), funnelLeaveSentinel: key }, '');
      sentinelRef.current = key;
    };
    arm();
    const onPopState = () => {
      if (leavingRef.current || sentinelRef.current !== key) return;
      // In-page anchors (#terms) also fire popstate; only a Back onto this
      // page's own entry counts as leaving.
      if (window.history.state?.funnelLeaveSentinel === key || window.location.href !== href) return;
      sentinelRef.current = null;
      if (funnelPaymentStarted(sessionId)) return;
      setPendingLeave({ back: true, rearm: arm });
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      // Guard no longer needed while still on this page: drop the extra entry.
      if (!leavingRef.current && window.history.state?.funnelLeaveSentinel === key) window.history.back();
      sentinelRef.current = null;
    };
  }, [armed, sessionId]);

  const stay = () => {
    if (releasing) return;
    pendingLeave?.rearm?.();
    setPendingLeave(null);
    setLeaveError('');
  };
  const leave = async () => {
    const destination = pendingLeave;
    if (!destination || releasing) return;
    leavingRef.current = true;
    setReleasing(true);
    setLeaveError('');
    const cancelCard = funnelLeaveHook(sessionId);
    if (cancelCard) {
      // Payment form open: cancel the unpaid card attempt before releasing.
      const cancelled = await cancelCard().catch(() => ({ ok: false }));
      if (!cancelled?.ok) {
        leavingRef.current = false;
        setReleasing(false);
        if (cancelled?.confirmed) { setPendingLeave(null); return; }
        setLeaveError('We could not cancel the card payment, so your tickets are still reserved. Stay in checkout and try again.');
        return;
      }
    }
    await releaseFunnelReservation(sessionId);
    setPendingLeave(null);
    setReleasing(false);
    if (destination.close) {
      // Still on this page: let the Back guard tidy its extra history entry.
      leavingRef.current = false;
      destination.after?.();
    } else if (destination.back) window.history.back();
    else if (destination.internal) navigate(destination.path, { replace: Boolean(sentinelRef.current) });
    else window.location.assign(destination.href);
  };

  return <Dialog open={Boolean(pendingLeave)} onOpenChange={open => { if (!open) stay(); }}>
    <DialogContent className="max-w-md" data-testid="checkout-leave-dialog">
      <DialogHeader>
        <DialogTitle>Leave checkout?</DialogTitle>
        <DialogDescription>
          If you leave now, your reserved tickets will be released and other people will be able to book them.
        </DialogDescription>
      </DialogHeader>
      <p className="text-sm text-slate-600">
        If you only want to drop one item, stay here and use <strong>Remove</strong> next to it in your basket,
        or <strong>Skip</strong> an optional extra you don't want.
      </p>
      {cardAwaiting && <p className="text-sm text-slate-600" data-testid="checkout-leave-card">
        You have not been charged. Leaving cancels the card payment you started.</p>}
      {leaveError && <p className="text-sm font-medium text-red-700" role="alert" data-testid="checkout-leave-error">{leaveError}</p>}
      <DialogFooter className="gap-2 sm:gap-0">
        <Button type="button" variant="outline" onClick={leave} disabled={releasing} data-testid="checkout-leave-confirm">
          {releasing ? 'Releasing…' : 'Leave and release my tickets'}
        </Button>
        <Button type="button" onClick={stay} disabled={releasing} data-testid="checkout-leave-stay">Stay in checkout</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

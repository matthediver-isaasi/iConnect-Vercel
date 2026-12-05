import React, { useEffect, useRef } from 'react';
import './FunnelStepReveal.css';

export default function FunnelBookingProgress({ active, local = false }) {
  const status = useRef(null);
  useEffect(() => { if (active) status.current?.focus({ preventScroll: true }); }, [active]);
  if (!active) return null;
  return <div className="funnel-booking-progress" data-local={local || undefined} data-testid="funnel-booking-progress">
    <div className="funnel-booking-progress__message" role="status" aria-live="polite" aria-atomic="true"
      tabIndex={-1} ref={status}>
      <span className="funnel-progress-spinner" aria-hidden="true" />
      <h4>Booking your places…</h4>
      <p>Please keep this window open. Do not submit or pay again.</p>
      <p>Follow your bank’s security check if prompted.</p>
    </div>
  </div>;
}

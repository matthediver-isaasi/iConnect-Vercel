import React from 'react';
import { useFunnelStepLoading } from './FunnelStepReveal';

/**
 * Funnel step view while the offered event's page content is loading or
 * unavailable. The step's choices stay usable either way, so a visitor can
 * still add or skip the event.
 */
export default function FunnelStepFallback({ loading, panel }) {
  useFunnelStepLoading(loading);
  return <div className="grid gap-8 lg:grid-cols-3" data-testid="funnel-step-event-fallback">
    <div className="lg:col-span-2">
      {loading
        ? <div className="animate-pulse rounded-xl bg-white p-8 text-slate-600" role="status">Loading event details…</div>
        : <div className="rounded-xl border border-slate-200 bg-white p-6 text-slate-600">
          The full event details can't be shown here right now. You can still choose your options.
        </div>}
    </div>
    <div className="space-y-6">{panel}</div>
  </div>;
}

import { withoutProviderName } from "@shared/emailProviderWording.js";
import { useState } from 'react';
import { Clock, Loader2, RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import CampaignDeliverySummary from './communications/CampaignDeliverySummary';
import useCampaignTimings from './useCampaignTimings';
import { formatCampaignTimestamp, formatCampaignDuration } from './campaignTimingDisplay.mjs';

function TimestampRow({ label, value, missing, timeZone }) {
  const formatted = formatCampaignTimestamp(value, timeZone);
  return <div className="grid gap-1 border-b border-border/60 py-2.5 last:border-0 sm:grid-cols-[1fr_1.2fr] sm:gap-4">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="font-medium sm:text-right">
      {formatted ? <time dateTime={value}>{formatted}</time> : <span className="font-normal text-muted-foreground">{missing || 'Not recorded'}</span>}
    </dd>
  </div>;
}

export default function CampaignTimingDialog({ campaign, open, onOpenChange, onInspect }) {
  const { data, isPending, isFetching, error, refetch } = useCampaignTimings(campaign?.id, open);
  const queryClient = useQueryClient();
  const [reconciling, setReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState(null);
  const [reconcileError, setReconcileError] = useState(null);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [retryResult, setRetryResult] = useState(null);
  const [retryError, setRetryError] = useState(null);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const current = { ...campaign, ...data?.campaign };
  const timings = data?.timings;
  const ongoing = ['preparing', 'sending', 'paused', 'scheduled', 'draft'].includes(current?.status);
  const hasStalledProcessing = (current?.delivery_summary?.processing || 0) > 0
    && (Boolean(current?.delivery_summary?.reconciliationAlert) || ['sent', 'failed', 'cancelled', 'paused'].includes(current?.status));
  const failedCount = current?.delivery_summary?.failed || 0;
  const canRetryFailed = failedCount > 0
    && !current?.archived_at
    && ['sent', 'failed', 'sending', 'paused'].includes(current?.status);

  const runRetryFailed = async () => {
    if (!campaign?.id || retryingFailed) return;
    setRetryingFailed(true);
    setRetryError(null);
    setRetryResult(null);
    try {
      const response = await fetch(`/api/email-campaigns/${campaign.id}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry_failed' }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.success === false) {
        throw new Error(body.error || `Retry failed (${response.status})`);
      }
      setRetryResult(body);
      await refetch();
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
    } catch (err) {
      setRetryError(err?.message || 'Unable to retry failed recipients');
    } finally {
      setRetryingFailed(false);
    }
  };

  const runReconcile = async (options = {}) => {
    if (!campaign?.id || reconciling) return;
    setReconciling(true);
    setReconcileError(null);
    try {
      const response = await fetch(`/api/email-campaigns/${campaign.id}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reconcile', ...options }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.success === false) {
        throw new Error(body.error || `Reconciliation failed (${response.status})`);
      }
      setReconcileResult(body);
      await refetch();
      queryClient.invalidateQueries({ queryKey: ['email-campaigns'] });
    } catch (err) {
      setReconcileError(err?.message || 'Reconciliation failed');
    } finally {
      setReconciling(false);
    }
  };

  const inspect = () => {
    onOpenChange(false);
    onInspect(current);
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[88dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto" data-testid="campaign-timing-dialog">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><Clock aria-hidden="true" className="h-4 w-4 text-muted-foreground" />Campaign timings &amp; status</DialogTitle>
        <DialogDescription className="break-words">{campaign?.name} · All times in {timeZone}</DialogDescription>
      </DialogHeader>

      <section className="rounded-lg border bg-muted/30 p-4 text-sm" aria-label="Campaign status details">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Status details</h3>
        <p className="mb-2 capitalize">{current?.status || 'Unknown status'}{current?.is_test_mode ? ' · Test campaign' : ''}</p>
        <CampaignDeliverySummary summary={current?.delivery_summary} onInspect={inspect} />
        {hasStalledProcessing && (
          <div className="mt-3 space-y-2 rounded-md border border-amber-200 bg-amber-50/70 p-3 text-xs" data-testid="campaign-reconcile-panel">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 bg-white text-xs"
                disabled={reconciling}
                onClick={() => runReconcile()}
                data-testid="button-reconcile-mailgun"
              >
                {reconciling ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
                Check delivery records
              </Button>
              {reconcileResult && (reconcileResult.verifiedUnacceptedCount ?? 0) > 0 && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    className="h-7 text-xs"
                    disabled={reconciling}
                    onClick={() => runReconcile({ requeueUnaccepted: true })}
                    data-testid="button-requeue-unaccepted"
                  >
                    Re-queue {reconcileResult.verifiedUnacceptedCount} unsent recipient{reconcileResult.verifiedUnacceptedCount === 1 ? '' : 's'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs text-muted-foreground hover:text-destructive"
                    disabled={reconciling}
                    onClick={() => runReconcile({ markUnacceptedFailed: true })}
                    data-testid="button-mark-unaccepted-failed"
                  >
                    Don&apos;t resend — mark as failed &amp; finish
                  </Button>
                </>
              )}
            </div>
            {reconcileError && (
              <p role="alert" className="text-destructive" data-testid="text-reconcile-error">{reconcileError}</p>
            )}
            {reconcileResult && (
              <p className="text-amber-950" data-testid="text-reconcile-summary">
                {reconcileResult.requeued > 0
                  ? `Re-queued ${reconcileResult.requeued} unsent recipient${reconcileResult.requeued === 1 ? '' : 's'} — delivery will resume automatically.`
                  : reconcileResult.markedFailed > 0
                    ? `Marked ${reconcileResult.markedFailed} unsent recipient${reconcileResult.markedFailed === 1 ? '' : 's'} as failed.`
                    : `Delivery check complete: ${reconcileResult.mailgunConfirmed} confirmed sent, ${reconcileResult.verifiedUnacceptedCount ?? reconcileResult.remainingProcessing} confirmed never sent${reconcileResult.remainingUnchecked > 0 ? ` (${reconcileResult.remainingUnchecked} still to check — click Check delivery records again)` : ''}.`}
              </p>
            )}
          </div>
        )}
        {(canRetryFailed || retryResult || retryError) && (
          <div className="mt-3 space-y-2 rounded-md border border-border bg-background/80 p-3 text-xs" data-testid="campaign-retry-failed-panel">
            {canRetryFailed && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground">
                  Re-queue only failed recipients with no recorded send; already-sent recipients will not be emailed again.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 shrink-0 text-xs"
                  disabled={retryingFailed || reconciling}
                  onClick={runRetryFailed}
                  data-testid="button-retry-failed-recipients"
                >
                  {retryingFailed ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
                  Retry {failedCount} failed recipient{failedCount === 1 ? '' : 's'}
                </Button>
              </div>
            )}
            {retryError && (
              <p role="alert" className="text-destructive" data-testid="text-retry-failed-error">{retryError}</p>
            )}
            {retryResult && (
              <p className="text-foreground" data-testid="text-retry-failed-summary">
                {retryResult.requeued > 0
                  ? `Re-queued ${retryResult.requeued} failed recipient${retryResult.requeued === 1 ? '' : 's'} — delivery will resume automatically.`
                  : 'No eligible unsent failed recipients found to retry.'}
              </p>
            )}
          </div>
        )}
        {!current?.delivery_summary && ['sending', 'paused', 'sent', 'failed', 'cancelled'].includes(current?.status) && (
          <p className="text-xs text-muted-foreground">Delivery breakdown unavailable. Open statistics to refresh.</p>
        )}
        {current?.preparation?.phase === 'failed' && current?.status === 'failed' && (
          <p className="mt-2 break-words text-xs text-destructive" data-testid={`text-preparation-error-${campaign?.id}`}>
            Audience preparation failed: {current.preparation.last_error || 'No further details available.'}
            {current.preparation.last_error === 'No recipients found for this campaign' && (
              <> This older preparation did not retain exclusion counts. Review a fresh campaign recipient preview; a failed preparation cannot be resumed. If appropriate, duplicate it as a new draft without overriding consent.</>
            )}
          </p>
        )}
        {current?.status === 'scheduled' && current?.scheduled_at && <p className="mt-2 text-xs text-muted-foreground">Scheduled: {formatCampaignTimestamp(current.scheduled_at, timeZone) || 'Not recorded'}</p>}
        {current?.status === 'sent' && current?.sent_at && <p className="mt-2 text-xs text-muted-foreground">Recorded campaign start: {formatCampaignTimestamp(current.sent_at, timeZone) || 'Not recorded'}. This is not a provider acceptance timestamp.</p>}
      </section>

      {isPending && !error && <div role="status" aria-label="Loading campaign timings" className="space-y-3 py-2">
        <span className="sr-only">Loading campaign timings</span>
        {[0, 1, 2, 3].map(row => <div key={row} className="h-8 rounded bg-muted motion-safe:animate-pulse" />)}
      </div>}
      {error && <div role="alert" className="rounded-lg border border-destructive/30 p-4 text-sm">
        <p className="font-medium">Timings could not be loaded</p>
        <p className="mt-1 text-muted-foreground">{withoutProviderName(error.message)}</p>
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => refetch()} disabled={isFetching}>Try again</Button>
      </div>}
      {timings && !error && <section aria-label="Recorded campaign timings" className="space-y-4 text-sm">
        <dl>
          <TimestampRow label="Scheduled" value={timings.scheduled_at} missing="Not scheduled" timeZone={timeZone} />
          <TimestampRow label="Campaign start" value={timings.started_at} missing={current?.status === 'draft' ? 'Not started' : 'Not recorded'} timeZone={timeZone} />
          <TimestampRow label="Preparation started" value={timings.preparation_started_at} timeZone={timeZone} />
          <TimestampRow label="Preparation completed" value={timings.preparation_completed_at} missing={current?.status === 'preparing' ? 'Not finished' : 'Not recorded'} timeZone={timeZone} />
          <TimestampRow label="First recorded successful send" value={timings.first_recipient_sent_at} timeZone={timeZone} />
          <TimestampRow label="Last recorded successful send" value={timings.last_recipient_sent_at} timeZone={timeZone} />
          <TimestampRow label="Campaign finish" value={ongoing ? null : timings.completed_at} missing={ongoing ? 'Not finished' : 'Not recorded'} timeZone={timeZone} />
        </dl>
        <dl className="grid gap-3 rounded-lg border bg-muted/30 p-4 sm:grid-cols-3">
          {[
            ['Preparation duration', timings.preparation_duration_ms],
            ['Send duration', timings.send_duration_ms],
            ['Overall duration', timings.overall_duration_ms],
          ].map(([label, duration]) => <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-medium tabular-nums">{formatCampaignDuration(duration)}</dd>
          </div>)}
        </dl>
        <div className="space-y-2 text-xs leading-relaxed text-muted-foreground">
          <p>Successful-send timestamps are application-recorded recipient sent_at values, not independently verified acceptance or delivery times. The last recorded email is not the campaign finish.</p>
          <p>Send duration and overall duration both measure the first to the last recorded successful send, including any gaps between them. Preparation and time after the last successful send are excluded, even if the campaign is paused or cancelled.</p>
          {timings.notes?.map((note, index) => <p key={index}>{note}</p>)}
          {['sending', 'preparing'].includes(current?.status) && <p role="status">Refreshes every 5 seconds while this dialog is open.</p>}
        </div>
      </section>}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={inspect}>Open statistics</Button>
        <Button type="button" onClick={() => onOpenChange(false)}>Close</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

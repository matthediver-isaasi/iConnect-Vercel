import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Loader2, AlertTriangle } from 'lucide-react';

const KINDS = {
  platform_subscription: 'Subscriptions this organisation pays you',
  card_checkout: 'Unfinished card checkouts',
  card_subscription: 'Card payment plans',
  dd_mandate: 'Direct Debit mandates',
  dd_subscription: 'Direct Debit subscriptions',
};

async function call(body) {
  const response = await fetch('/api/platform/tenants/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The request failed');
  return data;
}

/** Review, lock, stop payments, then delete. See api/_routes/platform/tenants/delete.js. */
export default function TenantDeleteDialog({ tenant, onClose, onDeleted }) {
  const [position, setPosition] = useState(null);
  const [confirmSlug, setConfirmSlug] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [failures, setFailures] = useState([]);
  const [result, setResult] = useState(null);

  useEffect(() => {
    call({ action: 'review', tenantId: tenant.id }).then(setPosition).catch((e) => setError(e.message));
  }, [tenant.id]);

  const run = async (label, work) => {
    setBusy(label);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };
  const act = (action) => call({ action, tenantId: tenant.id, confirmSlug: tenant.slug });

  const lock = () => run('lock', async () => setPosition(await act('lock')));
  const unlock = () => run('unlock', async () => { await act('unlock'); onClose(); });
  const cancelPayments = () => run('cancel', async () => {
    setFailures([]);
    // The server works in batches; stop as soon as a batch makes no progress.
    for (;;) {
      const next = await act('cancel_payments');
      setFailures(next.failures);
      const latest = await call({ action: 'review', tenantId: tenant.id });
      setPosition(latest);
      if (!latest.payments.remaining || !next.cancelled) break;
    }
  });
  const remove = () => run('delete', async () => { setResult(await act('delete')); onDeleted(); });

  const remaining = position?.payments.remaining ?? 0;
  const spinner = (label) => busy === label && <Loader2 className="w-4 h-4 mr-2 animate-spin" />;

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="w-5 h-5" />
            {result ? 'Tenant deleted' : 'Delete Tenant Workspace'}
          </DialogTitle>
          <DialogDescription>
            {result
              ? `${result.tenant.name} and its records have been deleted.`
              : `Delete ${tenant.name} and all its data. Nothing is deleted until you press Delete Permanently at the end.`}
          </DialogDescription>
        </DialogHeader>

        {!position && !error && <Loader2 className="mx-auto w-6 h-6 animate-spin" />}

        {position && !result && !position.locked && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Step 1: lock the organisation. This deletes nothing. It signs everyone out and blocks sign-in while you check payments. If you change your mind before deleting, you can unlock it.
            </p>
            <Label htmlFor="confirm-slug">
              Type <code className="bg-muted px-1 rounded">{tenant.slug}</code> to confirm
            </Label>
            <Input id="confirm-slug" value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value)} data-testid="input-confirm-slug" />
          </div>
        )}

        {position && !result && position.locked && (
          <div className="space-y-3 text-sm">
            <p data-testid="text-delete-locked">Locked, not yet deleted. Everyone is signed out.</p>
            {remaining ? (
              <>
                <p className="font-medium">Payments to cancel:</p>
                <ul className="list-disc ml-5" data-testid="list-delete-payments">
                  {Object.entries(position.payments.counts).map(([kind, count]) => (
                    <li key={kind}>{KINDS[kind] || kind}: {count}</li>
                  ))}
                </ul>
                <p className="text-muted-foreground">
                  A payment already sent to the bank may still be collected.
                </p>
                <label className="flex items-start gap-2">
                  <Checkbox checked={agreed} onCheckedChange={(value) => setAgreed(value === true)} data-testid="checkbox-cancel-payments" />
                  <span>I understand cancelled payments cannot be restored.</span>
                </label>
              </>
            ) : (
              <p data-testid="text-delete-no-payments">No payments left to cancel.</p>
            )}
          </div>
        )}

        {failures.length > 0 && (
          <Alert variant="destructive">
            <AlertDescription data-testid="text-delete-failures">
              <p>{failures.length} could not be confirmed as cancelled. Sort these out with the payment provider, then try again.</p>
              <ul className="list-disc ml-5 max-h-32 overflow-auto">
                {failures.map((f) => <li key={f.id}>{KINDS[f.kind] || f.kind} {f.id}: {f.error}</li>)}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {result?.errors.length > 0 && (
          <Alert variant="destructive">
            <AlertDescription>
              <p>The records were deleted, but this cleanup failed:</p>
              <ul className="list-disc ml-5">
                {result.errors.map((e, i) => <li key={i}>{e.table}: {e.error}</li>)}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {result && <pre className="text-xs bg-muted p-3 rounded max-h-48 overflow-auto">{JSON.stringify(result.deleted, null, 2)}</pre>}

        {error && <Alert variant="destructive"><AlertDescription data-testid="text-delete-error">{error}</AlertDescription></Alert>}

        <DialogFooter className="gap-2">
          {result && <Button onClick={onClose} data-testid="button-close-results">Close</Button>}
          {!result && !position?.locked && (
            <>
              <Button variant="outline" onClick={onClose} data-testid="button-cancel-delete">Cancel</Button>
              <Button variant="destructive" onClick={lock} disabled={!position || !!busy || confirmSlug !== tenant.slug} data-testid="button-lock-tenant">
                {spinner('lock')}Lock and review
              </Button>
            </>
          )}
          {!result && position?.locked && (
            <>
              <Button variant="outline" onClick={unlock} disabled={!!busy} data-testid="button-unlock-tenant">
                {spinner('unlock')}Unlock and keep
              </Button>
              {remaining > 0 ? (
                <Button variant="destructive" onClick={cancelPayments} disabled={!agreed || !!busy} data-testid="button-cancel-payments">
                  {spinner('cancel')}Cancel {remaining} payments
                </Button>
              ) : (
                <Button variant="destructive" onClick={remove} disabled={!!busy} data-testid="button-final-delete">
                  {spinner('delete')}Delete Permanently
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

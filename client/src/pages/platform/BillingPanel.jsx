import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const LEVELS = ['starter', 'growth', 'enterprise'];
const STATES = { trial: 'On trial', active: 'Subscribed', grace: 'Payment failed', paused: 'Paused' };
const selectClass = 'block h-9 w-full rounded-md border border-input bg-background px-2 text-sm';

function Field({ id, label, ...props }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} data-testid={`input-${id}`} {...props} />
    </div>
  );
}

function Settings({ billing, plans, onSave, saving }) {
  const [draft, setDraft] = useState(null);
  useEffect(() => {
    const s = billing.settings;
    setDraft({
      enabled: s.enabled,
      currency: s.currency,
      annualDiscount: String(s.annual_discount_percent),
      trialDays: String(s.trial_days),
      trialPlan: s.trial_plan_code,
      graceDays: String(s.grace_days),
      automaticTax: s.automatic_tax,
      trialEmails: String(s.trial_email_limit ?? ''),
      trialStorage: String(s.trial_storage_mb ?? ''),
      prices: Object.fromEntries(LEVELS.map((code) => [code, billing.prices[code] ? String(billing.prices[code] / 100) : ''])),
    });
  }, [billing]);
  if (!draft) return null;
  const name = (code) => plans.find((p) => p.code === code)?.name || code;
  const set = (values) => setDraft({ ...draft, ...values });
  const limitsInstalled = billing.settings.trial_email_limit !== undefined;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="space-y-1">
          <Label htmlFor="billing-currency">Currency</Label>
          <select id="billing-currency" className={selectClass} value={draft.currency} onChange={(e) => set({ currency: e.target.value })}>
            <option value="gbp">GBP</option><option value="eur">EUR</option><option value="usd">USD</option>
          </select>
        </div>
        {LEVELS.map((code) => (
          <Field key={code} id={`price-${code}`} label={`${name(code)} per month`} type="number" min="1" step="0.01"
            value={draft.prices[code]} onChange={(e) => set({ prices: { ...draft.prices, [code]: e.target.value } })} />
        ))}
        <Field id="annual-discount" label="Annual discount (%)" type="number" min="0" max="90"
          value={draft.annualDiscount} onChange={(e) => set({ annualDiscount: e.target.value })} />
        <Field id="trial-days" label="Trial length (days)" type="number" min="1" max="365"
          value={draft.trialDays} onChange={(e) => set({ trialDays: e.target.value })} />
        <div className="space-y-1">
          <Label htmlFor="trial-level">Trial level</Label>
          <select id="trial-level" className={selectClass} value={draft.trialPlan} onChange={(e) => set({ trialPlan: e.target.value })}>
            {LEVELS.map((code) => <option key={code} value={code}>{name(code)}</option>)}
          </select>
        </div>
        <Field id="grace-days" label="Days to fix a failed payment" type="number" min="0" max="90"
          value={draft.graceDays} onChange={(e) => set({ graceDays: e.target.value })} />
        {limitsInstalled && (
          <>
            <Field id="trial-emails" label="Emails per trial" type="number" min="0"
              value={draft.trialEmails} onChange={(e) => set({ trialEmails: e.target.value })} />
            <Field id="trial-storage" label="Trial storage (MB)" type="number" min="0"
              value={draft.trialStorage} onChange={(e) => set({ trialStorage: e.target.value })} />
          </>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {limitsInstalled
          ? 'Email and storage limits apply until an organisation’s first payment is taken.'
          : 'Trial email and storage limits need their database update before billing can be turned on.'}
      </p>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={draft.automaticTax} onCheckedChange={(v) => set({ automaticTax: v === true })} />
        Add tax on top using Stripe Tax (it must be set up in Stripe)
      </label>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox data-testid="checkbox-billing-enabled" checked={draft.enabled} onCheckedChange={(v) => set({ enabled: v === true })} />
        Billing is on: new signups get a trial, and billed organisations are held to their level
      </label>
      {!billing.stripeReady && <p className="text-sm text-destructive">Stripe keys are not set up, so billing cannot be turned on yet.</p>}
      <Button data-testid="button-save-billing" disabled={saving} onClick={() => onSave({
        action: 'save_billing',
        enabled: draft.enabled,
        currency: draft.currency,
        annualDiscount: Number(draft.annualDiscount),
        trialDays: Number(draft.trialDays),
        trialPlan: draft.trialPlan,
        graceDays: Number(draft.graceDays),
        automaticTax: draft.automaticTax,
        trialEmailLimit: Number(draft.trialEmails),
        trialStorageMb: Number(draft.trialStorage),
        prices: Object.fromEntries(LEVELS.map((code) => [code, Math.round(Number(draft.prices[code]) * 100)])),
      })}>
        Save billing settings
      </Button>
    </div>
  );
}

function Trial({ tenant, onSave, saving }) {
  const [days, setDays] = useState('14');
  const state = tenant.billing?.state;
  const ends = tenant.billing?.trialEndsAt;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
      <span>
        <strong>{tenant.name}</strong>{' '}
        <Badge variant={state === 'paused' ? 'destructive' : 'secondary'}>{STATES[state] || 'Not billed'}</Badge>
        {ends && <span className="text-muted-foreground"> trial end: {new Date(ends).toLocaleDateString('en-GB')}</span>}
        {tenant.billing?.trialEmailsSent != null && (
          <span className="text-muted-foreground">, trial emails used: {tenant.billing.trialEmailsSent}</span>
        )}
      </span>
      {!['active', 'grace'].includes(state) && (
        <span className="flex items-center gap-2">
          <Input aria-label={`Days to add for ${tenant.name}`} className="w-20" type="number" min="1" max="365"
            value={days} onChange={(e) => setDays(e.target.value)} />
          <Button size="sm" variant="outline" disabled={saving} data-testid={`button-extend-${tenant.id}`}
            onClick={() => onSave({ action: 'extend_trial', tenantId: tenant.id, days: Number(days) })}>
            {tenant.billing ? 'Extend trial' : 'Start trial'}
          </Button>
        </span>
      )}
    </div>
  );
}

/** Prices, trial rules and each organisation's trial. */
export default function BillingPanel({ billing, plans, tenants, onSave, saving }) {
  const billable = tenants.filter((t) => t.plan_code !== 'unlimited');
  return (
    <Card data-testid="card-billing">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Billing and trials
          <Badge variant="secondary">{billing.settings?.enabled ? 'On' : 'Off'}</Badge>
        </CardTitle>
        <CardDescription>
          Prices are before tax. A new price applies to new subscriptions; people already paying keep theirs.
          Organisations on full access are never charged.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!billing.installed
          ? <p className="text-sm text-muted-foreground">Billing is unavailable until its database update is installed.</p>
          : <Settings billing={billing} plans={plans} onSave={onSave} saving={saving} />}
        {billing.settings?.enabled && billable.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-medium">Trials</h3>
            {billable.map((tenant) => <Trial key={tenant.id} tenant={tenant} onSave={onSave} saving={saving} />)}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

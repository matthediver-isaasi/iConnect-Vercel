import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import BillingPanel from './BillingPanel';
import LaunchPartnershipPanel from './LaunchPartnershipPanel';
import BespokePanel from './BespokePanel';
import { useToast } from '@/components/ui/use-toast';
import { Loader2 } from 'lucide-react';
import {
  LIMIT_KEYS, SELECTABLE_FEATURES, assessLoss, computeEffectiveAccess, describeDependencyProblem,
  diffAccess, featureName, unmetDependencies, withDependencies,
} from '@shared/packageAccess.js';

const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const limitText = (value) => (value === null || value === undefined ? 'Unlimited' : Number(value).toLocaleString());
const toInput = (value) => (value === null || value === undefined ? '' : String(value));
const fromInput = (value) => (value.trim() === '' ? null : Number(value));

function ChangeList({ diff }) {
  if (!diff.gained.length && !diff.lost.length && !diff.limitChanges.length) {
    return <span className="text-muted-foreground">No change to what they have</span>;
  }
  return (
    <ul className="space-y-1">
      {diff.gained.length > 0 && <li><strong>Gains:</strong> {diff.gained.map(featureName).join(', ')}</li>}
      {diff.lost.length > 0 && <li className="text-destructive"><strong>Loses:</strong> {diff.lost.map(featureName).join(', ')}</li>}
      {diff.limitChanges.map((change) => (
        <li key={change.key}>{change.label}: {limitText(change.from)} → {limitText(change.to)}</li>
      ))}
    </ul>
  );
}

function PackageEditor({ plan, tenants, onSave, saving }) {
  const [draft, setDraft] = useState(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    setDraft({
      name: plan.name,
      description: plan.description || '',
      features: plan.features || [],
      limits: Object.fromEntries(LIMIT_KEYS.map(({ key }) => [key, toInput(plan.quotas?.[key])])),
    });
    setConfirming(false);
  }, [plan]);

  if (!draft) return null;
  const locked = plan.is_full_access;
  const onPlan = tenants.filter((t) => t.plan_code === plan.code);
  const quotas = Object.fromEntries(LIMIT_KEYS.map(({ key }) => [key, fromInput(draft.limits[key])]));
  const next = { ...plan, features: draft.features, quotas: { ...plan.quotas, ...quotas } };
  const badLimit = Object.values(quotas).some((v) => v !== null && !(Number.isSafeInteger(v) && v >= 0));
  const unmet = unmetDependencies(draft.features);

  const toggle = (key, checked) => {
    const features = checked
      ? withDependencies([...draft.features, key])
      : draft.features.filter((item) => item !== key);
    setDraft({ ...draft, features });
  };

  return (
    <div className="space-y-4">
      {['starter', 'growth', 'enterprise'].includes(plan.code) && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-sm font-medium">
            <Checkbox data-testid="checkbox-package-offered" checked={plan.is_offered !== false} disabled={saving}
              onCheckedChange={(checked) => onSave({ action: 'set_offered', code: plan.code, offered: checked === true })} />
            On sale
          </label>
          <p className="text-xs text-muted-foreground">
            When off, this plan is not shown on the pricing, signup or upgrade screens. Organisations already on it keep it. Saves straight away.
          </p>
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="package-name">Name</Label>
          <Input id="package-name" data-testid="input-package-name" maxLength={60} value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="package-description">Description</Label>
          <Textarea id="package-description" rows={2} maxLength={1000} value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
        </div>
      </div>

      {locked ? (
        <Alert><AlertDescription>Full access: every feature, no limits. It can be renamed but not narrowed, and it is not offered to new customers.</AlertDescription></Alert>
      ) : (
        <>
          <fieldset className="space-y-2">
            <legend className="font-medium">Features <span className="text-muted-foreground font-normal">({draft.features.length} of {SELECTABLE_FEATURES.length}, plus what every level includes)</span></legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {SELECTABLE_FEATURES.map((feature) => {
                const needs = feature.requires.map(featureName).join(', ');
                return (
                  <label key={feature.key} className="flex items-start gap-2 text-sm">
                    <Checkbox data-testid={`checkbox-feature-${feature.key}`}
                      checked={draft.features.includes(feature.key)}
                      onCheckedChange={(checked) => toggle(feature.key, checked === true)} />
                    <span>{feature.number}. {feature.name}
                      {needs && <span className="block text-xs text-muted-foreground">Needs {needs}</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="font-medium">Usage limits <span className="text-muted-foreground font-normal">(blank = unlimited)</span></legend>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {LIMIT_KEYS.map(({ key, label, enforced }) => (
                <div key={key} className="space-y-1">
                  <Label htmlFor={`limit-${key}`}>{label}</Label>
                  <Input id={`limit-${key}`} type="number" min="0" step="1" value={draft.limits[key]}
                    onChange={(e) => setDraft({ ...draft, limits: { ...draft.limits, [key]: e.target.value } })} />
                  {!enforced && <span className="text-xs text-muted-foreground">Recorded, not yet enforced</span>}
                </div>
              ))}
            </div>
          </fieldset>
        </>
      )}

      {unmet.length > 0 && <p className="text-sm text-destructive">{describeDependencyProblem(unmet)}</p>}
      <Button data-testid="button-review-package" onClick={() => setConfirming(true)}
        disabled={saving || badLimit || unmet.length > 0 || !draft.name.trim()}>
        Review and save
      </Button>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Save {draft.name}?</DialogTitle>
            <DialogDescription>
              {onPlan.length === 0
                ? 'No tenants are on this package.'
                : `${onPlan.length} tenant${onPlan.length === 1 ? ' is' : 's are'} on this package.`}
              {' '}Limits apply straight away. Features are restricted only while package blocking is on.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-3 text-sm" data-testid="list-affected-tenants">
            {onPlan.map((tenant) => (
              <li key={tenant.id} className="rounded-md border p-2">
                <div className="font-medium">{tenant.name}</div>
                <ChangeList diff={diffAccess(
                  computeEffectiveAccess(plan, tenant.override),
                  computeEffectiveAccess(next, tenant.override),
                )} />
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button data-testid="button-confirm-package" disabled={saving} onClick={() => onSave({
              action: 'save_package',
              code: plan.code,
              revision: plan.revision,
              name: draft.name,
              description: draft.description,
              features: draft.features,
              quotas: locked ? {} : quotas,
              tenantIds: onPlan.map((t) => t.id),
            })}>
              {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save package
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TenantAccessEditor({ tenant, plans, onSave, saving }) {
  const [draft, setDraft] = useState(null);

  useEffect(() => {
    const override = tenant.override;
    setDraft({
      planCode: tenant.plan_code,
      added: override?.added_features || [],
      removed: override?.removed_features || [],
      // Absent = follow the package; '' = unlimited for this tenant.
      limits: Object.fromEntries(Object.entries(override?.quota_overrides || {}).map(([k, v]) => [k, toInput(v)])),
    });
  }, [tenant]);

  if (!draft) return null;
  const plan = plans.find((p) => p.code === draft.planCode);
  const currentPlan = plans.find((p) => p.code === tenant.plan_code);
  const quotaOverrides = Object.fromEntries(Object.entries(draft.limits).map(([k, v]) => [k, fromInput(v)]));
  const override = { added_features: draft.added, removed_features: draft.removed, quota_overrides: quotaOverrides };
  const access = computeEffectiveAccess(plan, override);
  const badLimit = Object.values(quotaOverrides).some((v) => v !== null && !(Number.isSafeInteger(v) && v >= 0));
  const inPlan = (key) => plan?.is_full_access || (plan?.features || []).includes(key);

  const choose = (key, choice) => {
    let added = draft.added.filter((k) => k !== key);
    let removed = draft.removed.filter((k) => k !== key);
    if (choice === 'add') added = [...added, key];
    if (choice === 'remove') removed = [...removed, key];
    setDraft({ ...draft, added, removed });
  };
  const setLimit = (key, value) => {
    const limits = { ...draft.limits };
    if (value === undefined) delete limits[key]; else limits[key] = value;
    setDraft({ ...draft, limits });
  };

  return (
    <div className="space-y-4">
      {tenant.has_paid_subscription && (
        <Alert><AlertDescription>This tenant has a paid subscription. A change here does not change what they are billed, and Stripe may set their package back.</AlertDescription></Alert>
      )}
      <div className="space-y-1">
        <Label htmlFor="tenant-package">Package</Label>
        <select id="tenant-package" data-testid="select-tenant-package" className={`${selectClass} block`}
          value={draft.planCode || ''} onChange={(e) => setDraft({ ...draft, planCode: e.target.value })}>
          {!plan && <option value={draft.planCode || ''}>Unknown ({draft.planCode})</option>}
          {plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
        </select>
      </div>

      <fieldset className="space-y-2">
        <legend className="font-medium">Features for this tenant</legend>
        <div className="grid gap-2 md:grid-cols-2">
          {SELECTABLE_FEATURES.map((feature) => {
            const choice = draft.added.includes(feature.key) ? 'add'
              : draft.removed.includes(feature.key) ? 'remove' : 'package';
            const has = access.features.includes(feature.key);
            return (
              <div key={feature.key} className="flex items-center justify-between gap-2 text-sm">
                <span className={has ? '' : 'text-muted-foreground'}>{has ? '✓' : '–'} {feature.name}</span>
                <select aria-label={`${feature.name} for this tenant`} className={selectClass} value={choice}
                  data-testid={`select-override-${feature.key}`}
                  onChange={(e) => choose(feature.key, e.target.value)}>
                  <option value="package">As package ({inPlan(feature.key) ? 'included' : 'not included'})</option>
                  <option value="add">Add</option>
                  <option value="remove">Remove</option>
                </select>
              </div>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-medium">Limits for this tenant</legend>
        {LIMIT_KEYS.map(({ key, label, enforced }) => {
          const custom = key in draft.limits;
          return (
            <div key={key} className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex items-center gap-2 w-64">
                <Checkbox checked={custom} onCheckedChange={(checked) => setLimit(key, checked === true ? toInput(plan?.quotas?.[key]) : undefined)} />
                Custom {label.toLowerCase()}
              </label>
              {custom
                ? <Input aria-label={label} className="w-32" type="number" min="0" step="1" placeholder="Unlimited"
                    value={draft.limits[key]} onChange={(e) => setLimit(key, e.target.value)} />
                : <span className="text-muted-foreground">Package: {limitText(access.limits[key])}</span>}
              {!enforced && <span className="text-xs text-muted-foreground">Recorded, not yet enforced</span>}
            </div>
          );
        })}
      </fieldset>

      <div className="rounded-md border p-3 text-sm space-y-2" data-testid="panel-effective-access">
        <div className="font-medium">
          Resulting access: {access.fullAccess && !draft.removed.length
            ? 'everything'
            : `${access.features.length - 1} of ${SELECTABLE_FEATURES.length} features, plus what every level includes`}
        </div>
        <ChangeList diff={diffAccess(computeEffectiveAccess(currentPlan, tenant.override), access)} />
        {access.inactive.length > 0 && <p className="text-destructive">{describeDependencyProblem(access.inactive)}</p>}
      </div>

      <Button data-testid="button-save-tenant-access" disabled={saving || badLimit || !plan || access.inactive.length > 0}
        onClick={() => onSave({
          action: 'save_tenant',
          tenantId: tenant.id,
          revision: tenant.override?.revision || 0,
          currentPlanCode: tenant.plan_code,
          planCode: draft.planCode,
          added: draft.added,
          removed: draft.removed,
          quotaOverrides,
        })}>
        {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Save tenant
      </Button>
    </div>
  );
}

function LossReport({ plans, tenants }) {
  const [compare, setCompare] = useState('');
  const [usage, setUsage] = useState(null);
  const [progress, setProgress] = useState('');

  const run = async () => {
    const results = {};
    setUsage(null);
    for (const [index, tenant] of tenants.entries()) {
      setProgress(`Checking ${index + 1} of ${tenants.length}`);
      try {
        const response = await fetch(`/api/platform/packages?usageTenant=${tenant.id}`, { credentials: 'include' });
        results[tenant.id] = response.ok ? await response.json() : null;
      } catch {
        results[tenant.id] = null;
      }
    }
    setUsage(results);
    setProgress('');
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>What would be lost (report only)</CardTitle>
        <CardDescription>
          Nothing is blocked and nothing changes. This shows what each organisation would be without if features were restricted,
          with any live items found. Finding nothing does not prove a feature is unused.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="loss-compare">Compare against</Label>
            <select id="loss-compare" data-testid="select-loss-compare" className={`${selectClass} block`}
              value={compare} onChange={(e) => setCompare(e.target.value)}>
              <option value="">Each tenant's current package</option>
              {plans.filter((p) => !p.is_full_access).map((p) => <option key={p.code} value={p.code}>Everyone on {p.name}</option>)}
            </select>
          </div>
          <Button data-testid="button-run-loss-report" onClick={run} disabled={Boolean(progress)}>
            {progress && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{progress || 'Run report'}
          </Button>
        </div>
        {usage && (
          <ul className="space-y-3" data-testid="list-loss-report">
            {tenants.map((tenant) => (
              <TenantLoss key={tenant.id} tenant={tenant} usage={usage[tenant.id]}
                plan={plans.find((p) => p.code === (compare || tenant.plan_code))} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function TenantLoss({ tenant, plan, usage }) {
  if (!plan || !usage) {
    return (
      <li className="rounded-md border p-3 text-sm">
        <div className="font-medium">{tenant.name}</div>
        <p className="text-destructive">Could not be checked. Run the report again.</p>
      </li>
    );
  }
  const { lost, limits } = assessLoss(plan, tenant.override, usage);
  const inUse = lost.filter((f) => f.live.length);
  const unchecked = lost.filter((f) => !f.live.length && f.unchecked);
  const quiet = lost.filter((f) => !f.live.length && !f.unchecked);
  const names = (items) => items.map((f) => f.name).join(', ');
  return (
    <li className="rounded-md border p-3 text-sm space-y-1">
      <div className="font-medium">{tenant.name} <span className="font-normal text-muted-foreground">on {plan.name}</span></div>
      {!lost.length && !limits.length && <p className="text-muted-foreground">Nothing would be lost.</p>}
      {inUse.map((feature) => (
        <p key={feature.key} className="text-destructive">
          <strong>{feature.name}:</strong> {feature.live.map((s) => `${s.label.toLowerCase()} ${s.count.toLocaleString()}`).join(', ')}
          {feature.unchecked && ' (some counts could not be read)'}
        </p>
      ))}
      {limits.map((limit) => (
        <p key={limit.key} className="text-destructive">
          <strong>{limit.label}:</strong> {limit.used === null ? 'usage could not be read' : `${limit.used.toLocaleString()} used`}, limit {limit.limit.toLocaleString()}
        </p>
      ))}
      {unchecked.length > 0 && <p>Usage not checked: {names(unchecked)}</p>}
      {quiet.length > 0 && <p className="text-muted-foreground">Would lose, no live items found: {names(quiet)}</p>}
    </li>
  );
}

function LevelRequests({ plans, tenants, onSave, saving }) {
  const waiting = tenants.filter((t) => t.request?.status === 'pending');
  if (!waiting.length) return null;
  const planName = (code) => plans.find((p) => p.code === code)?.name || code;
  const answer = (tenant, approve) => onSave({
    action: 'answer_request', tenantId: tenant.id, planCode: tenant.request.planCode, approve,
  });
  return (
    <Card data-testid="card-level-requests">
      <CardHeader>
        <CardTitle>Levels waiting for your approval ({waiting.length})</CardTitle>
        <CardDescription>Approving changes what the organisation has straight away. Nothing is billed.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {waiting.map((tenant) => (
          <div key={tenant.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
            <span><strong>{tenant.name}</strong>: {planName(tenant.plan_code)} → {planName(tenant.request.planCode)}</span>
            <span className="flex gap-2">
              <Button size="sm" disabled={saving} data-testid={`button-approve-${tenant.id}`} onClick={() => answer(tenant, true)}>Approve</Button>
              <Button size="sm" variant="outline" disabled={saving} data-testid={`button-decline-${tenant.id}`} onClick={() => answer(tenant, false)}>Decline</Button>
            </span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function EnforcementSwitch({ enforcement, onSave, saving }) {
  const [confirming, setConfirming] = useState(false);
  const { installed, enabled } = enforcement || {};
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Package blocking
          <Badge variant={enabled ? 'destructive' : 'secondary'} data-testid="badge-enforcement">{enabled ? 'On' : 'Off'}</Badge>
        </CardTitle>
        <CardDescription>
          {enabled
            ? 'Organisations cannot use features outside their package.'
            : 'Nothing is blocked. Run the report below before turning this on.'}
          {!installed && ' The switch is unavailable until its database update is installed.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button data-testid="button-enforcement" variant={enabled ? 'default' : 'destructive'}
          disabled={!installed || saving} onClick={() => setConfirming(true)}>
          Turn blocking {enabled ? 'off' : 'on'}
        </Button>
        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Turn package blocking {enabled ? 'off' : 'on'}?</DialogTitle>
              <DialogDescription>
                This applies to every organisation and takes effect within a minute.
                {!enabled && ' Anyone not on full access loses the features outside their package.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
              <Button data-testid="button-confirm-enforcement" disabled={saving}
                onClick={async () => { await onSave({ action: 'set_enforcement', enabled: !enabled }); setConfirming(false); }}>
                Turn {enabled ? 'off' : 'on'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}

function historyText(entry, tenantName, planName) {
  if (entry.action === 'enforcement_changed') return `Package blocking turned ${entry.after_state?.enabled ? 'on' : 'off'}`;
  if (entry.action === 'package_saved') return `Package "${entry.after_state?.name || planName(entry.plan_code)}" saved`;
  if (entry.action === 'migration_full_access') return `${tenantName(entry.tenant_id)} moved to full access`;
  return `${tenantName(entry.tenant_id)} access saved (${planName(entry.plan_code)})`;
}

export default function PackageManagement() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [planCode, setPlanCode] = useState('');
  const [tenantId, setTenantId] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/platform/packages', { credentials: 'include' });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Could not load packages');
      setData(json);
      setError('');
      setPlanCode((current) => current || json.plans.find((p) => !p.is_full_access)?.code || json.plans[0]?.code || '');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async (body) => {
    setSaving(true);
    try {
      const response = await fetch('/api/platform/packages', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Could not save');
      toast({ title: 'Saved' });
      await load();
    } catch (err) {
      toast({ title: 'Not saved', description: err.message, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const plan = useMemo(() => data?.plans.find((p) => p.code === planCode), [data, planCode]);
  const tenant = useMemo(() => data?.tenants.find((t) => t.id === tenantId), [data, tenantId]);
  const tenantName = (id) => data.tenants.find((t) => t.id === id)?.name || 'A deleted tenant';
  const planName = (code) => data.plans.find((p) => p.code === code)?.name || code;

  if (error) return <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>;
  if (!data) return <Loader2 className="w-6 h-6 animate-spin" />;

  return (
    <div className="space-y-6">
      <LevelRequests plans={data.plans} tenants={data.tenants} onSave={save} saving={saving} />

      {data.billing && <BillingPanel billing={data.billing} plans={data.plans} tenants={data.tenants} onSave={save} saving={saving} />}

      <EnforcementSwitch enforcement={data.enforcement} onSave={save} saving={saving} />

      <Card>
        <CardHeader>
          <CardTitle>Packages</CardTitle>
          <CardDescription>Choose what each level includes. Changing a package never changes any role's settings.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {data.plans.map((p) => (
              <Button key={p.code} size="sm" variant={p.code === planCode ? 'default' : 'outline'}
                data-testid={`button-package-${p.code}`} onClick={() => setPlanCode(p.code)}>
                {p.name}{p.is_offered === false && !p.is_full_access ? ' (not on sale)' : ''}
                <Badge variant="secondary" className="ml-2">{data.tenants.filter((t) => t.plan_code === p.code).length}</Badge>
              </Button>
            ))}
          </div>
          {plan && <PackageEditor plan={plan} tenants={data.tenants} onSave={save} saving={saving} />}
        </CardContent>
      </Card>

      {data.launchPartnership && (
        <LaunchPartnershipPanel partnership={data.launchPartnership} plans={data.plans} onSave={save} saving={saving} />
      )}

      {data.bespoke && <BespokePanel bespoke={data.bespoke} onSave={save} saving={saving} />}

      <Card>
        <CardHeader>
          <CardTitle>Tenant access</CardTitle>
          <CardDescription>Assign a package and add or remove individual features or limits.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="tenant-picker">Tenant</Label>
            <select id="tenant-picker" data-testid="select-tenant" className={`${selectClass} block`}
              value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
              <option value="">Choose a tenant</option>
              {data.tenants.map((t) => <option key={t.id} value={t.id}>{t.name} ({planName(t.plan_code)})</option>)}
            </select>
          </div>
          {tenant && <TenantAccessEditor key={tenant.id} tenant={tenant} plans={data.plans} onSave={save} saving={saving} />}
        </CardContent>
      </Card>

      <LossReport plans={data.plans} tenants={data.tenants} />

      <Card>
        <CardHeader><CardTitle>Recent changes</CardTitle></CardHeader>
        <CardContent>
          {data.history.length === 0 ? <p className="text-sm text-muted-foreground">No changes yet.</p> : (
            <ul className="space-y-1 text-sm">
              {data.history.map((entry) => (
                <li key={entry.id}>
                  {new Date(entry.created_at).toLocaleString()} · {historyText(entry, tenantName, planName)} · {entry.actor_email}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

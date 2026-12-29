import { useEffect, useRef, useState } from 'react';
import LaunchWorkshopSections from './LaunchWorkshopSections';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { money } from '@/components/packages/LevelCards';
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from 'lucide-react';
import {
  CURRENCIES, DELIVERY_OPTIONS, percentageTotal, publicationGaps, stageAmounts, validateOffering, validatePackage,
} from '@shared/launchPartnership.js';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
// Blank stays blank; anything else becomes a number for validation to judge.
const toNumber = (value, scale = 1) => (String(value).trim() === '' ? null : Math.round(Number(value) * scale * 1e6) / 1e6);
const fromNumber = (value, scale = 1) => (value === null || value === undefined ? '' : String(value / scale));

const Field = ({ id, label, hint, children }) => (
  <div className="space-y-1">
    <Label htmlFor={id}>{label}</Label>
    {children}
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
  </div>
);

const Tick = ({ id, label, checked, onChange }) => (
  <label htmlFor={id} className="flex items-center gap-2 text-sm">
    <Checkbox id={id} data-testid={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
    {label}
  </label>
);

function SaveRow({ problem, saving, onSave, testId, label }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" data-testid={testId} disabled={saving || Boolean(problem)} onClick={onSave}>
        {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{label}
      </Button>
      {problem && <p className="text-sm text-destructive" role="status">{problem}</p>}
    </div>
  );
}

function OfferingEditor({ offering, onSave, saving }) {
  const [enabled, setEnabled] = useState(offering.enabled);
  return (
    <div className="space-y-3">
      <Tick id="partnership-enabled" label="Offer the Launch Partnership" checked={enabled} onChange={setEnabled} />
      <p className="text-xs text-muted-foreground">
        Each plan has its own wording and workshop details below. Where the website covers every plan at once, it uses the lowest published plan’s wording and only the services all published plans include.
      </p>
      <SaveRow label="Save" testId="button-save-partnership" saving={saving} problem=""
        onSave={() => onSave({ action: 'save_partnership', revision: offering.revision, offering: { enabled } })} />
    </div>
  );
}

let stageKey = 0;
const withKey = (stage) => ({ ...stage, key: ++stageKey });

function PackageEditor({ pkg, planName, onSave, saving }) {
  const [draft, setDraft] = useState(() => ({
    ...pkg,
    servicesText: pkg.includedServices.join('\n'),
    fee: fromNumber(pkg.feeMinor, 100),
    duration: fromNumber(pkg.durationDays),
    workshop: fromNumber(pkg.workshopHalfDays, 2),
    stages: pkg.stages.map((s) => withKey({ ...s, percentage: fromNumber(s.percentage) })),
  }));
  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const setStage = (index, patch) => set('stages', draft.stages.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const move = (index, step) => {
    const stages = [...draft.stages];
    [stages[index], stages[index + step]] = [stages[index + step], stages[index]];
    set('stages', stages);
  };

  const { fee, duration, workshop, servicesText, revision, planCode, ...rest } = draft;
  const value = {
    ...rest,
    includedServices: servicesText.split('\n').map((s) => s.trim()).filter(Boolean),
    feeMinor: toNumber(fee, 100),
    durationDays: toNumber(duration),
    workshopHalfDays: toNumber(workshop, 2),
    stages: draft.stages.map(({ name, milestone, percentage }) => ({ name, milestone, percentage: toNumber(percentage) })),
  };
  const amounts = stageAmounts(value.feeMinor, value.stages);
  const problem = validatePackage(value);
  const gaps = publicationGaps(value);
  const id = (name) => `${name}-${planCode}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-4">
        <Tick id={id('package-enabled')} label="Enabled" checked={draft.enabled} onChange={(v) => set('enabled', v)} />
        <Tick id={id('package-published')} label="Published (otherwise draft)" checked={draft.published} onChange={(v) => set('published', v)} />
        <Tick id={id('package-annual')} label="Eligible with annual billing" checked={draft.annualBillingEligible} onChange={(v) => set('annualBillingEligible', v)} />
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <div className="md:col-span-4">
          <Field id={id('name')} label="Package name">
            <Input id={id('name')} data-testid={id('input-name')} maxLength={100} value={draft.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
        </div>
        <Field id={id('fee')} label="One-off project fee" hint="Excluding VAT">
          <Input id={id('fee')} data-testid={id('input-fee')} type="number" min="0" step="0.01" value={fee} onChange={(e) => set('fee', e.target.value)} />
        </Field>
        <Field id={id('currency')} label="Currency">
          <select id={id('currency')} className={selectClass} value={draft.currency} onChange={(e) => set('currency', e.target.value)}>
            {CURRENCIES.map((code) => <option key={code} value={code}>{code.toUpperCase()}</option>)}
          </select>
        </Field>
        <Field id={id('presentation')} label="Price shown as">
          <select id={id('presentation')} className={selectClass} value={draft.pricePresentation} onChange={(e) => set('pricePresentation', e.target.value)}>
            <option value="from">“From” price</option>
            <option value="fixed">Fixed price</option>
          </select>
        </Field>
        <Field id={id('workshop')} label="Workshop duration (days)" hint="0.5 is half a day">
          <Input id={id('workshop')} data-testid={id('input-workshop')} type="number" min="0.5" step="0.5" value={workshop} onChange={(e) => set('workshop', e.target.value)} />
        </Field>
        <Field id={id('duration')} label="Implementation duration (days)">
          <Input id={id('duration')} data-testid={id('input-duration')} type="number" min="1" step="1" value={duration} onChange={(e) => set('duration', e.target.value)} />
        </Field>
        <Field id={id('duration-type')} label="Duration type">
          <select id={id('duration-type')} className={selectClass} value={draft.durationType} onChange={(e) => set('durationType', e.target.value)}>
            <option value="calendar">Calendar days</option>
            <option value="working">Working days</option>
          </select>
        </Field>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Field id={id('offering-name')} label="Offering name">
          <Input id={id('offering-name')} data-testid={id('input-offering-name')} maxLength={100} value={draft.offeringName} onChange={(e) => set('offeringName', e.target.value)} />
        </Field>
        <Field id={id('short')} label="Short description">
          <Input id={id('short')} data-testid={id('input-short')} maxLength={300} value={draft.shortDescription} onChange={(e) => set('shortDescription', e.target.value)} />
        </Field>
      </div>
      <Field id={id('full')} label="Full description">
        <Textarea id={id('full')} data-testid={id('input-full')} rows={4} maxLength={5000} value={draft.fullDescription} onChange={(e) => set('fullDescription', e.target.value)} />
      </Field>
      <Field id={id('services')} label="Included services" hint="One service per line, shown in this order.">
        <Textarea id={id('services')} data-testid={id('input-services')} rows={7} value={servicesText} onChange={(e) => set('servicesText', e.target.value)} />
      </Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field id={id('workshop-name')} label="Discovery workshop name">
          <Input id={id('workshop-name')} data-testid={id('input-workshop-name')} maxLength={100} value={draft.workshopName} onChange={(e) => set('workshopName', e.target.value)} />
        </Field>
        <Field id={id('workshop-description')} label="Discovery workshop description">
          <Textarea id={id('workshop-description')} data-testid={id('input-workshop-description')} rows={3} maxLength={5000} value={draft.workshopDescription} onChange={(e) => set('workshopDescription', e.target.value)} />
        </Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Workshop delivery options</legend>
        {DELIVERY_OPTIONS.map((option) => (
          <Tick key={option.key} id={id(`delivery-${option.key}`)} label={option.label} checked={draft.deliveryOptions.includes(option.key)}
            onChange={(on) => set('deliveryOptions', on
              ? [...draft.deliveryOptions, option.key]
              : draft.deliveryOptions.filter((key) => key !== option.key))} />
        ))}
        <p className="text-xs text-muted-foreground">The workshop is always complimentary. No trial or subscription is needed to request one.</p>
      </fieldset>

      <Field id={id('workshop-terms')} label="Workshop terms and conditions"
        hint="Leave blank to use the general terms under Workshop settings. Start a heading with ## . {{venue_share}}, {{cancellation_days}} and {{cancellation_fee}} are filled in from the figures there.">
        <Textarea id={id('workshop-terms')} data-testid={id('input-workshop-terms')} rows={10} maxLength={20000} value={draft.workshopTerms} onChange={(e) => set('workshopTerms', e.target.value)} />
      </Field>

      <fieldset className="space-y-2">
        <legend className="font-medium">Payment stages</legend>
        <p className="text-xs text-muted-foreground">For information only. Nothing is invoiced or collected.</p>
        {draft.stages.map((stage, index) => (
          <div key={stage.key} className="space-y-2 rounded-md border p-3" data-testid={`stage-${planCode}-${index}`}>
            <div className="grid gap-2 md:grid-cols-[2fr_1fr_1fr_auto] md:items-center">
              <Input aria-label={`Stage ${index + 1} name`} placeholder="Stage name" maxLength={100} value={stage.name}
                onChange={(e) => setStage(index, { name: e.target.value })} />
              <Input aria-label={`Stage ${index + 1} percentage`} placeholder="%" type="number" min="0" max="100" step="0.01" value={stage.percentage}
                onChange={(e) => setStage(index, { percentage: e.target.value })} />
              <span className="text-sm font-medium" data-testid={`amount-${planCode}-${index}`}>
                {amounts[index] === null ? '–' : money(amounts[index], draft.currency)}
              </span>
              <span className="flex gap-1">
                <Button type="button" size="icon" variant="ghost" aria-label={`Move stage ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="w-4 h-4" /></Button>
                <Button type="button" size="icon" variant="ghost" aria-label={`Move stage ${index + 1} down`} disabled={index === draft.stages.length - 1} onClick={() => move(index, 1)}><ArrowDown className="w-4 h-4" /></Button>
                <Button type="button" size="icon" variant="ghost" aria-label={`Remove stage ${index + 1}`} onClick={() => set('stages', draft.stages.filter((_, i) => i !== index))}><Trash2 className="w-4 h-4" /></Button>
              </span>
            </div>
            <Input aria-label={`Stage ${index + 1} milestone`} placeholder="Payment milestone or trigger" maxLength={500} value={stage.milestone}
              onChange={(e) => setStage(index, { milestone: e.target.value })} />
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" size="sm" data-testid={id('button-add-stage')}
            onClick={() => set('stages', [...draft.stages, withKey({ name: '', milestone: '', percentage: '' })])}>
            <Plus className="w-4 h-4 mr-1" />Add stage
          </Button>
          <span className="text-sm text-muted-foreground" data-testid={id('text-total')}>Total: {percentageTotal(value.stages)}%</span>
        </div>
      </fieldset>

      {!draft.published && gaps.length > 0 && (
        <p className="text-sm text-muted-foreground">Still needed before publishing: {gaps.join(', ')}.</p>
      )}
      <SaveRow label={`Save ${planName} package`} testId={id('button-save-package')} saving={saving} problem={problem}
        onSave={() => onSave({ action: 'save_partnership_package', planCode, revision, package: value })} />
    </div>
  );
}

export default function LaunchPartnershipPanel({ partnership, plans, onSave, saving }) {
  const [selected, setSelected] = useState(partnership.packages?.[0]?.planCode || '');
  const planName = (code) => plans.find((p) => p.code === code)?.name || code;
  // The link in a new-request email names the request to open.
  const [linked] = useState(() => new URLSearchParams(window.location.search).get('workshop') || '');
  const [section, setSection] = useState(linked ? 'requests' : 'offering');
  const [requestId, setRequestId] = useState(linked);
  const card = useRef(null);
  useEffect(() => { if (linked) card.current?.scrollIntoView(); }, [linked]);

  return (
    <Card ref={card} data-testid="card-launch-partnership">
      <CardHeader>
        <CardTitle>Launch Partnership</CardTitle>
        <CardDescription>
          A paid, managed implementation alongside the subscription plans. Its one-off fee is separate from the subscription and takes no annual discount.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap gap-2 border-b pb-4" role="group" aria-label="Launch Partnership sections">
          {[['offering', 'Offering and packages'], ['availability', 'Workshop availability'], ['requests', 'Workshop requests'], ['settings', 'Workshop settings']].map(([key, label]) => (
            <Button key={key} type="button" size="sm" variant={section === key ? 'default' : 'outline'} aria-pressed={section === key}
              data-testid={`button-section-${key}`} onClick={() => setSection(key)}>{label}</Button>
          ))}
        </div>
        {section !== 'offering' ? (
          <LaunchWorkshopSections section={section} onSection={setSection} selected={requestId} onSelect={setRequestId} />
        ) : !partnership.installed ? (
          <Alert variant={partnership.unreadable ? 'destructive' : 'default'}><AlertDescription>
            {partnership.unreadable
              ? 'The Launch Partnership settings could not be read. Reload to try again.'
              : 'The Launch Partnership database update has not been installed yet.'}
          </AlertDescription></Alert>
        ) : (
          <>
            {/* Keyed by revision so a save shows what was stored without discarding edits elsewhere. */}
            <OfferingEditor key={partnership.offering.revision} offering={partnership.offering} onSave={onSave} saving={saving} />
            <div className="space-y-4 border-t pt-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label="Plan">
                {partnership.packages.map((pkg) => (
                  <Button key={pkg.planCode} type="button" size="sm" variant={pkg.planCode === selected ? 'default' : 'outline'}
                    aria-pressed={pkg.planCode === selected} data-testid={`button-partnership-${pkg.planCode}`} onClick={() => setSelected(pkg.planCode)}>
                    {planName(pkg.planCode)}
                    <Badge variant="secondary" className="ml-2">{!pkg.enabled ? 'Disabled' : pkg.published ? 'Published' : 'Draft'}</Badge>
                  </Button>
                ))}
              </div>
              {partnership.packages.map((pkg) => (
                <div key={`${pkg.planCode}-${pkg.revision}`} hidden={pkg.planCode !== selected}>
                  <PackageEditor pkg={pkg} planName={planName(pkg.planCode)} onSave={onSave} saving={saving} />
                </div>
              ))}
              {!partnership.offering.enabled && (
                <p className="text-sm text-muted-foreground">The offering is switched off, so no package is shown publicly.</p>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

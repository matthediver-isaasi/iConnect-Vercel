import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArrowRight, FileText, LockKeyhole, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import TimezoneSelect from '@/components/TimezoneSelect';
import { TimezoneAwareDateTimeInput } from '@/components/events/TimezoneAwareDateTimeInput';
import { isProgrammeArchived } from './useAwardProgrammes';
import AwardApplicationLink from './AwardApplicationLink';

const TARGETS = {
  draft: ['open', 'Open applications', 'Locks competition settings and begins accepting entries within the application window.'],
  open: ['closed', 'Close applications', 'Stops new applications from being submitted.'],
  closed: ['judging', 'Move to judging', 'Requires at least one round with judging started in the Judging tab.'],
  judging: ['moderation', 'Move to moderation', 'Requires all rounds to be in moderation or closed with their minimum completed assessments.'],
  moderation: ['shortlisting', 'Move to shortlisting', 'Requires all rounds to have completed assessments and approved moderation.'],
  shortlisting: ['results_approved', 'Mark results approved', 'Requires all rounds closed and outcomes approved in the Decisions tab.'],
  results_approved: ['completed', 'Complete competition', 'Marks the competition as finished. Results are only published when you explicitly publish them.'],
  completed: ['archived', 'Archive competition', 'Moves this competition to archived status while preserving all historical records.'],
};
const REVIEW_TYPES = new Set(['text', 'textarea', 'email', 'number', 'tel', 'date', 'time', 'country', 'percentage', 'currency', 'boolean', 'select', 'radio', 'url', 'checkbox', 'countries', 'file']);

function defaultTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function editable(award, creating = false) {
  return {
    programme_id: award?.programme_id || null,
    name: award?.name || '',
    description: award?.description || '',
    cycle: award?.cycle || '',
    timezone: award?.timezone || (creating ? defaultTimezone() : 'UTC'),
    opens_at: award?.opens_at || '',
    closes_at: award?.closes_at || '',
    eligibility_information: award?.eligibility_information || '',
    amendments_enabled: Boolean(award?.amendments_enabled),
    retention_policy: {
      ...award?.retention_policy,
      retention_days: award?.retention_policy?.retention_days ?? (creating ? 365 : ''),
    },
  };
}

export default function AwardEditor({ award, creating, canEdit, busy, onCommand, formsQuery, programmesQuery, onCancel, onDirtyChange }) {
  const [draft, setDraft] = useState(() => editable(award, creating));
  const [snapshot, setSnapshot] = useState(() => JSON.stringify(editable(award, creating)));
  const [dateState, setDateState] = useState({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [formId, setFormId] = useState('');
  const [reviewFieldIds, setReviewFieldIds] = useState([]);
  const [transition, setTransition] = useState(false);
  const [reason, setReason] = useState('');
  const [showAdditional, setShowAdditional] = useState(() => !creating && !award?.retention_policy?.retention_days);
  const transitionPending = useRef(false);
  const [transitionBase, setTransitionBase] = useState(null);
  const [transitionBlocked, setTransitionBlocked] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dirty = JSON.stringify(draft) !== snapshot || Object.values(dateState).some(value => value?.localValue !== undefined);
  const bindingDirty = Boolean(formId);
  const transitionDirty = Boolean(reason);
  useEffect(() => { onDirtyChange(dirty || bindingDirty || transitionDirty); }, [dirty, bindingDirty, transitionDirty, onDirtyChange]);
  const dirtyRef = useRef(dirty || bindingDirty || transitionDirty);
  dirtyRef.current = dirty || bindingDirty || transitionDirty;
  useEffect(() => {
    const unload = event => { if (dirtyRef.current) { event.preventDefault(); event.returnValue = ''; } };
    const followLink = event => {
      if (dirtyRef.current && event.target.closest?.('a[href]') && !window.confirm('Discard unsaved competition changes?')) event.preventDefault();
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', followLink, true);
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('click', followLink, true); };
  }, []);
  const locked = !canEdit || (!creating && award.state !== 'draft');
  const patch = (field, value) => { setDraft(old => ({ ...old, [field]: value })); setSaved(''); };
  const retention = (field, value) => setDraft(old => ({ ...old, retention_policy: { ...old.retention_policy, [field]: value } }));
  const execute = async (command, payload, message) => {
    setError(''); setSaved('');
    try {
      const result = await onCommand(command, award, payload);
      if (mounted.current) { setSaved(message); }
      return result;
    } catch (failure) {
      if (mounted.current) setError(failure.message || 'Unable to save. Please try again.');
      return null;
    }
  };
  const save = async event => {
    event.preventDefault();
    if (locked || busy) return;
    if (!draft.name.trim()) { setError('Enter a competition name.'); return; }
    if (draft.programme_id !== (award?.programme_id || null)) {
      if (!programmesQuery?.isSuccess) { setError('Load the programme list before changing the programme.'); return; }
      if (draft.programme_id && !programmesQuery.data.some(programme => programme.id === draft.programme_id && !isProgrammeArchived(programme))) {
        setError('The selected programme is no longer available. Choose an active programme or no programme.'); return;
      }
    }
    if (Object.values(dateState).some(value => value?.error)) { setError('Resolve the highlighted dates and times before saving.'); return; }
    if (draft.opens_at && draft.closes_at && new Date(draft.closes_at) <= new Date(draft.opens_at)) {
      setError('The closing deadline must be after the opening time.'); return;
    }
    const days = draft.retention_policy.retention_days;
    const hasDays = days !== '' && days !== null && days !== undefined;
    if (hasDays && (!Number.isSafeInteger(Number(days)) || Number(days) <= 0)) {
      setError('Enter a positive whole number of retention days.'); return;
    }
    const { retention_days: _days, ...savedPolicy } = draft.retention_policy;
    const payload = {
      name: draft.name.trim(),
      description: draft.description,
      cycle: draft.cycle,
      timezone: draft.timezone,
      programme_id: draft.programme_id,
      opens_at: draft.opens_at || null,
      closes_at: draft.closes_at || null,
      eligibility_information: draft.eligibility_information,
      amendments_enabled: Boolean(draft.amendments_enabled),
      retention_policy: { ...savedPolicy, ...(hasDays ? { retention_days: Number(days) } : {}) },
    };
    const result = await execute(creating ? 'create' : 'configure', payload, creating ? 'Draft created.' : 'Configuration saved.');
    if (result && mounted.current) {
      const next = editable(result, false); setDraft(next); setSnapshot(JSON.stringify(next)); setDateState({});
    }
  };
  const target = !creating && TARGETS[award.state];
  const forms = formsQuery.data || [];
  const programmes = programmesQuery?.isSuccess ? programmesQuery.data || [] : [];
  const visibleProgrammes = programmes.filter(programme => !isProgrammeArchived(programme) || programme.id === award?.programme_id);
  const programmeMissing = draft.programme_id && !visibleProgrammes.some(programme => programme.id === draft.programme_id);
  const selectedForm = forms.find(form => String(form.id) === formId);
  const formFields = Array.isArray(selectedForm?.fields) ? selectedForm.fields : [];
  const reviewFields = formFields.filter(field => field.id && REVIEW_TYPES.has(field.type));
  const unsupportedCount = formFields.length - reviewFields.length;
  const savedReviewCount = Array.isArray(award?.review_field_ids) ? award.review_field_ids.length : 0;
  const allReviewFieldsSelected = reviewFields.length > 0 && reviewFields.every(field => reviewFieldIds.includes(field.id));
  const cancel = () => { if (!(dirty || bindingDirty || transitionDirty) || window.confirm('Discard unsaved competition changes?')) onCancel(); };
  const transitionConflict = transitionBlocked || (transitionBase && (transitionBase.version !== award.version || transitionBase.state !== award.state));
  return <Card className="min-w-0 shadow-sm">
    <CardHeader className="border-b">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="awards-kicker mb-2">{creating ? 'New competition' : 'Competition setup'}</p>
          <CardTitle className="text-xl break-words">{creating ? 'Create competition' : award.name}</CardTitle>
        </div>
        {!creating && <span className="awards-status" data-state={award.state}>{award.state.replaceAll('_', ' ')}</span>}
      </div>
      <p className="awards-help">{creating ? 'Set the essentials and application window now. You can bind the application form right after saving.' : award.cycle ? `Cycle: ${award.cycle}` : 'Configure your application window and form before opening.'}</p>
    </CardHeader>
    <CardContent className="pt-6">
      {locked && <div className="flex gap-3 rounded-lg bg-slate-50 p-4 mb-6 text-sm text-slate-600"><LockKeyhole className="h-4 w-4 shrink-0 mt-0.5" />
        <p>{!canEdit ? 'You have read-only access to competition configuration.' : 'Settings and form binding are locked now that applications have opened.'}</p></div>}
      <form onSubmit={save}>
        <fieldset disabled={locked || busy}>
          <section className="awards-section">
            <h3>Essentials</h3>
            <div className="space-y-4 mt-4">
              <div className="awards-field"><Label htmlFor="award-name">Competition name <span aria-hidden="true">*</span></Label><Input id="award-name" required value={draft.name} onChange={e => patch('name', e.target.value)} /></div>
              <div className="awards-field"><Label htmlFor="award-description">Description</Label><Textarea id="award-description" rows={3} value={draft.description} onChange={e => patch('description', e.target.value)} /></div>
            </div>
          </section>
          <section className="awards-section">
            <h3>Application window</h3>
            <p className="awards-help mb-4">Times are in {draft.timezone}. You can change the timezone in Additional settings below.</p>
            <div className="grid md:grid-cols-2 gap-4">
              {[['opens_at', 'Opens at'], ['closes_at', 'Closes at']].map(([field, label]) => <div key={field} className="awards-field">
                <Label htmlFor={`award-${field}`}>{label} ({draft.timezone})</Label>
                <TimezoneAwareDateTimeInput id={`award-${field}`} tz={draft.timezone} value={draft[field]} strict
                  pendingLocalValue={dateState[field]?.localValue}
                  onChange={(iso, meta) => { patch(field, iso); setDateState(old => ({ ...old, [field]: meta })); }} />
              </div>)}
            </div>
          </section>
          <details className="rounded-lg border mt-6" open={showAdditional} onToggle={event => setShowAdditional(event.currentTarget.open)}>
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700 hover:text-slate-900">
              Additional settings <span className="font-normal text-slate-500 ml-2">Cycle, programme, timezone, eligibility & retention ({draft.retention_policy.retention_days ? `${draft.retention_policy.retention_days} days` : 'not set'})</span>
            </summary>
            <div className="px-4 pb-5 pt-4 border-t space-y-5">
              <div className="grid md:grid-cols-2 gap-4">
                <div className="awards-field"><Label htmlFor="award-cycle">Cycle</Label><Input id="award-cycle" placeholder="e.g. 2027" value={draft.cycle} onChange={e => patch('cycle', e.target.value)} /></div>
                <div className="awards-field"><Label htmlFor="award-timezone">Competition timezone</Label><TimezoneSelect id="award-timezone" value={draft.timezone} onChange={value => { patch('timezone', value); setDateState({}); }} /></div>
              </div>
              <div className="awards-field"><Label htmlFor="award-programme">Programme (optional)</Label>
                <select id="award-programme" className="awards-select" value={draft.programme_id || ''} disabled={!programmesQuery?.isSuccess} onChange={event => patch('programme_id', event.target.value || null)} aria-describedby="award-programme-help">
                  <option value="">No programme</option>
                  {programmeMissing && <option value={draft.programme_id} disabled={draft.programme_id !== award?.programme_id}>{draft.programme_id === award?.programme_id ? `Saved programme (${draft.programme_id})` : 'Unavailable selection — choose again'}</option>}
                  {visibleProgrammes.map(programme => <option value={programme.id} key={programme.id}>{programme.name}{isProgrammeArchived(programme) ? ' · Archived' : ''}</option>)}
                </select>
                <p id="award-programme-help" className="awards-help">{programmesQuery?.isLoading ? 'Loading programmes…' : 'Optionally group this competition under a programme.'}</p>
                {(!programmesQuery || programmesQuery.isError) && <div role="alert" className="text-sm text-red-800">{programmesQuery?.error?.message || 'The programme list is unavailable.'}<Button type="button" variant="outline" size="sm" className="mt-2 block" onClick={() => programmesQuery?.refetch()}>Retry</Button></div>}
              </div>
              <div className="awards-field"><Label htmlFor="award-eligibility">Eligibility information</Label><Textarea id="award-eligibility" rows={4} value={draft.eligibility_information} onChange={e => patch('eligibility_information', e.target.value)} /></div>
              <label className="flex items-start gap-3 cursor-pointer"><input type="checkbox" className="mt-1" checked={draft.amendments_enabled} onChange={e => patch('amendments_enabled', e.target.checked)} />
                <span className="text-sm"><span className="font-medium block">Permit applicant amendments</span><span className="awards-help">Allow applicants to update their entry before the closing deadline.</span></span></label>
              <div className="awards-field pt-2 border-t">
                <Label htmlFor="award-retention-days">Retention period (days)</Label>
                <Input id="award-retention-days" type="number" min="1" step="1" value={draft.retention_policy.retention_days} onChange={e => retention('retention_days', e.target.value)} />
                <p className="awards-help">Required before opening. Defaults to 365 days on new competitions; expiry never deletes records automatically.</p>
              </div>
            </div>
          </details>
        </fieldset>
        <div className="flex flex-wrap justify-between items-center gap-3 py-5">
          <span className="awards-help">{dirty ? 'Unsaved changes' : creating ? 'Ready to create' : 'Saved'}</span>
          <div className="flex gap-2">{creating && <Button type="button" variant="outline" disabled={busy} onClick={cancel}>Cancel</Button>}
            {!locked && <Button type="submit" disabled={busy || (!creating && !dirty)}><Save className="w-4 h-4 mr-2" />{busy ? 'Saving…' : creating ? 'Create draft' : 'Save configuration'}</Button>}</div>
        </div>
      </form>
      {!creating && <section className="awards-section">
        <h3 className="flex items-center gap-2"><FileText className="h-4 w-4" />Application form</h3>
        <p className="awards-help mb-4">Choose the form applicants will fill in, and pick which fields judges can see.</p>
        <p role="status" className="text-sm text-emerald-800 mb-4">{award.form_id
          ? `Saved application form: ${forms.find(form => form.id === award.form_id)?.name || 'Form selected'}`
          : 'No application form selected.'}</p>
        <AwardApplicationLink award={award} forms={forms} />
        {award.form_id && <p className="awards-help mb-4">Saved judge-visible fields: {savedReviewCount}.</p>}
        {!locked && <>
          {formsQuery.isLoading ? <Skeleton className="h-10 w-full" /> : formsQuery.isError ?
            <div role="alert" className="text-sm text-red-700">{formsQuery.error.message}<Button type="button" variant="outline" size="sm" className="ml-3" onClick={() => formsQuery.refetch()}>Retry forms</Button></div>
            : !forms.length ? <p className="awards-help rounded-lg border p-4">No forms are available yet. Create one in FormBuilder, then refresh.<Button type="button" variant="outline" size="sm" className="mt-3 block" onClick={() => formsQuery.refetch()}>Refresh forms</Button></p>
              : <div className="space-y-3"><Label htmlFor="award-form">Existing form</Label><select id="award-form" className="awards-select" disabled={busy} value={formId} onChange={e => { setFormId(e.target.value); setReviewFieldIds([]); setSaved(''); }}><option value="">Choose a form</option>{forms.map(form => <option key={form.id} value={form.id}>{form.name || form.title || 'Untitled form'}</option>)}</select>
                {formId && <fieldset disabled={busy} className="rounded-lg border p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <legend className="px-1 text-sm font-semibold">Fields visible to judges</legend>
                    {reviewFields.length > 0 && <div className="flex gap-2">
                      <Button type="button" size="sm" variant="outline" disabled={busy || allReviewFieldsSelected} onClick={() => setReviewFieldIds(reviewFields.map(field => field.id))}>Select all</Button>
                      <Button type="button" size="sm" variant="ghost" disabled={busy || !reviewFieldIds.length} onClick={() => setReviewFieldIds([])}>Clear all</Button>
                    </div>}
                  </div>
                  <p className="awards-help">Select the fields judges should see when reviewing entries.</p>
                  {reviewFields.map(field => <label key={field.id} className="flex items-start gap-3 text-sm">
                    <input type="checkbox" className="mt-1" checked={reviewFieldIds.includes(field.id)} onChange={event => setReviewFieldIds(old => event.target.checked ? [...old, field.id] : old.filter(id => id !== field.id))} />
                    <span className="break-words">{field.label || 'Unlabelled field'} <span className="text-xs text-slate-500">({field.type})</span></span>
                  </label>)}
                  {!reviewFields.length && <p className="awards-help">This form has no fields currently supported for review.</p>}
                  {unsupportedCount > 0 && <p className="awards-help">{unsupportedCount} unsupported {unsupportedCount === 1 ? 'field is' : 'fields are'} omitted.</p>}
                  <p className="text-sm font-medium" role="status">{reviewFieldIds.length} of {reviewFields.length} selected</p>
                </fieldset>}
                <Button type="button" variant="outline" disabled={busy || dirty || !formId} onClick={async () => {
                  if (award.form_id && !window.confirm('Replace the current application form binding?')) return;
                  const allowedIds = new Set(reviewFields.map(field => field.id));
                  const result = await execute('bind_form', { form_id: formId, review_field_ids: reviewFieldIds.filter(id => allowedIds.has(id)) }, 'Application form bound.');
                  if (result && mounted.current) { setFormId(''); setReviewFieldIds([]); }
                }}>Bind selected form</Button></div>}
          {dirty && <p className="awards-help mt-2">Save configuration changes before binding a form.</p>}
        </>}
      </section>}
      {!creating && canEdit && target && <section className="pt-6">
        <h3 className="font-semibold mb-2">Next stage</h3>
        <p className="awards-help mb-4">{target[2]}</p>
        <Button type="button" variant="outline" disabled={busy || dirty || bindingDirty || transitionBlocked} onClick={() => {
          if (!reason || !transitionBase) setTransitionBase({ state: award.state, version: award.version, target });
          setTransition(true);
        }}>
          {target[0] === 'archived' ? <Archive className="h-4 w-4 mr-2" /> : <ArrowRight className="h-4 w-4 mr-2" />}{target[1]}
        </Button>{(dirty || bindingDirty) && <p className="awards-help mt-2">Save your settings and form selection before changing stage.</p>}
      </section>}
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 text-red-800 p-4 text-sm mt-5">{error}<p className="mt-1">Your edits are kept. If someone else updated this competition, reload it before retrying.</p></div>}
      {saved && <p role="status" className="text-sm text-emerald-800 mt-4">{saved}</p>}
      <Dialog open={transition} onOpenChange={value => { if (!busy && !transitionPending.current) setTransition(value); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{transitionBase?.target[1]}</DialogTitle>
            <DialogDescription>{transitionBase?.target[2]}</DialogDescription>
          </DialogHeader>
          <Label htmlFor="award-transition-reason">Note (optional)</Label>
          <Textarea id="award-transition-reason" placeholder="Optional note for the audit log" maxLength={20000} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {transitionConflict && <p role="alert" className="text-sm text-amber-800">This competition was updated elsewhere. Reload the competition before continuing.</p>}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setTransition(false)}>Cancel</Button>
            <Button disabled={busy || reason.length > 20000 || !canEdit || dirty || bindingDirty || transitionConflict || !transitionBase} onClick={async () => {
              if (transitionPending.current || busy || !canEdit || !transitionBase || transitionConflict || dirty || bindingDirty) return;
              transitionPending.current = true;
              try {
                const note = reason.trim() || `Stage changed to ${transitionBase.target[0].replaceAll('_', ' ')}`;
                const result = await execute('transition', { state: transitionBase.target[0], reason: note }, 'Competition stage updated.');
                if (!mounted.current) return;
                if (result?.state === transitionBase.target[0] && result.version > transitionBase.version) { setTransition(false); setReason(''); setTransitionBase(null); }
                else if (result) { setTransitionBlocked(true); setError('Could not confirm the stage change. Reload the competition before retrying.'); }
              } finally { transitionPending.current = false; }
            }}>{busy ? 'Updating…' : transitionBase?.target[1] || 'Confirm'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CardContent>
  </Card>;
}

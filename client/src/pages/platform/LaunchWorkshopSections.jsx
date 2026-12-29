import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import WorkshopCalendar, { joined, thisMonth } from '@/components/landing/WorkshopCalendar';
import {
  dateRange, daysBetween, durationLabel, LOCATIONS, longDateTime, OPEN_STATUSES, pounds, STATUSES, validateSettings, WORKSHOP_PATH,
} from '@shared/launchWorkshop.js';

const URL = '/api/platform/launch-workshops';
const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const PLAN_NAMES = { starter: 'Core', growth: 'Growth', enterprise: 'Pro' };

const Field = ({ id, label, hint, children }) => (
  <div className="space-y-1">
    <Label htmlFor={id}>{label}</Label>
    {children}
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
  </div>
);

const toMinor = (value) => (String(value).trim() === '' ? null : Math.round(Number(value) * 100));
const fromMinor = (value) => (value === null || value === undefined ? '' : String(Number(value) / 100));
const needsReview = (r) => r.late_cancellation && !r.cancellation_reviewed_at;

function Availability({ data, save, saving, onOpen }) {
  const [month, setMonth] = useState(thisMonth);
  const [mode, setMode] = useState('event');
  const [event, setEvent] = useState({ startDate: '', endDate: '' });
  const [picked, setPicked] = useState([]);
  const [times, setTimes] = useState({ startTime: '09:30', endTime: '16:30' });
  const single = mode === 'event';
  // The shared calendar is only shown to visitors while no plan is published.
  const calendars = [...Object.entries(PLAN_NAMES), ...(data.publishedPlans?.length ? [] : [['', 'No plan published']])];
  const [planCode, setPlanCode] = useState(data.settings.defaultPlan || 'growth');
  const halfDays = data.durations[planCode];
  const entries = new Map(data.dates.filter((d) => (d.plan_code || '') === planCode).flatMap((d) => daysBetween(d.day, d.end_day || d.day).map((day) => [day, d])));
  const onDay = (day) => data.requests.filter((r) => (r.status === 'confirmed'
    ? r.starts_at.slice(0, 10) <= day && r.ends_at.slice(0, 10) >= day
    : ['pending_review', 'awaiting_customer'].includes(r.status) && r.preferred_date <= day && (r.preferred_end_date || r.preferred_date) >= day));
  const end = event.endDate || event.startDate;
  const chosen = single ? (event.startDate && end >= event.startDate ? daysBetween(event.startDate, end) : []) : picked;
  const existing = event.startDate ? entries.get(event.startDate) : null;
  const clear = () => { setEvent({ startDate: '', endDate: '' }); setPicked([]); };

  // First click starts an event, a later day finishes it. An existing event is picked whole.
  const choose = (day) => {
    if (!single) { setPicked((list) => (list.includes(day) ? list.filter((d) => d !== day) : [...list, day])); return; }
    if (event.startDate && !event.endDate && day > event.startDate) { setEvent({ ...event, endDate: day }); return; }
    const entry = entries.get(day);
    if (entry) {
      setEvent({ startDate: entry.day, endDate: entry.end_day || '' });
      setTimes({ startTime: entry.start_time.slice(0, 5), endTime: entry.end_time.slice(0, 5) });
    } else setEvent({ startDate: day, endDate: '' });
  };
  const apply = async (state) => {
    const target = single ? { startDate: event.startDate, endDate: end } : { days: picked };
    if (await save({ action: 'set_dates', planCode, state, ...target, ...times })) clear();
  };
  const inMonth = () => {
    const [y, m] = month.split('-').map(Number);
    return Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  };
  const addWeekdays = (weekday) => setPicked((list) => [...new Set([...list, ...inMonth().filter((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === weekday)])]);
  const requests = [...new Map(inMonth().flatMap(onDay).map((r) => [r.id, r])).values()];
  const ready = chosen.length > 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Plan calendar">
        {calendars.map(([code, name]) => (
          <Button key={code} type="button" size="sm" variant={planCode === code ? 'default' : 'outline'} aria-pressed={planCode === code}
            data-testid={`button-calendar-${code || 'shared'}`} onClick={() => { setPlanCode(code); clear(); }}>{name}</Button>
        ))}
      </div>
      <p className="text-sm text-muted-foreground" data-testid="text-calendar-plan">
        Each plan has its own dates.{halfDays ? ` This plan’s workshop is ${durationLabel(halfDays).toLowerCase()}.` : ''}
        {planCode && !data.publishedPlans?.includes(planCode) && ' Its package is not published, so visitors cannot see these dates.'}
      </p>
    <div className="grid gap-6 md:grid-cols-2">
      <div>
        <WorkshopCalendar month={month} onMonth={setMonth} dayProps={(day) => {
          const entry = entries.get(day);
          const booked = onDay(day);
          return {
            onClick: () => choose(day),
            'aria-pressed': chosen.includes(day),
            className: [
              chosen.includes(day) ? 'bg-primary font-semibold text-primary-foreground'
                : entry ? (entry.blocked ? 'bg-muted text-muted-foreground line-through' : 'bg-primary/10 font-semibold') : '',
              entry ? joined(day, entry.day, entry.end_day || entry.day) : '',
              single && chosen.includes(day) ? joined(day, event.startDate, end) : '',
              'hover-elevate',
            ].join(' '),
            marks: booked.length > 0 && (
              <span className="text-[10px] leading-none no-underline">
                {booked.some((r) => r.status === 'confirmed') ? 'Confirmed' : 'Pending'}
              </span>
            ),
          };
        }} />
        <p className="mt-2 text-xs text-muted-foreground">Shaded dates are published, struck-through dates are blocked. Joined dates are one event. All times are UK time.</p>
        {!single && (
          <div className="mt-2 flex flex-wrap gap-2">
            {['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays'].map((name, i) => (
              <Button key={name} type="button" size="sm" variant="outline" onClick={() => addWeekdays(i + 1)}>{name}</Button>
            ))}
          </div>
        )}
      </div>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="What to add">
          {[['event', 'One workshop'], ['days', 'Several one-day dates']].map(([key, label]) => (
            <Button key={key} type="button" size="sm" variant={mode === key ? 'default' : 'outline'} aria-pressed={mode === key}
              data-testid={`button-mode-${key}`} onClick={() => { setMode(key); clear(); }}>{label}</Button>
          ))}
        </div>
        {single ? (
          <div className="grid grid-cols-2 gap-3">
            <Field id="workshop-start-date" label="Start date"><Input id="workshop-start-date" data-testid="input-workshop-start-date" type="date" value={event.startDate}
              onChange={(e) => setEvent({ startDate: e.target.value, endDate: event.endDate >= e.target.value ? event.endDate : '' })} /></Field>
            <Field id="workshop-end-date" label="Finish date"><Input id="workshop-end-date" data-testid="input-workshop-end-date" type="date" min={event.startDate} value={end}
              onChange={(e) => setEvent({ ...event, endDate: e.target.value })} /></Field>
          </div>
        ) : null}
        <p className="text-sm font-medium" data-testid="text-picked-count">
          {!ready ? (single ? 'Click the first day, then the last day' : 'Select one or more dates')
            : single ? `${dateRange(event.startDate, end)} (${chosen.length} day${chosen.length === 1 ? '' : 's'})`
              : `${chosen.length} date${chosen.length === 1 ? '' : 's'} selected`}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Field id="workshop-start" label={single && chosen.length > 1 ? 'Starts on the first day' : 'From'}><Input id="workshop-start" type="time" value={times.startTime} onChange={(e) => setTimes({ ...times, startTime: e.target.value })} /></Field>
          <Field id="workshop-end" label={single && chosen.length > 1 ? 'Finishes on the last day' : 'To'}><Input id="workshop-end" type="time" value={times.endTime} onChange={(e) => setTimes({ ...times, endTime: e.target.value })} /></Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={saving || !ready} onClick={() => apply('available')} data-testid="button-publish-dates">{single && existing ? 'Save as available' : 'Make available'}</Button>
          <Button type="button" variant="outline" disabled={saving || !ready} onClick={() => apply('blocked')} data-testid="button-block-dates">Block</Button>
          <Button type="button" variant="outline" disabled={saving || !ready} onClick={() => apply('removed')} data-testid="button-remove-dates">Remove</Button>
          {ready && <Button type="button" variant="ghost" onClick={clear}>Clear selection</Button>}
        </div>
        <p className="text-xs text-muted-foreground">
          Saving replaces anything already set on those days. Visitors can ask for dates at least {data.settings.minNoticeDays} days ahead.
        </p>
        <div>
          <h4 className="text-sm font-semibold">Requests and workshops this month</h4>
          {requests.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
            <ul className="mt-1 space-y-1 text-sm">
              {requests.map((r) => (
                <li key={r.id}>
                  <button type="button" className="text-left hover:underline" onClick={() => onOpen(r.id)}>
                    {r.status === 'confirmed' ? dateRange(r.starts_at.slice(0, 10), r.ends_at.slice(0, 10)) : dateRange(r.preferred_date, r.preferred_end_date)}: {r.organisation_name} ({STATUSES[r.status]}{r.plan_code ? `, ${PLAN_NAMES[r.plan_code]}` : ''})
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
    </div>
  );
}

function RequestDetail({ request: r, data, save, saving }) {
  const [draft, setDraft] = useState(() => ({
    assignedTo: r.assigned_to,
    internalNotes: r.internal_notes,
    location: r.location,
    preferredDate: r.preferred_date || '',
    preferredEndDate: r.preferred_end_date || r.preferred_date || '',
    planCode: r.plan_code || '',
    // The plan the visitor named on the booking page suggests its duration.
    days: (r.duration_half_days || data.durations[r.plan_code]) ? String((r.duration_half_days || data.durations[r.plan_code]) / 2) : String(r.preferred_date ? daysBetween(r.preferred_date, r.preferred_end_date || r.preferred_date).length : 1),
    startDate: r.starts_at?.slice(0, 10) || r.preferred_date || '',
    startTime: r.starts_at?.slice(11, 16) || '09:30',
    endDate: r.ends_at?.slice(0, 10) || r.preferred_end_date || r.preferred_date || '',
    endTime: r.ends_at?.slice(11, 16) || '16:30',
    agreedLocation: r.agreed_location || r.town,
    venueCost: fromMinor(r.venue_cost_minor),
    contribution: fromMinor(r.venue_contribution_minor),
    byCustomer: true,
  }));
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const type = (key) => (e) => set({ [key]: e.target.value });
  const pending = ['pending_review', 'awaiting_customer'].includes(r.status);
  const schedulable = OPEN_STATUSES.includes(r.status);
  const base = { id: r.id, revision: r.revision };
  const id = (name) => `request-${name}`;

  const choosePlan = (planCode) => {
    const halfDays = data.durations[planCode];
    set({ planCode, ...(halfDays ? { days: String(halfDays / 2) } : {}) });
  };
  const status = (value, question, extra = {}) => {
    if (window.confirm(question)) save({ action: 'set_status', status: value, ...base, ...extra });
  };
  const confirmWorkshop = () => {
    if (!window.confirm(`Confirm this workshop and email ${r.email}?`)) return;
    save({
      action: 'confirm', ...base, location: draft.location, planCode: draft.planCode,
      durationHalfDays: Math.round(Number(draft.days) * 2),
      startDate: draft.startDate, startTime: draft.startTime, endDate: draft.endDate || draft.startDate, endTime: draft.endTime,
      agreedLocation: draft.agreedLocation, venueCostMinor: toMinor(draft.venueCost), venueContributionMinor: toMinor(draft.contribution),
    });
  };
  const fact = (label, value) => value && (<div><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words text-sm">{value}</dd></div>);

  return (
    <div className="space-y-6 rounded-lg border p-4" data-testid="panel-workshop-request">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 className="text-lg font-semibold">{r.organisation_name}</h4>
          <p className="text-sm text-muted-foreground">{r.reference} · received {new Date(r.created_at).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</p>
        </div>
        <span className="flex flex-wrap gap-2">
          <Badge>{STATUSES[r.status]}</Badge>
          <Button asChild size="sm" variant="outline">
            <a href={`mailto:${r.email}?subject=${encodeURIComponent(`Your iConnect workshop request ${r.reference}`)}`}>Email {r.full_name.split(' ')[0]}</a>
          </Button>
        </span>
      </div>

      {needsReview(r) && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>Cancelled by the customer within {r.cancellation_notice_days} days of the start. Review whether to charge {pounds(Number(r.cancellation_fee_minor))} plus VAT. Nothing has been charged or invoiced.</span>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => save({ action: 'mark_reviewed', ...base })}>Mark as reviewed</Button>
          </AlertDescription>
        </Alert>
      )}

      <dl className="grid gap-3 sm:grid-cols-3">
        {fact('Contact', `${r.full_name}, ${r.job_title}`)}
        {fact('Email', r.email)}
        {fact('Telephone', r.telephone)}
        {fact('Website', r.website)}
        {fact('Members', r.member_count)}
        {fact('Current system', r.current_system)}
        {fact('Town or postcode', r.town)}
        {fact('Preferred dates', r.preferred_date ? dateRange(r.preferred_date, r.preferred_end_date) : 'General enquiry, no date')}
        {fact('Confirmed', r.starts_at && `${longDateTime(r.starts_at)} to ${longDateTime(r.ends_at)}`)}
        {fact('Acknowledgement email', r.acknowledgement_sent_at ? 'Sent' : 'Not sent')}
        {fact('Trial workspace', r.workspaces.map((w) => `${w.name} (${w.slug})`).join(', ') || 'None found for this email')}
      </dl>
      {r.objectives && <div><p className="text-xs text-muted-foreground">Objectives</p><p className="whitespace-pre-line text-sm">{r.objectives}</p></div>}

      <div className="grid gap-3 md:grid-cols-2">
        <Field id={id('assigned')} label="Assigned iConnect team member">
          <Input id={id('assigned')} data-testid="input-assigned" list="workshop-team" value={draft.assignedTo} onChange={type('assignedTo')} />
          <datalist id="workshop-team">{data.team.map((email) => <option key={email} value={email} />)}</datalist>
        </Field>
        {pending && (
          <div className="grid grid-cols-2 gap-3">
            <Field id={id('preferred')} label="Proposed start"><Input id={id('preferred')} type="date" value={draft.preferredDate}
              onChange={(e) => set({ preferredDate: e.target.value, preferredEndDate: draft.preferredEndDate < e.target.value ? e.target.value : draft.preferredEndDate })} /></Field>
            <Field id={id('preferred-end')} label="Proposed finish"><Input id={id('preferred-end')} type="date" min={draft.preferredDate} value={draft.preferredEndDate} onChange={type('preferredEndDate')} /></Field>
          </div>
        )}
        <div className="md:col-span-2">
          <Field id={id('notes')} label="Internal notes"><Textarea id={id('notes')} data-testid="input-notes" rows={3} value={draft.internalNotes} onChange={type('internalNotes')} /></Field>
        </div>
      </div>

      {schedulable && (
        <fieldset className="space-y-3 border-t pt-4">
          <legend className="font-semibold">{r.status === 'confirmed' ? 'Reschedule' : 'Arrangements'}</legend>
          <div className="grid gap-3 md:grid-cols-4">
            <Field id={id('location')} label="Location">
              <select id={id('location')} className={selectClass} value={draft.location} onChange={type('location')}>
                {LOCATIONS.map((l) => <option key={l.key} value={l.key}>{l.admin}</option>)}
              </select>
            </Field>
            <div className="md:col-span-3">
              <Field id={id('address')} label="Agreed location details"><Input id={id('address')} value={draft.agreedLocation} onChange={type('agreedLocation')} /></Field>
            </div>
            <Field id={id('plan')} label="Plan (for duration)">
              <select id={id('plan')} className={selectClass} value={draft.planCode} onChange={(e) => choosePlan(e.target.value)}>
                <option value="">Not chosen</option>
                {Object.entries(PLAN_NAMES).map(([code, name]) => <option key={code} value={code}>{name} ({durationLabel(data.durations[code])})</option>)}
              </select>
            </Field>
            <Field id={id('days')} label="Duration (days)" hint="0.5 is half a day"><Input id={id('days')} type="number" min="0.5" step="0.5" value={draft.days} onChange={type('days')} /></Field>
          </div>
          <div className="grid gap-3 md:grid-cols-4">
            <Field id={id('start-date')} label="Start date"><Input id={id('start-date')} data-testid="input-start-date" type="date" value={draft.startDate}
              onChange={(e) => set({ startDate: e.target.value, endDate: !draft.endDate || draft.endDate < e.target.value ? e.target.value : draft.endDate })} /></Field>
            <Field id={id('start-time')} label="Start time (UK)"><Input id={id('start-time')} type="time" value={draft.startTime} onChange={type('startTime')} /></Field>
            <Field id={id('end-date')} label="Finish date"><Input id={id('end-date')} type="date" value={draft.endDate} onChange={type('endDate')} /></Field>
            <Field id={id('end-time')} label="Finish time (UK)"><Input id={id('end-time')} type="time" value={draft.endTime} onChange={type('endTime')} /></Field>
          </div>
          {draft.location === 'venue' && (
            <div className="grid gap-3 md:grid-cols-4">
              <Field id={id('venue-cost')} label="Agreed venue cost (£)"><Input id={id('venue-cost')} type="number" min="0" step="0.01" value={draft.venueCost}
                onChange={(e) => set({ venueCost: e.target.value, contribution: e.target.value === '' ? '' : String(Math.round(Number(e.target.value) * r.venue_share_percent) / 100) })} /></Field>
              <Field id={id('contribution')} label="Customer contribution (£)" hint={`${r.venue_share_percent}% was accepted`}><Input id={id('contribution')} type="number" min="0" step="0.01" value={draft.contribution} onChange={type('contribution')} /></Field>
            </div>
          )}
        </fieldset>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <Button type="button" variant="outline" disabled={saving} data-testid="button-save-request"
          onClick={() => save({ action: 'save_request', ...base, assignedTo: draft.assignedTo, internalNotes: draft.internalNotes, location: draft.location, preferredDate: draft.preferredDate, preferredEndDate: draft.preferredEndDate })}>
          Save details
        </Button>
        {schedulable && (
          <Button type="button" disabled={saving || !draft.startDate} onClick={confirmWorkshop} data-testid="button-confirm-workshop">
            {r.status === 'confirmed' ? 'Reschedule and email' : 'Confirm and email'}
          </Button>
        )}
        {r.status === 'confirmed' && (
          <>
            <Button type="button" variant="outline" disabled={saving} onClick={() => save({ action: 'resend_confirmation', id: r.id })}>
              {r.confirmation_sent_at ? 'Resend confirmation' : 'Send confirmation'}
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={() => status('completed', 'Mark this workshop as completed?')}>Mark completed</Button>
          </>
        )}
        {r.status === 'pending_review' && <Button type="button" variant="outline" disabled={saving} onClick={() => status('awaiting_customer', 'Mark as awaiting the customer’s response?')}>Awaiting customer</Button>}
        {r.status === 'awaiting_customer' && <Button type="button" variant="outline" disabled={saving} onClick={() => status('pending_review', 'Move back to pending review?')}>Back to pending review</Button>}
        {pending && <Button type="button" variant="outline" disabled={saving} onClick={() => status('declined', 'Decline this request? No email is sent.')}>Decline</Button>}
        {['declined', 'cancelled'].includes(r.status) && <Button type="button" variant="outline" disabled={saving} onClick={() => status('pending_review', 'Reopen this request?')}>Reopen</Button>}
        {schedulable && (
          <span className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="destructive" disabled={saving}
              onClick={() => status('cancelled', 'Cancel this? The date is released. No email or charge is sent.', { byCustomer: draft.byCustomer, receivedAt: draft.receivedAt || undefined })}>
              {r.status === 'confirmed' ? 'Cancel workshop' : 'Cancel request'}
            </Button>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={draft.byCustomer} onCheckedChange={(v) => set({ byCustomer: v === true })} />
              Customer asked to cancel
            </label>
            {r.status === 'confirmed' && draft.byCustomer && (
              <label className="flex items-center gap-2 text-sm">
                Received
                <Input type="datetime-local" className="w-52" aria-label="When the cancellation was received" onChange={(e) => set({ receivedAt: e.target.value ? new Date(e.target.value).toISOString() : '' })} />
              </label>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

function Requests({ data, save, saving, selected, onOpen }) {
  const [filter, setFilter] = useState('all');
  const rows = data.requests.filter((r) => filter === 'all' || (filter === 'review' ? needsReview(r) : r.status === filter));
  const current = data.requests.find((r) => r.id === selected);
  const review = data.requests.filter(needsReview).length;
  return (
    <div className="space-y-4">
      {review > 0 && (
        <Alert variant="destructive"><AlertDescription>
          {review} late cancellation{review === 1 ? '' : 's'} to review. <button type="button" className="underline" onClick={() => setFilter('review')}>Show</button>
        </AlertDescription></Alert>
      )}
      <div className="max-w-xs">
        <Field id="request-filter" label="Show">
          <select id="request-filter" className={selectClass} value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All requests</option>
            <option value="review">Late cancellations to review</option>
            {Object.entries(STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </Field>
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">No requests to show.</p> : (
        <div className="max-h-96 overflow-auto rounded-md border">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-muted">
              <tr>{['Organisation', 'Contact', 'Preferred date', 'Location', 'Requested', 'Status', 'Assigned'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`border-t ${r.id === selected ? 'bg-primary/10' : ''}`}>
                  <td className="px-3 py-2"><button type="button" className="text-left font-medium underline" onClick={() => onOpen(r.id)} data-testid={`button-request-${r.reference}`}>{r.organisation_name}</button></td>
                  <td className="px-3 py-2">{r.full_name}<span className="block text-xs text-muted-foreground">{r.email}</span></td>
                  <td className="px-3 py-2">{r.preferred_date ? dateRange(r.preferred_date, r.preferred_end_date) : 'No date'}</td>
                  <td className="px-3 py-2">{LOCATIONS.find((l) => l.key === r.location)?.admin}</td>
                  <td className="px-3 py-2">{new Date(r.created_at).toLocaleDateString('en-GB', { timeZone: 'Europe/London' })}</td>
                  <td className="px-3 py-2"><Badge variant="secondary">{needsReview(r) ? 'Cancelled: review' : STATUSES[r.status]}</Badge></td>
                  <td className="px-3 py-2">{r.assigned_to || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {current && <RequestDetail key={`${current.id}-${current.revision}`} request={current} data={data} save={save} saving={saving} />}
    </div>
  );
}

function Settings({ settings, save, saving }) {
  const [draft, setDraft] = useState(() => ({ ...settings, emails: settings.notificationEmails.join('\n'), fee: fromMinor(settings.feeMinor) }));
  const type = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const number = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value === '' ? '' : Number(e.target.value) }));
  const { emails, fee, ...rest } = draft;
  const value = { ...rest, feeMinor: toMinor(fee), notificationEmails: emails.split(/[\s,;]+/).filter(Boolean) };
  const problem = validateSettings(value);
  const numberField = (key, label, hint) => (
    <Field id={`setting-${key}`} label={label} hint={hint}>
      <Input id={`setting-${key}`} data-testid={`input-setting-${key}`} type="number" min="0" step="1" value={draft[key]} onChange={number(key)} />
    </Field>
  );
  const textField = (key, label, hint) => (
    <Field id={`setting-${key}`} label={label} hint={hint}>
      <Input id={`setting-${key}`} value={draft[key]} onChange={type(key)} />
    </Field>
  );
  return (
    <div className="space-y-4">
      {textField('title', 'Page title')}
      <Field id="setting-description" label="Page description"><Textarea id="setting-description" rows={3} value={draft.description} onChange={type('description')} /></Field>
      <Field id="setting-default-plan" label="Plan shown when none is chosen"
        hint="The booking page opens with this plan’s dates, workshop length and terms. Visitors can change it. If it is not published, the first published plan is used.">
        <select id="setting-default-plan" data-testid="select-default-plan" className={selectClass} value={draft.defaultPlan}
          onChange={type('defaultPlan')}>
          {draft.defaultPlan === '' && <option value="">The first published plan</option>}
          {Object.entries(PLAN_NAMES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </Field>
      <Field id="setting-terms" label="Terms and conditions"
        hint="Used unless a plan has its own under Offering and packages. Start a heading with ## . {{venue_share}}, {{cancellation_days}} and {{cancellation_fee}} are filled in from the figures below. Each request keeps the version it accepted.">
        <Textarea id="setting-terms" data-testid="input-setting-terms" rows={14} value={draft.terms} onChange={type('terms')} />
      </Field>
      <div className="grid gap-3 md:grid-cols-3">
        {numberField('noticeDays', 'Cancellation notice (days)')}
        <Field id="setting-fee" label="Late cancellation charge (£, before VAT)"><Input id="setting-fee" type="number" min="0" step="0.01" value={fee} onChange={type('fee')} /></Field>
        {numberField('venueShare', 'Customer share of venue cost (%)')}
        {numberField('minNoticeDays', 'Minimum advance booking (days)')}
        {textField('contactEmail', 'Contact email shown to customers')}
        {textField('privacyUrl', 'Privacy notice link', 'The page shows no link until this is set.')}
      </div>
      <Field id="setting-emails" label="Send new request notifications to" hint="One email address per line">
        <Textarea id="setting-emails" data-testid="input-setting-emails" rows={3} value={emails} onChange={type('emails')} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={saving || Boolean(problem)} onClick={() => save({ action: 'save_settings', settings: value })} data-testid="button-save-workshop-settings">Save settings</Button>
        {problem && <p className="text-sm text-destructive" role="status">{problem}</p>}
      </div>
    </div>
  );
}

/** `section` is 'availability', 'requests' or 'settings'. */
export default function LaunchWorkshopSections({ section, onSection, selected, onSelect }) {
  const { toast } = useToast();
  const client = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: [URL],
    queryFn: async () => {
      const response = await fetch(URL, { credentials: 'include' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Workshops could not be loaded');
      return body;
    },
  });
  const mutation = useMutation({
    mutationFn: async (payload) => {
      const response = await fetch(URL, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Could not save');
      return body;
    },
    onSuccess: (body) => {
      if (body.emailSent === false) toast({ title: 'Saved, but the email was not sent', description: 'Use “Send confirmation” to try again.', variant: 'destructive' });
      else toast({ title: body.emailSent ? 'Saved and emailed' : 'Saved' });
    },
    onError: (e) => toast({ title: 'Not saved', description: e.message, variant: 'destructive' }),
    onSettled: () => client.invalidateQueries({ queryKey: [URL] }),
  });
  const save = async (payload) => {
    try { await mutation.mutateAsync(payload); return true; } catch { return false; }
  };

  if (isLoading) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;
  if (error) return <Alert variant="destructive"><AlertDescription>{error.message}</AlertDescription></Alert>;
  if (!data.installed) return <Alert><AlertDescription>The workshop booking database update has not been installed yet.</AlertDescription></Alert>;

  const open = (id) => { onSelect(id); onSection('requests'); };
  const shared = { data, save, saving: mutation.isPending };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Booking page: <a className="underline" href={WORKSHOP_PATH} target="_blank" rel="noreferrer">{WORKSHOP_PATH}</a>
      </p>
      {section === 'availability' && <Availability {...shared} onOpen={open} />}
      {section === 'requests' && <Requests {...shared} selected={selected} onOpen={onSelect} />}
      {section === 'settings' && <Settings key={data.settings.revision} settings={data.settings} save={save} saving={mutation.isPending} />}
    </div>
  );
}

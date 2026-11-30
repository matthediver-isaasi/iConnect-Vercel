import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BADGE_FIELDS, requiredBadgeFields } from '../../../../shared/badgeRenderer/contract.js';
import { badgeTemplatesApi } from '@/lib/badgeTemplatesApi';
import { Field, NativeSelect } from './BadgeElementEditor';

const PREVIEW_DPI = 150;

function useDebounced(value, delay) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function AttendeePicker({ value, onChange }) {
  const [eventKey, setEventKey] = useState(value?.event_key || '');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 300);
  const events = useQuery({ queryKey: ['badge-template-events'], queryFn: () => badgeTemplatesApi.events() });
  const [kind, eventId] = eventKey ? eventKey.split(':') : [null, null];
  const attendees = useQuery({
    queryKey: ['badge-template-attendees', eventKey, debouncedSearch],
    queryFn: () => badgeTemplatesApi.attendees(eventId, kind, debouncedSearch),
    enabled: Boolean(eventId),
  });
  const eventOptions = [{ value: '', label: events.isLoading ? 'Loading events…' : 'Choose an event…' },
    ...(events.data?.events || []).map(event => ({
      value: `${event.kind}:${event.id}`,
      label: `${event.title || 'Untitled event'}${event.start_date ? ` · ${String(event.start_date).slice(0, 10)}` : ''}`,
    }))];
  const list = attendees.data?.attendees || [];
  return (
    <div className="space-y-2">
      {events.error && <p className="text-sm text-red-600">{events.error.message}</p>}
      <NativeSelect value={eventKey} options={eventOptions} onChange={key => { setEventKey(key); onChange(null); }} />
      {eventId && (
        <>
          <Input className="h-9" placeholder="Search by name or booking reference" value={search} onChange={event => setSearch(event.target.value)} />
          {attendees.error && <p className="text-sm text-red-600">{attendees.error.message}</p>}
          <NativeSelect value={value ? `${value.kind}:${value.booking_id}` : ''}
            onChange={key => {
              const [attendeeKind, bookingId] = key.split(':');
              onChange(bookingId ? { type: 'attendee', kind: attendeeKind, booking_id: bookingId, event_key: eventKey } : null);
            }}
            options={[{ value: '', label: attendees.isLoading ? 'Loading attendees…' : list.length ? 'Choose an attendee…' : 'No attendees found' },
              ...list.map(row => ({
                value: `${row.kind}:${row.id}`,
                label: `${[row.attendee_first_name, row.attendee_last_name].filter(Boolean).join(' ') || 'Unnamed'}${row.ticket_class_name ? ` · ${row.ticket_class_name}` : ''}${row.booking_reference ? ` · ${row.booking_reference}` : ''}`,
              }))]} />
          {list.length === 100 && <p className="text-xs text-slate-500">Showing the first 100 matches. Search to narrow the list.</p>}
        </>
      )}
    </div>
  );
}

/**
 * Live preview rendered by the server with the shared badge renderer, i.e.
 * the exact pixels/PDF the print path produces.
 */
export function BadgePreviewPanel({ templateId, definition, version = null, templateName }) {
  const [mode, setMode] = useState('test');
  const [testValues, setTestValues] = useState({});
  const [attendee, setAttendee] = useState(null);
  const [target, setTarget] = useState('preview');
  const [image, setImage] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);
  const urlRef = useRef(null);

  const source = useMemo(() => (mode === 'test' ? { type: 'test', values: testValues } : attendee), [mode, testValues, attendee]);
  const requestBody = useMemo(() => ({ definition: version == null ? definition : undefined, version, source, target }),
    [definition, version, source, target]);
  const debounced = useDebounced(requestBody, 450);
  const usedFields = useMemo(() => {
    try { return requiredBadgeFields(definition); } catch { return []; }
  }, [definition]);

  useEffect(() => {
    if (mode === 'attendee' && !debounced.source) { setError(null); return undefined; }
    let cancelled = false;
    setLoading(true);
    // PNG is the print raster. If this server has no rasteriser fonts, fall
    // back to the SVG from the same layout (the browser draws the text).
    badgeTemplatesApi.render(templateId, { ...debounced, format: 'png', dpi: PREVIEW_DPI })
      .catch(err => {
        if (err.code !== 'BADGE_FONT_UNAVAILABLE') throw err;
        return badgeTemplatesApi.render(templateId, { ...debounced, format: 'svg' });
      })
      .then(({ blob, report: nextReport }) => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = url;
        setImage(url); setReport(nextReport); setError(null);
      })
      .catch(err => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [templateId, debounced, mode, nonce]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const download = async format => {
    try {
      const { blob } = await badgeTemplatesApi.render(templateId, { ...requestBody, format });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${(templateName || 'badge').replace(/[^a-z0-9-_ ]/gi, '').trim() || 'badge'}${version ? `-v${version}` : '-draft'}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { toast.error(err.message); }
  };

  const width = Number(definition?.width_mm) || 86;
  const height = Number(definition?.height_mm) || 120;
  const flags = report ? [
    report.hidden?.length ? `${report.hidden.length} conditional element(s) hidden for this attendee` : null,
    report.omitted_preprinted?.length ? `${report.omitted_preprinted.length} pre-printed element(s) left off the printer output` : null,
    report.shrunk?.length ? `Text shrunk to fit: ${report.shrunk.join(', ')}` : null,
    report.truncated?.length ? `Text cut off: ${report.truncated.join(', ')}` : null,
    report.empty_qr?.length ? 'QR code is empty for this attendee' : null,
    ...(report.notes || []),
  ].filter(Boolean) : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Preview data">
          {[['test', 'Test data'], ['attendee', 'Real attendee']].map(([value, label]) => (
            <button key={value} type="button" onClick={() => setMode(value)}
              className={`rounded px-3 py-1 text-sm ${mode === value ? 'bg-slate-900 text-white' : 'text-slate-700'}`}>{label}</button>
          ))}
        </div>
        <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="Output">
          {[['preview', 'Whole badge'], ['print', 'Printer output']].map(([value, label]) => (
            <button key={value} type="button" onClick={() => setTarget(value)}
              className={`rounded px-3 py-1 text-sm ${target === value ? 'bg-slate-900 text-white' : 'text-slate-700'}`}>{label}</button>
          ))}
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={() => setNonce(n => n + 1)} aria-label="Refresh preview"><RefreshCw className="h-4 w-4" /></Button>
      </div>

      <div className="flex min-h-[320px] items-center justify-center rounded-lg border bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] bg-[length:16px_16px] p-4">
        {error ? <p className="max-w-sm text-center text-sm text-red-600">{error}</p>
          : mode === 'attendee' && !attendee ? <p className="text-sm text-slate-500">Choose an event and attendee to preview their badge.</p>
            : image ? (
              <img src={image} alt="Badge preview" className={`max-h-[560px] max-w-full shadow-lg ring-1 ring-slate-300 transition-opacity ${loading ? 'opacity-60' : ''}`}
                style={{ aspectRatio: `${width} / ${height}`, width: width >= height ? '100%' : 'auto', height: width >= height ? 'auto' : '520px' }} />
            ) : <p className="text-sm text-slate-500">Rendering…</p>}
      </div>
      <p className="text-xs text-slate-500">
        {width} × {height} mm{report?.dpi ? ` · shown at ${report.dpi} dpi (${report.pixel_width} × ${report.pixel_height} px)` : ''}
        {target === 'print' ? ' · printer output for the print profile' : ''}
      </p>
      {flags.length > 0 && (
        <ul className="space-y-1 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          {flags.map(flag => <li key={flag}>{flag}</li>)}
        </ul>
      )}
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => download('pdf')}><Download className="mr-1 h-4 w-4" />PDF</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => download('png')}><Download className="mr-1 h-4 w-4" />PNG (print DPI)</Button>
      </div>

      {mode === 'attendee' ? <AttendeePicker value={attendee} onChange={setAttendee} /> : (
        <details className="rounded-md border p-3" open>
          <summary className="cursor-pointer text-sm font-medium">Test data used by this template</summary>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {BADGE_FIELDS.filter(field => usedFields.includes(field.key)).map(field => (
              <Field key={field.key} label={field.label}>
                <Input className="h-9" value={testValues[field.key] ?? field.sample}
                  onChange={event => setTestValues(values => ({ ...values, [field.key]: event.target.value }))} />
              </Field>
            ))}
            {!usedFields.length && <p className="text-xs text-slate-500">This template does not use any attendee fields yet.</p>}
          </div>
        </details>
      )}
    </div>
  );
}

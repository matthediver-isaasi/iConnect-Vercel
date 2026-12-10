import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

export function buildSyncSpeakersUrl(eventId, { agendaItemId, sessionId } = {}) {
  const params = new URLSearchParams();
  if (agendaItemId) params.set('agendaItemId', agendaItemId);
  if (sessionId) params.set('sessionId', sessionId);
  const query = params.toString();
  return `/api/events/${encodeURIComponent(eventId)}/sync-speakers${query ? `?${query}` : ''}`;
}

export async function fetchEventSpeakerSyncStatus(eventId, options = {}) {
  const response = await fetch(buildSyncSpeakersUrl(eventId, options), {
    credentials: 'include',
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Panelist status unavailable');
  return data;
}

async function postEventSpeakerSync(eventId, options = {}) {
  const response = await fetch(buildSyncSpeakersUrl(eventId, options), {
    method: 'POST',
    credentials: 'include',
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Panelist synchronisation could not start');
  return data;
}

export async function synchroniseEventSpeakers(eventId, options = {}) {
  const data = await postEventSpeakerSync(eventId, options);
  return data.job;
}

export default function ZoomSpeakerSyncStatus({
  eventId,
  webinarId,
  agendaItemId = null,
  sessionId = null,
  onStatusChange = null,
  compact = false,
}) {
  const [job, setJob] = useState(null);
  const [summary, setSummary] = useState(null);
  const [attentionSpeakers, setAttentionSpeakers] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  useEffect(() => {
    if (!eventId || !webinarId) {
      setJob(null);
      setSummary(null);
      setAttentionSpeakers([]);
      setError('');
      onStatusChangeRef.current?.(null);
      return;
    }
    let active = true;
    let timer;
    setJob(null);
    setSummary(null);
    setAttentionSpeakers([]);
    setError('');
    const load = async () => {
      try {
        const data = await fetchEventSpeakerSyncStatus(eventId, { agendaItemId, sessionId });
        if (active) {
          setJob(data.job ?? null);
          setSummary(data.summary ?? null);
          setAttentionSpeakers(Array.isArray(data.attentionSpeakers) ? data.attentionSpeakers : []);
          setError('');
          onStatusChangeRef.current?.(data);
        }
      } catch (e) {
        if (active) setError(e.message);
      }
      if (active) timer = setTimeout(load, 5000);
    };
    load();
    return () => { active = false; clearTimeout(timer); };
  }, [eventId, webinarId, agendaItemId, sessionId]);

  if (!eventId || !webinarId) return null;

  const retry = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await postEventSpeakerSync(eventId, { agendaItemId, sessionId });
      setJob(data.job ?? null);
      setSummary(data.summary ?? null);
      setAttentionSpeakers(Array.isArray(data.attentionSpeakers) ? data.attentionSpeakers : []);
      onStatusChangeRef.current?.(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={compact ? 'mt-2 space-y-1.5 text-xs' : 'mt-3 space-y-2 text-sm'} data-testid="zoom-speaker-sync">
      <p role="status">
        {busy
          ? 'Synchronising speakers with Zoom…'
          : job?.status === 'completed'
            ? 'Event speakers are synchronised with Zoom panelists.'
            : job?.status === 'running'
              ? 'Speaker synchronisation is running.'
              : job?.status === 'pending'
                ? 'Speaker synchronisation is queued. It continues after you leave this page.'
                : job?.status === 'attention'
                  ? 'Speaker synchronisation needs attention.'
                  : 'Speaker synchronisation has not been checked yet.'}
      </p>
      {summary && (
        <div className="space-y-1" data-testid="zoom-speaker-sync-summary">
          <p data-testid="zoom-speaker-sync-total">Selected speakers: {summary.total}</p>
          <p data-testid="zoom-speaker-sync-counts">
            Registered in Zoom: {summary.registered}; not yet registered: {summary.notRegistered}; missing/invalid email: {summary.missingEmail}; missing speaker records: {summary.missingSpeaker}
            {summary.missingName > 0 ? `; missing name: ${summary.missingName}` : ''}.
          </p>
        </div>
      )}
      {attentionSpeakers.length > 0 && (
        <div
          className="rounded border border-amber-200 bg-amber-50/70 p-2 space-y-1 text-amber-900"
          data-testid="zoom-speaker-sync-attention-list"
        >
          <p className="font-medium">Speakers needing attention:</p>
          <ul className="list-disc pl-4 space-y-0.5">
            {attentionSpeakers.map((sp) => (
              <li key={sp.id}>
                <span className="font-medium">
                  {sp.name || `Deleted speaker (${String(sp.id).slice(0, 8)}…)`}
                </span>
                {' — '}
                {sp.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(error || job?.last_error) && <p role="alert">{error || job.last_error}</p>}
      <p>Panelists added directly in Zoom are preserved. Save speaker changes before synchronising.</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy || job?.status === 'running'}
        onClick={retry}
      >
        {busy ? 'Synchronising…' : 'Synchronise speakers'}
      </Button>
    </div>
  );
}

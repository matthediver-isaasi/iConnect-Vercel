import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<html><body></body></html>', { url: 'http://localhost' });
for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'MutationObserver']) {
  Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const React = (await import('react')).default;
globalThis.React = React;
const { act } = React;
const { createRoot } = await import('react-dom/client');
const { default: Status, buildSyncSpeakersUrl } = await import('./ZoomSpeakerSyncStatus.jsx');
const { default: SpeakerZoomStatusIcon, resolveSpeakerZoomStatus } = await import('./SpeakerZoomStatusIcon.jsx');

after(() => dom.window.close());

test('shows retryable status, completes sync, and never automatically sends a POST', async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push(options.method || 'GET');
    return {
      ok: true,
      json: async () => ({
        job: options.method === 'POST'
          ? { status: 'completed' }
          : { status: 'attention', last_error: 'Missing speaker email' },
      }),
    };
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Status eventId="event" webinarId="webinar" />));
    assert.match(container.textContent, /Missing speaker email/);
    assert.deepEqual(calls, ['GET']);
    await act(async () => container.querySelector('button').click());
    assert.deepEqual(calls, ['GET', 'POST']);
    assert.match(container.textContent, /are synchronised/);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    globalThis.fetch = original;
  }
});

test('renders structured speaker sync summary, attention list, and forwards status changes', async () => {
  const original = globalThis.fetch;
  const requestedUrls = [];
  const updates = [];
  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    return {
      ok: true,
      json: async () => ({
        job: { status: 'attention', last_error: 'Some selected speakers are missing a name or valid email, or no longer exist.' },
        summary: {
          total: 4,
          registered: 1,
          notRegistered: 1,
          missingEmail: 1,
          missingName: 0,
          missingSpeaker: 1,
          uncertain: 0,
        },
        speakersById: {
          'sp-1': { id: 'sp-1', name: 'Dr Ada', email: 'ada@example.test', status: 'registered', registered: true, reason: null },
          'sp-2': { id: 'sp-2', name: 'Prof No Email', email: null, status: 'missing_email', registered: false, reason: 'Missing email address' },
          'sp-3': { id: 'sp-3', name: null, email: null, status: 'missing_speaker', registered: false, reason: 'Speaker record no longer exists' },
        },
        attentionSpeakers: [
          { id: 'sp-2', name: 'Prof No Email', status: 'missing_email', registered: false, reason: 'Missing email address' },
          { id: 'sp-3', name: null, status: 'missing_speaker', registered: false, reason: 'Speaker record no longer exists' },
        ],
      }),
    };
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <Status
        eventId="evt-1"
        webinarId="web-1"
        sessionId="sess-9"
        onStatusChange={(data) => updates.push(data)}
      />
    ));
    assert.equal(requestedUrls[0], '/api/events/evt-1/sync-speakers?sessionId=sess-9');
    assert.match(container.textContent, /Selected speakers: 4/);
    assert.match(
      container.textContent,
      /Registered in Zoom: 1; not yet registered: 1; missing\/invalid email: 1; missing speaker records: 1\./
    );
    assert.match(container.textContent, /Speakers needing attention:/);
    assert.match(container.textContent, /Prof No Email — Missing email address/);
    assert.match(container.textContent, /Deleted speaker \(sp-3…\) — Speaker record no longer exists/);
    assert.equal(updates.at(-1)?.speakersById?.['sp-1']?.status, 'registered');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    globalThis.fetch = original;
  }
});

test('buildSyncSpeakersUrl encodes event, agendaItemId, and sessionId cleanly', () => {
  assert.equal(buildSyncSpeakersUrl('evt-1'), '/api/events/evt-1/sync-speakers');
  assert.equal(buildSyncSpeakersUrl('evt-1', { agendaItemId: 'ag-2' }), '/api/events/evt-1/sync-speakers?agendaItemId=ag-2');
  assert.equal(buildSyncSpeakersUrl('evt-1', { sessionId: 'sess-3' }), '/api/events/evt-1/sync-speakers?sessionId=sess-3');
});

test('SpeakerZoomStatusIcon renders accessible video status indicators for registered, not registered, and blocked speakers', async () => {
  const statusBySpeakerId = {
    'sp-reg': { id: 'sp-reg', status: 'registered', registered: true },
    'sp-unc': { id: 'sp-unc', status: 'uncertain', registered: true },
    'sp-pend': { id: 'sp-pend', status: 'not_registered', registered: false },
    'sp-mail': { id: 'sp-mail', status: 'missing_email', registered: false },
    'sp-del': { id: 'sp-del', status: 'missing_speaker', registered: false },
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <div>
        <SpeakerZoomStatusIcon speakerId="sp-reg" speaker={{ id: 'sp-reg', full_name: 'Reg', email: 'r@e.test' }} statusBySpeakerId={statusBySpeakerId} />
        <SpeakerZoomStatusIcon speakerId="sp-unc" speaker={{ id: 'sp-unc', full_name: 'Unc', email: 'u@e.test' }} statusBySpeakerId={statusBySpeakerId} />
        <SpeakerZoomStatusIcon speakerId="sp-pend" speaker={{ id: 'sp-pend', full_name: 'Pend', email: 'p@e.test' }} statusBySpeakerId={statusBySpeakerId} />
        <SpeakerZoomStatusIcon speakerId="sp-mail" speaker={{ id: 'sp-mail', full_name: 'Mail', email: '' }} statusBySpeakerId={statusBySpeakerId} />
        <SpeakerZoomStatusIcon speakerId="sp-del" speaker={null} statusBySpeakerId={statusBySpeakerId} />
        <SpeakerZoomStatusIcon speakerId="sp-unsaved" speaker={{ id: 'sp-unsaved', full_name: 'New', email: 'new@e.test' }} unsaved />
      </div>
    ));
    const reg = container.querySelector('[data-testid="speaker-zoom-status-sp-reg"]');
    const unc = container.querySelector('[data-testid="speaker-zoom-status-sp-unc"]');
    const pend = container.querySelector('[data-testid="speaker-zoom-status-sp-pend"]');
    const mail = container.querySelector('[data-testid="speaker-zoom-status-sp-mail"]');
    const del = container.querySelector('[data-testid="speaker-zoom-status-sp-del"]');
    const unsaved = container.querySelector('[data-testid="speaker-zoom-status-sp-unsaved"]');

    assert.equal(reg.getAttribute('data-zoom-status'), 'registered');
    assert.match(reg.getAttribute('aria-label'), /Registered as Zoom panelist/);
    assert.equal(unc.getAttribute('data-zoom-status'), 'uncertain');
    assert.match(unc.getAttribute('aria-label'), /ownership needs review/);
    assert.equal(pend.getAttribute('data-zoom-status'), 'not_registered');
    assert.match(pend.getAttribute('aria-label'), /Not yet registered/);
    assert.equal(mail.getAttribute('data-zoom-status'), 'missing_email');
    assert.match(mail.getAttribute('aria-label'), /missing email/i);
    assert.equal(del.getAttribute('data-zoom-status'), 'missing_speaker');
    assert.match(del.getAttribute('aria-label'), /no longer exists/i);
    assert.equal(unsaved.getAttribute('data-zoom-status'), 'not_registered');
    assert.match(unsaved.getAttribute('aria-label'), /save to synchronise/i);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test('resolveSpeakerZoomStatus detects missing/invalid email locally for unsaved speakers', () => {
  assert.equal(resolveSpeakerZoomStatus({ speakerId: '1', speaker: { id: '1', full_name: 'A', email: '' } }).status, 'missing_email');
  assert.equal(resolveSpeakerZoomStatus({ speakerId: '2', speaker: { id: '2', full_name: 'A', email: 'bad' } }).status, 'invalid_email');
  assert.equal(resolveSpeakerZoomStatus({ speakerId: '3', speaker: { id: '3', full_name: '', email: 'a@b.test' } }).status, 'missing_name');
  assert.equal(resolveSpeakerZoomStatus({ speakerId: '4', speaker: null }).status, 'missing_speaker');
});

test('public and member-facing event detail pages never import SpeakerZoomStatusIcon', () => {
  for (const rel of [
    '../../pages/EventDetails.jsx',
    '../../pages/PublicEventDetail.jsx',
    '../../pages/ComplexEventDetails.jsx',
  ]) {
    let text = '';
    try {
      text = readFileSync(new URL(rel, import.meta.url), 'utf8');
    } catch {
      continue;
    }
    assert.doesNotMatch(text, /SpeakerZoomStatusIcon|speaker-zoom-status-/);
  }
});

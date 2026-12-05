import { conferenceUnavailable } from './conferenceAccess.js';
import { conferenceStage, logConferenceFailure } from './conferenceDiagnostics.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const orderedIds = value => [...new Set((Array.isArray(value) ? value : [])
  .filter(id => typeof id === 'string' && UUID.test(id)).map(id => id.toLowerCase()))];
const text = value => typeof value === 'string' && value.trim() ? value.trim() : null;

// Native clients render this as Text, never HTML. Preserve paragraph breaks,
// remove non-content elements, and decode entities without fetching resources.
export function conferenceSpeakerText(value) {
  if (typeof value !== 'string') return null;
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return text(value.replace(/<(script|style|iframe|object|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (match, entity) => {
      if (entity[0] !== '#') return entities[entity.toLowerCase()] ?? match;
      const hex = entity[1].toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code) : '';
    }).replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n'));
}

function avatarUrl(value) {
  const url = text(value);
  if (!url || /[\u0000-\u0020\\]/.test(url)) return null;
  try {
    const parsed = new URL(url, 'https://native.invalid');
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    return /^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url) ? url : null;
  } catch { return null; }
}

function profile(row) {
  const email = text(row.email);
  return {
    id: row.id.toLowerCase(), fullName: conferenceSpeakerText(row.full_name) || 'Speaker',
    email: email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : null,
    jobTitle: conferenceSpeakerText(row.job_title),
    organisation: conferenceSpeakerText(row.organization),
    avatarUrl: avatarUrl(row.profile_photo_url), biography: conferenceSpeakerText(row.biography),
  };
}

async function load(db, viewer, { type, eventId, entries }, readRows, signal) {
  const read = async build => {
    signal.throwIfAborted();
    const rows = await readRows(() => build().abortSignal(signal));
    signal.throwIfAborted();
    return rows;
  };
  const metadata = await read(() => db.from(type === 'simple' ? 'event' : 'complex_event')
    .select(`id,tenant_id,speaker_display_mode${type === 'simple' ? ',speaker_ids,is_training' : ''}`)
    .eq('tenant_id', viewer.tenantId).eq('id', eventId));
  if (metadata.length !== 1 || metadata[0].id !== eventId || metadata[0].tenant_id !== viewer.tenantId) {
    throw conferenceUnavailable('invalid-rows');
  }
  const event = metadata[0];
  if (event.speaker_display_mode === 'hidden') {
    return { speakerProfilesV1: true, speakers: [], eventSpeakerIds: [], entrySpeakerIds: new Map() };
  }
  // Training agenda assignments, not stale parent arrays, are authoritative.
  const parentIds = type === 'simple' && !event.is_training ? orderedIds(event.speaker_ids) : [];
  const ids = entries.filter(e => e.id !== `event:${eventId}`).map(e => e.id);
  const assigned = new Map();
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    const rows = await read(() => db.from(type === 'simple' ? 'event_agenda_item' : 'complex_event_session')
      .select(`id,tenant_id,${type === 'simple' ? 'event_id' : 'complex_event_id'},speaker_ids`)
      .eq('tenant_id', viewer.tenantId).eq(type === 'simple' ? 'event_id' : 'complex_event_id', eventId)
      .in('id', batch));
    if (rows.length !== batch.length || rows.some(row => !batch.includes(row.id) ||
        row.tenant_id !== viewer.tenantId || (row.event_id || row.complex_event_id) !== eventId)) {
      throw conferenceUnavailable('invalid-rows');
    }
    for (const row of rows) assigned.set(row.id, orderedIds(row.speaker_ids));
  }
  const eventIds = orderedIds([...parentIds, ...entries.flatMap(e => assigned.get(e.id) || [])]);
  const speakersById = new Map();
  for (let offset = 0; offset < eventIds.length; offset += 100) {
    const batch = eventIds.slice(offset, offset + 100);
    const rows = await read(() => db.from('speaker')
      .select('id,tenant_id,is_active,full_name,email,job_title,organization,profile_photo_url,biography')
      .eq('tenant_id', viewer.tenantId).eq('is_active', true).in('id', batch));
    for (const row of rows) {
      if (row.tenant_id === viewer.tenantId && row.is_active === true &&
          typeof row.id === 'string' && batch.includes(row.id.toLowerCase())) {
        speakersById.set(row.id.toLowerCase(), profile(row));
      }
    }
  }
  const visible = ids => ids.filter(id => speakersById.has(id));
  return {
    speakerProfilesV1: true, speakers: visible(eventIds).map(id => speakersById.get(id)),
    eventSpeakerIds: visible(eventIds),
    entrySpeakerIds: new Map(entries.map(e => [
      e.id, visible(e.id === `event:${eventId}` ? parentIds : assigned.get(e.id) || []),
    ])),
  };
}

// Optional enrichment must never turn a usable agenda into an outage, or
// disclose a partially verified collection after a failed page/batch.
export async function conferenceSpeakers(db, viewer, context, { readRows, logFailure, timeoutMs = 3000 }) {
  const controller = new AbortController();
  let timer;
  try {
    return await conferenceStage('agenda-speakers', () => Promise.race([
      load(db, viewer, context, readRows, controller.signal),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(conferenceUnavailable('read-failed'));
        }, timeoutMs);
      }),
    ]));
  } catch (error) {
    logConferenceFailure(error, logFailure);
    return { speakerProfilesV1: false, speakers: [], eventSpeakerIds: [], entrySpeakerIds: new Map() };
  } finally { clearTimeout(timer); }
}

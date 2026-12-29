import { packageGate } from './packageGate.js';
import { createHash } from 'node:crypto';
import { signatureResolver } from './cpdCertificateImages.js';
import { renderCpdCertificatePdf } from './cpdCertificatePdf.js';
import { certificateDatePlaceholderValues, eventDateOnly } from '../../shared/eventCpdCertificatePolicy.js';

export const SPEAKER_CERTIFICATE_BUCKET = 'speaker-certificates';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Deliberately no booking, attendee, attendance or points placeholders. The
// member.full_name alias is the existing template library's recipient field;
// it names the speaker and does not assert that an external speaker is a member.
export function speakerCertificateValues(snapshot) {
  const start = snapshot.agenda_start_date || snapshot.event_start_date;
  const end = snapshot.agenda_end_date || snapshot.event_end_date;
  return {
    ...certificateDatePlaceholderValues({
      start_date: eventDateOnly(start, snapshot.event_timezone || 'Europe/London'),
      end_date: eventDateOnly(end, snapshot.event_timezone || 'Europe/London'),
    }),
    'speaker.full_name': snapshot.speaker_name || '',
    'speaker.email': snapshot.speaker_email || '',
    'member.full_name': snapshot.speaker_name || '',
    'organisation.name': snapshot.organization || '',
    'event.name': snapshot.event_title || '',
    'cpd.activity_title': snapshot.agenda_item_id
      ? `${snapshot.event_title || ''} — ${snapshot.agenda_description || 'Agenda item'}` : snapshot.event_title || '',
    'event.start_date': snapshot.event_start_date || '',
    'event.end_date': snapshot.event_end_date || '',
    'agenda.id': snapshot.agenda_item_id || '',
    'agenda.description': snapshot.agenda_description || '',
    'agenda.start_date': snapshot.agenda_start_date ? eventDateOnly(snapshot.agenda_start_date, snapshot.event_timezone || 'Europe/London') : '',
    'agenda.end_date': snapshot.agenda_end_date ? eventDateOnly(snapshot.agenda_end_date, snapshot.event_timezone || 'Europe/London') : '',
    'agenda.timezone': snapshot.event_timezone || '',
  };
}

export function speakerCertificateFields(fields, values) {
  return (fields || []).map(({ sample_value, default_value, ...field }) => {
    if (field.field_type !== 'image' && field.missing_policy === 'error'
      && (values[field.placeholder_key] == null || String(values[field.placeholder_key]).trim() === '')) {
      throw new Error(`Required speaker certificate value unavailable: ${field.placeholder_key}`);
    }
    return { ...field, default_value: null, missing_policy: field.missing_policy === 'error' ? 'error' : 'blank' };
  });
}

import { withSpeakerRolloutOperation } from './speakerRolloutControl.js';
import { sendAutomaticSpeakerCertificate } from './automaticSpeakerCertificate.js';

export function syncSpeakerRecognition(db, input) {
  return withSpeakerRolloutOperation(db, 'speaker-recognition-sync', () => syncSpeakerRecognitionImpl(db, input));
}
export function issueSpeakerCertificate(db, row, options) {
  return withSpeakerRolloutOperation(db, 'speaker-certificate', () => issueSpeakerCertificateImpl(db, row, options));
}
export function processSpeakerRecognition(db, options) {
  return withSpeakerRolloutOperation(db, 'speaker-recognition-sweep', () => processSpeakerRecognitionImpl(db, options));
}

async function syncSpeakerRecognitionImpl(db, { tenantId, eventType, eventId }) {
  const { error } = await db.rpc('sync_speaker_recognition', {
    p_tenant: tenantId, p_type: eventType, p_event: eventId,
  });
  if (error) throw new Error(`Speaker recognition reconciliation failed: ${error.message}`);
}

async function isStorageObjectNotFound(storageError) {
  if (!storageError) return false;
  const directStatus = String(storageError.statusCode || storageError.status || '');
  const directMessage = String(storageError.message || '');
  if (directStatus === '404'
    || storageError.error === 'not_found'
    || storageError.code === 'NoSuchKey'
    || (directStatus === '400' && /^(Object not found|The resource was not found)$/i.test(directMessage))) {
    return true;
  }
  const response = storageError.originalError;
  if (response && typeof response.clone === 'function') {
    const httpStatus = Number(response.status);
    if (httpStatus === 400 || httpStatus === 404) {
      try {
        const body = await response.clone().json();
        const embeddedStatus = String(body?.statusCode || '');
        const embeddedMessage = String(body?.message || '');
        const exactNotFound = body?.code === 'NoSuchKey'
          || (embeddedStatus === '404' && /^(Object not found|The resource was not found)$/i.test(embeddedMessage));
        if (exactNotFound && (body?.error === 'not_found' || body?.code === 'NoSuchKey' || embeddedStatus === '404')) {
          return true;
        }
      } catch {
        // Non-JSON or unreadable response is never proof of object absence.
      }
    }
  }
  return false;
}

// Uploads are create-only at a deterministic key. A crash after upload recovers
// the original bytes, never renders over or replaces an issued artifact.
async function issueSpeakerCertificateImpl(db, row, { render = renderCpdCertificatePdf } = {}) {
  if (row.status !== 'active' || !['pending', 'error'].includes(row.certificate_status) || !row.certificate_template_id) return false;
  const path = `${row.tenant_id}/${row.id}.pdf`;
  const bucket = db.storage.from(SPEAKER_CERTIFICATE_BUCKET);
  try {
    let { data: stored, error: storageError } = await bucket.download(path);
    let bytes;
    if (stored) {
      bytes = Buffer.from(await stored.arrayBuffer());
    } else {
      // Only a not-found can justify rendering. Transient/authorization storage
      // failures must not be silently treated as an absent immutable artifact.
      if (storageError && !(await isStorageObjectNotFound(storageError))) {
        throw new Error('Could not check the private speaker certificate artifact');
      }
      const template = row.snapshot?.template;
      if (!template || template.status !== 'active' || template.tenant_id !== row.tenant_id
        || template.source_bucket !== 'private-uploads'
        || !template.source_path?.startsWith(`${row.tenant_id}/`) || !template.source_sha256) {
        throw new Error('The selected active workspace-private speaker certificate template is unavailable');
      }
      const source = await db.storage.from('private-uploads').download(template.source_path);
      if (source.error || !source.data) throw new Error('The private speaker certificate template PDF is unavailable');
      const sourceBytes = Buffer.from(await source.data.arrayBuffer());
      if (digest(sourceBytes) !== template.source_sha256) throw new Error('The snapshotted speaker certificate template source has changed');
      const values = speakerCertificateValues(row.snapshot);
      const fields = speakerCertificateFields(row.snapshot.placeholders, values);
      bytes = Buffer.from(await render(sourceBytes, fields, values, { resolveImage: signatureResolver(db, template) }));
      const uploaded = await bucket.upload(path, bytes, { contentType: 'application/pdf', upsert: false, cacheControl: '0' });
      if (uploaded.error) {
        // Another worker can win this key. Use its immutable bytes only on an
        // actual create conflict, not after arbitrary storage errors.
        if (!['409', '400'].includes(String(uploaded.error.statusCode || uploaded.error.status))
          || !/already exists|duplicate/i.test(uploaded.error.message || '')) throw uploaded.error;
        const winner = await bucket.download(path);
        if (winner.error || !winner.data) throw new Error('The concurrently issued speaker certificate could not be read');
        bytes = Buffer.from(await winner.data.arrayBuffer());
      }
    }
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Stored speaker certificate is not a PDF');
    const { error, data } = await db.rpc('finish_speaker_certificate', {
      p_tenant: row.tenant_id, p_id: row.id, p_path: path, p_sha256: digest(bytes),
    });
    if (error) throw error;
    return data === true;
  } catch (error) {
    const result = await db.from('speaker_recognition')
      .update({ certificate_status: 'error', error: String(error.message || error).slice(0, 500) })
      .eq('tenant_id', row.tenant_id).eq('id', row.id).eq('status', 'active').is('pdf_path', null);
    if (result.error) throw new Error('Failed to record speaker certificate processing error');
    return false;
  }
}

// Independent sweep: completed member badge/voucher event markers never
// suppress certificate retries. The deployment cutoff forbids retrospective
// issuance for events that had already started when this feature was enabled.
async function processSpeakerRecognitionImpl(db, { limit = 20, now = new Date(), autoSend = sendAutomaticSpeakerCertificate } = {}) {
  const summary = { events: 0, issued: 0, emailed: 0, errors: [] };
  const policy = await db.from('speaker_recognition_policy').select('*').eq('singleton', true).single();
  if (policy.error || !policy.data) throw new Error('Speaker recognition migration/policy unavailable');
  const refreshed = await db.rpc('refresh_speaker_recognition_badges');
  if (refreshed.error) summary.errors.push({ error: `Speaker badge evidence refresh failed: ${refreshed.error.message}` });
  const training = await db.from('event').select('id,tenant_id').eq('is_training', true)
    .eq('speaker_scope_ready', true).eq('status', 'published')
    .or('event_state.is.null,event_state.neq.draft')
    .order('speaker_scope_attempted_at', { ascending: true, nullsFirst: true }).order('id').limit(limit);
  if (training.error) throw training.error;
  for (const event of training.data || []) {
    if (!(await packageGate.allows(event.tenant_id, 'speakers-sponsors', { db }))) continue;
    await syncSpeakerRecognition(db, { tenantId: event.tenant_id, eventType: 'event', eventId: event.id });
    summary.events++;
  }
  for (const eventType of ['event', 'complex_event']) {
    const seenIds = new Set();
    let startedQuery = db.from(eventType).select('id,tenant_id')
      .is('speaker_recognition_processed_at', null).not('speaker_award_config', 'is', null)
      .eq('status', 'published').or('event_state.is.null,event_state.neq.draft')
      .gte('start_date', policy.data.starts_at).lte('start_date', now.toISOString())
      .order('start_date').order('id').limit(limit);
    if (eventType === 'event') startedQuery = startedQuery.or('is_training.is.null,is_training.eq.false');
    const startedEvents = await startedQuery;
    if (startedEvents.error) throw startedEvents.error;

    // Also pick up published future events configured for on_assignment certificates.
    let assignmentQuery = db.from(eventType).select('id,tenant_id')
      .is('speaker_recognition_processed_at', null)
      .eq('speaker_award_config->>certificate_timing', 'on_assignment')
      .eq('status', 'published').or('event_state.is.null,event_state.neq.draft')
      .gte('start_date', policy.data.starts_at)
      .order('start_date').order('id').limit(limit);
    if (eventType === 'event') assignmentQuery = assignmentQuery.or('is_training.is.null,is_training.eq.false');
    const assignmentEvents = await assignmentQuery;
    if (assignmentEvents.error) throw assignmentEvents.error;

    for (const event of [...(startedEvents.data || []), ...(assignmentEvents.data || [])]) {
      if (seenIds.has(event.id)) continue;
      seenIds.add(event.id);
      try {
        if (!(await packageGate.allows(event.tenant_id, 'speakers-sponsors', { db }))) continue;
        await syncSpeakerRecognition(db, { tenantId: event.tenant_id, eventType, eventId: event.id });
        summary.events++;
      } catch (error) {
        summary.errors.push({ event_id: event.id, error: error.message });
      }
    }
  }
  // Oldest attempt first prevents a bad template starving the remaining queue.
  const pending = await db.from('speaker_recognition').select('*').eq('status', 'active')
    .in('certificate_status', ['pending', 'error']).order('last_attempt_at', { ascending: true, nullsFirst: true }).order('id').limit(limit);
  if (pending.error) throw pending.error;
  const newlyIssuedIds = new Set();
  for (const row of pending.data || []) {
    const attempt = await db.from('speaker_recognition').update({ last_attempt_at: now.toISOString() })
      .eq('tenant_id', row.tenant_id).eq('id', row.id);
    if (attempt.error) throw attempt.error;
    if (await issueSpeakerCertificate(db, row)) {
      summary.issued++;
      newlyIssuedIds.add(row.id);
      try {
        const delivery = await autoSend(db, {
          ...row,
          certificate_status: 'issued',
          pdf_path: `${row.tenant_id}/${row.id}.pdf`,
        });
        if (delivery?.status === 'accepted') summary.emailed++;
      } catch (error) {
        summary.errors.push({ recognition_id: row.id, error: `Automatic speaker certificate email failed: ${error.message}` });
      }
    }
  }
  // Retry / catch-up automatic emails only for certificates issued at or after
  // auto_email_starts_at, so historical certificates are never emailed retroactively.
  if (policy.data.auto_email_starts_at) {
    const issued = await db.from('speaker_recognition').select('*')
      .eq('status', 'active').eq('certificate_status', 'issued')
      .not('pdf_path', 'is', null)
      .gte('issued_at', policy.data.auto_email_starts_at)
      .order('last_attempt_at', { ascending: true, nullsFirst: true }).order('id').limit(limit);
    if (issued.error) throw issued.error;
    for (const row of issued.data || []) {
      if (newlyIssuedIds.has(row.id)) continue;
      try {
        const delivery = await autoSend(db, row);
        if (delivery?.status === 'accepted') summary.emailed++;
      } catch (error) {
        summary.errors.push({ recognition_id: row.id, error: `Automatic speaker certificate email failed: ${error.message}` });
      }
    }
  }
  return summary;
}
import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../_lib/tenantContext.js';
import { resolveEventEmailSurvey, usesEventSurvey } from '../_lib/campaignEventSurvey.js';
import { validateFollowUpConfig } from '../_lib/eventFollowUpTargets.js';
import { eventEmailAudienceError, normalizeEventEmailAudience } from '../../shared/eventEmailAudience.js';
import { loadEventEmailTickets } from '../_lib/eventEmailAudience.js';
import { scheduleEventFollowUps } from '../_lib/eventFollowUps.js';
import { scheduleReminderEmails, scheduleComplexEventReminderEmails } from '../_lib/scheduleReminders.js';

const FOLLOW_UP_SCHEDULE_FIELDS = [
  'is_enabled', 'follow_up_scope', 'follow_up_delay', 'follow_up_unit',
  'follow_up_attendees_only', 'ticket_audience', 'event_survey_assignment_id', 'subject', 'body', 'cc',
];
const REMINDER_SCHEDULE_FIELDS = [
  'is_enabled', 'timing_type', 'custom_hours_before', 'custom_unit', 'custom_send_at',
  'ticket_audience', 'event_survey_assignment_id', 'subject', 'body', 'cc',
];

function normalizeComparableField(row, field) {
  const val = row?.[field];
  if (field === 'ticket_audience') return normalizeEventEmailAudience(val);
  if (field === 'cc') return typeof val === 'string' ? val.split(',').map(s => s.trim()).filter(Boolean).join(', ') : '';
  if (field === 'is_enabled') return val !== false;
  if (field === 'follow_up_attendees_only') return Boolean(val);
  return val ?? null;
}

function fieldChanged(prev, next, fields) {
  return fields.some(field => JSON.stringify(normalizeComparableField(prev, field)) !== JSON.stringify(normalizeComparableField(next, field)));
}

function detectScheduledEmailChanges(existingEmails, savedEmails, idsToDelete) {
  const prevById = new Map((existingEmails || []).map(row => [row.id, row]));
  const deletedSet = new Set(idsToDelete || []);
  let followUpChanged = false;
  let reminderChanged = false;

  for (const id of deletedSet) {
    const prev = prevById.get(id);
    if (prev?.email_type === 'follow_up') followUpChanged = true;
    if (prev?.email_type === 'reminder') reminderChanged = true;
  }

  for (const saved of savedEmails || []) {
    const prev = prevById.get(saved.id);
    if (saved.email_type === 'follow_up') {
      if (!prev || prev.email_type !== 'follow_up' || fieldChanged(prev, saved, FOLLOW_UP_SCHEDULE_FIELDS)) {
        followUpChanged = true;
      }
    } else if (saved.email_type === 'reminder') {
      if (!prev || prev.email_type !== 'reminder' || fieldChanged(prev, saved, REMINDER_SCHEDULE_FIELDS)) {
        reminderChanged = true;
      }
    }
  }

  return { followUpChanged, reminderChanged };
}

async function handler(req, res) {
  if (!supabase) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  const { eventId } = req.query;

  if (!eventId) {
    return res.status(400).json({ error: 'Event ID is required' });
  }

  const ctx = await getTenantContext(req);
  if (!ctx.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });
  if (!ctx.tenantId || !await hasAdminAccess(ctx)) return res.status(403).json({ error: 'Admin access required' });
  let owned = false;
  let eventTable = null;
  for (const table of ['event', 'complex_event']) {
    const { data, error } = await supabase.from(table).select('id').eq('id', eventId)
      .eq('tenant_id', ctx.tenantId).maybeSingle();
    if (error) return res.status(500).json({ error: 'Unable to verify event ownership' });
    if (data) { owned = true; eventTable = table; break; }
  }
  if (!owned) return res.status(404).json({ error: 'Event not found' });

  if (req.method === 'GET') {
    try {
      const { data, error } = await supabase
        .from('event_email')
        .select('*')
        .eq('event_id', eventId)
        .order('created_at', { ascending: true });

      if (error) {
        console.error('[event-emails] Fetch error:', error);
        return res.status(500).json({ error: 'Failed to fetch email configurations' });
      }

      return res.status(200).json(data || []);
    } catch (err) {
      console.error('[event-emails] Error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  if (req.method === 'PUT') {
    try {
      const { emails, is_complex_event } = req.body;

      if (!Array.isArray(emails)) {
        return res.status(400).json({ error: 'Emails must be an array' });
      }
      if (is_complex_event != null && !!is_complex_event !== (eventTable === 'complex_event')) {
        return res.status(400).json({ error: 'Event type does not match the owned event' });
      }
      // Validate the entire request before deleting or updating any row.
      const needsTickets = emails.some(email => normalizeEventEmailAudience(email?.ticket_audience).mode !== 'all');
      const tickets = needsTickets ? await loadEventEmailTickets(supabase, eventId, eventTable === 'complex_event') : [];
      for (const email of emails) {
        if (!email || typeof email !== 'object') return res.status(400).json({ error: 'Invalid email configuration' });
        const audienceError = eventEmailAudienceError(email.ticket_audience, tickets);
        if (audienceError) return res.status(400).json({ error: audienceError });
        if (email.cc && (typeof email.cc !== 'string' ||
          email.cc.split(',').map(s => s.trim()).filter(Boolean).some(s => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)))) {
          return res.status(400).json({ error: 'Invalid CC email address' });
        }
      }
      try {
        for (const email of emails) validateFollowUpConfig(email);
      } catch (error) { return res.status(400).json({ error: error.message }); }
      const surveyEmails = emails.filter(email => email.event_survey_assignment_id ||
        usesEventSurvey({ subject: email.subject, html_content: email.body }));
      if (surveyEmails.length) {
        const ctx = await getTenantContext(req);
        if (!ctx.isAuthenticated || !ctx.tenantId || !await hasAdminAccess(ctx)) {
          return res.status(403).json({ error: 'Admin access required' });
        }
        const eventType = is_complex_event ? 'complex_event' : 'event';
        const { data: event, error } = await supabase.from(eventType).select('id, tenant_id')
          .eq('id', eventId).eq('tenant_id', ctx.tenantId).maybeSingle();
        if (error || !event) return res.status(404).json({ error: 'Event not found' });
        try {
          for (const email of surveyEmails) {
            await resolveEventEmailSurvey(supabase, { ...email, subject: '{{event_survey_url}}' }, event, eventType);
          }
        } catch (error) {
          return res.status(400).json({ error: error.message });
        }
      }

      const { data: existingEmails, error: fetchError } = await supabase
        .from('event_email')
        .select('*')
        .eq('event_id', eventId);

      if (fetchError) {
        console.error('[event-emails] Fetch existing error:', fetchError);
        return res.status(500).json({ error: 'Failed to fetch existing emails' });
      }

      const existingIds = new Set(existingEmails?.map(e => e.id) || []);
      const incomingIds = new Set(emails.filter(e => !e.isNew).map(e => e.id));

      const idsToDelete = [...existingIds].filter(id => !incomingIds.has(id));
      if (idsToDelete.length > 0) {
        const { data: history, error: historyError } = await supabase.from('scheduled_email')
          .select('id').in('event_email_id', idsToDelete).limit(1);
        if (historyError) return res.status(500).json({ error: 'Unable to check reminder history' });
        if (history?.length) return res.status(409).json({
          error: 'This reminder has scheduling history. Disable it instead of deleting it to preserve delivery history.',
        });
        const { error: deleteError } = await supabase
          .from('event_email')
          .delete()
          .in('id', idsToDelete);

        if (deleteError) {
          console.error('[event-emails] Delete error:', deleteError);
          return res.status(500).json({ error: 'Failed to delete removed email configurations' });
        }
      }

      const ccEmailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      for (const email of emails) {
        if (!email.cc || typeof email.cc !== 'string') continue;
        const parts = email.cc.split(',').map(s => s.trim()).filter(Boolean);
        const invalid = parts.filter(p => !ccEmailRegex.test(p));
        if (invalid.length > 0) {
          return res.status(400).json({
            error: `Invalid CC email address: ${invalid.join(', ')}`
          });
        }
      }

      const savedEmails = [];
      const errors = [];

      for (let i = 0; i < emails.length; i++) {
        const email = emails[i];
        const resolvedUnit = email.timing_type === 'custom' ? (email.custom_unit || 'hours') : null;
        const resolvedSendAt = (email.timing_type === 'custom' && resolvedUnit === 'specific_datetime' && email.custom_send_at)
          ? email.custom_send_at : null;

        const normalizedCc = typeof email.cc === 'string'
          ? email.cc.split(',').map(s => s.trim()).filter(Boolean).join(', ')
          : '';

        const emailData = {
          ticket_audience: normalizeEventEmailAudience(email.ticket_audience),
          event_id: eventId,
          event_survey_assignment_id: email.event_survey_assignment_id || null,
          email_type: email.email_type,
          timing_type: email.timing_type || null,
          custom_hours_before: email.custom_hours_before || null,
          custom_unit: resolvedUnit,
          custom_send_at: resolvedSendAt,
          subject: email.subject,
          body: email.body,
          cc: normalizedCc || null,
          is_enabled: email.is_enabled !== false,
          is_complex_event: eventTable === 'complex_event',
          updated_at: new Date().toISOString()
        };
        if (email.email_type === 'follow_up') {
          Object.assign(emailData, {
            follow_up_scope: email.follow_up_scope, follow_up_delay: email.follow_up_delay,
            follow_up_unit: email.follow_up_unit, timing_type: null,
            custom_hours_before: null, custom_unit: null, custom_send_at: null,
          });
          const prevEmail = existingEmails?.find(e => e.id === email.id);
          if (email.follow_up_attendees_only === true || (prevEmail && Object.prototype.hasOwnProperty.call(prevEmail, 'follow_up_attendees_only'))) {
            emailData.follow_up_attendees_only = Boolean(email.follow_up_attendees_only);
          }
        }

        if (email.isNew || !existingIds.has(email.id)) {
          const { data: inserted, error: insertError } = await supabase
            .from('event_email')
            .insert(emailData)
            .select()
            .single();

          if (insertError) {
            console.error('[event-emails] Insert error:', insertError);
            errors.push({ email_type: email.email_type, error: insertError.message, request_index: i });
            continue;
          }
          savedEmails.push(inserted);
        } else {
          const { data: updated, error: updateError } = await supabase
            .from('event_email')
            .update(emailData)
            .eq('id', email.id)
            .select()
            .single();

          if (updateError) {
            console.error('[event-emails] Update error:', updateError);
            errors.push({ email_type: email.email_type, error: updateError.message, request_index: i });
            continue;
          }
          savedEmails.push(updated);
        }
      }

      if (errors.length > 0) {
        console.error('[event-emails] Failed to save some emails:', errors);
        return res.status(500).json({
          error: `Failed to save ${errors.length} email configuration(s)`,
          details: errors,
          savedEmails
        });
      }

      // Auto-queue eligible future targets when follow-up or reminder settings
      // are created, deleted, or modified. Existing sent/failed rows are never
      // reset, and confirmation-only edits never trigger rescheduling.
      const { followUpChanged, reminderChanged } = detectScheduledEmailChanges(existingEmails, savedEmails, idsToDelete);
      let requeued = 0;
      let bookingsScheduled = 0;
      let bookingsConsidered = 0;
      let preserved = 0;
      let cancelled = 0;
      const schedulingFailures = [];
      const skipped = [];
      const schedulerErrors = [];

      if (followUpChanged) {
        const followUps = await scheduleEventFollowUps(supabase, eventId);
        requeued += followUps.requeued || 0;
        bookingsScheduled = Math.max(bookingsScheduled, followUps.bookingsScheduled || 0);
        bookingsConsidered = Math.max(bookingsConsidered, followUps.bookingsConsidered || 0);
        preserved += followUps.preserved || 0;
        cancelled += followUps.cancelled || 0;
        if (Array.isArray(followUps.schedulingFailures)) schedulingFailures.push(...followUps.schedulingFailures);
        if (Array.isArray(followUps.skipped)) skipped.push(...followUps.skipped);
        if (followUps.error) schedulerErrors.push(followUps.error);
      }

      if (reminderChanged) {
        const reminders = eventTable === 'complex_event'
          ? await scheduleComplexEventReminderEmails(eventId)
          : await scheduleReminderEmails(eventId);
        requeued += reminders.requeued || 0;
        bookingsScheduled = Math.max(bookingsScheduled, reminders.bookingsScheduled || 0);
        bookingsConsidered = Math.max(bookingsConsidered, reminders.bookingsConsidered || 0);
        preserved += reminders.preserved || 0;
        cancelled += reminders.cancelled || 0;
        if (Array.isArray(reminders.schedulingFailures)) schedulingFailures.push(...reminders.schedulingFailures);
        if (Array.isArray(reminders.skipped)) skipped.push(...reminders.skipped);
        if (reminders.error) schedulerErrors.push(reminders.error);
      }

      return res.status(200).json({
        savedEmails,
        errors: [],
        requeued,
        bookingsScheduled,
        bookingsConsidered,
        preserved,
        cancelled,
        schedulingFailures,
        skipped,
        schedulerError: schedulerErrors.length ? schedulerErrors.join('; ') : null,
      });
    } catch (err) {
      console.error('[event-emails] Error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default packageGated(handler);

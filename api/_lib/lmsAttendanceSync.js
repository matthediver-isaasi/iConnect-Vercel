/**
 * LMS Linked Event & Zoom Attendance Integration
 *
 * Connects confirmed attendance at a linked iConnect event or Zoom webinar
 * (from QR check-in or Zoom attendance sync/recompute) to the corresponding
 * learner's LMS lesson progress and triggers idempotent completion evaluation.
 */

import { evaluateEnrolmentCompletion } from './lmsCompletionService.js';

/**
 * Given confirmed attended bookings for an iConnect event or complex event,
 * update linked LMS lesson progress for enrolled learners and evaluate course completion.
 *
 * @param {object} db - Supabase client
 * @param {object} params
 * @param {string} params.tenantId
 * @param {string} params.eventId
 * @param {'event'|'complex_event'} [params.eventKind='event']
 * @param {Array<{bookingId?: string, bookingType?: string, memberId?: string|null, email?: string|null, source?: string, attendedAt?: string}>} params.attendedBookings
 * @param {object} [params.dependencies]
 */
export async function syncLmsAttendanceForEvent(
  db,
  { tenantId, eventId, eventKind = 'event', attendedBookings = [], dependencies = {} }
) {
  if (!db || !tenantId || !eventId || !Array.isArray(attendedBookings) || attendedBookings.length === 0) {
    return { linkedBlocks: 0, matchedEnrolments: 0, completionsTriggered: 0 };
  }

  // Fast-path: check whether any LMS lesson block in this tenant links to this event
  const { data: blocks, error: blkErr } = await db
    .from('lms_lesson_block')
    .select('id, course_id, lesson_id, content')
    .eq('tenant_id', tenantId)
    .eq('block_type', 'event_webinar');
  if (blkErr) {
    if (blkErr.code === '42P01') {
      return { linkedBlocks: 0, matchedEnrolments: 0, completionsTriggered: 0 };
    }
    throw blkErr;
  }

  const normalizedKind = eventKind === 'complex_event' ? 'complex_event' : 'event';
  const matchingBlocks = (blocks || []).filter((blk) => {
    const c = blk.content && typeof blk.content === 'object' ? blk.content : {};
    if (String(c.event_id || '') !== String(eventId)) return false;
    const blockKind = c.event_kind === 'complex_event' ? 'complex_event' : 'event';
    return blockKind === normalizedKind;
  });

  if (matchingBlocks.length === 0) {
    return { linkedBlocks: 0, matchedEnrolments: 0, completionsTriggered: 0 };
  }

  // Resolve member IDs from attendedBookings (explicit memberId or unambiguous tenant member email)
  const memberIds = new Set();
  const emailsToResolve = new Set();
  const attendanceByMemberId = new Map();

  for (const item of attendedBookings) {
    if (item.memberId) {
      const mId = String(item.memberId);
      memberIds.add(mId);
      if (!attendanceByMemberId.has(mId)) attendanceByMemberId.set(mId, item);
    } else if (item.email) {
      emailsToResolve.add(String(item.email).trim().toLowerCase());
    }
  }

  if (emailsToResolve.size > 0) {
    // Query each distinct attendee email with an exact case-insensitive filter
    // instead of scanning the entire tenant member table (avoids PostgREST's 1,000-row cap).
    const membersByEmail = new Map();
    for (const targetEmail of emailsToResolve) {
      const escapedEmail = targetEmail.replace(/[%_\\]/g, '\\$&');
      const { data: matchedMembers, error: memErr } = await db
        .from('member')
        .select('id, email')
        .eq('tenant_id', tenantId)
        .ilike('email', escapedEmail)
        .limit(2);
      if (memErr) throw memErr;

      const exactMatches = (matchedMembers || [])
        .filter((m) => String(m.email || '').trim().toLowerCase() === targetEmail)
        .map((m) => m.id);
      membersByEmail.set(targetEmail, exactMatches);
    }

    for (const item of attendedBookings) {
      if (item.memberId || !item.email) continue;
      const email = String(item.email).trim().toLowerCase();
      const matches = membersByEmail.get(email) || [];
      // Only link when email uniquely identifies a single tenant member
      if (matches.length === 1) {
        const mId = String(matches[0]);
        memberIds.add(mId);
        if (!attendanceByMemberId.has(mId)) attendanceByMemberId.set(mId, item);
      }
    }
  }

  if (memberIds.size === 0) {
    return { linkedBlocks: matchingBlocks.length, matchedEnrolments: 0, completionsTriggered: 0 };
  }

  const courseIds = [...new Set(matchingBlocks.map((b) => b.course_id))];
  const { data: enrolments, error: enrErr } = await db
    .from('lms_enrolment')
    .select('id, course_id, member_id, status')
    .eq('tenant_id', tenantId)
    .in('course_id', courseIds)
    .in('member_id', [...memberIds])
    .eq('status', 'active');
  if (enrErr) throw enrErr;

  if (!enrolments || enrolments.length === 0) {
    return { linkedBlocks: matchingBlocks.length, matchedEnrolments: 0, completionsTriggered: 0 };
  }

  const nowIso = new Date().toISOString();
  const blocksByCourse = new Map();
  for (const blk of matchingBlocks) {
    const list = blocksByCourse.get(blk.course_id) || [];
    list.push(blk);
    blocksByCourse.set(blk.course_id, list);
  }

  let completionsTriggered = 0;
  const evaluatedEnrolments = new Set();

  for (const enrolment of enrolments) {
    const courseBlocks = blocksByCourse.get(enrolment.course_id) || [];
    const evidence = attendanceByMemberId.get(String(enrolment.member_id)) || {};

    // Record attendance evidence on each affected lesson progress row
    const seenLessonIds = new Set();
    for (const blk of courseBlocks) {
      if (seenLessonIds.has(blk.lesson_id)) continue;
      seenLessonIds.add(blk.lesson_id);

      const { data: existingLp } = await db
        .from('lms_lesson_progress')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('enrolment_id', enrolment.id)
        .eq('lesson_id', blk.lesson_id)
        .maybeSingle();

      const nextMeta = {
        ...(existingLp?.metadata && typeof existingLp.metadata === 'object' ? existingLp.metadata : {}),
        event_attendance: {
          event_id: eventId,
          event_kind: normalizedKind,
          booking_id: evidence.bookingId || null,
          source: evidence.source || 'event_attendance',
          attended_at: evidence.attendedAt || nowIso,
          synced_at: nowIso,
        },
      };

      await db.from('lms_lesson_progress').upsert(
        {
          tenant_id: tenantId,
          enrolment_id: enrolment.id,
          course_id: enrolment.course_id,
          lesson_id: blk.lesson_id,
          member_id: enrolment.member_id,
          status: existingLp?.status === 'completed' ? 'completed' : 'in_progress',
          started_at: existingLp?.started_at || nowIso,
          completed_at: existingLp?.completed_at || null,
          last_accessed_at: nowIso,
          completion_source: existingLp?.completion_source || 'event_attendance',
          metadata: nextMeta,
          updated_at: nowIso,
        },
        { onConflict: 'tenant_id,enrolment_id,lesson_id' }
      );
    }

    if (!evaluatedEnrolments.has(enrolment.id)) {
      evaluatedEnrolments.add(enrolment.id);
      const evalRes = await evaluateEnrolmentCompletion(db, tenantId, enrolment.id, {
        actor: {
          actor_kind: 'system',
          actor_id: null,
          actor_name: 'Event Attendance Sync',
        },
        dependencies,
      });
      if (evalRes?.completed && !evalRes?.already_completed) {
        completionsTriggered += 1;
      }
    }
  }

  return {
    linkedBlocks: matchingBlocks.length,
    matchedEnrolments: enrolments.length,
    completionsTriggered,
  };
}

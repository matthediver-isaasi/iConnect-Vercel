/**
 * LMS Scheduled Drip-Content Notification Service
 *
 * Detects newly unlocked date-based (`specific_date`) and days-after-enrolment
 * (`days_after_enrolment`) modules and lessons for opted-in published courses,
 * and sends idempotent unlock emails via the shared emailService.
 *
 * Idempotency:
 *   Each `(tenant_id, enrolment_id, target_type, target_id)` has a UNIQUE constraint
 *   on `lms_drip_notification_log`. The worker inserts a `'claimed'` row BEFORE
 *   calling `sendEmail`, so concurrent or repeated cron invocations can never send
 *   duplicate unlock emails.
 */

import { packageGate } from './packageGate.js';
import {
  isAmbiguousDeliveryFailure,
  sendEmail as defaultSendEmail,
} from './emailService.js';
import { normalizeCompletionRules } from '../../shared/lmsCompletionRequirements.js';

const EMAIL_REGEX = /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Compute the unlock timestamp for a drip-scheduled module or lesson relative to an enrolment.
 * Returns null if the item is not drip-scheduled or was already open at enrolment time.
 */
export function computeDripUnlockTime(item, enrolledAtIso) {
  if (!item || !enrolledAtIso) return null;
  const enrolledAt = new Date(enrolledAtIso);
  if (Number.isNaN(enrolledAt.getTime())) return null;

  const mode = item.availability_mode;
  if (mode === 'days_after_enrolment') {
    const days = Number(item.availability_days_after_enrolment);
    if (!Number.isInteger(days) || days <= 0) return null;
    return new Date(enrolledAt.getTime() + days * DAY_MS);
  }

  if (mode === 'specific_date') {
    if (!item.availability_date) return null;
    const unlockAt = new Date(item.availability_date);
    if (Number.isNaN(unlockAt.getTime())) return null;
    // Content already open before the learner enrolled does not trigger a "newly unlocked" email.
    if (unlockAt.getTime() <= enrolledAt.getTime()) return null;
    return unlockAt;
  }

  return null;
}

export function renderDripUnlockEmail({ courseTitle, targetType, targetTitle, member }) {
  const learnerName =
    [member?.first_name, member?.last_name].filter(Boolean).join(' ').trim() ||
    member?.email ||
    'Learner';
  const kindLabel = targetType === 'module' ? 'module' : 'lesson';
  const subject = `New content unlocked in ${courseTitle}: ${targetTitle}`;
  const html = [
    '<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #0f172a;">',
    `<p>Hi ${escapeHtml(learnerName)},</p>`,
    `<p>A new ${kindLabel} is now available in your course <strong>${escapeHtml(courseTitle)}</strong>:</p>`,
    `<p style="padding: 12px 16px; background: #f8fafc; border-left: 3px solid #4f46e5; margin: 16px 0;"><strong>${escapeHtml(targetTitle)}</strong></p>`,
    '<p>Sign in to your learning portal to continue your course.</p>',
    '</div>',
  ].join('');
  return { subject, html };
}

/**
 * Scan opted-in published courses and send idempotent drip-unlock emails for
 * newly unlocked modules and lessons.
 */
export async function processLmsDripNotifications(
  db,
  { now = new Date(), maxSends = 50, deadlineMs = 45000, dependencies = {} } = {}
) {
  const sendEmailFn = dependencies.sendEmail || defaultSendEmail;
  const startedAt = Date.now();
  const nowDate = now instanceof Date ? now : new Date(now);

  const summary = {
    coursesScanned: 0,
    candidatesFound: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
  };

  // Load published courses across tenants
  const { data: courses, error: courseErr } = await db
    .from('lms_course')
    .select('id, tenant_id, title, status, completion_rules')
    .eq('status', 'published')
    .order('updated_at', { ascending: false });
  if (courseErr) throw courseErr;
  if (!courses || courses.length === 0) return summary;

  // Load tenant default drip settings
  const tenantIds = [...new Set(courses.map((c) => c.tenant_id))];
  const { data: settingsRows, error: setErr } = await db
    .from('lms_tenant_settings')
    .select('tenant_id, default_drip_notifications_enabled')
    .in('tenant_id', tenantIds);
  if (setErr) throw setErr;
  const settingsByTenant = new Map((settingsRows || []).map((s) => [s.tenant_id, s]));

  // Filter to courses opted in to drip notifications
  const unavailable = new Set();
  for (const tenantId of tenantIds) {
    if (!(await packageGate.allows(tenantId, 'learning-cpd', { db }))) unavailable.add(tenantId);
  }
  const optedInCourses = courses.filter((course) => {
    if (unavailable.has(course.tenant_id)) return false;
    const tenantDefaults = settingsByTenant.get(course.tenant_id) || {};
    const rules = normalizeCompletionRules(course.completion_rules, course, tenantDefaults);
    return rules.drip_notifications_enabled === true;
  });

  if (optedInCourses.length === 0) return summary;

  const courseIds = optedInCourses.map((c) => c.id);

  // Load drip-scheduled modules & lessons for opted-in courses
  const [{ data: dripModules, error: modErr }, { data: dripLessons, error: lesErr }] =
    await Promise.all([
      db
        .from('lms_course_module')
        .select('id, tenant_id, course_id, title, availability_mode, availability_days_after_enrolment, availability_date')
        .in('course_id', courseIds)
        .in('availability_mode', ['specific_date', 'days_after_enrolment']),
      db
        .from('lms_lesson')
        .select('id, tenant_id, course_id, title, availability_mode, availability_days_after_enrolment, availability_date')
        .in('course_id', courseIds)
        .in('availability_mode', ['specific_date', 'days_after_enrolment']),
    ]);
  if (modErr) throw modErr;
  if (lesErr) throw lesErr;

  const dripTargetsByCourse = new Map();
  for (const mod of dripModules || []) {
    const list = dripTargetsByCourse.get(mod.course_id) || [];
    list.push({ target_type: 'module', target_id: mod.id, ...mod });
    dripTargetsByCourse.set(mod.course_id, list);
  }
  for (const les of dripLessons || []) {
    const list = dripTargetsByCourse.get(les.course_id) || [];
    list.push({ target_type: 'lesson', target_id: les.id, ...les });
    dripTargetsByCourse.set(les.course_id, list);
  }

  for (const course of optedInCourses) {
    if (summary.sent >= maxSends || Date.now() - startedAt >= deadlineMs) break;

    const targets = dripTargetsByCourse.get(course.id) || [];
    if (targets.length === 0) continue;
    summary.coursesScanned += 1;

    const { data: enrolments, error: enrErr } = await db
      .from('lms_enrolment')
      .select('id, tenant_id, course_id, member_id, status, enrolled_at')
      .eq('tenant_id', course.tenant_id)
      .eq('course_id', course.id)
      .eq('status', 'active');
    if (enrErr) throw enrErr;
    if (!enrolments || enrolments.length === 0) continue;

    const enrolmentIds = enrolments.map((e) => e.id);
    const memberIds = [...new Set(enrolments.map((e) => e.member_id))];

    const [{ data: existingLogs, error: logErr }, { data: members, error: memErr }] =
      await Promise.all([
        db
          .from('lms_drip_notification_log')
          .select('enrolment_id, target_type, target_id, status')
          .eq('tenant_id', course.tenant_id)
          .in('enrolment_id', enrolmentIds),
        db
          .from('member')
          .select('id, first_name, last_name, email')
          .eq('tenant_id', course.tenant_id)
          .in('id', memberIds),
      ]);
    if (logErr) throw logErr;
    if (memErr) throw memErr;

    const loggedKeys = new Set(
      (existingLogs || []).map((r) => `${r.enrolment_id}:${r.target_type}:${r.target_id}`)
    );
    const memberById = new Map((members || []).map((m) => [m.id, m]));

    for (const enrolment of enrolments) {
      if (summary.sent >= maxSends || Date.now() - startedAt >= deadlineMs) break;
      const member = memberById.get(enrolment.member_id);
      const recipient = typeof member?.email === 'string' ? member.email.trim() : '';

      for (const target of targets) {
        if (summary.sent >= maxSends || Date.now() - startedAt >= deadlineMs) break;

        const unlockAt = computeDripUnlockTime(target, enrolment.enrolled_at);
        if (!unlockAt || unlockAt.getTime() > nowDate.getTime()) continue;

        const dedupeKey = `${enrolment.id}:${target.target_type}:${target.target_id}`;
        if (loggedKeys.has(dedupeKey)) {
          summary.skipped += 1;
          continue;
        }
        summary.candidatesFound += 1;

        if (!EMAIL_REGEX.test(recipient)) {
          // Record skipped so we don't repeatedly re-scan an un-emailable member
          const { error: skipErr } = await db.from('lms_drip_notification_log').insert({
            tenant_id: course.tenant_id,
            enrolment_id: enrolment.id,
            course_id: course.id,
            member_id: enrolment.member_id,
            target_type: target.target_type,
            target_id: target.target_id,
            scheduled_for: unlockAt.toISOString(),
            status: 'skipped',
            error_message: 'Member has no valid email address',
            updated_at: nowDate.toISOString(),
          });
          if (skipErr && skipErr.code !== '23505') throw skipErr;
          loggedKeys.add(dedupeKey);
          summary.skipped += 1;
          continue;
        }

        // Atomic claim-before-send via UNIQUE (tenant_id, enrolment_id, target_type, target_id)
        const { data: claimed, error: claimErr } = await db
          .from('lms_drip_notification_log')
          .insert({
            tenant_id: course.tenant_id,
            enrolment_id: enrolment.id,
            course_id: course.id,
            member_id: enrolment.member_id,
            target_type: target.target_type,
            target_id: target.target_id,
            scheduled_for: unlockAt.toISOString(),
            status: 'claimed',
            updated_at: nowDate.toISOString(),
          })
          .select('id')
          .single();

        if (claimErr) {
          if (claimErr.code === '23505') {
            loggedKeys.add(dedupeKey);
            summary.skipped += 1;
            continue;
          }
          throw claimErr;
        }
        loggedKeys.add(dedupeKey);

        try {
          const rendered = renderDripUnlockEmail({
            courseTitle: course.title,
            targetType: target.target_type,
            targetTitle: target.title,
            member,
          });
          const sendRes = await sendEmailFn({
            to: recipient,
            subject: rendered.subject,
            html: rendered.html,
            tenantId: course.tenant_id,
          });

          if (sendRes?.success) {
            const sentAt = new Date().toISOString();
            await db
              .from('lms_drip_notification_log')
              .update({
                status: 'sent',
                sent_at: sentAt,
                provider_message_id: sendRes.messageId || null,
                error_message: null,
                updated_at: sentAt,
              })
              .eq('tenant_id', course.tenant_id)
              .eq('id', claimed.id);
            summary.sent += 1;
          } else {
            const isAmbiguous = Boolean(sendRes?.ambiguousEffect);
            await db
              .from('lms_drip_notification_log')
              .update({
                status: isAmbiguous ? 'claimed' : 'failed',
                error_message: String(sendRes?.error || 'Email send failed').slice(0, 1000),
                updated_at: new Date().toISOString(),
              })
              .eq('tenant_id', course.tenant_id)
              .eq('id', claimed.id);
            summary.failed += 1;
          }
        } catch (err) {
          const isAmbiguous = isAmbiguousDeliveryFailure(err);
          await db
            .from('lms_drip_notification_log')
            .update({
              status: isAmbiguous ? 'claimed' : 'failed',
              error_message: String(err?.message || 'Email send failed').slice(0, 1000),
              updated_at: new Date().toISOString(),
            })
            .eq('tenant_id', course.tenant_id)
            .eq('id', claimed.id);
          summary.failed += 1;
        }
      }
    }
  }

  return summary;
}

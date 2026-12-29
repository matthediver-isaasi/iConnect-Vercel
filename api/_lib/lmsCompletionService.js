/**
 * LMS Completion, CPD Points, Certificates & Historical Preservation Service
 *
 * Handles:
 * - Course Completion tab configuration (CPD points, certificate template, completion email, drip opt-in)
 * - Read-only derived requirements summary directly from Content tab structure
 * - Server-side idempotent completion evaluator across required lessons, Mux video thresholds,
 *   mandatory quizzes, manually marked assignments, and mandatory linked event/Zoom attendance
 * - Immutable completion snapshots so editing/archiving published courses never invalidates
 *   previously earned completions, issued certificates, or CPD awards
 * - Idempotent downstream fulfillment:
 *   1. CPD points into public.member_cpd_points_ledger via record_lms_cpd_points_award RPC
 *   2. Certificate rendering & immutable retention via issued_cpd_certificate pipeline
 *   3. Completion notification email via shared emailService with claim-before-send guard
 */

import { createHash } from 'node:crypto';
import {
  deriveCourseCompletionRequirements,
  normalizeCompletionRules,
} from '../../shared/lmsCompletionRequirements.js';
import {
  getCourseWithStructure,
  getTenantLearningSettings,
  isUuid,
  writeLmsAuditLog,
} from './lmsService.js';
import {
  realCertificatePlaceholders,
  renderAttendeeCertificate,
} from './attendeeCpdCertificate.js';
import {
  loadIssuedCertificate,
  readIssuedCertificate,
  retainIssuedCertificate,
} from './issuedCpdCertificates.js';
import {
  isAmbiguousDeliveryFailure,
  sendEmail as defaultSendEmail,
} from './emailService.js';

const EMAIL_REGEX = /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatLongUtcDate(isoOrDate) {
  const dt = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(dt);
}

function toIsoDateOnly(isoOrDate) {
  const dt = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10);
  return dt.toISOString().slice(0, 10);
}

export function buildLmsCertificateNumber(completionId) {
  const compact = String(completionId || '').replace(/[^a-f0-9]/gi, '').slice(0, 10).toUpperCase();
  return `LMS-${compact || 'CERT'}`;
}

export function buildLmsCertificateKey(completionId) {
  return `lms:${completionId}`;
}

export function normalizeCourseCompletionConfig(body = {}, { currentCourse = {}, tenantDefaults = {} } = {}) {
  const errors = [];
  const baseRules = normalizeCompletionRules(currentCourse.completion_rules, currentCourse, tenantDefaults);

  const cpdEnabled =
    body.cpd_enabled !== undefined ? Boolean(body.cpd_enabled) : baseRules.cpd_enabled;
  let cpdPoints = currentCourse.cpd_points != null ? Number(currentCourse.cpd_points) : null;
  if (body.cpd_points !== undefined) {
    if (body.cpd_points === null || body.cpd_points === '') {
      cpdPoints = null;
    } else {
      const parsed = Number(body.cpd_points);
      if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100000) {
        errors.push('CPD points must be a positive number');
      } else {
        cpdPoints = Math.round(parsed * 100) / 100;
      }
    }
  }
  if (cpdEnabled && (cpdPoints == null || cpdPoints <= 0)) {
    errors.push('Enter positive CPD points when CPD awarding is enabled');
  }
  if (!cpdEnabled) {
    cpdPoints = null;
  }

  const cpdActivityTitle =
    body.cpd_activity_title !== undefined
      ? String(body.cpd_activity_title || '').trim().slice(0, 300)
      : baseRules.cpd_activity_title;

  const certificateEnabled =
    body.certificate_enabled !== undefined
      ? Boolean(body.certificate_enabled)
      : baseRules.certificate_enabled;
  let certificateTemplateId = currentCourse.certificate_template_id || null;
  if (body.certificate_template_id !== undefined) {
    if (body.certificate_template_id === null || body.certificate_template_id === '') {
      certificateTemplateId = null;
    } else if (isUuid(body.certificate_template_id)) {
      certificateTemplateId = body.certificate_template_id;
    } else {
      errors.push('Certificate template ID must be a valid UUID');
    }
  }
  if (certificateEnabled && !certificateTemplateId) {
    errors.push('Select an active CPD certificate template when certificates are enabled');
  }
  if (!certificateEnabled) {
    certificateTemplateId = null;
  }

  const completionEmailEnabled =
    body.completion_email_enabled !== undefined
      ? Boolean(body.completion_email_enabled)
      : baseRules.completion_email_enabled;
  const completionEmailSubject =
    body.completion_email_subject !== undefined
      ? String(body.completion_email_subject || '').trim().slice(0, 240)
      : baseRules.completion_email_subject;
  const completionEmailBody =
    body.completion_email_body !== undefined
      ? String(body.completion_email_body || '').trim().slice(0, 20000)
      : baseRules.completion_email_body;
  const attachCertificateToEmail =
    body.attach_certificate_to_email !== undefined
      ? Boolean(body.attach_certificate_to_email)
      : baseRules.attach_certificate_to_email;

  const dripNotificationsEnabled =
    body.drip_notifications_enabled !== undefined
      ? Boolean(body.drip_notifications_enabled)
      : baseRules.drip_notifications_enabled;

  return {
    errors,
    cpd_points: cpdPoints,
    certificate_template_id: certificateTemplateId,
    completion_rules: {
      cpd_enabled: cpdEnabled,
      cpd_activity_title: cpdActivityTitle,
      certificate_enabled: certificateEnabled,
      completion_email_enabled: completionEmailEnabled,
      completion_email_subject: completionEmailSubject,
      completion_email_body: completionEmailBody,
      attach_certificate_to_email: attachCertificateToEmail,
      drip_notifications_enabled: dripNotificationsEnabled,
    },
  };
}

/**
 * Load active tenant CPD certificate templates for the Completion tab dropdown.
 */
export async function listActiveTenantCertificateTemplates(db, tenantId) {
  const { data, error } = await db
    .from('cpd_certificate_template')
    .select('id, name, description, status, version, updated_at')
    .eq('tenant_id', tenantId)
    .eq('status', 'active')
    .order('name', { ascending: true });
  if (error) {
    // Tolerate environments where the CPD certificate table hasn't been migrated yet
    if (error.code === '42P01') return [];
    throw error;
  }
  return data || [];
}

/**
 * GET /api/lms/courses/:id/completion payload.
 */
export async function getCourseCompletionConfig(db, tenantId, courseId) {
  const [course, tenantDefaults, certificateTemplates] = await Promise.all([
    getCourseWithStructure(db, tenantId, courseId),
    getTenantLearningSettings(db, tenantId),
    listActiveTenantCertificateTemplates(db, tenantId),
  ]);
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const requirements = deriveCourseCompletionRequirements(course);
  const rules = normalizeCompletionRules(course.completion_rules, course, tenantDefaults);

  return {
    ok: true,
    status: 200,
    course_id: course.id,
    course_title: course.title,
    course_status: course.status,
    enrolment_counts: course.enrolment_counts || { active: 0, completed: 0, total: 0 },
    requirements,
    config: {
      cpd_enabled: rules.cpd_enabled,
      cpd_points: course.cpd_points != null ? Number(course.cpd_points) : null,
      cpd_activity_title: rules.cpd_activity_title,
      certificate_enabled: rules.certificate_enabled,
      certificate_template_id: course.certificate_template_id || null,
      completion_email_enabled: rules.completion_email_enabled,
      completion_email_subject: rules.completion_email_subject,
      completion_email_body: rules.completion_email_body,
      attach_certificate_to_email: rules.attach_certificate_to_email,
      drip_notifications_enabled: rules.drip_notifications_enabled,
    },
    certificate_templates: certificateTemplates,
    tenant_defaults: {
      default_certificate_template_id: tenantDefaults.default_certificate_template_id || null,
      default_drip_notifications_enabled: Boolean(tenantDefaults.default_drip_notifications_enabled),
    },
  };
}

/**
 * PUT /api/lms/courses/:id/completion — validate and persist Completion tab settings.
 */
export async function saveCourseCompletionConfig(db, tenantId, courseId, payload = {}, actor = null) {
  const [course, tenantDefaults] = await Promise.all([
    getCourseWithStructure(db, tenantId, courseId),
    getTenantLearningSettings(db, tenantId),
  ]);
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const normalized = normalizeCourseCompletionConfig(payload, {
    currentCourse: course,
    tenantDefaults,
  });
  if (normalized.errors.length > 0) {
    return { ok: false, status: 400, error: normalized.errors[0], errors: normalized.errors };
  }

  // Verify selected certificate template belongs to this tenant and is active
  if (normalized.certificate_template_id) {
    const { data: template, error: tplErr } = await db
      .from('cpd_certificate_template')
      .select('id, name, status, source_bucket, source_path')
      .eq('tenant_id', tenantId)
      .eq('id', normalized.certificate_template_id)
      .maybeSingle();
    if (tplErr) throw tplErr;
    if (!template || template.status !== 'active') {
      return {
        ok: false,
        status: 400,
        error: 'Selected certificate template must be an active template in this workspace',
      };
    }
  }

  const nowIso = new Date().toISOString();
  const { error: updErr } = await db
    .from('lms_course')
    .update({
      cpd_points: normalized.cpd_points,
      certificate_template_id: normalized.certificate_template_id,
      completion_rules: normalized.completion_rules,
      updated_by_kind: actor?.actor_kind || 'system',
      updated_by_id: actor?.actor_id || null,
      updated_by_name: actor?.actor_name || null,
      updated_at: nowIso,
    })
    .eq('tenant_id', tenantId)
    .eq('id', courseId);
  if (updErr) throw updErr;

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'course',
    entityId: courseId,
    action: 'completion_settings_updated',
    summary: `Updated completion, CPD, certificate, and drip notification settings for "${course.title}"`,
    actor,
    details: {
      cpd_enabled: normalized.completion_rules.cpd_enabled,
      cpd_points: normalized.cpd_points,
      certificate_enabled: normalized.completion_rules.certificate_enabled,
      certificate_template_id: normalized.certificate_template_id,
      completion_email_enabled: normalized.completion_rules.completion_email_enabled,
      drip_notifications_enabled: normalized.completion_rules.drip_notifications_enabled,
    },
  });

  return getCourseCompletionConfig(db, tenantId, courseId);
}

/**
 * Determine whether a learner has confirmed attendance for a linked iConnect event
 * (in-person QR check-in OR confirmed online Zoom/Teams attendance outcome).
 */
export async function checkLearnerLinkedEventAttendance(
  db,
  tenantId,
  member,
  linkedEvents = []
) {
  const attendanceByEventKey = new Map();
  if (!linkedEvents.length || !member) return attendanceByEventKey;

  const memberId = member.id;
  const memberEmail = String(member.email || '').trim().toLowerCase();

  const simpleEventIds = [
    ...new Set(linkedEvents.filter((e) => e.event_kind !== 'complex_event').map((e) => e.event_id)),
  ];
  const complexEventIds = [
    ...new Set(linkedEvents.filter((e) => e.event_kind === 'complex_event').map((e) => e.event_id)),
  ];

  // Helper to match confirmed bookings belonging to this member
  const matchesMember = (row) => {
    if (!row || row.status !== 'confirmed') return false;
    if (row.member_id && String(row.member_id) === String(memberId)) return true;
    const email = String(row.attendee_email || '').trim().toLowerCase();
    return Boolean(memberEmail && email && email === memberEmail);
  };

  if (simpleEventIds.length > 0) {
    const { data: bookings, error: bErr } = await db
      .from('booking')
      .select('id, event_id, member_id, attendee_email, status, checked_in_at, check_in_reversed_at')
      .eq('tenant_id', tenantId)
      .in('event_id', simpleEventIds)
      .eq('status', 'confirmed');
    if (bErr) throw bErr;

    const memberBookings = (bookings || []).filter(matchesMember);
    const bookingIdsToCheckOnline = [];

    for (const b of memberBookings) {
      const key = `event:${b.event_id}`;
      if (b.checked_in_at && !b.check_in_reversed_at) {
        attendanceByEventKey.set(key, {
          attended: true,
          source: 'qr_checkin',
          booking_id: b.id,
          attended_at: b.checked_in_at,
        });
      } else {
        bookingIdsToCheckOnline.push(b);
      }
    }

    if (bookingIdsToCheckOnline.length > 0) {
      const { data: outcomes, error: oErr } = await db
        .from('attendance_current_outcome')
        .select('booking_id, provider, status, updated_at')
        .eq('tenant_id', tenantId)
        .eq('booking_type', 'booking')
        .in('booking_id', bookingIdsToCheckOnline.map((b) => b.id))
        .eq('status', 'attended');
      if (oErr && oErr.code !== '42P01') throw oErr;
      const bookingById = new Map(bookingIdsToCheckOnline.map((b) => [b.id, b]));
      for (const out of outcomes || []) {
        const b = bookingById.get(out.booking_id);
        if (!b) continue;
        const key = `event:${b.event_id}`;
        if (!attendanceByEventKey.has(key)) {
          attendanceByEventKey.set(key, {
            attended: true,
            source: out.provider || 'online_attendance',
            booking_id: b.id,
            attended_at: out.updated_at || new Date().toISOString(),
          });
        }
      }
    }
  }

  if (complexEventIds.length > 0) {
    const { data: bookings, error: cbErr } = await db
      .from('complex_event_booking')
      .select('id, event_id, member_id, attendee_email, status')
      .eq('tenant_id', tenantId)
      .in('event_id', complexEventIds)
      .eq('status', 'confirmed');
    if (cbErr) throw cbErr;

    const memberBookings = (bookings || []).filter(matchesMember);
    if (memberBookings.length > 0) {
      const bookingIds = memberBookings.map((b) => b.id);
      const bookingById = new Map(memberBookings.map((b) => [b.id, b]));

      const [{ data: checkins, error: ciErr }, { data: outcomes, error: coErr }] = await Promise.all([
        db
          .from('complex_event_session_checkin')
          .select('booking_id, complex_event_id, checked_in_at, check_in_reversed_at')
          .eq('tenant_id', tenantId)
          .in('booking_id', bookingIds),
        db
          .from('attendance_current_outcome')
          .select('booking_id, provider, status, updated_at')
          .eq('tenant_id', tenantId)
          .eq('booking_type', 'complex_event_booking')
          .in('booking_id', bookingIds)
          .eq('status', 'attended'),
      ]);
      if (ciErr && ciErr.code !== '42P01') throw ciErr;
      if (coErr && coErr.code !== '42P01') throw coErr;

      for (const ci of checkins || []) {
        if (!ci.checked_in_at || ci.check_in_reversed_at) continue;
        const b = bookingById.get(ci.booking_id);
        if (!b) continue;
        const key = `complex_event:${b.event_id}`;
        if (!attendanceByEventKey.has(key)) {
          attendanceByEventKey.set(key, {
            attended: true,
            source: 'qr_checkin',
            booking_id: b.id,
            attended_at: ci.checked_in_at,
          });
        }
      }

      for (const out of outcomes || []) {
        const b = bookingById.get(out.booking_id);
        if (!b) continue;
        const key = `complex_event:${b.event_id}`;
        if (!attendanceByEventKey.has(key)) {
          attendanceByEventKey.set(key, {
            attended: true,
            source: out.provider || 'online_attendance',
            booking_id: b.id,
            attended_at: out.updated_at || new Date().toISOString(),
          });
        }
      }
    }
  }

  return attendanceByEventKey;
}

/**
 * Render completion notification email subject & HTML using course templates or sensible defaults.
 */
export function renderCompletionEmail({ course, member, completion, rules }) {
  const learnerName =
    [member?.first_name, member?.last_name].filter(Boolean).join(' ').trim() ||
    member?.email ||
    'Learner';
  const courseTitle = course?.title || completion?.completion_snapshot?.course_title || 'Course';
  const completionDate = formatLongUtcDate(completion?.completed_at || new Date());
  const cpdPoints =
    completion?.cpd_points_awarded != null && Number(completion.cpd_points_awarded) > 0
      ? String(Number(completion.cpd_points_awarded))
      : '';

  const replaceTokens = (text, { html = false } = {}) => {
    const val = (v) => (html ? escapeHtml(v) : String(v ?? ''));
    return String(text || '')
      .replace(/\{\{\s*learner_name\s*\}\}/gi, val(learnerName))
      .replace(/\{\{\s*first_name\s*\}\}/gi, val(member?.first_name || learnerName))
      .replace(/\{\{\s*course_title\s*\}\}/gi, val(courseTitle))
      .replace(/\{\{\s*cpd_points\s*\}\}/gi, val(cpdPoints || '0'))
      .replace(/\{\{\s*completion_date\s*\}\}/gi, val(completionDate));
  };

  const defaultSubject = `Congratulations — you have completed ${courseTitle}`;
  const subject = rules?.completion_email_subject
    ? replaceTokens(rules.completion_email_subject, { html: false })
    : defaultSubject;

  if (rules?.completion_email_body) {
    const escapedTemplate = escapeHtml(rules.completion_email_body);
    const renderedBody = replaceTokens(escapedTemplate, { html: true }).replace(
      /\n/g,
      '<br>'
    );
    return {
      subject,
      html: `<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #0f172a;">${renderedBody}</div>`,
    };
  }

  const cpdParagraph = cpdPoints
    ? `<p>You have been awarded <strong>${escapeHtml(cpdPoints)} CPD point${Number(cpdPoints) === 1 ? '' : 's'}</strong>, which has been recorded in your CPD log.</p>`
    : '';
  const certParagraph =
    completion?.certificate_status === 'issued'
      ? `<p>Your completion certificate${rules?.attach_certificate_to_email !== false ? ' is attached to this email and' : ''} is saved in your learning record.</p>`
      : '';

  const html = [
    '<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #0f172a;">',
    `<p>Hi ${escapeHtml(learnerName)},</p>`,
    `<p>Congratulations! You have completed <strong>${escapeHtml(courseTitle)}</strong> on ${escapeHtml(completionDate)}.</p>`,
    cpdParagraph,
    certParagraph,
    '<p>Well done on your achievement.</p>',
    '</div>',
  ].join('');

  return { subject, html };
}

/**
 * Idempotently fulfill all enabled post-completion rewards for a recorded
 * lms_course_completion row:
 *   1. Award CPD points into member_cpd_points_ledger
 *   2. Render & retain certificate in issued_cpd_certificate
 *   3. Send completion notification email (claim-before-send)
 */
export async function fulfillCourseCompletion(db, tenantId, completionId, dependencies = {}) {
  const sendEmailFn = dependencies.sendEmail || defaultSendEmail;
  const renderCertificateFn = dependencies.renderAttendeeCertificate || renderAttendeeCertificate;
  const retainCertificateFn = dependencies.retainIssuedCertificate || retainIssuedCertificate;

  const { data: completion, error: compErr } = await db
    .from('lms_course_completion')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', completionId)
    .maybeSingle();
  if (compErr) throw compErr;
  if (!completion) {
    return { ok: false, status: 404, error: 'Course completion not found' };
  }

  const [{ data: course }, { data: member }] = await Promise.all([
    db
      .from('lms_course')
      .select('id, title, cpd_points, certificate_template_id, completion_rules')
      .eq('tenant_id', tenantId)
      .eq('id', completion.course_id)
      .maybeSingle(),
    db
      .from('member')
      .select('id, first_name, last_name, email, membership_number')
      .eq('tenant_id', tenantId)
      .eq('id', completion.member_id)
      .maybeSingle(),
  ]);

  // Prefer the immutable rewards snapshot captured at completion time so later course edits
  // never silently change what a historical learner earned.
  const snapshot =
    completion.completion_snapshot && typeof completion.completion_snapshot === 'object'
      ? completion.completion_snapshot
      : {};
  const rewardsSnapshot =
    snapshot.rewards_config && typeof snapshot.rewards_config === 'object'
      ? snapshot.rewards_config
      : {
          ...normalizeCompletionRules(course?.completion_rules, course || {}),
          cpd_points: course?.cpd_points != null ? Number(course.cpd_points) : null,
          certificate_template_id: course?.certificate_template_id || null,
        };

  let current = { ...completion };
  const courseTitle = snapshot.course_title || course?.title || 'Course';
  const activityTitle = rewardsSnapshot.cpd_activity_title || courseTitle;
  const completedDateIso = toIsoDateOnly(current.completed_at);

  // --------------------------------------------------------------------------
  // 1. CPD Points Award (idempotent via record_lms_cpd_points_award RPC)
  // --------------------------------------------------------------------------
  const shouldAwardCpd =
    Boolean(rewardsSnapshot.cpd_enabled) &&
    rewardsSnapshot.cpd_points != null &&
    Number(rewardsSnapshot.cpd_points) > 0;

  if (shouldAwardCpd && current.cpd_award_status !== 'awarded') {
    try {
      const { data: ledgerRow, error: rpcErr } = await db.rpc('record_lms_cpd_points_award', {
        p_tenant_id: tenantId,
        p_member_id: current.member_id,
        p_completion_id: current.id,
        p_points: Number(rewardsSnapshot.cpd_points),
        p_title: activityTitle.slice(0, 300),
        p_date: completedDateIso,
        p_actor: 'system:lms-completion',
      });
      if (rpcErr) throw rpcErr;

      const ledgerId = Array.isArray(ledgerRow) ? ledgerRow[0]?.id : ledgerRow?.id;
      const nowIso = new Date().toISOString();
      const { data: updated, error: updErr } = await db
        .from('lms_course_completion')
        .update({
          cpd_points_awarded: Number(rewardsSnapshot.cpd_points),
          cpd_record_id: ledgerId || null,
          cpd_award_status: 'awarded',
          cpd_award_error: null,
          updated_at: nowIso,
        })
        .eq('tenant_id', tenantId)
        .eq('id', current.id)
        .select('*')
        .single();
      if (updErr) throw updErr;
      current = updated;
    } catch (err) {
      const message = err?.message || 'Failed to award CPD points';
      await db
        .from('lms_course_completion')
        .update({
          cpd_award_status: 'failed',
          cpd_award_error: message.slice(0, 1000),
          updated_at: new Date().toISOString(),
        })
        .eq('tenant_id', tenantId)
        .eq('id', current.id);
      current.cpd_award_status = 'failed';
      current.cpd_award_error = message;
    }
  }

  // --------------------------------------------------------------------------
  // 2. Certificate Generation & Retention (idempotent via issued_cpd_certificate)
  // --------------------------------------------------------------------------
  const shouldIssueCert =
    Boolean(rewardsSnapshot.certificate_enabled) && isUuid(rewardsSnapshot.certificate_template_id);
  let certificatePdf = null;
  const certificateKey = current.certificate_key || buildLmsCertificateKey(current.id);
  const certificateNumber = current.certificate_number || buildLmsCertificateNumber(current.id);

  if (shouldIssueCert) {
    try {
      const existingIssued = await loadIssuedCertificate(db, tenantId, certificateKey);
      if (existingIssued) {
        if (current.certificate_status !== 'issued') {
          const { data: updated, error: updErr } = await db
            .from('lms_course_completion')
            .update({
              certificate_status: 'issued',
              certificate_key: certificateKey,
              certificate_number: certificateNumber,
              certificate_template_id: rewardsSnapshot.certificate_template_id,
              certificate_url: `/api/lms/completions/${current.id}/certificate`,
              certificate_issued_at:
                current.certificate_issued_at || existingIssued.captured_at || new Date().toISOString(),
              certificate_error: null,
              updated_at: new Date().toISOString(),
            })
            .eq('tenant_id', tenantId)
            .eq('id', current.id)
            .select('*')
            .single();
          if (updErr) throw updErr;
          current = updated;
        }
        if (
          rewardsSnapshot.completion_email_enabled &&
          rewardsSnapshot.attach_certificate_to_email !== false &&
          current.completion_email_status !== 'sent'
        ) {
          certificatePdf = await readIssuedCertificate(db, existingIssued);
        }
      } else {
        const { data: template, error: tplErr } = await db
          .from('cpd_certificate_template')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('id', rewardsSnapshot.certificate_template_id)
          .maybeSingle();
        if (tplErr) throw tplErr;
        if (!template || template.status !== 'active' || !template.source_path) {
          throw new Error('Selected CPD certificate template is not active or missing source PDF');
        }

        const { data: placeholders, error: phErr } = await db
          .from('cpd_certificate_placeholder')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('template_id', template.id)
          .order('page_number')
          .order('display_order')
          .order('id');
        if (phErr) throw phErr;

        const fullName =
          [member?.first_name, member?.last_name].filter(Boolean).join(' ').trim() ||
          member?.email ||
          'Learner';
        const formattedDate = formatLongUtcDate(current.completed_at);
        const pointsStr =
          current.cpd_points_awarded != null && Number(current.cpd_points_awarded) > 0
            ? String(Number(current.cpd_points_awarded))
            : rewardsSnapshot.cpd_points != null && Number(rewardsSnapshot.cpd_points) > 0
              ? String(Number(rewardsSnapshot.cpd_points))
              : '';

        const values = {
          'member.full_name': fullName,
          'member.first_name': member?.first_name || '',
          'member.last_name': member?.last_name || '',
          'member.email': member?.email || '',
          'member.membership_number': member?.membership_number || '',
          'attendee.full_name': fullName,
          'attendee.first_name': member?.first_name || '',
          'attendee.last_name': member?.last_name || '',
          'attendee.email': member?.email || '',
          'cpd.activity_title': activityTitle,
          historic_event_title: activityTitle,
          'event.name': activityTitle,
          'course.title': courseTitle,
          'cpd.cpd_points': pointsStr,
          'cpd.activity_date': formattedDate,
          'cpd.activity_date_range': formattedDate,
          'cpd.activity_start_date': completedDateIso,
          'cpd.activity_end_date': completedDateIso,
          'event.start_date': completedDateIso,
          'event.end_date': completedDateIso,
          'certificate.number': certificateNumber,
        };

        const real = realCertificatePlaceholders(placeholders || [], values);
        if (real.missing.length > 0) {
          throw new Error(
            `Certificate template requires fields not available on this course completion: ${real.missing.join(', ')}`
          );
        }

        const pdf = await renderCertificateFn(db, {
          template,
          placeholders: real.placeholders,
          values,
        });

        const awardSig = createHash('sha256')
          .update(
            JSON.stringify({
              completionId: current.id,
              memberId: current.member_id,
              cpdRecordId: current.cpd_record_id || null,
              points: pointsStr || null,
            })
          )
          .digest('hex');

        const retainedPdf = await retainCertificateFn(
          db,
          {
            template,
            template_name: template.name,
            placeholders: real.placeholders,
            values,
            certificateIdentity: { tenantId, key: certificateKey },
            awardSignature: awardSig,
            certificatePolicy: {
              source: 'lms_course_completion',
              course_id: current.course_id,
              completion_id: current.id,
              enrolment_id: current.enrolment_id,
            },
          },
          pdf,
          'lms_course_completion'
        );

        certificatePdf = retainedPdf;
        const nowIso = new Date().toISOString();
        const { data: updated, error: updErr } = await db
          .from('lms_course_completion')
          .update({
            certificate_status: 'issued',
            certificate_key: certificateKey,
            certificate_number: certificateNumber,
            certificate_template_id: template.id,
            certificate_url: `/api/lms/completions/${current.id}/certificate`,
            certificate_issued_at: nowIso,
            certificate_error: null,
            updated_at: nowIso,
          })
          .eq('tenant_id', tenantId)
          .eq('id', current.id)
          .select('*')
          .single();
        if (updErr) throw updErr;
        current = updated;
      }
    } catch (err) {
      const message = err?.message || 'Failed to generate certificate';
      await db
        .from('lms_course_completion')
        .update({
          certificate_status: 'failed',
          certificate_error: message.slice(0, 1000),
          updated_at: new Date().toISOString(),
        })
        .eq('tenant_id', tenantId)
        .eq('id', current.id);
      current.certificate_status = 'failed';
      current.certificate_error = message;
    }
  }

  // --------------------------------------------------------------------------
  // 3. Completion Email Notification (atomic claim-before-send)
  // --------------------------------------------------------------------------
  const recipient = typeof member?.email === 'string' ? member.email.trim() : '';
  const shouldSendEmail =
    Boolean(rewardsSnapshot.completion_email_enabled) && EMAIL_REGEX.test(recipient);

  if (shouldSendEmail && ['pending', 'failed'].includes(current.completion_email_status)) {
    const claimTime = new Date().toISOString();
    const { data: claimedRows, error: claimErr } = await db
      .from('lms_course_completion')
      .update({
        completion_email_status: 'claimed',
        completion_email_error: null,
        updated_at: claimTime,
      })
      .eq('tenant_id', tenantId)
      .eq('id', current.id)
      .in('completion_email_status', ['pending', 'failed'])
      .select('id');
    if (claimErr) throw claimErr;

    if (claimedRows && claimedRows.length > 0) {
      try {
        const rendered = renderCompletionEmail({
          course: { title: courseTitle },
          member,
          completion: current,
          rules: rewardsSnapshot,
        });
        const safeFilename = `${courseTitle.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '') || 'course'}-certificate.pdf`;
        const attachments =
          certificatePdf && rewardsSnapshot.attach_certificate_to_email !== false
            ? [
                {
                  filename: safeFilename,
                  data: certificatePdf,
                  contentType: 'application/pdf',
                },
              ]
            : undefined;

        const sendResult = await sendEmailFn({
          to: recipient,
          subject: rendered.subject,
          html: rendered.html,
          tenantId,
          attachments,
        });

        if (sendResult?.success) {
          const sentAt = new Date().toISOString();
          const { data: updated, error: updErr } = await db
            .from('lms_course_completion')
            .update({
              completion_email_status: 'sent',
              completion_email_sent_at: sentAt,
              completion_email_message_id: sendResult.messageId || null,
              completion_email_error: null,
              updated_at: sentAt,
            })
            .eq('tenant_id', tenantId)
            .eq('id', current.id)
            .select('*')
            .single();
          if (updErr) throw updErr;
          current = updated;
        } else {
          const errMsg = sendResult?.error || 'Completion email send failed';
          const isAmbiguous = Boolean(sendResult?.ambiguousEffect);
          await db
            .from('lms_course_completion')
            .update({
              completion_email_status: isAmbiguous ? 'claimed' : 'failed',
              completion_email_error: errMsg.slice(0, 1000),
              updated_at: new Date().toISOString(),
            })
            .eq('tenant_id', tenantId)
            .eq('id', current.id);
          current.completion_email_status = isAmbiguous ? 'claimed' : 'failed';
          current.completion_email_error = errMsg;
        }
      } catch (err) {
        const errMsg = err?.message || 'Completion email failed';
        const isAmbiguous = isAmbiguousDeliveryFailure(err);
        await db
          .from('lms_course_completion')
          .update({
            completion_email_status: isAmbiguous ? 'claimed' : 'failed',
            completion_email_error: errMsg.slice(0, 1000),
            updated_at: new Date().toISOString(),
          })
          .eq('tenant_id', tenantId)
          .eq('id', current.id);
        current.completion_email_status = isAmbiguous ? 'claimed' : 'failed';
        current.completion_email_error = errMsg;
      }
    }
  }

  return { ok: true, completion: current };
}

/**
 * Evaluate whether an active enrolment has satisfied all mandatory course requirements.
 *
 * Strictly preserves historical completions: if an enrolment is already completed or has
 * a recorded lms_course_completion row, it is NEVER downgraded even if course content
 * was later edited. Any pending fulfillment step is idempotently resumed.
 */
export async function evaluateEnrolmentCompletion(
  db,
  tenantId,
  enrolmentId,
  { triggerFulfillment = true, now = new Date(), actor = null, dependencies = {} } = {}
) {
  const { data: enrolment, error: enrErr } = await db
    .from('lms_enrolment')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', enrolmentId)
    .maybeSingle();
  if (enrErr) throw enrErr;
  if (!enrolment) {
    return { ok: false, status: 404, error: 'Enrolment not found' };
  }

  // Check for existing immutable completion record FIRST (never silently invalidate)
  const { data: existingCompletion, error: compErr } = await db
    .from('lms_course_completion')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('enrolment_id', enrolmentId)
    .maybeSingle();
  if (compErr) throw compErr;

  if (existingCompletion || enrolment.status === 'completed') {
    let completion = existingCompletion;
    if (completion && triggerFulfillment) {
      const fulfilled = await fulfillCourseCompletion(db, tenantId, completion.id, dependencies);
      if (fulfilled.ok) completion = fulfilled.completion;
    }
    return {
      ok: true,
      completed: true,
      already_completed: true,
      progress_percent: 100,
      completion,
    };
  }

  if (enrolment.status !== 'active') {
    return {
      ok: true,
      completed: false,
      already_completed: false,
      progress_percent: Number(enrolment.progress_percent || 0),
      reason: `Enrolment status is ${enrolment.status}`,
    };
  }

  const [course, tenantDefaults, { data: member }] = await Promise.all([
    getCourseWithStructure(db, tenantId, enrolment.course_id),
    getTenantLearningSettings(db, tenantId),
    db
      .from('member')
      .select('id, first_name, last_name, email')
      .eq('tenant_id', tenantId)
      .eq('id', enrolment.member_id)
      .maybeSingle(),
  ]);

  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const requirements = deriveCourseCompletionRequirements(course);
  if (!requirements.has_mandatory_requirements) {
    return {
      ok: true,
      completed: false,
      already_completed: false,
      progress_percent: Number(enrolment.progress_percent || 0),
      reason: 'Course has no mandatory lessons or requirements',
    };
  }

  const [
    { data: lessonProgressRows, error: lpErr },
    { data: videoProgressRows, error: vpErr },
    { data: attemptRows, error: attErr },
    { data: submissionRows, error: subErr },
    eventAttendanceMap,
  ] = await Promise.all([
    db
      .from('lms_lesson_progress')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolmentId),
    db
      .from('lms_video_progress')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolmentId),
    db
      .from('lms_assessment_attempt')
      .select('id, assessment_id, status, passed, score_percent, marked_at, submitted_at')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolmentId),
    db
      .from('lms_assignment_submission')
      .select('id, assessment_id, status, marked_at, submitted_at')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolmentId),
    checkLearnerLinkedEventAttendance(db, tenantId, member, requirements.linked_events),
  ]);

  if (lpErr) throw lpErr;
  if (vpErr) throw vpErr;
  if (attErr) throw attErr;
  if (subErr) throw subErr;

  const lessonProgressByLessonId = new Map(
    (lessonProgressRows || []).map((row) => [row.lesson_id, row])
  );
  const videoProgressByBlockId = new Map(
    (videoProgressRows || []).map((row) => [row.lesson_block_id, row])
  );

  const passedAssessmentIds = new Set();
  for (const att of attemptRows || []) {
    if (att.status === 'passed' || att.passed === true) {
      passedAssessmentIds.add(att.assessment_id);
    }
  }
  for (const sub of submissionRows || []) {
    if (sub.status === 'passed') {
      passedAssessmentIds.add(sub.assessment_id);
    }
  }

  const nowIso = now instanceof Date ? now.toISOString() : new Date(now).toISOString();
  const evaluatedLessons = [];
  let satisfiedLessonsCount = 0;

  for (const reqLesson of requirements.required_lessons) {
    const lp = lessonProgressByLessonId.get(reqLesson.lesson_id);

    const videoChecks = reqLesson.video_thresholds.map((vt) => {
      const vp = videoProgressByBlockId.get(vt.block_id);
      const watchedPercent = vp ? Number(vp.watched_percent || 0) : 0;
      const met = Boolean(vp?.threshold_met) || watchedPercent >= vt.threshold_percent;
      return {
        block_id: vt.block_id,
        threshold_percent: vt.threshold_percent,
        watched_percent: watchedPercent,
        met,
      };
    });

    const assessmentChecks = reqLesson.assessments.map((a) => ({
      assessment_id: a.assessment_id,
      assessment_type: a.assessment_type,
      title: a.title,
      met: passedAssessmentIds.has(a.assessment_id),
    }));

    const eventChecks = reqLesson.linked_events.map((ev) => {
      const key = `${ev.event_kind}:${ev.event_id}`;
      const evidence = eventAttendanceMap.get(key) || null;
      return {
        block_id: ev.block_id,
        event_id: ev.event_id,
        event_kind: ev.event_kind,
        event_title: ev.event_title,
        met: Boolean(evidence?.attended),
        evidence,
      };
    });

    const hasSubRequirements =
      videoChecks.length > 0 || assessmentChecks.length > 0 || eventChecks.length > 0;
    const allSubRequirementsMet =
      videoChecks.every((c) => c.met) &&
      assessmentChecks.every((c) => c.met) &&
      eventChecks.every((c) => c.met);

    const lessonCompleted = hasSubRequirements
      ? allSubRequirementsMet
      : lp?.status === 'completed';

    // If all sub-requirements of a lesson are met, keep lms_lesson_progress marked completed
    if (hasSubRequirements && allSubRequirementsMet && lp?.status !== 'completed') {
      const source =
        eventChecks.length > 0 && videoChecks.length === 0 && assessmentChecks.length === 0
          ? 'event_attendance'
          : assessmentChecks.length > 0
            ? 'assessment_passed'
            : 'video_threshold';
      await db.from('lms_lesson_progress').upsert(
        {
          tenant_id: tenantId,
          enrolment_id: enrolmentId,
          course_id: enrolment.course_id,
          lesson_id: reqLesson.lesson_id,
          member_id: enrolment.member_id,
          status: 'completed',
          started_at: lp?.started_at || nowIso,
          completed_at: nowIso,
          last_accessed_at: nowIso,
          completion_source: lp?.completion_source || source,
          updated_at: nowIso,
        },
        { onConflict: 'tenant_id,enrolment_id,lesson_id' }
      );
    }

    if (lessonCompleted) satisfiedLessonsCount += 1;
    evaluatedLessons.push({
      lesson_id: reqLesson.lesson_id,
      title: reqLesson.title,
      completed: lessonCompleted,
      video_checks: videoChecks,
      assessment_checks: assessmentChecks,
      event_checks: eventChecks,
    });
  }

  const totalRequired = requirements.required_lessons.length;
  const progressPercent =
    totalRequired > 0 ? Math.round((satisfiedLessonsCount / totalRequired) * 10000) / 100 : 0;
  const allMet = totalRequired > 0 && satisfiedLessonsCount === totalRequired;

  if (!allMet) {
    if (Number(enrolment.progress_percent || 0) !== progressPercent) {
      await db
        .from('lms_enrolment')
        .update({
          progress_percent: progressPercent,
          started_at: enrolment.started_at || (progressPercent > 0 ? nowIso : null),
          updated_at: nowIso,
        })
        .eq('tenant_id', tenantId)
        .eq('id', enrolmentId)
        .eq('status', 'active');
    }
    return {
      ok: true,
      completed: false,
      already_completed: false,
      progress_percent: progressPercent,
      evaluated_lessons: evaluatedLessons,
    };
  }

  // All mandatory requirements met -> record immutable completion snapshot atomically
  const rules = normalizeCompletionRules(course.completion_rules, course, tenantDefaults);
  const cpdPoints =
    rules.cpd_enabled && course.cpd_points != null && Number(course.cpd_points) > 0
      ? Number(course.cpd_points)
      : null;
  const certificateTemplateId =
    rules.certificate_enabled && isUuid(course.certificate_template_id)
      ? course.certificate_template_id
      : null;

  const rewardsConfigSnapshot = {
    ...rules,
    cpd_points: cpdPoints,
    certificate_template_id: certificateTemplateId,
  };

  const completionSnapshot = {
    course_id: course.id,
    course_title: course.title,
    course_slug: course.slug,
    evaluated_at: nowIso,
    required_lesson_count: totalRequired,
    evaluated_lessons: evaluatedLessons,
    rewards_config: rewardsConfigSnapshot,
  };

  const insertPayload = {
    tenant_id: tenantId,
    enrolment_id: enrolmentId,
    course_id: enrolment.course_id,
    member_id: enrolment.member_id,
    completed_at: nowIso,
    completion_method: 'automatic',
    cpd_points_awarded: cpdPoints,
    certificate_template_id: certificateTemplateId,
    completion_snapshot: completionSnapshot,
    cpd_award_status: cpdPoints ? 'pending' : 'not_applicable',
    certificate_status: certificateTemplateId ? 'pending' : 'not_applicable',
    completion_email_status: rules.completion_email_enabled ? 'pending' : 'not_applicable',
    created_at: nowIso,
    updated_at: nowIso,
  };

  let completionRow = null;
  let alreadyCompleted = false;

  const { data: inserted, error: insErr } = await db
    .from('lms_course_completion')
    .insert(insertPayload)
    .select('*')
    .single();

  if (insErr) {
    if (insErr.code === '23505') {
      // Concurrent evaluator already created the completion record
      alreadyCompleted = true;
      const { data: winner, error: winErr } = await db
        .from('lms_course_completion')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('enrolment_id', enrolmentId)
        .single();
      if (winErr) throw winErr;
      completionRow = winner;
    } else {
      throw insErr;
    }
  } else {
    completionRow = inserted;
  }

  // Mark enrolment completed (idempotent)
  await db
    .from('lms_enrolment')
    .update({
      status: 'completed',
      progress_percent: 100,
      started_at: enrolment.started_at || nowIso,
      completed_at: completionRow.completed_at,
      updated_at: nowIso,
    })
    .eq('tenant_id', tenantId)
    .eq('id', enrolmentId)
    .in('status', ['active', 'completed']);

  if (!alreadyCompleted) {
    await writeLmsAuditLog(db, {
      tenantId,
      entityType: 'course_completion',
      entityId: completionRow.id,
      action: 'course_completed',
      summary: `Learner completed "${course.title}"`,
      actor: actor || { actor_kind: 'system', actor_id: null, actor_name: 'Completion Engine' },
      details: {
        courseId: course.id,
        enrolmentId,
        memberId: enrolment.member_id,
        cpdPoints,
        certificateTemplateId,
        completionEmailEnabled: rules.completion_email_enabled,
      },
    });
  }

  if (triggerFulfillment) {
    const fulfilled = await fulfillCourseCompletion(db, tenantId, completionRow.id, dependencies);
    if (fulfilled.ok) completionRow = fulfilled.completion;
  }

  return {
    ok: true,
    completed: true,
    already_completed: alreadyCompleted,
    progress_percent: 100,
    completion: completionRow,
    evaluated_lessons: evaluatedLessons,
  };
}

/**
 * Record learner lesson completion or Mux video watch progress and immediately
 * trigger idempotent course completion evaluation.
 */
export async function recordLearnerLessonProgress(
  db,
  tenantId,
  courseId,
  memberId,
  payload = {},
  { actor = null, dependencies = {} } = {}
) {
  if (!isUuid(courseId) || !isUuid(memberId)) {
    return { ok: false, status: 400, error: 'Valid course and member IDs are required' };
  }

  const lessonId = payload.lesson_id;
  if (!isUuid(lessonId)) {
    return { ok: false, status: 400, error: 'Valid lesson_id is required' };
  }

  const { data: enrolment, error: enrErr } = await db
    .from('lms_enrolment')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .eq('member_id', memberId)
    .in('status', ['active', 'completed'])
    .maybeSingle();
  if (enrErr) throw enrErr;
  if (!enrolment) {
    return { ok: false, status: 403, error: 'Active course enrolment required' };
  }

  const { data: lesson, error: lesErr } = await db
    .from('lms_lesson')
    .select('id, course_id')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .eq('id', lessonId)
    .maybeSingle();
  if (lesErr) throw lesErr;
  if (!lesson) {
    return { ok: false, status: 404, error: 'Lesson not found in this course' };
  }

  const nowIso = new Date().toISOString();

  // Optional video block progress update
  let videoProgress = null;
  if (payload.lesson_block_id) {
    if (!isUuid(payload.lesson_block_id)) {
      return { ok: false, status: 400, error: 'Invalid lesson_block_id' };
    }
    const { data: block, error: blkErr } = await db
      .from('lms_lesson_block')
      .select('id, block_type, content, video_asset_id')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .eq('lesson_id', lessonId)
      .eq('id', payload.lesson_block_id)
      .maybeSingle();
    if (blkErr) throw blkErr;
    if (!block || block.block_type !== 'video') {
      return { ok: false, status: 404, error: 'Video block not found in this lesson' };
    }

    const thresholdPercent = Math.min(
      100,
      Math.max(1, Math.round(Number(block.content?.watch_threshold_percent) || 90))
    );
    const watchedSeconds = Math.max(0, Number(payload.watched_seconds) || 0);
    const durationSeconds =
      payload.duration_seconds != null && Number(payload.duration_seconds) > 0
        ? Number(payload.duration_seconds)
        : null;
    const computedPct =
      payload.watched_percent != null
        ? Number(payload.watched_percent)
        : durationSeconds
          ? (watchedSeconds / durationSeconds) * 100
          : 0;
    const watchedPercent = Math.min(100, Math.max(0, Math.round(computedPct * 100) / 100));
    const resumeSeconds = Math.max(0, Number(payload.resume_position_seconds) || 0);

    const { data: existingVp } = await db
      .from('lms_video_progress')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('enrolment_id', enrolment.id)
      .eq('lesson_block_id', block.id)
      .maybeSingle();

    const maxWatchedPercent = Math.max(watchedPercent, Number(existingVp?.watched_percent || 0));
    const thresholdMet = Boolean(existingVp?.threshold_met) || maxWatchedPercent >= thresholdPercent;

    const { data: vpRow, error: vpErr } = await db
      .from('lms_video_progress')
      .upsert(
        {
          tenant_id: tenantId,
          enrolment_id: enrolment.id,
          course_id: courseId,
          lesson_id: lessonId,
          lesson_block_id: block.id,
          video_asset_id: block.video_asset_id || null,
          member_id: memberId,
          watched_seconds: Math.max(watchedSeconds, Number(existingVp?.watched_seconds || 0)),
          duration_seconds: durationSeconds ?? existingVp?.duration_seconds ?? null,
          watched_percent: maxWatchedPercent,
          resume_position_seconds: resumeSeconds,
          threshold_percent: thresholdPercent,
          threshold_met: thresholdMet,
          threshold_met_at: thresholdMet ? existingVp?.threshold_met_at || nowIso : null,
          last_watched_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: 'tenant_id,enrolment_id,lesson_block_id' }
      )
      .select('*')
      .single();
    if (vpErr) throw vpErr;
    videoProgress = vpRow;
  }

  // Lesson progress status update
  const requestedStatus = ['not_started', 'in_progress', 'completed'].includes(payload.status)
    ? payload.status
    : videoProgress
      ? 'in_progress'
      : 'completed';

  const { data: existingLp } = await db
    .from('lms_lesson_progress')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('enrolment_id', enrolment.id)
    .eq('lesson_id', lessonId)
    .maybeSingle();

  // Never downgrade a previously completed lesson
  const finalStatus = existingLp?.status === 'completed' ? 'completed' : requestedStatus;

  const { data: lessonProgress, error: lpUpdErr } = await db
    .from('lms_lesson_progress')
    .upsert(
      {
        tenant_id: tenantId,
        enrolment_id: enrolment.id,
        course_id: courseId,
        lesson_id: lessonId,
        member_id: memberId,
        status: finalStatus,
        started_at: existingLp?.started_at || nowIso,
        completed_at:
          finalStatus === 'completed' ? existingLp?.completed_at || nowIso : null,
        last_accessed_at: nowIso,
        completion_source:
          finalStatus === 'completed'
            ? existingLp?.completion_source || (videoProgress ? 'video_threshold' : 'learner')
            : existingLp?.completion_source || null,
        updated_at: nowIso,
      },
      { onConflict: 'tenant_id,enrolment_id,lesson_id' }
    )
    .select('*')
    .single();
  if (lpUpdErr) throw lpUpdErr;

  const evaluation = await evaluateEnrolmentCompletion(db, tenantId, enrolment.id, {
    actor,
    dependencies,
  });

  return {
    ok: true,
    status: 200,
    lesson_progress: lessonProgress,
    video_progress: videoProgress,
    evaluation,
  };
}

/**
 * Retrieve the retained issued certificate PDF for a course completion.
 * Authorised for the learner who earned it OR an LMS administrator.
 */
export async function getIssuedLmsCertificatePdf(
  db,
  tenantId,
  completionId,
  { viewerMemberId = null, isAdmin = false } = {}
) {
  const { data: completion, error } = await db
    .from('lms_course_completion')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', completionId)
    .maybeSingle();
  if (error) throw error;
  if (!completion) {
    return { ok: false, status: 404, error: 'Completion record not found' };
  }

  if (!isAdmin && (!viewerMemberId || String(completion.member_id) !== String(viewerMemberId))) {
    return { ok: false, status: 403, error: 'You do not have access to this certificate' };
  }

  const key = completion.certificate_key || buildLmsCertificateKey(completion.id);
  const issued = await loadIssuedCertificate(db, tenantId, key);
  if (!issued) {
    return { ok: false, status: 404, error: 'Issued certificate is not available' };
  }

  const pdf = await readIssuedCertificate(db, issued);
  const courseTitle = completion.completion_snapshot?.course_title || 'course-certificate';
  const filename = `${courseTitle.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '') || 'course'}-certificate.pdf`;

  return {
    ok: true,
    status: 200,
    pdf,
    filename,
    certificate_number: completion.certificate_number || buildLmsCertificateNumber(completion.id),
  };
}

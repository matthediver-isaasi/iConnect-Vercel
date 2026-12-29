/**
 * LMS Access, Enrolment, Prerequisite & Payment Service
 *
 * Implements:
 * - Independent course visibility & enrolment eligibility configuration and evaluation
 * - Prerequisite course configuration (All vs Any one) with self-reference & cycle prevention
 * - Automatic prerequisite satisfaction from prior completions
 * - Permanent & time-limited access expiry checks
 * - Free self-enrolment and non-member iConnect account/contact registration routing
 * - Paid self-enrolment with separate member/non-member pricing, durable Stripe
 *   PaymentIntent order ledger, and idempotent Xero/QuickBooks invoice reconciliation
 * - Admin individual & bulk enrolment with explicit prerequisite override confirmation
 *   and audit logging
 */

import crypto from 'node:crypto';
import { isUuid, writeLmsAuditLog, getTenantLearningSettings } from './lmsService.js';
import {
  getStripeCredentials as defaultGetStripeCredentials,
  retrieveTenantPaymentIntent as defaultRetrieveTenantPaymentIntent,
  findOrCreateStripeCustomer as defaultFindOrCreateStripeCustomer,
} from './stripeCredentials.js';
import {
  getAccountingProvider as defaultGetAccountingProvider,
  getAccountingConnectionStatus as defaultGetAccountingConnectionStatus,
  buildInvoiceColumnUpdate,
  PROVIDER_NONE,
} from './accountingProvider.js';

export const VALID_VISIBILITIES = Object.freeze(['public', 'members_only', 'restricted', 'private']);
export const VALID_ENROLMENT_ELIGIBILITY_MODES = Object.freeze([
  'match_visibility',
  'all_authenticated',
  'members_only',
  'restricted',
]);
export const VALID_ENROLMENT_MODES = Object.freeze(['free', 'paid', 'admin_only']);
export const VALID_ACCESS_DURATION_TYPES = Object.freeze([
  'permanent',
  'days_from_enrolment',
  'fixed_date',
]);
export const VALID_PREREQUISITE_MODES = Object.freeze(['all', 'any']);
export const VALID_ENROLMENT_STATUSES = Object.freeze([
  'active',
  'completed',
  'cancelled',
  'expired',
  'pending_payment',
]);

const hash = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function dedupeUuids(values, fieldLabel, errors) {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) {
    errors.push(`${fieldLabel} must be a list of IDs`);
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const raw of values) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id) continue;
    if (!isUuid(id)) {
      errors.push(`${fieldLabel} contains an invalid ID`);
      continue;
    }
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function normalizeLegacyEnrolmentMode(mode) {
  const raw = String(mode || 'free').trim().toLowerCase();
  if (raw === 'open' || raw === 'free') return 'free';
  if (raw === 'invite_only' || raw === 'admin_only') return 'admin_only';
  if (raw === 'paid') return 'paid';
  return raw;
}

function parseOptionalPrice(value, label, errors) {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 1000000) {
    errors.push(`${label} must be a non-negative amount`);
    return null;
  }
  return Math.round(num * 100) / 100;
}

/**
 * Extract normalized access configuration from a stored lms_course row + prerequisite IDs.
 */
export function extractCourseAccessConfig(course = {}, prerequisiteCourseIds = []) {
  const rules = course.access_rules && typeof course.access_rules === 'object'
    ? course.access_rules
    : {};
  const visRest = rules.visibility_restrictions && typeof rules.visibility_restrictions === 'object'
    ? rules.visibility_restrictions
    : {};
  const elig = rules.enrolment_eligibility && typeof rules.enrolment_eligibility === 'object'
    ? rules.enrolment_eligibility
    : {};

  const visibility = VALID_VISIBILITIES.includes(course.visibility)
    ? course.visibility
    : 'members_only';
  const enrolmentMode = normalizeLegacyEnrolmentMode(course.enrolment_mode);
  const prereqIds = Array.isArray(prerequisiteCourseIds)
    ? prerequisiteCourseIds.filter(isUuid)
    : [];
  const prerequisiteMode = VALID_PREREQUISITE_MODES.includes(course.prerequisite_mode)
    ? course.prerequisite_mode
    : VALID_PREREQUISITE_MODES.includes(rules.prerequisite_mode)
      ? rules.prerequisite_mode
      : 'all';

  const durationType = VALID_ACCESS_DURATION_TYPES.includes(course.access_duration_type)
    ? course.access_duration_type
    : 'permanent';

  const memberPrice =
    course.member_price_amount !== undefined && course.member_price_amount !== null
      ? Number(course.member_price_amount)
      : course.price_amount !== undefined && course.price_amount !== null
        ? Number(course.price_amount)
        : null;
  const nonMemberPrice =
    course.non_member_price_amount !== undefined && course.non_member_price_amount !== null
      ? Number(course.non_member_price_amount)
      : null;

  return {
    visibility,
    visibility_restrictions: {
      role_ids: Array.isArray(visRest.role_ids) ? visRest.role_ids.filter(isUuid) : [],
      group_ids: Array.isArray(visRest.group_ids) ? visRest.group_ids.filter(isUuid) : [],
      organization_ids: Array.isArray(visRest.organization_ids)
        ? visRest.organization_ids.filter(isUuid)
        : [],
    },
    enrolment_eligibility: {
      mode: VALID_ENROLMENT_ELIGIBILITY_MODES.includes(elig.mode)
        ? elig.mode
        : 'match_visibility',
      role_ids: Array.isArray(elig.role_ids) ? elig.role_ids.filter(isUuid) : [],
      group_ids: Array.isArray(elig.group_ids) ? elig.group_ids.filter(isUuid) : [],
      organization_ids: Array.isArray(elig.organization_ids)
        ? elig.organization_ids.filter(isUuid)
        : [],
    },
    enrolment_mode: VALID_ENROLMENT_MODES.includes(enrolmentMode) ? enrolmentMode : 'free',
    currency: String(course.currency || 'GBP').trim().toUpperCase() || 'GBP',
    member_price_amount: memberPrice,
    non_member_price_amount: nonMemberPrice,
    access_duration_type: durationType,
    access_duration_days:
      durationType === 'days_from_enrolment' && course.access_duration_days != null
        ? Number(course.access_duration_days)
        : null,
    access_expires_at:
      durationType === 'fixed_date' && course.access_expires_at
        ? course.access_expires_at
        : null,
    prerequisites_enabled:
      rules.prerequisites_enabled !== undefined
        ? Boolean(rules.prerequisites_enabled) && prereqIds.length > 0
        : prereqIds.length > 0,
    prerequisite_mode: prerequisiteMode,
    prerequisite_course_ids: prereqIds,
    non_member_registration_enabled: rules.non_member_registration_enabled !== false,
  };
}

/**
 * Normalize and validate an incoming Course Access tab payload.
 */
export function normalizeCourseAccessPayload(body = {}, { defaultCurrency = 'GBP' } = {}) {
  const errors = [];

  const visibility = String(body.visibility || 'members_only').trim();
  if (!VALID_VISIBILITIES.includes(visibility)) {
    errors.push('Course visibility must be public, members_only, restricted, or private');
  }

  const rawVisRest = body.visibility_restrictions || {};
  const visRoleIds = dedupeUuids(rawVisRest.role_ids, 'Visibility membership classifications', errors);
  const visGroupIds = dedupeUuids(rawVisRest.group_ids, 'Visibility member groups', errors);
  const visOrgIds = dedupeUuids(rawVisRest.organization_ids, 'Visibility organisations', errors);

  if (
    visibility === 'restricted' &&
    visRoleIds.length === 0 &&
    visGroupIds.length === 0 &&
    visOrgIds.length === 0
  ) {
    errors.push(
      'Restricted course visibility requires at least one membership classification, group, or organisation'
    );
  }

  const rawElig = body.enrolment_eligibility || {};
  const eligMode = String(rawElig.mode || 'match_visibility').trim();
  if (!VALID_ENROLMENT_ELIGIBILITY_MODES.includes(eligMode)) {
    errors.push(
      'Enrolment eligibility must be match_visibility, all_authenticated, members_only, or restricted'
    );
  }

  const eligRoleIds = dedupeUuids(rawElig.role_ids, 'Eligibility membership classifications', errors);
  const eligGroupIds = dedupeUuids(rawElig.group_ids, 'Eligibility member groups', errors);
  const eligOrgIds = dedupeUuids(rawElig.organization_ids, 'Eligibility organisations', errors);

  if (
    eligMode === 'restricted' &&
    eligRoleIds.length === 0 &&
    eligGroupIds.length === 0 &&
    eligOrgIds.length === 0
  ) {
    errors.push(
      'Restricted enrolment eligibility requires at least one membership classification, group, or organisation'
    );
  }

  const enrolmentMode = normalizeLegacyEnrolmentMode(body.enrolment_mode);
  if (!VALID_ENROLMENT_MODES.includes(enrolmentMode)) {
    errors.push('Enrolment mode must be free, paid, or admin_only');
  }

  const currency = String(body.currency || defaultCurrency || 'GBP').trim().toUpperCase();
  if (currency.length < 3 || currency.length > 10 || !/^[A-Z]{3,10}$/.test(currency)) {
    errors.push('Currency must be a valid 3-letter currency code (e.g. GBP, USD, EUR)');
  }

  let memberPrice = null;
  let nonMemberPrice = null;
  if (enrolmentMode === 'paid') {
    memberPrice = parseOptionalPrice(body.member_price_amount, 'Member price', errors);
    nonMemberPrice = parseOptionalPrice(body.non_member_price_amount, 'Non-member price', errors);
    if (memberPrice === null && nonMemberPrice === null) {
      errors.push('Paid courses require at least a member price or a non-member price');
    } else if ((memberPrice ?? 0) === 0 && (nonMemberPrice ?? 0) === 0) {
      errors.push('Paid courses must have a price greater than zero for at least one audience');
    }
  }

  const durationType = String(body.access_duration_type || 'permanent').trim();
  if (!VALID_ACCESS_DURATION_TYPES.includes(durationType)) {
    errors.push('Access duration must be permanent, days_from_enrolment, or fixed_date');
  }

  let accessDurationDays = null;
  let accessExpiresAt = null;
  if (durationType === 'days_from_enrolment') {
    const parsed = Number(body.access_duration_days);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
      errors.push('Access duration in days must be a whole number between 1 and 3650');
    } else {
      accessDurationDays = parsed;
    }
  } else if (durationType === 'fixed_date') {
    if (!body.access_expires_at) {
      errors.push('An access expiry date is required when using a fixed expiry date');
    } else {
      const dt = new Date(body.access_expires_at);
      if (Number.isNaN(dt.getTime())) {
        errors.push('Access expiry date is invalid');
      } else {
        accessExpiresAt = dt.toISOString();
      }
    }
  }

  const prerequisitesEnabled = Boolean(body.prerequisites_enabled);
  const prerequisiteMode = String(body.prerequisite_mode || 'all').trim();
  if (!VALID_PREREQUISITE_MODES.includes(prerequisiteMode)) {
    errors.push('Prerequisite requirement mode must be all or any');
  }
  const prerequisiteCourseIds = prerequisitesEnabled
    ? dedupeUuids(body.prerequisite_course_ids, 'Prerequisite courses', errors)
    : [];

  const nonMemberRegistrationEnabled = body.non_member_registration_enabled !== false;

  const accessRules = {
    visibility_restrictions:
      visibility === 'restricted'
        ? { role_ids: visRoleIds, group_ids: visGroupIds, organization_ids: visOrgIds }
        : { role_ids: [], group_ids: [], organization_ids: [] },
    enrolment_eligibility:
      eligMode === 'restricted'
        ? {
            mode: 'restricted',
            role_ids: eligRoleIds,
            group_ids: eligGroupIds,
            organization_ids: eligOrgIds,
          }
        : { mode: eligMode, role_ids: [], group_ids: [], organization_ids: [] },
    prerequisites_enabled: prerequisitesEnabled && prerequisiteCourseIds.length > 0,
    prerequisite_mode: prerequisiteMode,
    non_member_registration_enabled: nonMemberRegistrationEnabled,
  };

  return {
    errors,
    data: {
      visibility,
      enrolment_mode: enrolmentMode,
      price_amount: memberPrice ?? nonMemberPrice ?? null,
      member_price_amount: memberPrice,
      non_member_price_amount: nonMemberPrice,
      currency,
      prerequisite_mode: prerequisiteMode,
      access_duration_type: durationType,
      access_duration_days: accessDurationDays,
      access_expires_at: accessExpiresAt,
      access_rules: accessRules,
      prerequisite_course_ids: prerequisiteCourseIds,
    },
  };
}

/**
 * Pure graph cycle & self-reference detector for course prerequisites.
 *
 * @param {string} courseId - Course being updated
 * @param {string[]} proposedPrerequisiteIds - Proposed prerequisite course IDs for `courseId`
 * @param {Array<{ course_id: string, prerequisite_course_id: string }>} existingEdges - All tenant prerequisite edges
 * @returns {{ ok: true } | { ok: false, code: 'PREREQUISITE_SELF_REFERENCE' | 'PREREQUISITE_CYCLE_DETECTED', error: string, cyclePath: string[] }}
 */
export function detectPrerequisiteCycle(courseId, proposedPrerequisiteIds = [], existingEdges = []) {
  for (const prereqId of proposedPrerequisiteIds) {
    if (prereqId === courseId) {
      return {
        ok: false,
        code: 'PREREQUISITE_SELF_REFERENCE',
        error: 'A course cannot be a prerequisite of itself',
        cyclePath: [courseId, courseId],
      };
    }
  }

  if (proposedPrerequisiteIds.length === 0) {
    return { ok: true };
  }

  // Build adjacency map: node -> Set of prerequisite course IDs
  const graph = new Map();
  for (const edge of existingEdges || []) {
    if (!edge?.course_id || !edge?.prerequisite_course_id) continue;
    // Ignore current edges for `courseId` since we are replacing them with proposedPrerequisiteIds
    if (edge.course_id === courseId) continue;
    if (!graph.has(edge.course_id)) graph.set(edge.course_id, new Set());
    graph.get(edge.course_id).add(edge.prerequisite_course_id);
  }
  graph.set(courseId, new Set(proposedPrerequisiteIds));

  // DFS from each proposed prerequisite to see if `courseId` is reachable
  for (const startPrereq of proposedPrerequisiteIds) {
    const visited = new Set();
    const stack = [[startPrereq, [courseId, startPrereq]]];
    while (stack.length > 0) {
      const [current, path] = stack.pop();
      if (visited.has(current)) continue;
      visited.add(current);
      const nextNodes = graph.get(current);
      if (!nextNodes) continue;
      for (const next of nextNodes) {
        if (next === courseId) {
          return {
            ok: false,
            code: 'PREREQUISITE_CYCLE_DETECTED',
            error: 'Circular prerequisite dependency detected. Courses cannot depend on each other directly or indirectly.',
            cyclePath: [...path, courseId],
          };
        }
        if (!visited.has(next)) {
          stack.push([next, [...path, next]]);
        }
      }
    }
  }

  return { ok: true };
}

/**
 * Validate that referenced role, member_group, organization, and prerequisite course IDs
 * exist and belong to this tenant.
 */
async function validateTenantAccessReferences(db, tenantId, normalized) {
  const roleIds = [
    ...new Set([
      ...(normalized.access_rules.visibility_restrictions?.role_ids || []),
      ...(normalized.access_rules.enrolment_eligibility?.role_ids || []),
    ]),
  ];
  const groupIds = [
    ...new Set([
      ...(normalized.access_rules.visibility_restrictions?.group_ids || []),
      ...(normalized.access_rules.enrolment_eligibility?.group_ids || []),
    ]),
  ];
  const orgIds = [
    ...new Set([
      ...(normalized.access_rules.visibility_restrictions?.organization_ids || []),
      ...(normalized.access_rules.enrolment_eligibility?.organization_ids || []),
    ]),
  ];
  const prereqIds = normalized.prerequisite_course_ids || [];

  const [rolesRes, groupsRes, orgsRes, coursesRes] = await Promise.all([
    roleIds.length
      ? db.from('role').select('id').eq('tenant_id', tenantId).in('id', roleIds)
      : { data: [], error: null },
    groupIds.length
      ? db.from('member_group').select('id').eq('tenant_id', tenantId).in('id', groupIds)
      : { data: [], error: null },
    orgIds.length
      ? db.from('organization').select('id').eq('tenant_id', tenantId).in('id', orgIds)
      : { data: [], error: null },
    prereqIds.length
      ? db.from('lms_course').select('id, title').eq('tenant_id', tenantId).in('id', prereqIds)
      : { data: [], error: null },
  ]);

  if (rolesRes.error) throw rolesRes.error;
  if (groupsRes.error) throw groupsRes.error;
  if (orgsRes.error) throw orgsRes.error;
  if (coursesRes.error) throw coursesRes.error;

  if ((rolesRes.data || []).length !== roleIds.length) {
    return { ok: false, status: 400, error: 'One or more selected membership classifications do not belong to this workspace' };
  }
  if ((groupsRes.data || []).length !== groupIds.length) {
    return { ok: false, status: 400, error: 'One or more selected member groups do not belong to this workspace' };
  }
  if ((orgsRes.data || []).length !== orgIds.length) {
    return { ok: false, status: 400, error: 'One or more selected organisations do not belong to this workspace' };
  }
  if ((coursesRes.data || []).length !== prereqIds.length) {
    return { ok: false, status: 400, error: 'One or more selected prerequisite courses do not exist in this workspace' };
  }

  return { ok: true };
}

/**
 * Save Course Access, Pricing, Duration, and Prerequisite configuration.
 */
export async function saveCourseAccessConfig(db, tenantId, courseId, body = {}, actor = null) {
  const { data: course, error: courseErr } = await db
    .from('lms_course')
    .select('id, title, currency')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .maybeSingle();
  if (courseErr) throw courseErr;
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const settings = await getTenantLearningSettings(db, tenantId);
  const { data: normalized, errors } = normalizeCourseAccessPayload(body, {
    defaultCurrency: course.currency || settings.default_currency || 'GBP',
  });
  if (errors.length > 0) {
    return { ok: false, status: 400, error: errors[0], errors };
  }

  // Validate tenant ownership of all referenced IDs
  const refCheck = await validateTenantAccessReferences(db, tenantId, normalized);
  if (!refCheck.ok) return refCheck;

  // Cycle & self-reference guard across all tenant prerequisite edges
  const { data: allEdges, error: edgeErr } = await db
    .from('lms_course_prerequisite')
    .select('course_id, prerequisite_course_id')
    .eq('tenant_id', tenantId);
  if (edgeErr) throw edgeErr;

  const cycleCheck = detectPrerequisiteCycle(
    courseId,
    normalized.prerequisite_course_ids,
    allEdges || []
  );
  if (!cycleCheck.ok) {
    return {
      ok: false,
      status: 409,
      code: cycleCheck.code,
      error: cycleCheck.error,
      cyclePath: cycleCheck.cyclePath,
    };
  }

  const nowIso = new Date().toISOString();
  const { data: updatedCourse, error: updateErr } = await db
    .from('lms_course')
    .update({
      visibility: normalized.visibility,
      enrolment_mode: normalized.enrolment_mode,
      price_amount: normalized.price_amount,
      member_price_amount: normalized.member_price_amount,
      non_member_price_amount: normalized.non_member_price_amount,
      currency: normalized.currency,
      prerequisite_mode: normalized.prerequisite_mode,
      access_duration_type: normalized.access_duration_type,
      access_duration_days: normalized.access_duration_days,
      access_expires_at: normalized.access_expires_at,
      access_rules: normalized.access_rules,
      updated_by_kind: actor?.actor_kind || 'system',
      updated_by_id: actor?.actor_id || null,
      updated_by_name: actor?.actor_name || null,
      updated_at: nowIso,
    })
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .select('*')
    .single();
  if (updateErr) throw updateErr;

  // Replace course prerequisite rows
  const { error: delPrereqErr } = await db
    .from('lms_course_prerequisite')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId);
  if (delPrereqErr) throw delPrereqErr;

  if (normalized.prerequisite_course_ids.length > 0) {
    const prereqRows = normalized.prerequisite_course_ids.map((prereqId) => ({
      tenant_id: tenantId,
      course_id: courseId,
      prerequisite_course_id: prereqId,
      created_at: nowIso,
    }));
    const { error: insPrereqErr } = await db
      .from('lms_course_prerequisite')
      .insert(prereqRows);
    if (insPrereqErr) throw insPrereqErr;
  }

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'course',
    entityId: courseId,
    action: 'access_updated',
    summary: `Updated access & enrolment settings for "${course.title}"`,
    actor,
    details: {
      visibility: normalized.visibility,
      enrolment_mode: normalized.enrolment_mode,
      enrolment_eligibility_mode: normalized.access_rules.enrolment_eligibility?.mode,
      access_duration_type: normalized.access_duration_type,
      prerequisite_mode: normalized.prerequisite_mode,
      prerequisite_count: normalized.prerequisite_course_ids.length,
    },
  });

  return {
    ok: true,
    status: 200,
    course: updatedCourse,
    access: extractCourseAccessConfig(updatedCourse, normalized.prerequisite_course_ids),
  };
}

/**
 * Compute enrolment expiry timestamp from course access duration settings.
 */
export function computeEnrolmentExpiry(course, { enrolledAt = new Date(), customExpiresAt = undefined } = {}) {
  if (customExpiresAt !== undefined) {
    if (customExpiresAt === null || customExpiresAt === '') return null;
    const dt = new Date(customExpiresAt);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  const durationType = course?.access_duration_type || 'permanent';
  if (durationType === 'days_from_enrolment') {
    const days = Number(course?.access_duration_days);
    if (Number.isInteger(days) && days > 0) {
      const base = enrolledAt instanceof Date ? enrolledAt : new Date(enrolledAt);
      return new Date(base.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
    }
  } else if (durationType === 'fixed_date' && course?.access_expires_at) {
    const dt = new Date(course.access_expires_at);
    if (!Number.isNaN(dt.getTime())) return dt.toISOString();
  }

  return null;
}

/**
 * Check if a learner matches a set of audience restrictions (OR across roles, groups, organisations).
 */
export function learnerMatchesRestrictions(learner, restrictions = {}) {
  if (!learner?.isAuthenticated) return false;
  const roleIds = Array.isArray(restrictions.role_ids) ? restrictions.role_ids : [];
  const groupIds = Array.isArray(restrictions.group_ids) ? restrictions.group_ids : [];
  const orgIds = Array.isArray(restrictions.organization_ids) ? restrictions.organization_ids : [];

  if (roleIds.length === 0 && groupIds.length === 0 && orgIds.length === 0) {
    return false;
  }

  if (roleIds.length > 0 && learner.roleId && roleIds.includes(learner.roleId)) {
    return true;
  }
  if (orgIds.length > 0 && learner.organizationId && orgIds.includes(learner.organizationId)) {
    return true;
  }
  if (groupIds.length > 0 && Array.isArray(learner.groupIds)) {
    for (const gid of learner.groupIds) {
      if (groupIds.includes(gid)) return true;
    }
  }

  return false;
}

/**
 * Resolve a learner's membership profile (role, org, active groups, member vs non-member).
 */
export async function resolveLearnerProfile(db, tenantId, memberId, { now = new Date() } = {}) {
  if (!memberId) {
    return {
      isAuthenticated: false,
      memberId: null,
      isMember: false,
      isGuestContact: false,
      roleId: null,
      organizationId: null,
      groupIds: [],
      member: null,
    };
  }

  const [{ data: member, error: memErr }, { data: groupAssignments, error: grpErr }] =
    await Promise.all([
      db
        .from('member')
        .select('id, tenant_id, first_name, last_name, email, role_id, organization_id, is_guest, login_enabled')
        .eq('tenant_id', tenantId)
        .eq('id', memberId)
        .maybeSingle(),
      db
        .from('member_group_assignment')
        .select('group_id, expires_at')
        .eq('member_id', memberId),
    ]);

  if (memErr) throw memErr;
  if (grpErr && grpErr.code !== '42P01') throw grpErr;

  if (!member) {
    return {
      isAuthenticated: false,
      memberId: null,
      isMember: false,
      isGuestContact: false,
      roleId: null,
      organizationId: null,
      groupIds: [],
      member: null,
    };
  }

  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const activeGroupIds = [
    ...new Set(
      (groupAssignments || [])
        .filter((a) => a.group_id && (!a.expires_at || new Date(a.expires_at).toISOString() > nowIso))
        .map((a) => a.group_id)
    ),
  ];

  // A registered non-member contact has is_guest === true (or no member role when flagged guest)
  const isGuestContact = member.is_guest === true;
  const isMember = !isGuestContact;

  return {
    isAuthenticated: true,
    memberId: member.id,
    isMember,
    isGuestContact,
    roleId: member.role_id || null,
    organizationId: member.organization_id || null,
    groupIds: activeGroupIds,
    member,
  };
}

/**
 * Evaluate prerequisite satisfaction for a learner on a course.
 * Automatically honours prior completions recorded in `lms_course_completion`
 * or `lms_enrolment` with status === 'completed'.
 */
export async function evaluateCoursePrerequisites(db, tenantId, courseId, memberId, prerequisiteMode = 'all') {
  const { data: prereqEdges, error: edgeErr } = await db
    .from('lms_course_prerequisite')
    .select('prerequisite_course_id')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId);
  if (edgeErr) throw edgeErr;

  const prereqIds = (prereqEdges || []).map((e) => e.prerequisite_course_id).filter(Boolean);
  if (prereqIds.length === 0) {
    return {
      required: false,
      mode: prerequisiteMode,
      satisfied: true,
      items: [],
      missing: [],
    };
  }

  const { data: prereqCourses, error: coursesErr } = await db
    .from('lms_course')
    .select('id, title, slug, status')
    .eq('tenant_id', tenantId)
    .in('id', prereqIds);
  if (coursesErr) throw coursesErr;

  const completedMap = new Map();
  if (memberId) {
    const [completionsRes, enrolmentsRes] = await Promise.all([
      db
        .from('lms_course_completion')
        .select('course_id, completed_at')
        .eq('tenant_id', tenantId)
        .eq('member_id', memberId)
        .in('course_id', prereqIds),
      db
        .from('lms_enrolment')
        .select('course_id, status, completed_at')
        .eq('tenant_id', tenantId)
        .eq('member_id', memberId)
        .eq('status', 'completed')
        .in('course_id', prereqIds),
    ]);
    if (completionsRes.error) throw completionsRes.error;
    if (enrolmentsRes.error) throw enrolmentsRes.error;

    for (const row of completionsRes.data || []) {
      completedMap.set(row.course_id, row.completed_at || true);
    }
    for (const row of enrolmentsRes.data || []) {
      if (!completedMap.has(row.course_id)) {
        completedMap.set(row.course_id, row.completed_at || true);
      }
    }
  }

  const courseById = new Map((prereqCourses || []).map((c) => [c.id, c]));
  const items = prereqIds
    .map((pid) => {
      const c = courseById.get(pid);
      if (!c) return null;
      const completedAt = completedMap.get(pid) || null;
      return {
        course_id: c.id,
        title: c.title,
        slug: c.slug,
        status: c.status,
        completed: Boolean(completedAt),
        completed_at: typeof completedAt === 'string' ? completedAt : null,
      };
    })
    .filter(Boolean);

  const missing = items.filter((item) => !item.completed);
  const satisfied =
    items.length === 0
      ? true
      : prerequisiteMode === 'any'
        ? items.some((item) => item.completed)
        : missing.length === 0;

  return {
    required: items.length > 0,
    mode: prerequisiteMode,
    satisfied,
    items,
    missing,
  };
}

/**
 * Evaluate visibility, enrolment eligibility, prerequisites, access expiry, and applicable pricing
 * for a learner (or unauthenticated visitor) against a course.
 */
export async function evaluateLearnerCourseAccess(
  db,
  tenantId,
  courseId,
  { memberId = null, isAdmin = false, now = new Date() } = {}
) {
  const { data: course, error: courseErr } = await db
    .from('lms_course')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .maybeSingle();
  if (courseErr) throw courseErr;
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const [learner, prereqEdgesRes, existingEnrolmentRes] = await Promise.all([
    resolveLearnerProfile(db, tenantId, memberId, { now }),
    db
      .from('lms_course_prerequisite')
      .select('prerequisite_course_id')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId),
    memberId
      ? db
          .from('lms_enrolment')
          .select('*')
          .eq('tenant_id', tenantId)
          .eq('course_id', courseId)
          .eq('member_id', memberId)
          .maybeSingle()
      : { data: null, error: null },
  ]);

  if (prereqEdgesRes.error) throw prereqEdgesRes.error;
  if (existingEnrolmentRes.error) throw existingEnrolmentRes.error;

  const prereqIds = (prereqEdgesRes.data || []).map((e) => e.prerequisite_course_id);
  const config = extractCourseAccessConfig(course, prereqIds);
  const enrolment = existingEnrolmentRes.data || null;

  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const isExpired = Boolean(
    enrolment &&
      (enrolment.status === 'expired' ||
        (enrolment.expires_at && new Date(enrolment.expires_at).getTime() <= nowMs))
  );
  const hasActiveEnrolment = Boolean(
    enrolment &&
      (enrolment.status === 'active' || enrolment.status === 'completed') &&
      !isExpired
  );

  // 1. Evaluate Visibility
  let canView = false;
  if (isAdmin || hasActiveEnrolment) {
    canView = true;
  } else if (course.status !== 'published') {
    canView = false;
  } else if (config.visibility === 'public') {
    canView = true;
  } else if (config.visibility === 'members_only') {
    canView = learner.isAuthenticated && learner.isMember;
  } else if (config.visibility === 'restricted') {
    canView = learnerMatchesRestrictions(learner, config.visibility_restrictions);
  } else if (config.visibility === 'private') {
    canView = false;
  }

  // 2. Evaluate Enrolment Eligibility (independently from visibility)
  let eligibleToEnrol = false;
  let eligibilityReasonCode = null;
  let eligibilityReasonMessage = null;
  let requiresAccountRegistration = false;

  const eligMode = config.enrolment_eligibility.mode;
  const effectiveEligMode =
    eligMode === 'match_visibility'
      ? config.visibility === 'public'
        ? 'all_authenticated'
        : config.visibility === 'members_only'
          ? 'members_only'
          : config.visibility === 'restricted'
            ? 'restricted'
            : 'admin_only'
      : eligMode;

  if (course.status !== 'published') {
    eligibilityReasonCode = 'COURSE_NOT_PUBLISHED';
    eligibilityReasonMessage = 'This course is not currently open for enrolment.';
  } else if (config.enrolment_mode === 'admin_only' || effectiveEligMode === 'admin_only') {
    eligibilityReasonCode = 'ADMIN_ONLY_ENROLMENT';
    eligibilityReasonMessage = 'Enrolment for this course is managed by an administrator.';
  } else if (!learner.isAuthenticated) {
    if (effectiveEligMode === 'all_authenticated') {
      requiresAccountRegistration = true;
      eligibilityReasonCode = 'ACCOUNT_REGISTRATION_REQUIRED';
      eligibilityReasonMessage =
        'Sign in or create a free iConnect learner account to enrol in this course.';
    } else {
      eligibilityReasonCode = 'MEMBERSHIP_REQUIRED';
      eligibilityReasonMessage = 'Sign in with an eligible membership account to enrol.';
    }
  } else if (effectiveEligMode === 'all_authenticated') {
    eligibleToEnrol = true;
  } else if (effectiveEligMode === 'members_only') {
    if (learner.isMember) {
      eligibleToEnrol = true;
    } else {
      eligibilityReasonCode = 'MEMBERSHIP_REQUIRED';
      eligibilityReasonMessage = 'This course is only open for enrolment to members.';
    }
  } else if (effectiveEligMode === 'restricted') {
    const restrictionSource =
      eligMode === 'match_visibility'
        ? config.visibility_restrictions
        : config.enrolment_eligibility;
    if (learnerMatchesRestrictions(learner, restrictionSource)) {
      eligibleToEnrol = true;
    } else {
      eligibilityReasonCode = 'ELIGIBILITY_RESTRICTED';
      eligibilityReasonMessage =
        'Your current membership classification, group, or organisation is not eligible to enrol in this course.';
    }
  }

  // 3. Evaluate Prerequisites
  const prerequisites = await evaluateCoursePrerequisites(
    db,
    tenantId,
    courseId,
    learner.memberId,
    config.prerequisite_mode
  );

  // 4. Resolve Pricing
  const pricingTier = learner.isAuthenticated && learner.isMember ? 'member' : 'non_member';
  let applicablePrice = 0;
  let priceAvailableForTier = true;
  if (config.enrolment_mode === 'paid') {
    if (pricingTier === 'member') {
      if (config.member_price_amount !== null) {
        applicablePrice = config.member_price_amount;
      } else if (config.non_member_price_amount !== null) {
        applicablePrice = config.non_member_price_amount;
      } else {
        priceAvailableForTier = false;
      }
    } else {
      if (config.non_member_price_amount !== null) {
        applicablePrice = config.non_member_price_amount;
      } else if (config.member_price_amount !== null) {
        applicablePrice = config.member_price_amount;
      } else {
        priceAvailableForTier = false;
      }
    }
  }

  const requiresPayment = config.enrolment_mode === 'paid' && applicablePrice > 0;

  let canEnrol = eligibleToEnrol && prerequisites.satisfied && priceAvailableForTier && !hasActiveEnrolment;
  let reasonCode = eligibilityReasonCode;
  let reasonMessage = eligibilityReasonMessage;

  if (hasActiveEnrolment) {
    canEnrol = false;
    reasonCode = 'ALREADY_ENROLLED';
    reasonMessage = 'You are already enrolled in this course.';
  } else if (isExpired) {
    reasonCode = 'ACCESS_EXPIRED';
    reasonMessage = 'Your access to this course has expired.';
  } else if (eligibleToEnrol && !prerequisites.satisfied) {
    canEnrol = false;
    reasonCode = 'PREREQUISITES_NOT_MET';
    reasonMessage =
      config.prerequisite_mode === 'any'
        ? 'You must complete at least one prerequisite course before enrolling.'
        : 'You must complete all prerequisite courses before enrolling.';
  } else if (eligibleToEnrol && !priceAvailableForTier) {
    canEnrol = false;
    reasonCode = 'PRICING_UNAVAILABLE';
    reasonMessage = 'Pricing is not configured for your account type.';
  }

  return {
    ok: true,
    status: 200,
    course_id: course.id,
    course_title: course.title,
    course_status: course.status,
    can_view: canView,
    can_enrol: canEnrol,
    has_active_access: hasActiveEnrolment,
    access_expired: isExpired,
    reason_code: reasonCode,
    reason_message: reasonMessage,
    requires_account_registration: requiresAccountRegistration,
    login_url: `/login?redirect=${encodeURIComponent(`/learning/courses/${course.slug || course.id}`)}`,
    enrolment_mode: config.enrolment_mode,
    pricing: {
      currency: config.currency,
      pricing_tier: pricingTier,
      member_price_amount: config.member_price_amount,
      non_member_price_amount: config.non_member_price_amount,
      applicable_amount: applicablePrice,
      applicable_minor: Math.round(applicablePrice * 100),
      requires_payment: requiresPayment,
    },
    access_duration: {
      type: config.access_duration_type,
      days: config.access_duration_days,
      expires_at: config.access_expires_at,
    },
    prerequisites,
    enrolment: enrolment
      ? {
          id: enrolment.id,
          status: isExpired && enrolment.status === 'active' ? 'expired' : enrolment.status,
          source: enrolment.source,
          enrolled_at: enrolment.enrolled_at,
          expires_at: enrolment.expires_at,
          completed_at: enrolment.completed_at,
          prerequisite_override: Boolean(enrolment.prerequisite_override),
        }
      : null,
  };
}

/**
 * Free self-enrolment for an authenticated learner.
 */
export async function selfEnrolInCourse(
  db,
  tenantId,
  courseId,
  { memberId, actor = null, now = new Date() } = {}
) {
  const evalResult = await evaluateLearnerCourseAccess(db, tenantId, courseId, { memberId, now });
  if (!evalResult.ok) return evalResult;

  if (evalResult.requires_account_registration) {
    return {
      ok: false,
      status: 401,
      code: 'ACCOUNT_REGISTRATION_REQUIRED',
      error: evalResult.reason_message,
      requires_account_registration: true,
      login_url: evalResult.login_url,
    };
  }

  if (evalResult.has_active_access) {
    return {
      ok: true,
      status: 200,
      already_enrolled: true,
      enrolment: evalResult.enrolment,
    };
  }

  if (!evalResult.can_enrol) {
    const status =
      evalResult.reason_code === 'PREREQUISITES_NOT_MET' ||
      evalResult.reason_code === 'COURSE_NOT_PUBLISHED'
        ? 409
        : 403;
    return {
      ok: false,
      status,
      code: evalResult.reason_code || 'ENROLMENT_NOT_ALLOWED',
      error: evalResult.reason_message || 'You are not eligible to enrol in this course.',
      prerequisites: evalResult.prerequisites,
    };
  }

  if (evalResult.pricing.requires_payment) {
    return {
      ok: false,
      status: 402,
      code: 'PAYMENT_REQUIRED',
      error: 'Payment is required to enrol in this course.',
      pricing: evalResult.pricing,
    };
  }

  const { data: course, error: cErr } = await db
    .from('lms_course')
    .select('id, title, access_duration_type, access_duration_days, access_expires_at, currency')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .single();
  if (cErr) throw cErr;

  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const expiresAt = computeEnrolmentExpiry(course, { enrolledAt: now });

  const { data: enrolment, error: upsertErr } = await db
    .from('lms_enrolment')
    .upsert(
      {
        tenant_id: tenantId,
        course_id: courseId,
        member_id: memberId,
        status: 'active',
        source: 'self',
        enrolled_at: nowIso,
        expires_at: expiresAt,
        amount_paid: 0,
        currency: course.currency || 'GBP',
        enrolled_by_kind: actor?.actor_kind || 'member',
        enrolled_by_id: actor?.actor_id || String(memberId),
        enrolled_by_name: actor?.actor_name || null,
        updated_at: nowIso,
      },
      { onConflict: 'tenant_id,course_id,member_id' }
    )
    .select('*')
    .single();
  if (upsertErr) throw upsertErr;

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'enrolment',
    entityId: enrolment.id,
    action: 'self_enrolled',
    summary: `Learner self-enrolled in "${course.title}"`,
    actor: actor || { actor_kind: 'member', actor_id: String(memberId), actor_name: 'Learner' },
    details: { courseId, memberId, expiresAt },
  });

  return { ok: true, status: 201, enrolment };
}

/**
 * Durable Paid Course Checkout — Step 1: Initiate (or idempotently resume) Stripe PaymentIntent.
 * Mirrors the durable order + authority-verification pattern in eventFunnelPayment.js.
 */
export async function initiatePaidCourseCheckout(
  db,
  tenantId,
  courseId,
  { memberId, now = new Date() },
  dependencies = {}
) {
  const getStripeCreds = dependencies.getStripeCredentials ?? defaultGetStripeCredentials;
  const createStripeClient =
    dependencies.createStripeClient ??
    (async (secretKey) => {
      const Stripe = (await import('stripe')).default;
      return new Stripe(secretKey);
    });
  const ensureCustomer = dependencies.findOrCreateStripeCustomer ?? defaultFindOrCreateStripeCustomer;

  const evalResult = await evaluateLearnerCourseAccess(db, tenantId, courseId, { memberId, now });
  if (!evalResult.ok) return evalResult;

  if (evalResult.requires_account_registration) {
    return {
      ok: false,
      status: 401,
      code: 'ACCOUNT_REGISTRATION_REQUIRED',
      error: evalResult.reason_message,
      requires_account_registration: true,
      login_url: evalResult.login_url,
    };
  }

  if (evalResult.has_active_access) {
    return { ok: false, status: 409, code: 'ALREADY_ENROLLED', error: 'You are already enrolled in this course.' };
  }

  if (!evalResult.can_enrol) {
    return {
      ok: false,
      status: evalResult.reason_code === 'PREREQUISITES_NOT_MET' ? 409 : 403,
      code: evalResult.reason_code || 'ENROLMENT_NOT_ALLOWED',
      error: evalResult.reason_message,
      prerequisites: evalResult.prerequisites,
    };
  }

  if (!evalResult.pricing.requires_payment) {
    return {
      ok: false,
      status: 400,
      code: 'COURSE_IS_FREE',
      error: 'This course is free for your account. Use free self-enrolment instead.',
    };
  }

  const stripeCreds = await getStripeCreds(tenantId, 'learning');
  if (!stripeCreds || !stripeCreds.is_enabled || !stripeCreds.secret_key || !stripeCreds.publishable_key) {
    return {
      ok: false,
      status: 503,
      code: 'STRIPE_NOT_CONFIGURED',
      error:
        stripeCreds?.configuration_error ||
        'Stripe payments are not enabled for this organisation. Please contact an administrator.',
    };
  }

  const amountMinor = evalResult.pricing.applicable_minor;
  const currency = evalResult.pricing.currency;
  const pricingTier = evalResult.pricing.pricing_tier;
  const stripeMode = stripeCreds.mode === 'test' ? 'test' : 'live';
  const accountFingerprint = hash(stripeCreds.publishable_key).slice(0, 24);

  const learnerProfile = await resolveLearnerProfile(db, tenantId, memberId, { now });
  const learnerName = [learnerProfile.member?.first_name, learnerProfile.member?.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  const learnerEmail = learnerProfile.member?.email || null;

  // Check for an existing reusable pending order for this (tenant, course, member, amount, currency, mode)
  const { data: existingOrders, error: orderFetchErr } = await db
    .from('lms_enrolment_payment_order')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .eq('member_id', memberId)
    .in('state', ['pending', 'processing', 'succeeded'])
    .order('created_at', { ascending: false })
    .limit(5);
  if (orderFetchErr) throw orderFetchErr;

  const stripe = await createStripeClient(stripeCreds.secret_key);

  const reusable = (existingOrders || []).find(
    (o) =>
      o.amount_minor === amountMinor &&
      String(o.currency).toUpperCase() === currency &&
      o.stripe_mode === stripeMode &&
      o.stripe_account_fingerprint === accountFingerprint
  );

  if (reusable?.payment_intent_id) {
    const existingIntent = await stripe.paymentIntents.retrieve(reusable.payment_intent_id);
    if (existingIntent && existingIntent.status !== 'canceled') {
      return {
        ok: true,
        status: 200,
        order_id: reusable.id,
        payment_intent_id: existingIntent.id,
        client_secret: existingIntent.client_secret,
        publishable_key: stripeCreds.publishable_key,
        amount_minor: reusable.amount_minor,
        currency: reusable.currency,
        pricing_tier: reusable.pricing_tier,
        state: existingIntent.status,
      };
    }
  }

  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const orderId = crypto.randomUUID();
  const paymentRequest = {
    amount: amountMinor,
    currency: currency.toLowerCase(),
    payment_method_types: ['card'],
    description: `Course enrolment: ${evalResult.course_title}`.slice(0, 250),
    ...(learnerEmail ? { receipt_email: learnerEmail } : {}),
    metadata: {
      tenant_id: tenantId,
      course_id: courseId,
      member_id: memberId,
      lms_payment_order_id: orderId,
      pricing_tier: pricingTier,
      feature: 'learning',
    },
  };

  // Persist durable order BEFORE calling Stripe
  const { data: order, error: insErr } = await db
    .from('lms_enrolment_payment_order')
    .insert({
      id: orderId,
      tenant_id: tenantId,
      course_id: courseId,
      member_id: memberId,
      state: 'pending',
      pricing_tier: pricingTier,
      amount_minor: amountMinor,
      currency,
      stripe_mode: stripeMode,
      stripe_account_fingerprint: accountFingerprint,
      payment_request: paymentRequest,
      payment_requested_at: nowIso,
      snapshot: {
        course_title: evalResult.course_title,
        learner_name: learnerName || learnerEmail || 'Learner',
        learner_email: learnerEmail,
        organization_id: learnerProfile.organizationId || null,
        pricing: evalResult.pricing,
      },
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('*')
    .single();
  if (insErr) throw insErr;

  // Attach Stripe customer when possible (best-effort)
  const customer = learnerEmail
    ? await ensureCustomer(stripe, {
        email: learnerEmail,
        name: learnerName || undefined,
        metadata: { tenant_id: tenantId, member_id: memberId },
      })
    : null;
  if (customer?.id) {
    paymentRequest.customer = customer.id;
  }

  let intent;
  try {
    intent = await stripe.paymentIntents.create(paymentRequest, {
      idempotencyKey: `lms-enrol:${hash(`${tenantId}:${order.id}`).slice(0, 48)}`,
    });
  } catch (err) {
    await db
      .from('lms_enrolment_payment_order')
      .update({
        state: 'uncertain',
        uncertain_reason: 'provider_create_unconfirmed',
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', tenantId)
      .eq('id', order.id);
    return {
      ok: false,
      status: 503,
      code: 'PAYMENT_UNCERTAIN',
      error: 'Payment could not be started cleanly. Please check status before retrying.',
    };
  }

  const { error: bindErr } = await db
    .from('lms_enrolment_payment_order')
    .update({
      payment_intent_id: intent.id,
      state: intent.status === 'succeeded' ? 'succeeded' : 'processing',
      updated_at: new Date().toISOString(),
    })
    .eq('tenant_id', tenantId)
    .eq('id', order.id);
  if (bindErr) throw bindErr;

  return {
    ok: true,
    status: 201,
    order_id: order.id,
    payment_intent_id: intent.id,
    client_secret: intent.client_secret,
    publishable_key: stripeCreds.publishable_key,
    amount_minor: order.amount_minor,
    currency: order.currency,
    pricing_tier: order.pricing_tier,
    state: intent.status,
  };
}

/**
 * Validate Stripe PaymentIntent evidence against the durable LMS payment order.
 */
export function validateLmsPaymentEvidence(order, intent) {
  if (
    !order ||
    !intent ||
    intent.id !== order.payment_intent_id ||
    intent.amount !== order.amount_minor ||
    String(intent.currency || '').toUpperCase() !== String(order.currency || '').toUpperCase() ||
    intent.metadata?.lms_payment_order_id !== order.id ||
    intent.metadata?.course_id !== order.course_id ||
    intent.metadata?.tenant_id !== order.tenant_id ||
    intent.metadata?.member_id !== order.member_id ||
    intent.livemode !== (order.stripe_mode === 'live')
  ) {
    return {
      ok: false,
      code: 'PAYMENT_AUTHORITY_MISMATCH',
      error: 'The payment could not be verified against this course order. Do not pay again.',
    };
  }

  if (intent.status === 'succeeded' && intent.amount_received != null && intent.amount_received !== order.amount_minor) {
    return {
      ok: false,
      code: 'PAYMENT_AMOUNT_MISMATCH',
      error: 'The received payment amount does not match this course order.',
    };
  }

  return {
    ok: true,
    evidence: {
      id: intent.id,
      status: intent.status,
      amount: intent.amount,
      amount_received: intent.amount_received ?? intent.amount,
      currency: String(intent.currency).toUpperCase(),
      livemode: Boolean(intent.livemode),
      verified_at: new Date().toISOString(),
    },
  };
}

/**
 * Idempotently reconcile an accounting invoice (Xero / QuickBooks) for a paid LMS course order.
 * Never throws away a confirmed enrolment if accounting is not connected or temporarily unavailable.
 */
export async function reconcileCourseOrderInvoice(
  db,
  tenantId,
  orderId,
  dependencies = {},
  { courseId = null } = {}
) {
  const getProvider = dependencies.getAccountingProvider ?? defaultGetAccountingProvider;
  let query = db
    .from('lms_enrolment_payment_order')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', orderId);
  if (courseId) {
    query = query.eq('course_id', courseId);
  }
  const { data: order, error: fetchErr } = await query.maybeSingle();
  if (fetchErr) throw fetchErr;
  if (!order) return { ok: false, status: 404, error: 'Payment order not found' };

  // Already reconciled — idempotent return
  if (order.accounting_invoice_id && ['issued', 'paid'].includes(order.accounting_status)) {
    return {
      ok: true,
      status: 200,
      already_reconciled: true,
      accounting_status: order.accounting_status,
      accounting_provider: order.accounting_provider,
      accounting_invoice_id: order.accounting_invoice_id,
      accounting_invoice_number: order.accounting_invoice_number,
    };
  }

  if (!order.verified_payment && order.state !== 'confirmed' && order.state !== 'succeeded') {
    return { ok: false, status: 409, error: 'Payment must be verified before creating an invoice' };
  }

  const provider = await getProvider(tenantId);
  if (!provider || provider.name === PROVIDER_NONE) {
    await db
      .from('lms_enrolment_payment_order')
      .update({
        accounting_status: 'skipped',
        accounting_provider: PROVIDER_NONE,
        accounting_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', tenantId)
      .eq('id', order.id);
    return { ok: true, status: 200, accounting_status: 'skipped', accounting_provider: PROVIDER_NONE };
  }

  const snapshot = order.snapshot || {};
  const amountMajor = Number((order.amount_minor / 100).toFixed(2));
  const reference = `LMS-${order.id.slice(0, 8).toUpperCase()}`;
  const orderDigest = hash(`${tenantId}:${order.id}`).slice(0, 32);
  const idempotencyKey = `lms-inv-${orderDigest}`;
  const paymentIdempotencyKey = `lms-pay-${orderDigest}`;

  try {
    const invoiceResult = await provider.createMembershipInvoice({
      appTenantId: tenantId,
      organizationName: snapshot.learner_name || snapshot.learner_email || 'Course Learner',
      invoicingEmail: snapshot.learner_email || null,
      invoiceDescription: `Course enrolment: ${snapshot.course_title || 'Online Course'}`,
      finalCost: amountMajor,
      currency: order.currency,
      reference,
      markAsPaid: true,
      stripePaymentIntentId: order.payment_intent_id || undefined,
      idempotencyKey,
      paymentIdempotencyKey,
    });

    const columnPatch = buildInvoiceColumnUpdate(invoiceResult);
    const nextStatus = invoiceResult?.payment_recorded ? 'paid' : 'issued';
    const nowIso = new Date().toISOString();

    await db
      .from('lms_enrolment_payment_order')
      .update({
        accounting_status: nextStatus,
        accounting_provider: provider.name,
        accounting_invoice_id: columnPatch.accounting_invoice_id || null,
        accounting_invoice_number: columnPatch.accounting_invoice_number || null,
        accounting_error: null,
        updated_at: nowIso,
      })
      .eq('tenant_id', tenantId)
      .eq('id', order.id);

    if (order.enrolment_id && columnPatch.accounting_invoice_id) {
      await db
        .from('lms_enrolment')
        .update({
          ...columnPatch,
          updated_at: nowIso,
        })
        .eq('tenant_id', tenantId)
        .eq('id', order.enrolment_id);
    }

    return {
      ok: true,
      status: 200,
      accounting_status: nextStatus,
      accounting_provider: provider.name,
      accounting_invoice_id: columnPatch.accounting_invoice_id || null,
      accounting_invoice_number: columnPatch.accounting_invoice_number || null,
    };
  } catch (err) {
    const message = String(err?.message || 'Accounting invoice reconciliation failed').slice(0, 500);
    await db
      .from('lms_enrolment_payment_order')
      .update({
        accounting_status: 'failed',
        accounting_provider: provider.name,
        accounting_error: message,
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', tenantId)
      .eq('id', order.id);

    return {
      ok: false,
      status: 200, // Enrolment remains confirmed; invoice sync is recoverable
      recoverable: true,
      accounting_status: 'failed',
      accounting_provider: provider.name,
      accounting_error: message,
    };
  }
}

/**
 * Durable Paid Course Checkout — Step 2: Confirm PaymentIntent, activate enrolment,
 * and trigger idempotent accounting invoice reconciliation.
 */
export async function confirmPaidCourseCheckout(
  db,
  tenantId,
  courseId,
  { memberId, orderId, paymentIntentId = null, actor = null, now = new Date() },
  dependencies = {}
) {
  const retrievePI = dependencies.retrieveTenantPaymentIntent ?? defaultRetrieveTenantPaymentIntent;

  let query = db
    .from('lms_enrolment_payment_order')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .eq('member_id', memberId);

  if (orderId) {
    query = query.eq('id', orderId);
  } else if (paymentIntentId) {
    query = query.eq('payment_intent_id', paymentIntentId);
  } else {
    return { ok: false, status: 400, error: 'order_id or payment_intent_id is required' };
  }

  const { data: order, error: orderErr } = await query.maybeSingle();
  if (orderErr) throw orderErr;
  if (!order) return { ok: false, status: 404, error: 'Payment order not found' };

  // Already confirmed — idempotent replay
  if (order.state === 'confirmed' && order.enrolment_id) {
    const { data: existingEnrolment } = await db
      .from('lms_enrolment')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('id', order.enrolment_id)
      .maybeSingle();

    const invoiceRes = await reconcileCourseOrderInvoice(db, tenantId, order.id, dependencies);
    return {
      ok: true,
      status: 200,
      already_confirmed: true,
      order_id: order.id,
      enrolment: existingEnrolment,
      accounting: invoiceRes,
    };
  }

  const targetPiId = order.payment_intent_id || paymentIntentId;
  if (!targetPiId) {
    return { ok: false, status: 409, code: 'PAYMENT_NOT_STARTED', error: 'No Stripe payment intent is bound to this order.' };
  }

  let verifiedEvidence = order.verified_payment || null;
  if (!verifiedEvidence) {
    const retrieved = await retrievePI(tenantId, 'learning', targetPiId);
    if (!retrieved?.paymentIntent) {
      return { ok: false, status: 503, code: 'STRIPE_UNAVAILABLE', error: 'Unable to verify payment with Stripe.' };
    }

    const check = validateLmsPaymentEvidence(order, retrieved.paymentIntent);
    if (!check.ok) {
      return { ok: false, status: 409, code: check.code, error: check.error };
    }

    if (check.evidence.status !== 'succeeded') {
      return {
        ok: false,
        status: 409,
        code: 'PAYMENT_NOT_SUCCEEDED',
        error: `Payment status is "${check.evidence.status}". Complete payment before confirming enrolment.`,
        payment_status: check.evidence.status,
      };
    }

    verifiedEvidence = check.evidence;
    await db
      .from('lms_enrolment_payment_order')
      .update({
        state: 'succeeded',
        verified_payment: verifiedEvidence,
        updated_at: new Date().toISOString(),
      })
      .eq('tenant_id', tenantId)
      .eq('id', order.id);
  }

  const { data: course, error: cErr } = await db
    .from('lms_course')
    .select('id, title, access_duration_type, access_duration_days, access_expires_at, currency')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .single();
  if (cErr) throw cErr;

  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const expiresAt = computeEnrolmentExpiry(course, { enrolledAt: now });
  const amountPaidMajor = Number((order.amount_minor / 100).toFixed(2));

  const { data: enrolment, error: enrolErr } = await db
    .from('lms_enrolment')
    .upsert(
      {
        tenant_id: tenantId,
        course_id: courseId,
        member_id: memberId,
        status: 'active',
        source: 'purchase',
        enrolled_at: nowIso,
        expires_at: expiresAt,
        payment_reference: targetPiId,
        amount_paid: amountPaidMajor,
        currency: order.currency,
        enrolled_by_kind: actor?.actor_kind || 'member',
        enrolled_by_id: actor?.actor_id || String(memberId),
        enrolled_by_name: actor?.actor_name || null,
        metadata: {
          payment_order_id: order.id,
          pricing_tier: order.pricing_tier,
        },
        updated_at: nowIso,
      },
      { onConflict: 'tenant_id,course_id,member_id' }
    )
    .select('*')
    .single();
  if (enrolErr) throw enrolErr;

  await db
    .from('lms_enrolment_payment_order')
    .update({
      state: 'confirmed',
      enrolment_id: enrolment.id,
      updated_at: nowIso,
    })
    .eq('tenant_id', tenantId)
    .eq('id', order.id);

  const accounting = await reconcileCourseOrderInvoice(db, tenantId, order.id, dependencies);

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'enrolment',
    entityId: enrolment.id,
    action: 'paid_enrolment_confirmed',
    summary: `Confirmed paid enrolment in "${course.title}" (${order.currency} ${amountPaidMajor.toFixed(2)})`,
    actor: actor || { actor_kind: 'member', actor_id: String(memberId), actor_name: 'Learner' },
    details: {
      courseId,
      memberId,
      orderId: order.id,
      paymentIntentId: targetPiId,
      amountPaid: amountPaidMajor,
      currency: order.currency,
      pricingTier: order.pricing_tier,
      accountingStatus: accounting.accounting_status,
      accountingInvoiceNumber: accounting.accounting_invoice_number || null,
    },
  });

  return {
    ok: true,
    status: 200,
    order_id: order.id,
    enrolment,
    accounting,
  };
}

/**
 * Admin Individual and Bulk Enrolment.
 *
 * Accepts explicit `member_ids` AND/OR audience selectors (`role_ids`, `group_ids`, `organization_ids`).
 * Checks prerequisite completion for every target learner:
 * - If any learner has unmet prerequisites and `override_prerequisites !== true`, returns 409
 *   with `code: 'PREREQUISITE_OVERRIDE_REQUIRED'` and the list of learners needing override.
 * - When `override_prerequisites === true`, records override metadata on `lms_enrolment`
 *   and writes explicit audit log entries.
 */
export async function adminEnrolLearners(
  db,
  tenantId,
  courseId,
  {
    memberIds = [],
    roleIds = [],
    groupIds = [],
    organizationIds = [],
    expiresAt = undefined,
    overridePrerequisites = false,
    overrideReason = '',
    actor = null,
    now = new Date(),
  } = {}
) {
  const { data: course, error: courseErr } = await db
    .from('lms_course')
    .select('id, title, status, prerequisite_mode, access_duration_type, access_duration_days, access_expires_at, currency')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .maybeSingle();
  if (courseErr) throw courseErr;
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const cleanMemberIds = [...new Set((memberIds || []).filter(isUuid))];
  const cleanRoleIds = [...new Set((roleIds || []).filter(isUuid))];
  const cleanGroupIds = [...new Set((groupIds || []).filter(isUuid))];
  const cleanOrgIds = [...new Set((organizationIds || []).filter(isUuid))];

  // Resolve target member IDs from explicit list + audience filters
  const resolvedIds = new Set(cleanMemberIds);

  if (cleanRoleIds.length > 0) {
    const { data: byRole, error } = await db
      .from('member')
      .select('id')
      .eq('tenant_id', tenantId)
      .in('role_id', cleanRoleIds);
    if (error) throw error;
    for (const m of byRole || []) resolvedIds.add(m.id);
  }

  if (cleanOrgIds.length > 0) {
    const { data: byOrg, error } = await db
      .from('member')
      .select('id')
      .eq('tenant_id', tenantId)
      .in('organization_id', cleanOrgIds);
    if (error) throw error;
    for (const m of byOrg || []) resolvedIds.add(m.id);
  }

  if (cleanGroupIds.length > 0) {
    const nowIsoCheck = (now instanceof Date ? now : new Date(now)).toISOString();
    const { data: assignments, error } = await db
      .from('member_group_assignment')
      .select('member_id, expires_at')
      .in('group_id', cleanGroupIds);
    if (error) throw error;
    const activeAssignIds = (assignments || [])
      .filter((a) => a.member_id && (!a.expires_at || new Date(a.expires_at).toISOString() > nowIsoCheck))
      .map((a) => a.member_id);
    if (activeAssignIds.length > 0) {
      // Ensure tenant isolation by checking against tenant member table
      const { data: tenantMembers, error: tmErr } = await db
        .from('member')
        .select('id')
        .eq('tenant_id', tenantId)
        .in('id', [...new Set(activeAssignIds)]);
      if (tmErr) throw tmErr;
      for (const m of tenantMembers || []) resolvedIds.add(m.id);
    }
  }

  const targetIds = [...resolvedIds];
  if (targetIds.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'Select at least one learner, classification, group, or organisation to enrol.',
    };
  }

  // Verify all target members exist in this tenant
  const { data: members, error: memErr } = await db
    .from('member')
    .select('id, first_name, last_name, email')
    .eq('tenant_id', tenantId)
    .in('id', targetIds);
  if (memErr) throw memErr;

  const memberById = new Map((members || []).map((m) => [m.id, m]));
  const validTargetIds = targetIds.filter((id) => memberById.has(id));
  if (validTargetIds.length === 0) {
    return { ok: false, status: 404, error: 'No matching learners found in this workspace.' };
  }

  // Check existing enrolments so we don't overwrite completed enrolments
  const { data: existingEnrolments, error: existErr } = await db
    .from('lms_enrolment')
    .select('id, member_id, status, expires_at')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .in('member_id', validTargetIds);
  if (existErr) throw existErr;

  const existingByMember = new Map((existingEnrolments || []).map((e) => [e.member_id, e]));
  const skippedAlreadyEnrolled = [];
  const toEnrolIds = [];
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();

  for (const mid of validTargetIds) {
    const existing = existingByMember.get(mid);
    const isActiveOrCompleted =
      existing &&
      (existing.status === 'completed' ||
        (existing.status === 'active' &&
          (!existing.expires_at || new Date(existing.expires_at).getTime() > nowMs)));
    if (isActiveOrCompleted) {
      skippedAlreadyEnrolled.push(mid);
    } else {
      toEnrolIds.push(mid);
    }
  }

  if (toEnrolIds.length === 0) {
    return {
      ok: true,
      status: 200,
      enrolled_count: 0,
      skipped_count: skippedAlreadyEnrolled.length,
      enrolments: [],
      message: 'All selected learners are already actively enrolled or have completed this course.',
    };
  }

  // Batch-check prerequisites across all target learners in O(1) queries
  const unmetLearners = [];
  const { data: prereqEdges, error: prereqEdgeErr } = await db
    .from('lms_course_prerequisite')
    .select('prerequisite_course_id')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId);
  if (prereqEdgeErr) throw prereqEdgeErr;

  const prereqIds = (prereqEdges || []).map((e) => e.prerequisite_course_id).filter(Boolean);
  if (prereqIds.length > 0) {
    const [prereqCoursesRes, completionsRes, completedEnrolmentsRes] = await Promise.all([
      db
        .from('lms_course')
        .select('id, title')
        .eq('tenant_id', tenantId)
        .in('id', prereqIds),
      db
        .from('lms_course_completion')
        .select('member_id, course_id')
        .eq('tenant_id', tenantId)
        .in('member_id', toEnrolIds)
        .in('course_id', prereqIds),
      db
        .from('lms_enrolment')
        .select('member_id, course_id, status')
        .eq('tenant_id', tenantId)
        .in('member_id', toEnrolIds)
        .eq('status', 'completed')
        .in('course_id', prereqIds),
    ]);
    if (prereqCoursesRes.error) throw prereqCoursesRes.error;
    if (completionsRes.error) throw completionsRes.error;
    if (completedEnrolmentsRes.error) throw completedEnrolmentsRes.error;

    const prereqCourses = (prereqCoursesRes.data || []).filter((c) => c?.id);
    const completedByMember = new Map();
    const markCompleted = (mid, cid) => {
      if (!completedByMember.has(mid)) completedByMember.set(mid, new Set());
      completedByMember.get(mid).add(cid);
    };
    for (const row of completionsRes.data || []) markCompleted(row.member_id, row.course_id);
    for (const row of completedEnrolmentsRes.data || []) markCompleted(row.member_id, row.course_id);

    const prereqMode = course.prerequisite_mode || 'all';
    for (const mid of toEnrolIds) {
      const doneSet = completedByMember.get(mid) || new Set();
      const missing = prereqCourses.filter((c) => !doneSet.has(c.id));
      const satisfied =
        prereqCourses.length === 0
          ? true
          : prereqMode === 'any'
            ? prereqCourses.some((c) => doneSet.has(c.id))
            : missing.length === 0;
      if (!satisfied) {
        const m = memberById.get(mid);
        const displayName =
          [m?.first_name, m?.last_name].filter(Boolean).join(' ').trim() || m?.email || mid;
        unmetLearners.push({
          member_id: mid,
          name: displayName,
          email: m?.email || null,
          missing_prerequisites: missing.map((p) => ({
            course_id: p.id,
            title: p.title,
          })),
        });
      }
    }
  }

  if (unmetLearners.length > 0 && !overridePrerequisites) {
    return {
      ok: false,
      status: 409,
      code: 'PREREQUISITE_OVERRIDE_REQUIRED',
      error: `${unmetLearners.length} selected learner(s) have not completed the prerequisite course(s). Explicit confirmation is required to override prerequisites.`,
      unmet_learners: unmetLearners,
      prerequisite_mode: course.prerequisite_mode || 'all',
    };
  }

  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const computedExpiry = computeEnrolmentExpiry(course, {
    enrolledAt: now,
    customExpiresAt: expiresAt,
  });
  const unmetSet = new Set(unmetLearners.map((u) => u.member_id));
  const cleanReason = String(overrideReason || '').trim().slice(0, 500) || null;

  const rows = toEnrolIds.map((mid) => {
    const wasOverridden = unmetSet.has(mid) && Boolean(overridePrerequisites);
    return {
      tenant_id: tenantId,
      course_id: courseId,
      member_id: mid,
      status: 'active',
      source: 'admin',
      enrolled_at: nowIso,
      expires_at: computedExpiry,
      enrolled_by_kind: actor?.actor_kind || 'system',
      enrolled_by_id: actor?.actor_id || null,
      enrolled_by_name: actor?.actor_name || null,
      prerequisite_override: wasOverridden,
      prerequisite_override_reason: wasOverridden ? cleanReason : null,
      prerequisite_override_by_id: wasOverridden ? actor?.actor_id || null : null,
      prerequisite_override_by_name: wasOverridden ? actor?.actor_name || null : null,
      prerequisite_override_at: wasOverridden ? nowIso : null,
      updated_at: nowIso,
    };
  });

  const { data: createdEnrolments, error: upsertErr } = await db
    .from('lms_enrolment')
    .upsert(rows, { onConflict: 'tenant_id,course_id,member_id' })
    .select('*');
  if (upsertErr) throw upsertErr;

  const overriddenCount = unmetLearners.length;
  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'course',
    entityId: courseId,
    action: overriddenCount > 0 ? 'admin_enrolment_prerequisite_override' : 'admin_enrolment',
    summary:
      overriddenCount > 0
        ? `Admin enrolled ${rows.length} learner(s) into "${course.title}" (${overriddenCount} with prerequisite override)`
        : `Admin enrolled ${rows.length} learner(s) into "${course.title}"`,
    actor,
    details: {
      courseId,
      enrolledCount: rows.length,
      skippedCount: skippedAlreadyEnrolled.length,
      memberIds: toEnrolIds,
      expiresAt: computedExpiry,
      prerequisiteOverride: overriddenCount > 0,
      overriddenMemberIds: unmetLearners.map((u) => u.member_id),
      overrideReason: cleanReason,
    },
  });

  return {
    ok: true,
    status: 201,
    enrolled_count: rows.length,
    skipped_count: skippedAlreadyEnrolled.length,
    overridden_count: overriddenCount,
    enrolments: createdEnrolments || [],
  };
}

/**
 * Update an existing enrolment's access expiry or status (admin action).
 */
export async function updateCourseEnrolment(
  db,
  tenantId,
  courseId,
  enrolmentId,
  { expiresAt = undefined, status = undefined, actor = null } = {}
) {
  const { data: existing, error: fetchErr } = await db
    .from('lms_enrolment')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .eq('id', enrolmentId)
    .maybeSingle();
  if (fetchErr) throw fetchErr;
  if (!existing) {
    return { ok: false, status: 404, error: 'Enrolment not found' };
  }

  const patch = { updated_at: new Date().toISOString() };
  if (expiresAt !== undefined) {
    if (expiresAt === null || expiresAt === '') {
      patch.expires_at = null;
      // If reactivating an expired enrolment by removing expiry
      if (existing.status === 'expired' && status === undefined) {
        patch.status = 'active';
      }
    } else {
      const dt = new Date(expiresAt);
      if (Number.isNaN(dt.getTime())) {
        return { ok: false, status: 400, error: 'Invalid expiry date' };
      }
      patch.expires_at = dt.toISOString();
      if (existing.status === 'expired' && dt.getTime() > Date.now() && status === undefined) {
        patch.status = 'active';
      }
    }
  }

  if (status !== undefined) {
    if (!VALID_ENROLMENT_STATUSES.includes(status)) {
      return { ok: false, status: 400, error: 'Invalid enrolment status' };
    }
    patch.status = status;
  }

  const { data: updated, error: updateErr } = await db
    .from('lms_enrolment')
    .update(patch)
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .eq('id', enrolmentId)
    .select('*')
    .single();
  if (updateErr) throw updateErr;

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'enrolment',
    entityId: enrolmentId,
    action: 'enrolment_updated',
    summary: `Updated enrolment access settings`,
    actor,
    details: {
      courseId,
      memberId: existing.member_id,
      previousStatus: existing.status,
      nextStatus: updated.status,
      previousExpiresAt: existing.expires_at,
      nextExpiresAt: updated.expires_at,
    },
  });

  return { ok: true, status: 200, enrolment: updated };
}

/**
 * List course enrolments enriched with learner details, role, organisation, and effective expiry status.
 */
export async function listCourseEnrolments(db, tenantId, courseId, { search = '', status = 'all', now = new Date() } = {}) {
  const { data: enrolments, error } = await db
    .from('lms_enrolment')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId)
    .order('enrolled_at', { ascending: false });
  if (error) throw error;

  const memberIds = [...new Set((enrolments || []).map((e) => e.member_id).filter(Boolean))];
  const membersById = new Map();
  const rolesById = new Map();
  const orgsById = new Map();

  if (memberIds.length > 0) {
    const { data: members } = await db
      .from('member')
      .select('id, first_name, last_name, email, role_id, organization_id, is_guest')
      .eq('tenant_id', tenantId)
      .in('id', memberIds);

    const roleIds = new Set();
    const orgIds = new Set();
    for (const m of members || []) {
      membersById.set(m.id, m);
      if (m.role_id) roleIds.add(m.role_id);
      if (m.organization_id) orgIds.add(m.organization_id);
    }

    const [rolesRes, orgsRes] = await Promise.all([
      roleIds.size
        ? db.from('role').select('id, name').eq('tenant_id', tenantId).in('id', [...roleIds])
        : { data: [] },
      orgIds.size
        ? db.from('organization').select('id, name').eq('tenant_id', tenantId).in('id', [...orgIds])
        : { data: [] },
    ]);

    for (const r of rolesRes.data || []) rolesById.set(r.id, r.name);
    for (const o of orgsRes.data || []) orgsById.set(o.id, o.name);
  }

  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  let items = (enrolments || []).map((e) => {
    const m = membersById.get(e.member_id);
    const fullName = [m?.first_name, m?.last_name].filter(Boolean).join(' ').trim();
    const isExpired = Boolean(
      e.status === 'expired' ||
        (e.status === 'active' && e.expires_at && new Date(e.expires_at).getTime() <= nowMs)
    );
    return {
      ...e,
      effective_status: isExpired ? 'expired' : e.status,
      is_expired: isExpired,
      learner_name: fullName || m?.email || 'Unknown learner',
      learner_email: m?.email || null,
      learner_role_name: m?.role_id ? rolesById.get(m.role_id) || null : null,
      learner_organization_name: m?.organization_id ? orgsById.get(m.organization_id) || null : null,
      is_guest_learner: m?.is_guest === true,
    };
  });

  if (status && status !== 'all') {
    items = items.filter((item) => item.effective_status === status);
  }
  if (search) {
    const q = search.trim().toLowerCase();
    items = items.filter(
      (item) =>
        item.learner_name.toLowerCase().includes(q) ||
        (item.learner_email && item.learner_email.toLowerCase().includes(q)) ||
        (item.learner_organization_name && item.learner_organization_name.toLowerCase().includes(q))
    );
  }

  return items;
}

/**
 * Load payment / accounting readiness summary for the Course Editor Access tab.
 */
export async function getPaymentAndAccountingReadiness(tenantId, dependencies = {}) {
  const getStripeCreds = dependencies.getStripeCredentials ?? defaultGetStripeCredentials;
  const getAccountingStatus =
    dependencies.getAccountingConnectionStatus ?? defaultGetAccountingConnectionStatus;

  const [stripeCreds, accountingStatus] = await Promise.all([
    getStripeCreds(tenantId, 'learning').catch(() => null),
    getAccountingStatus(tenantId).catch(() => ({ provider: PROVIDER_NONE, connected: false })),
  ]);

  return {
    stripe_enabled: Boolean(
      stripeCreds?.is_enabled && stripeCreds?.secret_key && stripeCreds?.publishable_key
    ),
    stripe_mode: stripeCreds?.mode || 'live',
    stripe_configuration_error: stripeCreds?.configuration_error || null,
    accounting_provider: accountingStatus?.provider || PROVIDER_NONE,
    accounting_connected: Boolean(accountingStatus?.connected),
  };
}

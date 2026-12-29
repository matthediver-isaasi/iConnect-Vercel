/**
 * LMS Core Domain Service
 *
 * Shared multi-tenant helpers for courses, optional modules, lessons,
 * flexible lesson content blocks, drip-release availability rules,
 * Mux video asset reference tracking, status lifecycle transitions,
 * safe duplication, tenant learning defaults, and audit logging.
 */

import crypto from 'node:crypto';
import { supabase as defaultSupabase } from './database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
  hasFeatureAccess as defaultHasFeatureAccess,
} from './tenantContext.js';
import { normalizeInlineAssessmentInput } from './lmsAssessmentService.js';

async function serializeVideoAssetSafe(row, options) {
  try {
    const mod = await import('./videoAssetService.js');
    if (typeof mod?.serializeVideoAsset === 'function') {
      return mod.serializeVideoAsset(row, options);
    }
  } catch {
    // Fallback when optional Mux SDK package is not installed in isolated test envs
  }
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    title: row.title || row.original_filename || 'Untitled video',
    status: row.status,
    duration_seconds: row.duration_seconds != null ? Number(row.duration_seconds) : null,
    thumbnail_url: row.thumbnail_url || null,
  };
}

export const VALID_COURSE_STATUSES = Object.freeze(['draft', 'published', 'archived']);
export const VALID_AVAILABILITY_MODES = Object.freeze([
  'immediate',
  'days_after_enrolment',
  'specific_date',
  'after_previous',
]);
export const VALID_BLOCK_TYPES = Object.freeze([
  'rich_text',
  'image',
  'video',
  'audio',
  'pdf',
  'resource',
  'external_link',
  'event_webinar',
  'quiz',
  'assignment',
]);
export const VALID_CATALOGUE_VISIBILITIES = Object.freeze(['members_only', 'public', 'private']);

export const DEFAULT_TENANT_LEARNING_SETTINGS = Object.freeze({
  default_video_watch_threshold_percent: 90,
  default_sequential_learning: false,
  default_course_categories: [],
  default_currency: 'GBP',
  default_catalogue_visibility: 'members_only',
  default_drip_notifications_enabled: true,
  default_certificate_template_id: null,
  learner_catalogue_title: 'Course Catalogue',
  learner_my_learning_title: 'My Learning',
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function slugifyCourseTitle(title) {
  const base = String(title || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return base || 'untitled-course';
}

export async function generateUniqueCourseSlug(db, tenantId, baseTitle, excludeCourseId = null) {
  const baseSlug = slugifyCourseTitle(baseTitle);
  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = attempt === 0 ? baseSlug : `${baseSlug}-${attempt + 1}`;
    let query = db
      .from('lms_course')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('slug', candidate);
    if (excludeCourseId) {
      query = query.neq('id', excludeCourseId);
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    if (!data) return candidate;
  }
  return `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;
}

export function extractActorFromContext(context) {
  if (!context) {
    return { actor_kind: 'system', actor_id: null, actor_name: 'System' };
  }
  if (context.tenantUserId) {
    return {
      actor_kind: 'tenant_user',
      actor_id: String(context.tenantUserId),
      actor_name: context.actorName || 'Workspace Admin',
    };
  }
  if (context.memberId) {
    return {
      actor_kind: 'member',
      actor_id: String(context.memberId),
      actor_name: context.actorName || 'Member',
    };
  }
  return { actor_kind: 'system', actor_id: null, actor_name: 'System' };
}

/**
 * Enforce authentication, tenant isolation, and LMS RBAC permission.
 * Tenant admin sessions always pass; portal members must have admin access
 * OR not have the required learning permission excluded on their role.
 */
export async function requireLmsPermission(req, res, permission, dependencies = {}) {
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;
  const checkFeature = dependencies.hasFeatureAccess ?? defaultHasFeatureAccess;
  const db = dependencies.db ?? defaultSupabase;

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }

  let allowed = await checkAdmin(context);
  if (!allowed && context.roleId && permission) {
    allowed = await checkFeature(
      context.roleId,
      permission,
      context.memberExcludedFeatures || []
    );
  }

  if (!allowed) {
    res.status(403).json({
      error: 'You do not have permission to perform this Learning action',
      requiredPermission: permission,
    });
    return null;
  }

  // Enrich actor display name if possible (non-fatal)
  let actorName = context.tenantUserId ? 'Workspace Admin' : 'Administrator';
  if (db && context.memberId) {
    try {
      const { data: member } = await db
        .from('member')
        .select('first_name, last_name, email')
        .eq('id', context.memberId)
        .maybeSingle();
      if (member) {
        const fullName = [member.first_name, member.last_name].filter(Boolean).join(' ').trim();
        actorName = fullName || member.email || actorName;
      }
    } catch {
      // non-fatal
    }
  }

  return {
    ...context,
    actor: extractActorFromContext({ ...context, actorName }),
  };
}

export async function writeLmsAuditLog(
  db,
  { tenantId, entityType, entityId, action, summary = '', actor = null, details = {} }
) {
  if (!db || !tenantId) return null;
  const resolvedActor = actor || { actor_kind: 'system', actor_id: null, actor_name: 'System' };
  const { data, error } = await db
    .from('lms_audit_log')
    .insert({
      tenant_id: tenantId,
      entity_type: String(entityType || 'course').slice(0, 80),
      entity_id: String(entityId || '').slice(0, 200),
      action: String(action || 'updated').slice(0, 80),
      summary: String(summary || ''),
      actor_kind: resolvedActor.actor_kind || 'system',
      actor_id: resolvedActor.actor_id || null,
      actor_name: resolvedActor.actor_name || null,
      details: details && typeof details === 'object' ? details : {},
    })
    .select('*')
    .single();
  if (error) {
    console.error('[lmsService] Failed to write audit log:', error.message);
    return null;
  }
  return data;
}

export async function getTenantLearningSettings(db, tenantId) {
  const { data, error } = await db
    .from('lms_tenant_settings')
    .select('*')
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    return {
      tenant_id: tenantId,
      ...DEFAULT_TENANT_LEARNING_SETTINGS,
    };
  }
  return {
    ...DEFAULT_TENANT_LEARNING_SETTINGS,
    ...data,
    default_course_categories: Array.isArray(data.default_course_categories)
      ? data.default_course_categories
      : [],
  };
}

export function normalizeTenantLearningSettingsPatch(body) {
  const errors = [];
  const patch = {};

  if (body.default_video_watch_threshold_percent !== undefined) {
    const n = Number(body.default_video_watch_threshold_percent);
    if (!Number.isInteger(n) || n < 1 || n > 100) {
      errors.push('Default video watched threshold must be a whole number between 1 and 100');
    } else {
      patch.default_video_watch_threshold_percent = n;
    }
  }

  if (body.default_sequential_learning !== undefined) {
    patch.default_sequential_learning = Boolean(body.default_sequential_learning);
  }

  if (body.default_course_categories !== undefined) {
    if (!Array.isArray(body.default_course_categories)) {
      errors.push('Default course categories must be a list');
    } else {
      const cleaned = [];
      const seen = new Set();
      for (const raw of body.default_course_categories) {
        const label = String(raw || '').trim().slice(0, 80);
        if (!label) continue;
        const key = label.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        cleaned.push(label);
      }
      patch.default_course_categories = cleaned.slice(0, 50);
    }
  }

  if (body.default_currency !== undefined) {
    const cur = String(body.default_currency || '').trim().toUpperCase();
    if (cur.length < 3 || cur.length > 10) {
      errors.push('Default currency must be a valid currency code (e.g. GBP, USD, EUR)');
    } else {
      patch.default_currency = cur;
    }
  }

  if (body.default_catalogue_visibility !== undefined) {
    const vis = String(body.default_catalogue_visibility || '').trim();
    if (!VALID_CATALOGUE_VISIBILITIES.includes(vis)) {
      errors.push('Default catalogue visibility must be members_only, public, or private');
    } else {
      patch.default_catalogue_visibility = vis;
    }
  }

  if (body.default_drip_notifications_enabled !== undefined) {
    patch.default_drip_notifications_enabled = Boolean(body.default_drip_notifications_enabled);
  }

  if (body.default_certificate_template_id !== undefined) {
    const val = body.default_certificate_template_id;
    if (val === null || val === '') {
      patch.default_certificate_template_id = null;
    } else if (isUuid(val)) {
      patch.default_certificate_template_id = val;
    } else {
      errors.push('Default certificate template ID must be a valid UUID');
    }
  }

  if (body.learner_catalogue_title !== undefined) {
    const val = String(body.learner_catalogue_title || '').trim();
    if (!val || val.length > 120) {
      errors.push('Course Catalogue label must be between 1 and 120 characters');
    } else {
      patch.learner_catalogue_title = val;
    }
  }

  if (body.learner_my_learning_title !== undefined) {
    const val = String(body.learner_my_learning_title || '').trim();
    if (!val || val.length > 120) {
      errors.push('My Learning label must be between 1 and 120 characters');
    } else {
      patch.learner_my_learning_title = val;
    }
  }

  return { patch, errors };
}

export async function upsertTenantLearningSettings(db, tenantId, body, actor) {
  const { patch, errors } = normalizeTenantLearningSettingsPatch(body || {});
  if (errors.length > 0) {
    return { ok: false, status: 400, error: errors[0], errors };
  }

  const current = await getTenantLearningSettings(db, tenantId);
  const nextRow = {
    tenant_id: tenantId,
    default_video_watch_threshold_percent:
      patch.default_video_watch_threshold_percent ?? current.default_video_watch_threshold_percent,
    default_sequential_learning:
      patch.default_sequential_learning ?? current.default_sequential_learning,
    default_course_categories:
      patch.default_course_categories ?? current.default_course_categories,
    default_currency: patch.default_currency ?? current.default_currency,
    default_catalogue_visibility:
      patch.default_catalogue_visibility ?? current.default_catalogue_visibility,
    default_drip_notifications_enabled:
      patch.default_drip_notifications_enabled ?? current.default_drip_notifications_enabled,
    default_certificate_template_id:
      patch.default_certificate_template_id !== undefined
        ? patch.default_certificate_template_id
        : current.default_certificate_template_id,
    learner_catalogue_title: patch.learner_catalogue_title ?? current.learner_catalogue_title,
    learner_my_learning_title: patch.learner_my_learning_title ?? current.learner_my_learning_title,
    updated_by_kind: actor?.actor_kind || 'system',
    updated_by_id: actor?.actor_id || null,
    updated_by_name: actor?.actor_name || null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await db
    .from('lms_tenant_settings')
    .upsert(nextRow, { onConflict: 'tenant_id' })
    .select('*')
    .single();
  if (error) throw error;

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'settings',
    entityId: tenantId,
    action: 'settings_updated',
    summary: 'Updated workspace learning settings',
    actor,
    details: { updatedFields: Object.keys(patch) },
  });

  return { ok: true, status: 200, settings: data };
}

export function normalizeCourseDetailsPayload(body = {}, { isCreate = false, defaults = null } = {}) {
  const errors = [];
  const data = {};

  if (isCreate || body.title !== undefined) {
    const title = String(body.title || '').trim();
    if (!title) {
      errors.push('Course title is required');
    } else if (title.length > 300) {
      errors.push('Course title must be 300 characters or fewer');
    } else {
      data.title = title;
    }
  }

  if (body.description !== undefined) {
    data.description = typeof body.description === 'string' ? body.description : '';
  } else if (isCreate) {
    data.description = '';
  }

  if (body.learning_objectives !== undefined) {
    if (!Array.isArray(body.learning_objectives)) {
      errors.push('Learning objectives must be a list');
    } else {
      data.learning_objectives = body.learning_objectives
        .map((item) => String(item || '').trim())
        .filter(Boolean)
        .slice(0, 30);
    }
  } else if (isCreate) {
    data.learning_objectives = [];
  }

  if (body.banner_image_url !== undefined) {
    const url = body.banner_image_url ? String(body.banner_image_url).trim() : null;
    data.banner_image_url = url || null;
  }

  if (body.category !== undefined) {
    const cat = body.category ? String(body.category).trim().slice(0, 120) : null;
    data.category = cat || null;
  }

  if (body.estimated_duration_minutes !== undefined) {
    if (body.estimated_duration_minutes === null || body.estimated_duration_minutes === '') {
      data.estimated_duration_minutes = null;
    } else {
      const mins = Number(body.estimated_duration_minutes);
      if (!Number.isInteger(mins) || mins < 0 || mins > 100000) {
        errors.push('Estimated duration must be a non-negative whole number of minutes');
      } else {
        data.estimated_duration_minutes = mins;
      }
    }
  }

  if (body.tutor_name !== undefined) {
    data.tutor_name = body.tutor_name ? String(body.tutor_name).trim().slice(0, 200) : null;
  }
  if (body.tutor_title !== undefined) {
    data.tutor_title = body.tutor_title ? String(body.tutor_title).trim().slice(0, 200) : null;
  }
  if (body.tutor_bio !== undefined) {
    data.tutor_bio = body.tutor_bio ? String(body.tutor_bio).trim().slice(0, 2000) : null;
  }
  if (body.tutor_avatar_url !== undefined) {
    data.tutor_avatar_url = body.tutor_avatar_url ? String(body.tutor_avatar_url).trim() : null;
  }
  if (body.tutor_member_id !== undefined) {
    if (!body.tutor_member_id) {
      data.tutor_member_id = null;
    } else if (isUuid(body.tutor_member_id)) {
      data.tutor_member_id = body.tutor_member_id;
    } else {
      errors.push('Tutor member ID must be a valid UUID');
    }
  }

  if (body.sequential_learning !== undefined) {
    data.sequential_learning = Boolean(body.sequential_learning);
  } else if (isCreate) {
    data.sequential_learning = Boolean(defaults?.default_sequential_learning ?? false);
  }

  if (isCreate) {
    data.visibility = defaults?.default_catalogue_visibility || 'members_only';
    data.currency = defaults?.default_currency || 'GBP';
  }

  return { data, errors };
}

export function normalizeAvailability(input = {}) {
  const mode = VALID_AVAILABILITY_MODES.includes(input.availability_mode)
    ? input.availability_mode
    : 'immediate';

  let days = null;
  let date = null;

  if (mode === 'days_after_enrolment') {
    const parsed = Number(input.availability_days_after_enrolment);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 3650) {
      return {
        error: 'Days after enrolment must be a whole number between 0 and 3650',
      };
    }
    days = parsed;
  } else if (mode === 'specific_date') {
    if (!input.availability_date) {
      return { error: 'A specific release date/time is required for scheduled drip content' };
    }
    const parsedDate = new Date(input.availability_date);
    if (Number.isNaN(parsedDate.getTime())) {
      return { error: 'Specific release date/time is invalid' };
    }
    date = parsedDate.toISOString();
  }

  return {
    availability_mode: mode,
    availability_days_after_enrolment: days,
    availability_date: date,
  };
}

export function normalizeLessonBlockInput(block, sortOrder, defaultVideoThreshold = 90) {
  const blockType = String(block?.block_type || '').trim();
  if (!VALID_BLOCK_TYPES.includes(blockType)) {
    return { error: `Unsupported lesson content block type "${blockType}"` };
  }

  const title = String(block?.title || '').trim().slice(0, 300);
  const rawContent = block?.content && typeof block.content === 'object' ? { ...block.content } : {};
  let videoAssetId = null;

  if (blockType === 'video') {
    const source = rawContent.source === 'external' ? 'external' : 'mux';
    rawContent.source = source;

    if (source === 'mux') {
      const candidateId = block.video_asset_id || rawContent.video_asset_id || null;
      if (candidateId) {
        if (!isUuid(candidateId)) {
          return { error: 'Video block references an invalid hosted video asset ID' };
        }
        videoAssetId = candidateId;
        rawContent.video_asset_id = candidateId;
      } else {
        rawContent.video_asset_id = null;
      }

      // Watched percentage threshold (defaults to tenant setting / 90% for tracked Mux sources)
      const enabled = rawContent.watch_threshold_enabled !== undefined
        ? Boolean(rawContent.watch_threshold_enabled)
        : false;
      const rawPct = rawContent.watch_threshold_percent ?? defaultVideoThreshold ?? 90;
      const pct = Math.min(100, Math.max(1, Math.round(Number(rawPct) || 90)));
      rawContent.watch_threshold_enabled = enabled;
      rawContent.watch_threshold_percent = pct;
    } else {
      rawContent.video_asset_id = null;
      rawContent.external_url = String(rawContent.external_url || '').trim();
      // External videos are untrackable for watched percentage by default
      rawContent.watch_threshold_enabled = false;
    }
  } else if (blockType === 'rich_text') {
    rawContent.html = typeof rawContent.html === 'string' ? rawContent.html : '';
  } else if (blockType === 'image') {
    rawContent.url = String(rawContent.url || '').trim();
    rawContent.alt = String(rawContent.alt || '').trim().slice(0, 300);
    rawContent.caption = String(rawContent.caption || '').trim().slice(0, 500);
  } else if (blockType === 'audio') {
    rawContent.url = String(rawContent.url || '').trim();
    rawContent.file_name = String(rawContent.file_name || '').trim();
    rawContent.storage_path = rawContent.storage_path || null;
    rawContent.bucket = rawContent.bucket || null;
    rawContent.transcript = typeof rawContent.transcript === 'string' ? rawContent.transcript : '';
  } else if (blockType === 'pdf' || blockType === 'resource') {
    rawContent.url = String(rawContent.url || '').trim();
    rawContent.file_name = String(rawContent.file_name || '').trim();
    rawContent.file_size = Number.isFinite(Number(rawContent.file_size)) ? Number(rawContent.file_size) : null;
    rawContent.mime_type = String(rawContent.mime_type || '').trim();
    rawContent.storage_path = rawContent.storage_path || null;
    rawContent.bucket = rawContent.bucket || 'private-uploads';
    rawContent.description = String(rawContent.description || '').trim();
    rawContent.allow_download = rawContent.allow_download !== false;
  } else if (blockType === 'external_link') {
    const rawUrl = String(rawContent.url || '').trim();
    if (rawUrl) {
      let parsedUrl;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        return { error: 'External link URL must be a valid https:// or http:// URL' };
      }
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        return { error: 'External link URL must begin with https:// or http://' };
      }
    }
    rawContent.url = rawUrl;
    rawContent.label = String(rawContent.label || '').trim().slice(0, 200);
    rawContent.description = String(rawContent.description || '').trim().slice(0, 500);
    rawContent.open_in_new_tab = rawContent.open_in_new_tab !== false;
  } else if (blockType === 'event_webinar') {
    rawContent.event_id = rawContent.event_id || null;
    rawContent.event_kind = rawContent.event_kind === 'complex_event' ? 'complex_event' : 'event';
    rawContent.event_title = String(rawContent.event_title || '').trim();
    rawContent.event_start_date = rawContent.event_start_date || null;
    rawContent.notes = String(rawContent.notes || '').trim();
  } else if (blockType === 'quiz' || blockType === 'assignment') {
    const rawAssessment = block?.assessment || rawContent.assessment || {
      id: block?.assessment_id || rawContent.assessment_id || null,
      title: title || (blockType === 'assignment' ? 'Untitled Assignment' : 'Untitled Quiz'),
      assessment_type: blockType,
      questions: [],
    };
    const normalizedAssessment = normalizeInlineAssessmentInput(rawAssessment, {
      blockType,
      blockTitle: title,
      sortOrder,
    });
    if (normalizedAssessment.error) {
      return { error: normalizedAssessment.error };
    }
    return {
      id: isUuid(block?.id) ? block.id : null,
      block_type: blockType,
      title: title || normalizedAssessment.title,
      sort_order: sortOrder,
      content: {
        assessment_type: normalizedAssessment.assessment_type,
      },
      video_asset_id: null,
      assessment_id: normalizedAssessment.id,
      assessment: normalizedAssessment,
    };
  }

  return {
    id: isUuid(block?.id) ? block.id : null,
    block_type: blockType,
    title,
    sort_order: sortOrder,
    content: rawContent,
    video_asset_id: videoAssetId,
    assessment_id: null,
    assessment: null,
  };
}

/**
 * Validate that every Mux video_asset_id referenced by lesson blocks exists in
 * this tenant and is not soft-deleted. Call BEFORE mutating any tables.
 */
export async function validateTenantVideoAssets(db, tenantId, blocks = []) {
  const muxBlocks = blocks.filter((b) => b.block_type === 'video' && isUuid(b.video_asset_id));
  if (muxBlocks.length === 0) return { ok: true };

  const uniqueAssetIds = [...new Set(muxBlocks.map((b) => b.video_asset_id))];
  const { data: assets, error: assetErr } = await db
    .from('video_asset')
    .select('id')
    .eq('tenant_id', tenantId)
    .in('id', uniqueAssetIds)
    .is('deleted_at', null);
  if (assetErr) throw assetErr;

  const validAssetIds = new Set((assets || []).map((a) => a.id));
  const missing = uniqueAssetIds.filter((id) => !validAssetIds.has(id));
  if (missing.length > 0) {
    return {
      ok: false,
      status: 400,
      error: 'One or more referenced hosted videos do not exist in this workspace or have been deleted',
    };
  }
  return { ok: true };
}

/**
 * Keep `video_asset_reference` in sync with all Mux video blocks in a course.
 * Every block referencing a Mux video asset creates a reference with
 * `consumer_type = 'lms_lesson_block'` and `consumer_id = block.id`, protecting
 * that video asset from accidental deletion while used in any course.
 */
export async function syncCourseVideoReferences(
  db,
  tenantId,
  courseTitle,
  previousBlockIds = [],
  currentBlocks = []
) {
  // Validate upfront before removing any existing references
  const validation = await validateTenantVideoAssets(db, tenantId, currentBlocks);
  if (!validation.ok) {
    const err = new Error(validation.error);
    err.status = validation.status;
    throw err;
  }

  // Remove references for blocks that belonged to this course previously
  if (previousBlockIds.length > 0) {
    const { error: delErr } = await db
      .from('video_asset_reference')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('consumer_type', 'lms_lesson_block')
      .in('consumer_id', previousBlockIds.map(String));
    if (delErr) throw delErr;
  }

  const muxBlocks = currentBlocks.filter((b) => b.block_type === 'video' && isUuid(b.video_asset_id));
  if (muxBlocks.length === 0) return;

  const rows = muxBlocks.map((b) => ({
    tenant_id: tenantId,
    video_asset_id: b.video_asset_id,
    consumer_type: 'lms_lesson_block',
    consumer_id: String(b.id),
    consumer_label: `${courseTitle || 'Course'} / ${b.lesson_title || 'Lesson'}`.slice(0, 300),
  }));

  const { error: upsertErr } = await db
    .from('video_asset_reference')
    .upsert(rows, { onConflict: 'tenant_id,video_asset_id,consumer_type,consumer_id' });
  if (upsertErr) throw upsertErr;
}

export async function getCourseEnrolmentCounts(db, tenantId, courseId) {
  const { data, error } = await db
    .from('lms_enrolment')
    .select('status')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId);
  if (error) throw error;

  let active = 0;
  let completed = 0;
  for (const row of data || []) {
    if (row.status === 'active') active += 1;
    if (row.status === 'completed') completed += 1;
  }
  return {
    active,
    completed,
    total: (data || []).length,
  };
}

export async function getCourseWithStructure(db, tenantId, courseId, { env = process.env } = {}) {
  const { data: course, error: courseErr } = await db
    .from('lms_course')
    .select('*')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .maybeSingle();
  if (courseErr) throw courseErr;
  if (!course) return null;

  const [
    { data: modules, error: modErr },
    { data: lessons, error: lesErr },
    { data: blocks, error: blkErr },
    { data: assessments, error: assessErr },
    { data: prereqRows },
    enrolmentCounts,
    { data: auditLogs },
  ] = await Promise.all([
    db
      .from('lms_course_module')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('lms_lesson')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('lms_lesson_block')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('lms_assessment')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    db
      .from('lms_course_prerequisite')
      .select('prerequisite_course_id')
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId),
    getCourseEnrolmentCounts(db, tenantId, courseId),
    db
      .from('lms_audit_log')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('entity_type', 'course')
      .eq('entity_id', courseId)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  if (modErr) throw modErr;
  if (lesErr) throw lesErr;
  if (blkErr) throw blkErr;
  if (assessErr) throw assessErr;

  // Hydrate referenced Mux video assets so the editor and preview can render metadata
  const videoAssetIds = [...new Set((blocks || []).map((b) => b.video_asset_id).filter(Boolean))];
  const videoAssetsById = {};
  if (videoAssetIds.length > 0) {
    const { data: videoRows } = await db
      .from('video_asset')
      .select('*')
      .eq('tenant_id', tenantId)
      .in('id', videoAssetIds);
    for (const row of videoRows || []) {
      videoAssetsById[row.id] = await serializeVideoAssetSafe(row, { env });
    }
  }

  // Hydrate inline assessments and their questions
  const assessmentIds = (assessments || []).map((a) => a.id);
  const questionsByAssessment = new Map();
  if (assessmentIds.length > 0) {
    const { data: qRows, error: qErr } = await db
      .from('lms_assessment_question')
      .select('*')
      .eq('tenant_id', tenantId)
      .in('assessment_id', assessmentIds)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (qErr) throw qErr;
    for (const q of qRows || []) {
      if (!questionsByAssessment.has(q.assessment_id)) {
        questionsByAssessment.set(q.assessment_id, []);
      }
      questionsByAssessment.get(q.assessment_id).push({
        ...q,
        points: Number(q.points ?? 1),
      });
    }
  }

  const assessmentsById = {};
  for (const a of assessments || []) {
    assessmentsById[a.id] = {
      ...a,
      passing_score_percent: a.passing_score_percent != null ? Number(a.passing_score_percent) : null,
      max_attempts: a.max_attempts != null ? Number(a.max_attempts) : null,
      questions: questionsByAssessment.get(a.id) || [],
    };
  }

  const blocksByLesson = new Map();
  for (const blk of blocks || []) {
    const hydrated = {
      ...blk,
      video_asset: blk.video_asset_id ? videoAssetsById[blk.video_asset_id] || null : null,
      assessment: blk.assessment_id ? assessmentsById[blk.assessment_id] || null : null,
    };
    if (!blocksByLesson.has(blk.lesson_id)) blocksByLesson.set(blk.lesson_id, []);
    blocksByLesson.get(blk.lesson_id).push(hydrated);
  }

  const hydratedLessons = (lessons || []).map((lesson) => ({
    ...lesson,
    blocks: blocksByLesson.get(lesson.id) || [],
  }));

  const lessonsByModule = new Map();
  const standaloneLessons = [];
  for (const lesson of hydratedLessons) {
    if (lesson.module_id) {
      if (!lessonsByModule.has(lesson.module_id)) lessonsByModule.set(lesson.module_id, []);
      lessonsByModule.get(lesson.module_id).push(lesson);
    } else {
      standaloneLessons.push(lesson);
    }
  }

  const hydratedModules = (modules || []).map((mod) => ({
    ...mod,
    lessons: lessonsByModule.get(mod.id) || [],
  }));

  return {
    ...course,
    learning_objectives: Array.isArray(course.learning_objectives) ? course.learning_objectives : [],
    prerequisite_course_ids: (prereqRows || []).map((r) => r.prerequisite_course_id).filter(Boolean),
    modules: hydratedModules,
    standalone_lessons: standaloneLessons,
    lessons: hydratedLessons,
    module_count: hydratedModules.length,
    lesson_count: hydratedLessons.length,
    enrolment_counts: enrolmentCounts,
    audit_logs: auditLogs || [],
  };
}

/**
 * Save the complete Course -> optional Modules -> Lessons -> Content Blocks structure.
 * Also updates `sequential_learning` on the course and synchronizes Mux `video_asset_reference` rows.
 */
export async function saveCourseContentTree(db, tenantId, courseId, payload = {}, actor) {
  const { data: course, error: courseErr } = await db
    .from('lms_course')
    .select('id, title, status, sequential_learning')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .maybeSingle();
  if (courseErr) throw courseErr;
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const learnerImpact = await getCourseEnrolmentCounts(db, tenantId, courseId);
  if (course.status === 'published' && learnerImpact.active > 0 && !payload.confirmed) {
    return {
      ok: false,
      status: 409,
      code: 'CONFIRMATION_REQUIRED',
      error: `This published course has ${learnerImpact.active} active learner(s)${
        learnerImpact.completed > 0 ? ` and ${learnerImpact.completed} completed learner(s)` : ''
      }. Changes will affect active learners' remaining requirements, while previously earned completions, certificates, and CPD awards remain preserved.`,
      learnerImpact,
    };
  }

  const settings = await getTenantLearningSettings(db, tenantId);
  const defaultThreshold = settings.default_video_watch_threshold_percent || 90;

  // Load existing IDs for THIS (tenantId, courseId) BEFORE normalization so
  // client-supplied UUIDs can ONLY reuse rows already owned by this course.
  // Any unknown or foreign-tenant/foreign-course UUID is replaced with a fresh
  // UUID, preventing cross-tenant or cross-course row hijacking via upsert.
  const [
    { data: existingModules },
    { data: existingLessons },
    { data: existingBlocks },
    { data: existingAssessments },
  ] = await Promise.all([
    db.from('lms_course_module').select('id').eq('tenant_id', tenantId).eq('course_id', courseId),
    db.from('lms_lesson').select('id').eq('tenant_id', tenantId).eq('course_id', courseId),
    db.from('lms_lesson_block').select('id').eq('tenant_id', tenantId).eq('course_id', courseId),
    db.from('lms_assessment').select('id').eq('tenant_id', tenantId).eq('course_id', courseId),
  ]);

  const existingAssessmentIds = (existingAssessments || []).map((a) => a.id);
  const { data: existingQuestions } =
    existingAssessmentIds.length > 0
      ? await db
          .from('lms_assessment_question')
          .select('id, assessment_id')
          .eq('tenant_id', tenantId)
          .in('assessment_id', existingAssessmentIds)
      : { data: [] };

  const ownedModuleIds = new Set((existingModules || []).map((m) => m.id));
  const ownedLessonIds = new Set((existingLessons || []).map((l) => l.id));
  const ownedBlockIds = new Set((existingBlocks || []).map((b) => b.id));
  const ownedAssessmentIds = new Set(existingAssessmentIds);
  const ownedQuestionIdsByAssessment = new Map();
  for (const q of existingQuestions || []) {
    if (!ownedQuestionIdsByAssessment.has(q.assessment_id)) {
      ownedQuestionIdsByAssessment.set(q.assessment_id, new Set());
    }
    ownedQuestionIdsByAssessment.get(q.assessment_id).add(q.id);
  }

  const claimedModuleIds = new Set();
  const claimedLessonIds = new Set();
  const claimedBlockIds = new Set();
  const claimedAssessmentIds = new Set();
  const claimedQuestionIds = new Set();

  const resolveOwnedId = (candidateId, ownedSet, claimedSet) => {
    if (isUuid(candidateId) && ownedSet.has(candidateId) && !claimedSet.has(candidateId)) {
      claimedSet.add(candidateId);
      return candidateId;
    }
    return crypto.randomUUID();
  };

  const incomingModules = Array.isArray(payload.modules) ? payload.modules : [];
  const incomingStandaloneLessons = Array.isArray(payload.standalone_lessons)
    ? payload.standalone_lessons
    : [];

  // Validate all modules, lessons, blocks, and inline assessments upfront before mutating
  const normalizedModules = [];
  const normalizedLessons = [];
  const normalizedBlocks = [];
  const normalizedAssessments = [];
  const normalizedQuestions = [];

  const registerBlockAndInlineAssessment = (blk, { lessonId, moduleId, lessonTitle, sortOrder }) => {
    let assessmentId = null;
    if ((blk.block_type === 'quiz' || blk.block_type === 'assignment') && blk.assessment) {
      assessmentId = resolveOwnedId(blk.assessment.id, ownedAssessmentIds, claimedAssessmentIds);
      const ownedQSet = ownedQuestionIdsByAssessment.get(assessmentId) || new Set();
      normalizedAssessments.push({
        id: assessmentId,
        tenant_id: tenantId,
        course_id: courseId,
        module_id: moduleId,
        lesson_id: lessonId,
        title: blk.assessment.title,
        description: blk.assessment.description || '',
        assessment_type: blk.assessment.assessment_type,
        passing_score_percent: blk.assessment.passing_score_percent,
        max_attempts: blk.assessment.max_attempts,
        is_required: blk.assessment.is_required !== false,
        randomize_questions: Boolean(blk.assessment.randomize_questions),
        show_correct_answers: Boolean(blk.assessment.show_correct_answers),
        sort_order: sortOrder,
        settings: blk.assessment.settings || {},
      });

      for (let qIdx = 0; qIdx < (blk.assessment.questions || []).length; qIdx++) {
        const q = blk.assessment.questions[qIdx];
        const qId = resolveOwnedId(q.id, ownedQSet, claimedQuestionIds);
        normalizedQuestions.push({
          id: qId,
          tenant_id: tenantId,
          assessment_id: assessmentId,
          question_type: q.question_type,
          prompt: q.prompt,
          options: q.options,
          correct_answer: q.correct_answer,
          points: q.points,
          explanation: q.explanation || '',
          sort_order: qIdx,
          is_required: q.is_required !== false,
        });
      }
    }

    normalizedBlocks.push({
      id: resolveOwnedId(blk.id, ownedBlockIds, claimedBlockIds),
      tenant_id: tenantId,
      course_id: courseId,
      lesson_id: lessonId,
      lesson_title: lessonTitle,
      block_type: blk.block_type,
      title: blk.title,
      sort_order: sortOrder,
      content: blk.content,
      video_asset_id: blk.video_asset_id,
      assessment_id: assessmentId,
    });
  };

  for (let mIdx = 0; mIdx < incomingModules.length; mIdx++) {
    const rawMod = incomingModules[mIdx];
    const modTitle = String(rawMod?.title || '').trim();
    if (!modTitle || modTitle.length > 300) {
      return { ok: false, status: 400, error: `Module #${mIdx + 1} requires a title (1-300 characters)` };
    }
    const avail = normalizeAvailability(rawMod);
    if (avail.error) {
      return { ok: false, status: 400, error: `Module "${modTitle}": ${avail.error}` };
    }
    const modId = resolveOwnedId(rawMod?.id, ownedModuleIds, claimedModuleIds);
    normalizedModules.push({
      id: modId,
      tenant_id: tenantId,
      course_id: courseId,
      title: modTitle,
      description: String(rawMod?.description || ''),
      sort_order: mIdx,
      ...avail,
    });

    const modLessons = Array.isArray(rawMod?.lessons) ? rawMod.lessons : [];
    for (let lIdx = 0; lIdx < modLessons.length; lIdx++) {
      const rawLesson = modLessons[lIdx];
      const lTitle = String(rawLesson?.title || '').trim();
      if (!lTitle || lTitle.length > 300) {
        return {
          ok: false,
          status: 400,
          error: `Lesson #${lIdx + 1} in "${modTitle}" requires a title (1-300 characters)`,
        };
      }
      const lAvail = normalizeAvailability(rawLesson);
      if (lAvail.error) {
        return { ok: false, status: 400, error: `Lesson "${lTitle}": ${lAvail.error}` };
      }
      const lessonId = resolveOwnedId(rawLesson?.id, ownedLessonIds, claimedLessonIds);
      const estMins =
        rawLesson?.estimated_duration_minutes === null ||
        rawLesson?.estimated_duration_minutes === '' ||
        rawLesson?.estimated_duration_minutes === undefined
          ? null
          : Math.max(0, Math.round(Number(rawLesson.estimated_duration_minutes) || 0));

      normalizedLessons.push({
        id: lessonId,
        tenant_id: tenantId,
        course_id: courseId,
        module_id: modId,
        title: lTitle,
        summary: String(rawLesson?.summary || ''),
        sort_order: lIdx,
        estimated_duration_minutes: estMins,
        is_required: rawLesson?.is_required !== false,
        ...lAvail,
      });

      const rawBlocks = Array.isArray(rawLesson?.blocks) ? rawLesson.blocks : [];
      for (let bIdx = 0; bIdx < rawBlocks.length; bIdx++) {
        const blk = normalizeLessonBlockInput(rawBlocks[bIdx], bIdx, defaultThreshold);
        if (blk.error) {
          return { ok: false, status: 400, error: `Lesson "${lTitle}": ${blk.error}` };
        }
        registerBlockAndInlineAssessment(blk, {
          lessonId,
          moduleId: modId,
          lessonTitle: lTitle,
          sortOrder: bIdx,
        });
      }
    }
  }

  for (let lIdx = 0; lIdx < incomingStandaloneLessons.length; lIdx++) {
    const rawLesson = incomingStandaloneLessons[lIdx];
    const lTitle = String(rawLesson?.title || '').trim();
    if (!lTitle || lTitle.length > 300) {
      return {
        ok: false,
        status: 400,
        error: `Standalone lesson #${lIdx + 1} requires a title (1-300 characters)`,
      };
    }
    const lAvail = normalizeAvailability(rawLesson);
    if (lAvail.error) {
      return { ok: false, status: 400, error: `Lesson "${lTitle}": ${lAvail.error}` };
    }
    const lessonId = resolveOwnedId(rawLesson?.id, ownedLessonIds, claimedLessonIds);
    const estMins =
      rawLesson?.estimated_duration_minutes === null ||
      rawLesson?.estimated_duration_minutes === '' ||
      rawLesson?.estimated_duration_minutes === undefined
        ? null
        : Math.max(0, Math.round(Number(rawLesson.estimated_duration_minutes) || 0));

    normalizedLessons.push({
      id: lessonId,
      tenant_id: tenantId,
      course_id: courseId,
      module_id: null,
      title: lTitle,
      summary: String(rawLesson?.summary || ''),
      sort_order: lIdx,
      estimated_duration_minutes: estMins,
      is_required: rawLesson?.is_required !== false,
      ...lAvail,
    });

    const rawBlocks = Array.isArray(rawLesson?.blocks) ? rawLesson.blocks : [];
    for (let bIdx = 0; bIdx < rawBlocks.length; bIdx++) {
      const blk = normalizeLessonBlockInput(rawBlocks[bIdx], bIdx, defaultThreshold);
      if (blk.error) {
        return { ok: false, status: 400, error: `Lesson "${lTitle}": ${blk.error}` };
      }
      registerBlockAndInlineAssessment(blk, {
        lessonId,
        moduleId: null,
        lessonTitle: lTitle,
        sortOrder: bIdx,
      });
    }
  }

  // Validate all referenced Mux video assets BEFORE mutating any database tables
  const videoValidation = await validateTenantVideoAssets(db, tenantId, normalizedBlocks);
  if (!videoValidation.ok) {
    return videoValidation;
  }

  const previousBlockIds = (existingBlocks || []).map((b) => b.id);
  const nowIso = new Date().toISOString();

  // Upsert modules
  if (normalizedModules.length > 0) {
    const { error: modUpsertErr } = await db
      .from('lms_course_module')
      .upsert(
        normalizedModules.map((m) => ({ ...m, updated_at: nowIso })),
        { onConflict: 'id' }
      );
    if (modUpsertErr) throw modUpsertErr;
  }

  // Upsert lessons
  if (normalizedLessons.length > 0) {
    const { error: lesUpsertErr } = await db
      .from('lms_lesson')
      .upsert(
        normalizedLessons.map((l) => ({ ...l, updated_at: nowIso })),
        { onConflict: 'id' }
      );
    if (lesUpsertErr) throw lesUpsertErr;
  }

  // Upsert inline assessments BEFORE blocks (blocks reference assessment_id)
  if (normalizedAssessments.length > 0) {
    const { error: assessUpsertErr } = await db
      .from('lms_assessment')
      .upsert(
        normalizedAssessments.map((a) => ({ ...a, updated_at: nowIso })),
        { onConflict: 'id' }
      );
    if (assessUpsertErr) throw assessUpsertErr;
  }

  // Upsert assessment questions
  if (normalizedQuestions.length > 0) {
    const { error: qUpsertErr } = await db
      .from('lms_assessment_question')
      .upsert(
        normalizedQuestions.map((q) => ({ ...q, updated_at: nowIso })),
        { onConflict: 'id' }
      );
    if (qUpsertErr) throw qUpsertErr;
  }

  // Delete removed questions on kept assessments
  const keptQuestionIds = new Set(normalizedQuestions.map((q) => q.id));
  const keptAssessmentIds = new Set(normalizedAssessments.map((a) => a.id));
  const removedQuestionIds = (existingQuestions || [])
    .filter((q) => keptAssessmentIds.has(q.assessment_id) && !keptQuestionIds.has(q.id))
    .map((q) => q.id);
  if (removedQuestionIds.length > 0) {
    const { error: delQErr } = await db
      .from('lms_assessment_question')
      .delete()
      .eq('tenant_id', tenantId)
      .in('id', removedQuestionIds);
    if (delQErr) throw delQErr;
  }

  // Upsert blocks (strip helper lesson_title field)
  if (normalizedBlocks.length > 0) {
    const blockRows = normalizedBlocks.map(({ lesson_title: _lt, ...rest }) => ({
      ...rest,
      updated_at: nowIso,
    }));
    const { error: blkUpsertErr } = await db
      .from('lms_lesson_block')
      .upsert(blockRows, { onConflict: 'id' });
    if (blkUpsertErr) throw blkUpsertErr;
  }

  // Delete removed blocks, lessons, modules
  const keptBlockIds = new Set(normalizedBlocks.map((b) => b.id));
  const removedBlockIds = previousBlockIds.filter((id) => !keptBlockIds.has(id));
  if (removedBlockIds.length > 0) {
    const { error: delBlkErr } = await db
      .from('lms_lesson_block')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .in('id', removedBlockIds);
    if (delBlkErr) throw delBlkErr;
  }

  // Delete orphaned assessments that were removed from blocks ONLY if they have no learner attempts
  const removedAssessmentIds = existingAssessmentIds.filter((id) => !keptAssessmentIds.has(id));
  if (removedAssessmentIds.length > 0) {
    const { data: attemptsForRemoved } = await db
      .from('lms_assessment_attempt')
      .select('assessment_id')
      .eq('tenant_id', tenantId)
      .in('assessment_id', removedAssessmentIds);
    const protectedIds = new Set((attemptsForRemoved || []).map((r) => r.assessment_id));
    const safeToDeleteAssessments = removedAssessmentIds.filter((id) => !protectedIds.has(id));
    if (safeToDeleteAssessments.length > 0) {
      const { error: delAssessErr } = await db
        .from('lms_assessment')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('course_id', courseId)
        .in('id', safeToDeleteAssessments);
      if (delAssessErr) throw delAssessErr;
    }
  }

  const keptLessonIds = new Set(normalizedLessons.map((l) => l.id));
  const removedLessonIds = (existingLessons || [])
    .map((l) => l.id)
    .filter((id) => !keptLessonIds.has(id));
  if (removedLessonIds.length > 0) {
    const { error: delLesErr } = await db
      .from('lms_lesson')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .in('id', removedLessonIds);
    if (delLesErr) throw delLesErr;
  }

  const keptModuleIds = new Set(normalizedModules.map((m) => m.id));
  const removedModuleIds = (existingModules || [])
    .map((m) => m.id)
    .filter((id) => !keptModuleIds.has(id));
  if (removedModuleIds.length > 0) {
    const { error: delModErr } = await db
      .from('lms_course_module')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('course_id', courseId)
      .in('id', removedModuleIds);
    if (delModErr) throw delModErr;
  }

  // Update course sequential_learning + updated_at
  const courseUpdate = {
    updated_at: nowIso,
    updated_by_kind: actor?.actor_kind || 'system',
    updated_by_id: actor?.actor_id || null,
    updated_by_name: actor?.actor_name || null,
  };
  if (payload.sequential_learning !== undefined) {
    courseUpdate.sequential_learning = Boolean(payload.sequential_learning);
  }
  const { error: updCourseErr } = await db
    .from('lms_course')
    .update(courseUpdate)
    .eq('tenant_id', tenantId)
    .eq('id', courseId);
  if (updCourseErr) throw updCourseErr;

  // Sync Mux video asset references
  await syncCourseVideoReferences(db, tenantId, course.title, previousBlockIds, normalizedBlocks);

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'course',
    entityId: courseId,
    action: 'content_updated',
    summary: `Saved course structure (${normalizedModules.length} modules, ${normalizedLessons.length} lessons, ${normalizedBlocks.length} blocks)`,
    actor,
    details: {
      moduleCount: normalizedModules.length,
      lessonCount: normalizedLessons.length,
      blockCount: normalizedBlocks.length,
      sequentialLearning:
        payload.sequential_learning !== undefined
          ? Boolean(payload.sequential_learning)
          : course.sequential_learning,
    },
  });

  const hydrated = await getCourseWithStructure(db, tenantId, courseId);
  return { ok: true, status: 200, course: hydrated };
}

/**
 * Duplicate a course structure (metadata, modules, lessons, content blocks)
 * WITHOUT copying learner enrolments, progress, assessments attempts, or completions.
 * Existing Mux video assets are reused by reference (new video_asset_reference rows).
 */
export async function duplicateCourse(db, tenantId, sourceCourseId, actor) {
  const source = await getCourseWithStructure(db, tenantId, sourceCourseId);
  if (!source) {
    return { ok: false, status: 404, error: 'Source course not found' };
  }

  const copyTitle = `Copy of ${source.title}`.slice(0, 300);
  const copySlug = await generateUniqueCourseSlug(db, tenantId, copyTitle);
  const nowIso = new Date().toISOString();

  const { data: newCourse, error: insertCourseErr } = await db
    .from('lms_course')
    .insert({
      tenant_id: tenantId,
      title: copyTitle,
      slug: copySlug,
      description: source.description || '',
      learning_objectives: Array.isArray(source.learning_objectives) ? source.learning_objectives : [],
      banner_image_url: source.banner_image_url || null,
      category: source.category || null,
      estimated_duration_minutes: source.estimated_duration_minutes ?? null,
      tutor_name: source.tutor_name || null,
      tutor_title: source.tutor_title || null,
      tutor_bio: source.tutor_bio || null,
      tutor_avatar_url: source.tutor_avatar_url || null,
      tutor_member_id: source.tutor_member_id || null,
      status: 'draft',
      sequential_learning: Boolean(source.sequential_learning),
      visibility: source.visibility || 'members_only',
      enrolment_mode: source.enrolment_mode || 'open',
      price_amount: source.price_amount ?? null,
      member_price_amount: source.member_price_amount ?? null,
      non_member_price_amount: source.non_member_price_amount ?? null,
      currency: source.currency || 'GBP',
      prerequisite_mode: source.prerequisite_mode || 'all',
      access_duration_type: source.access_duration_type || 'permanent',
      access_duration_days: source.access_duration_days ?? null,
      access_expires_at: source.access_expires_at ?? null,
      access_rules: source.access_rules || {},
      completion_rules: source.completion_rules || {},
      cpd_points: source.cpd_points ?? null,
      certificate_template_id: source.certificate_template_id || null,
      published_at: null,
      archived_at: null,
      created_by_kind: actor?.actor_kind || 'system',
      created_by_id: actor?.actor_id || null,
      created_by_name: actor?.actor_name || null,
      updated_by_kind: actor?.actor_kind || 'system',
      updated_by_id: actor?.actor_id || null,
      updated_by_name: actor?.actor_name || null,
      created_at: nowIso,
      updated_at: nowIso,
    })
    .select('*')
    .single();
  if (insertCourseErr) throw insertCourseErr;

  const moduleIdMap = new Map();
  const newModuleRows = (source.modules || []).map((mod, idx) => {
    const newId = crypto.randomUUID();
    moduleIdMap.set(mod.id, newId);
    return {
      id: newId,
      tenant_id: tenantId,
      course_id: newCourse.id,
      title: mod.title,
      description: mod.description || '',
      sort_order: mod.sort_order ?? idx,
      availability_mode: mod.availability_mode || 'immediate',
      availability_days_after_enrolment: mod.availability_days_after_enrolment ?? null,
      availability_date: mod.availability_date || null,
      created_at: nowIso,
      updated_at: nowIso,
    };
  });

  if (newModuleRows.length > 0) {
    const { error: modErr } = await db.from('lms_course_module').insert(newModuleRows);
    if (modErr) throw modErr;
  }

  const newLessonRows = [];
  const newBlockRows = [];
  const newAssessmentRows = [];
  const newQuestionRows = [];
  const blocksForRefs = [];

  for (const lesson of source.lessons || []) {
    const newLessonId = crypto.randomUUID();
    const mappedModuleId = lesson.module_id ? moduleIdMap.get(lesson.module_id) || null : null;
    newLessonRows.push({
      id: newLessonId,
      tenant_id: tenantId,
      course_id: newCourse.id,
      module_id: mappedModuleId,
      title: lesson.title,
      summary: lesson.summary || '',
      sort_order: lesson.sort_order ?? 0,
      estimated_duration_minutes: lesson.estimated_duration_minutes ?? null,
      is_required: lesson.is_required !== false,
      availability_mode: lesson.availability_mode || 'immediate',
      availability_days_after_enrolment: lesson.availability_days_after_enrolment ?? null,
      availability_date: lesson.availability_date || null,
      created_at: nowIso,
      updated_at: nowIso,
    });

    for (const blk of lesson.blocks || []) {
      const newBlockId = crypto.randomUUID();
      let duplicatedAssessmentId = null;

      if ((blk.block_type === 'quiz' || blk.block_type === 'assignment') && blk.assessment) {
        duplicatedAssessmentId = crypto.randomUUID();
        const srcAssess = blk.assessment;
        newAssessmentRows.push({
          id: duplicatedAssessmentId,
          tenant_id: tenantId,
          course_id: newCourse.id,
          module_id: mappedModuleId,
          lesson_id: newLessonId,
          title: srcAssess.title,
          description: srcAssess.description || '',
          assessment_type: srcAssess.assessment_type || blk.block_type,
          passing_score_percent: srcAssess.passing_score_percent ?? null,
          max_attempts: srcAssess.max_attempts ?? null,
          is_required: srcAssess.is_required !== false,
          randomize_questions: Boolean(srcAssess.randomize_questions),
          show_correct_answers: srcAssess.show_correct_answers !== false,
          sort_order: srcAssess.sort_order ?? blk.sort_order ?? 0,
          settings: srcAssess.settings && typeof srcAssess.settings === 'object' ? { ...srcAssess.settings } : {},
          created_at: nowIso,
          updated_at: nowIso,
        });

        for (const q of srcAssess.questions || []) {
          newQuestionRows.push({
            id: crypto.randomUUID(),
            tenant_id: tenantId,
            assessment_id: duplicatedAssessmentId,
            question_type: q.question_type,
            prompt: q.prompt,
            options: Array.isArray(q.options)
              ? q.options.map((o) => (typeof o === 'object' ? { ...o } : o))
              : q.options && typeof q.options === 'object'
                ? { ...q.options }
                : [],
            correct_answer: Array.isArray(q.correct_answer) ? [...q.correct_answer] : q.correct_answer,
            points: q.points ?? 1,
            explanation: q.explanation || '',
            sort_order: q.sort_order ?? 0,
            is_required: q.is_required !== false,
            created_at: nowIso,
            updated_at: nowIso,
          });
        }
      }

      const row = {
        id: newBlockId,
        tenant_id: tenantId,
        course_id: newCourse.id,
        lesson_id: newLessonId,
        block_type: blk.block_type,
        title: blk.title || '',
        sort_order: blk.sort_order ?? 0,
        content: blk.content && typeof blk.content === 'object' ? { ...blk.content } : {},
        // Reuse existing Mux video asset without copying or re-encoding
        video_asset_id: blk.video_asset_id || null,
        assessment_id: duplicatedAssessmentId,
        created_at: nowIso,
        updated_at: nowIso,
      };
      newBlockRows.push(row);
      blocksForRefs.push({ ...row, lesson_title: lesson.title });
    }
  }

  if (newLessonRows.length > 0) {
    const { error: lesErr } = await db.from('lms_lesson').insert(newLessonRows);
    if (lesErr) throw lesErr;
  }

  if (newAssessmentRows.length > 0) {
    const { error: assessErr } = await db.from('lms_assessment').insert(newAssessmentRows);
    if (assessErr) throw assessErr;
  }

  if (newQuestionRows.length > 0) {
    const { error: qErr } = await db.from('lms_assessment_question').insert(newQuestionRows);
    if (qErr) throw qErr;
  }

  if (newBlockRows.length > 0) {
    const { error: blkErr } = await db.from('lms_lesson_block').insert(newBlockRows);
    if (blkErr) throw blkErr;
  }

  // Register video asset references for the duplicated blocks (reusing existing Mux assets)
  await syncCourseVideoReferences(db, tenantId, newCourse.title, [], blocksForRefs);

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'course',
    entityId: newCourse.id,
    action: 'course_duplicated',
    summary: `Duplicated from "${source.title}" without learner history`,
    actor,
    details: {
      sourceCourseId: source.id,
      sourceCourseTitle: source.title,
      moduleCount: newModuleRows.length,
      lessonCount: newLessonRows.length,
      blockCount: newBlockRows.length,
      reusedVideoAssetIds: [
        ...new Set(blocksForRefs.map((b) => b.video_asset_id).filter(Boolean)),
      ],
    },
  });

  const hydrated = await getCourseWithStructure(db, tenantId, newCourse.id);
  return { ok: true, status: 201, course: hydrated };
}

/**
 * Transition course status (draft, published, archived).
 * Enforces explicit confirmation when archiving or unpublishing a course with existing learners.
 */
export async function transitionCourseStatus(
  db,
  tenantId,
  courseId,
  nextStatus,
  { confirmed = false, actor = null } = {}
) {
  if (!VALID_COURSE_STATUSES.includes(nextStatus)) {
    return { ok: false, status: 400, error: 'Status must be draft, published, or archived' };
  }

  const { data: course, error: fetchErr } = await db
    .from('lms_course')
    .select('id, title, status, published_at, archived_at')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .maybeSingle();
  if (fetchErr) throw fetchErr;
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const learnerImpact = await getCourseEnrolmentCounts(db, tenantId, courseId);
  const isDestructiveTransition =
    (nextStatus === 'archived' && course.status !== 'archived') ||
    (nextStatus === 'draft' && course.status === 'published');

  if (isDestructiveTransition && learnerImpact.total > 0 && !confirmed) {
    return {
      ok: false,
      status: 409,
      code: 'CONFIRMATION_REQUIRED',
      error:
        nextStatus === 'archived'
          ? `This course has ${learnerImpact.total} enrolled learner(s) (${learnerImpact.active} active). Archiving will hide it from the catalogue and prevent new enrolments while preserving learner records.`
          : `This course has ${learnerImpact.total} enrolled learner(s) (${learnerImpact.active} active). Moving it back to Draft will hide it from new enrolments.`,
      learnerImpact,
    };
  }

  const nowIso = new Date().toISOString();
  const patch = {
    status: nextStatus,
    updated_at: nowIso,
    updated_by_kind: actor?.actor_kind || 'system',
    updated_by_id: actor?.actor_id || null,
    updated_by_name: actor?.actor_name || null,
  };

  if (nextStatus === 'published') {
    patch.published_at = course.published_at || nowIso;
    patch.archived_at = null;
  } else if (nextStatus === 'archived') {
    patch.archived_at = nowIso;
  } else if (nextStatus === 'draft') {
    patch.archived_at = null;
  }

  const { data: updated, error: updateErr } = await db
    .from('lms_course')
    .update(patch)
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .select('*')
    .single();
  if (updateErr) throw updateErr;

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'course',
    entityId: courseId,
    action: `status_${nextStatus}`,
    summary: `Changed course "${course.title}" status from ${course.status} to ${nextStatus}`,
    actor,
    details: {
      previousStatus: course.status,
      nextStatus,
      confirmed: Boolean(confirmed),
      learnerImpact,
    },
  });

  return { ok: true, status: 200, course: updated, learnerImpact };
}

/**
 * Permanently delete a course.
 * Blocked when any learner enrolment exists (admins must archive instead to preserve history).
 * Cleans up Mux video asset references before deletion and records an audit log entry.
 */
export async function deleteCourse(db, tenantId, courseId, { actor = null } = {}) {
  const { data: course, error: fetchErr } = await db
    .from('lms_course')
    .select('id, title, status')
    .eq('tenant_id', tenantId)
    .eq('id', courseId)
    .maybeSingle();
  if (fetchErr) throw fetchErr;
  if (!course) {
    return { ok: false, status: 404, error: 'Course not found' };
  }

  const learnerImpact = await getCourseEnrolmentCounts(db, tenantId, courseId);
  if (learnerImpact.total > 0) {
    return {
      ok: false,
      status: 409,
      code: 'COURSE_HAS_LEARNERS',
      error: `Cannot permanently delete "${course.title}" because ${learnerImpact.total} learner record(s) exist. Archive the course instead to preserve learner history.`,
      learnerImpact,
    };
  }

  const { data: blocks } = await db
    .from('lms_lesson_block')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('course_id', courseId);
  const blockIds = (blocks || []).map((b) => b.id);

  if (blockIds.length > 0) {
    const { error: refErr } = await db
      .from('video_asset_reference')
      .delete()
      .eq('tenant_id', tenantId)
      .eq('consumer_type', 'lms_lesson_block')
      .in('consumer_id', blockIds.map(String));
    if (refErr) throw refErr;
  }

  const { error: delErr } = await db
    .from('lms_course')
    .delete()
    .eq('tenant_id', tenantId)
    .eq('id', courseId);
  if (delErr) throw delErr;

  await writeLmsAuditLog(db, {
    tenantId,
    entityType: 'course',
    entityId: courseId,
    action: 'course_deleted',
    summary: `Permanently deleted course "${course.title}"`,
    actor,
    details: {
      deletedTitle: course.title,
      previousStatus: course.status,
    },
  });

  return { ok: true, status: 200, deletedId: courseId };
}

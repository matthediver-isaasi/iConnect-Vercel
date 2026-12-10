/**
 * Client API helpers and shared constants for the Learning Management System (LMS).
 */

import { getTenantSlugFromLocation } from '@/api/publicClient';

export const COURSE_STATUS_META = {
  draft: {
    label: 'Draft',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  published: {
    label: 'Published',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  archived: {
    label: 'Archived',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

export const AVAILABILITY_MODES = [
  { value: 'immediate', label: 'Available immediately' },
  { value: 'days_after_enrolment', label: 'Days after enrolment' },
  { value: 'specific_date', label: 'On specific date & time' },
  { value: 'after_previous', label: 'After previous content is completed' },
];

export const LESSON_BLOCK_TYPES = [
  { type: 'rich_text', label: 'Rich Text', description: 'Formatted text, headings, lists, and links' },
  { type: 'image', label: 'Image', description: 'Upload or link an illustration or diagram' },
  { type: 'video', label: 'Video', description: 'Hosted Mux video or YouTube / Vimeo embed' },
  { type: 'audio', label: 'Audio', description: 'Private audio recording or podcast clip' },
  { type: 'pdf', label: 'PDF Document', description: 'Private PDF reading or slide deck' },
  { type: 'resource', label: 'Downloadable Resource', description: 'Worksheets, templates, or private files' },
  { type: 'external_link', label: 'External Link', description: 'Curated external article or reference URL' },
  { type: 'event_webinar', label: 'iConnect Event / Webinar', description: 'Link a live event or webinar from iConnect' },
  { type: 'quiz', label: 'Quiz / Assessment', description: 'Auto-marked & written questions inline' },
  { type: 'assignment', label: 'Assignment', description: 'Written response & protected file submission' },
];

export const ASSESSMENT_QUESTION_TYPES = [
  { value: 'multiple_choice', label: 'Single Choice', autoMarked: true },
  { value: 'multi_select', label: 'Multiple Choice', autoMarked: true },
  { value: 'true_false', label: 'True / False', autoMarked: true },
  { value: 'short_text', label: 'Short Written Answer', autoMarked: false },
  { value: 'long_text', label: 'Long Written Answer', autoMarked: false },
  { value: 'file_upload', label: 'Protected File Submission', autoMarked: false },
];

export const MARKING_STATUS_META = {
  pending_marking: {
    label: 'Pending Marking',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  submitted: {
    label: 'Pending Marking',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  resubmission_requested: {
    label: 'Resubmission Requested',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
  },
  passed: {
    label: 'Passed',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  failed: {
    label: 'Failed',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
  },
};

export function formatDurationMinutes(minutes) {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins <= 0) return null;
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

export function formatCoursePrice(amount, currency = 'GBP') {
  const num = Number(amount);
  if (!Number.isFinite(num) || num <= 0) return 'Free';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: String(currency || 'GBP').toUpperCase(),
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${String(currency || 'GBP').toUpperCase()} ${num.toFixed(2)}`;
  }
}

export function formatAvailabilityLabel(item) {
  const mode = item?.availability_mode || 'immediate';
  if (mode === 'days_after_enrolment') {
    const d = Number(item?.availability_days_after_enrolment ?? 0);
    return d === 1 ? 'Day 1 after enrolment' : `${d} days after enrolment`;
  }
  if (mode === 'specific_date') {
    if (!item?.availability_date) return 'Scheduled date';
    const dt = new Date(item.availability_date);
    if (Number.isNaN(dt.getTime())) return 'Scheduled date';
    return `Opens ${dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }
  if (mode === 'after_previous') {
    return 'After previous completed';
  }
  return 'Immediate';
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code || null;
    err.payload = data;
    throw err;
  }
  return data;
}

export const lmsApi = {
  listCourses(params = {}) {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson(`/api/lms/courses${suffix}`);
  },

  createCourse(payload) {
    return apiJson('/api/lms/courses', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getCourse(courseId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}`);
  },

  updateCourse(courseId, payload) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  saveCourseContent(courseId, payload) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/content`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  transitionCourseStatus(courseId, status, confirmed = false) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, confirmed }),
    });
  },

  duplicateCourse(courseId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/duplicate`, {
      method: 'POST',
    });
  },

  deleteCourse(courseId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}`, {
      method: 'DELETE',
    });
  },

  getCourseAccess(courseId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/access`);
  },

  saveCourseAccess(courseId, payload) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/access`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  getCourseCompletion(courseId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/completion`);
  },

  saveCourseCompletion(courseId, payload) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/completion`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  evaluateCourseEnrolment(courseId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/enrol`);
  },

  selfEnrolInCourse(courseId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/enrol`, {
      method: 'POST',
    });
  },

  initiateCourseCheckout(courseId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/checkout`, {
      method: 'POST',
      body: JSON.stringify({ action: 'initiate' }),
    });
  },

  confirmCourseCheckout(courseId, payload) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/checkout`, {
      method: 'POST',
      body: JSON.stringify({ action: 'confirm', ...payload }),
    });
  },

  reconcileCourseInvoice(courseId, orderId) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/checkout`, {
      method: 'POST',
      body: JSON.stringify({ action: 'reconcile_invoice', order_id: orderId }),
    });
  },

  listCourseEnrolments(courseId, params = {}) {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.includeOptions) qs.set('include_options', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/enrolments${suffix}`);
  },

  adminEnrolLearners(courseId, payload) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/enrolments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCourseEnrolment(courseId, payload) {
    return apiJson(`/api/lms/courses/${encodeURIComponent(courseId)}/enrolments`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getSettings() {
    return apiJson('/api/lms/settings');
  },

  updateSettings(payload) {
    return apiJson('/api/lms/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  listEvents(search = '') {
    const qs = search ? `?search=${encodeURIComponent(search)}` : '';
    return apiJson(`/api/lms/events${qs}`);
  },

  listVideos(search = '') {
    const qs = new URLSearchParams({ limit: '50' });
    if (search) qs.set('search', search);
    return apiJson(`/api/videos?${qs.toString()}`);
  },

  getAssessment(assessmentId, { preview = false } = {}) {
    const qs = preview ? '?preview=true' : '';
    return apiJson(`/api/lms/assessments/${encodeURIComponent(assessmentId)}${qs}`);
  },

  submitAssessmentAttempt(assessmentId, payload) {
    return apiJson(`/api/lms/assessments/${encodeURIComponent(assessmentId)}/attempts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  listMarkingQueue(params = {}) {
    const qs = new URLSearchParams();
    if (params.courseId) qs.set('courseId', params.courseId);
    if (params.status) qs.set('status', params.status);
    if (params.search) qs.set('search', params.search);
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson(`/api/lms/marking${suffix}`);
  },

  getMarkingSubmission(attemptId) {
    return apiJson(`/api/lms/marking/${encodeURIComponent(attemptId)}`);
  },

  gradeMarkingSubmission(attemptId, payload) {
    return apiJson(`/api/lms/marking/${encodeURIComponent(attemptId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  getMarkingAttachmentDownloadUrl(attemptId, storagePath) {
    return apiJson(`/api/lms/marking/${encodeURIComponent(attemptId)}/download`, {
      method: 'POST',
      body: JSON.stringify({ storage_path: storagePath }),
    });
  },

  getOverview() {
    return apiJson('/api/lms/overview');
  },

  // --- Learner Experience & Course Player APIs ---

  listCatalogue(params = {}) {
    const qs = new URLSearchParams();
    const tenantSlug = getTenantSlugFromLocation();
    if (tenantSlug) qs.set('tenant', tenantSlug);
    if (params.search) qs.set('search', params.search);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson(`/api/lms/catalogue${suffix}`);
  },

  getCatalogueCourse(slugOrId) {
    const qs = new URLSearchParams();
    const tenantSlug = getTenantSlugFromLocation();
    if (tenantSlug) qs.set('tenant', tenantSlug);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson(`/api/lms/catalogue/${encodeURIComponent(slugOrId)}${suffix}`);
  },

  getMyLearning(params = {}) {
    const qs = new URLSearchParams();
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson(`/api/lms/my-learning${suffix}`);
  },

  getCoursePlayer(courseId, { lessonId = null, preview = false } = {}) {
    const qs = new URLSearchParams();
    if (lessonId) qs.set('lessonId', lessonId);
    if (preview) qs.set('preview', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson(`/api/lms/player/${encodeURIComponent(courseId)}${suffix}`);
  },

  getPlayerLesson(courseId, lessonId, { preview = false } = {}) {
    const qs = preview ? '?preview=true' : '';
    return apiJson(
      `/api/lms/player/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}${qs}`
    );
  },

  listLearners(params = {}) {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.courseId && params.courseId !== 'all') qs.set('courseId', params.courseId);
    if (params.organizationId && params.organizationId !== 'all') qs.set('organizationId', params.organizationId);
    if (params.roleId && params.roleId !== 'all') qs.set('roleId', params.roleId);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.enrolledFrom) qs.set('enrolledFrom', params.enrolledFrom);
    if (params.enrolledTo) qs.set('enrolledTo', params.enrolledTo);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.includeOptions) qs.set('includeOptions', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson(`/api/lms/learners${suffix}`);
  },

  getLearnersCsvUrl(params = {}) {
    const qs = new URLSearchParams({ format: 'csv' });
    if (params.search) qs.set('search', params.search);
    if (params.courseId && params.courseId !== 'all') qs.set('courseId', params.courseId);
    if (params.organizationId && params.organizationId !== 'all') qs.set('organizationId', params.organizationId);
    if (params.roleId && params.roleId !== 'all') qs.set('roleId', params.roleId);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.enrolledFrom) qs.set('enrolledFrom', params.enrolledFrom);
    if (params.enrolledTo) qs.set('enrolledTo', params.enrolledTo);
    return `/api/lms/learners?${qs.toString()}`;
  },

  getLearnerDetail(enrolmentId) {
    return apiJson(`/api/lms/learners/${encodeURIComponent(enrolmentId)}`);
  },

  getMemberLearning(memberId) {
    return apiJson(`/api/members/${encodeURIComponent(memberId)}/learning`);
  },

  setLessonCompleted(courseId, lessonId, completed = true) {
    return apiJson(
      `/api/lms/player/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}`,
      {
        method: 'POST',
        body: JSON.stringify({ completed }),
      }
    );
  },

  saveVideoProgress(courseId, payload) {
    return apiJson(`/api/lms/player/${encodeURIComponent(courseId)}/video-progress`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async uploadFile(file, uploadType, entityId = null) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('type', uploadType);
    if (entityId) formData.append('entityId', entityId);

    const res = await fetch('/api/storage/tenant-upload', {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'File upload failed');
    }
    return data;
  },
};

// Rich APNs alert payload builders for mobile push notifications.
// Every payload populates aps.alert.{ title, subtitle?, body } with clean plain text
// and versioned top-level routing keys for deep linking in the iOS app.

export const ALERT_TITLE_MAX_CHARS = 100;
export const ALERT_SUBTITLE_MAX_CHARS = 100;
export const ALERT_BODY_MAX_CHARS = 160;
const DEFAULT_ALERT_TITLE = 'iConnect';

export function normalizeAlertText(raw, maxChars) {
  if (typeof raw !== 'string') return '';
  const plain = raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain || plain.length <= maxChars) return plain;
  const slice = plain.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxChars * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}…`;
}

function buildAlert({ title, subtitle, body, fallbackTitle = DEFAULT_ALERT_TITLE, fallbackBody }) {
  const cleanTitle = normalizeAlertText(title, ALERT_TITLE_MAX_CHARS) || fallbackTitle;
  const cleanSubtitle = normalizeAlertText(subtitle, ALERT_SUBTITLE_MAX_CHARS);
  const cleanBody = normalizeAlertText(body, ALERT_BODY_MAX_CHARS) || fallbackBody;

  const alert = { title: cleanTitle };
  if (cleanSubtitle && cleanSubtitle.toLowerCase() !== cleanTitle.toLowerCase()) {
    alert.subtitle = cleanSubtitle;
  }
  alert.body = cleanBody;
  return alert;
}

/**
 * Inbox communication push payload (campaign, transactional, or project mention).
 */
export function buildInboxPushPayload({
  messageId,
  source = 'campaign',
  subject = '',
  fromName = '',
  label = '',
  preheader = '',
  bodyHtml = '',
}) {
  const subtitle = fromName && label && fromName.toLowerCase() !== label.toLowerCase()
    ? `${fromName} · ${label}`
    : (fromName || label || 'Inbox');
  const preview = preheader || bodyHtml;
  const alert = buildAlert({
    title: subject,
    subtitle,
    body: preview,
    fallbackTitle: 'New inbox message',
    fallbackBody: 'You have a new message in your inbox.',
  });

  return {
    aps: { alert, sound: 'default' },
    kind: 'inbox',
    version: 1,
    messageId: String(messageId),
    source,
  };
}

/**
 * News article push payload.
 */
export function buildNewsPushPayload({
  postId,
  slug = null,
  title = '',
  summary = '',
  content = '',
  subcategory = '',
}) {
  const subtitle = subcategory ? `News · ${subcategory}` : 'News';
  const alert = buildAlert({
    title,
    subtitle,
    body: summary || content,
    fallbackTitle: 'New article',
    fallbackBody: 'A new news article has been published.',
  });

  return {
    aps: { alert, sound: 'default' },
    kind: 'news',
    version: 1,
    postId: String(postId),
    ...(slug ? { slug: String(slug) } : {}),
  };
}

/**
 * Blog / Article push payload.
 */
export function buildBlogPushPayload({
  postId,
  slug = null,
  title = '',
  summary = '',
  content = '',
  displayName = 'Blogs',
  authorName = '',
}) {
  const section = typeof displayName === 'string' && displayName.trim() ? displayName.trim() : 'Blogs';
  const subtitle = authorName ? `${section} · ${authorName}` : section;
  const alert = buildAlert({
    title,
    subtitle,
    body: summary || content,
    fallbackTitle: `New ${section.toLowerCase()} post`,
    fallbackBody: 'A new post has been published.',
  });

  return {
    aps: { alert, sound: 'default' },
    kind: 'blogs',
    version: 1,
    postId: String(postId),
    ...(slug ? { slug: String(slug) } : {}),
  };
}

/**
 * Job Board push payload.
 */
export function buildJobPushPayload({
  jobId,
  title = '',
  companyName = '',
  location = '',
  salaryRange = '',
  jobType = '',
  description = '',
}) {
  const subtitleParts = [companyName, location].map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean);
  const subtitle = subtitleParts.length > 0 ? subtitleParts.join(' · ') : 'Job Board';

  const metaParts = [salaryRange, jobType].map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean);
  const cleanDesc = normalizeAlertText(description, ALERT_BODY_MAX_CHARS);
  const rawBody = metaParts.length > 0
    ? (cleanDesc ? `${metaParts.join(' · ')} — ${cleanDesc}` : metaParts.join(' · '))
    : cleanDesc;

  const alert = buildAlert({
    title,
    subtitle,
    body: rawBody,
    fallbackTitle: 'New job opportunity',
    fallbackBody: 'A new vacancy has been posted on the Job Board.',
  });

  return {
    aps: { alert, sound: 'default' },
    kind: 'jobs',
    version: 1,
    jobId: String(jobId),
  };
}

/**
 * Resource push payload (sent only for categories matching the member's areas of interest).
 */
export function buildResourcePushPayload({
  resourceId,
  title = '',
  description = '',
  matchedCategory = '',
  resourceType = '',
}) {
  const subtitle = matchedCategory ? `Resources · ${matchedCategory}` : 'Resources';
  const fallbackBody = resourceType
    ? `A new ${resourceType} resource has been added in your areas of interest.`
    : 'A new resource has been added in your areas of interest.';

  const alert = buildAlert({
    title,
    subtitle,
    body: description,
    fallbackTitle: 'New resource',
    fallbackBody,
  });

  return {
    aps: { alert, sound: 'default' },
    kind: 'resources',
    version: 1,
    resourceId: String(resourceId),
    ...(matchedCategory ? { matchedCategory: String(matchedCategory) } : {}),
  };
}

/**
 * Forum thread reply / new post push payload.
 */
export function buildForumPushPayload({
  threadId,
  postId,
  categoryId = null,
  groupId = null,
  threadTitle = '',
  forumName = '',
  authorName = '',
  content = '',
}) {
  const cleanForum = typeof forumName === 'string' ? forumName.trim() : '';
  const cleanAuthor = typeof authorName === 'string' ? authorName.trim() : '';
  const subtitle = cleanForum && cleanAuthor
    ? `${cleanForum} · ${cleanAuthor}`
    : (cleanAuthor || cleanForum || 'Forum');

  const alert = buildAlert({
    title: threadTitle,
    subtitle,
    body: content,
    fallbackTitle: 'New forum reply',
    fallbackBody: 'A new reply has been posted in a forum thread.',
  });

  return {
    aps: { alert, sound: 'default' },
    kind: 'forums',
    version: 1,
    threadId: String(threadId),
    postId: String(postId),
    ...(categoryId ? { categoryId: String(categoryId) } : {}),
    ...(groupId ? { groupId: String(groupId) } : {}),
  };
}

/**
 * LMS learning push payload (drip lesson/module unlocked, or assessment marked).
 */
export function buildLearningPushPayload({
  eventType = 'drip_unlock',
  courseId,
  courseTitle = '',
  lessonId = null,
  moduleId = null,
  assessmentId = null,
  attemptId = null,
  targetTitle = '',
  passed = null,
  scorePercent = null,
}) {
  const isAssessment = eventType === 'assessment_marked';
  let title;
  let subtitle;
  let body;

  if (isAssessment) {
    title = targetTitle || 'Assessment marked';
    subtitle = courseTitle ? `Learning · ${courseTitle}` : 'Learning';
    const scorePart = scorePercent !== null && scorePercent !== undefined && Number.isFinite(Number(scorePercent))
      ? ` (${Math.round(Number(scorePercent))}%)`
      : '';
    if (passed === true) {
      body = `Your submission has been marked — you passed${scorePart}. Tap to view your feedback.`;
    } else if (passed === false) {
      body = `Your submission has been marked${scorePart}. Tap to review your feedback.`;
    } else {
      body = 'Your assessment has been marked. Tap to view your results and feedback.';
    }
  } else {
    title = targetTitle || 'New content unlocked';
    subtitle = courseTitle ? `Learning · ${courseTitle}` : 'Learning';
    body = 'New course content is now available in your learning dashboard.';
  }

  const alert = buildAlert({
    title,
    subtitle,
    body,
    fallbackTitle: isAssessment ? 'Assessment marked' : 'New lesson unlocked',
    fallbackBody: isAssessment
      ? 'Your assessment has been marked.'
      : 'New course content is now available.',
  });

  return {
    aps: { alert, sound: 'default' },
    kind: 'learning',
    version: 1,
    eventType: isAssessment ? 'assessment_marked' : 'drip_unlock',
    courseId: String(courseId),
    ...(lessonId ? { lessonId: String(lessonId) } : {}),
    ...(moduleId ? { moduleId: String(moduleId) } : {}),
    ...(assessmentId ? { assessmentId: String(assessmentId) } : {}),
    ...(attemptId ? { attemptId: String(attemptId) } : {}),
  };
}

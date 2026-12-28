/** Customer case studies: shared by the public pages, platform admin and their APIs. */
export const CASE_STUDIES_PATH = '/iconnect/case-studies';
export const caseStudyPath = (slug) => `${CASE_STUDIES_PATH}/${slug}`;
export const CASE_STUDIES_TITLE = 'Customer case studies | iConnect';
export const CASE_STUDIES_DESCRIPTION = 'See how membership organisations are connecting their work, freeing up their teams and creating better experiences for their members with iConnect.';
/** Search and filtering only help once there is enough to look through. */
export const LIBRARY_TOOLS_AT = 6;
export const MAX_STATS = 6;

// name in the app, column, label, longest allowed
export const TEXT_FIELDS = [
  ['organisationName', 'organisation_name', 'Organisation name', 120],
  ['organisationType', 'organisation_type', 'Organisation type', 80],
  ['headline', 'headline', 'Headline', 160],
  ['summary', 'summary', 'Short summary', 400],
  ['challenge', 'challenge', 'The challenge', 1500],
  ['change', 'change', 'The change', 1500],
  ['impact', 'impact', 'The impact', 1500],
  ['storyHtml', 'story_html', 'Full case study', 40000],
  ['videoPlaybackId', 'video_playback_id', 'Video playback ID', 100],
  ['videoCaption', 'video_caption', 'Video caption', 160],
  ['logoUrl', 'logo_url', 'Logo', 600],
  ['posterUrl', 'poster_url', 'Video poster', 600],
  ['thumbnailUrl', 'thumbnail_url', 'Thumbnail', 600],
  ['pdfUrl', 'pdf_url', 'PDF', 600],
  ['seoTitle', 'seo_title', 'SEO title', 80],
  ['seoDescription', 'seo_description', 'SEO description', 200],
  ['slug', 'slug', 'Web address', 80],
];

export const slugify = (value) => String(value || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');

export function studyFromRow(row) {
  return {
    ...Object.fromEntries(TEXT_FIELDS.map(([key, column]) => [key, row[column] || ''])),
    id: row.id, stats: row.stats || [], videoShape: row.video_shape || 'portrait',
    featured: row.featured === true, published: row.published === true, displayOrder: row.display_order || 0, revision: row.revision,
  };
}

/** The row to store, or a message saying what is wrong. */
export function readStudy(study = {}) {
  const row = {};
  for (const [key, column, label, max] of TEXT_FIELDS) {
    const value = typeof study[key] === 'string' ? study[key].trim() : '';
    if (value.length > max) return { error: `${label} must be ${max} characters or fewer` };
    row[column] = value;
  }
  row.slug = slugify(row.slug || row.organisation_name);
  if (!row.organisation_name) return { error: 'Add the organisation name' };
  if (!row.slug) return { error: 'Add a web address' };
  for (const [key, column, label] of TEXT_FIELDS) {
    if (/Url$/.test(key) && row[column] && !/^https:\/\/\S+$/i.test(row[column])) return { error: `${label} must be a secure web address` };
  }
  if (row.video_playback_id && !/^[A-Za-z0-9]+$/.test(row.video_playback_id)) return { error: 'The video playback ID has only letters and numbers' };
  const stats = (Array.isArray(study.stats) ? study.stats : [])
    .map((s) => ({ value: String(s?.value || '').trim(), label: String(s?.label || '').trim() }))
    .filter((s) => s.value || s.label);
  if (stats.length > MAX_STATS) return { error: `Use up to ${MAX_STATS} statistics` };
  if (stats.some((s) => !s.value || !s.label || s.value.length > 20 || s.label.length > 100)) {
    return { error: 'Each statistic needs a value (up to 20 characters) and a label (up to 100)' };
  }
  Object.assign(row, {
    stats, video_shape: study.videoShape === 'landscape' ? 'landscape' : 'portrait',
    featured: study.featured === true, published: study.published === true,
    display_order: Number.isInteger(study.displayOrder) ? study.displayOrder : 0,
  });
  if (row.published && (!row.headline || !row.summary)) return { error: 'Before publishing, add a headline and a short summary' };
  if (row.featured && !row.published) return { error: 'Only a published case study can be featured' };
  return { row };
}

export const thumbnailFor = (study) => study.thumbnailUrl || study.posterUrl
  || (study.videoPlaybackId ? `https://image.mux.com/${study.videoPlaybackId}/thumbnail.jpg?width=640&height=360&fit_mode=smartcrop` : '');

/** The featured story (or the first), then the rest in display order. */
export function arrange(studies) {
  const featured = studies.find((s) => s.featured) || studies[0] || null;
  return { featured, others: studies.filter((s) => s !== featured) };
}

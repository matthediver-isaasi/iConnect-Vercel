/** Customer case studies. Only the platform owner writes them; anyone may read published ones. */
import { randomUUID } from 'node:crypto';
import { readStudy, studyFromRow } from '../../shared/caseStudies.js';

const NOT_INSTALLED = new Set(['42P01', 'PGRST205', 'PGRST202', 'PGRST204']);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const BUCKET = 'public-assets';
const UPLOADS = { 'image/png': ['png', 10], 'image/jpeg': ['jpg', 10], 'image/webp': ['webp', 10], 'application/pdf': ['pdf', 20] };

export class CaseStudyError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function check({ data, error }) {
  if (!error) return data;
  if (NOT_INSTALLED.has(error.code)) throw new CaseStudyError('The case studies database update has not been installed yet.', 503);
  if (error.code === 'PT409') throw new CaseStudyError('The case studies changed while you were ordering them. Check the order and try again.', 409);
  if (error.code === '23505') throw new CaseStudyError('Another case study already uses that web address.', 409);
  throw error;
}

const list = (db) => db.from('case_study').select('*').order('display_order').order('created_at').order('id');

/** Published studies only. A missing table reads as none. */
export async function loadPublishedStudies(db) {
  try {
    const rows = check(await list(db).eq('published', true));
    return (rows || []).filter((r) => r.published === true).map((r) => {
      const { published, revision, ...visible } = studyFromRow(r);
      return visible;
    });
  } catch (error) {
    if (error.status === 503) return [];
    throw error;
  }
}

export async function loadAdminStudies(db) {
  return (check(await list(db)) || []).map(studyFromRow);
}

export async function saveStudy(db, body, { by }) {
  const { row, error } = readStudy(body.study);
  if (error) throw new CaseStudyError(error);
  const id = body.study.id;
  Object.assign(row, { updated_by_email: by, updated_at: new Date().toISOString() });
  // The order belongs to reorderStudies: an edit never writes it, and a new story goes last.
  if (!id) {
    const [last] = check(await db.from('case_study').select('display_order').order('display_order', { ascending: false }).limit(1)) || [];
    return check(await db.from('case_study').insert({ ...row, display_order: (last?.display_order || 0) + 1 }).select('id').single()).id;
  }
  if (!Number.isInteger(body.study.revision)) throw new CaseStudyError('Reload and try again.');
  const saved = check(await db.from('case_study').update({ ...row, revision: body.study.revision + 1 })
    .eq('id', id).eq('revision', body.study.revision).select('id'));
  if (!saved?.length) throw new CaseStudyError('Someone else changed this. Reload the page and try again.', 409);
  return id;
}

/** `ids` is every case study in its new order; `previous` is the order the owner started from. */
export async function reorderStudies(db, { ids, previous }) {
  const valid = (list) => Array.isArray(list) && list.every((id) => typeof id === 'string' && UUID.test(id)) && new Set(list).size === list.length;
  if (!valid(ids) || !valid(previous) || ids.length !== previous.length) throw new CaseStudyError('Send every case study once, in its new order.');
  check(await db.rpc('case_study_reorder', { p_ids: ids, p_previous: previous }));
}

/** Published studies must be unpublished first, so a live page is never removed by one click. */
export async function deleteStudy(db, id) {
  const removed = check(await db.from('case_study').delete().eq('id', String(id || '')).eq('published', false).select('id'));
  if (!removed?.length) throw new CaseStudyError('Only a draft can be deleted. Unpublish it first.', 409);
}

/** A one-off upload address for a logo, image or PDF. The files are public. */
export async function signUpload(db, { contentType, size }) {
  const kind = UPLOADS[contentType];
  if (!kind) throw new CaseStudyError('Upload a PNG, JPG, WebP or PDF file.');
  const [extension, megabytes] = kind;
  if (!(size > 0 && size <= megabytes * 1024 * 1024)) throw new CaseStudyError(`The file must be ${megabytes} MB or smaller.`);
  const path = `platform/case-studies/${randomUUID()}.${extension}`;
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error) throw error;
  return { uploadUrl: data.signedUrl, publicUrl: db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl };
}

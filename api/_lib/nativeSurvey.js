import { createHash, createHmac } from 'node:crypto';
import { NATIVE_SURVEY_CONTRACT, NATIVE_SURVEY_PROFILE, NATIVE_SURVEY_RULES,
  assessNativeSurvey, validateNativeSurvey } from '../../shared/nativeSurveyContract.js';
import { resolveSurveyIdentity } from './surveyIdentity.js';
import { sessionSurveyContext } from './sessionSurveys.js';
import { resolveFormAccess } from './formAccessPolicy.js';
import { scoreSubmission } from './surveyScoring.js';
import { respondentKeyInput } from './surveyAssignment.js';

const error = (status, code, message) => Object.assign(new Error(message), { status, code });
export const canonicalSurveyJSON = value => JSON.stringify(sort(value));
function sort(value) {
  if (Array.isArray(value)) return value.map(sort);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, sort(value[k])]));
  return value;
}
const hash = value => createHash('sha256').update(value).digest('hex');
// Draft edits/presentation/audit timestamps don't change the published contract.
// All remaining internal columns are both assessed and checked again under lock.
const unguarded = new Set(['fields', 'pages', 'visibility_rules', 'name', 'description',
  'slug', 'created_at', 'created_date', 'updated_at', 'updated_date', 'created_by', 'survey_audit_log',
  'submission_count']);
export const nativeSurveyGuard = form => Object.fromEntries(Object.entries(form).filter(([k]) => !unguarded.has(k)));
export function nativeSnapshot(form, snapshot) {
  const published = Object.fromEntries(['id', 'fields', 'pages', 'visibility_rules', 'survey_settings', 'version_number']
    .map(key => [key, snapshot[key] ?? null]));
  return { id: snapshot.id, hash: hash(canonicalSurveyJSON({ snapshot: published, guard: nativeSurveyGuard(form),
    contract: NATIVE_SURVEY_CONTRACT, profile: NATIVE_SURVEY_PROFILE, rules: NATIVE_SURVEY_RULES })) };
}
export async function nativeSurveyReady(db) {
  try { const { data, error } = await db.rpc('native_survey_ready'); return !error && data === true; }
  catch { return false; }
}
export async function nativeSurveyMetadata(db, form, snapshot, assignment) {
  return { ...assessNativeSurvey(form, snapshot, { sessionAssignment: !!assignment.session_id }),
    publishedSnapshot: nativeSnapshot(form, snapshot), attemptsAvailable: await nativeSurveyReady(db),
    recoveryPath: '/api/mobile/survey-attempt', receiptDays: 30 };
}
async function one(db, table, filters) {
  let query = db.from(table).select('*');
  for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
  const { data, error: failure } = await query.maybeSingle();
  if (failure) throw error(503, 'NATIVE_SURVEY_UNAVAILABLE', 'Survey information could not be verified.');
  return data;
}
export async function nativeSurveyPrincipal(req, tenant, deps = {}) {
  const { member, session } = deps.surveyIdentity || await resolveSurveyIdentity(req, deps);
  if (!member?.id) throw error(session ? 403 : 401,
    session ? 'MEMBER_IDENTITY_REQUIRED' : 'AUTHENTICATION_REQUIRED', 'A verified member profile is required.');
  if ((member.tenant_id || member.organization?.tenant_id) !== tenant.id)
    throw error(403, 'SURVEY_ACCESS_DENIED', 'Survey access denied.');
  return member;
}
export function nativeAttemptScope(body, tenantId, memberId, assignmentId) {
  if (body.native_contract !== NATIVE_SURVEY_CONTRACT
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.idempotency_key || '')
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.expected_snapshot?.id || '')
    || !/^[0-9a-f]{64}$/.test(body.expected_snapshot?.hash || '')
    || Object.keys(body.expected_snapshot || {}).some(key => !['id', 'hash'].includes(key)))
    throw error(400, 'NATIVE_CONTRACT_INVALID', 'A supported contract, snapshot and fresh UUID v4 attempt key are required.');
  return { tenant_id: tenantId, member_id: memberId, assignment_id: assignmentId,
    snapshot_id: body.expected_snapshot.id, snapshot_hash: body.expected_snapshot.hash,
    key_hash: hash(`native-survey-attempt:${body.idempotency_key}`) };
}
export async function nativeReceipt(db, scope) {
  const { data, error: failure } = await db.rpc('native_survey_receipt', { p_scope: scope });
  if (failure) throw error(503, 'ATTEMPT_UNRESOLVED', 'The submission outcome could not be verified. Keep the same attempt.');
  return data;
}
export function nativeAttemptHTTP(result) {
  if (result.code === 'ATTEMPT_CONTEXT_CONFLICT' || result.code === 'ATTEMPT_PAYLOAD_CONFLICT') return 409;
  if (['accepted', 'confirmed_duplicate', 'unresolved'].includes(result.outcome)) return 200;
  if (result.code === 'STALE_SNAPSHOT') return 409;
  if (['VALIDATION_FAILED', 'NATIVE_CONFIGURATION_UNSUPPORTED'].includes(result.code)) return 400;
  return 403;
}
// Called only for the explicitly negotiated new contract. It never runs legacy
// form pipelines, email, payment, draft or CRM processing.
export async function submitNativeSurvey(req, res, { db, tenant, ...deps }) {
  const surveyIdentity = await resolveSurveyIdentity(req, { ...deps, db });
  const body = req.body || {}, member = await nativeSurveyPrincipal(req, tenant, { surveyIdentity });
  const allowed = ['native_contract', 'form_id', 'assignment_token', 'expected_snapshot', 'idempotency_key', 'submission_data'];
  if (Object.keys(body).some(key => !allowed.includes(key)))
    throw error(400, 'NATIVE_REQUEST_KEYS_INVALID', 'Unexpected survey request data.');
  const assignment = await one(db, 'event_survey_assignment', { tenant_id: tenant.id, token: body.assignment_token });
  if (!assignment || assignment.form_id !== body.form_id) throw error(404, 'SURVEY_NOT_FOUND', 'Survey not found.');
  const scope = nativeAttemptScope(body, tenant.id, member.id, assignment.id);
  // Keyed digest cannot be joined to anonymous answer rows using a plain hash
  // of their content. Neither the raw key nor answers are stored on the receipt.
  scope.payload_mac = createHmac('sha256', body.idempotency_key)
    .update(canonicalSurveyJSON(body)).digest('hex');
  const previous = await nativeReceipt(db, scope);
  if (previous.outcome !== 'unresolved' || previous.code !== 'ATTEMPT_UNKNOWN')
    return res.status(nativeAttemptHTTP(previous)).json(previous);
  const form = await one(db, 'form', { id: body.form_id, tenant_id: tenant.id });
  const version = form && await one(db, 'survey_version', { form_id: form.id, tenant_id: tenant.id,
    version_number: Number(form.survey_settings?.current_version) || 0 });
  if (!form || !version) throw error(404, 'SURVEY_NOT_FOUND', 'Survey not found.');
  const compatibility = assessNativeSurvey(form, version, { sessionAssignment: !!assignment.session_id });
  const current = nativeSnapshot(form, version);
  let rejection = current.id !== scope.snapshot_id || current.hash !== scope.snapshot_hash ? 'STALE_SNAPSHOT'
    : !compatibility.compatible ? 'NATIVE_CONFIGURATION_UNSUPPORTED' : null;
  let context, validation, scoring;
  if (!rejection) {
    const access = await (deps.resolveFormAccess || resolveFormAccess)({
      supabase: db, req, tenantId: tenant.id, policy: form.access_policy,
      session: surveyIdentity.session, member });
    if (!access.allowed) rejection = 'SURVEY_ACCESS_DENIED';
  }
  if (!rejection) {
    try { context = await (deps.sessionSurveyContext || sessionSurveyContext)(db, req, assignment, { identity: surveyIdentity });
      if (!context.state.canSubmit) rejection = context.state.reason || 'SESSION_SURVEY_UNAVAILABLE'; }
    catch (e) {
      if (![401, 403, 404].includes(e.status)) throw e;
      rejection = 'SESSION_SURVEY_INELIGIBLE';
    }
  }
  if (!rejection) {
    validation = validateNativeSurvey(version, body.submission_data);
    if (validation.fieldErrors.length) rejection = 'VALIDATION_FAILED';
    // Use exactly the shared visibility result; don't re-evaluate using legacy
    // coercion/branching semantics in the scoring engine.
    const hidden = new Set(validation.hiddenIds);
    scoring = scoreSubmission({ ...version, fields: version.fields.filter(f => !hidden.has(f.id)),
      pages: [], visibility_rules: [] }, validation.answers);
    if (scoring.errors.length) rejection = 'VALIDATION_FAILED';
  }
  const anonymous = version.survey_settings?.response_identity !== 'identified'
    && !!version.survey_settings?.response_identity;
  const submission = { tenant_id: tenant.id, form_id: form.id, form_name: form.name,
    survey_version_id: version.id, survey_assignment_id: assignment.id,
    complex_event_id: assignment.complex_event_id, submission_data: validation?.answers || {},
    survey_score_weighted: scoring?.overallWeighted ?? null,
    survey_score_unweighted: scoring?.overallUnweighted ?? null,
    is_anonymous: anonymous, status: 'pending' };
  if (anonymous) submission.source = 'anonymous_survey';
  if (!anonymous) {
    if (!process.env.SESSION_SECRET && !deps.respondentSecret)
      throw error(503, 'NATIVE_SURVEY_UNAVAILABLE', 'Survey acceptance is unavailable.');
    submission.submitted_by_email = member.email?.trim().toLowerCase();
    submission.member_id = member.id;
    if (version.survey_settings?.one_submission_per_respondent === true)
      submission.survey_respondent_key = createHmac('sha256', deps.respondentSecret || process.env.SESSION_SECRET)
        .update(respondentKeyInput(tenant.id, form.id, assignment.id, submission.submitted_by_email)).digest('hex');
  }
  const { data: result, error: failure } = await db.rpc('native_survey_attempt', {
    p_scope: scope, p_guard: nativeSurveyGuard(form), p_submission: submission,
    p_answers: (scoring?.answers || []).map(answer => ({ ...answer, tenant_id: tenant.id,
      form_id: form.id, survey_version_id: version.id })),
    p_booking: context?.booking?.id || null, p_rejection: rejection,
  });
  if (failure) throw error(503, 'ATTEMPT_UNRESOLVED', 'The submission outcome could not be verified. Keep the same attempt.');
  const response = { ...result };
  if (result.outcome === 'not_accepted') {
    response.error = 'Survey response was not accepted.';
    if (rejection === result.code && validation?.fieldErrors.length) {
      response.fieldErrors = validation.fieldErrors;
      response.details = validation.fieldErrors.map(e => e.message);
    }
  }
  return res.status(nativeAttemptHTTP(response)).json(response);
}

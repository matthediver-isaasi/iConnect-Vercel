// Explicitly approved, read-only hosted checks, with one short-lived test login.
// Never emits the account, token, questionnaire path, booking or response data.
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';

const arg = name => process.argv.find(v => v.startsWith(`--${name}=`))?.slice(name.length + 3);
const fail = message => { throw new Error(message); };
const checked = (result, label) => {
  if (result.error) fail(`${label} failed (${result.error.code || 'database error'})`);
  return result.data;
};

async function main() {
  if (!process.argv.includes('--approved-temporary-login')) fail('Temporary-login approval is required');
  const origin = arg('origin');
  if (origin !== 'https://dev.iconn.app') fail('Only the verified Preview origin is allowed');
  const eventId = arg('event');
  if (!/^[a-f0-9-]{36}$/.test(eventId || '')) fail('Explicit approved event ID is required');
  const deployment = arg('deployment');
  const revision = arg('revision');
  if (!/^dpl_[a-zA-Z0-9]+$/.test(deployment || '') || !/^[a-f0-9]{40}$/.test(revision || '')) {
    fail('Explicit deployment and source revision pins are required');
  }
  const email = process.env.SESSION_SURVEY_TEST_EMAIL?.trim();
  if (!email || !email.includes('@')) fail('Approved test account is required');
  const destination = process.env.DEST_SUPABASE_URL;
  if (new URL(destination).origin !== 'https://lvmzliemqnieeoruhkik.supabase.co') {
    fail('Unexpected DEST target');
  }
  // Obtain fresh, non-secret metadata through the connected Vercel integration.
  // The environment's separate legacy Vercel token need not have this access.
  // The caller must verify and supply both responses immediately before running.
  const verification = JSON.parse(process.env.SESSION_SURVEY_PREVIEW_VERIFICATION || 'null');
  const { build, alias, verifiedAt } = verification || {};
  if (!Number.isFinite(verifiedAt) || Math.abs(Date.now() - verifiedAt) > 60000
    || !build || !alias || build.id !== deployment) {
    fail('Fresh connected-provider build and alias verification is required');
  }
  if (build.readyState !== 'READY' || build.target === 'production'
    || build.meta?.githubCommitSha !== revision || alias.deployment?.id !== deployment) {
    fail('Matching source is not READY at the Preview alias; no test login was issued');
  }

  // Pin before importing anything that initializes the application DB client.
  process.env.SUPABASE_URL = destination;
  process.env.SUPABASE_SERVICE_KEY = process.env.DEST_SUPABASE_KEY;
  const db = createClient(destination, process.env.DEST_SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const event = checked(await db.from('complex_event').select('id,tenant_id')
    .eq('id', eventId).single(), 'Event lookup');
  const tenant = checked(await db.from('tenant').select('slug').eq('id', event.tenant_id).single(), 'Tenant lookup');
  const members = checked(await db.from('member')
    .select('id,email,tenant_id,organization_id,role_id,identity_id').eq('email', email), 'Approved member lookup');
  const eligibleMembers = [];
  for (const m of members) {
    let tenantId = m.tenant_id;
    if (!tenantId && m.organization_id) {
      tenantId = checked(await db.from('organization').select('tenant_id')
        .eq('id', m.organization_id).single(), 'Organisation lookup').tenant_id;
    }
    if (tenantId === event.tenant_id) eligibleMembers.push(m);
  }
  if (eligibleMembers.length !== 1) fail('Approved member context is missing or ambiguous');
  const member = eligibleMembers[0];
  const assignments = checked(await db.from('event_survey_assignment').select('id')
    .eq('tenant_id', event.tenant_id).eq('complex_event_id', eventId), 'Assignment lookup');
  if (assignments.length) fail('This empty-assignment check requires an event without survey assignments');
  const { createBearerSession } = await import('../api/_lib/session.js');
  const session = await createBearerSession({
    memberId: member.id, memberEmail: member.email, tenantId: event.tenant_id,
    organizationId: member.organization_id || null, roleId: member.role_id || null,
    identityId: member.identity_id || null, userType: 'member',
  }, { maxAge: 5 * 60 * 1000 });
  if (!session?.token) fail('Temporary test login could not be issued');
  const summary = { deployment, revision };
  const request = async (path, token) => {
    const url = new URL(path, origin);
    if (url.origin !== origin) fail('Cross-origin test request refused');
    url.searchParams.set('tenant', tenant.slug);
    const r = await fetch(url, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const body = await r.json().catch(() => null);
    return { status: r.status, body, cacheControl: r.headers.get('cache-control') };
  };
  const agendaPath = `/api/mobile/conference?action=agenda&eventType=complex&eventId=${eventId}`;
  try {
    const guest = await request(agendaPath);
    if (guest.status !== 401) fail(`Guest agenda expected 401, received ${guest.status}`);
    summary.guestAgendaStatus = guest.status;
    const agenda = await request(agendaPath, session.token);
    if (agenda.status !== 200) fail(`Authenticated agenda expected 200, received ${agenda.status} (${agenda.body?.code || 'no code'})`);
    const data = agenda.body?.data;
    if (data?.sessionSurveysV1 !== true || !Array.isArray(data.entries) || !data.entries.length
      || data.entries.some(e => !Array.isArray(e.surveys) || e.surveys.length)
      || !agenda.cacheControl?.includes('no-store')) {
      fail('Authenticated agenda did not satisfy the session-survey empty-state contract');
    }
    summary.authenticatedAgendaStatus = agenda.status;
    summary.sessionSurveysV1 = data.sessionSurveysV1;
    summary.agendaEntries = data.entries.length;
    summary.surveyActions = 0;
    const missing = await request(`/api/public/survey-assignment/${randomBytes(24).toString('hex')}`, session.token);
    if (missing.status !== 404 || missing.body?.form) fail('Missing assignment did not fail closed');
    summary.missingAssignmentStatus = missing.status;
  } finally {
    const removed = await db.from('session').delete().eq('sid', session.token);
    if (removed.error) fail(`Temporary login removal failed (${removed.error.code})`);
    const remaining = checked(await db.from('session').select('sid').eq('sid', session.token), 'Login removal verification');
    if (remaining.length) fail('Temporary login still exists');
    console.log(JSON.stringify({ temporaryLoginRemoved: true }));
  }
  const revoked = await request(agendaPath, session.token);
  if (revoked.status !== 401) fail(`Removed login expected 401, received ${revoked.status}`);
  summary.removedLoginStatus = revoked.status;
  console.log(JSON.stringify(summary));
}

main().catch(error => {
  // Fetch errors can include request details in their causes: do not print them.
  console.error(error.message);
  process.exitCode = 1;
});

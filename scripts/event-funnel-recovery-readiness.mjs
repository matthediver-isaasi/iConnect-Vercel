// Offline release gate only. Never connects to a database or executes SQL.
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const FUNNEL_FOLLOW_UP_RELEASES = Object.freeze({
  membership: ['202701270001_event_funnel_membership_entitlements.sql'],
  activation: ['202702040001_event_funnel_controlled_activation.sql'],
  'ticket-routing': ['202702050001_event_funnel_ticket_routing.sql'],
  'funnel-groups': ['202711270002_event_funnel_groups_event_links.sql'],
  'discount-codes': ['202711270003_event_funnel_discount_codes.sql'],
  'invoice-email': ['202711270004_event_funnel_invoice_email.sql'],
  'event-email-scope': ['202711280001_event_funnel_event_email_scope.sql'],
  'release-session': ['202711280002_event_funnel_release_session.sql'],
  'step-blocks': ['202712010001_event_funnel_step_blocks.sql'],
  lifecycle: ['202712050001_event_funnel_lifecycle.sql'],
  'release-adoption': ['202712060001_event_funnel_release_adoption.sql'],
  'staged-checkout': ['202712070001_event_funnel_staged_checkout.sql'],
  'session-orders': ['202712080001_event_funnel_session_orders.sql'],
  'membership-email-ledger': ['202712090001_event_funnel_membership_email_ledger.sql'],
  'membership-revocation': ['202712100001_event_funnel_membership_revocation.sql'],
  'order-review-holds': ['202712180002_event_funnel_order_review_holds.sql'],
  'event-deletion-detach': ['202712280001_event_funnel_event_deletion_detach.sql'],
  'invoice-unblock': ['202802020001_event_funnel_invoice_unblock.sql'],
});

// Exact reviewed SQL for each follow-up file. A changed source must be
// re-reviewed and its hash updated here before it can be packaged.
export const FUNNEL_FOLLOW_UP_SHA256 = Object.freeze({
  '202701270001_event_funnel_membership_entitlements.sql': '1541810f2960f77715dd5a88a9148a6a50d2d5871d79586577ac752c9a32ca4c',
  '202702040001_event_funnel_controlled_activation.sql': 'c08991c69902a05f74ef6af122f00fc58738d5fda8962ba62f4475f5055a2b1c',
  '202702050001_event_funnel_ticket_routing.sql': 'cc7600655b26a626129c74ff29f110a3c251cef9cf0bca8d13a0c348018d846c',
  '202711270002_event_funnel_groups_event_links.sql': '998c17a138ac5b5c07ae481b8040796853b17cb295deafa3e090406210761c1b',
  '202711270003_event_funnel_discount_codes.sql': '1265537a2966e72202984c0be36d879eb38ef20c4a3b0b02a561b09a1f0e3875',
  '202711270004_event_funnel_invoice_email.sql': '067109f73b10629e6beb81b4ad8b457e6c5e7f18fbfc12f3055fcc6359e2b7e0',
  '202711280001_event_funnel_event_email_scope.sql': 'af64c52800d1165dd7dfab8653abe9216cf9bc897ae90ea33605e534ea08b0cc',
  '202711280002_event_funnel_release_session.sql': '2b51292d37e94b32ad85526753e280a9d26ec4baeac1966339a8b675f816efc6',
  '202712010001_event_funnel_step_blocks.sql': 'cdc34b06101be465bc93d2046717d230ed87cad324ab97e3f51bf2d3799dec22',
  '202712050001_event_funnel_lifecycle.sql': '1b86e74dcdf6d50bf0099a7ac39dcd2cdffd8426949e6cd4a803e6428165ef1d',
  '202712060001_event_funnel_release_adoption.sql': '9bcac7498ed66172a51bc8ef338ef0a4ea2ef2424598d713b665064adcd3db7a',
  '202712070001_event_funnel_staged_checkout.sql': 'f6d1bed94cc3df8e5d530f1a53b7bb629e52a49c1bd5a0ff69dd302024649e03',
  '202712080001_event_funnel_session_orders.sql': 'a60be44ab8cc429145f01c3b08085a5ff608862cf46ed3b3320630dc5f1ce13d',
  '202712090001_event_funnel_membership_email_ledger.sql': 'd95f49ff19897b7057a2420c142455bc9e7809e8d6f8fbe2e1041fc7188c8ad2',
  '202712100001_event_funnel_membership_revocation.sql': '652ac281b51dad99e6a476c973049974ba399a495d562813fe0ccbcfc45a3650',
  '202712180002_event_funnel_order_review_holds.sql': 'a0ad83511727902b2ef4035d7aae166a15c190fd6ce439efbec88840817a1252',
  '202712280001_event_funnel_event_deletion_detach.sql': 'abe81f8be3f67b883b69d89c4bd7d99bf2f217ebcad4038d002a54fc8a4e329b',
  '202802020001_event_funnel_invoice_unblock.sql': 'b40ff156007ab4647ae357e9f465ad6be5fa9a40c0dee60094a1aeaba7743dc2',
});

export async function inspectManifest(directory = new URL('../supabase/migrations/', import.meta.url), release = 'base') {
  const names = await readdir(directory);
  const all = names.filter(name => /^\d+_event_funnel_.*\.sql$/.test(name)).sort();
  const followUps = new Set(Object.values(FUNNEL_FOLLOW_UP_RELEASES).flat());
  if (all.some(name => !/^20270123\d{4}_/.test(name) && !followUps.has(name))) {
    throw new Error('Unreviewed funnel migration source');
  }
  if (release !== 'base' && !Object.hasOwn(FUNNEL_FOLLOW_UP_RELEASES, release)) {
    throw new Error('Unknown funnel release');
  }
  // The installed base release is immutable. New features must never be
  // appended to the batch whose installer intentionally refuses a replay.
  const files = release === 'base' ? all.filter(name => /^20270123\d{4}_/.test(name))
    : FUNNEL_FOLLOW_UP_RELEASES[release];
  if (files.some(name => !names.includes(name))) throw new Error('A reviewed funnel migration is missing');
  if (!files.length) throw new Error('No event funnel migrations found');
  const entries = [];
  for (const file of files) {
    const sql = await readFile(new URL(file, directory), 'utf8');
    const version = file.split('_')[0];
    const sha256 = createHash('sha256').update(sql).digest('hex');
    if (release !== 'base' && FUNNEL_FOLLOW_UP_SHA256[file] !== sha256) {
      throw new Error(`Reviewed funnel migration changed: ${file}`);
    }
    entries.push({
      file, version, sha256,
      collisions: names.filter(name => name !== file && name.startsWith(`${version}_`) && name.endsWith('.sql')),
    });
  }
  return entries;
}

// Keep source names stable for existing fixtures and references. A deployment
// package uses distinct 14-digit versions; never push the source directory.
export function deploymentManifest(entries) {
  const versions = new Set();
  return entries.map(entry => {
    const match = /^20270123(\d{4})_(event_funnel_.+)\.sql$/.exec(entry.file);
    if (!match || Number(match[1]) < 1 || Number(match[1]) > 45) {
      throw new Error(`Unreviewed funnel migration source: ${entry.file}`);
    }
    const deploymentVersion = `2027012312${match[1]}`;
    if (versions.has(deploymentVersion)) throw new Error('Duplicate funnel deployment version');
    versions.add(deploymentVersion);
    return { ...entry, deploymentVersion, deploymentFile: `${deploymentVersion}_${match[2]}.sql` };
  });
}

export function followUpDeploymentManifest(entries, release) {
  const expected = FUNNEL_FOLLOW_UP_RELEASES[release];
  if (!expected || entries.length !== expected.length ||
    entries.some((entry, index) => entry.file !== expected[index])) {
    throw new Error('Unreviewed follow-up release');
  }
  return entries.map(entry => {
    const [version, ...rest] = entry.file.split('_');
    const deploymentVersion = `${version.slice(0, 8)}12${version.slice(8)}`;
    return { ...entry, deploymentVersion, deploymentFile: `${deploymentVersion}_${rest.join('_')}` };
  });
}

export function evaluateRecoveryEvidence(entries, evidence = {}) {
  const blockers = [];
  const requireEvidence = (ok, label) => { if (!ok) blockers.push(label); };
  requireEvidence(entries.length > 0, 'Migration manifest is empty');
  requireEvidence(entries.every(entry => !entry.collisions.length), 'Migration version collisions remain');
  requireEvidence(evidence.manifest?.length === entries.length &&
    entries.every((entry, index) => evidence.manifest[index]?.file === entry.file &&
      evidence.manifest[index]?.sha256 === entry.sha256), 'Evidence does not match the exact ordered migration files and hashes');
  const required = [
    'targetIdentity', 'backupRestorePoint', 'restoreWindowVerifiedAt',
    'preChangeSchemaEvidence', 'partialBackoutReport',
    'fullBaselineMigrationReport', 'standaloneRegressionReport', 'signedReceiptRecoveryReport',
    'paymentReconciliationProcedure', 'operator', 'maintenanceWindow',
    'previousApplicationRevision',
  ];
  for (const key of required) requireEvidence(typeof evidence[key] === 'string' && evidence[key].trim().length > 0, `Missing ${key}`);
  for (const key of ['implementationComplete', 'purchasingDisabled', 'workersControlled', 'recoveryApproved']) {
    requireEvidence(evidence[key] === true, `Not confirmed: ${key}`);
  }
  const waiver = evidence.restoreRehearsalWaiver;
  const restoreWaived = waiver?.approvedByOwner === true && typeof waiver.reason === 'string'
    && waiver.reason.trim().length > 0 && typeof waiver.approvedAt === 'string'
    && /^\d{4}-\d{2}-\d{2}T/.test(waiver.approvedAt) && Number.isFinite(Date.parse(waiver.approvedAt));
  if (!restoreWaived) {
    requireEvidence(typeof evidence.isolatedRestoreReport === 'string' && evidence.isolatedRestoreReport.trim().length > 0,
      'Missing isolatedRestoreReport');
    requireEvidence(Number.isFinite(evidence.measuredRestoreMinutes) && evidence.measuredRestoreMinutes > 0,
      'Missing measured restore duration');
  }
  requireEvidence(Number.isFinite(evidence.acceptedDataLossMinutes) && evidence.acceptedDataLossMinutes >= 0,
    'Missing approved data-loss tolerance');
  return { readyForOperatorReview: blockers.length === 0, blockers };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(arg => arg.startsWith('--'))) {
    throw new Error('Usage: node scripts/event-funnel-recovery-readiness.mjs [evidence.json] (offline only)');
  }
  const manifest = await inspectManifest();
  const evidence = args[0] ? JSON.parse(await readFile(args[0], 'utf8')) : {};
  const result = evaluateRecoveryEvidence(manifest, evidence);
  console.log(JSON.stringify({ ...result, manifest, notice: 'Evidence completeness check only; not backup verification or permission to migrate.' }, null, 2));
  process.exitCode = result.readyForOperatorReview ? 0 : 1;
}

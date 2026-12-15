// Configuration and service boundary for speaker awards. The database owns
// current assignments, due decisions, locking, eligibility and issuance.
import { processTrainingSpeakerAwards } from './trainingSpeakerAwards.js';
import { normalizeSpeakerAwardTiming } from '../../shared/speakerAwardTiming.js';
import { withSpeakerRolloutOperation } from './speakerRolloutControl.js';

export function normalizeSpeakerAwardConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const def = raw.default && typeof raw.default === 'object' ? raw.default : {};
  const overrides = raw.overrides && typeof raw.overrides === 'object' ? raw.overrides : {};
  const config = {
    enabled: raw.enabled === true,
    badge_timing: normalizeSpeakerAwardTiming(raw.badge_timing),
    voucher_timing: normalizeSpeakerAwardTiming(raw.voucher_timing),
    certificate_timing: normalizeSpeakerAwardTiming(raw.certificate_timing),
    default: {
      voucher_value: toPositiveNumber(def.voucher_value),
      voucher_expiry: toDateString(def.voucher_expiry),
      badge_id: def.badge_id || null,
      certificate_template_id: def.certificate_template_id || null,
    },
    overrides: {},
  };
  for (const [speakerId, o] of Object.entries(overrides)) {
    if (!o || typeof o !== 'object') continue;
    config.overrides[speakerId] = o.excluded === true ? { excluded: true } : {
      voucher_value: toPositiveNumber(o.voucher_value),
      voucher_expiry: toDateString(o.voucher_expiry),
      badge_id: o.badge_id || null,
      ...(Object.hasOwn(o, 'certificate_template_id') ? { certificate_template_id: o.certificate_template_id || null } : {}),
    };
  }
  return config;
}

function toPositiveNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function toDateString(v) {
  if (!v || typeof v !== 'string') return null;
  return Number.isNaN(new Date(v).getTime()) ? null : v;
}
export function resolveSpeakerAward(config, speakerId) {
  const c = normalizeSpeakerAwardConfig(config);
  if (!c?.enabled) return null;
  const override = c.overrides[speakerId];
  if (override?.excluded) return { excluded: true };
  const award = {
    voucher_value: override?.voucher_value ?? c.default.voucher_value,
    voucher_expiry: override?.voucher_expiry ?? c.default.voucher_expiry,
    badge_id: override?.badge_id ?? c.default.badge_id,
    ...(c.default.certificate_template_id || (override && Object.hasOwn(override, 'certificate_template_id'))
      ? { certificate_template_id: override && Object.hasOwn(override, 'certificate_template_id')
        ? override.certificate_template_id : c.default.certificate_template_id } : {}),
  };
  if (!award.voucher_value || !award.voucher_expiry) {
    award.voucher_value = null;
    award.voucher_expiry = null;
  }
  return !award.voucher_value && !award.badge_id && !award.certificate_template_id ? null : award;
}

export function buildSpeakerEmailMatchOr(emails) {
  const escapeLike = value => String(value).replace(/([%_\\])/g, '\\$1');
  const escapeOr = value => String(value).replace(/([\\(),"])/g, '\\$1');
  return emails.map(email => `email.ilike."${escapeOr(escapeLike(email))}"`).join(',');
}

// Read-only eligibility UI, with the same member-link-first precedence as SQL.
export async function matchSpeakersToMembers(db, tenantId, speakers) {
  const linkedIds = [...new Set((speakers || []).map(s => s?.member_id).filter(Boolean))];
  const emails = [...new Set((speakers || []).map(s => (s?.email || '').trim().toLowerCase()).filter(Boolean))];
  let linked = [], matched = [];
  if (linkedIds.length) {
    const result = await db.from('member').select('id, email, organization_id').eq('tenant_id', tenantId).in('id', linkedIds);
    if (result.error) throw new Error(`linked member lookup failed: ${result.error.message}`);
    linked = result.data || [];
  }
  if (emails.length) {
    const result = await db.from('member').select('id, email, organization_id').eq('tenant_id', tenantId).or(buildSpeakerEmailMatchOr(emails));
    if (result.error) throw new Error(`member lookup failed: ${result.error.message}`);
    matched = result.data || [];
  }
  const byId = new Map(linked.map(m => [m.id, m]));
  const byEmail = new Map();
  matched.forEach(m => {
    const email = (m.email || '').trim().toLowerCase();
    if (email && !byEmail.has(email)) byEmail.set(email, m);
  });
  const orgIds = [...new Set([...linked, ...matched].map(m => m.organization_id).filter(Boolean))];
  const orgNames = new Map();
  if (orgIds.length) {
    const result = await db.from('organization').select('id, name').eq('tenant_id', tenantId).in('id', orgIds);
    if (result.error) throw new Error(`organisation lookup failed: ${result.error.message}`);
    (result.data || []).forEach(o => orgNames.set(o.id, o.name));
  }
  const bySpeaker = {};
  (speakers || []).forEach(s => {
    const m = byId.get(s.member_id) || byEmail.get((s.email || '').trim().toLowerCase());
    if (m) bySpeaker[s.id] = { member_id: m.id, organization_id: m.organization_id || null,
      organization_name: orgNames.get(m.organization_id) || null };
  });
  return bySpeaker;
}

export function grantSpeakerAwardsForEvent(db, input) {
  return withSpeakerRolloutOperation(db, 'speaker-awards', async () => {
    if (input.eventType === 'event' && input.event.is_training) {
      return processTrainingSpeakerAwards(db, { tenantId: input.event.tenant_id, eventId: input.event.id });
    }
    const { data, error } = await db.rpc('process_speaker_award_scope', {
      p_tenant: input.event.tenant_id, p_type: input.eventType, p_event: input.event.id, p_line: null,
    });
    if (error) throw new Error(`Speaker awards unavailable: ${error.message}`);
    if (!Array.isArray(data)) throw new Error('Speaker awards returned an invalid result');
    return data;
  });
}

export function reconcileAssignmentSpeakerBadges(db, input) {
  return withSpeakerRolloutOperation(db, 'speaker-assignment-reconcile', async () => {
    const { eventType, event, speakers, revokeRemoved = false, actor = {}, removeGrant = removeSpeakerAwardGrant } = input;
    // Live SQL checks both boundaries even on a save. No client snapshot can
    // accelerate a scheduled reward, and an assignment needs a persisted row.
    const config = normalizeSpeakerAwardConfig(event.speaker_award_config);
    const results = event.status === 'published' && event.event_state !== 'draft'
      ? await grantSpeakerAwardsForEvent(db, { eventType, event }) : [];
    const current = new Set((speakers || []).map(s => s.id).filter(Boolean));
    const { data: grants, error } = await db.from('speaker_award_grant')
      .select('id, speaker_id, member_id, badge_id, member_badge_id, detail, status, removal_reconciled_at, removal_revoke_requested')
      .eq('tenant_id', event.tenant_id).eq('event_type', eventType).eq('event_id', event.id);
    if (error) throw new Error(`grant reconciliation lookup failed: ${error.message}`);
    let removed = 0, revoked = 0;
    for (const grant of grants || []) {
      if (current.has(grant.speaker_id)) continue;
      const outcome = await removeGrant(db, { tenantId: event.tenant_id, grantId: grant.id, revokeRemoved, actor });
      if (outcome.status === 'processed') removed += 1;
      if (outcome.revoked) revoked += 1;
    }
    return {
      timing: config?.badge_timing || 'event_start',
      voucher_timing: config?.voucher_timing || 'event_start',
      certificate_timing: config?.certificate_timing || 'event_start',
      results,
      removed,
      revoked,
    };
  });
}

export function removeSpeakerAwardGrant(db, input) {
  return withSpeakerRolloutOperation(db, 'speaker-award-removal', async () => {
    const { tenantId, grantId, revokeRemoved, actor = {} } = input;
    const { data, error } = await db.rpc('reconcile_removed_speaker_award_grant', {
      p_tenant_id: tenantId, p_grant_id: grantId, p_revoke: revokeRemoved,
      p_actor_type: actor.type || 'system', p_actor_id: actor.id || null,
      p_actor_label: actor.label || 'Speaker assignment reconciliation',
    });
    if (error) throw new Error(`speaker award removal reconciliation failed: ${error.message}`);
    if (!data || typeof data !== 'object') throw new Error('speaker award removal reconciliation returned no result');
    return data;
  });
}

// Kept for callers performing an explicit legacy removal/re-add transition.
// Fulfilment never uses it to reset issued evidence.
export function reactivateSpeakerAwardGrant(db, input) {
  return withSpeakerRolloutOperation(db, 'speaker-award-reactivation', async () => {
    const { data, error } = await db.rpc('reactivate_speaker_award_grant', {
      p_tenant_id: input.tenantId, p_grant_id: input.grantId,
      p_member_id: input.memberId, p_organization_id: input.organizationId,
      p_badge_id: input.badgeId, p_voucher_value: input.voucherValue, p_reset_badge: input.resetBadge,
    });
    if (error) throw new Error(`speaker award reactivation failed: ${error.message}`);
    if (!data || typeof data !== 'object') throw new Error('speaker award reactivation returned no result');
    return data;
  });
}

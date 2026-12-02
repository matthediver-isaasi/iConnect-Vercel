// Complimentary Membership report: every complimentary membership awarded by an
// event booking (event funnel membership offer), how and when it was awarded,
// whether and when it was redeemed, and when it can no longer be redeemed.
// Reads are service-role only; revocation goes through one locked RPC.

const PAGE = 1000;
const CHUNK = 100;
const MAX_ROWS = 10000;

const missingRelation = error => ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(error?.code);

async function pagedEntitlements(db, tenantId) {
  const rows = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await db.from('event_funnel_membership_entitlement')
      .select('id,order_id,node_id,schedule_id,scope,organization_id,member_id,recipient_email,claimed_at,benefit_snapshot,granted_at,withdrawn_at,withdrawal_reason')
      .eq('tenant_id', tenantId).order('granted_at', { ascending: false }).order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

// Large id lists are read in chunks so request URLs stay bounded.
async function byIds(db, table, columns, column, ids, scope = query => query) {
  const unique = [...new Set(ids.filter(Boolean))];
  const out = [];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await scope(db.from(table).select(columns).in(column, unique.slice(i, i + CHUNK)));
    if (error) throw error;
    out.push(...(data || []));
  }
  return out;
}

export function entitlementState(row, { consumed, reserved, revocation }) {
  if (consumed) return 'redeemed';
  if (revocation || row.withdrawal_reason === 'admin_revoked') return 'revoked';
  if (row.withdrawn_at) return 'withdrawn';
  if (reserved) return 'reserved';
  return 'available';
}

const personName = person => [person?.first_name, person?.last_name].filter(Boolean).join(' ').trim();

export async function loadComplimentaryMemberships(db, tenantId) {
  const { rows, truncated } = await pagedEntitlements(db, tenantId);
  const ids = rows.map(row => row.id);
  const tenantScoped = query => query.eq('tenant_id', tenantId);
  const [consumption, reservations, schedules, members, organizations] = await Promise.all([
    byIds(db, 'event_funnel_membership_consumption', 'entitlement_id,membership_year,consumed_at', 'entitlement_id', ids, tenantScoped),
    byIds(db, 'event_funnel_membership_reservation', 'entitlement_id,created_at', 'entitlement_id', ids),
    byIds(db, 'membership_tier_config', 'id,name,effective_to,is_active', 'id', rows.map(r => r.schedule_id), tenantScoped),
    byIds(db, 'member', 'id,first_name,last_name,email', 'id', rows.map(r => r.member_id), tenantScoped),
    byIds(db, 'organization', 'id,name', 'id', rows.map(r => r.organization_id), tenantScoped),
  ]);
  // Booking context and revocation records exist once the report migration is
  // installed; before that the awards still list, without events or booker.
  let revocations = [];
  let context = [];
  let installed = true;
  try {
    const { data, error } = await db.rpc('event_funnel_membership_report', { p_tenant: tenantId });
    if (error) throw error;
    context = Array.isArray(data) ? data : [];
    revocations = await byIds(db, 'event_funnel_membership_revocation',
      'entitlement_id,revoked_by_name,reason,revoked_at', 'entitlement_id', ids, tenantScoped);
  } catch (error) {
    if (!missingRelation(error)) throw error;
    installed = false;
  }

  const index = (list, key = 'id') => new Map(list.map(item => [item[key], item]));
  const consumedBy = index(consumption, 'entitlement_id');
  const reservedBy = index(reservations, 'entitlement_id');
  const revokedBy = index(revocations, 'entitlement_id');
  const contextBy = index(context, 'entitlementId');
  const scheduleById = index(schedules);
  const memberById = index(members);
  const orgById = index(organizations);

  const eventsSeen = new Map();
  const items = rows.map(row => {
    const snapshot = row.benefit_snapshot || {};
    const ctx = contextBy.get(row.id) || null;
    const events = (ctx?.events || []).map(event => ({ id: event.id, title: event.title || 'Untitled event',
      startDate: event.startDate || null, isComplex: event.kind === 'complex' }))
      .sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
    for (const event of events) eventsSeen.set(event.id, event);
    const member = memberById.get(row.member_id);
    const organization = orgById.get(row.organization_id);
    const schedule = scheduleById.get(row.schedule_id);
    const consumed = consumedBy.get(row.id);
    const revocation = revokedBy.get(row.id);
    const state = entitlementState(row, { consumed, reserved: reservedBy.has(row.id), revocation });
    const recipientEmail = row.recipient_email || member?.email || null;
    return {
      id: row.id,
      state,
      scope: row.scope,
      recipient: row.scope === 'organization'
        ? { kind: 'organization', id: row.organization_id, name: organization?.name || 'Organisation not found', email: null }
        : { kind: member ? 'member' : 'email', id: row.member_id || null, name: personName(member) || null, email: recipientEmail ? String(recipientEmail).toLowerCase() : null },
      // Guest awards are recorded by email until a member with that email first uses one.
      claimedAt: row.claimed_at || null,
      tier: { id: row.schedule_id, name: snapshot.scheduleName || schedule?.name || 'Membership tier',
        currentName: schedule?.name || null, effectiveTo: schedule?.effective_to || null, isActive: schedule ? schedule.is_active !== false : false },
      awardedAt: row.granted_at,
      award: {
        funnelName: ctx?.funnelName || null,
        recipientMode: snapshot.recipientMode || null,
        orderId: row.order_id,
        orderedAt: ctx?.orderedAt || null,
        purchaserEmail: ctx?.purchaserEmail || null,
        purchaserName: ctx?.purchaserName || null,
        events,
      },
      redemption: consumed ? { redeemedAt: consumed.consumed_at, membershipYear: consumed.membership_year } : null,
      withdrawnAt: row.withdrawn_at || null,
      revocation: revocation ? { revokedAt: revocation.revoked_at, revokedBy: revocation.revoked_by_name || null, reason: revocation.reason } : null,
      // The benefit applies to a new period on this exact tier; once the tier
      // version ends (or is switched off) it can no longer be redeemed.
      redeemableUntil: ['available', 'reserved'].includes(state) ? (schedule?.effective_to || null) : null,
    };
  });
  const events = [...eventsSeen.values()].sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
  return { items, events, truncated, installed, revokeAvailable: installed };
}

export function revokeInput(body) {
  const entitlementId = typeof body?.entitlementId === 'string' ? body.entitlementId.trim() : '';
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entitlementId)) return { error: 'Select a complimentary membership to revoke.' };
  if (!reason || reason.length > 500) return { error: 'Enter a reason of up to 500 characters.' };
  return { entitlementId, reason };
}

export async function revokeComplimentaryMembership(db, ctx, input) {
  let actorName = null;
  if (ctx.memberId) {
    const { data } = await db.from('member').select('first_name,last_name,email').eq('tenant_id', ctx.tenantId).eq('id', ctx.memberId).maybeSingle();
    actorName = personName(data) || data?.email || null;
  } else if (ctx.tenantUserId) {
    const { data } = await db.from('tenant_user').select('first_name,email').eq('id', ctx.tenantUserId).maybeSingle();
    actorName = data?.first_name || data?.email || null;
  }
  const { data, error } = await db.rpc('event_funnel_membership_revoke', {
    p_tenant: ctx.tenantId, p_entitlement: input.entitlementId,
    p_member: ctx.memberId || null, p_tenant_user: ctx.memberId ? null : (ctx.tenantUserId || null),
    p_actor_name: actorName, p_reason: input.reason,
  });
  if (error) {
    if (missingRelation(error)) return { status: 503, body: { error: 'Revoking is not available yet. Nothing was changed.', code: 'REVOKE_NOT_INSTALLED' } };
    if (error.code === 'P0002') return { status: 404, body: { error: 'This complimentary membership was not found. Nothing was changed.' } };
    if (['PT409', '22023'].includes(error.code)) return { status: 409, body: { error: error.message } };
    return { status: 503, body: { error: 'Unable to revoke right now. Nothing was changed.' } };
  }
  return { status: 200, body: data };
}

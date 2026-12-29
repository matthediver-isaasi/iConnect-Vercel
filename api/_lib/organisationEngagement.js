import { engagementRows, engagementBatches, inEngagementPeriod, engagementError } from './organisationEngagementSettings.js';
import { assessLifecycleLogins } from './memberLoginEvidence.js';
import { attendanceOccurrence } from './memberLifecycleAttendance.js';
import { requireCrmListAccess } from './crmListAccess.js';
import { resolvePrimaryOrganizationId } from './primaryOrganization.js';

export const engagementEnabled = member => member.login_enabled !== false;
export const engagementEligible = member => !/^deleted_.*@deleted\.local$/i.test(member.email || '')
  && !member.deleted_at && !member.anonymised_at && !member.anonymized_at && !member.is_deleted;
const norm = email => typeof email === 'string' ? email.trim().toLowerCase() : '';
const unique = values => [...new Set(values)];
const metric = (label, value) => ({ label, value });
export const unavailable = (state, message) => ({ state, message, metrics: [], rows: [] });
export function engagementCategory(rows, metrics, message) {
  return { state: rows.length ? 'available' : 'empty', rows, metrics, message };
}

export async function loadEngagementMembers(db, tenantId, organizationId) {
  const rows = await engagementRows(() => db.from('member')
    // Lifecycle flags are optional across retained schemas. Select the record
    // internally so present flags are honored without naming missing columns.
    // The endpoint projects only permitted names/counts; never returns this row.
    .select('*')
    .eq('tenant_id', tenantId).eq('organization_id', organizationId));
  return rows.filter(engagementEligible);
}

export async function loadEngagementLogins(db, tenantId, members, period, now = new Date()) {
  let logins;
  try {
    logins = await engagementBatches(members.map(m => m.id), ids => db.from('member_lifecycle_login_evidence')
      .select('id,tenant_id,member_id,occurred_at,source').eq('tenant_id', tenantId).in('member_id', ids));
  } catch (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) return unavailable('not_recorded',
      'Workspace-specific successful-login evidence is not installed. Last platform activity is not a login timestamp.');
    throw error;
  }
  const byMember = new Map();
  for (const row of logins) {
    if (!byMember.has(row.member_id)) byMember.set(row.member_id, []);
    byMember.get(row.member_id).push(row);
  }
  for (const member of members) assessLifecycleLogins(byMember.get(member.id) || [], { tenantId, memberId: member.id, now });
  const rows = logins.filter(row => inEngagementPeriod(row.occurred_at, period)).map(row => ({
    id: row.id, title: 'Recorded successful login', memberIds: [row.member_id], date: row.occurred_at, detail: 'Workspace-specific successful authentication',
  }));
  const logged = unique(rows.flatMap(row => row.memberIds)).length;
  return {
    ...engagementCategory(rows, [
      metric('Members with recorded logins', logged),
      metric('Members without recorded logins (history unknown)', members.length - logged),
      metric('Never logged in (historical coverage unknown)', null),
      metric('Recorded-login percentage of selected members', members.length ? Math.round(logged / members.length * 1000) / 10 : null),
    ], `Forward-recorded evidence only. Denominator: ${members.length} selected, currently linked members. Missing evidence does not mean never logged in. No complete historical coverage is certified.`),
    latestByMember: Object.fromEntries(members.map(member => [member.id,
      (byMember.get(member.id) || []).map(row => row.occurred_at).sort((a, b) => +new Date(a) - +new Date(b)).at(-1) || null])),
  };
}

// member_id on a booking may be the purchaser. Match the independently unique
// attendee email against the tenant's member identities, never the booker alone.
export function engagementAttendee(booking, identities, selected) {
  const candidates = identities.get(norm(booking.attendee_email)) || [];
  return candidates.length === 1 && selected.has(candidates[0]) ? candidates[0] : null;
}

export async function loadEngagementEvents(db, tenantId, members, period) {
  const selected = new Set(members.map(m => m.id));
  const identities = new Map();
  const allMembers = await engagementRows(() => db.from('member').select('id,email').eq('tenant_id', tenantId));
  for (const member of allMembers) {
    const key = norm(member.email);
    if (!key) continue;
    if (!identities.has(key)) identities.set(key, []);
    identities.get(key).push(member.id);
  }
  const rows = [];
  for (const type of ['booking', 'complex_event_booking']) {
    const complex = type === 'complex_event_booking';
    const bookings = (await engagementRows(() => db.from(type)
      .select(complex ? 'id,event_id,attendee_email,status,created_at' : 'id,event_id,attendee_email,status,created_at,checked_in_at,check_in_reversed_at')
      .eq('tenant_id', tenantId))).map(booking => ({ ...booking, attendeeId: engagementAttendee(booking, identities, selected) }))
      .filter(b => b.attendeeId && b.status === 'confirmed');
    const events = await engagementBatches(bookings.map(b => b.event_id), ids => db.from(complex ? 'complex_event' : 'event')
      .select('id,title,start_date,status').eq('tenant_id', tenantId).in('id', ids));
    const eventMap = new Map(events.filter(e => !['draft', 'cancelled', 'deleted'].includes(e.status)).map(e => [e.id, e]));
    const scoped = bookings.filter(b => eventMap.has(b.event_id) && inEngagementPeriod(eventMap.get(b.event_id).start_date, period));
    const outcomes = await engagementBatches(scoped.map(b => b.id), ids => db.from('attendance_current_outcome')
      .select('provider,attendance_target_id,booking_type,booking_id,status').eq('tenant_id', tenantId)
      .eq('booking_type', type).in('booking_id', ids), ['provider', 'attendance_target_id', 'booking_type', 'booking_id']);
    const targets = await engagementBatches(outcomes.map(o => o.attendance_target_id), ids => db.from('attendance_target')
      .select('id,event_id,tracking_enabled').eq('tenant_id', tenantId).in('id', ids));
    const targetMap = new Map(targets.filter(t => t.tracking_enabled !== false).map(t => [t.id, t]));
    const checkins = complex ? await engagementBatches(scoped.map(b => b.id), ids => db.from('complex_event_session_checkin')
      .select('id,booking_id,session_id,complex_event_id,checked_in_at,check_in_reversed_at')
      .eq('tenant_id', tenantId).in('booking_id', ids)) : [];
    const sessions = await engagementBatches(checkins.map(c => c.session_id), ids => db.from('complex_event_session')
      .select('id,complex_event_id').eq('tenant_id', tenantId).in('id', ids));
    const sessionMap = new Map(sessions.map(s => [s.id, s]));
    const outcomesByBooking = new Map(), checkinsByBooking = new Map();
    for (const outcome of outcomes) {
      if (!outcomesByBooking.has(outcome.booking_id)) outcomesByBooking.set(outcome.booking_id, []);
      outcomesByBooking.get(outcome.booking_id).push(outcome);
    }
    for (const checkin of checkins) {
      if (!checkinsByBooking.has(checkin.booking_id)) checkinsByBooking.set(checkin.booking_id, []);
      checkinsByBooking.get(checkin.booking_id).push(checkin);
    }
    const now = new Date();
    for (const booking of scoped) {
      const event = eventMap.get(booking.event_id);
      const statuses = (outcomesByBooking.get(booking.id) || []).filter(o => targetMap.get(o.attendance_target_id)?.event_id === event.id).map(o => o.status);
      const checked = complex ? (checkinsByBooking.get(booking.id) || []).some(c => c.complex_event_id === event.id
        && sessionMap.get(c.session_id)?.complex_event_id === event.id && attendanceOccurrence(c.checked_in_at, c.check_in_reversed_at, now))
        : attendanceOccurrence(booking.checked_in_at, booking.check_in_reversed_at, now);
      const attendance = checked || statuses.includes('attended') ? 'attended'
        : statuses.length && statuses.every(s => ['absent', 'below_threshold'].includes(s)) ? 'not_attended' : 'unconfirmed';
      rows.push({ id: `${type}:${booking.id}`, title: event.title, date: event.start_date,
        memberIds: [booking.attendeeId], attendance,
        detail: `Confirmed registration · ${attendance === 'attended' ? 'Confirmed attendance' : attendance === 'not_attended' ? 'Recorded non-attendance' : 'Attendance unconfirmed'}`,
        href: `/${complex ? 'ComplexEventDetail' : 'EventDetails'}?id=${encodeURIComponent(event.id)}` });
    }
  }
  return engagementCategory(rows, [
    metric('Confirmed registrations', rows.length),
    metric('Confirmed attendances', rows.filter(r => r.attendance === 'attended').length),
    metric('Distinct registering members', unique(rows.flatMap(r => r.memberIds)).length),
    metric('Distinct attending members', unique(rows.filter(r => r.attendance === 'attended').flatMap(r => r.memberIds)).length),
    metric('Attendance unconfirmed', rows.filter(r => r.attendance === 'unconfirmed').length),
    { ...metric('Members with no registrations', members.length - unique(rows.flatMap(r => r.memberIds)).length),
      memberFilter: 'none' },
  ], 'One registration / attendance per confirmed booking, including simple and complex events. Period uses event start date (UTC). Attendees are matched by unique exact workspace member email, not purchaser member_id; ambiguous or unmatched identities are excluded. Pending attendance is not absence.');
}

export async function loadEngagementGroups(db, tenantId, members, settings) {
  if (!settings.copClassificationIds.length) return unavailable('not_configured', 'Choose existing group classifications as Communities of Practice in dashboard settings. Names are never used to infer CoPs.');
  const classifications = await engagementBatches(settings.copClassificationIds, ids => db.from('member_group_classification')
    .select('id').eq('tenant_id', tenantId).in('id', ids));
  if (classifications.length !== settings.copClassificationIds.length) return unavailable('not_configured', 'A configured classification is no longer available. Review dashboard settings.');
  const groups = await engagementBatches(settings.copClassificationIds, ids => db.from('member_group')
    .select('id,name,leadership_roles,is_active').eq('tenant_id', tenantId).in('classification_id', ids));
  const groupMap = new Map(groups.filter(g => g.is_active !== false).map(g => [g.id, g]));
  const assignments = await engagementBatches(members.map(m => m.id), ids => db.from('member_group_assignment')
    .select('id,group_id,member_id,group_role,expires_at').eq('tenant_id', tenantId).in('member_id', ids));
  const now = Date.now();
  const joined = new Map();
  for (const assignment of assignments) {
    const group = groupMap.get(assignment.group_id);
    if (!group || assignment.expires_at && +new Date(assignment.expires_at) <= now) continue;
    const key = `${assignment.member_id}:${group.id}`;
    const leader = Array.isArray(group.leadership_roles) && group.leadership_roles.includes(assignment.group_role);
    const previous = joined.get(key);
    joined.set(key, { id: key, title: group.name, memberIds: [assignment.member_id], groupId: group.id,
      leadership: previous?.leadership || leader, date: null,
      detail: unique([...(previous?.roles || []), assignment.group_role].filter(Boolean)).join(', ') || 'Participant',
      roles: unique([...(previous?.roles || []), assignment.group_role].filter(Boolean)),
      href: `/MemberGroupDetail?id=${encodeURIComponent(group.id)}` });
  }
  const rows = [...joined.values()].map(r => ({ ...r, detail: `${r.leadership ? 'Leadership · ' : ''}${r.detail}` }));
  return engagementCategory(rows, [metric('CoP participants', unique(rows.flatMap(r => r.memberIds)).length),
    metric('Represented CoPs', unique(rows.map(r => r.groupId)).length),
    metric('Members in leadership', unique(rows.filter(r => r.leadership).flatMap(r => r.memberIds)).length)],
  'Current snapshot: active classified groups and unexpired assignments. Leadership uses each group’s configured leadership roles. Date filters do not reconstruct historical group membership.');
}

export function engagementArticleMembers(post, links, selected) {
  const authors = links.length ? links.map(l => l.author_id) : [post.author_id];
  return unique(authors.filter(id => selected.has(id)));
}

export async function loadEngagementContributions(db, tenantId, members, period) {
  const selected = new Set(members.map(m => m.id));
  const [primary, linked] = await Promise.all([
    engagementBatches([...selected], ids => db.from('blog_post').select('id,title,slug,author_id,status,published_date')
      .eq('tenant_id', tenantId).in('author_id', ids)),
    engagementBatches([...selected], ids => db.from('blog_post_author').select('id,blog_post_id,author_id')
      .eq('tenant_id', tenantId).in('author_id', ids)),
  ]);
  const posts = await engagementBatches(unique([...primary.map(p => p.id), ...linked.map(l => l.blog_post_id)]),
    ids => db.from('blog_post').select('id,title,slug,author_id,status,published_date').eq('tenant_id', tenantId).in('id', ids));
  // Read ALL links for candidate posts so a stale primary author is not revived
  // when an explicit author list exists but no longer contains that member.
  const links = await engagementBatches(posts.map(p => p.id), ids => db.from('blog_post_author')
    .select('id,blog_post_id,author_id').eq('tenant_id', tenantId).in('blog_post_id', ids));
  const linksByPost = new Map();
  for (const link of links) {
    if (!linksByPost.has(link.blog_post_id)) linksByPost.set(link.blog_post_id, []);
    linksByPost.get(link.blog_post_id).push(link);
  }
  const rows = posts.filter(p => p.status === 'published' && inEngagementPeriod(p.published_date, period)).flatMap(post => {
    const memberIds = engagementArticleMembers(post, linksByPost.get(post.id) || [], selected);
    return memberIds.length ? [{ id: post.id, title: post.title, date: post.published_date, memberIds,
      detail: `Published article · verified author/co-author links${post.slug ? '' : ' · No article URL recorded'}`,
      href: post.slug ? `/ArticleView?slug=${encodeURIComponent(post.slug)}` : null }] : [];
  });
  return engagementCategory(rows, [metric('Published articles', rows.length), metric('Distinct contributors', unique(rows.flatMap(r => r.memberIds)).length)],
    'One published article regardless of co-author count; dated by published_date. Legacy primary author is used only when no author-list rows exist. Job profiles and other contributions are not included: explicit member attribution has not been verified.');
}

export async function loadEngagementSpeaking(db, tenantId, members, period) {
  const speakers = await engagementBatches(members.map(m => m.id), ids => db.from('speaker')
    .select('id,member_id').eq('tenant_id', tenantId).in('member_id', ids));
  const bySpeaker = new Map(speakers.map(s => [s.id, s.member_id]));
  const rows = [], seen = new Set();
  for (const type of ['event', 'complex_event']) {
    const events = await engagementRows(() => db.from(type).select(type === 'event'
      ? 'id,title,start_date,status,speaker_ids,is_training' : 'id,title,start_date,status').eq('tenant_id', tenantId));
    const usable = events.filter(e => !['draft', 'cancelled', 'deleted'].includes(e.status) && inEngagementPeriod(e.start_date, period));
    const children = await engagementBatches(usable.map(e => e.id), ids => db.from(type === 'event' ? 'event_agenda_item' : 'complex_event_session')
      .select(type === 'event' ? 'id,event_id,speaker_ids' : 'id,complex_event_id,speaker_ids')
      .eq('tenant_id', tenantId).in(type === 'event' ? 'event_id' : 'complex_event_id', ids));
    for (const event of usable) {
      // Event-wide and agenda assignments have different grains. When agenda
      // assignments exist for a member, don't count their parent event again.
      const assignments = children.filter(c => (c.event_id || c.complex_event_id) === event.id);
      const childMembers = new Set();
      const add = (speakerIds, assignmentId, detail) => {
        for (const memberId of unique((Array.isArray(speakerIds) ? speakerIds : []).map(id => bySpeaker.get(id)).filter(Boolean))) {
          const key = `${type}:${event.id}:${assignmentId}:${memberId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          rows.push({ id: key, title: event.title, date: event.start_date, memberIds: [memberId], detail,
            href: `/${type === 'event' ? 'EventDetails' : 'ComplexEventDetail'}?id=${encodeURIComponent(event.id)}` });
        }
      };
      for (const child of assignments) {
        for (const id of child.speaker_ids || []) if (bySpeaker.has(id)) childMembers.add(bySpeaker.get(id));
        add(child.speaker_ids, child.id, 'Agenda/session speaker assignment');
      }
      // Complex events have no parent speaker_ids column: their speakers belong
      // exclusively to complex_event_session assignments.
      if (type === 'event' && !event.is_training) add((event.speaker_ids || []).filter(id => !childMembers.has(bySpeaker.get(id))), 'event', 'Event-wide speaker assignment');
    }
  }
  return engagementCategory(rows, [metric('Distinct linked speakers', unique(rows.flatMap(r => r.memberIds)).length),
    metric('Speaking engagements', rows.length)], 'Explicit speaker-to-member links only. One engagement per member and agenda/session assignment, or event-wide assignment where that member has no agenda assignment. Period uses event start date. Assignments are not proof of actual delivery; external speakers are never guessed by name or email.');
}

export async function loadEngagementRecognition(db, tenantId, members, period, organizationId) {
  const history = await engagementBatches(members.map(m => m.id), ids => db.from('speaker_award_history')
    .select('id,member_id,event_id,event_type,event_title,awarded_at,status,badge_name')
    .eq('tenant_id', tenantId).in('member_id', ids));
  const rows = history.filter(r => r.status !== 'revoked' && inEngagementPeriod(r.awarded_at, period)).map(r => ({
    id: r.id, title: r.badge_name || 'Speaker recognition', date: r.awarded_at, memberIds: [r.member_id],
    detail: `Speaker recognition (not a competition win) · ${r.event_title || 'Event'}`,
    href: `/${r.event_type === 'complex_event' ? 'ComplexEventDetail' : 'EventDetails'}?id=${encodeURIComponent(r.event_id)}`,
  }));
  const speakerCount = rows.length;
  for (const kind of ['offline', 'engagement', 'organisation']) {
    const org = kind === 'organisation';
    const table = `${kind}_award_assignment`, foreignKey = `${kind}_award_id`;
    const build = () => db.from(table).select(`id,${org ? 'organization_id' : 'member_id'},${foreignKey},assigned_date`).eq('tenant_id', tenantId);
    const assignments = org
      ? await engagementRows(() => build().eq('organization_id', organizationId))
      : await engagementBatches(members.map(m => m.id), ids => build().in('member_id', ids));
    const definitions = await engagementBatches(assignments.map(a => a[foreignKey]),
      ids => db.from(`${kind}_award`).select('id,name').eq('tenant_id', tenantId).in('id', ids));
    const byId = new Map(definitions.map(d => [d.id, d]));
    for (const assignment of assignments) {
      if (!byId.has(assignment[foreignKey]) || !inEngagementPeriod(assignment.assigned_date, period)) continue;
      rows.push({ id: `${kind}:${assignment.id}`, title: byId.get(assignment[foreignKey]).name,
        memberIds: org ? [] : [assignment.member_id], date: assignment.assigned_date,
        detail: `${org ? 'Organisation' : kind === 'engagement' ? 'Engagement' : 'Offline member'} award assignment (not a competition outcome)`,
        href: '/AwardManagement' });
    }
  }
  return engagementCategory(rows, [metric('Speaker recognition records', speakerCount),
    metric('Legacy award assignments', rows.length - speakerCount)],
    'Legacy organisation/member/engagement awards use assigned_date, not a competition outcome date. Speaker awards use awarded_at. Competition wins and shortlists are not attributed here: published projections contain display text, not verified typed recipient links and outcome dates. No unpublished decisions, judging evidence or name-based matches are read.');
}

export async function loadEngagementResources(db, tenantId, members, period) {
  const selected = new Set(members.map(member => member.id));
  // Recorded identifiers may be an email or member ID. Do not infer identity
  // from names, or attribute an ambiguous email to a selected organisation.
  const identities = new Map();
  const allMembers = await engagementRows(() => db.from('member').select('id,email').eq('tenant_id', tenantId));
  for (const member of allMembers) {
    for (const key of unique([member.id, norm(member.email)].filter(Boolean))) {
      if (!identities.has(key)) identities.set(key, new Set());
      identities.get(key).add(member.id);
    }
  }
  const views = (await engagementRows(() => {
    let query = db.from('resource_view')
      .select('id,resource_id,user_identifier,is_member,viewed_at').eq('tenant_id', tenantId).eq('is_member', true);
    // Bound the source read as well as the identity/detail projection below.
    // The exclusive next-midnight bound includes the entire final UTC day.
    if (period.start) {
      const endExclusive = new Date(+new Date(`${period.end}T00:00:00Z`) + 86400000).toISOString();
      query = query.gte('viewed_at', `${period.start}T00:00:00Z`).lt('viewed_at', endExclusive);
    }
    return query;
  }))
    .flatMap(view => {
      const candidates = [...(identities.get(norm(view.user_identifier)) || [])];
      return candidates.length === 1 && selected.has(candidates[0]) && inEngagementPeriod(view.viewed_at, period)
        ? [{ ...view, memberId: candidates[0] }] : [];
    });
  const resources = await engagementBatches(views.map(view => view.resource_id), ids => db.from('resource')
    .select('id,title').eq('tenant_id', tenantId).in('id', ids));
  const byId = new Map(resources.map(resource => [resource.id, resource]));
  const rows = views.filter(view => byId.has(view.resource_id)).map(view => ({
    id: view.id, title: byId.get(view.resource_id).title, date: view.viewed_at, memberIds: [view.memberId],
    detail: 'Recorded resource view (not a verified download)',
    href: `/Resources?resourceId=${encodeURIComponent(view.resource_id)}`,
  })).sort((a, b) => (+new Date(b.date) - +new Date(a.date)) || a.id.localeCompare(b.id));
  return engagementCategory(rows, [
    metric('Recorded resource views', rows.length),
    metric('Distinct resources viewed', unique(views.filter(view => byId.has(view.resource_id)).map(view => view.resource_id)).length),
    metric('Members with recorded views', unique(rows.flatMap(row => row.memberIds)).length),
  ], 'Recorded resource views, not downloads. The source retains one view per resource and recorded user identifier, not every repeat visit. Dates use the retained viewed_at timestamp. Only unambiguously identified, currently linked members and workspace-owned resources are included.');
}

export async function loadEngagementMeetings(db, tenantId, members, period, organizationId = null) {
  if (organizationId) {
    const primaryOrganizationId = await resolvePrimaryOrganizationId(db, tenantId);
    if (primaryOrganizationId && organizationId === primaryOrganizationId) {
      return engagementCategory([], [
        metric('Recorded meetings', 0),
        metric('Distinct participants', 0),
      ], 'Manual CRM meetings are not attributed to the workspace’s primary organisation.');
    }
  }
  const selected = new Set(members.map(member => member.id));
  let attendees;
  try {
    attendees = await engagementBatches(members.map(member => member.id), ids => db.from('crm_member_meeting_attendee')
      .select('meeting_id,member_id').eq('tenant_id', tenantId).in('member_id', ids), ['meeting_id', 'member_id']);
  } catch (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) {
      return unavailable('not_recorded', 'CRM meeting records are not installed.');
    }
    throw error;
  }
  const attendeesByMeeting = new Map();
  for (const row of attendees) {
    if (!selected.has(row.member_id)) continue;
    if (!attendeesByMeeting.has(row.meeting_id)) attendeesByMeeting.set(row.meeting_id, []);
    attendeesByMeeting.get(row.meeting_id).push(row.member_id);
  }
  let meetings;
  try {
    meetings = await engagementBatches([...attendeesByMeeting.keys()], ids => {
      let query = db.from('crm_member_meeting')
        .select('id,occurred_at,format,location,created_by_name')
        .eq('tenant_id', tenantId).in('id', ids);
      if (period.start) {
        const endExclusive = new Date(+new Date(`${period.end}T00:00:00Z`) + 86400000).toISOString();
        query = query.gte('occurred_at', `${period.start}T00:00:00Z`).lt('occurred_at', endExclusive);
      }
      return query;
    });
  } catch (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) {
      return unavailable('not_recorded', 'CRM meeting records are not installed.');
    }
    throw error;
  }
  const rows = meetings
    .filter(meeting => inEngagementPeriod(meeting.occurred_at, period))
    .flatMap(meeting => {
      const memberIds = unique(attendeesByMeeting.get(meeting.id) || []);
      if (!memberIds.length) return [];
      const detailParts = [];
      if (meeting.location) detailParts.push(meeting.location);
      if (meeting.created_by_name) detailParts.push(`Recorded by ${meeting.created_by_name}`);
      return [{
        id: meeting.id,
        title: meeting.format === 'in_person' ? 'In-person meeting' : 'Online meeting',
        date: meeting.occurred_at,
        memberIds,
        detail: detailParts.join(' · ') || 'CRM meeting record',
        href: `/members/${encodeURIComponent(memberIds[0])}?tab=communications&meeting=${encodeURIComponent(meeting.id)}`,
      }];
    });
  return engagementCategory(rows, [
    metric('Recorded meetings', rows.length),
    metric('Distinct participants', unique(rows.flatMap(row => row.memberIds)).length),
  ], 'Manual CRM meetings involving at least one selected, currently linked member. Period uses meeting date (UTC). Participants shown are selected members from this organisation.');
}

export async function loadEngagementLearning(db, tenantId, members, period) {
  const selected = new Set(members.map(member => member.id));
  let enrolments;
  let completions;
  try {
    [enrolments, completions] = await Promise.all([
      engagementBatches(members.map(member => member.id), ids => db.from('lms_enrolment')
        .select('id,course_id,member_id,status,progress_percent,enrolled_at,completed_at')
        .eq('tenant_id', tenantId).in('member_id', ids)),
      engagementBatches(members.map(member => member.id), ids => db.from('lms_course_completion')
        .select('id,enrolment_id,course_id,member_id,completed_at,cpd_points_awarded,certificate_status')
        .eq('tenant_id', tenantId).in('member_id', ids)),
    ]);
  } catch (error) {
    if (['42P01', 'PGRST205'].includes(error.code)) {
      return unavailable('not_recorded', 'Learning management records are not installed.');
    }
    throw error;
  }

  const countedEnrolments = enrolments.filter(
    e => selected.has(e.member_id) && e.status !== 'cancelled' && e.status !== 'pending_payment'
  );
  const countedCompletions = completions.filter(c => selected.has(c.member_id));

  const enrolmentsInPeriod = countedEnrolments.filter(e => inEngagementPeriod(e.enrolled_at, period));
  const completionsInPeriod = countedCompletions.filter(c => inEngagementPeriod(c.completed_at, period));

  const courseIds = unique([
    ...enrolmentsInPeriod.map(e => e.course_id),
    ...completionsInPeriod.map(c => c.course_id),
  ]);
  const courses = await engagementBatches(courseIds, ids => db.from('lms_course')
    .select('id,title').eq('tenant_id', tenantId).in('id', ids));
  const courseById = new Map(courses.map(c => [c.id, c]));

  const rows = [];
  for (const c of completionsInPeriod) {
    const course = courseById.get(c.course_id);
    if (!course) continue;
    const cpdText = c.cpd_points_awarded > 0 ? ` · ${Number(c.cpd_points_awarded)} CPD pts` : '';
    const certText = c.certificate_status === 'issued' ? ' · Certificate issued' : '';
    rows.push({
      id: `completion:${c.id}`,
      title: course.title,
      date: c.completed_at,
      memberIds: [c.member_id],
      kind: 'completion',
      detail: `Course completed${cpdText}${certText}`,
      href: `/learning/courses/${encodeURIComponent(c.course_id)}`,
    });
  }
  for (const e of enrolmentsInPeriod) {
    const course = courseById.get(e.course_id);
    if (!course) continue;
    const pct = e.status === 'completed' ? 100 : Math.round(Number(e.progress_percent || 0));
    rows.push({
      id: `enrolment:${e.id}`,
      title: course.title,
      date: e.enrolled_at,
      memberIds: [e.member_id],
      kind: 'enrolment',
      detail: `Course enrolment · ${pct}% progress (${e.status})`,
      href: `/learning/courses/${encodeURIComponent(e.course_id)}`,
    });
  }

  return engagementCategory(rows, [
    metric('Course enrolments', enrolmentsInPeriod.filter(e => courseById.has(e.course_id)).length),
    metric('Course completions', completionsInPeriod.filter(c => courseById.has(c.course_id)).length),
    metric('Distinct learners', unique(rows.flatMap(row => row.memberIds)).length),
  ], 'Recorded LMS course enrolments and completions for currently linked members. Period uses enrolment date or completion date (UTC). Cancelled and pending-payment enrolments are excluded.');
}

export async function loadOrganisationEngagementCategories({ db, context, members, settings, period, organizationId, access = requireCrmListAccess }) {
  const tenantId = context.tenantId;
  const run = async (features, load) => {
    try {
      for (const feature of features) await access(db, context, feature);
      return await load();
    } catch (error) {
      return unavailable(error.status === 403 ? 'restricted' : 'error',
        error.status === 403 ? 'Your permissions do not allow this engagement source.' : 'This category failed to load. Retry; no zero or partial total has been substituted.');
    }
  };
  const [events, groups, contributions, speaking, recognition, resources, learning, meetings] = await Promise.all([
    run(['events.event-report', 'events.event-details'], () => loadEngagementEvents(db, tenantId, members, period)),
    run(['membership.member-groups'], () => loadEngagementGroups(db, tenantId, members, settings)),
    run(['content.articles'], () => loadEngagementContributions(db, tenantId, members, period)),
    run(['events.speakers', 'events.event-details'], () => loadEngagementSpeaking(db, tenantId, members, period)),
    run(['events.speakers', 'membership.awards'], () => loadEngagementRecognition(db, tenantId, members, period, organizationId)),
    run(['content.resources'], () => loadEngagementResources(db, tenantId, members, period)),
    run(['learning.learners'], () => loadEngagementLearning(db, tenantId, members, period)),
    run(['crm.members'], () => loadEngagementMeetings(db, tenantId, members, period, organizationId)),
  ]);
  return { events, groups, contributions, speaking, recognition, resources, learning, meetings };
}

export function paginateEngagement(rows, page = 1, pageSize = 50) {
  return { rows: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize };
}

export function engagementPage(value = '1') {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > 10000) throw engagementError('Invalid page', 400);
  return Number(value);
}

/**
 * What the iConnect Aire app needs to show its conference, group and chat
 * features in a new workspace: an upcoming conference with a delegate group,
 * the workspace owner and a few sample people registered and in that group,
 * and two chats with the owner.
 */
import { createHash } from 'node:crypto';
import { planBlock } from '../../shared/industryContent.js';
import { ABSENT } from './sampleGuard.js';

const DAY = 86400000;
const HOUR = 3600000;
const ROLE = 'Member';

/** Each chat's messages: who wrote it, how many hours ago, and the text. */
const CHATS = [
  [
    ['them', 27, 'Hello! I saw you are going to the conference too. Is there a session you are looking forward to?'],
    ['owner', 26, 'Hi, yes. I want to catch the opening session and meet a few people over coffee.'],
    ['them', 3, 'Great, let us meet by the registration desk before it starts.'],
  ],
  [
    ['owner', 50, 'Welcome to the delegate group. Let me know if you have any questions before the conference.'],
    ['them', 48, 'Thank you. Will the slides be shared afterwards?'],
    ['owner', 47, 'I will check and let you know.'],
  ],
];

/**
 * The owner's member record, or null when the demonstration cannot be set up:
 * no owner, a package without conferences or groups, or a database without the
 * group link and chat tables.
 */
export async function demoConferenceOwner(db, tenantId, { plan, override = null }) {
  if (planBlock({ type: 'conference' }, plan, override) || planBlock({ type: 'member_group' }, plan, override)) return null;
  const read = async (query) => {
    const { data, error } = await query;
    if (!error) return data || [];
    if (ABSENT.has(error.code)) return null;
    throw new Error(error.message);
  };
  for (const table of ['member_group_linked_event', 'member_group_connection', 'member_group_connection_message']) {
    if (await read(db.from(table).select('id').limit(1)) === null) return null;
  }
  const owner = await read(db.from('tenant_membership').select('member_id')
    .eq('tenant_id', tenantId).eq('role', 'owner').eq('status', 'active').order('created_at').limit(1));
  if (!owner?.[0]?.member_id) return null;
  const member = await read(db.from('member').select('*').eq('tenant_id', tenantId).eq('id', owner[0].member_id).limit(1));
  return member?.[0] || null;
}

/** A small conference for content that has none coming up. */
function builtInConference({ tenantId, id, add, now, timezone }) {
  const eventId = id('complex_event', 'demo-conference');
  const day = new Date(Math.floor(now.getTime() / DAY) * DAY + 30 * DAY);
  const at = (hour) => new Date(day.getTime() + hour * HOUR).toISOString();
  const own = { owner: eventId };
  const event = add('complex_event', {
    id: eventId, tenant_id: tenantId, title: 'Annual Conference (sample)', slug: `annual-conference-${eventId.slice(0, 6)}`,
    summary: 'A sample one-day conference. Edit the details or remove it with the other sample content.',
    description: '<p>A sample one-day conference. Edit the details or remove it with the other sample content.</p>',
    event_type: 'Conference', start_date: at(9), end_date: at(17), timezone, location: 'Conference centre',
    is_online: false, is_unlimited_registration: true, status: 'published', attendance_tracking_enabled: false,
  }, { label: 'Annual Conference (sample)' });
  const track = add('complex_event_track', {
    id: id('complex_event_track', 'demo-conference'), tenant_id: tenantId, complex_event_id: eventId,
    name: 'Main programme', display_order: 0, colour: '#2563eb',
  }, { label: 'Main programme', ...own });
  add('complex_event_ticket_class', {
    id: id('complex_event_ticket_class', 'demo-conference'), tenant_id: tenantId, complex_event_id: eventId, name: 'Delegate',
    price: 0, is_free: true, visibility_mode: 'members_only', is_unlimited_tickets: true, all_tracks: true,
  }, { label: 'Delegate', ...own });
  [['Welcome and opening', 9], ['Shared challenges, practical ideas', 11], ['Networking and next steps', 14]]
    .forEach(([title, hour], order) => {
      const sessionId = id('complex_event_session', 'demo-conference', String(order));
      add('complex_event_session', {
        id: sessionId, tenant_id: tenantId, complex_event_id: eventId, complex_event_track_id: track.id, title,
        description: 'A sample session.', start_time: at(hour), end_time: at(hour + 1.5), location: 'Main hall',
        is_online: false, display_order: order, speaker_ids: [],
        auto_create_zoom: false, zoom_registration_required: false, zoom_link_mode: 'manual',
      }, { label: title, ...own });
      add('complex_event_session_track', {
        id: id('complex_event_session_track', 'demo-conference', String(order)), tenant_id: tenantId,
        complex_event_session_id: sessionId, complex_event_track_id: track.id,
      }, { label: title, ...own });
    });
  return event;
}

/**
 * Add the records. `rows` are the operations so far, so an upcoming library
 * conference and its registrations are used rather than repeated.
 */
export function addDemoConference({ rows = [], tenantId, id, add, now, timezone, owner, samples, takenGroupNames = [] }) {
  const of = (table) => rows.filter((operation) => operation.table === table).map((operation) => operation.row);
  const event = of('complex_event').filter((row) => new Date(row.end_date) > now)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))[0]
    || builtInConference({ tenantId, id, add, now, timezone });
  const own = { owner: event.id };

  const booked = new Set(of('complex_event_booking').filter((row) => row.event_id === event.id).map((row) => row.member_id));
  // Those already registered come first.
  const people = [...samples].sort((a, b) => Number(booked.has(b.id)) - Number(booked.has(a.id))).slice(0, 3);
  const ticketId = id('complex_event_ticket_class', 'demo-conference');
  const ticket = of('complex_event_ticket_class').find((row) => row.complex_event_id === event.id) || { id: ticketId, name: 'Delegate' };
  for (const member of [owner, ...people].filter((person) => !booked.has(person.id))) {
    add('complex_event_booking', {
      id: id('complex_event_booking', 'demo', member.id), tenant_id: tenantId, event_id: event.id, member_id: member.id,
      organization_id: member.organization_id || null, event_name: event.title, attendee_email: member.email,
      attendee_first_name: member.first_name, attendee_last_name: member.last_name,
      attendee_job_title: member.job_title || null, ticket_class_id: ticket.id, ticket_class_name: ticket.name,
      ticket_price: 0, total_paid: 0, payment_method: 'free', payment_status: 'free', status: 'confirmed',
      booking_reference: `SMP-${createHash('sha256').update(`${event.id}:${member.id}`).digest('hex').slice(0, 12).toUpperCase()}`,
      created_at: new Date(now.getTime() - 3 * DAY).toISOString(),
    }, { label: `${member.first_name} ${member.last_name}: ${event.title}`, ...own });
  }

  const groupId = id('member_group', 'demo-conference');
  const inGroup = { owner: groupId };
  const taken = new Set([...takenGroupNames, ...of('member_group').map((row) => row.name)].map((name) => String(name).toLowerCase()));
  const base = `${event.title.slice(0, 80)} delegates`;
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${base} (${n})`;
  add('member_group', {
    id: groupId, tenant_id: tenantId, name, description: `Meet and chat with others attending ${event.title}.`,
    is_active: true, is_public: false, allow_self_join: true, default_self_join_role: ROLE, roles: [ROLE],
  }, { label: name });
  for (const member of [owner, ...people]) {
    add('member_group_assignment', {
      id: id('member_group_assignment', 'demo', member.id), tenant_id: tenantId, group_id: groupId,
      member_id: member.id, group_role: ROLE, assignment_source: 'manual',
    }, { label: `${member.first_name} ${member.last_name}: ${name}`, ...inGroup });
  }
  // Part of the conference, so removing the conference takes its link too.
  add('member_group_linked_event', {
    id: id('member_group_linked_event', 'demo'), tenant_id: tenantId, group_id: groupId, event_type: 'complex',
    event_id: event.id, show_agenda: true, include_sponsors: true,
  }, { label: name, ...own });

  people.slice(0, CHATS.length).forEach((person, index) => {
    const connectionId = id('member_group_connection', 'demo', person.id);
    const ago = (hours) => new Date(now.getTime() - hours * HOUR).toISOString();
    const [a, b] = [owner.id, person.id].sort();
    const messages = CHATS[index];
    const [, lastHours, lastText] = messages.at(-1);
    // The first chat ends with an unread message for the owner.
    const ownerRead = ago(index === 0 ? lastHours + 1 : lastHours);
    const label = `Chat with ${person.first_name} ${person.last_name}`;
    add('member_group_connection', {
      id: connectionId, tenant_id: tenantId, group_id: groupId, member_a_id: a, member_b_id: b,
      requester_id: person.id, recipient_id: owner.id, status: 'accepted', accepted_at: ago(messages[0][1] + 1),
      created_at: ago(messages[0][1] + 2), last_message_at: ago(lastHours), last_message_preview: lastText,
      member_a_last_read_at: a === owner.id ? ownerRead : ago(lastHours),
      member_b_last_read_at: b === owner.id ? ownerRead : ago(lastHours),
    }, { label, ...inGroup });
    messages.forEach(([from, hours, content], order) => add('member_group_connection_message', {
      id: id('member_group_connection_message', 'demo', person.id, String(order)), tenant_id: tenantId,
      group_id: groupId, connection_id: connectionId, sender_member_id: from === 'owner' ? owner.id : person.id,
      content, created_at: ago(hours),
    }, { label, ...inGroup }));
  });
}

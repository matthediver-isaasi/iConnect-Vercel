// Synthetic, tenant-isolated data; no application DB or provider calls.
export const tenant = "programme-tenant", eventId = "programme-event";
export function programmeTables() {
  const tracks = [
    { id: "a", name: "Research", colour: "#234567", display_order: 2 },
    { id: "b", name: "Practice", colour: "#287048", display_order: 1 },
    { id: "duplicate", name: "Research", colour: "#a03040", display_order: 3 },
    { id: "hidden", name: "Unpurchased track", colour: "#a03040", display_order: 4 },
  ].map(t => ({ ...t, tenant_id: tenant, complex_event_id: eventId }));
  const sessions = [
    { id: "a-mon", title: "Monday Research", complex_event_track_id: "a", start_time: "2026-05-11T09:00:00Z" },
    { id: "a-tue", title: "Tuesday Research", complex_event_track_id: "a", start_time: "2026-05-12T09:00:00Z" },
    { id: "b-tue", title: "Tuesday Practice", complex_event_track_id: "b", start_time: "2026-05-12T09:00:00Z" },
    { id: "shared", title: "Shared panel", complex_event_track_id: "a", start_time: "2026-05-12T10:00:00Z" },
    { id: "junction", title: "Junction workshop", start_time: "2026-05-12T11:00:00Z" },
    { id: "general", title: "General welcome", start_time: "2026-05-12T12:00:00Z" },
    { id: "untimed", title: "Unscheduled Research", complex_event_track_id: "a", start_time: null },
    { id: "duplicate", title: "Other Research ticket", complex_event_track_id: "duplicate", start_time: "2026-05-12T10:00:00Z" },
    { id: "hidden", title: "Unpurchased session", complex_event_track_id: "hidden", start_time: "2026-05-12T10:00:00Z" },
    { id: "midnight", title: "Local Tuesday", complex_event_track_id: "a", start_time: "2026-05-11T23:30:00Z" },
  ].map(s => ({ ...s, tenant_id: tenant, complex_event_id: eventId,
    end_time: s.start_time ? new Date(Date.parse(s.start_time) + 3600000).toISOString() : null, duration_minutes: 60, location: "Forum hall" }));
  const tickets = [
    { id: "a-tue", all_tracks: false, linked_track_ids: ["a"], all_days: false, valid_days: ["2026-05-12"] },
    { id: "a", all_tracks: false, linked_track_ids: ["a"] },
    { id: "b", all_tracks: false, linked_track_ids: ["b"] },
    { id: "duplicate", all_tracks: false, linked_track_ids: ["duplicate"] },
    { id: "empty", all_tracks: false, linked_track_ids: [] },
    { id: "no-days", all_tracks: true, all_days: false, valid_days: [] },
    { id: "all-tue", all_tracks: true, all_days: false, valid_days: ["2026-05-12"] },
    { id: "all", all_tracks: true },
  ].map(t => ({ ...t, tenant_id: tenant, complex_event_id: eventId }));
  return {
    complex_event: [{ id: eventId, tenant_id: tenant, title: "Learning forum", timezone: "Europe/London",
      start_date: "2026-05-11T09:00:00Z", end_date: "2026-05-12T16:00:00Z", location: "Forum hall", status: "published" }],
    complex_event_track: tracks, complex_event_session: sessions,
    complex_event_session_track: [
      { complex_event_session_id: "shared", complex_event_track_id: "b", tenant_id: tenant },
      { complex_event_session_id: "shared", complex_event_track_id: "hidden", tenant_id: tenant },
      { complex_event_session_id: "junction", complex_event_track_id: "a", tenant_id: tenant },
    ],
    complex_event_ticket_class: tickets,
  };
}
export const booking = (ticket_class_id, id = ticket_class_id || "legacy", extra = {}) =>
  ({ id, ticket_class_id, event_id: eventId, tenant_id: tenant, member_id: "member", status: "confirmed",
    attendee_first_name: "Attendee", attendee_last_name: id, attendee_email: `${id}@example.invalid`, booking_reference: id,
    booking_group_reference: "GROUP", total_paid: "25.00", ticket_class_name: ticket_class_id || "Legacy", created_at: "2026-01-01T12:00:00Z", ...extra });

/** Minimal read-only PostgREST adapter: real filtering, projections and pages. */
export function programmeDb(tables, { fail, missingDays = false, calls = [] } = {}) {
  return { from(table) {
    let columns = "*", page, single = false;
    const filters = [], orders = [];
    const chain = {
      select(value) { columns = value; return chain; },
      eq(key, value) { filters.push(row => row[key] === value); return chain; },
      in(key, values) { filters.push(row => values.includes(row[key])); return chain; },
      or(value) {
        const [member, email] = value.split(",");
        const memberId = member.replace("member_id.eq.", "");
        const address = email.replace("attendee_email.ilike.", "").toLowerCase();
        filters.push(row => row.member_id === memberId || row.attendee_email?.toLowerCase() === address);
        return chain;
      },
      order(key, options) { orders.push([key, options?.ascending !== false]); return chain; },
      range(start, end) { page = [start, end]; return chain; },
      maybeSingle() { single = true; return chain; },
      then(resolve, reject) {
        calls.push({ table, columns, page });
        if (fail === table) return Promise.resolve({ data: null, error: { message: "Read failed", code: "XX000" } }).then(resolve, reject);
        if (missingDays && /all_days|valid_days/.test(columns)) return Promise.resolve({ data: null, error: { message: "all_days missing", code: "42703" } }).then(resolve, reject);
        let data = (tables[table] || []).filter(row => filters.every(filter => filter(row))).sort((a, b) => {
          for (const [key, ascending] of orders) {
            if (a[key] === b[key]) continue;
            return (a[key] > b[key] ? 1 : -1) * (ascending ? 1 : -1);
          }
          return 0;
        });
        if (page) data = data.slice(page[0], page[1] + 1);
        if (columns !== "*") data = data.map(row => Object.fromEntries(columns.split(",").map(c => c.trim()).filter(c => c in row).map(c => [c, row[c]])));
        if (single) data = data[0] || null;
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return chain;
  } };
}

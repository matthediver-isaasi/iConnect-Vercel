import { registrationIdentityMatches } from '../../shared/eventRegistrationSearch.mjs';

// Interest records never enter booking, attendance, allocation or revenue paths.
// Deliberately omit registration credentials and guest removal tokens.
export async function readWaitingListReport(db, tenantId, targets, filters, readIds) {
  const entries = [];
  for (const [kind, ids] of [['simple', targets.simple], ['complex', targets.complex]]) {
    const result = await readIds(ids, chunk => {
      let query = db.from('event_waiting_entry')
        .select('id,event_id,event_kind,first_name,last_name,email,ticket_name,advertised_price,currency,created_at,attendee_details,event_title,event_start_date,event_end_date,status')
        .eq('tenant_id', tenantId).eq('status', 'active').eq('event_kind', kind)
        .in('event_id', chunk).order('created_at', { ascending: false }).order('id');
      if (filters.dateFrom) query = query.gte('created_at', `${filters.dateFrom}T00:00:00.000Z`);
      if (filters.dateTo) {
        const end = new Date(`${filters.dateTo}T00:00:00.000Z`);
        end.setUTCDate(end.getUTCDate() + 1);
        query = query.lt('created_at', end.toISOString());
      }
      return query;
    });
    if (result.error) throw result.error;
    entries.push(...(result.data || []).filter(row =>
      registrationIdentityMatches(row, filters.name, filters.email)));
  }
  return entries.sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));
}

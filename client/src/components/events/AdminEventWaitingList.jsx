import { SampleMark } from "@/components/common/useSampleRecords";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { waitingListPrice, waitingListDate } from "@/pages/WaitingList";

export default function AdminEventWaitingList({ entries = [], generated, isLoading, error, onRetry }) {
  return <Card className="mt-6 border-slate-200" data-testid="admin-event-waiting-list">
    <CardHeader><CardTitle>Waiting list expressions of interest</CardTitle><p className="text-sm text-slate-600">Separate from confirmed attendees, capacity and revenue. Advertised prices are not payments.</p></CardHeader>
    <CardContent>{!generated ? <p className="text-sm text-slate-500">Generate the report to search waiting lists by event, name or email.</p>
      : isLoading ? <div className="h-24 bg-slate-100 animate-pulse rounded" aria-label="Loading waiting entries" />
      : error ? <div role="alert" className="space-y-3"><p>{error.message}</p><Button variant="outline" onClick={onRetry}>Retry waiting list</Button></div>
      : !entries.length ? <p className="text-sm text-slate-500">No active waiting list entries match your filters.</p>
      : <div className="overflow-x-auto"><p className="text-sm text-slate-600 mb-3">{entries.length} active expressions of interest</p><table className="w-full text-sm text-left"><thead><tr className="border-b">{['Event', 'Attendee', 'Email', 'Ticket', 'Advertised price', 'Added', 'Selected sessions'].map(label => <th key={label} className="py-3 pr-4">{label}</th>)}</tr></thead><tbody>{entries.map(entry => <tr key={entry.id} className="border-b"><td className="py-3 pr-4">{entry.event_title}<SampleMark id={entry.event_id} /></td><td className="py-3 pr-4">{entry.first_name} {entry.last_name}<SampleMark id={entry.member_id} /></td><td className="pr-4">{entry.email}</td><td className="pr-4">{entry.ticket_name}</td><td className="pr-4">{waitingListPrice(entry)}</td><td className="pr-4">{waitingListDate(entry.created_at)}</td><td>{(entry.attendee_details?.sessions || []).map(session => session.title).join(', ') || '—'}</td></tr>)}</tbody></table></div>}
    </CardContent>
  </Card>;
}

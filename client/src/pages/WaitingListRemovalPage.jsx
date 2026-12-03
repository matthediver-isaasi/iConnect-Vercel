import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, CheckCircle2, AlertCircle } from "lucide-react";

const MESSAGES = {
  withdrawn: { title: "You're no longer on this waiting list", body: "This entry has already been removed. No further action is needed." },
  expired: { title: "This link has expired", body: "This removal link is no longer valid. Please contact the event organiser if you still want to be removed." },
  invalid: { title: "This link isn't valid", body: "We couldn't find a waiting list entry for this link. Check you've used the full link from your confirmation email." },
};

function formatDate(value) {
  if (!value) return 'Date to be confirmed';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Date to be confirmed'
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

async function removalRequest(token, action) {
  const response = await fetch('/api/public/event-waiting-list-removal', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'omit',
    body: JSON.stringify({ token, action }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

export default function WaitingListRemovalPage() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await removalRequest(token, 'view')); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [token]);
  useEffect(() => { load(); }, [load]);

  async function withdraw() {
    if (submitting) return;
    setSubmitting(true); setError('');
    try { setData(await removalRequest(token, 'withdraw')); }
    catch (err) { setError(err.message); }
    finally { setSubmitting(false); }
  }

  const entry = data?.entry;
  let body;
  if (loading) body = <div className="flex justify-center py-8" role="status" aria-label="Loading"><Loader2 className="w-6 h-6 animate-spin text-slate-500" /></div>;
  else if (!data) body = <div role="alert" className="space-y-3"><p className="text-sm text-red-700">{error}</p><Button variant="outline" onClick={load}>Try again</Button></div>;
  else if (data.removed) body = <div role="status" className="space-y-2" data-testid="text-waiting-removed">
    <CheckCircle2 className="w-8 h-8 text-green-600" />
    <p className="font-semibold">You've been removed from the waiting list.</p>
    {entry?.event_title && <p className="text-sm text-slate-600">You won't receive further waiting list updates for {entry.event_title}.</p>}
  </div>;
  else if (data.state !== 'active') body = <div className="space-y-2" data-testid={`text-waiting-${data.state}`}>
    <AlertCircle className="w-8 h-8 text-slate-500" />
    <p className="font-semibold">{(MESSAGES[data.state] || MESSAGES.invalid).title}</p>
    <p className="text-sm text-slate-600">{(MESSAGES[data.state] || MESSAGES.invalid).body}</p>
  </div>;
  else body = <div className="space-y-4">
    <dl className="text-sm space-y-2">
      <div><dt className="text-slate-500">Event</dt><dd className="font-medium">{entry?.event_title}</dd></div>
      <div><dt className="text-slate-500">Ticket</dt><dd className="font-medium">{entry?.ticket_name}</dd></div>
      <div><dt className="text-slate-500">Date</dt><dd className="font-medium">{formatDate(entry?.event_start_date)}</dd></div>
    </dl>
    <p className="text-sm text-slate-600">Removing yourself means you'll no longer receive waiting list updates for this event. This can't be undone, but you can join again from the event page.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <Button className="w-full" onClick={withdraw} disabled={submitting} data-testid="button-remove-waiting-entry">
      {submitting ? 'Removing…' : 'Remove me from the waiting list'}
    </Button>
  </div>;

  return <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
    <Card className="w-full max-w-md">
      <CardHeader><CardTitle>Waiting list</CardTitle></CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  </div>;
}

import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { CalendarDays, Clock3, MapPin, Plus, RefreshCw, Users, X, FolderPlus, ExternalLink, AlertCircle } from "lucide-react";
import { useDateFormat } from "@/hooks/useDateFormat";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { publishCreatedProjectCard } from "@/lib/projectBoardCache";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useSearchParams } from "react-router-dom";

const endpoint = "/api/crm/member-meetings";
const uid = () => globalThis.crypto.randomUUID();
const initialDraft = () => ({
  requestId: uid(),
  format: "online",
  location: "",
  localTime: "",
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  notes: "",
  actions: [""],
  attendees: [],
});

async function request(url, tenantId, options = {}) {
  const response = await fetch(url, {
    credentials: "include",
    ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), "X-Tenant-Id": tenantId, ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || "The request could not be completed."), { status: response.status });
  return data;
}

function displayMeetingDate(meeting, formatDate) {
  const instant = meeting.occurred_at ? new Date(meeting.occurred_at) : null;
  const timezone = meeting.timezone || "UTC";
  if (!instant || Number.isNaN(instant.getTime())) return meeting.local_time ? `${meeting.local_time} (${timezone})` : "Date not available";
  const wallDate = String(meeting.local_time || "").slice(0, 10);
  const [year, month, day] = wallDate.split("-").map(Number);
  const dateOnly = year && month && day ? new Date(year, month - 1, day, 12) : instant;
  let datePart = formatDate ? formatDate(dateOnly) : format(dateOnly, "PPP");
  try {
    const timePart = new Intl.DateTimeFormat(undefined, { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(instant);
    datePart = `${datePart} · ${timePart}`;
  } catch { /* retain the user's preferred date format */ }
  return `${datePart} (${timezone})`;
}

function recordedTimestamp(value, formatDate) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return "Unknown time";
  return `${formatDate(date)} ${format(date, "HH:mm")} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
}

function MeetingComposer({ memberId, tenantId, memberName, onSaved }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(initialDraft);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [frozenPayload, setFrozenPayload] = useState(null);
  const submitGuard = useRef(false);
  const context = `${tenantId || ""}:${memberId || ""}`;
  const contextRef = useRef(context);
  useEffect(() => {
    if (contextRef.current !== context) {
      contextRef.current = context;
      setDraft(initialDraft());
      setFrozenPayload(null);
      setSearch("");
      setError("");
      setDialogOpen(false);
    }
  }, [context]);
  const attendeeQuery = useQuery({
    queryKey: ["member-meeting-attendee-search", tenantId, memberId, search.trim()],
    enabled: !!tenantId && !!memberId && search.trim().length >= 2,
    queryFn: ({ signal }) => request(`${endpoint}?view=members&memberId=${encodeURIComponent(memberId)}&search=${encodeURIComponent(search.trim())}`, tenantId, { signal }),
  });
  const saveMeeting = useMutation({
    mutationFn: (payload) => request(endpoint, tenantId, { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: async (result) => {
      const attendees = [...new Set([memberId, ...(result.attendeeIds || draft.attendees.map((a) => a.id))])];
      await Promise.all([
        ...attendees.map((id) =>
          queryClient.invalidateQueries({ queryKey: ["member-meetings", tenantId, id] })
        ),
        queryClient.invalidateQueries({ queryKey: ["organisation-engagement", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["organisation-engagement-category", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["engagement-report"] }),
      ]);
      setDraft(initialDraft());
      setFrozenPayload(null);
      setSearch("");
      setError("");
      setDialogOpen(false);
      onSaved?.();
    },
    onError: (failure) => {
      // A validation rejection cannot have committed. Network/server failures
      // may have committed, so only an exact retry is safe in those cases.
      if (failure.status === 400) setFrozenPayload(null);
      setError(failure.message || "Meeting could not be saved. Your draft is locked for a safe retry.");
    },
    onSettled: () => { submitGuard.current = false; },
  });
  const update = (patch) => { if (!frozenPayload && !saveMeeting.isPending) setDraft((current) => ({ ...current, ...patch })); };
  const addAction = () => draft.actions.length < 30 && update({ actions: [...draft.actions, ""] });
  const setAction = (index, value) => update({ actions: draft.actions.map((item, i) => i === index ? value : item) });
  const toggleAttendee = (person) => {
    const exists = draft.attendees.some((item) => item.id === person.id);
    if (!exists && draft.attendees.length >= 49) return;
    update({ attendees: exists ? draft.attendees.filter((item) => item.id !== person.id) : [...draft.attendees, person] });
  };
  const submit = (event) => {
    event.preventDefault();
    if (submitGuard.current || saveMeeting.isPending || frozenPayload) return;
    submitGuard.current = true;
    setError("");
    const actions = draft.actions.map((item) => item.trim()).filter(Boolean);
    if (!draft.localTime || !draft.notes.trim() || draft.notes.length > 20000 || actions.some((item) => item.length > 2000)) {
      submitGuard.current = false;
      setError("Add a date and time, and notes. Notes are limited to 20,000 characters; each action is limited to 2,000.");
      return;
    }
    if (draft.format === "in_person" && !draft.location.trim()) {
      submitGuard.current = false;
      setError("Enter a location for an in-person meeting.");
      return;
    }
    const payload = {
      requestId: draft.requestId,
      memberId,
      attendeeIds: [memberId, ...draft.attendees.map((item) => item.id)],
      format: draft.format,
      location: draft.format === "in_person" ? draft.location.trim() : "",
      localTime: draft.localTime,
      timezone: draft.timezone,
      notes: draft.notes,
      actions,
    };
    setFrozenPayload(payload);
    saveMeeting.mutate(payload);
  };
  const retrySave = () => {
    if (submitGuard.current || saveMeeting.isPending || !frozenPayload) return;
    submitGuard.current = true;
    saveMeeting.mutate(frozenPayload);
  };
  const suggestions = (attendeeQuery.data?.members || []).filter((p) => p.id !== memberId && !draft.attendees.some((a) => a.id === p.id));
  return (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogTrigger asChild><Button type="button" data-testid="meeting-open-composer"><Plus className="mr-2 h-4 w-4" />Record meeting</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" data-testid="meeting-composer">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalendarDays className="h-5 w-5" />Record a meeting</DialogTitle>
          <DialogDescription>Staff-only CRM record; saving does not email or notify members. The current member is included. Add other members who attended. You are recorded as the creator, not automatically as an attendee.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          <fieldset disabled={saveMeeting.isPending || !!frozenPayload} className="space-y-5 disabled:opacity-80">
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2" data-testid="meeting-fixed-attendee">
            <Users className="h-4 w-4 text-muted-foreground" /><span className="text-sm font-medium">{memberName || "Current member"}</span><Badge variant="secondary">Member</Badge>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="meeting-format">Format</Label>
              <select id="meeting-format" data-testid="meeting-format" value={draft.format} onChange={(e) => update({ format: e.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm">
                <option value="online">Online</option><option value="in_person">In person</option>
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="meeting-time">Date and local time</Label>
              <Input id="meeting-time" data-testid="meeting-local-time" type="datetime-local" value={draft.localTime} required onChange={(e) => update({ localTime: e.target.value })} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="meeting-timezone">Timezone (IANA)</Label>
            <Input id="meeting-timezone" data-testid="meeting-timezone" value={draft.timezone} required onChange={(e) => update({ timezone: e.target.value })} placeholder="Europe/London" />
            <p className="text-xs text-muted-foreground">The entered wall time will be recorded in this timezone.</p>
          </div>
          {draft.format === "in_person" && <div className="space-y-2">
            <Label htmlFor="meeting-location">Location</Label>
            <Input id="meeting-location" data-testid="meeting-location" value={draft.location} required maxLength={500} onChange={(e) => update({ location: e.target.value })} />
          </div>}
          <div className="space-y-2">
            <Label htmlFor="meeting-notes">Meeting notes <span className="text-muted-foreground font-normal">(required, up to 20,000 characters)</span></Label>
            <Textarea id="meeting-notes" data-testid="meeting-notes" value={draft.notes} required maxLength={20000} rows={5} onChange={(e) => update({ notes: e.target.value })} />
            <div className="text-right text-xs text-muted-foreground">{draft.notes.length.toLocaleString()} / 20,000</div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="meeting-attendee-search">Other attendees <span className="font-normal text-muted-foreground">(optional, up to 49 additional)</span></Label>
            <Input id="meeting-attendee-search" data-testid="meeting-attendee-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search members by name" autoComplete="off" />
            {search.trim().length >= 2 && <div className="max-h-36 overflow-auto rounded-md border p-1" role="listbox" aria-label="Matching attendees">
              {attendeeQuery.isFetching ? <p className="p-2 text-sm text-muted-foreground">Searching…</p> : attendeeQuery.error ? <p className="p-2 text-sm text-destructive">{attendeeQuery.error.message}</p> : suggestions.length ? suggestions.map((person) => <button type="button" role="option" aria-selected="false" key={person.id} onClick={() => toggleAttendee(person)} className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted" data-testid={`meeting-attendee-option-${person.id}`}>{person.name}</button>) : <p className="p-2 text-sm text-muted-foreground">No matching members.</p>}
            </div>}
            {draft.attendees.length > 0 && <div className="flex flex-wrap gap-2">{draft.attendees.map((person) => <Badge variant="secondary" key={person.id} className="gap-1">{person.name}<button type="button" onClick={() => toggleAttendee(person)} aria-label={`Remove ${person.name}`} data-testid={`meeting-attendee-remove-${person.id}`}><X className="h-3 w-3" /></button></Badge>)}</div>}
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2"><Label>Optional follow-up actions</Label><Button type="button" size="sm" variant="outline" onClick={addAction} disabled={draft.actions.length >= 30} data-testid="meeting-add-action"><Plus className="mr-1 h-4 w-4" />Add action</Button></div>
            <p className="text-xs text-muted-foreground">Actions are recorded with the meeting. You can optionally create a Projects task after saving.</p>
            {draft.actions.map((action, index) => <div key={index} className="flex gap-2"><Input aria-label={`Follow-up action ${index + 1}`} data-testid={`meeting-action-${index}`} value={action} maxLength={2000} onChange={(e) => setAction(index, e.target.value)} placeholder="Describe a follow-up" /><Button type="button" variant="ghost" size="icon" aria-label={`Remove action ${index + 1}`} disabled={draft.actions.length === 1} onClick={() => update({ actions: draft.actions.filter((_, i) => i !== index) })}><X className="h-4 w-4" /></Button></div>)}
          </div>
          </fieldset>
          {error && <p role="alert" data-testid="meeting-save-error" className="flex gap-2 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>}
          {frozenPayload ? <div className="flex flex-wrap gap-2"><Button type="button" disabled={saveMeeting.isPending} onClick={retrySave} data-testid="meeting-retry-save">{saveMeeting.isPending ? "Retrying…" : "Retry exact save"}</Button><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Close and keep draft</Button></div> : <div className="flex flex-wrap gap-2"><Button type="submit" disabled={saveMeeting.isPending} data-testid="meeting-save">{saveMeeting.isPending ? "Saving meeting…" : "Save meeting"}</Button><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button></div>}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProjectTaskAction({ memberId, tenantId, action, queryClient }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("existing");
  const [boardId, setBoardId] = useState("");
  const [listId, setListId] = useState("");
  const [newBoardName, setNewBoardName] = useState("");
  const [newListName, setNewListName] = useState("");
  const [error, setError] = useState("");
  const conversionGuard = useRef(false);
  const boardsQuery = useInfiniteQuery({
    queryKey: ["member-meeting-project-boards", tenantId, memberId],
    enabled: open && !!tenantId,
    initialPageParam: "",
    queryFn: ({ signal, pageParam }) => request(`${endpoint}?view=projects&memberId=${encodeURIComponent(memberId)}&page=${encodeURIComponent(pageParam || "")}`, tenantId, { signal }),
    getNextPageParam: (lastPage) => lastPage.nextPage || undefined,
  });
  const projectBoards = boardsQuery.data?.pages.flatMap((page) => page.boards || []) || [];
  const selectedBoard = projectBoards.find((board) => board.id === boardId);
  const convert = useMutation({
    mutationFn: (payload) => request(`${endpoint}?view=convert`, tenantId, { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: async (result) => {
      setError("");
      setOpen(false);
      if (result.card?.id && result.boardId) await publishCreatedProjectCard(queryClient, result.boardId, result.card);
      queryClient.setQueriesData({ queryKey: ["member-meetings", tenantId, memberId] }, (old) => {
        if (!old?.pages) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            meetings: (page.meetings || []).map((meeting) => ({
              ...meeting,
              actions: (meeting.actions || []).map((item) => item.id === action.id
                ? { ...item, task_created: true, task_available: !!result.taskUrl, task_url: result.taskUrl || null, card_id: result.card?.id || null, board_id: result.boardId }
                : item),
            })),
          })),
        };
      });
      void queryClient.invalidateQueries({ queryKey: ["member-meetings", tenantId] });
      void queryClient.invalidateQueries({ queryKey: ["project-board"] });
    },
    onError: (failure) => setError(failure.message || "Could not create the task. Try again."),
    onSettled: () => { conversionGuard.current = false; },
  });
  const createTask = () => {
    if (conversionGuard.current || convert.isPending) return;
    conversionGuard.current = true;
    setError("");
    const payload = mode === "new"
      ? { memberId, actionId: action.id, newBoardName: newBoardName.trim(), newListName: newListName.trim() }
      : { memberId, actionId: action.id, boardId, listId };
    convert.mutate(payload);
  };
  if (action.task_created) {
    return action.task_available && action.task_url
      ? <a className="inline-flex items-center gap-1 text-sm underline underline-offset-2" href={action.task_url} target="_blank" rel="noreferrer" data-testid={`meeting-action-link-${action.id}`}>Open project task <ExternalLink className="h-3 w-3" /></a>
      : <span className="text-xs text-muted-foreground" data-testid={`meeting-action-unavailable-${action.id}`}>Project task unavailable</span>;
  }
  return <div className="mt-2">
    {!open ? <Button type="button" variant="outline" size="sm" onClick={() => { setOpen(true); setError(""); }} data-testid={`meeting-create-task-${action.id}`}><FolderPlus className="mr-2 h-4 w-4" />Create project task</Button> : <div className="space-y-3 rounded-md border bg-muted/20 p-3">
      {boardsQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading Projects…</p> : boardsQuery.error ? <div className="space-y-2 text-sm"><p className="text-destructive">{boardsQuery.error.message}</p><Button type="button" size="sm" variant="outline" onClick={() => boardsQuery.refetch()}>Retry</Button></div> : <>
        <div className="flex gap-2"><Button type="button" size="sm" variant={mode === "existing" ? "default" : "outline"} onClick={() => setMode("existing")}>Existing board</Button><Button type="button" size="sm" variant={mode === "new" ? "default" : "outline"} disabled={!boardsQuery.data?.pages?.[0]?.canCreateBoard} onClick={() => setMode("new")}>New board</Button></div>
        {mode === "existing" ? <div className="grid gap-2 sm:grid-cols-2">
          <select aria-label="Project board" data-testid={`meeting-project-board-${action.id}`} value={boardId} onChange={(e) => { setBoardId(e.target.value); setListId(""); }} className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="">Choose a board</option>{projectBoards.map((board) => <option key={board.id} value={board.id}>{board.name}</option>)}</select>
          <select aria-label="Project list" data-testid={`meeting-project-list-${action.id}`} value={listId} onChange={(e) => setListId(e.target.value)} disabled={!selectedBoard} className="h-10 rounded-md border border-input bg-background px-3 text-sm"><option value="">Choose a list</option>{(selectedBoard?.lists || []).map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}</select>
        </div> : <div className="grid gap-2 sm:grid-cols-2"><Input aria-label="New board name" data-testid={`meeting-new-board-${action.id}`} value={newBoardName} onChange={(e) => setNewBoardName(e.target.value)} placeholder="Board name" maxLength={120} /><Input aria-label="New list name" data-testid={`meeting-new-list-${action.id}`} value={newListName} onChange={(e) => setNewListName(e.target.value)} placeholder="List name" maxLength={120} /></div>}
        {mode === "existing" && boardsQuery.hasNextPage && <Button type="button" variant="link" size="sm" disabled={boardsQuery.isFetchingNextPage} onClick={() => boardsQuery.fetchNextPage()}>{boardsQuery.isFetchingNextPage ? "Loading boards…" : "Load more boards"}</Button>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex gap-2"><Button type="button" size="sm" disabled={convert.isPending || (mode === "existing" ? !boardId || !listId : !newBoardName.trim() || !newListName.trim())} onClick={createTask} data-testid={`meeting-confirm-task-${action.id}`}>{convert.isPending ? "Creating…" : "Create task"}</Button><Button type="button" size="sm" variant="ghost" disabled={convert.isPending} onClick={() => setOpen(false)}>Cancel</Button></div>
      </>}
    </div>}
  </div>;
}

export default function MemberMeetings({ memberId, tenantId, memberName }) {
  const queryClient = useQueryClient();
  const { formatDate } = useDateFormat();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedMeeting = searchParams.get("meeting") || "";
  const query = useInfiniteQuery({
    queryKey: ["member-meetings", tenantId, memberId, selectedMeeting],
    enabled: !!tenantId && !!memberId,
    initialPageParam: "",
    queryFn: ({ signal, pageParam }) => request(`${endpoint}?memberId=${encodeURIComponent(memberId)}${selectedMeeting ? `&meetingId=${encodeURIComponent(selectedMeeting)}` : ""}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`, tenantId, { signal }),
    getNextPageParam: (lastPage) => lastPage.nextCursor || undefined,
  });
  const meetings = useMemo(() => query.data?.pages.flatMap((page) => page.meetings || []) || [], [query.data]);
  const primaryOrganizationExcluded = Boolean(query.data?.pages?.[0]?.primaryOrganizationExcluded);
  useEffect(() => {
    if (selectedMeeting && query.isSuccess) document.getElementById(`meeting-${selectedMeeting}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedMeeting, query.isSuccess]);
  const onSaved = () => { queryClient.invalidateQueries({ queryKey: ["member-meetings", tenantId, memberId] }); };
  return <div className="space-y-6" data-testid="member-meetings">
    <MeetingComposer memberId={memberId} tenantId={tenantId} memberName={memberName} onSaved={onSaved} />
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Clock3 className="h-5 w-5" />Meeting history</CardTitle><CardDescription>Manually recorded conversations with {memberName || "this member"}.</CardDescription></CardHeader>
      <CardContent>
        {selectedMeeting && <div className="mb-4 flex items-center gap-3 text-sm"><span>Showing the linked meeting.</span><Button variant="link" size="sm" onClick={() => { const next = new URLSearchParams(searchParams); next.delete("meeting"); setSearchParams(next); }}>Show all meetings</Button></div>}
        {query.isLoading ? <div className="space-y-3" data-testid="meeting-history-loading"><div className="h-5 w-1/3 animate-pulse rounded bg-muted" /><div className="h-24 animate-pulse rounded bg-muted" /><div className="h-24 animate-pulse rounded bg-muted" /></div>
          : query.error ? <div className="flex flex-col items-center gap-3 py-8 text-center" data-testid="meeting-history-error"><AlertCircle className="h-8 w-8 text-muted-foreground" /><p className="font-medium">Unable to load meeting history</p><p className="text-sm text-muted-foreground">{query.error.message}</p><Button variant="outline" onClick={() => query.refetch()} data-testid="meeting-history-retry"><RefreshCw className="mr-2 h-4 w-4" />Try again</Button></div>
          : meetings.length === 0 ? (
            primaryOrganizationExcluded ? (
              <div className="rounded-md border border-dashed py-10 px-4 text-center" data-testid="meeting-history-primary-org-excluded">
                <CalendarDays className="mx-auto mb-3 h-8 w-8 text-muted-foreground/60" />
                <p className="font-medium">Meeting history is not shown for primary organisation members</p>
                <p className="mt-1 text-sm text-muted-foreground">Meetings involving this person still list them as an attendee and appear on the records of participating members from other organisations.</p>
              </div>
            ) : (
              <div className="rounded-md border border-dashed py-10 text-center" data-testid="meeting-history-empty"><CalendarDays className="mx-auto mb-3 h-8 w-8 text-muted-foreground/60" /><p className="font-medium">No meetings recorded</p><p className="mt-1 text-sm text-muted-foreground">A useful record starts with the date, attendees and a clear note.</p></div>
            )
          )
          : <div className="space-y-3" data-testid="meeting-history-list">{meetings.map((meeting) => <article key={meeting.id} id={`meeting-${meeting.id}`} className="rounded-md border p-4" data-testid={`meeting-item-${meeting.id}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{displayMeetingDate(meeting, formatDate)}</h3>
                  <Badge variant="outline">{meeting.format === "in_person" ? "In person" : "Online"}</Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  {meeting.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{meeting.location}</span>}
                  <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" />{meeting.attendees?.length ? meeting.attendees.map((a) => a.name).join(", ") : "No attendees listed"}</span>
                  <span data-testid={`meeting-recorder-${meeting.id}`}>Recorded by {meeting.created_by_name || "Unknown recorder"} · {recordedTimestamp(meeting.created_at, formatDate)}</span>
                </div>
              </div>
            </div>
            <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed" data-testid={`meeting-notes-${meeting.id}`}>{meeting.notes}</p>
            {meeting.actions?.length > 0 && <div className="mt-4 border-t pt-3"><h4 className="mb-2 text-sm font-medium">Follow-up actions</h4><ul className="space-y-3">{meeting.actions.map((action) => <li key={action.id} className="border-l-2 pl-3" data-testid={`meeting-action-item-${action.id}`}><p className="whitespace-pre-wrap text-sm">{action.text}</p><ProjectTaskAction memberId={memberId} tenantId={tenantId} action={action} queryClient={queryClient} /></li>)}</ul></div>}
          </article>)}</div>}
        {!query.error && query.hasNextPage && <div className="mt-4 text-center"><Button type="button" variant="outline" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()} data-testid="meeting-history-load-more">{query.isFetchingNextPage ? "Loading…" : "Load more meetings"}</Button></div>}
      </CardContent>
    </Card>
  </div>;
}

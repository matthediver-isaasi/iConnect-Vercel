import SampleBadge from "@/components/common/SampleBadge";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Link2,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";

function eventKey(eventType, eventId) {
  return `${eventType}:${eventId}`;
}

function formatShortDate(raw) {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export default function MemberGroupLinkedEventsSelector({
  availableEvents = [],
  linkedEvents = [],
  onLinkedEventsChange,
  autoMembershipFilterGroups = [],
  loading = false,
  loadFailed = false,
}) {
  const [search, setSearch] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);

  const eventMap = useMemo(() => {
    const m = new Map();
    for (const ev of availableEvents || []) {
      const type = ev.event_type || ev.eventType || "standard";
      const id = ev.event_id || ev.id;
      if (!id) continue;
      m.set(eventKey(type, id), {
        eventType: type,
        eventId: id,
        title: ev.title || "Untitled event",
        startDate: ev.start_date || ev.startDate || null,
        status: ev.status || null,
        is_sample: ev.is_sample,
      });
    }
    return m;
  }, [availableEvents]);

  const linkedKeySet = useMemo(
    () => new Set((linkedEvents || []).map((item) => eventKey(item.eventType, item.eventId))),
    [linkedEvents],
  );

  // Extract any events referenced in Automatic Membership event_registration rules
  // that are not yet linked so portal admins can link them in one click.
  const autoRuleSuggestions = useMemo(() => {
    const out = [];
    const seen = new Set();
    for (const fg of autoMembershipFilterGroups || []) {
      for (const cond of fg?.conditions || []) {
        if (cond?.entity_scope !== "event_registration" || !Array.isArray(cond.value)) continue;
        for (const ref of cond.value) {
          if (!ref?.event_type || !ref?.event_id) continue;
          const k = eventKey(ref.event_type, ref.event_id);
          if (linkedKeySet.has(k) || seen.has(k)) continue;
          seen.add(k);
          const meta = eventMap.get(k);
          if (meta) out.push(meta);
        }
      }
    }
    return out;
  }, [autoMembershipFilterGroups, linkedKeySet, eventMap]);

  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = [];
    for (const [k, meta] of eventMap.entries()) {
      if (linkedKeySet.has(k)) continue;
      if (q && !meta.title.toLowerCase().includes(q)) continue;
      list.push(meta);
    }
    return list.slice(0, 40);
  }, [eventMap, linkedKeySet, search]);

  const addLink = (meta) => {
    const k = eventKey(meta.eventType, meta.eventId);
    if (linkedKeySet.has(k)) return;
    onLinkedEventsChange([
      ...(linkedEvents || []),
      {
        eventType: meta.eventType,
        eventId: meta.eventId,
        title: meta.title,
        startDate: meta.startDate,
        showAgenda: true,
        includeSponsors: true,
      },
    ]);
  };

  const removeLink = (idx) => {
    onLinkedEventsChange((linkedEvents || []).filter((_, i) => i !== idx));
  };

  const moveLink = (idx, dir) => {
    const target = idx + dir;
    if (target < 0 || target >= (linkedEvents || []).length) return;
    const next = [...linkedEvents];
    [next[idx], next[target]] = [next[target], next[idx]];
    onLinkedEventsChange(next);
  };

  const updateToggle = (idx, field, value) => {
    const next = (linkedEvents || []).map((item, i) => (
      i === idx ? { ...item, [field]: value } : item
    ));
    onLinkedEventsChange(next);
  };

  return (
    <div className="space-y-3" data-testid="section-linked-events">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Label className="text-sm font-medium text-slate-900 flex items-center gap-1.5">
            <Link2 className="w-4 h-4 text-blue-600" />
            Linked Events (Agenda &amp; Sponsors)
          </Label>
          <p className="text-xs text-slate-500 mt-0.5">
            Link existing workspace events to display their full agenda and merge their sponsors into this group.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading || loadFailed}
          onClick={() => setPickerOpen((v) => !v)}
          data-testid="button-toggle-linked-event-picker"
        >
          <Plus className="w-3.5 h-3.5 mr-1" />
          Link event
        </Button>
      </div>

      {loadFailed && (
        <p className="text-xs text-red-600" data-testid="text-linked-events-error">
          Could not load linked events. Refresh before saving to avoid overwriting existing links.
        </p>
      )}

      {autoRuleSuggestions.length > 0 && !loading && !loadFailed && (
        <div
          className="rounded-md border border-blue-100 bg-blue-50/60 p-3 space-y-2"
          data-testid="banner-auto-membership-event-suggestions"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-blue-800">
            <Sparkles className="w-3.5 h-3.5" />
            Events from Automatic Membership rules
          </div>
          <div className="flex flex-wrap gap-2">
            {autoRuleSuggestions.map((meta) => (
              <Button
                key={eventKey(meta.eventType, meta.eventId)}
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs bg-white"
                onClick={() => addLink(meta)}
                data-testid={`button-suggest-link-${meta.eventId}`}
              >
                <Plus className="w-3 h-3 mr-1" />
                {meta.title}<SampleBadge record={meta} />
              </Button>
            ))}
          </div>
        </div>
      )}

      {pickerOpen && !loading && !loadFailed && (
        <div className="rounded-md border border-slate-200 bg-slate-50/50 p-3 space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search workspace events..."
              className="pl-8 h-8 text-sm bg-white"
              data-testid="input-search-linked-events"
            />
          </div>
          <div className="max-h-44 overflow-y-auto space-y-1">
            {filteredCandidates.length === 0 ? (
              <p className="text-xs text-slate-500 py-2 text-center">No matching events available.</p>
            ) : (
              filteredCandidates.map((meta) => {
                const dateStr = formatShortDate(meta.startDate);
                return (
                  <button
                    key={eventKey(meta.eventType, meta.eventId)}
                    type="button"
                    onClick={() => addLink(meta)}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded text-left text-xs hover:bg-white border border-transparent hover:border-slate-200"
                    data-testid={`option-link-event-${meta.eventId}`}
                  >
                    <span className="truncate font-medium text-slate-800">{meta.title}<SampleBadge record={meta} /></span>
                    <span className="flex items-center gap-1.5 shrink-0 text-slate-500">
                      {dateStr && <span>{dateStr}</span>}
                      <Badge variant="secondary" className="text-[10px]">
                        {meta.eventType === "complex" ? "Multi-session" : "Standard"}
                      </Badge>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-slate-500">Loading linked events…</p>
      ) : (linkedEvents || []).length === 0 ? (
        <p className="text-xs text-slate-500 italic" data-testid="text-no-linked-events">
          No events linked to this group yet.
        </p>
      ) : (
        <div className="space-y-2">
          {linkedEvents.map((item, idx) => {
            const meta = eventMap.get(eventKey(item.eventType, item.eventId));
            const title = item.title || meta?.title || item.eventId;
            const dateStr = formatShortDate(item.startDate || meta?.startDate);
            return (
              <div
                key={eventKey(item.eventType, item.eventId)}
                className="rounded-md border border-slate-200 bg-white p-3 space-y-2"
                data-testid={`linked-event-row-${item.eventId}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="text-sm font-medium text-slate-900 truncate">{title}<SampleBadge record={meta} /></span>
                      <Badge variant="secondary" className="text-[10px]">
                        {item.eventType === "complex" ? "Multi-session" : "Standard"}
                      </Badge>
                    </div>
                    {dateStr && <p className="text-xs text-slate-500 mt-0.5">{dateStr}</p>}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      disabled={idx === 0}
                      onClick={() => moveLink(idx, -1)}
                      aria-label="Move linked event up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      disabled={idx === linkedEvents.length - 1}
                      onClick={() => moveLink(idx, 1)}
                      aria-label="Move linked event down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-red-600 hover:text-red-700"
                      onClick={() => removeLink(idx)}
                      aria-label="Remove linked event"
                      data-testid={`button-remove-linked-event-${item.eventId}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-slate-100">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <Switch
                      checked={item.showAgenda !== false}
                      onCheckedChange={(checked) => updateToggle(idx, "showAgenda", checked)}
                      data-testid={`switch-linked-agenda-${item.eventId}`}
                    />
                    Show agenda
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <Switch
                      checked={item.includeSponsors !== false}
                      onCheckedChange={(checked) => updateToggle(idx, "includeSponsors", checked)}
                      data-testid={`switch-linked-sponsors-${item.eventId}`}
                    />
                    Include sponsors
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

import SampleBadge from "@/components/common/SampleBadge";
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import {
  eventRefKey,
  formatEventOptionLabel,
  sortEventsAlphabetically,
  filterEventsByQuery,
} from '@/lib/automaticMembership';

/**
 * Searchable alphabetical event picker for Member Group automatic membership rules.
 * Displays each event in alphabetical order with its dd/mm/yy date postfixed,
 * and supports forward type-ahead filtering plus keyboard navigation.
 */
export default function AutomaticMembershipEventPicker({
  events = [],
  totalAvailableCount = 0,
  onSelect,
  testId,
  searchTestId,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const inputRef = useRef(null);

  const sortedEvents = useMemo(() => sortEventsAlphabetically(events), [events]);
  const filteredEvents = useMemo(
    () => filterEventsByQuery(sortedEvents, query),
    [sortedEvents, query]
  );

  useEffect(() => {
    if (open) {
      setHighlightedIndex(0);
      // Focus the search input once the popover mounts
      const id = setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
      return () => clearTimeout(id);
    }
    setQuery('');
  }, [open]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query]);

  const handleChoose = (ev) => {
    if (!ev) return;
    onSelect?.(ev);
    setQuery('');
    setOpen(false);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((idx) => (filteredEvents.length === 0 ? 0 : (idx + 1) % filteredEvents.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((idx) => (filteredEvents.length === 0 ? 0 : (idx - 1 + filteredEvents.length) % filteredEvents.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredEvents[highlightedIndex] || filteredEvents[0];
      if (target) handleChoose(target);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  };

  const emptyLabel = sortedEvents.length === 0
    ? (totalAvailableCount === 0 ? 'No workspace events found' : 'All events selected')
    : 'No matching events';

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 w-64 items-center justify-between rounded-md border border-input bg-white px-2.5 text-xs text-slate-700 shadow-xs hover:bg-slate-50 focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
          data-testid={testId}
          aria-expanded={open}
          aria-haspopup="listbox"
        >
          <span className="truncate text-slate-500">
            {sortedEvents.length === 0 ? 'No more events available' : 'Add event…'}
          </span>
          <ChevronDown className="ml-1.5 h-3.5 w-3.5 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-80 p-1.5"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          inputRef.current?.focus();
        }}
      >
        <div className="relative mb-1.5">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <Input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type to search events…"
            className="h-7 pl-7 pr-2 text-xs bg-white"
            data-testid={searchTestId}
            aria-label="Search events"
          />
        </div>
        <div
          role="listbox"
          className="max-h-60 overflow-y-auto space-y-0.5"
        >
          {filteredEvents.length === 0 ? (
            <div className="px-2 py-2 text-xs text-slate-400 text-center">
              {emptyLabel}
            </div>
          ) : (
            filteredEvents.map((ev, idx) => {
              const key = eventRefKey(ev);
              const label = formatEventOptionLabel(ev);
              const isHighlighted = idx === highlightedIndex;
              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  onClick={() => handleChoose(ev)}
                  className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                    isHighlighted
                      ? 'bg-slate-100 text-slate-900'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                  data-testid={`event-option-${ev.event_type}-${ev.event_id}`}
                >
                  <span className="truncate">{label}<SampleBadge record={ev} /></span>
                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                    {ev.event_type === 'complex' ? 'Complex' : 'Standard'}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

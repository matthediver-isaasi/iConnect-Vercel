import React, { lazy, Suspense, useState } from 'react';
import { funnelSimpleTickets } from '../../../../shared/eventFunnelCatalog.mjs';
import { isFutureFunnelEvent, sortFunnelCatalog } from '../../../../shared/eventFunnelAuthoring.mjs';
import { isFunnelBlock } from '../../../../shared/eventFunnelBlocks.mjs';
import { Link, useSearchParams } from 'react-router-dom';
import EventFunnelGroupsPanel from './EventFunnelGroupsPanel';
import { eventFunnelRequest } from '@/lib/eventFunnelApi';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useMemberAccess } from '@/hooks/useMemberAccess';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, GitBranch } from 'lucide-react';

const EventFunnelBuilder = lazy(() => import('./EventFunnelBuilder'));
const request = eventFunnelRequest;
export default function EventFunnelSettings({ standalone = false }) {
  const { memberInfo, isAdmin, isAccessReady, isFeatureExcluded } = useMemberAccess();
  const [opened, setOpened] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState('');
  const [settingError, setSettingError] = useState(null);
  const [groupFilter, setGroupFilter] = useState('');
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const allowed = isAccessReady && isAdmin && !isFeatureExcluded('events.browse-events.create');
  const queryKey = ['event-funnel-definitions', memberInfo?.tenant_id, memberInfo?.id];
  const state = useQuery({ queryKey, queryFn: () => request(), enabled: opened && allowed, retry: false, staleTime: 0 });
  const catalog = useQuery({
    queryKey: ['event-funnel-catalog', state.data?.tenantId, memberInfo?.id],
    enabled: opened && allowed && !!state.data?.tenantId,
    retry: false,
    queryFn: async () => {
      const [simple, complex, tickets] = await Promise.all([
        base44.entities.Event.listAll(),
        base44.entities.ComplexEvent.listAll(),
        base44.entities.ComplexEventTicketClass.listAll(),
      ]);
      if (![simple, complex, tickets].every(Array.isArray)) throw new Error('The event catalog could not be loaded completely.');
      const tenant = state.data.tenantId;
      return sortFunnelCatalog([
        ...simple.filter(event => event.tenant_id === tenant && !event.is_complex).map(event => ({
          id: event.id, kind: 'simple', title: event.title, status: event.event_state || event.status,
          start_date: event.start_date, end_date: event.end_date, selectable: isFutureFunnelEvent(event),
          supported: !event.waiting_list_enabled && !event.program_tag,
          tickets: funnelSimpleTickets(event).map(ticket => ({ id: String(ticket.id), name: ticket.name })),
        })),
        ...complex.filter(event => event.tenant_id === tenant).map(event => ({
          id: event.id, kind: 'complex', title: event.title, status: event.status,
          start_date: event.start_date, end_date: event.end_date, selectable: isFutureFunnelEvent(event),
          supported: !event.waiting_list_enabled,
          tickets: tickets.filter(ticket => ticket.complex_event_id === event.id && ticket.tenant_id === tenant)
            .map(ticket => ({ id: String(ticket.id), name: ticket.name })),
        })),
      ]);
    },
  });
  if (!isAccessReady) return <p role="status">Checking access…</p>;
  if (!allowed) return <p role="alert">You do not have permission to manage event funnels.</p>;
  const chosen = catalog.data?.find(event => `${event.kind}:${event.id}` === selectedEvent);
  const setting = state.data?.eventSettings?.find(row => row.event_kind === chosen?.kind && row.event_id === chosen?.id);
  const error = state.error || catalog.error;
  const groupOf = new Map((state.data?.groupMembers || []).map(row => [row.definition_id, row.collection_id]));
  // Step blocks are listed separately; they are never event-linked or grouped.
  const funnels = (state.data?.definitions || []).filter(definition => !isFunnelBlock(definition.graph));
  const blocks = (state.data?.definitions || []).filter(definition => isFunnelBlock(definition.graph));
  const visibleDefinitions = funnels.filter(definition => !groupFilter
    || (groupFilter === '__none' ? !groupOf.has(definition.id) : groupOf.get(definition.id) === groupFilter));
  return <Card className="mb-8" data-testid="event-funnel-settings">
    <CardHeader><CardTitle className="flex items-center gap-2"><GitBranch className="h-5 w-5" />Event ticket sales funnels</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">Build optional event and ticket offers that lead to one checkout. Each event keeps its own registrations.</p>
      {catalog.data && <fieldset disabled={saving} className="space-y-3">
        <label className="block">Event
          <select aria-label="Event for ticket funnels" value={selectedEvent} className="block w-full rounded border p-2"
            onChange={event => { setSelectedEvent(event.target.value); setSettingError(null); }}>
            <option value="">Choose an event</option>
            {catalog.data.filter(event => event.supported !== false).map(event =>
              <option key={`${event.kind}:${event.id}`} value={`${event.kind}:${event.id}`}>{event.title} ({event.kind})</option>)}
          </select>
        </label>
        {chosen && <label className="flex items-center gap-2">
          <input type="checkbox" checked={setting?.enabled === true} onChange={async event => {
            const enabled = event.target.checked;
            setSaving(true); setSettingError(null);
            try {
              const saved = await request({ action: 'set_enabled', eventId: chosen.id, eventKind: chosen.kind,
                enabled, expectedRevision: setting?.revision || 0 });
              queryClient.setQueryData(queryKey, current => ({ ...current, eventSettings: [
                ...(current.eventSettings || []).filter(row => row.event_kind !== chosen.kind || row.event_id !== chosen.id), saved,
              ] }));
              queryClient.invalidateQueries({ queryKey: ['event-funnel-entry'] });
            } catch (error) { setSettingError(error.message); } finally { setSaving(false); }
          }} />Use ticket funnels
        </label>}
        <p className="text-sm text-muted-foreground">Registrants choose from normal eligible tickets first. Tickets without a published matching funnel use normal checkout. This setting does not activate purchasing or change existing reservations.</p>
        {settingError && <p role="alert">{settingError}</p>}
      </fieldset>}
      {!standalone && <Link to="/EventFunnels">Open event funnels and source-ticket mappings</Link>}
      {!opened ? <Button type="button" variant="outline" onClick={() => setOpened(true)}>Open funnel builder</Button> : <>
        {error && <div role="alert" className="text-sm text-destructive">
          <p>{error.message}</p>
          <Button type="button" variant="outline" onClick={() => { state.refetch(); if (state.data) catalog.refetch(); }}>Retry loading</Button>
        </div>}
        {!state.data || !catalog.data ? (!error && <p role="status" className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading event definitions…</p>) :
          <Suspense fallback={<p role="status">Loading editor…</p>}>
            {!state.data.readiness?.purchasing && <p role="status" className="rounded-md border p-3 text-sm">
              Draft authoring is available. {state.data.readiness?.reason || 'Customer purchasing is not activated.'}
            </p>}
            {standalone && <EventFunnelGroupsPanel data={{ ...state.data, definitions: funnels }} filter={groupFilter} onFilter={setGroupFilter}
              onChange={patch => queryClient.setQueryData(queryKey, current => ({ ...current, ...patch(current) }))} />}
            {standalone && <EventFunnelBuilder key={state.data.tenantId} tenantId={state.data.tenantId}
              initialDefinitionId={searchParams.get('funnel')}
              definitions={visibleDefinitions} blocks={blocks} blocksAvailable={state.data.blocksAvailable === true}
              blockUsage={state.data.blockUsage || {}} catalog={catalog.data} membershipTiers={state.data.membershipTiers || []} busy={saving}
              unavailable={error?.message || null}
              onSave={async input => {
                setSaving(true);
                try {
                  const saved = await request({ action: 'save', ...input });
                  queryClient.setQueryData(queryKey, current => ({
                    ...current, definitions: [saved, ...(current?.definitions || []).filter(item => item.id !== saved.id)],
                  }));
                  return saved;
                } finally { setSaving(false); }
              }}
              onPreview={input => request({ action: 'preview', ...input })}
              loadBlockUsage={async () => {
                // Authoritative, unfiltered tenant definitions and block usage.
                const fresh = await request();
                queryClient.setQueryData(queryKey, fresh);
                return { usage: fresh?.blockUsage, definitions: fresh?.definitions || [] };
              }}
              onPublish={async ({ block, ...input }) => {
                try { return await request({ action: 'publish', ...input }); }
                // Publications change block usage and, for blocks, linking funnels.
                finally { queryClient.invalidateQueries({ queryKey }); }
              }}
            />}
          </Suspense>}
      </>}
    </CardContent>
  </Card>;
}

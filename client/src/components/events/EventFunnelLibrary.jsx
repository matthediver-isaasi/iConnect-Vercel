import React, { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Blocks, Copy, Folder, FolderOpen, FolderPlus, GitBranch, Inbox, Layers, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { isFunnelBlock } from '../../../../shared/eventFunnelBlocks.mjs';
import { eventFunnelRequest, funnelSourceEvent, sortByName } from '@/lib/eventFunnelApi';
import { cn } from '@/lib/utils';

const ALL = 'all', UNGROUPED = '__none', BLOCKS = '__blocks', ARCHIVED = '__archived';
const STRUCTURAL = new Set(['checkout', 'checkout_stage', 'start', 'continue']);
const stepTotal = definition => (definition.graph?.nodes || []).filter(node => !STRUCTURAL.has(node.type)).length;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const shortDate = value => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
};

/**
 * The Event Funnels landing page: funnels and step blocks as cards, organised
 * into folders (each Funnel Group, "Not in a group" and "Step blocks"). Opening
 * a card hands over to the designer; nothing is edited on this page except
 * group membership, group names and copies.
 */
export default function EventFunnelLibrary({ data, catalog = [], onOpen, onNew, onDuplicate, onChange }) {
  const [folder, setFolder] = useState(ALL);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [newGroup, setNewGroup] = useState(null);
  const [renaming, setRenaming] = useState(null);

  const groupsAvailable = data.groupsAvailable === true;
  const groups = useMemo(() => sortByName(data.groups || []), [data.groups]);
  const groupOf = useMemo(() => new Map((data.groupMembers || []).map(row => [row.definition_id, row.collection_id])), [data.groupMembers]);
  const all = data.definitions || [];
  const lifecycleAvailable = data.lifecycleAvailable === true;
  const archived = all.filter(definition => !!definition.archived_at);
  const active = all.filter(definition => !definition.archived_at);
  const funnels = active.filter(definition => !isFunnelBlock(definition.graph));
  const blocks = active.filter(definition => isFunnelBlock(definition.graph));
  const activeGroup = groups.find(group => group.id === folder);
  // A deleted or unavailable group falls back to every funnel.
  const current = folder === BLOCKS && !data.blocksAvailable && !blocks.length ? ALL
    : [ALL, UNGROUPED, BLOCKS, ARCHIVED].includes(folder) || activeGroup ? folder : ALL;
  const inFolder = current === ARCHIVED ? archived : current === BLOCKS ? blocks
    : current === UNGROUPED ? funnels.filter(item => !groupOf.has(item.id))
    : current === ALL ? funnels : funnels.filter(item => groupOf.get(item.id) === current);
  const needle = query.trim().toLowerCase();
  const eventTitle = definition => {
    const source = funnelSourceEvent(definition);
    return catalog.find(event => event.kind === source?.kind && event.id === source?.id) || null;
  };
  const visible = sortByName(inFolder.filter(item => !needle
    || [item.name, eventTitle(item)?.title].some(value => String(value || '').toLowerCase().includes(needle))));
  const linkedEvents = id => (data.eventLinks || []).filter(row => row.definition_id === id).length;
  const groupLinks = id => (data.eventLinks || []).filter(row => row.collection_id === id).length;
  const blockUsers = id => new Set([...(data.blockUsage?.[id]?.drafts || []), ...(data.blockUsage?.[id]?.published || [])]).size;

  const run = async fn => {
    setBusy(true); setError(null); setNotice(null);
    try { await fn(); } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const createGroup = () => run(async () => {
    const saved = await eventFunnelRequest({ action: 'save_group', id: crypto.randomUUID(), name: newGroup, expectedRevision: 0 });
    onChange(state => ({ groups: [...(state.groups || []), saved] }));
    setNewGroup(null); setFolder(saved.id);
  });
  const renameGroup = group => run(async () => {
    const saved = await eventFunnelRequest({ action: 'save_group', id: group.id, name: renaming, expectedRevision: group.revision });
    onChange(state => ({ groups: state.groups.map(item => item.id === saved.id ? saved : item) }));
    setRenaming(null);
  });
  const deleteGroup = group => {
    const events = groupLinks(group.id);
    if (!window.confirm(`Delete the group "${group.name}"? Its funnels are kept and move to "Not in a group".${events ? ` ${plural(events, 'event')} linked to this group will no longer be limited to it.` : ''}`)) return;
    run(async () => {
      await eventFunnelRequest({ action: 'delete_group', id: group.id, expectedRevision: group.revision });
      onChange(state => ({
        groups: state.groups.filter(item => item.id !== group.id),
        groupMembers: state.groupMembers.filter(row => row.collection_id !== group.id),
        eventLinks: state.eventLinks.map(row => row.collection_id === group.id ? { ...row, collection_id: null, revision: row.revision + 1 } : row),
      }));
      setFolder(ALL);
    });
  };
  const move = (definition, groupId) => run(async () => {
    await eventFunnelRequest({ action: 'assign_group', definitionId: definition.id, groupId: groupId || null });
    onChange(state => ({ groupMembers: [
      ...state.groupMembers.filter(row => row.definition_id !== definition.id),
      ...(groupId ? [{ definition_id: definition.id, collection_id: groupId }] : []),
    ] }));
    setNotice({ text: `Moved "${definition.name}" to ${groups.find(group => group.id === groupId)?.name || 'Not in a group'}.` });
  });
  const duplicate = definition => run(async () => {
    const copy = await onDuplicate(definition);
    setNotice({ text: `Created "${copy.name}" as an unpublished draft.`, openId: copy.id });
  });
  const lifecycle = (definition, action) => {
    const noun = isFunnelBlock(definition.graph) ? 'step block' : 'funnel';
    const message = action === 'delete'
      ? `Permanently delete the ${noun} "${definition.name}"? This cannot be undone. Only unused, never-published drafts can be deleted.`
      : action === 'archive'
        ? `Archive "${definition.name}"? It will move to Archived. Live routing, linked funnels and existing bookings will not change.`
        : null;
    if (message && !window.confirm(message)) return;
    run(async () => {
      const saved = await eventFunnelRequest({ action, id: definition.id, expectedRevision: definition.revision });
      if (saved?.id !== definition.id || (action === 'delete' ? saved.deleted !== true : !saved.revision
        || (action === 'archive' ? !saved.archived_at : saved.archived_at !== null))) {
        throw new Error('The change could not be confirmed. Reload before retrying.');
      }
      onChange(state => ({
        definitions: action === 'delete' ? state.definitions.filter(item => item.id !== definition.id)
          : state.definitions.map(item => item.id === definition.id ? { ...item, ...saved } : item),
        ...(action === 'delete' ? { groupMembers: (state.groupMembers || []).filter(row => row.definition_id !== definition.id) } : {}),
      }));
      setNotice({ text: `"${definition.name}" ${action === 'delete' ? 'permanently deleted' : action === 'archive' ? 'archived' : 'restored'}.` });
    });
  };

  const FolderButton = ({ id, icon: Icon, label, count, testId }) => <button type="button" onClick={() => { setFolder(id); setRenaming(null); }}
    aria-current={current === id ? 'page' : undefined} data-testid={testId}
    className={cn('flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors',
      current === id ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-700 hover:bg-slate-100')}>
    <Icon className="h-4 w-4 shrink-0 opacity-80" /><span className="flex-1 truncate">{label}</span>
    <span className={cn('rounded-full px-1.5 text-xs tabular-nums', current === id ? 'bg-white/20' : 'bg-slate-100 text-slate-500')}>{count}</span>
  </button>;

  const title = current === ARCHIVED ? 'Archived' : current === BLOCKS ? 'Step blocks' : current === UNGROUPED ? 'Not in a group' : activeGroup?.name || 'All funnels';
  const subtitle = current === ARCHIVED ? 'Hidden from the library only. Live routing, linked funnels and existing bookings are unchanged.'
    : current === BLOCKS ? 'Reusable sets of steps. Add one to any funnel with a “Go to step block” step.'
    : activeGroup ? `${plural(inFolder.length, 'funnel')} · ${plural(groupLinks(activeGroup.id), 'event')} linked to this whole group`
    : current === UNGROUPED ? 'Funnels that are not in any group.' : 'Every funnel on this site.';

  return <div className="grid gap-6 md:grid-cols-[230px_minmax(0,1fr)]" data-testid="event-funnel-library">
    <nav aria-label="Funnel folders" className="space-y-5 md:border-r md:pr-4">
      <div className="space-y-1">
        <FolderButton id={ALL} icon={Inbox} label="All funnels" count={funnels.length} testId="funnel-folder-all" />
        {(data.blocksAvailable || blocks.length > 0) && <FolderButton id={BLOCKS} icon={Blocks} label="Step blocks" count={blocks.length} testId="funnel-folder-blocks" />}
        {lifecycleAvailable && <FolderButton id={ARCHIVED} icon={Archive} label="Archived" count={archived.length} testId="funnel-folder-archived" />}
      </div>
      {groupsAvailable && <div className="space-y-1">
        <p className="px-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Groups</p>
        {groups.map(group => <FolderButton key={group.id} id={group.id} icon={current === group.id ? FolderOpen : Folder} label={group.name}
          count={funnels.filter(item => groupOf.get(item.id) === group.id).length} testId={`funnel-folder-${group.id}`} />)}
        <FolderButton id={UNGROUPED} icon={Folder} label="Not in a group" count={funnels.filter(item => !groupOf.has(item.id)).length} testId="funnel-folder-ungrouped" />
        {newGroup === null ? <button type="button" onClick={() => setNewGroup('')} data-testid="event-funnel-group-new"
          className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-slate-500 hover:bg-slate-100 hover:text-slate-800">
          <FolderPlus className="h-4 w-4" />New group
        </button> : <form className="space-y-2 px-1 pt-1" onSubmit={event => { event.preventDefault(); if (newGroup.trim()) createGroup(); }}>
          <Input autoFocus aria-label="New group name" placeholder="Group name" maxLength={120} value={newGroup} disabled={busy}
            onChange={event => setNewGroup(event.target.value)} data-testid="event-funnel-group-name" />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || !newGroup.trim()} data-testid="event-funnel-group-create">Create</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setNewGroup(null)}>Cancel</Button>
          </div>
        </form>}
      </div>}
    </nav>

    <section aria-label={title} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {renaming !== null && activeGroup ? <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); if (renaming.trim()) renameGroup(activeGroup); }}>
            <Input autoFocus aria-label={`Rename ${activeGroup.name}`} className="w-64" maxLength={120} value={renaming} disabled={busy} onChange={event => setRenaming(event.target.value)} />
            <Button type="submit" size="sm" disabled={busy || !renaming.trim()}>Save</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
          </form> : <h2 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
            {title}
            {activeGroup && <>
              <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Rename ${activeGroup.name}`} onClick={() => setRenaming(activeGroup.name)}><Pencil className="h-3.5 w-3.5" /></Button>
              <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={`Delete ${activeGroup.name}`} disabled={busy} onClick={() => deleteGroup(activeGroup)}><Trash2 className="h-3.5 w-3.5" /></Button>
            </>}
          </h2>}
          <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => onNew('funnel')} data-testid="funnel-new"><Plus className="h-4 w-4" />New funnel</Button>
          {data.blocksAvailable && <Button type="button" size="sm" variant="outline" onClick={() => onNew('block')} data-testid="funnel-new-block"><Layers className="h-4 w-4" />New step block</Button>}
        </div>
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
        <Input aria-label="Search funnels" placeholder={current === BLOCKS ? 'Search step blocks' : 'Search by funnel or event name'} className="pl-8"
          value={query} onChange={event => setQuery(event.target.value)} data-testid="funnel-library-search" />
      </div>

       {!lifecycleAvailable && <p role="status" className="text-sm text-slate-500">Archive and Delete are unavailable until the funnel lifecycle database update is installed.</p>}
       {lifecycleAvailable && <p className="text-xs text-slate-500">Archive only hides an item from this library. Permanent deletion is limited to unused drafts with no published history.</p>}
       {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
        <span className="flex-1">{notice.text}</span>
        {notice.openId && <Button type="button" size="sm" variant="outline" onClick={() => onOpen(notice.openId)}>Open copy</Button>}
      </div>}

      {visible.length === 0 ? <div className="rounded-lg border border-dashed p-10 text-center text-sm text-slate-500" data-testid="funnel-library-empty">
          {needle ? 'Nothing matches your search.' : current === ARCHIVED ? 'No archived funnels or step blocks.' : current === BLOCKS ? 'No step blocks yet.' : activeGroup ? 'No funnels in this group yet. Use a funnel’s menu to move it here.' : 'No funnels here yet.'}
        {!needle && !activeGroup && current !== ARCHIVED && <div className="mt-3"><Button type="button" size="sm" variant="outline" onClick={() => onNew(current === BLOCKS ? 'block' : 'funnel')}>
          <Plus className="h-4 w-4" />{current === BLOCKS ? 'Create a step block' : 'Create a funnel'}</Button></div>}
      </div> : <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" data-testid="funnel-library-cards">
        {visible.map(definition => {
          const block = isFunnelBlock(definition.graph);
          const event = block ? null : eventTitle(definition);
          const group = groups.find(item => item.id === groupOf.get(definition.id));
          const links = block ? 0 : linkedEvents(definition.id);
          const updated = shortDate(definition.updated_at);
          return <li key={definition.id} className="group relative flex flex-col rounded-lg border bg-white shadow-sm transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md" data-testid="funnel-card">
            <button type="button" className="flex flex-1 flex-col gap-3 p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 rounded-lg"
              onClick={() => onOpen(definition.id)} aria-label={`Open ${definition.name}`}>
              <div className="flex items-start gap-2 pr-8">
                <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md', block ? 'bg-violet-100 text-violet-700' : 'bg-sky-100 text-sky-700')}>
                  {block ? <Layers className="h-4 w-4" /> : <GitBranch className="h-4 w-4" />}
                </span>
                <span className="min-w-0">
                  <span className="line-clamp-2 font-semibold leading-snug text-slate-900">{definition.name}</span>
                  <span className={cn('mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium',
                    definition.published_version_id ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800')}>
                    {definition.published_version_id ? 'Published' : 'Draft'}{definition.archived_at ? ' · Archived' : ''}
                  </span>
                </span>
              </div>
              <dl className="space-y-1 text-sm text-slate-600">
                {!block && <div><dt className="sr-only">Source event</dt><dd className="line-clamp-1">{event ? `${event.title}${shortDate(event.start_date) ? ` · ${shortDate(event.start_date)}` : ''}` : 'No source event chosen'}</dd></div>}
                <div><dt className="sr-only">Details</dt><dd>{[plural(stepTotal(definition), 'step'), block ? `used by ${plural(blockUsers(definition.id), 'funnel')}` : links ? `linked to ${plural(links, 'event')}` : null].filter(Boolean).join(' · ')}</dd></div>
              </dl>
              <div className="mt-auto flex items-center justify-between gap-2 text-xs text-slate-500">
                {!block && groupsAvailable ? <span className="inline-flex min-w-0 items-center gap-1"><Folder className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{group?.name || 'Not in a group'}</span></span> : <span />}
                {updated && <span className="shrink-0">Updated {updated}</span>}
              </div>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" size="icon" variant="ghost" className="absolute right-2 top-2 h-8 w-8" disabled={busy}
                  aria-label={`Actions for ${definition.name}`} data-testid="funnel-card-menu"><MoreHorizontal className="h-4 w-4" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onSelect={() => onOpen(definition.id)}>{block ? <Layers className="mr-2 h-4 w-4" /> : <GitBranch className="mr-2 h-4 w-4" />}Open designer</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => duplicate(definition)} data-testid="funnel-card-duplicate"><Copy className="mr-2 h-4 w-4" />Duplicate</DropdownMenuItem>
                {!block && groupsAvailable && <>
                  <DropdownMenuSeparator />
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger><Folder className="mr-2 h-4 w-4" />Move to group</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                      <DropdownMenuRadioGroup value={group?.id || ''} onValueChange={value => { if (value !== (group?.id || '')) move(definition, value); }}>
                        <DropdownMenuRadioItem value="">Not in a group</DropdownMenuRadioItem>
                        {groups.map(item => <DropdownMenuRadioItem key={item.id} value={item.id}>{item.name}</DropdownMenuRadioItem>)}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                </>}
                {lifecycleAvailable && <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => lifecycle(definition, definition.archived_at ? 'restore' : 'archive')} data-testid="funnel-card-archive">
                    {definition.archived_at ? <ArchiveRestore className="mr-2 h-4 w-4" /> : <Archive className="mr-2 h-4 w-4" />}
                    {definition.archived_at ? 'Restore to library' : 'Archive'}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => lifecycle(definition, 'delete')}
                    disabled={!!definition.published_version_id || links > 0 || (block && blockUsers(definition.id) > 0)}
                    className="text-red-700 focus:text-red-700" data-testid="funnel-card-delete">
                    <Trash2 className="mr-2 h-4 w-4" />Delete permanently
                  </DropdownMenuItem>
                </>}
              </DropdownMenuContent>
            </DropdownMenu>
          </li>;
        })}
      </ul>}
    </section>
  </div>;
}

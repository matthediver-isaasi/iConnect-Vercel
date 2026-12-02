import React, { createContext, lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, MiniMap, Handle, Position, MarkerType, NodeResizeControl } from '@xyflow/react';
import EventFunnelConnector from './EventFunnelConnector';
import EventFunnelStepWidth from './EventFunnelStepWidth';
import { funnelConnectorKey, isFunnelLayoutPoint, pruneFunnelEditorLayout, DEFAULT_FUNNEL_STEP_WIDTH, MIN_FUNNEL_STEP_WIDTH, MAX_FUNNEL_STEP_WIDTH, isFunnelStepWidth } from '../../../../shared/eventFunnelEditorLayout.mjs';
import { GitBranch, Plus, Save, Upload, Trash2, Play, CheckCircle2, ArrowLeft, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { evaluateFunnelBlockRoute, evaluateFunnelRoute } from '../../../../shared/eventFunnelGraph.mjs';
import { isFunnelBlock, funnelLinkNodes } from '../../../../shared/eventFunnelBlocks.mjs';
import { FUNNEL_PAYMENT_CUSTOMER_KINDS } from '../../../../shared/eventFunnelPayment.mjs';
import { createFunnelDraft, createFunnelBlockDraft, previewGraphFor, linkedBlockSteps, findBlock, draftFingerprint, eventKey, eventReference, findEvent, graphConnections, graphIssues, isPurchase, nodeTitle, nodeLabel, earlierPurchaseNodes, earlierOfferedSelections, reofferNotes, purchaseVisibilityPatch, purchaseVisibilityIssues, selectableEvents, describeFunnelIssue, findMembershipTier, membershipStagePatch } from './eventFunnelBuilderModel.mjs';
import '@xyflow/react/dist/style.css';
import './EventFunnelBuilder.css';
import { autoLayoutFunnel } from './eventFunnelLayout.mjs';
import { updateAddonPresentationNode } from '@/components/booking/addonPresentation.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const typeNames = { source: 'Source event', event: 'Further event', addon: 'Event add-on', membership: 'Membership', condition: 'Condition', checkout: 'Checkout',
  checkout_stage: 'Checkout step', start: 'Start', continue: 'Continue', link: 'Go to step block' };
const stepCount = count => `${count} ${count === 1 ? 'step' : 'steps'}`;
const AddonPresentationFields = lazy(() => import('@/components/booking/AddonPresentationFields'));
// Tenant membership tiers, supplied by the admin endpoint (names only for labels).
const TiersContext = createContext([]);
// Saved step block definitions, for link step names and destinations.
const BlocksContext = createContext([]);

function Field({ label, children }) {
  return <label className="efb-field"><span>{label}</span>{children}</label>;
}

const paymentKindNames = { member: '“Myself”', organization: 'Organisation', organization_group: 'Group' };
// Who a signed-in purchaser may bill at this checkout. All boxes ticked is the
// default (no restriction saved); unticking every box turns that method off.
function PaymentOptionsInspector({ node, update }) {
  const listFor = key => Array.isArray(node.payment?.[key]) ? node.payment[key] : FUNNEL_PAYMENT_CUSTOMER_KINDS;
  const toggle = (key, kind) => {
    const current = listFor(key);
    const next = FUNNEL_PAYMENT_CUSTOMER_KINDS.filter(item => item === kind ? !current.includes(kind) : current.includes(item));
    const payment = { ...(node.payment || {}), [key]: next };
    for (const field of ['invoiceTo', 'cardInvoiceTo']) {
      if (Array.isArray(payment[field]) && payment[field].length === FUNNEL_PAYMENT_CUSTOMER_KINDS.length) delete payment[field];
    }
    update({ payment: Object.keys(payment).length ? payment : undefined });
  };
  const none = ['invoiceTo', 'cardInvoiceTo'].every(key => !listFor(key).length);
  const group = (key, title, hint) => <div className="efb-field" data-testid={`funnel-payment-${key}`}><span>{title}</span>
    <p className="efb-muted">{hint}</p>
    {FUNNEL_PAYMENT_CUSTOMER_KINDS.map(kind => <label className="efb-check" key={kind}><input type="checkbox"
      data-testid={`funnel-payment-${key}-${kind}`} checked={listFor(key).includes(kind)} onChange={() => toggle(key, kind)} />{paymentKindNames[kind]}</label>)}
  </div>;
  return <div style={{ marginTop: 16 }}>
    <h4>Payment options</h4>
    <p className="efb-muted">Choose who signed-in purchasers can bill at this checkout, for example letting an organisation pay for the main conference but not for social events. Guest bookings are not affected.</p>
    {group('invoiceTo', 'Pay by invoice', 'Who the invoice can be addressed to. Untick all to turn off paying by invoice here.')}
    {group('cardInvoiceTo', 'Pay by card, invoice to', 'Who the card payment\'s invoice can be addressed to. Untick all to turn off card payment here.')}
    {none && <div className="efb-notice efb-error" role="alert">At least one payment option must stay available.</div>}
  </div>;
}

function EventChoice({ value, catalog, tenantId, onChange, label = 'Event' }) {
  const [search, setSearch] = useState('');
  const known = findEvent(catalog, value);
  const choices = selectableEvents(catalog);
  const query = search.trim().toLocaleLowerCase();
  const filteredChoices = query
    ? choices.filter(item => String(item.title || '').toLocaleLowerCase().startsWith(query))
    : choices;
  const unavailable = value && (!known || known.selectable === false);
  const currentOutsideFilter = known && known.selectable !== false
    && !filteredChoices.some(item => eventKey(item) === eventKey(known));
  const noMatches = query && filteredChoices.length === 0;
  return <div className="efb-field">
    <span>{label}</span>
    <input type="search" className="efb-event-search" aria-label={`Search ${label.toLowerCase()}`}
      data-testid="funnel-event-search" placeholder="Filter by event name…" autoComplete="off"
      value={search} onChange={event => setSearch(event.target.value)} />
    <select aria-label={label} data-testid="funnel-event-choice" value={eventKey(value)} onChange={event => {
      const selectedKey = event.target.value;
      if (!selectedKey) {
        if (eventKey(value)) onChange(null);
        return;
      }
      const choice = catalog.find(item => eventKey(item) === selectedKey);
      if (choice && choice.selectable !== false) onChange(eventReference(choice, tenantId));
    }}>
      <option value="" disabled={!!noMatches}>{noMatches ? `No events match “${search.trim()}”` : 'Choose an event'}</option>
      {unavailable && <option value={eventKey(value)} disabled>{known?.title || 'Previously selected event'} — unavailable for new offers</option>}
      {currentOutsideFilter && <option value={eventKey(known)} disabled>{known.title} — current selection</option>}
      {filteredChoices.map(item => <option key={eventKey(item)} value={eventKey(item)}>{item.title}</option>)}
    </select>
    {noMatches && <p className="efb-search-hint" role="status">No selectable future events match “{search.trim()}”. Try another name.</p>}
  </div>;
}

function Destination({ label, value, nodes, catalog, onChange }) {
  const tiers = useContext(TiersContext);
  const blocks = useContext(BlocksContext);
  return <Field label={label}><select aria-label={label} value={value || ''} onChange={event => onChange(event.target.value)}>
    <option value="">Choose a destination</option>
    {value && !nodes.some(node => node.id === value) && <option value={value}>Previously connected destination unavailable</option>}
    {nodes.map(node => <option key={node.id} value={node.id}>{nodeLabel(node, nodes, catalog, tiers, blocks)}{isPurchase(node) ? ` — ${typeNames[node.type]}` : ''}</option>)}
  </select></Field>;
}

function FunnelNode({ data, selected }) {
  const { node, title, detail, ports, inRoute } = data;
  return <div className={`efb-node ${node.type} ${selected ? 'is-selected' : ''} ${inRoute ? 'is-route' : ''}`} data-testid={`funnel-node-${node.id}`}>
    {selected && !data.locked && <NodeResizeControl position="right" resizeDirection="horizontal"
      minWidth={MIN_FUNNEL_STEP_WIDTH} maxWidth={MAX_FUNNEL_STEP_WIDTH} className="efb-width-resize nodrag nopan"
      onResize={(_, size) => data.onWidthChange(Math.round(size.width))}>
      <span className="efb-width-grip" data-testid={`funnel-resize-${node.id}`} title="Drag to resize step width" aria-hidden="true" />
    </NodeResizeControl>}
    {!['source', 'start'].includes(node.type) && <Handle type="target" position={Position.Top} aria-label="Incoming route" />}
     <span className="efb-node-kind">{typeNames[node.type] || 'Unsupported funnel step'}</span>
    <strong>{title}</strong>
    <div className="efb-muted">{detail}</div>
    {ports.map((port, index) => {
      const left = `${((index + 1) / (ports.length + 1)) * 100}%`;
      return <React.Fragment key={port.id}>
        <span className="efb-port" style={{ left }}>{port.short}</span>
        <Handle id={port.id} type="source" position={Position.Bottom} style={{ left }} aria-label={`${title}: ${port.label}`} />
      </React.Fragment>;
    })}
  </div>;
}
const nodeTypes = { funnel: FunnelNode };
const edgeTypes = { funnelConnector: EventFunnelConnector };

function PurchaseInspector({ node, nodes, graph, catalog, tenantId, update, updatePresentation, locked }) {
  const tiers = useContext(TiersContext);
  const event = findEvent(catalog, node.event);
  const tickets = event?.tickets || [];
  const ticketIds = node.ticketIds || [];
  const unknownTickets = ticketIds.filter(id => !tickets.some(ticket => ticket.id === id));
  const toggleTicket = id => update({ ticketIds: ticketIds.includes(id) ? ticketIds.filter(value => value !== id) : [...ticketIds, id] });
  const prerequisites = node.requires || [];
  const earlierPurchases = earlierPurchaseNodes(nodes, node.id);
  const unavailablePrerequisites = prerequisites.filter(id => !earlierPurchases.some(other => other.id === id));
  const visibilityIssues = purchaseVisibilityIssues(node, nodes);
  const guardNotes = node.type === 'addon' && graph ? reofferNotes(graph, node.id, catalog) : [];
  return <>
    <EventChoice value={node.event} catalog={catalog} tenantId={tenantId} onChange={value => update({ event: value, ticketIds: [] })} label="Offered event" />
    {node.type === 'source' && graph.entryMode === 'ticket_single' && <p className="efb-notice">
      Source-ticket mappings: each checked class starts this funnel after normal registration.
      A class can belong to only one published funnel for this event.
    </p>}
    {['addon', 'event'].includes(node.type) && <Suspense fallback={<p className="efb-muted" role="status">Loading step presentation…</p>}>
      <AddonPresentationFields presentation={node.presentation || {}} locked={locked} stepType={node.type}
        updatePresentation={updatePresentation} />
    </Suspense>}
    <Field label="Ticket choice at this step"><select aria-label="Ticket choice at this step"
      value={node.selectionMode || 'multiple'} disabled={node.type === 'source' && graph.entryMode === 'ticket_single'}
      onChange={event => update({ selectionMode: event.target.value })}>
      <option value="multiple">Multiple classes (legacy compatible)</option>
      <option value="single">One class; quantities and group tickets allowed</option>
    </select></Field>
    <div className="efb-field"><span>Offered ticket classes</span>
      <p className="efb-muted">Only these tickets are offered here. Event details remain unchanged.</p>
      {!tickets.length && <p className="efb-notice">Choose an event with ticket classes.</p>}
      {tickets.map(ticket => <label className="efb-check" key={ticket.id}><input type="checkbox" checked={ticketIds.includes(ticket.id)} onChange={() => toggleTicket(ticket.id)} />{ticket.name}</label>)}
      {unknownTickets.map(id => <label className="efb-check" key={id}><input type="checkbox" checked onChange={() => toggleTicket(id)} />Previously selected ticket unavailable (uncheck to remove)</label>)}
      {guardNotes.map(note => <p key={note} className="efb-notice" data-testid="funnel-reoffer-note">{note}</p>)}
    </div>
    {['event', 'addon'].includes(node.type) && <div className="efb-field">
      <span>Visibility and checkout restrictions</span>
      {node.type === 'event' && <label className="efb-check"><input type="checkbox"
        data-testid="funnel-node-unlisted" checked={node.unlisted === true}
        onChange={change => update(purchaseVisibilityPatch(node, 'unlisted', change.target.checked))} />
        Unlisted optional event</label>}
      {node.type === 'event' && <p className="efb-muted">Hide this optional event from event listings. An authorized direct link can still show it.</p>}
      <label className="efb-check"><input type="checkbox" data-testid="funnel-node-funnel-only"
        checked={node.funnelOnly === true}
        onChange={change => update(purchaseVisibilityPatch(node, 'funnelOnly', change.target.checked))} />
        Require an earlier selection in this same checkout</label>
      <p className="efb-muted">Choose which earlier offers must be selected first. A previous booking outside this checkout does not count.</p>
      <p className="efb-muted">Visibility does not grant purchase permission. The event’s audience rules, ticket eligibility and availability still apply.</p>
      {visibilityIssues.map(issue => <p key={issue} role="alert" className="efb-notice efb-error">{issue}</p>)}
    </div>}
    {node.type !== 'source' && <div className="efb-field"><span>Required earlier purchases</span>
      <p className="efb-muted">{node.type === 'addon' ? 'An add-on must follow an earlier offer for the same event. It can offer a ticket from an earlier step again only if a condition before it continues when that ticket is not selected.' : 'If an earlier required offer is not included, this offer follows its skip choice.'}</p>
      {earlierPurchases.map(other => <label className="efb-check" key={other.id}><input type="checkbox" checked={prerequisites.includes(other.id)} onChange={() => update({ requires: prerequisites.includes(other.id) ? prerequisites.filter(id => id !== other.id) : [...prerequisites, other.id] })} />{nodeLabel(other, nodes, catalog, tiers)}</label>)}
      {!earlierPurchases.length && <p className="efb-muted">Connect an earlier purchase to this offer to select a prerequisite.</p>}
      {unavailablePrerequisites.map(id => <label className="efb-check" key={id}><input type="checkbox" checked onChange={() => update({ requires: prerequisites.filter(value => value !== id) })} />
         {nodes.some(other => other.id === id) ? 'Not a connected earlier purchase' : 'Previously selected prerequisite unavailable'} (uncheck to remove)</label>)}
    </div>}
     <Destination label={node.type === 'source' ? 'Continue to' : 'If accepted, continue to'} value={node.accept} nodes={nodes} catalog={catalog} onChange={accept => update({ accept })} />
    {node.type !== 'source' && <Destination label="If skipped, continue to" value={node.skip} nodes={nodes} catalog={catalog} onChange={skip => update({ skip })} />}
  </>;
}

function MembershipInspector({ node, nodes, catalog, update }) {
  const tiers = useContext(TiersContext);
  const membership = node.membership || {};
  const tier = findMembershipTier(tiers, node);
  const active = tiers.filter(item => item.active);
  const groups = [['organization', 'Organisation memberships'], ['member', 'Individual memberships']];
  const prerequisites = node.requires || [];
  const earlierPurchases = earlierPurchaseNodes(nodes, node.id);
  const unavailablePrerequisites = prerequisites.filter(id => !earlierPurchases.some(other => other.id === id));
  const unavailableTier = membership.scheduleId && (!tier || !tier.active);
  return <>
    <p className="efb-muted">Offers one complimentary period of this membership tier. Accepting adds no charge. The base fee is waived once, when that membership period is next created; add-ons and later periods use normal pricing.</p>
    <Field label="Membership tier"><select aria-label="Membership tier" data-testid="funnel-membership-tier" value={membership.scheduleId || ''} onChange={event => {
      const choice = active.find(item => item.id === event.target.value);
      if (choice) update(membershipStagePatch(node, choice));
    }}>
      <option value="" disabled>Choose a membership tier</option>
      {unavailableTier && <option value={membership.scheduleId} disabled>{tier?.name || 'Previously selected tier'} — unavailable</option>}
      {groups.map(([scope, label]) => {
        const options = active.filter(item => item.scope === scope);
        return options.length ? <optgroup key={scope} label={label}>{options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup> : null;
      })}
    </select></Field>
    {!active.length && <p className="efb-notice">No active membership tiers are available. Create or activate a tier first.</p>}
    {unavailableTier && <p role="alert" className="efb-notice efb-error">The saved membership tier is no longer available. It is kept until you choose another tier.</p>}
    {membership.scope === 'organization' && <p className="efb-muted">Organisation tiers go to the purchaser’s organisation. Purchasers without an organisation cannot accept this offer.</p>}
    {membership.scope === 'member' && <Field label="Who receives the membership"><select aria-label="Who receives the membership" data-testid="funnel-membership-recipient" value={membership.recipientMode || 'purchaser'} onChange={event => update({ membership: { ...membership, recipientMode: event.target.value } })}>
      <option value="purchaser">The purchaser only</option>
      <option value="attendees">Each named attendee</option>
    </select></Field>}
    {membership.scope === 'member' && membership.recipientMode === 'attendees' && <p className="efb-muted">Every named attendee on the qualifying bookings must already have a member record.</p>}
    <Field label="Description shown to purchasers (optional)"><textarea data-testid="funnel-membership-description" maxLength={1000} rows={3} value={membership.description || ''} onChange={event => {
      const next = { ...membership };
      if (event.target.value) next.description = event.target.value; else delete next.description;
      update({ membership: next });
    }} /></Field>
    <div className="efb-field"><span>Only if they bought…</span>
      <p className="efb-muted">Optional. If a chosen earlier offer is not included, this membership offer is skipped. Without a choice, the source event qualifies.</p>
      {earlierPurchases.map(other => <label className="efb-check" key={other.id}><input type="checkbox" checked={prerequisites.includes(other.id)} onChange={() => update({ requires: prerequisites.includes(other.id) ? prerequisites.filter(id => id !== other.id) : [...prerequisites, other.id] })} />{nodeLabel(other, nodes, catalog, tiers)}</label>)}
      {unavailablePrerequisites.map(id => <label className="efb-check" key={id}><input type="checkbox" checked onChange={() => update({ requires: prerequisites.filter(value => value !== id) })} />
        {nodes.some(other => other.id === id) ? 'Not a connected earlier purchase' : 'Previously selected prerequisite unavailable'} (uncheck to remove)</label>)}
    </div>
    <Destination label="If accepted, continue to" value={node.accept} nodes={nodes} catalog={catalog} onChange={accept => update({ accept })} />
    <Destination label="If declined, continue to" value={node.skip} nodes={nodes} catalog={catalog} onChange={skip => update({ skip })} />
  </>;
}

function ConditionTestEventChoice({ label, value, offered, catalog, onChange }) {
  const current = eventKey(value);
  const valid = offered.some(entry => eventKey(entry.event) === current);
  return <Field label={label}><select aria-label={label} data-testid="funnel-condition-event" value={current} onChange={event => {
    const entry = offered.find(item => eventKey(item.event) === event.target.value);
    if (entry) onChange(entry.event);
  }}>
    {!current && <option value="" disabled>Choose an earlier offered event</option>}
    {current && !valid && <option value={current} disabled>{findEvent(catalog, value)?.title || 'Previously selected event'} — not offered by an earlier step</option>}
    {offered.map(entry => <option key={eventKey(entry.event)} value={eventKey(entry.event)}>{findEvent(catalog, entry.event)?.title || 'Unavailable event'}</option>)}
  </select></Field>;
}

function ConditionInspector({ node, nodes, catalog, tenantId, update, restrict = true }) {
  const blocks = useContext(BlocksContext);
  const rules = node.rules || [];
  const updateRule = (index, patch) => update({ rules: rules.map((rule, i) => i === index ? { ...rule, ...patch } : rule) });
  // Funnel conditions may test only what an earlier step offers; step blocks
  // are checked once linked into a funnel, so they keep the full event list.
  const offered = restrict ? earlierOfferedSelections(nodes, node.id, blocks) : null;
  const newTest = () => offered
    ? (offered[0] ? { event: { ...offered[0].event, tenantId }, selected: true } : null)
    : { event: eventReference(selectableEvents(catalog)[0], tenantId), selected: true };
  return <>
    <Field label="Condition name"><input aria-label="Condition name" data-testid="funnel-condition-name"
      maxLength={120} placeholder="Selection condition" value={node.name || ''}
      onChange={event => update({ name: event.target.value })} /></Field>
    <p className="efb-muted">The first matching rule wins. Check answers for earlier offers; a fallback handles every other answer.</p>
    {offered && !offered.length && <p className="efb-muted" role="status">Connect this condition after a purchase step. It can only check tickets offered by earlier steps.</p>}
    <p className="efb-muted">To offer a ticket again as a later add-on (for example another day), use a rule that requires that ticket to be not selected.</p>
    {rules.map((rule, index) => <div className="efb-rule" key={index} data-testid={`funnel-rule-${index}`}>
      <div className="efb-row" style={{ justifyContent: 'space-between' }}><strong className="efb-muted">Rule {index + 1}</strong>
        <Button type="button" size="sm" variant="ghost" aria-label={`Remove rule ${index + 1}`} onClick={() => update({ rules: rules.filter((_, i) => i !== index) })}><Trash2 /></Button>
      </div>
      <Field label={`Rule ${index + 1} order`}><input type="number" min="0" step="1" value={rule.priority ?? ''} onChange={event => updateRule(index, { priority: event.target.value === '' ? null : Number(event.target.value) })} /></Field>
      <Field label={`Rule ${index + 1} match`}><select value={rule.match || ''} onChange={event => updateRule(index, { match: event.target.value })}><option value="all">All tests must match</option><option value="any">Any test may match</option></select></Field>
      {(rule.tests || []).map((test, testIndex) => {
        const patchTest = patch => updateRule(index, { tests: rule.tests.map((item, i) => i === testIndex ? { ...item, ...patch } : item) });
        const eventTickets = findEvent(catalog, test.event)?.tickets || [];
        const offeredIds = offered?.find(entry => eventKey(entry.event) === eventKey(test.event))?.ticketIds;
        const tickets = offeredIds ? offeredIds.map(id => eventTickets.find(ticket => ticket.id === id) || { id, name: 'Unavailable ticket' })
          : offered ? [] : eventTickets;
        const changeEvent = event => {
          const { ticketId: ignored, ...rest } = test;
          void ignored;
          updateRule(index, { tests: rule.tests.map((item, i) => i === testIndex ? { ...rest, event: { ...event, tenantId } } : item) });
        };
        return <div className="efb-test" key={testIndex}>
          {offered
            ? <ConditionTestEventChoice label={`Rule ${index + 1}, test ${testIndex + 1} event`} value={test.event} offered={offered} catalog={catalog} onChange={changeEvent} />
            : <EventChoice label={`Rule ${index + 1}, test ${testIndex + 1} event`} value={test.event} catalog={catalog} tenantId={tenantId} onChange={changeEvent} />}
          <Field label={`Rule ${index + 1}, test ${testIndex + 1} ticket`}><select value={test.ticketId ?? ''} onChange={event => {
            if (event.target.value) patchTest({ ticketId: event.target.value });
            else {
              const next = { ...test }; delete next.ticketId;
              updateRule(index, { tests: rule.tests.map((item, i) => i === testIndex ? next : item) });
            }
          }}><option value="">Any ticket in this event</option>
            {test.ticketId && !tickets.some(ticket => ticket.id === test.ticketId) && <option value={test.ticketId}>{offered && eventTickets.some(ticket => ticket.id === test.ticketId)
              ? `${eventTickets.find(ticket => ticket.id === test.ticketId).name} — not offered by an earlier step` : 'Previously selected ticket unavailable'}</option>}
            {tickets.map(ticket => <option key={ticket.id} value={ticket.id}>{ticket.name}</option>)}
          </select></Field>
          <Field label={`Rule ${index + 1}, test ${testIndex + 1} selection`}><select value={String(test.selected)} onChange={event => patchTest({ selected: event.target.value === 'true' })}><option value="true">Is selected</option><option value="false">Is not selected</option></select></Field>
          <Button type="button" variant="ghost" size="sm" onClick={() => updateRule(index, { tests: rule.tests.filter((_, i) => i !== testIndex) })}>Remove test {testIndex + 1}</Button>
        </div>;
      })}
      <Button type="button" size="sm" variant="outline" disabled={!newTest()} onClick={() => updateRule(index, { tests: [...(rule.tests || []), newTest()] })}><Plus />Add test</Button>
      <div style={{ marginTop: 12 }}><Destination label={`When rule ${index + 1} matches, continue to`} value={rule.to} nodes={nodes} catalog={catalog} onChange={to => updateRule(index, { to })} /></div>
    </div>)}
    <Button type="button" size="sm" variant="outline" disabled={!newTest()} onClick={() => update({ rules: [...rules, { priority: Math.max(-1, ...rules.map(rule => Number(rule.priority) || 0)) + 1, match: 'all', tests: [newTest()], to: nodes.find(item => item.type === 'checkout')?.id || '' }] })}><Plus />Add rule</Button>
     <div style={{ marginTop: 14 }}><Destination label="If no rule matches, continue to" value={node.fallback} nodes={nodes} catalog={catalog} onChange={fallback => update({ fallback })} /></div>
  </>;
}

function LinkInspector({ node, nodes, catalog, update, onOpen }) {
  const blocks = useContext(BlocksContext);
  const block = findBlock(blocks, node.blockId);
  return <>
    <p className="efb-muted">Purchasers see this step block’s offers here, in sequence. Changes to the step block reach this funnel when the step block is published.</p>
    <Field label="Step block"><select aria-label="Step block" data-testid="funnel-link-block" value={node.blockId || ''} onChange={event => update({ blockId: event.target.value })}>
      <option value="">Choose a step block</option>
      {node.blockId && !block && <option value={node.blockId}>Previously selected step block unavailable</option>}
      {blocks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></Field>
    {block && <p className="efb-muted" data-testid="funnel-link-summary">{stepCount(linkedBlockSteps(node, blocks))}{block.published_version_id ? '' : ' · not yet published'}</p>}
    {block && <Button type="button" variant="outline" size="sm" data-testid="funnel-open-block" onClick={() => onOpen(block)}><GitBranch />Open step block</Button>}
    <div style={{ marginTop: 14 }}><Destination label="Then continue to" value={node.accept} nodes={nodes.filter(item => item.id !== node.id)} catalog={catalog} onChange={accept => update({ accept })} /></div>
  </>;
}

function Builder({ tenantId, catalog = [], membershipTiers, definitions = [], blocks: blockDefinitions = [], blocksAvailable = false, blockUsage = {}, loadBlockUsage = null, busy = false, unavailable = null, onSave, onPreview, onPublish, initialDefinitionId = null,
  // Library mode: the funnel library chooses what to open, so the designer
  // shows Back and Duplicate instead of its own saved-funnel pickers.
  initialNew = null, onBack = null, onDuplicate = null, onSaved = null }) {
  const libraryMode = !!onBack;
  const tiers = useMemo(() => membershipTiers || [], [membershipTiers]);
  const [draft, setDraft] = useState(null);
  const [baseline, setBaseline] = useState('');
  const [localDefinitions, setLocalDefinitions] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [selectedConnector, setSelectedConnector] = useState(null);
  const [editingLocked, setEditingLocked] = useState(false);
  const editGuard = useRef(false);
  // React Flow's mini-map reads dimensions from the controlled user nodes.
  // Keep measurements in view state, never in the saved purchase graph/layout.
  const [nodeMeasurements, setNodeMeasurements] = useState({});
  const [operation, setOperation] = useState(null);
  const [message, setMessage] = useState(null);
  const [samples, setSamples] = useState({});
  const [checkoutNow, setCheckoutNow] = useState(false);
  const [serverPreview, setServerPreview] = useState(null);
  const [previewError, setPreviewError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Funnel names a block publication will republish, from a fresh server read.
  const [confirmPublish, setConfirmPublish] = useState(null);
  const requestGeneration = useRef(0);
  const operationLock = useRef(false);
  const flowRef = useRef(null);
  const fitAfterLayout = useRef(false);
  useEffect(() => {
    if (!fitAfterLayout.current) return;
    fitAfterLayout.current = false;
    const frame = requestAnimationFrame(() => flowRef.current?.fitView({ padding: .25, duration: 200 }));
    return () => cancelAnimationFrame(frame);
  }, [draft?.layout]);
  const operationBusy = busy || !!operation;
  const locked = operationBusy || editingLocked;
  editGuard.current = locked;
  const blocked = operationBusy || !!unavailable;
  const allDefinitions = [...localDefinitions, ...[...definitions, ...blockDefinitions].filter(item => !localDefinitions.some(local => local.id === item.id))];
  const availableDefinitions = allDefinitions.filter(item => !isFunnelBlock(item.graph));
  const blocks = useMemo(() => allDefinitions.filter(item => isFunnelBlock(item.graph)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [localDefinitions, definitions, blockDefinitions]);
  const graph = draft?.graph;
  const isBlock = isFunnelBlock(graph);
  const graphNodes = graph?.nodes || [];
  const selected = graphNodes.find(node => node.id === selectedId);
  const dirty = !!draft && draftFingerprint(draft) !== baseline;
  const issues = useMemo(() => graph ? graphIssues(graph, catalog, tenantId, tiers, blocks) : [], [graph, catalog, tenantId, tiers, blocks]);
  const readableIssues = useMemo(() => issues.map(issue => describeFunnelIssue(issue, graph, catalog, tiers, blocks)), [issues, graph, catalog, tiers, blocks]);
  const problems = draft && !draft.name?.trim() ? [isBlock ? 'Give this step block a name.' : 'Give this funnel a name.', ...readableIssues] : readableIssues;
  // Route simulation runs on the expanded graph: linked step blocks are
  // inlined from their saved drafts, exactly as the server preview does.
  const previewGraph = useMemo(() => { try { return previewGraphFor(graph, blocks); } catch { return null; } }, [graph, blocks]);
  const previewNodes = previewGraph?.nodes || [];
  const previewLabel = id => {
    const node = previewNodes.find(item => item.id === id);
    const link = funnelLinkNodes(graph).find(item => typeof id === 'string' && id.startsWith(`${item.id}__`));
    const label = nodeLabel(node, previewNodes, catalog, tiers, blocks);
    return link ? `${findBlock(blocks, link.blockId)?.name || 'Step block'} › ${label.replace(/^Step \d+ · /, '')}` : label;
  };
  const invalidSampleQuantity = previewNodes.filter(isPurchase).some(node => !samples[node.id]?.skip &&
    (node.ticketIds || []).some(id => {
      const quantity = Number(samples[node.id]?.quantities?.[id] || 0);
      return !Number.isSafeInteger(quantity) || quantity < 0;
    }));

  const previewInput = useMemo(() => ({
    selections: previewNodes.filter(isPurchase).flatMap(node => {
      const sample = samples[node.id];
      if (sample?.skip) return [];
      const tickets = (node.ticketIds || []).filter(id => Number(sample?.quantities?.[id]) > 0).map(id => ({ id, quantity: Number(sample.quantities[id]) }));
      return tickets.length ? [{ nodeId: node.id, tickets }] : [];
    }),
    decisions: Object.fromEntries([
      ...previewNodes.filter(node => ['event', 'addon'].includes(node.type) && samples[node.id]?.skip).map(node => [node.id, 'skip']),
      ...previewNodes.filter(node => node.type === 'membership' && ['accept', 'skip'].includes(samples[node.id]?.decision)).map(node => [node.id, samples[node.id].decision]),
    ]),
    checkoutNow: isBlock ? false : checkoutNow,
  }), [previewNodes, samples, checkoutNow, isBlock]);
  const localPreview = useMemo(() => {
    if (!graph) return null;
    if (!previewGraph) return { error: 'Finish the step block links before testing a route.' };
    if (invalidSampleQuantity) return { error: 'Sample quantities must be whole numbers of zero or greater.' };
    try { return { result: (isBlock ? evaluateFunnelBlockRoute : evaluateFunnelRoute)(previewGraph, previewInput) }; }
    catch (error) { return { error: error.message }; }
  }, [graph, previewGraph, isBlock, previewInput, invalidSampleQuantity]);
  const routeResult = serverPreview || localPreview?.result;

  function invalidatePreview() {
    requestGeneration.current += 1;
    setServerPreview(null); setPreviewError(null);
  }
  function changeDraft(fn) {
    if (editGuard.current) return;
    invalidatePreview(); setMessage(null); setConfirmPublish(null); setDraft(current => {
      const next = fn(current);
      return { ...next, layout: pruneFunnelEditorLayout(next.layout, next.graph) };
    });
  }
  function updateConnector(key, value) {
    if (editGuard.current || (value.bends && (value.bends.length > 24 || !value.bends.every(isFunnelLayoutPoint)))
      || (value.labelOffset && !isFunnelLayoutPoint(value.labelOffset))) return;
    setDraft(current => ({ ...current, layout: { ...current.layout,
      connectors: { ...current.layout?.connectors, [key]: value } } }));
  }
  function updateStepWidth(id, width) {
    if (editGuard.current || !isFunnelStepWidth(width)) return;
    setDraft(current => {
      if (!current.graph.nodes.some(node => node.id === id)) return current;
      const nodeWidths = { ...current.layout?.nodeWidths };
      if (width === DEFAULT_FUNNEL_STEP_WIDTH) delete nodeWidths[id];
      else nodeWidths[id] = width;
      return { ...current, layout: { ...current.layout, nodeWidths } };
    });
  }
  function updateNode(patch) {
    changeDraft(current => ({ ...current, graph: { ...current.graph, nodes: current.graph.nodes.map(node => node.id === selectedId ? { ...node, ...patch } : node) } }));
  }
  function updatePresentation(nodeId, key, value) {
    if (editGuard.current) return;
    changeDraft(current => current.id !== draft.id ? current : ({ ...current, graph: {
      ...current.graph,
      nodes: updateAddonPresentationNode(current.graph.nodes, nodeId, key, value),
    } }));
  }
  function loadDefinition(definition, isNew = false) {
    if (dirty && !window.confirm('Discard unsaved changes to this funnel?')) return;
    const next = clone(definition);
    next.layout = next.layout || { positions: {} };
    if (next.id !== draft?.id) setNodeMeasurements({});
    setDraft(next); setBaseline(isNew ? '' : draftFingerprint(next)); setSelectedId(next.graph?.entry || null);
    setSamples({}); setCheckoutNow(false); setConfirmDelete(false); setConfirmPublish(null); setSelectedConnector(null); setMessage(null); invalidatePreview();
    requestAnimationFrame(() => flowRef.current?.fitView({ padding: .25 }));
  }
  // Deep links (for example "Open funnel setup" from an event) open once.
  const openedInitial = useRef(false);
  useEffect(() => {
    if (openedInitial.current || draft) return;
    if (!initialDefinitionId && ['funnel', 'block'].includes(initialNew)) {
      openedInitial.current = true;
      loadDefinition(initialNew === 'block' ? createFunnelBlockDraft(tenantId) : createFunnelDraft(tenantId), true);
      return;
    }
    if (!initialDefinitionId) return;
    const definition = [...definitions, ...blockDefinitions].find(item => item.id === initialDefinitionId);
    if (!definition) return;
    openedInitial.current = true;
    loadDefinition(definition);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDefinitionId, initialNew, definitions, blockDefinitions, draft]);
  function goBack() {
    if (operationLock.current || (dirty && !window.confirm('Leave without saving your changes?'))) return;
    onBack();
  }
  async function duplicate() {
    if (locked || blocked || !draft?.revision || dirty || operationLock.current || !onDuplicate) return;
    operationLock.current = true; setOperation('duplicate'); setMessage(null);
    try {
      const copy = await onDuplicate(draft);
      if (!copy?.id || !copy.graph) throw new Error('The copy could not be confirmed. Reload before retrying.');
      setLocalDefinitions(current => [copy, ...current.filter(item => item.id !== copy.id)]);
      loadDefinition(copy);
      onSaved?.(copy);
      setMessage({ kind: 'success', text: `You are now editing "${copy.name}", an unpublished copy. The original is unchanged.` });
    } catch (error) { setMessage({ kind: 'error', text: `Could not duplicate. ${error?.message || 'Please retry.'}` }); }
    finally { setOperation(null); operationLock.current = false; }
  }
  function setDestination(nodeId, handle, target) {
    changeDraft(current => ({ ...current, graph: { ...current.graph, nodes: current.graph.nodes.map(node => {
      if (node.id !== nodeId) return node;
      if (handle?.startsWith('rule-')) return { ...node, rules: node.rules.map((rule, index) => index === Number(handle.slice(5)) ? { ...rule, to: target } : rule) };
      if (['accept', 'skip', 'fallback'].includes(handle)) return { ...node, [handle]: target };
      return node;
    }) } }));
  }
  function addNode(type) {
    const id = crypto.randomUUID(), checkoutId = graphNodes.find(node => node.type === (isBlock ? 'continue' : 'checkout'))?.id || '';
    if (type === 'continue') {
      // Another exit back to each linking funnel; connect routes to it as needed.
      changeDraft(current => ({ ...current, graph: { ...current.graph, nodes: [...current.graph.nodes, { id, type }] },
        layout: { ...current.layout, positions: { ...(current.layout?.positions || {}), [id]: { x: 420, y: 80 + graphNodes.length * 120 } } } }));
      setSelectedId(id); setConfirmDelete(false);
      return;
    }
    const anchor = selected && !['checkout', 'continue'].includes(selected.type) ? selected : graphNodes.find(node => node.accept === checkoutId);
    const related = selected && isPurchase(selected) ? selected : graphNodes.find(node => ['source', 'event'].includes(node.type));
    const choices = selectableEvents(catalog);
    const relatedEvent = findEvent(catalog, related?.event);
    const choice = type === 'addon' && relatedEvent?.selectable !== false ? relatedEvent
      : choices.find(event => !graphNodes.some(node => isPurchase(node) && eventKey(node.event) === eventKey(event))) || choices[0];
    const usedTickets = graphNodes.filter(node => eventKey(node.event) === eventKey(choice)).flatMap(node => node.ticketIds || []);
    const firstTicket = choice?.tickets?.find(ticket => !usedTickets.includes(ticket.id));
    const owner = graphNodes.find(item => ['source', 'event'].includes(item.type) && eventKey(item.event) === eventKey(choice));
    const destination = anchor?.type === 'condition' ? anchor.fallback : anchor?.accept;
    const next = destination || checkoutId;
    const conditionEvent = relatedEvent && relatedEvent.selectable !== false ? related.event : eventReference(choices[0], tenantId);
    const firstTier = tiers.find(tier => tier.active);
    const node = type === 'link'
      ? { id, type, blockId: blocks[0]?.id || '', accept: next }
      : type === 'checkout_stage'
      ? { id, type, accept: next }
      : type === 'membership'
      ? { id, type, ...membershipStagePatch({}, firstTier), requires: [], accept: next, skip: next }
      : type === 'condition'
      ? { id, type, rules: [{ priority: 0, match: 'all', tests: [{ event: conditionEvent, selected: true }], to: next }], fallback: next }
      : { id, type, selectionMode: graph.entryMode === 'ticket_single' ? 'single' : 'multiple', event: eventReference(choice, tenantId), ticketIds: firstTicket ? [firstTicket.id] : [], requires: type === 'addon' && owner ? [owner.id] : [], accept: next, skip: next };
    changeDraft(current => ({
      ...current,
      graph: { ...current.graph, nodes: [...current.graph.nodes.map(item => item.id !== anchor?.id ? item : item.type === 'condition' ? { ...item, fallback: id } : { ...item, accept: id }), node] },
      layout: { ...current.layout, positions: { ...(current.layout?.positions || {}), [id]: { x: 370 + (graphNodes.length % 2) * 50, y: 80 + (graphNodes.length - 2) * 150 } } },
    }));
    setSelectedId(id); setConfirmDelete(false);
  }
  async function save() {
    if (locked || blocked || !draft || problems.length || operationLock.current || !onSave) return;
    operationLock.current = true; setOperation('save'); setMessage(null);
    const submitted = clone(draft), fingerprint = draftFingerprint(draft);
    try {
      const saved = await onSave({ id: submitted.id, name: submitted.name.trim(), expectedRevision: submitted.revision, graph: submitted.graph, layout: submitted.layout });
      if (!saved || saved.id !== submitted.id || !Number.isInteger(saved.revision)) throw new Error('The save response did not include the saved definition and revision.');
      const acknowledged = { ...submitted, ...saved };
      setLocalDefinitions(current => [acknowledged, ...current.filter(item => item.id !== saved.id)]);
      // Do not rehydrate in-progress inputs from query refreshes or a late response.
      setDraft(current => current?.id === submitted.id ? { ...current, revision: saved.revision, published_version_id: saved.published_version_id ?? current.published_version_id } : current);
      setBaseline(fingerprint);
      setMessage({ kind: 'success', text: `Draft saved at revision ${saved.revision}.` });
      onSaved?.(acknowledged);
    } catch (error) { setMessage({ kind: 'error', text: `Could not save. ${describeFunnelIssue(error?.message || 'Please retry.', graph, catalog, tiers)} Your edits are still here.` }); }
    finally { setOperation(null); operationLock.current = false; }
  }
  async function publish() {
    if (locked || blocked || !draft || dirty || !draft.revision || problems.length || operationLock.current || !onPublish) return;
    operationLock.current = true; setOperation('publish'); setMessage(null);
    setConfirmPublish(null);
    try {
      const result = await onPublish({ id: draft.id, expectedRevision: draft.revision, block: isBlock });
      // Publishing need not return a definition; only adopt explicit definition metadata.
      const metadata = {
        ...(Number.isInteger(result?.revision) ? { revision: result.revision } : {}),
        ...(result?.published_version_id ? { published_version_id: result.published_version_id } : {}),
      };
      setDraft(current => ({ ...current, ...metadata }));
      setLocalDefinitions(current => current.map(item => item.id === draft.id ? { ...item, ...metadata } : item));
      if (isBlock) {
        const updated = Array.isArray(result?.updated) ? result.updated : [];
        setMessage({ kind: 'success', updated: updated.map(item => item.name || 'Unnamed funnel'), text: updated.length
          ? `Step block published. ${updated.length === 1 ? '1 funnel was' : `${updated.length} funnels were`} updated with the new steps:`
          : 'Step block published. No published funnels use it yet.' });
      } else setMessage({ kind: 'success', text: 'Saved funnel published successfully.' });
    } catch (error) { setMessage({ kind: 'error', text: `Could not publish. ${describeFunnelIssue(error?.message || 'Please retry.', graph, catalog, tiers, blocks)} Your draft has not been discarded.${isBlock ? ' No funnel was updated.' : ''}` }); }
    finally { setOperation(null); operationLock.current = false; }
  }
  // A block publication republishes every live funnel that uses it. Always read
  // current usage from the server and name those funnels before publishing;
  // cached usage can be stale after funnels are published in this session.
  async function reviewBlockPublish() {
    if (locked || blocked || !draft?.revision || dirty || problems.length || operationLock.current || !loadBlockUsage) return;
    operationLock.current = true; setOperation('checking'); setMessage(null); setConfirmPublish(null);
    try {
      const fresh = await loadBlockUsage();
      const ids = fresh?.usage?.[draft.id]?.published;
      if (!Array.isArray(ids)) throw new Error('The funnels using this step block could not be confirmed.');
      setConfirmPublish(ids.map(id => (fresh.definitions || []).find(item => item.id === id)?.name || 'Unnamed funnel'));
    } catch (error) {
      setMessage({ kind: 'error', text: `Could not check which funnels use this step block. ${error?.message || 'Please retry.'} Nothing was published.` });
    } finally { setOperation(null); operationLock.current = false; }
  }
  async function preview() {
    if (blocked || !graph || problems.length || invalidSampleQuantity || operationLock.current || !onPreview) return;
    const generation = ++requestGeneration.current;
    operationLock.current = true; setOperation('preview'); setPreviewError(null); setServerPreview(null);
    try {
      const result = await onPreview({ graph: clone(graph), ...clone(previewInput) });
      if (!result || !Array.isArray(result.route)) throw new Error('The preview response did not include a route.');
      if (generation === requestGeneration.current) setServerPreview(result);
    } catch { if (generation === requestGeneration.current) setPreviewError('Try again with the same sample answers.'); }
    finally { setOperation(null); operationLock.current = false; }
  }

  function arrange() {
    if (locked || !draft || !graphNodes.length) return;
    try {
      const positions = autoLayoutFunnel(graph, flowRef.current?.getNodes() || []);
      fitAfterLayout.current = true;
      setDraft(current => ({ ...current, layout: { ...current.layout, positions, connectors: {} } }));
      setMessage({ kind: 'success', text: 'Layout arranged; custom connector bends and label positions were reset. You can still drag steps and connectors. Save the draft to keep this layout.' });
    } catch {
      setMessage({ kind: 'error', text: 'Could not arrange this funnel. Your existing layout and edits are unchanged.' });
    }
  }

  const connections = graphConnections(graph);
  const routeIds = routeResult?.route || [];
  const nodeInRoute = node => routeIds.includes(node.id) || (node.type === 'link' && routeIds.some(id => typeof id === 'string' && id.startsWith(`${node.id}__`)));
  const nodeDetail = node => isPurchase(node) ? `${(node.ticketIds || []).length} ticket classes`
    : node.type === 'membership' ? (node.membership?.scope === 'member' ? (node.membership.recipientMode === 'attendees' ? 'Individual · each named attendee' : 'Individual · purchaser') : 'Organisation · purchaser’s organisation')
    : node.type === 'condition' ? `${(node.rules || []).length} rules · first match wins`
    : node.type === 'link' ? (findBlock(blocks, node.blockId) ? `${findBlock(blocks, node.blockId).name} · ${stepCount(linkedBlockSteps(node, blocks))}` : 'Choose a step block')
    : node.type === 'start' ? 'Purchasers arrive here from the linking funnel'
    : node.type === 'continue' ? 'Returns to the linking funnel'
    : node.type === 'checkout_stage' ? 'Pays for items chosen since the previous checkout' : 'All selected offers finish here';
  const flowNodes = graphNodes.map((node, index) => ({
    id: node.id, type: 'funnel', selected: selectedId === node.id,
    style: { width: draft?.layout?.nodeWidths?.[node.id] ?? DEFAULT_FUNNEL_STEP_WIDTH },
    ...(nodeMeasurements[node.id] ? { measured: nodeMeasurements[node.id] } : {}),
    position: draft?.layout?.positions?.[node.id] || { x: 80 + (index % 2) * 300, y: 60 + Math.floor(index / 2) * 180 },
    data: { node, locked, onWidthChange: width => updateStepWidth(node.id, width), title: nodeLabel(node, graphNodes, catalog, tiers, blocks),
       detail: nodeDetail(node),
       ports: connections.filter(edge => edge.source === node.id).map(edge => ({ id: edge.sourceHandle, label: edge.label, short: edge.sourceHandle.startsWith('rule-') ? `Rule ${Number(edge.sourceHandle.slice(5)) + 1}` : edge.label })),
      inRoute: nodeInRoute(node),
    },
  }));
  const flowEdges = connections.filter(edge => graphNodes.some(node => node.id === edge.target)).map(edge => ({
    ...edge, id: funnelConnectorKey(edge), type: 'funnelConnector', deletable: false, reconnectable: false,
    selected: selectedConnector === funnelConnectorKey(edge),
    data: { locked, layout: draft?.layout?.connectors?.[funnelConnectorKey(edge)],
      onSelect: key => { setSelectedConnector(key); setSelectedId(null); },
      onChange: value => updateConnector(funnelConnectorKey(edge), value) },
    markerEnd: { type: MarkerType.ArrowClosed, color: '#72879a' },
    style: { stroke: routeResult?.route?.some((id, i, route) => id === edge.source && route[i + 1] === edge.target) ? '#43846a' : '#8a9cab', strokeWidth: 1.5 },
    labelStyle: { fontSize: 11, fill: '#42586b' }, labelBgStyle: { fill: '#f7f9fb' },
  }));

  return <TiersContext.Provider value={tiers}><BlocksContext.Provider value={blocks}><section className="event-funnel-builder" aria-label="Event funnel builder" data-testid="event-funnel-builder">
    <div className="efb-header">
      {libraryMode ? <div>
        <Button type="button" variant="ghost" size="sm" className="efb-back" data-testid="funnel-back" disabled={operationBusy} onClick={goBack}><ArrowLeft />All funnels</Button>
        <h3 className="efb-row"><GitBranch size={19} />{draft ? (draft.name?.trim() || (isBlock ? 'Untitled step block' : 'Untitled funnel')) : 'Event funnel'}</h3>
        <p className="efb-muted">{isBlock ? 'Step block · reusable steps that funnels can link to' : 'Funnel'}{draft ? ` · ${draft.revision ? (draft.published_version_id ? 'Published' : 'Draft, not yet published') : 'New, not yet saved'}` : ''}</p>
      </div> : <div><h3 className="efb-row"><GitBranch size={19} />Event funnels</h3><p className="efb-muted">Offer parking, lunch and further events without changing each event’s identity.</p></div>}
      <div className="efb-actions">
        {!libraryMode && <Button type="button" variant="outline" size="sm" data-testid="funnel-new" disabled={locked} onClick={() => loadDefinition(createFunnelDraft(tenantId), true)}><Plus />New funnel</Button>}
        {!libraryMode && blocksAvailable && <Button type="button" variant="outline" size="sm" data-testid="funnel-new-block" disabled={locked} onClick={() => loadDefinition(createFunnelBlockDraft(tenantId), true)}><GitBranch />New step block</Button>}
        {libraryMode && onDuplicate && <Button type="button" variant="outline" size="sm" data-testid="funnel-duplicate" title={dirty ? 'Save your changes before duplicating' : !draft?.revision ? 'Save this draft before duplicating' : undefined} disabled={locked || blocked || !draft?.revision || dirty} onClick={duplicate}><Copy />{operation === 'duplicate' ? 'Duplicating…' : 'Duplicate'}</Button>}
        <Button type="button" size="sm" variant="outline" data-testid="funnel-save" disabled={locked || blocked || !draft || !!problems.length || !dirty || !onSave} onClick={save}><Save />{operation === 'save' ? 'Saving…' : 'Save draft'}</Button>
        <Button type="button" size="sm" data-testid="funnel-publish" disabled={locked || blocked || !draft?.revision || dirty || !!problems.length || !onPublish || (isBlock && !loadBlockUsage)} onClick={() => isBlock ? reviewBlockPublish() : publish()}><Upload />{operation === 'publish' ? 'Publishing…' : operation === 'checking' ? 'Checking funnels…' : 'Publish saved draft'}</Button>
      </div>
    </div>
    {unavailable && <div role="alert" className="efb-notice efb-error" data-testid="funnel-unavailable">{describeFunnelIssue(unavailable, graph, catalog, tiers)} Saving, publishing and preview are unavailable. In-progress edits are preserved.</div>}
    {confirmPublish && isBlock && <div role="alert" className="efb-notice" data-testid="funnel-block-publish-confirm">
      {confirmPublish.length ? <><p>Publishing this step block also republishes {confirmPublish.length === 1 ? 'this funnel' : `these ${confirmPublish.length} funnels`} with the new steps. Their unpublished draft edits are not published. Reservations already in progress keep the steps they started with.</p>
      <ul style={{ paddingLeft: 18, marginTop: 5 }}>{confirmPublish.map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}</ul></>
        : <p>No published funnels use this step block yet. Funnels that link to it pick up these steps when they are published.</p>}
      <div className="efb-actions" style={{ marginTop: 8 }}><Button type="button" size="sm" data-testid="funnel-block-publish-confirm-button" disabled={locked || blocked} onClick={publish}>{confirmPublish.length ? 'Publish and update funnels' : 'Publish step block'}</Button><Button type="button" size="sm" variant="outline" onClick={() => setConfirmPublish(null)}>Cancel</Button></div>
    </div>}
    {message && <div role={message.kind === 'error' ? 'alert' : 'status'} className={`efb-notice efb-${message.kind}`} data-testid="funnel-operation-message">{message.text}
      {message.updated?.length > 0 && <ul style={{ paddingLeft: 18, marginTop: 5 }} data-testid="funnel-block-publish-summary">{message.updated.map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}</ul>}</div>}
    {!libraryMode && <div className="efb-settings">
    <Field label="Saved funnel"><select data-testid="funnel-definition-choice" disabled={operationBusy} value={draft && availableDefinitions.some(item => item.id === draft.id) ? draft.id : ''} onChange={event => {
      const definition = availableDefinitions.find(item => item.id === event.target.value);
      if (definition) loadDefinition(definition);
    }}><option value="">{draft && !isBlock ? 'New unsaved funnel' : 'Select a saved funnel or create one'}</option>
      {availableDefinitions.map(item => {
        const source = item.graph?.nodes?.find(node => node.id === item.graph.entry);
        const event = findEvent(catalog, source?.event);
        const labels = source?.ticketIds?.map(id => event?.tickets?.find(ticket => ticket.id === id)?.name || 'Unavailable ticket').join(', ');
        return <option key={item.id} value={item.id}>{item.name} · {event?.title || 'Choose source event'} · {labels} · revision {item.revision}{item.published_version_id ? ' · published' : ' · draft'}</option>;
      })}
    </select></Field>
    {(blocksAvailable || blocks.length > 0) && <Field label="Saved step block"><select data-testid="funnel-block-choice" disabled={operationBusy} value={draft && isBlock && blocks.some(item => item.id === draft.id) ? draft.id : ''} onChange={event => {
      const definition = blocks.find(item => item.id === event.target.value);
      if (definition) loadDefinition(definition);
    }}><option value="">{draft && isBlock ? 'New unsaved step block' : blocks.length ? 'Select a step block' : 'No step blocks yet'}</option>
      {blocks.map(item => {
        const used = new Set([...(blockUsage[item.id]?.drafts || []), ...(blockUsage[item.id]?.published || [])]).size;
        return <option key={item.id} value={item.id}>Step block · {item.name} · {stepCount(linkedBlockSteps({ blockId: item.id }, blocks))} · used by {used} {used === 1 ? 'funnel' : 'funnels'} · revision {item.revision}{item.published_version_id ? ' · published' : ' · draft'}</option>;
      })}
    </select></Field>}
    </div>}
    {!draft ? busy ? <div className="efb-skeleton" role="status" aria-label="Loading event funnels" /> : <div className="efb-empty"><GitBranch size={28} style={{ margin: '0 auto 10px' }} /><h3>No funnel selected</h3><p className="efb-muted">Start with a source event and one checkout, then connect additional offers and conditions.</p><Button type="button" variant="outline" size="sm" style={{ marginTop: 12 }} onClick={() => loadDefinition(createFunnelDraft(tenantId), true)}>Create a funnel</Button></div> : <>
      <fieldset disabled={locked}>
        {isBlock ? <div className="efb-settings">
          <p className="efb-notice" data-testid="funnel-block-notice"><strong>Step block.</strong> Reusable steps with no entry ticket. Add it to funnels with a “Go to step block” step. Each funnel’s reservation and invoice settings apply. Steps here may require only earlier purchases in this step block.</p>
          <Field label="Step block name"><input data-testid="funnel-name" maxLength={120} value={draft.name || ''} onChange={event => changeDraft(current => ({ ...current, name: event.target.value }))} /></Field>
        </div> : <div className="efb-settings">
          <Field label="Entry routing"><select aria-label="Entry routing" value={graph.entryMode || 'legacy'}
            onChange={event => changeDraft(current => {
              const next = { ...current.graph };
              if (event.target.value === 'ticket_single') {
                next.entryMode = 'ticket_single';
                next.nodes = next.nodes.map(node => node.type === 'source' ? { ...node, selectionMode: 'single' } : node);
              } else delete next.entryMode;
              return { ...current, graph: next };
            })}>
            <option value="legacy">Legacy event-wide entry</option>
            <option value="ticket_single">Route by one initial ticket class</option>
          </select><p className="efb-muted">Changing this affects only a newly published version. Active reservations keep their original choices and expiry. Convert legacy entry explicitly before publishing other funnels for the same event.</p></Field>
          <Field label="Funnel name"><input data-testid="funnel-name" maxLength={120} value={draft.name || ''} onChange={event => changeDraft(current => ({ ...current, name: event.target.value }))} /></Field>
          <Field label="Reservation duration (seconds)"><input data-testid="funnel-reservation" type="number" min="60" max="3600" step="1" value={graph.reservationSeconds ?? ''} onChange={event => changeDraft(current => ({ ...current, graph: { ...current.graph, reservationSeconds: event.target.value === '' ? null : Number(event.target.value) } }))} /></Field>
          <Field label="Invoice mode"><select data-testid="funnel-invoice-mode" value={graph.invoiceMode || ''} onChange={event => changeDraft(current => ({ ...current, graph: { ...current.graph, invoiceMode: event.target.value } }))}>
             {!['per_event', 'consolidated'].includes(graph.invoiceMode) && <option value={graph.invoiceMode || ''}>Previously saved billing choice</option>}
            <option value="per_event">Separate invoice per event</option><option value="consolidated">Consolidated invoice</option>
          </select></Field>
        </div>}
      </fieldset>
      <div className="efb-row efb-muted"><span>{dirty ? 'Unsaved changes' : `Saved revision ${draft.revision}`}</span><span>·</span><span>{graphNodes.length} / 100 steps{funnelLinkNodes(graph).length && previewGraph ? ` (${previewNodes.length} after adding step blocks)` : ''}</span><span>·</span><span>Reservation: 60–3600 seconds</span></div>
       {problems.length > 0 ? <div className="efb-notice" data-testid="funnel-validation" role="status"><strong>Finish these details before saving or publishing</strong><ul style={{ paddingLeft: 18, marginTop: 5 }}>{problems.map(problem => <li key={problem}>{problem}</li>)}</ul></div> : <div className="efb-notice efb-success" data-testid="funnel-validation"><span className="efb-row"><CheckCircle2 size={15} />Funnel steps and event selections look good. We’ll check them again when you save or publish.</span></div>}
       <div className="efb-toolbar"><span className="efb-muted">Add after selected step</span>
        <Button type="button" variant="outline" size="sm" data-testid="funnel-lock-editing" disabled={operationBusy}
          aria-pressed={editingLocked} onClick={() => { setEditingLocked(value => !value); setConfirmDelete(false); }}>
          {editingLocked ? 'Unlock editing' : 'Lock editing'}
        </Button>
        {['event', 'addon', 'membership', 'condition', ...(isBlock ? ['continue'] : ['checkout_stage', ...(blocksAvailable ? ['link'] : [])])].map(type => <Button type="button" variant="outline" size="sm" key={type} disabled={locked || graphNodes.length >= 100} data-testid={`funnel-add-${type}`} onClick={() => addNode(type)}><Plus />{typeNames[type]}</Button>)}
        <Button type="button" variant="outline" size="sm" data-testid="funnel-auto-layout" disabled={locked || !graphNodes.length} onClick={arrange} title="Arrange steps from top to bottom; reset custom connector bends and label positions without changing routing">Auto layout</Button>
         <span className="efb-muted" role="status">{editingLocked ? 'Editing locked. Select any step to inspect it; panning, zooming and route simulation remain available.' : 'Drag steps to arrange. Select a connector to move its bends or segments; drag its label independently. Arrow keys also adjust focused controls.'}</span>
      </div>
      <div className="efb-grid">
        <div className="efb-canvas" data-testid="funnel-canvas">
          <ReactFlow key={draft.id} nodes={flowNodes} edges={flowEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={instance => { flowRef.current = instance; }} fitView fitViewOptions={{ padding: .25 }} minZoom={.15} maxZoom={2} nodesDraggable={!locked} nodesConnectable={!locked} elementsSelectable
           onEdgeClick={(_, edge) => { setSelectedConnector(edge.id); setSelectedId(null); }}
           onNodeClick={(_, node) => { setSelectedId(node.id); setSelectedConnector(null); setConfirmDelete(false); }} onPaneClick={() => { setSelectedId(null); setSelectedConnector(null); setConfirmDelete(false); }} onNodesChange={changes => {
            const dimensions = changes.filter(change => change.type === 'dimensions'
              && Number.isFinite(change.dimensions?.width) && change.dimensions.width > 0
              && Number.isFinite(change.dimensions?.height) && change.dimensions.height > 0);
            if (dimensions.length) setNodeMeasurements(current => {
              let next = current;
              for (const change of dimensions) {
                if (current[change.id]?.width === change.dimensions.width && current[change.id]?.height === change.dimensions.height) continue;
                if (next === current) next = { ...current };
                next[change.id] = { width: change.dimensions.width, height: change.dimensions.height };
              }
              return next;
            });
            if (locked) return;
            const positions = changes.filter(change => change.type === 'position' && change.position);
            const selection = changes.find(change => change.type === 'select' && change.selected);
            if (selection) setSelectedId(selection.id);
            if (positions.length) setDraft(current => ({ ...current, layout: { ...current.layout, positions: { ...(current.layout?.positions || {}), ...Object.fromEntries(positions.map(change => [change.id, change.position])) } } }));
          }} onConnect={connection => {
            if (!locked && connection.source && connection.target && connection.sourceHandle) setDestination(connection.source, connection.sourceHandle, connection.target);
           }} isValidConnection={connection => connection.source !== connection.target && !['source', 'start'].includes(graphNodes.find(node => node.id === connection.target)?.type)} deleteKeyCode={null} proOptions={{ hideAttribution: true }} aria-label="Event funnel graph">
           <Background gap={20} size={1} color="#cbd7e0" /><Controls showInteractive={false} /><MiniMap pannable zoomable nodeColor={node => node.data.inRoute ? '#83b49a' : node.data.node.type === 'condition' ? '#d8bb83' : '#a9c4d5'} />
          </ReactFlow>
        </div>
        <aside className="efb-inspector" aria-label="Selected node settings" data-testid="funnel-inspector">
          {!selected ? <div className="efb-empty"><h4>Select a node</h4><p className="efb-muted">Choose an offer, condition or checkout to inspect its configuration.</p></div> : <fieldset disabled={locked}>
             <h4>{nodeLabel(selected, graphNodes, catalog, tiers, blocks)}</h4>
            <EventFunnelStepWidth key={`width:${selected.id}`} width={draft.layout?.nodeWidths?.[selected.id] ?? DEFAULT_FUNNEL_STEP_WIDTH}
              locked={locked} onChange={width => updateStepWidth(selected.id, width)} />
             {isPurchase(selected) && <PurchaseInspector key={`inspector:${selected.id}`} node={selected} nodes={graphNodes} graph={graph} catalog={catalog} tenantId={tenantId} update={updateNode} updatePresentation={(key, value) => updatePresentation(selected.id, key, value)} locked={locked} />}
            {selected.type === 'membership' && <MembershipInspector node={selected} nodes={graphNodes} catalog={catalog} update={updateNode} />}
            {selected.type === 'condition' && <ConditionInspector node={selected} nodes={graphNodes} catalog={catalog} tenantId={tenantId} update={updateNode} restrict={!isFunnelBlock(graph)} />}
            {selected.type === 'link' && <LinkInspector key={`inspector:${selected.id}`} node={selected} nodes={graphNodes} catalog={catalog} update={updateNode} onOpen={loadDefinition} />}
            {selected.type === 'start' && <><p className="efb-muted">Purchasers arrive here from each funnel that links to this step block.</p><Destination label="Continue to" value={selected.accept} nodes={graphNodes.filter(node => node.id !== selected.id)} catalog={catalog} onChange={accept => updateNode({ accept })} /></>}
            {selected.type === 'continue' && <p className="efb-muted">Purchasers return to the linking funnel here, at the destination chosen in its “Go to step block” step.</p>}
            {selected.type === 'checkout_stage' && <>
              <p className="efb-muted">A separate payment partway through the journey. It charges only for the items chosen since the previous checkout, as its own order with its own payment method, billing details and confirmation email. Paid items are then locked and a new reservation timer starts for the next items. If nothing new was chosen, this step is skipped. The final checkout is still required.</p>
              <Field label="Name shown to purchasers (optional)"><input data-testid="funnel-stage-name" maxLength={120} value={selected.name || ''} placeholder="Example: Pay for your conference ticket" onChange={event => updateNode({ name: event.target.value || undefined })} /></Field>
              <Destination label="After payment, continue to" value={selected.accept} nodes={graphNodes.filter(node => node.id !== selected.id)} catalog={catalog} onChange={accept => updateNode({ accept })} />
              <PaymentOptionsInspector key={`payment:${selected.id}`} node={selected} update={updateNode} />
            </>}
            {selected.type === 'checkout' && <><p className="efb-muted">All routes must end at this checkout. Only eligible retained purchases are included. The reservation and invoice settings above apply to this funnel.</p>
              <PaymentOptionsInspector key={`payment:${selected.id}`} node={selected} update={updateNode} /></>}
            {!typeNames[selected.type] && <div className="efb-notice efb-error">This saved node type is not supported. Its data has been preserved.</div>}
            {!['source', 'checkout', 'start'].includes(selected.type) && <div style={{ marginTop: 20 }}>
              {!confirmDelete ? <Button type="button" variant="outline" size="sm" data-testid="funnel-delete-node" onClick={() => setConfirmDelete(true)}><Trash2 />Remove step</Button> : <div className="efb-notice efb-error" role="alert"><p>Remove this step? Other steps may still lead to an unavailable destination until you reconnect them.</p><div className="efb-actions" style={{ marginTop: 8 }}><Button type="button" variant="destructive" size="sm" onClick={() => {
                changeDraft(current => {
                  const positions = { ...(current.layout?.positions || {}) }; delete positions[selectedId];
                  return { ...current, graph: { ...current.graph, nodes: current.graph.nodes.filter(node => node.id !== selectedId) }, layout: { ...current.layout, positions } };
                });
                setSelectedId(null); setConfirmDelete(false);
              }}>Remove</Button><Button type="button" variant="outline" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button></div></div>}
            </div>}
          </fieldset>}
        </aside>
      </div>
      <section className="efb-preview" aria-label="Selection-driven route preview" data-testid="funnel-preview">
        <div className="efb-header"><div><h4>Test a route</h4><p className="efb-muted">Administrator simulation only. Enter sample ticket quantities or skip answers. Zero leaves an offer unanswered. No tickets are reserved or purchased.</p></div><Button type="button" variant="outline" size="sm" data-testid="funnel-run-preview" disabled={blocked || !!problems.length || invalidSampleQuantity || !onPreview} onClick={preview}><Play />{operation === 'preview' ? 'Checking…' : 'Check preview'}</Button></div>
        <fieldset disabled={operationBusy}>
          {!isBlock && <label className="efb-check"><input data-testid="funnel-preview-checkout-now" type="checkbox" checked={checkoutNow} onChange={event => { invalidatePreview(); setCheckoutNow(event.target.checked); }} />Simulate checkout after source only (source selection is still required)</label>}
          <div className="efb-samples">{previewNodes.filter(isPurchase).map(node => {
            const event = findEvent(catalog, node.event);
            const sample = samples[node.id] || {};
            return <div className="efb-sample" key={node.id} data-testid={`funnel-sample-${node.id}`}>
              <strong>{previewLabel(node.id)}</strong><p className="efb-muted">{typeNames[node.type]}</p>
              {(node.ticketIds || []).map(id => <label className="efb-quantity" key={id}><span>{event?.tickets?.find(ticket => ticket.id === id)?.name || 'Previously selected ticket unavailable'}</span><input aria-label={`Sample quantity for ${nodeTitle(node, catalog, tiers)} — ${event?.tickets?.find(ticket => ticket.id === id)?.name || 'unavailable ticket'}`} data-testid={`funnel-quantity-${node.id}-${id}`} type="number" min="0" step="1" disabled={sample.skip} value={sample.quantities?.[id] ?? 0} onChange={change => {
                const quantity = change.target.value;
                invalidatePreview(); setSamples(current => ({ ...current, [node.id]: { ...current[node.id],
                  quantities: { ...(node.selectionMode === 'single' && Number(quantity) > 0 ? {} : current[node.id]?.quantities), [id]: quantity } } }));
              }} /></label>)}
              {node.type !== 'source' && <label className="efb-check"><input data-testid={`funnel-skip-${node.id}`} type="checkbox" checked={!!sample.skip} onChange={change => {
                const skip = change.target.checked;
                invalidatePreview(); setSamples(current => ({ ...current, [node.id]: { ...current[node.id], skip } }));
              }} />Sample answer: skip this offer</label>}
            </div>;
          })}
          {previewNodes.filter(node => node.type === 'membership').map(node => <div className="efb-sample" key={node.id} data-testid={`funnel-sample-${node.id}`}>
            <strong>{previewLabel(node.id)}</strong><p className="efb-muted">{typeNames.membership}</p>
            <label className="efb-quantity"><span>Sample answer</span><select aria-label={`Sample answer for ${nodeTitle(node, catalog, tiers)}`} data-testid={`funnel-membership-sample-${node.id}`} value={samples[node.id]?.decision || ''} onChange={change => {
              const decision = change.target.value;
              invalidatePreview(); setSamples(current => ({ ...current, [node.id]: { decision } }));
            }}><option value="">Unanswered</option><option value="accept">Accept</option><option value="skip">Decline</option></select></label>
          </div>)}</div>
          <Button type="button" size="sm" variant="ghost" onClick={() => { invalidatePreview(); setSamples({}); setCheckoutNow(false); }}>Reset sample answers</Button>
        </fieldset>
        {previewError && <div className="efb-notice efb-error" role="alert" data-testid="funnel-preview-error">Server preview could not be completed. Sample answers are preserved; try again.</div>}
        {localPreview?.error && <div className="efb-notice" role="status">Preview unavailable: {describeFunnelIssue(localPreview.error, graph, catalog, tiers)}</div>}
        {routeResult && <div aria-live="polite" data-testid="funnel-preview-result">
          <p className="efb-muted">{serverPreview ? 'Confirmed preview' : 'Draft simulation'} · {routeResult.atCheckout ? (isBlock ? 'Continue reached' : 'Checkout reached') : 'Paused at an unanswered offer'}{funnelLinkNodes(graph).length ? ' · includes step block steps' : ''}</p>
           <ol className="efb-route" aria-label="Preview route">{routeResult.route.map((id, index) => <li key={`${id}-${index}`}>{previewLabel(id)}</li>)}</ol>
           <p className="efb-muted">{isBlock ? 'Retained in this step block' : 'Included at checkout'}: {[...(routeResult.retainedNodeIds || []), ...(routeResult.acceptedMembershipNodeIds || [])].map(previewLabel).join(', ') || 'None'}<br />Still awaiting an answer: {(routeResult.pendingNodeIds || []).map(previewLabel).join(', ') || 'None'}</p>
           {(routeResult.matchedRules || []).map(match => <p className="efb-muted" key={match.nodeId}>{previewLabel(match.nodeId)}: {match.priority == null ? 'used the required fallback' : `matched priority ${match.priority}`}</p>)}
           {(routeResult.removed || []).map(item => <p className="efb-notice" key={item.nodeId}>{previewLabel(item.nodeId)}: {describeFunnelIssue(item.reason, graph, catalog, tiers, blocks)}</p>)}
        </div>}
      </section>
    </>}
  </section></BlocksContext.Provider></TiersContext.Provider>;
}

export default function EventFunnelBuilder(props) {
  return <Builder key={props.tenantId} {...props} />;
}

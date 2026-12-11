import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import AppointmentManager from './AppointmentManager';
import AllocationPanel from './AllocationPanel';
import AssignmentControls from './AssignmentControls';
import RoundLifecycleControls from './RoundLifecycleControls';
import RoundPanelPolicy from './RoundPanelPolicy';
import CriteriaRevisionControls from './CriteriaRevisionControls';
import { useRoundAppointments, useRoundAssignments } from './useRoundAdministration';

export default function RoundOperations(props) {
  return <OperationsWorkspace key={`${props.tenant.scopeKey}:${props.round.id}`} {...props} />;
}

function OperationsWorkspace({ awardId, round, timezone, tenant, canAssign, canEdit, parentBusy, editorDirty, runCommand, onVersionChange, onRoundChange, onLifecycleChanged, onCriteriaChanged, onCriteriaUncertainChange, refreshRound, CriteriaEditor, refreshCriteria, onDirtyChange, onBusyChange }) {
  const appointmentsQuery = useRoundAppointments(tenant, round.id, canAssign);
  const assignmentsQuery = useRoundAssignments(tenant, round.id, canAssign);
  const [labels, setLabels] = useState({});
  const [appointmentDirty, setAppointmentDirty] = useState(false);
  const [allocationDirty, setAllocationDirty] = useState(false);
  const [appointmentBusy, setAppointmentBusy] = useState(false);
  const [allocationBusy, setAllocationBusy] = useState(false);
  const [assignmentDirty, setAssignmentDirty] = useState(false);
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [assignmentUncertain, setAssignmentUncertain] = useState(false);
  const [appointmentUncertain, setAppointmentUncertain] = useState(false);
  const [lifecycleDirty, setLifecycleDirty] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [lifecycleUncertain, setLifecycleUncertain] = useState(false);
  const [policyDirty, setPolicyDirty] = useState(false);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [policyUncertain, setPolicyUncertain] = useState(false);
  const [revisionDirty, setRevisionDirty] = useState(false);
  const [revisionBusy, setRevisionBusy] = useState(false);
  const [revisionUncertain, setRevisionUncertain] = useState(false);
  const incomingParentBusy = parentBusy;
  parentBusy = parentBusy || policyBusy || policyUncertain || revisionBusy || revisionUncertain;
  editorDirty = editorDirty || policyDirty || revisionDirty;
  const [starting, setStarting] = useState(false);
  const [confirmStart, setConfirmStart] = useState(false);
  const [reason, setReason] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const mounted = useRef(true);
  const callbacks = useRef({ onDirtyChange, onBusyChange, onCriteriaUncertainChange });
  callbacks.current = { onDirtyChange, onBusyChange, onCriteriaUncertainChange };
  const dirty = appointmentDirty || allocationDirty || assignmentDirty || lifecycleDirty || policyDirty || revisionDirty || Boolean(reason);
  const busy = appointmentBusy || allocationBusy || assignmentBusy || lifecycleBusy || policyBusy || revisionBusy || starting || refreshing;
  const needsRefresh = uncertain || assignmentUncertain || appointmentUncertain || lifecycleUncertain;
  useEffect(() => { callbacks.current.onDirtyChange(dirty); }, [dirty]);
  useEffect(() => { callbacks.current.onBusyChange(busy); }, [busy]);
  useEffect(() => { callbacks.current.onCriteriaUncertainChange?.(revisionUncertain); }, [revisionUncertain]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; callbacks.current.onDirtyChange(false); callbacks.current.onBusyChange(false); callbacks.current.onCriteriaUncertainChange?.(false); };
  }, []);
  const handleRefreshAll = async () => {
    if (pending.current) return;
    pending.current = true; setRefreshing(true); setError('');
    try {
      await refreshRound();
      if (canAssign) {
        const results = await Promise.all([appointmentsQuery.refetch(), assignmentsQuery.refetch()]);
        tenant.assertCurrent();
        if (results.some(result => result.error)) throw results.find(result => result.error).error;
      }
      if (mounted.current) {
        setUncertain(false); setAssignmentUncertain(false); setAppointmentUncertain(false); setLifecycleUncertain(false);
        setGeneration(value => value + 1);
        setNotice('Round data refreshed. Your local drafts were kept.');
      }
    } catch (failure) { if (mounted.current) setError(failure.message); }
    finally { pending.current = false; if (mounted.current) setRefreshing(false); }
  };
  return <div className="mt-6">
    {needsRefresh && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-4 mb-5 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-900">
      <span>This round changed or a previous update could not be confirmed. Refresh to sync the latest state while keeping your unsaved drafts.</span>
      <Button size="sm" variant="outline" disabled={parentBusy || busy} onClick={handleRefreshAll}>{refreshing ? 'Refreshing…' : 'Refresh round data'}</Button>
    </div>}
    {canAssign && <>
      <AppointmentManager round={round} timezone={timezone} tenant={tenant} appointmentsQuery={appointmentsQuery}
        disabled={parentBusy || allocationBusy || assignmentBusy || lifecycleBusy || lifecycleUncertain || starting || refreshing} reconciliationRequired={appointmentUncertain} runCommand={runCommand} labels={labels}
        onLabelsChange={(id, label) => setLabels(old => ({ ...old, [id]: label }))} onDirtyChange={setAppointmentDirty} onBusyChange={setAppointmentBusy}
        onChanged={() => setGeneration(value => value + 1)} onUncertainChange={setAppointmentUncertain} />
      <AllocationPanel awardId={awardId} round={round} tenant={tenant} appointmentsQuery={appointmentsQuery}
        disabled={parentBusy || appointmentBusy || assignmentBusy || lifecycleBusy || lifecycleUncertain || starting || refreshing || uncertain || assignmentUncertain || appointmentUncertain} labels={labels} changeGeneration={generation}
        onVersionChange={version => { onVersionChange(version); assignmentsQuery.refetch(); }} onDirtyChange={setAllocationDirty} onBusyChange={setAllocationBusy} onUncertain={() => setUncertain(true)} />
      <AssignmentControls awardId={awardId} round={round} tenant={tenant} assignmentsQuery={assignmentsQuery} appointmentsQuery={appointmentsQuery} labels={labels}
        disabled={parentBusy || appointmentBusy || allocationBusy || lifecycleBusy || lifecycleUncertain || starting || refreshing || appointmentUncertain}
        onDirtyChange={setAssignmentDirty} onBusyChange={setAssignmentBusy} onChanged={() => setGeneration(value => value + 1)} onUncertainChange={setAssignmentUncertain} />
    </>}
    {canEdit && <RoundLifecycleControls round={round} timezone={timezone} tenant={tenant} canEdit={canEdit}
      disabled={parentBusy || appointmentBusy || allocationBusy || assignmentBusy || starting || refreshing || uncertain || assignmentUncertain || appointmentUncertain}
      editorDirty={editorDirty} onRoundChange={onRoundChange} refreshRound={refreshRound}
      onChanged={() => { setGeneration(value => value + 1); onLifecycleChanged(); }}
      onDirtyChange={setLifecycleDirty} onBusyChange={setLifecycleBusy} onUncertainChange={setLifecycleUncertain} />}
    {canEdit && round.state === 'draft' && <section className="border-t mt-6 pt-5">
      <h3 className="font-semibold">Start judging</h3>
      <p className="awards-help mt-1 mb-4">Locks this round’s settings and scoring criteria and opens judging for assigned judges.</p>
      <Button disabled={parentBusy || busy || uncertain || assignmentUncertain || appointmentUncertain || lifecycleUncertain || lifecycleDirty || editorDirty || appointmentDirty || allocationDirty || assignmentDirty} onClick={() => { setReason(''); setError(''); setConfirmStart(true); }}>Start judging</Button>
      {(editorDirty || appointmentDirty || allocationDirty || assignmentDirty) && <p className="awards-help mt-2">Save or clear unsaved round changes before starting judging.</p>}
    </section>}
    {canEdit && <div className="border-t mt-6 pt-5 space-y-3">
      <details className="rounded-lg border bg-slate-50/60" open={policyDirty || policyUncertain || undefined}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700 hover:text-slate-900">
          Advanced: Appointed panel role policy <span className="font-normal text-slate-500 ml-2">Defaults: Chair proposes, Approver approves, Chair &amp; Approver discuss</span>
        </summary>
        <div className="border-t bg-white px-4 pb-4 rounded-b-lg">
          <RoundPanelPolicy round={round} tenant={tenant}
            disabled={incomingParentBusy || revisionBusy || revisionUncertain || appointmentBusy || allocationBusy || assignmentBusy || lifecycleBusy || lifecycleUncertain || starting || refreshing || uncertain || assignmentUncertain || appointmentUncertain}
            onRoundChange={onRoundChange} refreshRound={refreshRound} onDirtyChange={setPolicyDirty} onBusyChange={setPolicyBusy} onUncertainChange={setPolicyUncertain}
            onChanged={() => { setGeneration(value => value + 1); onLifecycleChanged(); }} />
        </div>
      </details>
      <details className="rounded-lg border bg-slate-50/60" open={revisionDirty || revisionUncertain || undefined}>
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700 hover:text-slate-900">
          Advanced: Post-start criteria revision <span className="font-normal text-slate-500 ml-2">Create a new rubric version and reopen assessments</span>
        </summary>
        <div className="border-t bg-white px-4 pb-4 rounded-b-lg">
          <CriteriaRevisionControls round={round} timezone={timezone} tenant={tenant} CriteriaEditor={CriteriaEditor}
            disabled={incomingParentBusy || policyBusy || policyUncertain || appointmentBusy || allocationBusy || assignmentBusy || lifecycleBusy || lifecycleUncertain || starting || refreshing || uncertain || assignmentUncertain || appointmentUncertain}
            refreshCriteria={refreshCriteria} onRoundChange={fresh => { onRoundChange(fresh); setGeneration(value => value + 1); onCriteriaChanged(); }}
            onChanged={async () => {
              setGeneration(value => value + 1); onCriteriaChanged();
              if (canAssign) {
                const result = await assignmentsQuery.refetch(); tenant.assertCurrent();
                if (result.error || !result.data) throw result.error || new Error('The revision may be saved, but current assignment records could not be refreshed.');
              }
            }}
            onDirtyChange={setRevisionDirty} onBusyChange={setRevisionBusy} onUncertainChange={setRevisionUncertain} />
        </div>
      </details>
    </div>}
    {error && <p role="alert" className="text-sm text-red-800 mt-4">{error}</p>}
    {notice && <p role="status" className="text-sm text-emerald-800 mt-4">{notice}</p>}
    <Dialog open={confirmStart} onOpenChange={open => { if (!open && !starting && !refreshing && (!reason || window.confirm('Discard your unsaved note?'))) { setConfirmStart(false); setReason(''); } }}>
      <DialogContent className="awards-workspace">
        <DialogHeader>
          <DialogTitle>Start judging for this round?</DialogTitle>
          <DialogDescription>This locks round settings and scoring criteria and opens judging for assigned judges.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={async event => {
          event.preventDefault();
          if (parentBusy || pending.current || !canEdit || editorDirty || appointmentDirty || allocationDirty || assignmentDirty || lifecycleBusy || lifecycleDirty || lifecycleUncertain || uncertain || assignmentUncertain || appointmentUncertain || round.state !== 'draft') return;
          pending.current = true; setStarting(true); setError('');
          try {
            const note = reason.trim() || 'Judging started';
            const result = await runCommand('start', round, { reason: note });
            if (result.state !== 'judging') throw new Error('Could not confirm that judging started.');
            if (mounted.current) { setConfirmStart(false); setReason(''); setNotice('Judging started. Round settings and criteria are now locked.'); }
          } catch (failure) { if (mounted.current) setError(failure.message); }
          finally { pending.current = false; if (mounted.current) setStarting(false); }
        }}>
          <Label htmlFor="round-start-reason">Note (optional)</Label>
          <Textarea id="round-start-reason" placeholder="Optional note for the audit log" maxLength={20000} value={reason} disabled={starting || refreshing} onChange={event => setReason(event.target.value)} />
          {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
          {error && <Button type="button" variant="outline" disabled={starting || refreshing} onClick={async () => {
            if (pending.current) return;
            pending.current = true; setRefreshing(true);
            try { await refreshRound(); if (mounted.current) { setUncertain(false); setError(''); } }
            catch (failure) { if (mounted.current) setError(failure.message); }
            finally { pending.current = false; if (mounted.current) setRefreshing(false); }
          }}>Refresh round data</Button>}
          {round.state !== 'draft' && <p className="awards-help">This round is already in {round.state.replaceAll('_', ' ')}.</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={starting || refreshing} onClick={() => { if (!reason || window.confirm('Discard your unsaved note?')) { setConfirmStart(false); setReason(''); } }}>Cancel</Button>
            <Button type="submit" disabled={parentBusy || starting || refreshing || !canEdit || editorDirty || appointmentDirty || allocationDirty || assignmentDirty || lifecycleBusy || lifecycleDirty || lifecycleUncertain || uncertain || assignmentUncertain || appointmentUncertain || round.state !== 'draft'}>{starting ? 'Starting…' : 'Start judging'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}

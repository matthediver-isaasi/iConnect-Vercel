// Live-only reconciliation envelope. Selection and row orchestration are shared
// with the capability-restricted Direct Debit preview.
import { supabase } from '../_lib/database.js';
import { gocardlessForTenant } from '../_lib/gocardless.js';
import { applyStatusTransition } from '../_lib/gocardlessState.js';
import { cancellationGraceUpdate } from '../_lib/gocardlessArrears.js';
import { postDdInstalmentToAccounting } from '../_lib/gocardlessAccounting.js';
import { createHeartbeatReporter, HEARTBEAT_ENV_VARS } from '../_lib/heartbeat.js';
import { processGocardlessEvent } from '../_lib/gocardlessWebhookProcessor.js';
import { reconcileDynamicCollections } from '../_lib/gocardlessDynamicCollections.js';
import { reconcileDynamicTermCompletions } from '../_lib/gocardlessDynamicCompletion.js';
import { recoverInitialCheckout } from '../_lib/formInitialCheckoutRecovery.js';
import {
  reconciliationSelection, reconciliationStages, markReconciliationFresh,
} from '../_lib/directDebitReconciliationPipeline.js';
import {
  recordReview, enforceReviewLimit, onlyTransientGoCardlessErrors, isPostGraceOverlap,
  flagPostGracePlan, clearResolvedPostGraceFlags, POST_GRACE_REVIEW_REASON,
} from '../_lib/reconciliationReview.js';

const MAX_ROWS_PER_GROUP = 100;
// This cron alone has a 300s deployment allowance. Leave 30s for audit and
// heartbeat, and stop starting rows with less than another 30s of work time.
// These are cooperative deadlines: an in-flight provider/DB write is not cancelled.
export const COLLECTION_BUDGET_MS = 180000;
export const RECONCILIATION_WORK_BUDGET_MS = 270000;
const ROW_RESERVE_MS = 30000;

function deferForBudget(results, stage) {
  results.details.push({ stage, deferred: true, reason: 'Time budget exhausted; unattempted work remains eligible for a later run' });
}

const clientCache = new Map();
async function gcFor(tenantId) {
  const key = tenantId || '__platform__';
  if (!clientCache.has(key)) clientCache.set(key, await gocardlessForTenant(tenantId || null));
  return clientCache.get(key);
}

// Only this live interpreter imports mutating clients. Operation payloads are
// constructed in the shared pipeline before any lifecycle or accounting work.
export function liveReconciliationEffects({
  db = supabase, getGc = gcFor, processEvent = processGocardlessEvent,
  transition = applyStatusTransition, postAccounting = postDdInstalmentToAccounting,
  releaseAbandonedCheckout = recoverInitialCheckout,
} = {}) {
  return {
    async perform(operation) {
      const p = operation.payload;
      switch (operation.type) {
        case 'reconciliation.update': {
          let query = db.from(p.table).update(p.values);
          for (const [key, value] of p.filters) query = query.eq(key, value);
          const { error } = await query;
          if (error) throw new Error(error.message);
          return { updated: true };
        }
        case 'reconciliation.transition': {
          if (p.entityType === 'payment_plan' && p.toStatus === 'payment_plan_cancelled' && !p.extraUpdate?.grace_expires_at) {
            try {
              const { data: planRow } = await db.from('membership_payment_plans').select('*').eq('id', p.entityId).maybeSingle();
              const graceUpdate = planRow ? await cancellationGraceUpdate({ plan: planRow, db }) : {};
              if (Object.keys(graceUpdate).length > 0) {
                return transition({ ...p, extraUpdate: { ...(p.extraUpdate || {}), ...graceUpdate } });
              }
            } catch { /* fall through to plain transition in minimal test mocks */ }
          }
          return transition(p);
        }
        case 'reconciliation.replay': return processEvent(p.event, { db, gc: await getGc(p.tenantId) });
        case 'reconciliation.accounting': return postAccounting(
          { agreement: p.agreement, paymentRow: p.paymentRow }, { db, reclaimStale: p.reclaimStale });
        case 'reconciliation.release_abandoned_checkout': return releaseAbandonedCheckout({
          db,
          tenantId: p.tenantId,
          memberId: p.memberId,
          gcForAgreement: async (agreement) => (
            getGc === gcFor
              ? gocardlessForTenant(agreement.tenant_id, { requiredEnvironment: agreement.environment })
              : getGc(agreement.tenant_id, agreement.environment)
          ),
        });
        default: throw new Error(`Unsupported reconciliation effect ${operation.type}`);
      }
    },
  };
}

async function runLiveStage(results, stage, {
  db = supabase, gcForTenant = gcFor, processEvent = processGocardlessEvent,
  now = new Date(), effects = liveReconciliationEffects({ db, getGc: gcForTenant, processEvent }),
  deadline = Infinity, clock = Date.now,
} = {}) {
  const ctx = { db, now, getGc: gcForTenant, effects };
  for (const selector of stage.selectors) {
    if (deadline - clock() < ROW_RESERVE_MS) {
      deferForBudget(results, stage.id);
      return;
    }
    const { data: rows, error } = await reconciliationSelection(db, selector, now)
      .order('updated_at', { ascending: true }).limit(MAX_ROWS_PER_GROUP);
    if (error) throw new Error(`load ${selector} failed: ${error.message}`);
    for (const row of rows || []) {
      if (deadline - clock() < ROW_RESERVE_MS) {
        deferForBudget(results, stage.id);
        return;
      }
      try {
        const outcome = await stage.run(ctx, row);
        for (const key of ['repaired', 'flagged', 'skipped']) results[key] += outcome?.[key] || 0;
        if (outcome?.repaired || outcome?.flagged) results.details.push({ [stage.scope]: row.id, stage: stage.id, ...outcome });
      } catch (cause) {
        // Live fairness write only. Preview has no cleanup writer and never
        // invokes this batch envelope or its audit/heartbeat logic.
        if (stage.id === 'stale-payments') {
          try { await markReconciliationFresh(ctx, row); }
          catch (freshnessError) { results.details.push({ payment: row.id, error: freshnessError.message }); }
        }
        if (stage.scope === 'payment' && row.plan_id && isPostGraceOverlap(cause.message)) {
          try {
            const { planId, newlyFlagged } = await flagPostGracePlan(db, row);
            recordReview(results, { newlyFlagged, payment: row.id, plan: planId, reason: POST_GRACE_REVIEW_REASON });
            continue;
          } catch (flagError) { results.details.push({ payment: row.id, warning: flagError.message }); }
        }
        results.errors++;
        results.details.push({ [stage.scope]: row.id, error: cause.message });
      }
    }
  }
}

export async function reconcileStalePayments(results, deps = {}) {
  return runLiveStage(results, reconciliationStages.find(stage => stage.id === 'stale-payments'), deps);
}

export async function runReconciliationPhases(results, {
  complete = options => reconcileDynamicTermCompletions({ db: supabase, ...options }),
  collect = options => reconcileDynamicCollections({ db: supabase, clientForTenant: gcFor, ...options }),
  stages = reconciliationStages,
  runStage = (stage, options) => runLiveStage(results, stage, options),
  clock = Date.now, deadline = clock() + RECONCILIATION_WORK_BUDGET_MS,
} = {}) {
  // Independent phases must still run after selection/RPC/outcome-write errors.
  // Preserve failure reporting: a partial run must never send a success heartbeat.
  const phases = [
    ['dynamic-completion', async () => {
      const completion = await complete({ limit: 10, budgetMs: 5000, clock });
      results.repaired += completion.completed + completion.notified;
      results.errors += completion.errors;
      results.details.push(...(completion.details || []));
    }],
    ['dynamic-collections', async () => {
      const dynamic = await collect({ limit: 100,
        budgetMs: Math.min(COLLECTION_BUDGET_MS, Math.max(0, deadline - clock())), clock });
      results.repaired += dynamic.processed;
      results.flagged += dynamic.blocked;
      results.skipped += dynamic.skipped || 0;
      results.review = (results.review || 0) + (dynamic.review || 0);
      results.newReview = (results.newReview || 0) + (dynamic.newReview || 0);
      results.errors += dynamic.errors || 0;
      results.details.push(...(dynamic.details || []));
    }],
    ...stages.map(stage => [stage.id, () => runStage(stage, { deadline, clock })]),
  ];
  for (const [stage, run] of phases) {
    if (deadline - clock() < ROW_RESERVE_MS) {
      deferForBudget(results, stage);
      continue;
    }
    try { await run(); }
    catch (error) {
      results.errors++;
      results.details.push({ stage, error: error.message });
      console.error('[cron/reconcile-gocardless] phase failed:', stage, error.message);
    }
  }
}

async function executeReconciliation(_req, res) {
  const reportHeartbeat = createHeartbeatReporter({ envVar: HEARTBEAT_ENV_VARS.gocardlessReconciliation });
  if (!supabase) {
    await reportHeartbeat(false);
    return res.status(500).json({ error: 'Database not configured' });
  }
  clientCache.clear();
  const startTime = Date.now();
  const results = { repaired: 0, flagged: 0, skipped: 0, review: 0, newReview: 0, errors: 0, details: [] };
  try {
    const { reconcileMandateReplacements } = await import('../_lib/gocardlessMandateReplacement.js');
    const replacement = await reconcileMandateReplacements({ db: supabase, clientForTenant: gcFor, limit: 1 });
    results.errors += replacement.errors;
    if (replacement.processed || replacement.errors) results.details.push({ stage: 'mandate-replacement', ...replacement });
  } catch {
    results.errors++;
    results.details.push({ stage: 'mandate-replacement', error: 'Handover requires reconciliation' });
  }
  await runReconciliationPhases(results, { deadline: startTime + RECONCILIATION_WORK_BUDGET_MS });
  try { await clearResolvedPostGraceFlags(supabase); }
  catch (error) {
    results.errors++;
    results.details.push({ stage: 'review-clearance', error: error.message });
  }
  enforceReviewLimit(results);
  const duration = Date.now() - startTime;
  try {
    const { error } = await supabase.from('scheduled_task_log').insert({
      tenant_id: null, task_name: 'gocardless_reconciliation',
      task_display_name: 'GoCardless Reconciliation', status: results.errors > 0 ? 'partial' : 'success',
      details: JSON.stringify({ ...results, duration_ms: duration }), executed_at: new Date().toISOString(),
    });
    if (error) console.error('[cron/reconcile-gocardless] failed to log run:', error.message);
  } catch (error) { console.error('[cron/reconcile-gocardless] failed to log run:', error.message); }
  // A temporary GoCardless 5xx sends nothing: the next clean run keeps the
  // monitor up, and a persistent outage still misses its grace window.
  if (!onlyTransientGoCardlessErrors(results)) await reportHeartbeat(results.errors === 0);
  return res.status(200).json({ ok: results.errors === 0, duration_ms: duration, ...results });
}

export function createReconcileGocardlessHandler({ execute = executeReconciliation } = {}) {
  return async function handler(req, res) {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) return res.status(503).json({ error: 'Cron authentication is not configured' });
    if (req.headers.authorization !== `Bearer ${cronSecret}`) return res.status(401).json({ error: 'Unauthorized' });
    return execute(req, res);
  };
}

export default createReconcileGocardlessHandler();
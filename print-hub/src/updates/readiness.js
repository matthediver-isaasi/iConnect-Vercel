// Update readiness (future managed updates; NOT an updater).
//
// Phase 1 never updates itself. This function is the rule a future updater
// (or the installer re-run by a support engineer) must respect: reliability
// during a live event comes before any software update, so an update is only
// "safe" when nothing is queued or printing and the hub has been idle for the
// configured quiet period.
export function updateReadiness({ queueDepth, lastActivityAt, config = {}, now = Date.now() }) {
  const quietMs = Math.max(0, Number(config.quietMinutesBeforeUpdate ?? 30)) * 60000;
  if (queueDepth > 0) return { safe: false, reason: `${queueDepth} job(s) queued or printing` };
  const last = lastActivityAt ? Date.parse(lastActivityAt) : NaN;
  if (Number.isFinite(last) && now - last < quietMs) {
    return { safe: false, reason: `printed within the last ${Math.round(quietMs / 60000)} minutes (event may be live)` };
  }
  return { safe: true, reason: 'idle' };
}

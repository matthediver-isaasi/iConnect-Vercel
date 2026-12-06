// Dependency-free foreground controller for the separate native app.
// The request adapter owns the selected API origin and existing authentication.
export const ANNOUNCEMENT_POLL_INTERVAL_MS = 20_000;
const base = '/api/mobile/announcements';
const sameScope = (a, b) => a?.tenantId === b.tenantId && a?.userId === b.userId;
const empty = () => ({ items: [], unreadCount: null, nextCursor: null });
const failure = (status, code) => Object.assign(new Error('Announcement inbox unavailable'), { status, code });

export function createAnnouncementInbox({
  request, scope, onChange = () => {},
  intervalMs = ANNOUNCEMENT_POLL_INTERVAL_MS,
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  if (typeof request !== 'function' || ![scope?.tenantId, scope?.userId]
    .every(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)))
    throw new Error('A request adapter and verified login scope are required');
  if (!Number.isFinite(intervalMs) || intervalMs < ANNOUNCEMENT_POLL_INTERVAL_MS)
    throw new Error('Announcement polling must be at least 20 seconds apart');
  scope = { tenantId: scope.tenantId, userId: scope.userId };
  let state = { status: 'idle', refreshing: false, error: null, ...empty() };
  let active = false, disposed = false, generation = 0, timer = null, pending = null, controller = null;
  const snapshot = () => ({
    ...state, scope: { ...scope }, error: state.error && { ...state.error },
    items: state.items.map(item => ({ ...item })),
  });
  const emit = patch => { state = { ...state, ...patch }; onChange(snapshot()); };
  const cancel = () => {
    generation++;
    if (timer !== null) clearTimer(timer);
    timer = null;
    controller?.abort();
    controller = null;
    pending = null;
  };
  const refresh = () => {
    if (disposed || !active) return Promise.resolve(snapshot());
    if (pending) return pending;
    if (timer !== null) clearTimer(timer);
    timer = null;
    const current = generation;
    const abort = new AbortController();
    controller = abort;
    const valid = () => !disposed && active && generation === current;
    const read = async path => {
      const response = await request({ method: 'GET', path, signal: abort.signal });
      if (!valid()) return null;
      if (!sameScope(response?.data?.scope, scope))
        throw failure(403, 'ANNOUNCEMENT_SCOPE_MISMATCH');
      return response.data;
    };
    emit({ refreshing: true, error: null, ...(state.unreadCount === null ? { status: 'loading' } : {}) });
    pending = (async () => {
      try {
        const capabilities = await read(`${base}?action=capabilities`);
        if (!valid()) return;
        // Push readiness is deliberately irrelevant to inbox availability.
        if (capabilities.eventAnnouncementsV1 !== true) {
          active = false;
          emit({ status: 'unsupported', ...empty() });
          return;
        }
        const feed = await read(`${base}?action=list&limit=20`);
        if (!valid()) return;
        if (!Array.isArray(feed.items) || !Number.isSafeInteger(feed.unreadCount) || feed.unreadCount < 0
          || !(feed.nextCursor === null || typeof feed.nextCursor === 'string'))
          throw failure(503, 'ANNOUNCEMENT_INVALID_RESPONSE');
        emit({ status: 'ready', items: feed.items.map(item => ({ ...item })),
          unreadCount: feed.unreadCount, nextCursor: feed.nextCursor });
      } catch (error) {
        if (!valid()) return;
        const status = Number(error?.status) || null;
        if ([401, 403, 404, 405, 501].includes(status)) {
          active = false;
          emit({ status: status === 401 ? 'signed_out' : status === 403 ? 'forbidden' : 'unsupported',
            error: { status, code: 'ANNOUNCEMENT_ACCESS_UNAVAILABLE' }, ...empty() });
        } else {
          // Temporary failures must not erase a successfully loaded inbox.
          emit({ status: 'error', error: { status, code: 'ANNOUNCEMENT_REFRESH_FAILED' } });
        }
      } finally {
        if (!disposed && generation === current) {
          pending = null;
          controller = null;
          emit({ refreshing: false });
          if (active) timer = setTimer(() => { timer = null; void refresh(); }, intervalMs);
        }
      }
    })();
    return pending.then(snapshot);
  };
  return {
    snapshot, refresh,
    setActive(value) {
      if (disposed) return Promise.resolve(snapshot());
      value = value === true;
      if (value === active) return pending ? pending.then(snapshot) : Promise.resolve(snapshot());
      active = value;
      cancel();
      if (active) return refresh();
      emit({ refreshing: false });
      return Promise.resolve(snapshot());
    },
    dispose() {
      if (disposed) return;
      active = false;
      disposed = true;
      cancel();
      emit({ status: 'idle', refreshing: false, error: null, ...empty() });
    },
  };
}

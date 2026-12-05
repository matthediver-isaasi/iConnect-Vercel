import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import './FunnelStepReveal.css';

const PendingContext = createContext(null);

// Each mounted loader owns its registration; a lazy fallback cannot clear a
// different descendant's outstanding work when it unmounts.
export function useFunnelStepLoading(loading) {
  const register = useContext(PendingContext);
  const id = useId();
  React.useLayoutEffect(() => {
    register?.(id, Boolean(loading));
    return () => register?.(id, false);
  }, [register, id, loading]);
}

export function isFunnelStepQuery(query, eventId) {
  if (!eventId) return false;
  const keys = query.queryKey?.flat(Infinity) || [];
  if (keys.includes(eventId)) return true;
  // These shared presentation queries omit eventId from their cache key.
  // Do not wait on unrelated app requests, mutations or invoice progress.
  return ['public-system-settings', '/api/public/system-settings',
    'public-webinar-join-link-settings', '/api/zoom/webinars', '/api/zoom/meetings',
    'event-speakers', 'complex-event-speakers'].includes(keys[0])
    || (keys[0] === 'canvas' && keys[1] === 'complex-event-speakers');
}

function imageReady(image, signal) {
  if (image.loading === 'lazy') image.loading = 'eager';
  if (image.complete) return image.decode?.().catch(() => {}) || Promise.resolve();
  return new Promise(resolve => {
    const finish = () => {
      image.removeEventListener('load', finish);
      image.removeEventListener('error', finish);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    image.addEventListener('load', finish);
    image.addEventListener('error', finish);
    signal.addEventListener('abort', finish, { once: true });
    if (image.complete || signal.aborted) finish();
  }).then(() => signal.aborted ? undefined : image.decode?.().catch(() => {}));
}
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));

/** Mount once offscreen at the destination width, then reveal in one commit. */
export default function FunnelStepReveal({ children, eventId, wide, onReady }) {
  const [revealed, setRevealed] = useState(false);
  const client = useQueryClient();
  const [pendingCount, setPendingCount] = useState(0);
  const pending = useRef(new Set());
  const content = useRef(null);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const fetching = useIsFetching({ predicate: query => !revealed && isFunnelStepQuery(query, eventId) });
  const register = useCallback((id, loading) => {
    const had = pending.current.has(id);
    if (had === loading) return;
    if (loading) pending.current.add(id); else pending.current.delete(id);
    setPendingCount(pending.current.size);
  }, []);

  useEffect(() => {
    if (revealed || pendingCount || fetching || !content.current) return undefined;
    const controller = new AbortController();
    let changed = 0;
    const root = content.current;
    const observer = new MutationObserver(() => { changed += 1; });
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
    async function settle() {
      while (!controller.signal.aborted) {
        const version = changed;
        await document.fonts?.ready;
        await Promise.all([...root.querySelectorAll('img')].map(img => imageReady(img, controller.signal)));
        // Dependent queries and React effects get a chance to register before
        // deciding the mounted tree is ready. This is not a timing-only reveal.
        await frame(); await frame();
        if (controller.signal.aborted || pending.current.size || client.getQueryCache().getAll()
          .some(query => query.state.fetchStatus === 'fetching' && isFunnelStepQuery(query, eventId))) return;
        if (version !== changed) continue;
        setRevealed(true);
        readyRef.current?.();
        return;
      }
    }
    void settle();
    return () => { controller.abort(); observer.disconnect(); };
  }, [revealed, pendingCount, fetching]);

  return <PendingContext.Provider value={register}>
    <div className={revealed ? undefined : 'funnel-step-reveal'} aria-busy={!revealed}
      data-testid="funnel-step-reveal" data-ready={revealed}>
      {!revealed && <div className="funnel-step-loading" role="status">
        <span className="funnel-progress-spinner" aria-hidden="true" />
        <p>Loading your options…</p>
      </div>}
      <div ref={content} className={revealed ? undefined : 'funnel-step-staging'}
        data-wide={wide || undefined} inert={!revealed ? '' : undefined} aria-hidden={!revealed || undefined}>
        {children}
      </div>
    </div>
  </PendingContext.Provider>;
}

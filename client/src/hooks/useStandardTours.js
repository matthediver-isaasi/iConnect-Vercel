import { useQuery, useQueryClient } from '@tanstack/react-query';

export const START_TOUR_EVENT = 'iconnect:start-tour';
export const startTour = (area) => window.dispatchEvent(new CustomEvent(START_TOUR_EVENT, { detail: { area } }));

// A backup for this browser, used if saving fails or is not available yet.
const localKey = (viewer) => `tours-seen:${viewer}`;
export function readLocalSeen(viewer) {
  try { return JSON.parse(localStorage.getItem(localKey(viewer))) || {}; } catch { return {}; }
}

export function useStandardTours({ area, viewer, enabled }) {
  const queryClient = useQueryClient();
  const queryKey = ['standard-tours', area, viewer];
  const { data } = useQuery({
    queryKey,
    enabled: Boolean(enabled && viewer),
    queryFn: async () => {
      const response = await fetch(`/api/tenant/tours?area=${area}`, { credentials: 'include' });
      return response.ok ? response.json() : null;
    },
    retry: false,
    staleTime: 5 * 60_000,
  });
  const tours = (enabled && data?.tours) || [];
  const remember = (tour, status) => {
    const seen = { ...readLocalSeen(viewer), [tour.key]: tour.version };
    try { localStorage.setItem(localKey(viewer), JSON.stringify(seen)); } catch { /* private browsing */ }
    queryClient.setQueryData(queryKey, (current) => current && { ...current, seen: { ...current.seen, [tour.key]: tour.version } });
    fetch('/api/tenant/tours', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tour: tour.key, status }),
      keepalive: true,
    }).catch(() => {});
  };
  return { tours, seen: data?.seen, remember };
}

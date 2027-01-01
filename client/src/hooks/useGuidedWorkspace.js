import { useQuery } from '@tanstack/react-query';

/**
 * Whether this is a new (self-serve) workspace. Those use the standard tours, so
 * the older Page Tour button and tour editor are hidden from them.
 */
export function useGuidedWorkspace({ enabled = true } = {}) {
  const { data, isLoading } = useQuery({
    queryKey: ['standard-tours', 'guided'],
    enabled,
    queryFn: async () => {
      const response = await fetch('/api/tenant/tours', { credentials: 'include' });
      return response.ok ? response.json() : null;
    },
    retry: false,
    staleTime: 5 * 60_000,
  });
  return { guided: Boolean(data?.guided), isLoading };
}

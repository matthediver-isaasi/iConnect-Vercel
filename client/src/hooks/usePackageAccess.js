import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { publicClient } from '@/api/publicClient';
import { featureForScreen } from '@shared/packageScreens.js';

const NONE = { missing: [], isAdmin: false };

export function usePackageAccess() {
  const { data = NONE } = useQuery({
    queryKey: ['package-access'],
    queryFn: async () => {
      // Visitors on a shared address name their organisation this way.
      const slug = publicClient.getTenantSlug?.();
      const response = await fetch(`/api/tenant/package-access${slug ? `?tenant=${encodeURIComponent(slug)}` : ''}`, { credentials: 'include' });
      const body = response.ok ? await response.json() : null;
      return Array.isArray(body?.missing) ? body : NONE;
    },
    staleTime: 60 * 1000,
  });
  const lacks = useCallback((feature) => data.missing.includes(feature), [data]);
  const isLocked = useCallback((url) => {
    const feature = featureForScreen(url);
    return feature && data.missing.includes(feature) ? feature : null;
  }, [data]);
  const levelFor = useCallback((feature) => data.levels?.[feature] || null, [data]);
  return { isLocked, lacks, levelFor, isAdmin: data.isAdmin === true, paused: data.paused === true, billing: data.billing || null };
}

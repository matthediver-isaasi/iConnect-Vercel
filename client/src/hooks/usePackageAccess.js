import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { featureForScreen } from '@shared/packageScreens.js';

const NONE = { missing: [], isAdmin: false };

export function usePackageAccess() {
  const { data = NONE } = useQuery({
    queryKey: ['package-access'],
    queryFn: async () => {
      const response = await fetch('/api/tenant/package-access', { credentials: 'include' });
      return response.ok ? response.json() : NONE;
    },
    staleTime: 60 * 1000,
  });
  const isLocked = useCallback((url) => {
    const feature = featureForScreen(url);
    return feature && data.missing.includes(feature) ? feature : null;
  }, [data]);
  return { isLocked, isAdmin: data.isAdmin === true };
}

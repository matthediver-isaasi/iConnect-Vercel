import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { publicClient } from '@/api/publicClient';
import { useLayoutContext } from '@/contexts/LayoutContext';
import { useMemberAccess } from '@/hooks/useMemberAccess';
import { resolveEnabledShareIds } from '@/lib/resourceSharePlatforms';

// The current tenant's resource settings for members and guests. Call once per
// page/block and pass `enabledSocialIcons` to the cards. Nothing is offered
// while loading, so a switched-off platform never flashes up.
export function useResourceShareSettings({ enabled = true } = {}) {
  const { memberInfo } = useMemberAccess();
  const { authResolved, sessionValidated } = useLayoutContext();
  const authenticated = !!(authResolved && sessionValidated && memberInfo?.id);

  const memberQuery = useQuery({
    queryKey: ['resourceAuthorSettings'],
    queryFn: async () => {
      const settings = await base44.entities.ResourceAuthorSettings.list();
      return settings[0] || null;
    },
    enabled: enabled && authenticated,
    staleTime: 5 * 60 * 1000,
  });
  const guestQuery = useQuery({
    queryKey: ['public-resource-author-settings'],
    queryFn: () => publicClient.getResourceAuthorSettings(),
    enabled: enabled && !!authResolved && !authenticated,
    staleTime: 5 * 60 * 1000,
  });

  const { data: settings, isPending } = authenticated ? memberQuery : guestQuery;
  return {
    settings,
    enabledSocialIcons: isPending ? [] : resolveEnabledShareIds(settings?.enabled_social_icons),
  };
}

import { useQuery } from '@tanstack/react-query';
import { adminFetch } from '@/lib/adminFetch';

export function useOrganisationMemberTimestamps({ organizationId, tenantId, viewerId, enabled }) {
  return useQuery({
    queryKey: ['organisation-member-timestamps', tenantId, viewerId, organizationId],
    enabled: enabled && !!organizationId && !!tenantId,
    retry: false,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ organizationId, includeDisabled: 'true', view: 'timestamps' });
      const response = await adminFetch(`/api/crm/organisation-engagement?${params}`, { signal }, tenantId);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Member timestamps failed to load');
      return { ...body, byMember: Object.fromEntries(body.rows.map(row => [row.id, row.timestamp])) };
    },
  });
}

export function OrganisationTimestampHeading({ query }) {
  return <span>{query.data?.label || 'Last platform activity'}</span>;
}

export function OrganisationMemberTimestamp({ query, memberId }) {
  if (query.isFetching || query.isPending) return <span role="status">Loading…</span>;
  if (query.isError) return <span>Failed to load</span>;
  const value = query.data?.byMember?.[memberId];
  if (!value) return <span>Not recorded</span>;
  const date = new Date(value);
  return Number.isFinite(+date) ? <time dateTime={value} title={query.data.explanation}>
    {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(date)} UTC
  </time> : <span>Not recorded</span>;
}

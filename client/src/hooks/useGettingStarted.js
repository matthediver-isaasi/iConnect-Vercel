import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

const ENDPOINT = "/api/admin/onboarding-checklist";

export async function readJson(response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Something went wrong. Please try again.");
  return body;
}

/**
 * The workspace's guide, or null. Only ask for authorised administrators:
 * `enabled` must be false for ordinary members, visitors and member previews.
 * `path` changes re-check progress, so finished tasks tick themselves.
 */
export function useGettingStarted({ memberId, enabled, path }) {
  const queryClient = useQueryClient();
  const queryKey = ["getting-started", memberId];

  const query = useQuery({
    queryKey,
    enabled: Boolean(enabled && memberId),
    queryFn: async () => (await readJson(await fetch(`${ENDPOINT}?view=guide`, { credentials: "include" }))).guide,
    retry: false,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => (state.data && !state.data.complete ? 30_000 : false),
  });

  const guide = (enabled && query.data) || null;
  const { refetch } = query;
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current === path) return;
    lastPath.current = path;
    if (guide) refetch();
  }, [path, guide, refetch]);

  const update = useMutation({
    mutationFn: async (body) => (await readJson(await fetch(ENDPOINT, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }))).guide,
    onMutate: async (body) => {
      if (body.action !== "minimise") return;
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData(queryKey, (current) => current && { ...current, minimised: body.minimised });
    },
    onSuccess: (next) => queryClient.setQueryData(queryKey, next),
    onError: () => queryClient.invalidateQueries({ queryKey }),
  });

  return { guide, isLoading: query.isLoading, isError: query.isError, refetch, update };
}

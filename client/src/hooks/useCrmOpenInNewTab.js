import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { base44, getActiveTenantId, subscribeToActiveTenantId } from '@/api/base44Client';
import { toast as defaultToast } from '@/components/ui/use-toast';
import {
  CRM_OPEN_IN_NEW_TAB_DEFAULT,
  CRM_OPEN_IN_NEW_TAB_DESCRIPTION,
  crmOpenInNewTabPreferenceKey,
  parseOpenInNewTabValue,
  readLocalOpenInNewTab,
  serializeOpenInNewTabValue,
  writeLocalOpenInNewTab,
} from './crmOpenInNewTabHelpers.mjs';

export {
  crmOpenInNewTabPreferenceKey,
  crmOpenInNewTabStorageKey,
  navigateToCrmRecord,
  shouldOpenInNewTab,
} from './crmOpenInNewTabHelpers.mjs';

export function useCrmOpenInNewTab({
  memberId,
  tenantId,
  enabled = true,
  toastFn = defaultToast,
} = {}) {
  const queryClient = useQueryClient();
  const activeTenant = useSyncExternalStore(subscribeToActiveTenantId, getActiveTenantId, () => null);
  const effectiveTenantId = tenantId || activeTenant || null;
  const prefKey = crmOpenInNewTabPreferenceKey(memberId);

  const queryKey = useMemo(
    () => ['crm-open-in-new-tab', effectiveTenantId, prefKey],
    [effectiveTenantId, prefKey],
  );
  const identity = JSON.stringify(queryKey);
  const identityRef = useRef(identity);
  identityRef.current = identity;

  // Per-identity tracking so serialized rapid toggles share the created row id
  // and rollback restores the last server-confirmed value without clobbering
  // newer queued toggles or another tenant's cache.
  const rowIdByIdentityRef = useRef(new Map());
  const loadedByIdentityRef = useRef(new Set());
  const seqByIdentityRef = useRef(new Map());
  const confirmedByIdentityRef = useRef(new Map());
  const inFlightByIdentityRef = useRef(new Map());

  const localHydratedValue = useMemo(
    () => readLocalOpenInNewTab(effectiveTenantId, memberId),
    [effectiveTenantId, memberId],
  );

  const { data, isSuccess } = useQuery({
    queryKey,
    enabled: enabled && !!prefKey,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async ({ signal }) => {
      const settings = await base44.entities.SystemSettings.list({
        filter: { setting_key: prefKey },
        limit: 1,
        signal,
      });
      if (!Array.isArray(settings)) {
        throw new Error('Unable to read open-in-new-tab preference');
      }
      const row = settings.find((s) => s.setting_key === prefKey) || settings[0] || null;
      const openInNewTab = row
        ? parseOpenInNewTabValue(row.setting_value, CRM_OPEN_IN_NEW_TAB_DEFAULT)
        : CRM_OPEN_IN_NEW_TAB_DEFAULT;
      const rowId = row?.id || null;
      rowIdByIdentityRef.current.set(identity, rowId);
      loadedByIdentityRef.current.add(identity);
      confirmedByIdentityRef.current.set(identity, openInNewTab);
      writeLocalOpenInNewTab(effectiveTenantId, memberId, openInNewTab);
      return { id: rowId, openInNewTab, loaded: true };
    },
  });

  const openInNewTab =
    typeof data?.openInNewTab === 'boolean'
      ? data.openInNewTab
      : localHydratedValue !== null
        ? localHydratedValue
        : CRM_OPEN_IN_NEW_TAB_DEFAULT;

  const persistMutation = useMutation({
    // Serialize rapid toggles for the same user/tenant so concurrent saves
    // cannot race and create duplicate SystemSettings rows.
    scope: { id: identity },
    mutationFn: async ({
      nextValue,
      cacheKey,
      preferenceKey,
      sourceIdentity,
      sourceTenantId,
      sourceMemberId,
    }) => {
      if (identityRef.current !== sourceIdentity) {
        throw new Error('User context changed before saving preference');
      }
      const cached = queryClient.getQueryData(cacheKey);
      let rowId = rowIdByIdentityRef.current.get(sourceIdentity) ?? cached?.id ?? null;

      if (!rowId && !loadedByIdentityRef.current.has(sourceIdentity) && !cached?.loaded) {
        const existing = await base44.entities.SystemSettings.list({
          filter: { setting_key: preferenceKey },
          limit: 1,
        });
        if (Array.isArray(existing)) {
          const found = existing.find((s) => s.setting_key === preferenceKey) || existing[0] || null;
          rowId = found?.id || null;
          rowIdByIdentityRef.current.set(sourceIdentity, rowId);
          loadedByIdentityRef.current.add(sourceIdentity);
        }
      }

      const settingValue = serializeOpenInNewTabValue(nextValue);
      if (rowId) {
        await base44.entities.SystemSettings.update(rowId, {
          setting_value: settingValue,
        });
      } else {
        const created = await base44.entities.SystemSettings.create({
          setting_key: preferenceKey,
          setting_value: settingValue,
          description: CRM_OPEN_IN_NEW_TAB_DESCRIPTION,
        });
        if (!created?.id) {
          throw new Error('Unable to save open-in-new-tab preference');
        }
        rowId = created.id;
      }

      rowIdByIdentityRef.current.set(sourceIdentity, rowId);
      loadedByIdentityRef.current.add(sourceIdentity);
      confirmedByIdentityRef.current.set(sourceIdentity, nextValue);
      writeLocalOpenInNewTab(sourceTenantId, sourceMemberId, nextValue);

      return { id: rowId, openInNewTab: nextValue, loaded: true };
    },
    onSuccess: (saved, variables) => {
      const { cacheKey, sourceIdentity, seq } = variables;
      const isLatest = seqByIdentityRef.current.get(sourceIdentity) === seq;
      queryClient.setQueryData(cacheKey, (prev) => ({
        id: saved.id,
        loaded: true,
        openInNewTab: isLatest
          ? saved.openInNewTab
          : (typeof prev?.openInNewTab === 'boolean' ? prev.openInNewTab : saved.openInNewTab),
      }));
    },
    onError: (_error, variables) => {
      const { cacheKey, sourceIdentity, sourceTenantId, sourceMemberId, seq, fallbackValue } = variables;
      const isLatest = seqByIdentityRef.current.get(sourceIdentity) === seq;
      if (isLatest) {
        const confirmed = confirmedByIdentityRef.current.has(sourceIdentity)
          ? confirmedByIdentityRef.current.get(sourceIdentity)
          : fallbackValue;
        const rowId = rowIdByIdentityRef.current.get(sourceIdentity) ?? null;
        queryClient.setQueryData(cacheKey, (prev) => ({
          id: rowId ?? prev?.id ?? null,
          loaded: prev?.loaded ?? loadedByIdentityRef.current.has(sourceIdentity),
          openInNewTab: confirmed,
        }));
        writeLocalOpenInNewTab(sourceTenantId, sourceMemberId, confirmed);
      }
      if (typeof toastFn === 'function') {
        toastFn({
          title: 'Could not save preference',
          description: 'Your "Open in new tab" setting could not be saved. Please try again.',
          variant: 'destructive',
        });
      }
    },
    onSettled: (_data, _error, variables) => {
      const count = (inFlightByIdentityRef.current.get(variables.sourceIdentity) || 1) - 1;
      if (count <= 0) {
        inFlightByIdentityRef.current.delete(variables.sourceIdentity);
      } else {
        inFlightByIdentityRef.current.set(variables.sourceIdentity, count);
      }
    },
  });

  const setOpenInNewTab = useCallback(
    (next) => {
      if (!prefKey) return Promise.resolve(openInNewTab);
      const nextValue = Boolean(next);
      const prevCached = queryClient.getQueryData(queryKey);
      const currentValue =
        typeof prevCached?.openInNewTab === 'boolean'
          ? prevCached.openInNewTab
          : localHydratedValue !== null
            ? localHydratedValue
            : CRM_OPEN_IN_NEW_TAB_DEFAULT;

      if (!inFlightByIdentityRef.current.get(identity)) {
        if (!confirmedByIdentityRef.current.has(identity)) {
          confirmedByIdentityRef.current.set(identity, currentValue);
        }
      }
      inFlightByIdentityRef.current.set(
        identity,
        (inFlightByIdentityRef.current.get(identity) || 0) + 1,
      );

      const seq = (seqByIdentityRef.current.get(identity) || 0) + 1;
      seqByIdentityRef.current.set(identity, seq);

      // Cancel any in-flight initial read so it cannot overwrite the optimistic toggle.
      queryClient.cancelQueries({ queryKey });

      queryClient.setQueryData(queryKey, (prev) => ({
        id: rowIdByIdentityRef.current.get(identity) ?? prev?.id ?? null,
        loaded: prev?.loaded ?? loadedByIdentityRef.current.has(identity),
        openInNewTab: nextValue,
      }));
      writeLocalOpenInNewTab(effectiveTenantId, memberId, nextValue);

      return persistMutation
        .mutateAsync({
          nextValue,
          cacheKey: queryKey,
          preferenceKey: prefKey,
          sourceIdentity: identity,
          sourceTenantId: effectiveTenantId,
          sourceMemberId: memberId,
          seq,
          fallbackValue: currentValue,
        })
        .catch(() => {
          // Error rollback and toast are handled in onError; swallow rejection
          // so Switch onCheckedChange callers never trigger unhandled rejections.
        });
    },
    [prefKey, openInNewTab, queryClient, queryKey, localHydratedValue, identity, effectiveTenantId, memberId, persistMutation],
  );

  return {
    openInNewTab,
    setOpenInNewTab,
    isLoaded: isSuccess,
    isSaving: persistMutation.isPending,
  };
}

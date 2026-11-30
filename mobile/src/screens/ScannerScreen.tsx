import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useQuery } from '@tanstack/react-query';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Button } from '@/components/Button';
import { AttendeeDetails } from '@/components/AttendeeDetails';
import { BadgeStatusPanel } from '@/components/BadgeStatusPanel';
import { ReprintModal } from '@/components/ReprintModal';
import { StationStatus } from '@/components/StationStatus';
import { useAuth } from '@/context/AuthContext';
import { useBadgeJob } from '@/hooks/useBadgeJob';
import { usePrintStations } from '@/hooks/usePrintStations';
import {
  ApiError,
  getDashboard,
  markAttended,
  printBadge,
  reprintBadge,
  resolveStationQr,
  resolveToken,
  retryPrintJob,
  undoAttended,
} from '@/lib/api';
import {
  checkinGate,
  checkinHeadline,
  classifyScan,
  createScanGeneration,
  describeBadge,
  normalizePrintJob,
  type CheckinGate,
} from '@/lib/printStation';
import { COUNTER_POLL_INTERVAL_MS } from '@/config';
import { colors, radius, spacing } from '@/theme';
import type { CheckinPrintResult, PrintStation, ReprintMode, ResolvedCheckin } from '@/types';
import type { RootStackParamList } from '@/navigation/types';

type Props = NativeStackScreenProps<RootStackParamList, 'Scanner'>;

type StationNotice =
  | { kind: 'selected'; station: PrintStation }
  | { kind: 'error'; title: string; message: string; offerChoose?: boolean; offerRetrySettings?: boolean };

function formatDate(value?: string | null): string {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return value;
  }
}

function attendeeName(r: ResolvedCheckin): string {
  const a = r.attendee?.first_name?.trim() || '';
  const b = r.attendee?.last_name?.trim() || '';
  return [a, b].filter(Boolean).join(' ') || 'Attendee';
}

export function ScannerScreen({ navigation, route }: Props) {
  const ctx = route.params;
  const { eventId, eventType, eventTitle, sessionId, sessionTitle } = ctx;
  const { token, handleUnauthorized } = useAuth();
  const [permission, requestPermission] = useCameraPermissions();

  // Scan / resolve state.
  const [resolved, setResolved] = useState<ResolvedCheckin | null>(null);
  const [resolving, setResolving] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [undoOpen, setUndoOpen] = useState(false);
  const [undoReason, setUndoReason] = useState('');
  // Guards repeated barcode callbacks while we process one scan.
  const lockedRef = useRef(false);

  // Badge printing state, always kept separate from the check-in result.
  const printing = usePrintStations(eventId, eventType, { poll: true });
  const { config, station } = printing;
  const [justMarked, setJustMarked] = useState(false);
  const [printResult, setPrintResult] = useState<CheckinPrintResult | null>(null);
  const badge = useBadgeJob();
  const setBadgeJob = badge.setJob;
  const [badgeBusy, setBadgeBusy] = useState(false);
  const [badgeActionError, setBadgeActionError] = useState<string | null>(null);
  const [reprintOpen, setReprintOpen] = useState(false);
  const [stationNotice, setStationNotice] = useState<StationNotice | null>(null);

  const onApiError = useCallback(
    (err: unknown, fallback: string): string => {
      if (err instanceof ApiError) {
        if (err.status === 401) handleUnauthorized();
        return err.message;
      }
      return fallback;
    },
    [handleUnauthorized]
  );

  const counter = useQuery({
    queryKey: ['dashboard', eventId, eventType, sessionId ?? 'all'],
    queryFn: async () => {
      try {
        return await getDashboard(token!, { eventId, eventType, sessionId });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) handleUnauthorized();
        throw err;
      }
    },
    enabled: !!token,
    refetchInterval: COUNTER_POLL_INTERVAL_MS,
  });

  const counts = counter.data?.counts;

  // Attendee check-in cannot start (or be marked) until the printing settings
  // are known and, when the event requires one, a current station is chosen.
  const stationRequired = !!config?.settings.requireStation;
  const gate = checkinGate({ state: printing.state, config, station });

  // Results of async work are applied only to the scan they started from.
  const scanGen = useRef(createScanGeneration()).current;

  const chooseStation = useCallback(() => {
    navigation.navigate('StationSelect', { ...ctx, mode: 'change' });
  }, [navigation, ctx]);

  const resetScan = useCallback(() => {
    scanGen.next();
    setResolved(null);
    setScanError(null);
    setResolving(false);
    setActionBusy(false);
    setUndoOpen(false);
    setUndoReason('');
    setJustMarked(false);
    setPrintResult(null);
    setBadgeJob(null);
    setBadgeBusy(false);
    setBadgeActionError(null);
    setReprintOpen(false);
    setStationNotice(null);
    lockedRef.current = false;
  }, [setBadgeJob, scanGen]);

  /** Explains why check-in is blocked; null when it may proceed. */
  const gateNotice = useCallback(
    (g: CheckinGate): StationNotice | null => {
      switch (g) {
        case 'loading':
          return {
            kind: 'error',
            title: 'One moment',
            message: "Still checking this event's badge printing settings. Scan again in a moment. Nobody was checked in.",
          };
        case 'settings_unknown':
          return {
            kind: 'error',
            title: 'Badge printing settings unavailable',
            message:
              "Could not load this event's badge printing settings, so it is not known whether a Print Station is required. Check the connection and try again. Nobody was checked in.",
            offerRetrySettings: true,
          };
        case 'station_required':
          return {
            kind: 'error',
            title: 'Choose a Print Station first',
            message:
              'This event requires a Print Station. Scan the desk QR code or choose a station, then scan the attendee again. Nobody was checked in.',
            offerChoose: true,
          };
        default:
          return null;
      }
    },
    []
  );

  const handleStationScan = useCallback(
    async (code: string, gen: number) => {
      const show = (notice: StationNotice) => {
        if (scanGen.isCurrent(gen)) setStationNotice(notice);
      };
      if (printing.state === 'error') {
        show(gateNotice('settings_unknown')!);
        return;
      }
      if (!config) {
        show({
          kind: 'error',
          title: 'Print Station QR code',
          message:
            'This is a desk Print Station code, not an attendee code. Badge printing is not available for this event.',
        });
        return;
      }
      try {
        const res = await resolveStationQr(token!, code);
        if (res.eventId !== eventId || (res.eventType && res.eventType !== eventType)) {
          show({
            kind: 'error',
            title: 'Print Station not changed',
            message: `This desk code is for ${res.eventTitle ? `“${res.eventTitle}”` : 'a different event'}. Your current station is unchanged.`,
            offerChoose: true,
          });
          return;
        }
        const match = config.stations.find((st) => st.id === res.station.id);
        if (!match) {
          show({
            kind: 'error',
            title: 'Print Station not changed',
            message: `${res.station.name} is not enabled for this event. Your current station is unchanged.`,
            offerChoose: true,
          });
          return;
        }
        if (!scanGen.isCurrent(gen)) return;
        await printing.select(match);
        void printing.invalidate();
        show({ kind: 'selected', station: match });
      } catch (err) {
        show({
          kind: 'error',
          title: 'Print Station not changed',
          message:
            err instanceof ApiError && (err.status === 404 || err.status === 403 || err.status === 400)
              ? 'This Print Station code was not recognised for your organisation.'
              : onApiError(err, 'Could not look up that Print Station. Try again.'),
          offerChoose: true,
        });
      }
    },
    [config, token, eventId, eventType, printing, onApiError, scanGen, gateNotice]
  );

  const handleScanned = useCallback(
    async (raw: string) => {
      if (lockedRef.current) return;
      lockedRef.current = true;
      const gen = scanGen.next();
      setResolving(true);
      setScanError(null);
      setResolved(null);
      setStationNotice(null);

      try {
        const scan = classifyScan(raw);
        if (scan.kind === 'station') {
          // A desk code only ever selects a station; it is never checked in.
          await handleStationScan(scan.code, gen);
          return;
        }
        if (scan.kind === 'invalid') {
          setScanError('That QR code is not a valid check-in code.');
          return;
        }
        const blocked = gateNotice(gate);
        if (blocked) {
          setStationNotice(blocked);
          return;
        }
        const data = await resolveToken(token!, scan.token);
        if (!scanGen.isCurrent(gen)) return;
        setResolved(data);
        setJustMarked(false);
        setPrintResult(null);
        setBadgeJob(normalizePrintJob(data.print?.latestJob));
      } catch (err) {
        if (!scanGen.isCurrent(gen)) return;
        const message =
          err instanceof ApiError && (err.status === 404 || err.status === 403)
            ? 'This check-in code is invalid, expired, or for another organisation.'
            : onApiError(err, 'Could not look up that code. Try again.');
        setScanError(message);
      } finally {
        if (scanGen.isCurrent(gen)) setResolving(false);
      }
    },
    [token, onApiError, handleStationScan, gate, gateNotice, setBadgeJob, scanGen]
  );

  const onMark = useCallback(async () => {
    if (!resolved) return;
    // Re-check immediately before marking: the station may have been removed
    // or the settings may have changed since this attendee was resolved.
    const blocked = gateNotice(gate);
    if (blocked) {
      setResolved(null);
      setStationNotice(blocked);
      return;
    }
    const gen = scanGen.current();
    setActionBusy(true);
    try {
      const res = await markAttended(token!, resolved.token, station?.id ?? null);
      void counter.refetch();
      if (config) void printing.invalidate();
      if (!scanGen.isCurrent(gen)) return;
      // Check-in succeeded: record it first, then whatever printing reported.
      setResolved(res.data);
      setJustMarked(true);
      setPrintResult(res.print);
      setBadgeActionError(null);
      setBadgeJob(res.print?.job ?? null);
    } catch (err) {
      if (scanGen.isCurrent(gen)) setScanError(onApiError(err, 'Check-in failed. Try again.'));
    } finally {
      if (scanGen.isCurrent(gen)) setActionBusy(false);
    }
  }, [resolved, gate, gateNotice, token, station, counter, onApiError, setBadgeJob, config, printing, scanGen]);

  const onUndo = useCallback(async () => {
    if (!resolved) return;
    const reason = undoReason.trim();
    if (!reason) return;
    const gen = scanGen.current();
    setActionBusy(true);
    try {
      const data = await undoAttended(token!, resolved.token, reason);
      void counter.refetch();
      if (!scanGen.isCurrent(gen)) return;
      setResolved(data);
      setJustMarked(false);
      setPrintResult(null);
      setUndoOpen(false);
      setUndoReason('');
    } catch (err) {
      if (scanGen.isCurrent(gen)) setScanError(onApiError(err, 'Could not undo the check-in. Try again.'));
    } finally {
      if (scanGen.isCurrent(gen)) setActionBusy(false);
    }
  }, [resolved, undoReason, token, counter, onApiError, scanGen]);

  // Print actions: failures stay inside the badge panel and never touch the
  // check-in result above it. Each action returns an "apply" step that only
  // runs if the operator is still on the same scan.
  const runBadgeAction = useCallback(
    async (action: () => Promise<() => void>, fallback: string) => {
      const gen = scanGen.current();
      setBadgeBusy(true);
      setBadgeActionError(null);
      try {
        const apply = await action();
        if (config) void printing.invalidate();
        if (scanGen.isCurrent(gen)) apply();
      } catch (err) {
        const message = onApiError(err, fallback);
        if (scanGen.isCurrent(gen)) setBadgeActionError(message);
      } finally {
        if (scanGen.isCurrent(gen)) setBadgeBusy(false);
      }
    },
    [onApiError, config, printing, scanGen]
  );

  const onRetry = useCallback(() => {
    const job = badge.job;
    if (!job) return;
    void runBadgeAction(async () => {
      const next = await retryPrintJob(token!, job.id, station?.id ?? null);
      return () => setBadgeJob(next);
    }, 'Could not retry the badge.');
  }, [badge.job, runBadgeAction, token, station, setBadgeJob]);

  const onPrintNow = useCallback(() => {
    if (!resolved || !station) return;
    void runBadgeAction(async () => {
      const job = await printBadge(token!, resolved.token, station.id);
      return () => {
        setPrintResult({ outcome: 'job_created', job, message: null });
        setBadgeJob(job);
      };
    }, 'Could not send the badge to the printer.');
  }, [resolved, station, runBadgeAction, token, setBadgeJob]);

  const onReprint = useCallback(
    (mode: ReprintMode, reason: string) => {
      const job = badge.job;
      if (!job) return;
      void runBadgeAction(async () => {
        const next = await reprintBadge(token!, {
          jobId: job.id,
          mode,
          reason,
          printStationId: station?.id ?? null,
        });
        return () => {
          setReprintOpen(false);
          setBadgeJob(next);
        };
      }, 'Could not reprint the badge.');
    },
    [badge.job, runBadgeAction, token, station, setBadgeJob]
  );

  // Permission gates.
  if (!permission) {
    return (
      <View style={styles.permissionWrap}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (!permission.granted) {
    return (
      <View style={styles.permissionWrap}>
        <Text style={styles.permissionTitle}>Camera access needed</Text>
        <Text style={styles.permissionBody}>
          Allow camera access to scan attendee check-in QR codes at the door.
        </Text>
        <Button title="Grant camera access" onPress={() => void requestPermission()} />
      </View>
    );
  }

  const showOverlay = resolving || !!resolved || !!scanError || !!stationNotice;
  const cameraActive = !showOverlay;

  const checkedIn = !!resolved && (justMarked || !!resolved.alreadyCheckedIn);
  const badgeView = resolved
    ? describeBadge({
        settings: config?.settings ?? null,
        print: printResult,
        job: badge.job,
        station,
        checkedIn,
      })
    : null;

  return (
    <View style={styles.root}>
      {/* Live counter */}
      <SafeAreaView edges={['top']} style={styles.counterBar}>
        <View style={styles.counterRow}>
          <View style={styles.counterText}>
            <Text style={styles.counterEvent} numberOfLines={1}>
              {sessionTitle || eventTitle}
            </Text>
            {counts ? (
              <Text style={styles.counterValue} testID="text-counter">
                {counts.attended} of {counts.total} arrived
              </Text>
            ) : (
              <Text style={styles.counterValue}>—</Text>
            )}
          </View>
          <Pressable onPress={() => void counter.refetch()} hitSlop={8}>
            <Text style={styles.refresh}>Refresh</Text>
          </Pressable>
        </View>

        {gate === 'settings_unknown' ? (
          <View style={styles.stationBar} testID="bar-print-settings-error">
            <View style={styles.counterText}>
              <Text style={styles.stationWarning}>
                Badge printing settings could not be loaded. Check-in is paused until they load.
              </Text>
            </View>
            <Pressable onPress={() => void printing.refetch()} hitSlop={8} testID="button-retry-print-settings">
              <Text style={styles.refresh}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Selected Print Station (only when the event prints badges) */}
        {config ? (
          <View style={styles.stationBar} testID="bar-print-station">
            <View style={styles.counterText}>
              <Text style={styles.stationName} numberOfLines={1} testID="text-selected-station">
                {station ? `Print Station: ${station.name}` : 'No Print Station selected'}
              </Text>
              {station ? (
                <StationStatus station={station} compact />
              ) : printing.selectionUnavailable ? (
                <Text style={styles.stationWarning}>Your saved station is no longer available.</Text>
              ) : stationRequired ? (
                <Text style={styles.stationWarning}>Required for this event.</Text>
              ) : (
                <Text style={styles.counterEvent}>Badges will not print from this device.</Text>
              )}
            </View>
            <Pressable onPress={chooseStation} hitSlop={8} testID="button-change-station">
              <Text style={styles.refresh}>Change</Text>
            </Pressable>
          </View>
        ) : null}
      </SafeAreaView>

      {/* Camera */}
      <View style={styles.cameraWrap}>
        {cameraActive ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => void handleScanned(data)}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.cameraPaused]} />
        )}
        {cameraActive ? (
          <View pointerEvents="none" style={styles.reticleWrap}>
            <View style={styles.reticle} />
            <Text style={styles.reticleHint}>
              {gate === 'station_required'
                ? "Scan the desk's Print Station QR code"
                : gate === 'settings_unknown'
                  ? 'Badge printing settings could not be loaded'
                  : "Point at an attendee's QR code"}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Result overlay */}
      {showOverlay ? (
        <SafeAreaView edges={['bottom']} style={styles.sheet}>
          <ScrollView contentContainerStyle={styles.sheetContent}>
            {resolving ? (
              <View style={styles.sheetCenter}>
                <ActivityIndicator color={colors.primary} />
                <Text style={styles.muted}>Looking up code…</Text>
              </View>
            ) : stationNotice?.kind === 'selected' ? (
              <View style={styles.sheetCenter} testID="panel-station-selected">
                <Text style={styles.successTitle}>Print Station selected</Text>
                <Text style={styles.errorBody}>{stationNotice.station.name}</Text>
                <StationStatus station={stationNotice.station} />
                <Text style={styles.muted}>Badges for attendees you check in will print here.</Text>
                <Button title="Start scanning" onPress={resetScan} testID="button-scan-next" />
              </View>
            ) : stationNotice?.kind === 'error' ? (
              <View style={styles.sheetCenter} testID="panel-station-error">
                <Text style={styles.warningTitle}>{stationNotice.title}</Text>
                <Text style={styles.errorBody}>{stationNotice.message}</Text>
                {stationNotice.offerRetrySettings ? (
                  <Button
                    title="Retry loading settings"
                    variant="secondary"
                    onPress={() => {
                      resetScan();
                      void printing.refetch();
                    }}
                    testID="button-notice-retry-settings"
                  />
                ) : null}
                {stationNotice.offerChoose ? (
                  <Button
                    title="Choose a station"
                    variant="secondary"
                    onPress={() => {
                      resetScan();
                      chooseStation();
                    }}
                    testID="button-notice-choose-station"
                  />
                ) : null}
                <Button title="Scan next" onPress={resetScan} testID="button-scan-next" />
              </View>
            ) : scanError ? (
              <View style={styles.sheetCenter}>
                <Text style={styles.errorTitle}>Unable to check in</Text>
                <Text style={styles.errorBody} testID="text-scan-error">
                  {scanError}
                </Text>
                <Button title="Scan next" onPress={resetScan} testID="button-scan-next" />
              </View>
            ) : resolved ? (
              <View style={styles.resultBody}>
                {/* 1. Check-in result first */}
                {justMarked ? (
                  <View style={styles.checkedInBox} testID="panel-checkin-status">
                    <Text style={styles.alreadyTitle} testID="text-checkin-status">
                      {checkinHeadline(attendeeName(resolved), true)}
                    </Text>
                  </View>
                ) : resolved.alreadyCheckedIn ? (
                  <View style={styles.alreadyBox} testID="panel-checkin-status">
                    <Text style={styles.alreadyTitle}>Already checked in</Text>
                    {resolved.checkedInAt ? (
                      <Text style={styles.muted}>{formatDate(resolved.checkedInAt)}</Text>
                    ) : null}
                  </View>
                ) : null}

                {/* 2. Badge status, separately */}
                {badgeView ? (
                  <BadgeStatusPanel
                    view={badgeView}
                    pollError={badge.pollError}
                    stale={badge.stale}
                    busy={badgeBusy}
                    actionError={badgeActionError}
                    onRefresh={() => void badge.refresh()}
                    onRetry={onRetry}
                    onReprint={() => {
                      setBadgeActionError(null);
                      setReprintOpen(true);
                    }}
                    onPrintNow={onPrintNow}
                    onChooseStation={chooseStation}
                  />
                ) : null}

                <AttendeeDetails resolved={resolved} />

                <View style={styles.actions}>
                  {resolved.alreadyCheckedIn || justMarked ? (
                    <Button
                      title="Undo check-in"
                      variant="danger"
                      onPress={() => setUndoOpen(true)}
                      disabled={actionBusy}
                      testID="button-undo"
                    />
                  ) : (
                    <Button
                      title="Mark attended"
                      variant="success"
                      onPress={onMark}
                      loading={actionBusy}
                      testID="button-mark-attended"
                    />
                  )}
                  <Button title="Scan next" variant="secondary" onPress={resetScan} testID="button-scan-next" />
                </View>
              </View>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      ) : null}

      <ReprintModal
        visible={reprintOpen}
        busy={badgeBusy}
        error={reprintOpen ? badgeActionError : null}
        stationName={station?.name ?? badge.job?.stationName ?? null}
        onCancel={() => setReprintOpen(false)}
        onConfirm={onReprint}
      />

      {/* Undo reason modal */}
      <Modal visible={undoOpen} transparent animationType="fade" onRequestClose={() => setUndoOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Undo check-in</Text>
            <Text style={styles.muted}>Enter a reason for deregistering this attendee.</Text>
            <TextInput
              testID="input-undo-reason"
              value={undoReason}
              onChangeText={setUndoReason}
              placeholder="Reason"
              placeholderTextColor={colors.textMuted}
              style={styles.modalInput}
              multiline
            />
            <View style={styles.modalActions}>
              <Button
                title="Cancel"
                variant="secondary"
                onPress={() => {
                  setUndoOpen(false);
                  setUndoReason('');
                }}
                style={styles.modalBtn}
              />
              <Button
                title="Confirm undo"
                variant="danger"
                onPress={onUndo}
                loading={actionBusy}
                disabled={!undoReason.trim()}
                style={styles.modalBtn}
                testID="button-confirm-undo"
              />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000',
  },
  counterBar: {
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  stationBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderTopColor: colors.border,
    borderTopWidth: 1,
    paddingTop: spacing.sm,
  },
  stationName: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  stationWarning: {
    color: colors.warning,
    fontSize: 12,
    fontWeight: '600',
  },
  counterText: {
    flexShrink: 1,
  },
  counterEvent: {
    color: colors.textMuted,
    fontSize: 13,
  },
  counterValue: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  refresh: {
    color: colors.primary,
    fontSize: 15,
    fontWeight: '600',
  },
  cameraWrap: {
    flex: 1,
    backgroundColor: '#000',
  },
  cameraPaused: {
    backgroundColor: '#000',
  },
  reticleWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  reticle: {
    width: 220,
    height: 220,
    borderColor: 'rgba(255,255,255,0.9)',
    borderWidth: 3,
    borderRadius: radius.lg,
  },
  reticleHint: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    maxHeight: '70%',
  },
  sheetContent: {
    padding: spacing.md,
  },
  sheetCenter: {
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.lg,
  },
  resultBody: {
    gap: spacing.md,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  alreadyBox: {
    backgroundColor: colors.successSurface,
    borderRadius: radius.md,
    padding: spacing.md,
    alignItems: 'center',
    gap: 2,
  },
  checkedInBox: {
    backgroundColor: colors.successSurface,
    borderRadius: radius.md,
    padding: spacing.md,
    alignItems: 'center',
  },
  successTitle: {
    color: colors.success,
    fontSize: 18,
    fontWeight: '700',
  },
  warningTitle: {
    color: colors.warning,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  alreadyTitle: {
    color: colors.success,
    fontSize: 16,
    fontWeight: '700',
  },
  muted: {
    color: colors.textMuted,
    fontSize: 14,
    textAlign: 'center',
  },
  errorTitle: {
    color: colors.danger,
    fontSize: 18,
    fontWeight: '700',
  },
  errorBody: {
    color: colors.text,
    fontSize: 15,
    textAlign: 'center',
  },
  permissionWrap: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.lg,
  },
  permissionTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  permissionBody: {
    color: colors.textMuted,
    fontSize: 15,
    textAlign: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  modalTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  modalInput: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    color: colors.text,
    fontSize: 15,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  modalActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  modalBtn: {
    flex: 1,
  },
});

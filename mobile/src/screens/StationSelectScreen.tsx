import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Screen } from '@/components/Screen';
import { Button } from '@/components/Button';
import { StationStatus } from '@/components/StationStatus';
import { usePrintStations } from '@/hooks/usePrintStations';
import { ApiError } from '@/lib/api';
import { colors, radius, spacing } from '@/theme';
import type { RootStackParamList } from '@/navigation/types';

type Props = NativeStackScreenProps<RootStackParamList, 'StationSelect'>;

const NONE = '__none__';

export function StationSelectScreen({ navigation, route }: Props) {
  const { mode, ...ctx } = route.params;
  const { eventId, eventType, eventTitle, sessionTitle } = ctx;
  const printing = usePrintStations(eventId, eventType, { poll: true });
  const { config, isLoading, isError, error, refetch, selection, select } = printing;

  // Local choice until confirmed; initialised once from the remembered station.
  const [chosen, setChosen] = useState<string | null>(null);
  const initialised = useRef(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialised.current || isLoading || !config) return;
    initialised.current = true;
    if (selection && config.stations.some((s) => s.id === selection.stationId)) {
      setChosen(selection.stationId);
    } else if (config.stations.length === 1) {
      setChosen(config.stations[0].id);
    }
  }, [isLoading, config, selection]);

  // Printing unavailable or disabled for this event: skip this step cleanly.
  const skip = !isLoading && !isError && !config;
  useEffect(() => {
    if (!skip) return;
    if (mode === 'start') navigation.replace('Scanner', ctx);
    else navigation.goBack();
    // ctx is derived from route params, which do not change for this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip, mode, navigation]);

  const continueToScanner = () => {
    if (mode === 'start') navigation.replace('Scanner', ctx);
    else navigation.goBack();
  };

  const confirm = async () => {
    if (!config) return;
    setSaving(true);
    try {
      const st = chosen && chosen !== NONE ? config.stations.find((s) => s.id === chosen) || null : null;
      await select(st);
      continueToScanner();
    } finally {
      setSaving(false);
    }
  };

  if (isLoading || skip) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.muted}>Checking badge printing…</Text>
        </View>
      </Screen>
    );
  }

  if (isError || !config) {
    return (
      <Screen>
        <View style={styles.center}>
          <Text style={styles.error}>
            {error instanceof ApiError ? error.message : 'Could not load Print Stations.'}
          </Text>
          <Button title="Retry" variant="secondary" onPress={() => void refetch()} testID="button-station-retry" />
          <Button
            title="Continue to scanner"
            variant="secondary"
            onPress={continueToScanner}
            testID="button-station-continue"
          />
          <Text style={styles.muted}>
            Check-in stays paused on the scanner until these settings load, so a required Print Station cannot be skipped.
          </Text>
        </View>
      </Screen>
    );
  }

  const { settings, stations } = config;
  const required = settings.requireStation;
  const canConfirm = required ? !!chosen && chosen !== NONE : chosen !== null;

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={styles.title}>{sessionTitle ? `${eventTitle} · ${sessionTitle}` : eventTitle}</Text>
        <Text style={styles.subtitle}>
          Choose the Print Station at your desk. Badges for attendees you check in will print there.
        </Text>
        {required ? <Text style={styles.required}>This event requires a Print Station.</Text> : null}
      </View>

      <FlatList
        data={stations}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <Text style={styles.muted}>
            {required
              ? 'No Print Stations are enabled for this event. Ask an event administrator to enable one before checking in.'
              : 'No Print Stations are enabled for this event.'}
          </Text>
        }
        renderItem={({ item }) => {
          const active = chosen === item.id;
          return (
            <Pressable
              testID={`button-station-${item.id}`}
              onPress={() => setChosen(item.id)}
              style={({ pressed }) => [styles.row, active && styles.rowActive, { opacity: pressed ? 0.85 : 1 }]}
            >
              <Text style={styles.stationName}>{item.name}</Text>
              {item.description ? <Text style={styles.rowMuted}>{item.description}</Text> : null}
              <StationStatus station={item} />
              {item.templateName ? <Text style={styles.rowMuted}>Badge: {item.templateName}</Text> : null}
            </Pressable>
          );
        }}
        ListFooterComponent={
          required ? null : (
            <Pressable
              testID="button-station-none"
              onPress={() => setChosen(NONE)}
              style={({ pressed }) => [styles.row, chosen === NONE && styles.rowActive, { opacity: pressed ? 0.85 : 1 }]}
            >
              <Text style={styles.stationName}>Check in without printing</Text>
              <Text style={styles.rowMuted}>No badges will be sent to a printer from this device.</Text>
            </Pressable>
          )
        }
      />

      <View style={styles.actions}>
        <Button
          title={mode === 'start' ? 'Start check-in' : 'Use this station'}
          onPress={() => void confirm()}
          disabled={!canConfirm}
          loading={saving}
          testID="button-station-confirm"
        />
        <Button
          title="Scan a desk QR code instead"
          variant="secondary"
          onPress={continueToScanner}
          testID="button-station-scan-qr"
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  title: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: 15,
  },
  required: {
    color: colors.warning,
    fontSize: 14,
    fontWeight: '600',
  },
  list: {
    gap: spacing.sm,
    paddingBottom: spacing.md,
  },
  row: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 4,
  },
  rowActive: {
    borderColor: colors.primary,
    borderWidth: 2,
  },
  stationName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  muted: {
    color: colors.textMuted,
    fontSize: 14,
    textAlign: 'center',
  },
  rowMuted: {
    color: colors.textMuted,
    fontSize: 14,
  },
  error: {
    color: colors.danger,
    fontSize: 15,
    textAlign: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  actions: {
    gap: spacing.sm,
    paddingTop: spacing.sm,
  },
});

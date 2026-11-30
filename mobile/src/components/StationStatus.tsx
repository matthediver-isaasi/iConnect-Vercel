import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing } from '@/theme';
import { hubStatusLabel, printerStatusLabel, stationTone } from '@/lib/printStation';
import type { PrintStation } from '@/types';

export function formatLastSeen(value?: string | null): string | null {
  if (!value) return null;
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return null;
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (seconds < 60) return `last seen ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `last seen ${minutes} min ago`;
  return `last seen ${Math.round(minutes / 60)} h ago`;
}

const TONE_COLOR = { ok: colors.success, warning: colors.warning, danger: colors.danger } as const;

/** Live hub and printer status for one station. `compact` fits a header bar. */
export function StationStatus({ station, compact }: { station: PrintStation; compact?: boolean }) {
  const tone = stationTone(station);
  const lastSeen = formatLastSeen(station.hubLastSeenAt);
  const hub = `Hub ${hubStatusLabel(station.hubStatus)}${lastSeen && !compact ? ` · ${lastSeen}` : ''}`;
  const printer = `Printer ${printerStatusLabel(station)}`;
  const waiting = station.queueCount != null && station.queueCount > 0 ? ` · ${station.queueCount} waiting` : '';

  return (
    <View style={styles.row} testID={`status-station-${station.id}`}>
      <View style={[styles.dot, { backgroundColor: TONE_COLOR[tone] }]} />
      <Text style={[styles.text, compact && styles.compact]} numberOfLines={compact ? 1 : 2}>
        {hub} · {printer}
        {waiting}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: radius.pill,
  },
  text: {
    color: colors.textMuted,
    fontSize: 14,
    flexShrink: 1,
  },
  compact: {
    fontSize: 12,
  },
});

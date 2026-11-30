import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { colors, radius, spacing } from '@/theme';
import type { BadgeTone, BadgeView } from '@/lib/printStation';

const TONES: Record<BadgeTone, { surface: string; text: string }> = {
  success: { surface: colors.successSurface, text: colors.success },
  info: { surface: colors.surfaceAlt, text: colors.text },
  warning: { surface: colors.warningSurface, text: colors.warning },
  danger: { surface: colors.dangerSurface, text: colors.danger },
  muted: { surface: colors.surfaceAlt, text: colors.textMuted },
};

interface Props {
  view: BadgeView;
  pollError: boolean;
  stale: boolean;
  busy: boolean;
  actionError: string | null;
  onRefresh: () => void;
  onRetry: () => void;
  onReprint: () => void;
  onPrintNow: () => void;
  onChooseStation: () => void;
}

/**
 * Badge status, always rendered BELOW and separately from the check-in result.
 * Nothing here can change or hide the attendee's check-in state.
 */
export function BadgeStatusPanel(props: Props) {
  const { view, pollError, stale, busy, actionError } = props;
  const tone = TONES[view.tone];

  return (
    <View style={[styles.panel, { backgroundColor: tone.surface }]} testID="panel-badge-status">
      <Text style={styles.label}>Badge</Text>
      <Text style={[styles.title, { color: tone.text }]} testID="text-badge-status">
        {view.title}
      </Text>
      {view.detail ? <Text style={styles.detail}>{view.detail}</Text> : null}

      {view.pending && (pollError || stale) ? (
        <View style={styles.noticeRow}>
          <Text style={styles.notice}>
            {pollError
              ? 'Could not refresh badge status. The check-in is not affected.'
              : 'Still waiting for the printer.'}
          </Text>
          <Pressable onPress={props.onRefresh} hitSlop={8} testID="button-badge-refresh">
            <Text style={styles.link}>Refresh</Text>
          </Pressable>
        </View>
      ) : null}

      {actionError ? (
        <Text style={styles.actionError} testID="text-badge-action-error">
          {actionError} The check-in is not affected.
        </Text>
      ) : null}

      <View style={styles.actions}>
        {view.canRetry ? (
          <Button title="Retry" onPress={props.onRetry} loading={busy} testID="button-badge-retry" />
        ) : null}
        {view.canPrintNow ? (
          <Button title="Print badge" onPress={props.onPrintNow} loading={busy} testID="button-badge-print" />
        ) : null}
        {view.canReprint ? (
          <Button
            title="Reprint"
            variant="secondary"
            onPress={props.onReprint}
            disabled={busy}
            testID="button-badge-reprint"
          />
        ) : null}
        {view.canChooseStation ? (
          <Button
            title="Choose another station"
            variant="secondary"
            onPress={props.onChooseStation}
            disabled={busy}
            testID="button-badge-change-station"
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  label: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
  },
  detail: {
    color: colors.text,
    fontSize: 14,
  },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  notice: {
    color: colors.textMuted,
    fontSize: 13,
    flexShrink: 1,
  },
  link: {
    color: colors.primary,
    fontSize: 14,
    fontWeight: '600',
  },
  actionError: {
    color: colors.danger,
    fontSize: 13,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
});

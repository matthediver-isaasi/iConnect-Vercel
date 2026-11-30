import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button } from '@/components/Button';
import { colors, radius, spacing } from '@/theme';
import type { ReprintMode } from '@/types';

interface Props {
  visible: boolean;
  busy: boolean;
  error?: string | null;
  stationName: string | null;
  onCancel: () => void;
  onConfirm: (mode: ReprintMode, reason: string) => void;
}

const MODES: { value: ReprintMode; title: string; hint: string }[] = [
  { value: 'original', title: 'Reprint original badge', hint: 'Exactly as first printed.' },
  { value: 'current', title: 'Use current details', hint: "Uses the attendee's latest details." },
];

export function ReprintModal({ visible, busy, error, stationName, onCancel, onConfirm }: Props) {
  const [mode, setMode] = useState<ReprintMode>('original');
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (visible) {
      setMode('original');
      setReason('');
    }
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>Reprint badge</Text>
          {stationName ? <Text style={styles.muted}>Prints at {stationName}.</Text> : null}
          {MODES.map((m) => (
            <Pressable
              key={m.value}
              testID={`button-reprint-${m.value}`}
              onPress={() => setMode(m.value)}
              style={[styles.option, mode === m.value && styles.optionActive]}
            >
              <Text style={styles.optionTitle}>{m.title}</Text>
              <Text style={styles.muted}>{m.hint}</Text>
            </Pressable>
          ))}
          <TextInput
            testID="input-reprint-reason"
            value={reason}
            onChangeText={setReason}
            placeholder="Reason (optional)"
            placeholderTextColor={colors.textMuted}
            style={styles.input}
            multiline
          />
          {error ? (
            <Text style={styles.error} testID="text-reprint-error">
              {error} The check-in is not affected.
            </Text>
          ) : null}
          <View style={styles.actions}>
            <Button title="Cancel" variant="secondary" onPress={onCancel} style={styles.btn} />
            <Button
              title="Reprint"
              onPress={() => onConfirm(mode, reason)}
              loading={busy}
              style={styles.btn}
              testID="button-confirm-reprint"
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  muted: {
    color: colors.textMuted,
    fontSize: 14,
  },
  error: {
    color: colors.danger,
    fontSize: 13,
  },
  option: {
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 2,
  },
  optionActive: {
    borderColor: colors.primary,
    borderWidth: 2,
  },
  optionTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    color: colors.text,
    fontSize: 15,
    minHeight: 64,
    textAlignVertical: 'top',
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  btn: {
    flex: 1,
  },
});

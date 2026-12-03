import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { PRIVACY_POLICY_URL, SUPPORT_URL } from '@/config';
import { colors, spacing } from '@/theme';

/**
 * Privacy policy and support links, reachable before and after sign-in.
 * Opens the public pages in the system browser; no data is sent by the app.
 */
export function AppInfoLinks() {
  const [error, setError] = useState<string | null>(null);

  const open = async (url: string) => {
    setError(null);
    try {
      await Linking.openURL(url);
    } catch {
      setError(`Could not open the page. Visit ${url} in a browser.`);
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <Pressable
          testID="link-privacy-policy"
          accessibilityRole="link"
          onPress={() => void open(PRIVACY_POLICY_URL)}
          hitSlop={8}
        >
          <Text style={styles.link}>Privacy policy</Text>
        </Pressable>
        <Text style={styles.separator}>·</Text>
        <Pressable
          testID="link-support"
          accessibilityRole="link"
          onPress={() => void open(SUPPORT_URL)}
          hitSlop={8}
        >
          <Text style={styles.link}>Support</Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  link: { color: colors.primary, fontSize: 14, fontWeight: '600' },
  separator: { color: colors.textMuted, fontSize: 14 },
  error: { color: colors.danger, fontSize: 13, textAlign: 'center' },
});

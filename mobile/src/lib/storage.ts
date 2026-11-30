import * as SecureStore from 'expo-secure-store';

const TOKEN_KEY = 'iconnect_checkin_token';
const TENANT_KEY = 'iconnect_checkin_tenant';
const USER_KEY = 'iconnect_checkin_user';

import type { AuthUser, Tenant } from '@/types';

export interface PersistedSession {
  token: string;
  user: AuthUser;
  tenant: Tenant;
}

export async function saveSession(session: PersistedSession): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(TOKEN_KEY, session.token),
    SecureStore.setItemAsync(TENANT_KEY, JSON.stringify(session.tenant)),
    SecureStore.setItemAsync(USER_KEY, JSON.stringify(session.user)),
  ]);
}

export async function loadSession(): Promise<PersistedSession | null> {
  const [token, tenantRaw, userRaw] = await Promise.all([
    SecureStore.getItemAsync(TOKEN_KEY),
    SecureStore.getItemAsync(TENANT_KEY),
    SecureStore.getItemAsync(USER_KEY),
  ]);
  if (!token || !tenantRaw || !userRaw) return null;
  try {
    return {
      token,
      tenant: JSON.parse(tenantRaw) as Tenant,
      user: JSON.parse(userRaw) as AuthUser,
    };
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY),
    SecureStore.deleteItemAsync(TENANT_KEY),
    SecureStore.deleteItemAsync(USER_KEY),
  ]);
}

// ---- Print Station selection (per tenant + event, on this device) ----
// Not a secret, but SecureStore is the only persistent store in this app and
// avoids adding a dependency. Keys may only contain [A-Za-z0-9._-].

const STATION_KEY_PREFIX = 'iconnect_checkin_station';

function stationKey(tenantId: string, eventType: string, eventId: string): string {
  const safe = (v: string) => v.replace(/[^A-Za-z0-9._-]/g, '_');
  return `${STATION_KEY_PREFIX}.${safe(tenantId)}.${safe(eventType)}.${safe(eventId)}`;
}

export interface StoredStationSelection {
  stationId: string;
  stationName?: string | null;
}

export async function loadStationSelection(
  tenantId: string,
  eventType: string,
  eventId: string
): Promise<StoredStationSelection | null> {
  try {
    const raw = await SecureStore.getItemAsync(stationKey(tenantId, eventType, eventId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredStationSelection;
    return parsed && typeof parsed.stationId === 'string' && parsed.stationId ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveStationSelection(
  tenantId: string,
  eventType: string,
  eventId: string,
  selection: StoredStationSelection | null
): Promise<void> {
  const key = stationKey(tenantId, eventType, eventId);
  if (!selection) {
    await SecureStore.deleteItemAsync(key);
    return;
  }
  await SecureStore.setItemAsync(key, JSON.stringify(selection));
}

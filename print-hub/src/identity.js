// Permanent device identity (ICPH-XXXXXXXX).
//
// Generated once on first start and stored in the state directory, which
// software updates never replace, so it survives restarts, reboots and
// updates. An identity file that exists but cannot be read is an error: the
// hub must never silently become a different device.
import { randomBytes } from 'node:crypto';
import { readSecureJson, writeSecureJson } from './secureFile.js';

// Same rule the server applies (api/_lib/printHubProtocol.js isValidHubCode).
export const HUB_ID_PATTERN = /^ICPH-[A-Z0-9][A-Z0-9-]{2,31}$/;

export class IdentityError extends Error {}

export function generateHubId(random = randomBytes) {
  return `ICPH-${random(4).toString('hex').toUpperCase()}`;
}

export function loadOrCreateIdentity(file, { log, now = () => new Date() } = {}) {
  let stored;
  try {
    stored = readSecureJson(file);
  } catch (error) {
    throw new IdentityError(`Device identity file ${file} is unreadable (${error.message}). Restore it from backup; it is never regenerated automatically.`);
  }
  if (stored) {
    if (!HUB_ID_PATTERN.test(String(stored.hubId || ''))) {
      throw new IdentityError(`Device identity file ${file} does not contain a valid hub ID`);
    }
    return { hubId: stored.hubId, createdAt: stored.createdAt || null, created: false };
  }
  const identity = { hubId: generateHubId(), createdAt: now().toISOString() };
  writeSecureJson(file, identity);
  log?.info('identity.created', { hubId: identity.hubId });
  return { ...identity, created: true };
}

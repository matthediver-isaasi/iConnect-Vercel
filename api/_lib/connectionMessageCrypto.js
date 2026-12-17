import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const ENCRYPTED_PREFIX = 'enc:v1:';
const KEY_PURPOSE = 'member-group-connection-message-v1';

function deriveKey(secret) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new Error('Connection message encryption is not configured');
  }
  return createHash('sha256').update(`${KEY_PURPOSE}:${secret}`).digest();
}

function resolvePrimarySecret(explicitSecret) {
  if (typeof explicitSecret === 'string' && explicitSecret.length >= 16) {
    return explicitSecret;
  }
  return process.env.CONNECTION_CHAT_ENCRYPTION_KEY || process.env.SESSION_SECRET || '';
}

function resolveDecryptSecrets(explicitSecret) {
  const candidates = [];
  const add = (val) => {
    if (typeof val === 'string' && val.length >= 16 && !candidates.includes(val)) {
      candidates.push(val);
    }
  };
  add(explicitSecret);
  add(process.env.CONNECTION_CHAT_ENCRYPTION_KEY);
  add(process.env.CONNECTION_CHAT_ENCRYPTION_KEY_PREVIOUS);
  add(process.env.SESSION_SECRET);
  return candidates;
}

export function buildConnectionMessageAad({ tenantId, groupId, connectionId, field = 'content' }) {
  return `${tenantId}:${groupId}:${connectionId}:${field}`;
}

export function isEncryptedConnectionText(value) {
  return typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX);
}

/**
 * Encrypts a 1-to-1 connection message or preview with AES-256-GCM.
 * Returns `enc:v1:<nonce>.<tag>.<ciphertext>` (all base64url).
 */
export function encryptConnectionText(plaintext, context, secret) {
  if (typeof plaintext !== 'string' || !plaintext) return plaintext;
  const key = deriveKey(resolvePrimarySecret(secret));
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(buildConnectionMessageAad(context), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENCRYPTED_PREFIX}${nonce.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

/**
 * Decrypts a stored 1-to-1 connection message or preview.
 * Legacy plaintext rows (without the `enc:v1:` prefix) are returned unchanged.
 */
export function decryptConnectionText(stored, context, secret) {
  if (typeof stored !== 'string' || !stored) return stored;
  if (!isEncryptedConnectionText(stored)) return stored;

  const body = stored.slice(ENCRYPTED_PREFIX.length);
  const parts = body.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed encrypted connection message');
  }
  const [nonceB64, tagB64, cipherB64] = parts;
  const nonce = Buffer.from(nonceB64, 'base64url');
  const tag = Buffer.from(tagB64, 'base64url');
  const ciphertext = Buffer.from(cipherB64, 'base64url');
  const aad = Buffer.from(buildConnectionMessageAad(context), 'utf8');

  const secrets = resolveDecryptSecrets(secret);
  if (secrets.length === 0) {
    throw new Error('Connection message encryption is not configured');
  }

  let lastError = null;
  for (const candidate of secrets) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', deriveKey(candidate), nonce);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error('Failed to decrypt connection message');
}

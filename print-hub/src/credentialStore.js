// Secure storage of the machine credential issued at pairing.
//
// Stored in <dataDir>/secure/credential.json (directory 0700, file 0600,
// owned by the restricted service user). The credential itself is never
// logged; only its non-secret credential id is.
import { parseCredentialId } from './protocol/credential.js';
import { readSecureJson, removeFile, writeSecureJson } from './secureFile.js';

export class CredentialStore {
  constructor(file) {
    this.file = file;
    this.cached = undefined;
  }

  /** @returns {{ credential: string, credentialId: string, hubName: string|null, pairedAt: string } | null} */
  load() {
    if (this.cached !== undefined) return this.cached;
    const stored = readSecureJson(this.file);
    this.cached = stored && typeof stored.credential === 'string' && parseCredentialId(stored.credential)
      ? { ...stored, credentialId: parseCredentialId(stored.credential) }
      : null;
    return this.cached;
  }

  get credential() { return this.load()?.credential || null; }
  get credentialId() { return this.load()?.credentialId || null; }

  save({ credential, hubName = null, pairedAt = new Date().toISOString() }) {
    const credentialId = parseCredentialId(credential);
    if (!credentialId) throw new Error('iConnect returned a malformed machine credential');
    writeSecureJson(this.file, { credential, hubName, pairedAt });
    this.cached = { credential, credentialId, hubName, pairedAt };
    return this.cached;
  }

  clear() {
    removeFile(this.file);
    this.cached = null;
  }
}

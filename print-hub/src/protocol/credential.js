// Machine credential format: icph_<credentialId uuid>_<43-char secret>.
const CREDENTIAL = /^icph_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_([A-Za-z0-9_-]{43})$/i;

/** Non-secret credential id, or null when the value is not a credential. */
export function parseCredentialId(value) {
  const match = CREDENTIAL.exec(String(value || '').trim());
  return match ? match[1].toLowerCase() : null;
}

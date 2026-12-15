// Standard 8-4-4-4-12 hexadecimal UUID pattern matching PostgreSQL `uuid` input syntax.
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

export const isUuid = isValidUuid;

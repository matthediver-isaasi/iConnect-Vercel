/**
 * Resolve the public/directory display name for an organisation.
 * Uses `directory_name` when set and non-empty, falling back to `name`.
 * Keeps `organization.name` untouched for invoicing and accounting flows.
 */
export function organizationDisplayName(org) {
  const directoryName = typeof org?.directory_name === 'string' ? org.directory_name.trim() : '';
  if (directoryName) return directoryName;
  return typeof org?.name === 'string' ? org.name : '';
}

/**
 * Signup gives a self-service workspace's own organisation the workspace name.
 * While the two still match, renaming the workspace renames the organisation,
 * which is what the portal menu shows. One since renamed is left alone, as are
 * established workspaces.
 */
export async function renameOwnOrganisation(db, tenantId, previous, name) {
  const guided = Boolean(previous?.onboarding_data?.getting_started?.enabled_at);
  if (!guided || !previous.name || !name || name === previous.name) return;
  const { error } = await db.from('organization').update({ name })
    .eq('tenant_id', tenantId).eq('is_primary', true).eq('name', previous.name);
  if (error) console.warn('[workspaceRename] could not rename the organisation:', error.message);
}

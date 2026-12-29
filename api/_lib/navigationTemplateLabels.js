// The navigation templates are snapshotted from the GFI tenant, which words the
// Organisation Directory as "University Directory". Only that exact label on
// these two link targets is neutralised; any other label is left as it is.
export const GFI_DIRECTORY_LABEL = 'University Directory';
export const NEUTRAL_DIRECTORY_LABEL = 'Organisation Directory';
export const DIRECTORY_LINK_TARGETS = ['OrganisationDirectory', 'OrganisationDirectorySettings'];

export function neutraliseMenuLabel(menu) {
  if (menu?.title !== GFI_DIRECTORY_LABEL || !DIRECTORY_LINK_TARGETS.includes(menu.url)) return menu;
  return { ...menu, title: NEUTRAL_DIRECTORY_LABEL };
}

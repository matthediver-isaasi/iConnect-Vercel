/**
 * Diff-sync a Member Group's sponsor assignments on save.
 *
 * When editing an existing group, refuses to modify existing assignments if
 * they failed to load or had not finished hydrating yet, preventing accidental
 * data loss.
 */
export async function syncMemberGroupSponsorAssignments({
  assignmentApi,
  groupId,
  isEditMode = false,
  selectedSponsorIds = [],
  sponsorDetails = {},
  sponsorCategories = {},
  sponsorsInitialized = true,
  sponsorsLoadFailed = false,
}) {
  if (!groupId) {
    return { skipped: true, reason: 'missing_group_id' };
  }

  if (isEditMode && sponsorsLoadFailed) {
    return { skipped: true, reason: 'load_failed' };
  }

  if (isEditMode && !sponsorsInitialized) {
    return { skipped: true, reason: 'not_initialized' };
  }

  const uniqueSelected = [...new Set((selectedSponsorIds || []).filter(Boolean))];
  const existingAssignments = isEditMode
    ? await assignmentApi.listAll({ filter: { group_id: groupId } })
    : [];

  let deleted = 0;
  let created = 0;
  let updated = 0;

  // Delete removed sponsors
  const toDelete = existingAssignments.filter((a) => !uniqueSelected.includes(a.sponsor_id));
  for (const assignment of toDelete) {
    await assignmentApi.delete(assignment.id);
    deleted += 1;
  }

  // Create newly selected sponsors
  const existingBySponsorId = new Map(existingAssignments.map((a) => [a.sponsor_id, a]));
  for (const sponsorId of uniqueSelected) {
    const existing = existingBySponsorId.get(sponsorId);
    const nextDetail = (sponsorDetails[sponsorId] || '').trim() || null;
    const nextCategory = isEditMode ? (sponsorCategories[sponsorId] || null) : null;

    if (!existing) {
      await assignmentApi.create({
        group_id: groupId,
        sponsor_id: sponsorId,
        category_id: nextCategory,
        sponsorship_detail: nextDetail,
      });
      created += 1;
    } else if (
      (existing.sponsorship_detail || null) !== nextDetail ||
      (existing.category_id || null) !== nextCategory
    ) {
      await assignmentApi.update(existing.id, {
        sponsorship_detail: nextDetail,
        category_id: nextCategory,
      });
      updated += 1;
    }
  }

  return { skipped: false, deleted, created, updated };
}

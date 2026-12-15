/**
 * Return a safe external http/https URL or null for invalid/unsafe schemes.
 */
export function sanitizeSponsorWebsiteUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Group a member group's sponsors by its per-group category display order,
 * preserving each assignment's optional sponsorship_detail note.
 */
export function groupMemberGroupSponsors(sponsors = [], assignments = [], categories = []) {
  const sponsorMap = new Map(sponsors.map((s) => [s.id, s]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const buckets = new Map();

  for (const assignment of assignments) {
    const sponsor = sponsorMap.get(assignment.sponsor_id);
    if (!sponsor) continue;
    const key = categoryMap.has(assignment.category_id) ? assignment.category_id : '__none__';
    if (!buckets.has(key)) buckets.set(key, []);
    const detail = typeof assignment.sponsorship_detail === 'string'
      ? assignment.sponsorship_detail.trim() || null
      : null;
    buckets.get(key).push({
      ...sponsor,
      sponsorship_detail: detail,
    });
  }

  const sortSponsors = (list) =>
    [...list].sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  const result = [...buckets]
    .filter(([id]) => id !== '__none__')
    .map(([id, list]) => {
      const category = categoryMap.get(id);
      return {
        id,
        name: category.name || '',
        display_order: category.display_order ?? 0,
        sponsors: sortSponsors(list),
      };
    })
    .sort((a, b) => (a.display_order - b.display_order) || a.name.localeCompare(b.name));

  if (buckets.has('__none__')) {
    result.push({
      id: '__none__',
      name: result.length ? 'Other Sponsors' : '',
      display_order: 9999,
      sponsors: sortSponsors(buckets.get('__none__')),
    });
  }

  return result;
}

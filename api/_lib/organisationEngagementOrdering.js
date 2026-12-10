import { engagementError } from './organisationEngagementSettings.js';

const compareText = (a, b) => String(a || '').localeCompare(String(b || ''), 'en', { sensitivity: 'base', numeric: true });
const memberKeys = ['name', 'enabled', 'lastActivity', 'registrations', 'attendances'];

export function sortEngagementMembers(rows, sortBy = 'name', sortDirection = 'asc') {
  if (!memberKeys.includes(sortBy) || !['asc', 'desc'].includes(sortDirection)) {
    throw engagementError('Invalid member sorting', 400);
  }
  const value = row => sortBy === 'lastActivity'
    ? (row.lastActivity && Number.isFinite(+new Date(row.lastActivity)) ? +new Date(row.lastActivity) : null)
    : row[sortBy];
  return [...rows].sort((a, b) => {
    const av = value(a), bv = value(b);
    // Unknown values always follow recorded values, in either direction.
    if (av == null && bv != null) return 1;
    if (bv == null && av != null) return -1;
    const compared = av == null ? 0 : sortBy === 'name' ? compareText(av, bv) : Number(av) - Number(bv);
    return compared * (sortDirection === 'desc' ? -1 : 1) || compareText(a.name, b.name) || compareText(a.id, b.id);
  });
}

export function orderEngagementCategory(category, rows) {
  if (category === 'events' || category === 'learning') {
    const date = value => value && Number.isFinite(+new Date(value)) ? +new Date(value) : -Infinity;
    return [...rows].sort((a, b) => (date(b.date) - date(a.date)) || compareText(a.title, b.title) || compareText(a.id, b.id));
  }
  if (category === 'meetings') {
    const date = value => value && Number.isFinite(+new Date(value)) ? +new Date(value) : -Infinity;
    return [...rows]
      .map(row => {
        const pairs = (row.memberIds || []).map((id, index) => ({ id, name: row.memberNames?.[index] || 'Member' }))
          .sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id));
        return { ...row, memberIds: pairs.map(p => p.id), memberNames: pairs.map(p => p.name) };
      })
      .sort((a, b) => (date(b.date) - date(a.date)) || compareText(a.id, b.id));
  }
  if (category !== 'groups') return rows;
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.groupId)) groups.set(row.groupId, {
      id: row.groupId, groupId: row.groupId, title: row.title, href: row.href,
      date: null, memberIds: [], memberNames: [], members: [],
    });
    const group = groups.get(row.groupId);
    row.memberIds.forEach((id, index) => group.members.push({ id, name: row.memberNames[index], detail: row.detail }));
  }
  return [...groups.values()].sort((a, b) => compareText(a.title, b.title) || compareText(a.id, b.id)).map(group => {
    group.members.sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id));
    group.memberIds = group.members.map(member => member.id);
    group.memberNames = group.members.map(member => member.name);
    return group;
  });
}

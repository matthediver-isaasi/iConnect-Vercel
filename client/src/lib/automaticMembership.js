/**
 * Helpers for the automatic membership feature.
 *
 * Backend contract:
 *  GET  /api/member-groups/automatic-membership[?group_id=<id>]
 *       → { fields: { member: { core, custom }, organization: { core, custom },
 *                     organization_group: { core, custom } }, group? }
 *       Each field descriptor has field_key (backend may also send key — tolerate both).
 *
 *  POST /api/member-groups/automatic-membership
 *       { action: 'preview', groupId?, config: { enabled, role, filterGroups, roles } }
 *       → { matchCount, validationErrors }
 *
 *       { action: 'reconcile', groupId }
 *       → { queued: true } | { synced: true }
 *
 * Canonical operator codes (backend allowlist):
 *   text:    equals, not_equals, contains, is_empty, is_not_empty
 *   number:  equals, not_equals, greater_than, less_than, is_empty, is_not_empty
 *   date:    equals, before, after, is_empty, is_not_empty
 *   boolean: is_true, is_false, is_empty, is_not_empty  (no separate value input)
 *   select:  equals, not_equals, is_one_of, is_not_one_of, is_empty, is_not_empty
 *
 * Sync statuses: idle | queued | running | error
 *   idle = last sync completed successfully (no error).
 */

/**
 * Return the list of operator options for a given data_type.
 * Each entry: { value, label }
 */
export function operatorsForDataType(dataType) {
  switch (dataType) {
    case 'boolean':
      return [
        { value: 'is_true', label: 'is true' },
        { value: 'is_false', label: 'is false' },
        { value: 'is_empty', label: 'is empty' },
        { value: 'is_not_empty', label: 'is not empty' },
      ];
    case 'number':
    case 'decimal':
      return [
        { value: 'equals', label: 'equals' },
        { value: 'not_equals', label: 'not equals' },
        { value: 'greater_than', label: 'greater than' },
        { value: 'less_than', label: 'less than' },
        { value: 'is_empty', label: 'is empty' },
        { value: 'is_not_empty', label: 'is not empty' },
      ];
    case 'date':
      return [
        { value: 'equals', label: 'on' },
        { value: 'before', label: 'before' },
        { value: 'after', label: 'after' },
        { value: 'is_empty', label: 'is empty' },
        { value: 'is_not_empty', label: 'is not empty' },
      ];
    case 'select':
      return [
        { value: 'equals', label: 'equals' },
        { value: 'not_equals', label: 'not equals' },
        { value: 'is_one_of', label: 'is one of' },
        { value: 'is_not_one_of', label: 'is not one of' },
        { value: 'is_empty', label: 'is empty' },
        { value: 'is_not_empty', label: 'is not empty' },
      ];
    case 'multi_select':
      return [
        { value: 'is_one_of', label: 'contains one of' },
        { value: 'is_not_one_of', label: 'contains none of' },
        { value: 'is_empty', label: 'is empty' },
        { value: 'is_not_empty', label: 'is not empty' },
      ];
    case 'event_registration':
      return [
        { value: 'registered_for', label: 'is registered for' },
      ];
    default: // text
      return [
        { value: 'contains', label: 'contains' },
        { value: 'equals', label: 'equals' },
        { value: 'not_equals', label: 'not equals' },
        { value: 'is_empty', label: 'is empty' },
        { value: 'is_not_empty', label: 'is not empty' },
      ];
  }
}

/** True when the operator does not need a value input. */
export function isNullaryOperator(op) {
  return (
    op === 'is_empty' ||
    op === 'is_not_empty' ||
    op === 'is_true' ||
    op === 'is_false'
  );
}

/** True when the operator expects an array value (multi-select style). */
export function isMultiValueOperator(op) {
  return op === 'is_one_of' || op === 'is_not_one_of';
}

/**
 * Normalise a condition value before sending to the backend:
 * - is_one_of / is_not_one_of: wrap scalar in array if needed
 * - nullary ops: undefined (no value field)
 * - everything else: string as-is
 */
export function normalizeConditionValue(operator, value) {
  if (isNullaryOperator(operator)) return undefined;
  if (isMultiValueOperator(operator)) {
    if (Array.isArray(value)) return value;
    return value != null && value !== '' ? [value] : [];
  }
  return value;
}

/**
 * Build a flat list of field descriptor options from the fields metadata
 * returned by the GET endpoint.
 *
 * Returns: [ { field_key, label, entity_scope, field_type, data_type, options?, _label } ]
 *
 * Tolerates backends that send `key` instead of (or in addition to) `field_key`.
 */
export function buildFieldOptions(fieldsData) {
  if (!fieldsData) return [];
  const out = [];
  const scopes = [
    { scope: 'member', label: 'Member' },
    { scope: 'organization', label: 'Organisation' },
    { scope: 'organization_group', label: 'Organisation Group' },
    { scope: 'event_registration', label: 'Event' },
  ];
  for (const { scope, label: scopeLabel } of scopes) {
    const scopeFields = fieldsData[scope];
    if (!scopeFields) continue;
    for (const fieldType of ['core', 'custom']) {
      const list = scopeFields[fieldType];
      if (!Array.isArray(list)) continue;
      for (const f of list) {
        const fieldKey = f.field_key || f.key || '';
        if (!fieldKey) continue;
        // Organisation groups expose only their name as a core rule field.
        if (scope === 'organization_group' && fieldType === 'core' && fieldKey !== 'name') continue;
        out.push({
          ...f,
          field_key: fieldKey,
          entity_scope: scope,
          field_type: fieldType,
          _label: `${scopeLabel} · ${f.label || fieldKey}`,
        });
      }
    }
  }
  return out;
}

/** Stable selector identity: neither scopes nor core/custom fields may collide. */
export function fieldOptionKey(field) {
  return JSON.stringify([field.entity_scope, field.field_type, field.field_key]);
}

/** Stable key for a standard/complex event reference. */
export function eventRefKey(ref) {
  return `${ref?.event_type || ''}:${ref?.event_id || ''}`;
}

/**
 * Format an event start_date as dd/mm/yy (returns empty string when missing/invalid).
 * Parses leading YYYY-MM-DD directly when present so timezone offsets cannot shift the calendar day.
 */
export function formatEventShortDate(startDate) {
  if (!startDate) return '';
  const raw = String(startDate).trim();
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const [, yyyy, mm, dd] = isoMatch;
    return `${dd}/${mm}/${yyyy.slice(-2)}`;
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yy = String(d.getUTCFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

/** Format an event label with its dd/mm/yy date postfixed (e.g. "Annual Webinar - 10/05/26"). */
export function formatEventOptionLabel(event) {
  const title = event?.title || 'Untitled event';
  const shortDate = formatEventShortDate(event?.start_date);
  return shortDate ? `${title} - ${shortDate}` : title;
}

/** Sort events alphabetically by title (case-insensitive), then by start_date ascending. */
export function sortEventsAlphabetically(events) {
  if (!Array.isArray(events)) return [];
  return [...events].sort((a, b) => {
    const titleCmp = String(a?.title || '').localeCompare(String(b?.title || ''), undefined, { sensitivity: 'base' });
    if (titleCmp !== 0) return titleCmp;
    const aTime = a?.start_date ? new Date(a.start_date).getTime() : Infinity;
    const bTime = b?.start_date ? new Date(b.start_date).getTime() : Infinity;
    if (aTime !== bTime) return aTime - bTime;
    return String(a?.event_id || '').localeCompare(String(b?.event_id || ''));
  });
}

/**
 * Filter events by a forward type-ahead query against title, formatted dd/mm/yy date,
 * and event type label.
 */
export function filterEventsByQuery(events, query) {
  const list = Array.isArray(events) ? events : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  return list.filter((ev) => {
    const label = formatEventOptionLabel(ev).toLowerCase();
    const typeLabel = ev?.event_type === 'complex' ? 'complex' : 'standard';
    return label.includes(q) || typeLabel.includes(q);
  });
}

/** Human-readable attendance policy summary for a tenant event in the rule editor. */
export function formatEventAttendanceSummary(event) {
  const policy = event?.attendance_policy;
  if (!policy || !policy.enabled) {
    return 'Online attendance tracking disabled — QR/manual check-in only';
  }
  if (!policy.supported) {
    return 'Online attendance provider not configured — QR/manual check-in only';
  }
  const providerLabel = policy.provider === 'teams' ? 'Microsoft Teams' : 'Zoom';
  const mins = Number(policy.threshold_minutes ?? 1);
  const unit = mins === 1 ? 'min' : 'mins';
  return `Online attendance: ${providerLabel} (min ${mins} ${unit}) or QR/manual check-in`;
}

/** A blank filter group with one empty condition. */
export function blankFilterGroup() {
  return { conditions: [blankCondition()] };
}

/** A blank condition. */
export function blankCondition() {
  return {
    entity_scope: 'member',
    field_type: 'core',
    field_key: '',
    data_type: 'text',
    operator: 'contains',
    value: '',
  };
}

/**
 * Validate automatic membership config before save.
 * Returns an array of error strings; empty = valid.
 */
export function validateAutoConfig({ enabled, role, filterGroups, availableRoles }) {
  if (!enabled) return [];
  const errors = [];
  if (!role) {
    errors.push('An automatic membership role must be selected.');
  } else if (availableRoles && availableRoles.length > 0 && !availableRoles.includes(role)) {
    errors.push("The selected automatic membership role is not in the group's role list.");
  }
  if (!Array.isArray(filterGroups) || filterGroups.length === 0) {
    errors.push('At least one filter group with at least one condition is required.');
    return errors;
  }
  let hasAnyCondition = false;
  for (const [gi, fg] of filterGroups.entries()) {
    if (!Array.isArray(fg.conditions) || fg.conditions.length === 0) continue;
    for (const [ci, cond] of fg.conditions.entries()) {
      if (!cond.field_key) {
        errors.push(`Filter group ${gi + 1}, condition ${ci + 1}: a field must be selected.`);
      } else if (cond.entity_scope === 'event_registration') {
        hasAnyCondition = true;
        const selectedEvents = Array.isArray(cond.value) ? cond.value : [];
        if (selectedEvents.length === 0) {
          errors.push(`Filter group ${gi + 1}, condition ${ci + 1}: at least one event must be selected.`);
        } else if (selectedEvents.some(ref => !ref || (ref.event_type !== 'standard' && ref.event_type !== 'complex') || !ref.event_id)) {
          errors.push(`Filter group ${gi + 1}, condition ${ci + 1}: selected events are invalid.`);
        }
      } else {
        hasAnyCondition = true;
        if (!isNullaryOperator(cond.operator)) {
          const val = cond.value;
          const isEmpty = val === '' || val == null || (Array.isArray(val) && val.length === 0);
          if (isEmpty) {
            errors.push(`Filter group ${gi + 1}, condition ${ci + 1}: a value is required.`);
          }
        }
      }
    }
  }
  if (!hasAnyCondition) {
    errors.push('At least one complete condition is required.');
  }
  return errors;
}

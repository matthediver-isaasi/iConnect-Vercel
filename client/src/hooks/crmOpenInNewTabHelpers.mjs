export const CRM_OPEN_IN_NEW_TAB_DEFAULT = true;
export const CRM_OPEN_IN_NEW_TAB_DESCRIPTION = 'CRM list open record in new tab preference';

export function crmOpenInNewTabPreferenceKey(memberId) {
  if (!memberId) return null;
  return `crm_open_in_new_tab_${memberId}`;
}

export function crmOpenInNewTabStorageKey(tenantId, memberId) {
  if (!memberId) return null;
  return `crm_open_in_new_tab_${tenantId || 'default'}_${memberId}`;
}

export function parseOpenInNewTabValue(raw, fallback = CRM_OPEN_IN_NEW_TAB_DEFAULT) {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === 'boolean') return parsed;
    if (parsed && typeof parsed === 'object' && typeof parsed.openInNewTab === 'boolean') {
      return parsed.openInNewTab;
    }
  } catch {
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
  }
  return fallback;
}

export function serializeOpenInNewTabValue(openInNewTab) {
  return JSON.stringify({ openInNewTab: Boolean(openInNewTab) });
}

export function readLocalOpenInNewTab(tenantId, memberId) {
  const key = crmOpenInNewTabStorageKey(tenantId, memberId);
  if (!key || typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const parsed = parseOpenInNewTabValue(raw, null);
    return typeof parsed === 'boolean' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeLocalOpenInNewTab(tenantId, memberId, openInNewTab) {
  const key = crmOpenInNewTabStorageKey(tenantId, memberId);
  if (!key || typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, serializeOpenInNewTabValue(openInNewTab));
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function shouldOpenInNewTab(openInNewTab, event) {
  return Boolean(openInNewTab || event?.metaKey || event?.ctrlKey);
}

export function navigateToCrmRecord(url, { openInNewTab = true, event = null, navigate, openWindow } = {}) {
  if (!url) return;
  if (shouldOpenInNewTab(openInNewTab, event)) {
    const opener = openWindow || (typeof window !== 'undefined' ? window.open.bind(window) : null);
    if (opener) opener(url, '_blank', 'noopener,noreferrer');
    return;
  }
  if (typeof navigate === 'function') {
    navigate(url);
  }
}

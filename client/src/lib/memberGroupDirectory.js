import { isMemberGroupAccessClosed } from '../../../shared/memberGroupAccess.js';

export function isMemberGroupDirectoryVisible(group, nowMs = Date.now()) {
  return !!group
    && group.is_active !== false
    && group.hide_on_group_page !== true
    && !isMemberGroupAccessClosed(group, nowMs);
}

export function resolveHideOnGroupPage(group) {
  return group?.hide_on_group_page === true;
}
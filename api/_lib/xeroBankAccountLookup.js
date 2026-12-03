// A Xero bank-account setting may hold the account Code, its exact Name, or
// its AccountID. Xero lets bank accounts exist without a Code (BNMS's
// "GoCardless-GBP" has none), so a code-only lookup cannot reach them.
// The chosen account must match EXACTLY one of those three; a value that is
// one account's Code and another's Name is ambiguous and never resolved.

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidXeroBankAccountSetting(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 150
    && !/["\\\u0000-\u001f]/.test(value.trim());
}

/** Accounts endpoint path + query (relative to /api.xro/2.0). */
export function xeroBankAccountLookupPath(value) {
  const v = String(value || '').trim();
  if (!isValidXeroBankAccountSetting(v)) throw new Error('Invalid Xero bank account setting');
  const where = GUID.test(v)
    ? `AccountID==Guid(${JSON.stringify(v)})`
    : `Code==${JSON.stringify(v)} OR Name==${JSON.stringify(v)}`;
  return `/Accounts?where=${encodeURIComponent(where)}`;
}

/** The single account the setting identifies, or null when absent/ambiguous. */
export function selectXeroBankAccount(accounts, value) {
  const v = String(value || '').trim();
  const matches = (Array.isArray(accounts) ? accounts : []).filter(account => account && (
    account.Code === v || account.Name === v || String(account.AccountID || '').toLowerCase() === v.toLowerCase()));
  return matches.length === 1 ? matches[0] : null;
}

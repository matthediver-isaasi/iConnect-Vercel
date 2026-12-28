/**
 * The sign-in page for what a member typed: a workspace name, its iconn.app
 * address or the organisation's own domain. Null when it is none of those.
 */
export function memberLoginUrl(input) {
  const host = String(input || "").trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/?#]/)[0];
  const label = "[a-z0-9](?:[a-z0-9-]*[a-z0-9])?";
  if (!new RegExp(`^${label}(?:\\.${label})*$`).test(host)) return null;
  // The platform's own address has no members of its own.
  if (host === "iconn.app" || host === "www.iconn.app") return null;
  return `https://${host.includes(".") ? host : `${host}.iconn.app`}/login`;
}

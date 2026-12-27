/**
 * Moves a signed-in administrator into their linked member session through the
 * existing portal access mechanism, which keeps the way back to admin.
 */
export async function openWorkspace({ fetchImpl = fetch, navigate = (url) => window.location.replace(url), landing = "Dashboard" } = {}) {
  const response = await fetchImpl("/api/admin/portal-session", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.success || !data.redirectUrl) {
    throw new Error(data.error || "Unable to open the workspace");
  }
  navigate(`${data.redirectUrl}&landing=${encodeURIComponent(landing)}`);
}

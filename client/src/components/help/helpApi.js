import { getActiveTenantId } from "@/api/base44Client";

export async function helpFetch(path, { body, ...options } = {}) {
  const tenantId = getActiveTenantId();
  const res = await fetch(path, {
    credentials: "include",
    ...options,
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(tenantId ? { "X-Tenant-Id": tenantId } : {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || "Something went wrong. Please try again.");
    error.status = res.status;
    throw error;
  }
  return data;
}

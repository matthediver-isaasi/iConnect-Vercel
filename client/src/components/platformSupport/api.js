import { adminFetch } from "@/lib/adminFetch";
import { LIMITS } from "@shared/platformSupport.js";

async function call(fetchImpl, url, method = "GET", body) {
  const response = await fetchImpl(url, {
    method,
    credentials: "include",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

// Workspace administrators send their organisation with each request; the platform team has none.
export const workspaceCall = (url, method, body) => call(adminFetch, url, method, body);
export const platformCall = (url, method, body) => call((u, o) => fetch(u, o), url, method, body);

/** Sends one file straight to private storage using a one-off address from the server. */
export async function uploadAttachment(request, uploadUrl, file, extra = {}) {
  if (file.size > LIMITS.fileBytes) throw new Error("Each file must be 10 MB or smaller.");
  const { path, signedUrl } = await request(uploadUrl, "POST", { fileName: file.name, size: file.size, ...extra });
  const uploaded = await fetch(signedUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!uploaded.ok) throw new Error(`Could not upload ${file.name}.`);
  return { path, name: file.name };
}

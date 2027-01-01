const API = "/api/platform/help-articles";

async function request(url, options) {
  const res = await fetch(url, { credentials: "include", ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not complete the request.");
  return data;
}

export const adminHelp = {
  list: () => request(API),
  get: (id) => request(`${API}?id=${encodeURIComponent(id)}`),
  action: (action, fields = {}) => request(API, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...fields }),
  }),
};

export async function uploadImage(file) {
  const { uploadUrl, publicUrl } = await adminHelp.action("image_upload_url", { contentType: file.type, size: file.size });
  const res = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
  if (!res.ok) throw new Error("The image could not be uploaded.");
  return publicUrl;
}

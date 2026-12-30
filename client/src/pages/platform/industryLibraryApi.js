const API = '/api/platform/industry-content';

async function read(response) {
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || 'The request failed.');
  return json;
}

export const getLibrary = (params) => fetch(params ? `${API}?${new URLSearchParams(params)}` : API, { credentials: 'include' }).then(read);

export const postLibrary = (body) => fetch(API, {
  method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}).then(read);

/** Upload a file to the private library and return its asset record. */
export async function uploadAsset(file) {
  const { uploadUrl, path } = await postLibrary({ action: 'upload_url', contentType: file.type, size: file.size });
  const sent = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!sent.ok) throw new Error('The file could not be uploaded.');
  return (await postLibrary({ action: 'register_asset', path, fileName: file.name })).asset;
}

export const formatDate = (value) => (value
  ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

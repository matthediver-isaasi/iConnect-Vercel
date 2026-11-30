// Client for /api/badge-templates. Errors carry the server message.
const BASE = '/api/badge-templates';

async function request(path, { method = 'GET', body, raw = false } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.code = payload.code || null;
    throw error;
  }
  return raw ? response : response.json();
}

const item = id => `/${encodeURIComponent(id)}`;

export const badgeTemplatesApi = {
  list: (archived = false) => request(archived ? '?archived=1' : ''),
  create: (name, description) => request('', { method: 'POST', body: { name, description } }),
  get: id => request(item(id)),
  save: (id, { expectedRevision, name, description, definition }) => request(item(id), {
    method: 'PATCH', body: { expected_revision: expectedRevision, name, description, definition },
  }),
  publish: (id, expectedRevision) => request(`${item(id)}?action=publish`, { method: 'POST', body: { expected_revision: expectedRevision } }),
  archive: (id, archived) => request(`${item(id)}?action=${archived ? 'archive' : 'restore'}`, { method: 'POST', body: {} }),
  version: (id, version) => request(`${item(id)}?action=version&version=${encodeURIComponent(version)}`),
  events: () => request('?action=events'),
  attendees: (eventId, kind, search) => request(`?action=attendees&event_id=${encodeURIComponent(eventId)}&kind=${encodeURIComponent(kind)}&search=${encodeURIComponent(search || '')}`),
  uploadAsset: (filename, dataBase64) => request('?action=asset', { method: 'POST', body: { filename, data_base64: dataBase64 } }),
  assetUrl: id => `${BASE}?action=asset&id=${encodeURIComponent(id)}`,
  /** Returns { blob, report }. */
  async render(id, { definition, version, source, format = 'png', target = 'preview', dpi }) {
    const response = await request(`${item(id)}?action=preview`, {
      method: 'POST', raw: true, body: { definition, version, source, format, target, dpi },
    });
    const header = response.headers.get('X-Badge-Report');
    let report = null;
    try { report = header ? JSON.parse(atob(header)) : null; } catch { report = null; }
    return { blob: await response.blob(), report };
  },
};

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The file could not be read'));
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.readAsDataURL(file);
  });
}

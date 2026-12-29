/**
 * Database functions, triggers and constraints still say "tenant". Clients
 * must see "workspace", so reword database error text as it enters the server.
 * Identifiers (tenant_id, constraint names) are kept for code that matches them.
 * Error codes and HTTP statuses are never changed.
 */
const TOKEN = /[^\s"'`()<>]+/g;
const IDENTIFIER = /[_=@]|^\/|\.\w|:\w|x-tenant-id/i;

export function toWorkspaceWording(text) {
  if (typeof text !== 'string' || !/tenant/i.test(text)) return text;
  return text.replace(TOKEN, (token) => (IDENTIFIER.test(token) ? token
    : token.replace(/\btenant(s?)\b/gi, (word, plural) => {
      const workspace = word[0] === 'T' ? 'Workspace' : 'workspace';
      return workspace + plural;
    })));
}

// PostgreSQL row details quote stored values, which are the client's own words.
const ROW_VALUES = /^(Key |Failing row )/;

function rewordError(body) {
  let changed = false;
  for (const field of ['message', 'details', 'hint']) {
    if (field === 'details' && ROW_VALUES.test(body?.details || '')) continue;
    const next = toWorkspaceWording(body?.[field]);
    if (next === body?.[field]) continue;
    body[field] = next;
    changed = true;
  }
  return changed;
}

/** A fetch for Supabase clients that rewords failed database (PostgREST) responses. */
export function workspaceWordingFetch(baseFetch) {
  return async (input, init) => {
    const response = await (baseFetch || fetch)(input, init);
    if (response.ok || !String(input?.url || input).includes('/rest/v1/')) return response;
    let body;
    try {
      body = JSON.parse(await response.clone().text());
    } catch {
      return response;
    }
    if (!rewordError(body)) return response;
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    return new Response(JSON.stringify(body), { status: response.status, statusText: response.statusText, headers });
  };
}

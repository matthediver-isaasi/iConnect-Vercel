/**
 * Asks for a workspace's queued content to be indexed now, in a run of its own,
 * so nobody waits for it. Never throws: the five-minute job is the backstop.
 */
const DISPATCH_WAIT_MS = 2000;

export async function requestWorkspaceIndexing(tenantId, { env = process.env, send = fetch } = {}) {
  // Only a configured address may receive the cron secret, never a request header.
  const origin = env.VITE_APP_URL || (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : '');
  if (!tenantId || !env.CRON_SECRET || !origin.startsWith('https://')) return false;
  try {
    await send(`${new URL(origin).origin}/api/cron/index-new-workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.CRON_SECRET}` },
      body: JSON.stringify({ tenantId }),
      signal: AbortSignal.timeout(DISPATCH_WAIT_MS),
    });
    return true;
  } catch (error) {
    // Giving up waiting is expected: the run carries on without us.
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return true;
    console.warn('[workspaceIndexing] could not start indexing:', error.message);
    return false;
  }
}

/**
 * Whether a tenant's custom web domain really reaches us, and if not, exactly
 * which DNS records its owner has to add. The hosting provider's "verified"
 * flag only proves ownership: DNS is reported separately, so both are needed.
 */
import { isApexDomain } from './publicBaseUrl.js';

// Used only if the provider offers no recommendation.
const DEFAULT_A = '76.76.21.21';
const DEFAULT_CNAME = 'cname.vercel-dns.com';

/** The part of a host name that goes in the registrar's "Name" box. */
export function recordName(host) {
  const labels = host.split('.');
  let apexLength = 2;
  if (labels.length > 2 && isApexDomain(labels.slice(-3).join('.'))) apexLength = 3;
  return labels.slice(0, -apexLength).join('.') || '@';
}

/**
 * The addresses a custom domain has to answer on. A bare domain also needs
 * www, because production email links use it.
 */
export function webHosts(domain) {
  return isApexDomain(domain) && !domain.startsWith('www.') ? [domain, `www.${domain}`] : [domain];
}

const best = (list) => [...(list || [])].sort((a, b) => a.rank - b.rank)[0]?.value;

export function pointingRecord(domain, config) {
  const name = recordName(domain);
  if (name === '@') return { type: 'A', name, value: best(config?.recommendedIPv4)?.[0] || DEFAULT_A };
  return { type: 'CNAME', name, value: (best(config?.recommendedCNAME) || DEFAULT_CNAME).replace(/\.$/, '') };
}

/**
 * Every address must work. `checked: false` means the provider could not be
 * asked; that is never reported as working.
 */
export async function getDomainDnsStatus(domain, options) {
  const hosts = await Promise.all(webHosts(domain).map((host) => getHostStatus(host, options)));
  return {
    verified: hosts.every((host) => host.verified),
    checked: hosts.every((host) => host.checked),
    records: hosts.flatMap((host) => host.records),
  };
}

async function getHostStatus(domain, {
  token = process.env.VERCEL_API_TOKEN,
  projectId = process.env.VERCEL_PROJECT_ID,
  teamId = process.env.VERCEL_TEAM_ID,
  fetchImpl = fetch,
} = {}) {
  const read = async (path, params = {}) => {
    const query = new URLSearchParams(teamId ? { ...params, teamId } : params).toString();
    const response = await fetchImpl(`https://api.vercel.com${path}${query ? `?${query}` : ''}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    // A domain that was never attached is a real answer, not a failure.
    if (response.status === 404) return { verified: false };
    if (!response.ok) throw new Error(`Domain lookup failed (${response.status})`);
    return response.json();
  };

  const name = encodeURIComponent(domain);
  try {
    if (!token || !projectId) throw new Error('Domain lookup is not configured');
    const [attached, config] = await Promise.all([
      read(`/v9/projects/${projectId}/domains/${name}`),
      read(`/v6/domains/${name}/config`, { projectIdOrName: projectId }),
    ]);
    const pointed = config.misconfigured === false;
    const verified = attached.verified === true && pointed;
    const records = [];
    if (!pointed) records.push(pointingRecord(domain, config));
    // Asked for when the domain is already known to another hosting account.
    for (const proof of attached.verified ? [] : attached.verification || []) {
      records.push({ type: proof.type, name: recordName(proof.domain), value: proof.value });
    }
    return { verified, checked: true, records };
  } catch (error) {
    console.error('[Domain DNS]', domain, error.message);
    return { verified: false, checked: false, records: [pointingRecord(domain)] };
  }
}

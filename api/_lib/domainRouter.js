/**
 * Shared domain router helper for consolidated Vercel serverless functions.
 *
 * Mirrors the proven api/lms/router.js and api/videos/router.js pattern:
 *  - Resolves path segments from req.url pathname first, falling back to the
 *    Vercel rewrite query parameter (e.g. __awardsPath).
 *  - Strips the internal rewrite query parameter from req.query.
 *  - Overlays matched URL path params onto req.query so caller query strings
 *    can never override path-derived parameters.
 */
import { packageGate } from './packageGate.js';

export function resolveDomainSegments(req, prefix, queryParam) {
  const rawUrl = typeof req?.url === 'string' ? req.url : '';
  const pathname = rawUrl.split('?')[0].replace(/\/+$/, '');
  const apiPrefix = `/api/${prefix}`;
  const barePrefix = `/${prefix}`;

  if (pathname === apiPrefix || pathname === barePrefix) {
    return [];
  }

  for (const base of [`${apiPrefix}/`, `${barePrefix}/`]) {
    if (pathname.startsWith(base) && pathname !== `${base}router`) {
      const rawSegments = pathname.slice(base.length).split('/').filter(Boolean);
      const decoded = [];
      for (const seg of rawSegments) {
        try {
          decoded.push(decodeURIComponent(seg));
        } catch {
          return null;
        }
      }
      return decoded;
    }
  }

  const qPath = req?.query?.[queryParam];
  if (Array.isArray(qPath)) {
    const rawSegments = qPath.flatMap((s) => String(s).split('/')).filter(Boolean);
    const decoded = [];
    for (const seg of rawSegments) {
      try {
        decoded.push(decodeURIComponent(seg));
      } catch {
        return null;
      }
    }
    return decoded;
  }

  if (typeof qPath === 'string' && qPath.trim()) {
    const rawSegments = qPath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    const decoded = [];
    for (const seg of rawSegments) {
      try {
        decoded.push(decodeURIComponent(seg));
      } catch {
        return null;
      }
    }
    return decoded;
  }

  return [];
}

/**
 * Match resolved segments against a pre-sorted route table.
 * Each route entry has: { pattern: Array<{ static?: string, param?: string }>, handler }
 * Static segments are sorted ahead of dynamic [param] segments by the generator,
 * matching Vercel's filesystem route precedence.
 */
export function matchRouteTable(routes, segments) {
  if (!Array.isArray(segments)) return null;

  for (const route of routes) {
    if (route.pattern.length !== segments.length) continue;
    const params = {};
    let matched = true;
    for (let i = 0; i < route.pattern.length; i++) {
      const token = route.pattern[i];
      if (token.static !== undefined) {
        if (segments[i] !== token.static) {
          matched = false;
          break;
        }
      } else if (token.param !== undefined) {
        params[token.param] = segments[i];
      }
    }
    if (matched) {
      return { handler: route.handler, params };
    }
  }

  return null;
}

export function createDomainRouter({ prefix, queryParam, routes, notFoundMessage = 'Endpoint not found', gate = packageGate }) {
  return async function domainRouterHandler(req, res) {
    const segments = resolveDomainSegments(req, prefix, queryParam);
    if (segments === null) {
      return res.status(400).json({ error: 'Malformed request path' });
    }

    const matched = matchRouteTable(routes, segments);
    if (!matched) {
      return res.status(404).json({ error: notFoundMessage });
    }

    const nextQuery = { ...(req.query || {}) };
    delete nextQuery[queryParam];
    req.query = { ...nextQuery, ...matched.params };

    const blocked = await gate.check(req, [prefix, ...segments].join('/'));
    if (blocked) return res.status(blocked.status).json(blocked.body);

    return matched.handler(req, res);
  };
}

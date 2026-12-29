import { isSalesDomain, isSignupPath } from './shared/salesHosts.js';
import { signupRedirect } from './shared/platformHost.js';
import { FAVICON_PATHS } from './shared/tenantFavicon.js';

const CRAWLER_USER_AGENTS = [
  'googlebot',
  'google-inspectiontool',
  'google-structured-data-testing-tool',
  'storebot-google',
  'bingbot',
  'slurp',
  'duckduckbot',
  'baiduspider',
  'yandexbot',
  'sogou',
  'facebookexternalhit',
  'twitterbot',
  'linkedinbot',
  'whatsapp',
  'telegrambot',
  'applebot',
  'petalbot',
  'semrushbot',
  'ahrefsbot',
  'mj12bot',
  'pinterest',
  'discordbot',
];

export const config = {
  matcher: [
    '/',
    '/favicon.ico',
    '/favicon.png',
    '/favicon-32.png',
    '/favicon-192.png',
    '/favicon-512.png',
    '/apple-touch-icon.png',
    '/site.webmanifest',
    '/((?!api/|_next/|_vercel/|sitemap\\.xml|robots\\.txt|favicon\\.ico|.*\\..*).*)',
  ],
};

// Tenant-free static pages served only on the platform apex domain (see the
// host-conditioned rewrites in vercel.json). Browsers and crawlers alike must
// reach the static file, never the tenant prerender or the SaaS landing SPA.
const APEX_STATIC_PAGES = new Set(['/checkin-app/privacy', '/checkin-app/support']);
const APEX_HOSTS = new Set(['iconn.app', 'www.iconn.app']);

export function isApexStaticPage(hostname, pathname) {
  return APEX_HOSTS.has(String(hostname || '').toLowerCase()) && APEX_STATIC_PAGES.has(pathname);
}

export default async function middleware(request) {
  const userAgent = request.headers.get('user-agent') || '';
  const ua = userAgent.toLowerCase();
  const staticUrl = new URL(request.url);
  if (isApexStaticPage(staticUrl.hostname, staticUrl.pathname)) {
    return;
  }

  // Live signup lives on isaasi.co.uk. Where it is served, crawlers get the app
  // itself: there is no prerendered copy.
  if (isSignupPath(staticUrl.pathname)) {
    const signupUrl = signupRedirect(staticUrl.hostname, staticUrl.pathname, staticUrl.search);
    return signupUrl ? Response.redirect(signupUrl, 307) : undefined;
  }

  // The other sales pages have no prerendered copy: crawlers get the app itself,
  // not the "Not found" the tenant prerender would give them.
  if ((APEX_HOSTS.has(staticUrl.hostname) || isSalesDomain(staticUrl.hostname))
    && /^\/iconnect\/(?!yourmembership-alternative|case-studies)./i.test(staticUrl.pathname)) {
    return;
  }

  const isCrawler = CRAWLER_USER_AGENTS.some(bot => ua.includes(bot));
  const requestUrl = new URL(request.url);
  const isRoot = requestUrl.pathname === '/';
  const isFavicon = FAVICON_PATHS.includes(requestUrl.pathname);
  const isManifest = requestUrl.pathname === '/site.webmanifest';
  if (!isCrawler && !isRoot && !isFavicon && !isManifest) {
    return;
  }

  const url = new URL(request.url);
  const pathname = url.pathname;

  const fullPath = pathname + url.search;
  const prerenderUrl = new URL(isManifest ? '/api/public/manifest' : isFavicon ? '/api/public/favicon' :
    (!isCrawler ? '/api/render' : '/api/public/prerender'), request.url);
  prerenderUrl.searchParams.set('path', fullPath);

  try {
    const response = await fetch(prerenderUrl.toString(), {
      method: request.method,
      redirect: 'manual',
      headers: {
        'host': request.headers.get('host') || '',
        'x-forwarded-host': request.headers.get('x-forwarded-host') || request.headers.get('host') || '',
        'x-forwarded-proto': 'https',
        'user-agent': userAgent,
        'x-original-uri': fullPath,
      },
    });

    const status = response.status;
    if (isFavicon || isManifest || status === 200 || status === 410 || status === 404 || status >= 500) {
      return new Response(request.method === 'HEAD' ? null : response.body, {
        status,
        headers: {
          'content-type': response.headers.get('content-type') || 'text/html',
          'cache-control': response.headers.get('cache-control') || 'public, max-age=300',
          'x-prerendered': 'true',
          'vary': 'Host, X-Forwarded-Host',
          ...(response.headers.has('content-length') ? { 'content-length': response.headers.get('content-length') } : {}),
          ...(response.headers.has('allow') ? { allow: response.headers.get('allow') } : {}),
          ...(response.headers.has('location') ? { location: response.headers.get('location') } : {}),
          ...(isFavicon ? { 'x-content-type-options': 'nosniff' } : {}),
        },
      });
    }

    if (status >= 300 && status < 400) {
      const location = response.headers.get('location');
      if (location) {
        return new Response(null, {
          status,
           headers: { 'location': location, 'cache-control': 'private, no-store' },
        });
      }
    }
  } catch (err) {
    console.error('[Middleware] Prerender fetch error:', err);
  }

  if (isFavicon || isManifest) return new Response(null, { status: 503, headers: { 'cache-control': 'private, no-store' } });
  return;
}

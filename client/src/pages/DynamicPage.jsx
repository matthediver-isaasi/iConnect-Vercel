import React, { lazy, Suspense, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useParams, useLocation, useNavigate } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { getTenantSlugFromLocation, publicClient } from "@/api/publicClient";
import { useQuery } from "@tanstack/react-query";
import IEditElementRenderer from "../components/iedit/IEditElementRenderer";
import CanvasPageRenderer from "../components/canvas/LazyCanvasPageRenderer";
import { DirectoryCarouselBootstrapContext, useDirectoryCarouselBootstrap } from "../components/canvas/directoryCarouselBootstrap";
import StaticHtmlPageRenderer from "../components/staticpage/StaticHtmlPageRenderer";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { usePageLayoutDecision, useLayoutContext } from "@/contexts/LayoutContext";
import { RouteLayoutContext } from "@/contexts/RouteLayoutContext";
import { useTenantBranding } from "@/contexts/TenantBrandingContext";
import { useMicrosite, micrositeBrandingQueryOptions } from "@/contexts/MicrositeContext";
import { useArticleUrl } from "@/contexts/ArticleUrlContext";
import { useBelowFirstElementBanners } from "@/contexts/BannerContext";
import PortalHeroBanner from "@/components/banners/PortalHeroBanner";
import PageBannerDisplay from "@/components/banners/PageBannerDisplay";
import Articles from "./Articles";
import ArticleView from "./ArticleView";
const LazyArticleEditor = lazy(() => import("./ArticleEditor"));
function ArticleEditor(props) {
  return <Suspense fallback={null}><LazyArticleEditor {...props} /></Suspense>;
}
import PublicArticles from "./PublicArticles";
import FormView from "./FormView";
import ErrorBoundary from "@/components/ErrorBoundary";
import { canvasNeedsSymbols } from "@/lib/canvasNeedsSymbols.mjs";
import { getUnknownPageRedirectTarget, resolveUnknownPage } from "./unknownPageRedirect";
import { readPublicPage, DYNAMIC_PAGE_PENDING_TIMEOUT_MS } from "./dynamicPageRequest";
import { usePublicPageNavigation } from "@/components/navigation/PublicPageNavigation";
import PopupRuntime from "@/components/popups/PopupRuntime";
import {
  createDynamicPageRequestScope,
  getEarlyPublicPageRequest,
  isRelevantAccountStorageTransition,
  projectPublicPageDataForAudience,
} from "./dynamicPageFirstLoad";

function NeutralPageLoading({ testId, label = 'Loading page…' }) {
  return (
    <div
      className="sr-only"
      data-testid={testId}
      aria-busy="true"
      aria-live="polite"
    >
      <div role="status">
        <span>{label}</span>
      </div>
    </div>
  );
}

export default function DynamicPage() {
  const publicNavigation = usePublicPageNavigation();
  // Task #2426: this component serves both /:slug (default site) and
  // /:micrositePrefix/:slug (microsite pages). In microsite mode the page is
  // resolved within the microsite and unknown prefixes render not-found.
  const { slug, micrositePrefix: routeMicrositePrefix } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { microsites, micrositesLoaded, micrositesError, activeMicrosite } = useMicrosite();
  // The router has already identified an explicit microsite-shaped route.
  // Overlap its public branding with catalogue discovery, without publishing
  // activeMicrosite or bypassing the destination's layout/policy gates.
  useQuery(micrositeBrandingQueryOptions(routeMicrositePrefix?.toLowerCase() || null));
  const isMicrositeRoute = !!routeMicrositePrefix;
  const micrositeMatch = useMemo(() => {
    if (!isMicrositeRoute || !micrositesLoaded) return null;
    const prefix = routeMicrositePrefix.toLowerCase();
    return microsites.find((m) => m.path_prefix === prefix) || null;
  }, [isMicrositeRoute, micrositesLoaded, microsites, routeMicrositePrefix]);

  // Task #2764: a bare /{prefix} (single URL segment that matches an active
  // microsite prefix) should render that microsite's HOME page — mirroring the
  // crawler pre-renderer (api/public/prerender.js renderMicrositeHomePage) and
  // the SSR chrome resolver (renderHtml.js resolveMicrositeChromeForRequest).
  // MicrositeContext already keys activeMicrosite off the first path segment,
  // seeding it synchronously from the SSR-injected global on first paint and
  // from the fetched list on SPA navigation, so we resolve the home page slug
  // straight off it. A microsite with no home page (home_slug null) falls
  // through to the default-site bare-slug lookup, exactly as the pre-renderer.
  const barePrefixHome = useMemo(() => {
    if (isMicrositeRoute || !slug) return null;
    if (activeMicrosite && activeMicrosite.path_prefix === slug.toLowerCase() && activeMicrosite.home_slug) {
      return activeMicrosite;
    }
    return null;
  }, [isMicrositeRoute, slug, activeMicrosite]);
  const isMicrositeHomeRoute = !!barePrefixHome;

  // Unified microsite fetch parameters covering both the two-segment page route
  // (/{prefix}/{slug}) and the bare-prefix home route (/{prefix}).
  const isAnyMicrositeRoute = isMicrositeRoute || isMicrositeHomeRoute;
  const effectiveMicrosite = isMicrositeRoute ? micrositeMatch : barePrefixHome;
  const effectivePrefix = effectiveMicrosite?.path_prefix || null;
  const effectiveSlug = isMicrositeHomeRoute ? barePrefixHome.home_slug : slug;
  const earlyPublicRequest = useMemo(() => getEarlyPublicPageRequest({
    slug,
    routeMicrositePrefix,
    micrositeHome: barePrefixHome,
  }), [slug, routeMicrositePrefix, barePrefixHome]);
  const [publicRequestScope] = useState(createDynamicPageRequestScope);
  const publicTenantRequestIdentity = useMemo(() => {
    if (typeof window === 'undefined') return 'server';
    // Use the same tenant resolver as publicClient rather than snapshotting a
    // possibly stale localStorage value independently.
    return `${window.location.host}|${getTenantSlugFromLocation() || 'unresolved'}`;
  }, [location.search]);
  // When the Canvas Page Editor opens the live preview iframe, it appends
  // `?_canvasPreview=<nonce>`. In that mode we must bypass the publish gate
  // (and the public endpoint, which only returns published pages) only after
  // the positive capability check below, so an authorized editor can preview
  // and run accessibility audits against unpublished drafts. Anonymous
  // visitors keep the normal published/redacted projection even if they copy
  // the preview URL.
  const isCanvasPreview = useMemo(() => {
    try {
      return new URLSearchParams(location.search).has('_canvasPreview');
    } catch {
      return false;
    }
  }, [location.search]);
  // Dual-view accessibility audit (Task #925): when the canvas editor wants
  // to audit the "anonymous visitor" view of a hybrid page, it reloads the
  // preview iframe with `_publicView=1` alongside `_canvasPreview`. We honor
  // that flag by forcing the public layout (no portal header/sidebar) even
  // when the viewer is logged in. Data fetching auth is unchanged.
  const forcePublicPreview = useMemo(() => {
    try {
      const sp = new URLSearchParams(location.search);
      return sp.has('_canvasPreview') && sp.get('_publicView') === '1';
    } catch {
      return false;
    }
  }, [location.search]);
  const {
    memberInfo,
    memberRole,
    isAccessReady,
    isFeatureExcluded,
    authResolved,
    sessionValidated,
  } = useMemberAccess();
  // Start the public request with the same cookie context as the parallel
  // session request. The first resolved audience adopts this generation, so
  // checking→guest/member does not fetch twice. A later account transition
  // closes result consumption and advances the generation, preventing cached
  // member content from surviving logout or an account switch.
  const resolvedAudienceIdentity = sessionValidated && memberInfo?.id
    ? `member:${memberInfo.id}`
    : 'guest';
  const { eventLoginReturnPath, setEventLoginReturnPath } = useLayoutContext();
  const guestEventCanvas = useRef(null);
  const audienceGenerationRef = useRef({
    initialized: false,
    identity: null,
    authResolved: false,
  });
  const [audienceGeneration, setAudienceGeneration] = useState(0);
  const [storageInvalidationPending, setStorageInvalidationPending] = useState(false);
  const audienceTransitionPending = authResolved
    && audienceGenerationRef.current.initialized
    && audienceGenerationRef.current.identity !== resolvedAudienceIdentity;
  useEffect(() => {
    const tracker = audienceGenerationRef.current;
    // Any observed auth reset starts a fresh request generation, even when it
    // ultimately resolves to the same member id. Cookie-backed sessions can
    // change during revalidation, so the old raw response cannot cross it.
    if (!authResolved) {
      if (tracker.initialized && tracker.authResolved) {
        tracker.authResolved = false;
        setAudienceGeneration((current) => current + 1);
      }
      return;
    }
    setStorageInvalidationPending(false);
    if (!tracker.initialized) {
      tracker.initialized = true;
      tracker.identity = resolvedAudienceIdentity;
      tracker.authResolved = true;
      return;
    }
    tracker.authResolved = true;
    if (tracker.identity !== resolvedAudienceIdentity) {
      tracker.identity = resolvedAudienceIdentity;
      setAudienceGeneration((current) => current + 1);
    }
  }, [authResolved, resolvedAudienceIdentity]);
  useEffect(() => {
    const onStorage = (event) => {
      if (!isRelevantAccountStorageTransition(event)) return;
      // This listener is deliberately independent of the auth provider. It
      // fences both query keys immediately even when the storage switch occurs
      // before the very first auth response has initialized our tracker.
      setStorageInvalidationPending(true);
      setAudienceGeneration((current) => current + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  // Preview mode is only honoured after a positive capability check. A bare
  // `?_canvasPreview=…` parameter is not an authorization signal: anonymous
  // visitors must stay on the public projection, and a member must have a
  // validated session plus the page-editor feature.
  //
  // Tenant-admin sessions do not populate `memberInfo`, so validate that
  // session independently through the tenant-user endpoint. Requiring a
  // completed, non-fetching query here is important when an admin session
  // expires: React Query can retain stale data while it refetches, but stale
  // data must never keep the editor audience enabled.
  const tenantAdminAuthQuery = useQuery({
    queryKey: [
      'canvas-preview-tenant-admin-auth',
      isCanvasPreview,
      authResolved,
      sessionValidated,
      memberInfo?.id || 'anonymous',
    ],
    queryFn: async () => {
      const response = await fetch('/api/auth/tenant-user-me', {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      return data?.authenticated === true && data?.tenantUser ? data : null;
    },
    enabled: isCanvasPreview && authResolved && !memberInfo,
    staleTime: 0,
    retry: false,
    refetchOnMount: 'always',
  });

  const canPreviewDrafts = useMemo(() => {
    if (!isCanvasPreview) return false;
    if (memberInfo) {
      if (!authResolved || !sessionValidated || !isAccessReady) return false;
      return !isFeatureExcluded('site-builder.page-editor');
    }
    return tenantAdminAuthQuery.isSuccess
      && !tenantAdminAuthQuery.isFetching
      && !!tenantAdminAuthQuery.data?.authenticated
      && !!tenantAdminAuthQuery.data?.tenantUser;
  }, [
    isCanvasPreview,
    memberInfo,
    authResolved,
    sessionValidated,
    isAccessReady,
    isFeatureExcluded,
    tenantAdminAuthQuery.data,
    tenantAdminAuthQuery.isFetching,
    tenantAdminAuthQuery.isSuccess,
  ]);
  const { branding, loading: brandingLoading, error: brandingError } = useTenantBranding();
  
  // Get banners that should appear below the first element
  // Must be called unconditionally at the top to follow React's Rules of Hooks
  const belowFirstElementBanners = useBelowFirstElementBanners();
  
  // Use shared ArticleUrlContext instead of duplicating settings query
  const { 
    displayName: articleDisplayName, 
    urlSlug, 
    viewSlug, 
    editorSlug, 
    mySlug, 
    publicSlug, 
    isCustomSlug, 
    isLoading: articleUrlLoading 
  } = useArticleUrl();

  const dynamicArticleRoute = useMemo(() => {
    // Microsite URLs never map to dynamic article routes.
    if (isMicrositeRoute || isMicrositeHomeRoute) return null;
    // Only intercept dynamic routes if we have a custom slug configured
    if (!isCustomSlug || !slug || articleUrlLoading) return null;
    
    const slugLower = slug.toLowerCase();
    
    if (slugLower === urlSlug.toLowerCase()) {
      return { component: 'Articles', displayName: articleDisplayName };
    }
    if (slugLower === viewSlug.toLowerCase()) {
      return { component: 'ArticleView', displayName: articleDisplayName };
    }
    if (slugLower === editorSlug.toLowerCase()) {
      return { component: 'ArticleEditor', displayName: articleDisplayName };
    }
    if (slugLower === mySlug.toLowerCase()) {
      // MyArticles is now integrated into Articles page - redirect there
      return { component: 'Articles', displayName: articleDisplayName };
    }
    if (slugLower === publicSlug.toLowerCase()) {
      return { component: 'PublicArticles', displayName: articleDisplayName };
    }
    
    return null;
  }, [articleDisplayName, urlSlug, viewSlug, editorSlug, mySlug, publicSlug, isCustomSlug, articleUrlLoading, slug, isMicrositeRoute, isMicrositeHomeRoute]);

  // The page query is only enabled once its route prerequisites are met. On a
  // microsite route that means the microsites list has loaded AND the prefix
  // matched a real microsite. Keep this in a named flag so we can also tell
  // "query enabled but not yet resolved" apart from "resolved with no page".
  const previewAuthPending = isCanvasPreview && (
    !authResolved || (memberInfo ? !isAccessReady :
      (!tenantAdminAuthQuery.isFetched || tenantAdminAuthQuery.isFetching))
  );
  const routePrerequisitesReady = micrositesLoaded && !articleUrlLoading &&
    !brandingLoading && authResolved && !previewAuthPending &&
    !audienceTransitionPending && !storageInvalidationPending;
  const routeMetadataError = micrositesError || brandingError;
  const { publicPageMisses } = useContext(RouteLayoutContext) || {};
  const publicMissKey = JSON.stringify([
    publicTenantRequestIdentity, earlyPublicRequest, resolvedAudienceIdentity,
    audienceGeneration,
  ]);
  const navigationHandoff = useMemo(() => publicNavigation?.take(earlyPublicRequest),
    [earlyPublicRequest, publicTenantRequestIdentity, audienceGeneration]);

  // This transport intentionally does not wait for auth, branding, article
  // settings, or (for an explicit two-segment URL) the microsite catalogue.
  // Its result remains unconsumed until all route/audience checks below settle.
  const {
    data: earlyPublicPageResult,
    isFetched: earlyPublicTransportFetched,
    error: earlyPublicPageError,
  } = useQuery({
    queryKey: [
      'iedit-dynamic-page-public',
      publicRequestScope,
      publicTenantRequestIdentity,
      earlyPublicRequest?.micrositePrefix || null,
      earlyPublicRequest?.slug || null,
      audienceGeneration,
    ],
    queryFn: () => publicPageMisses?.has(publicMissKey)
      ? { data: null }
      : navigationHandoff?.promise || readPublicPage(() => publicClient.getPage(
        earlyPublicRequest.slug,
        earlyPublicRequest.micrositePrefix,
      )),
    enabled: !!earlyPublicRequest
      && !audienceTransitionPending
      && !storageInvalidationPending
      && (!isCanvasPreview || (!previewAuthPending && !canPreviewDrafts)),
    initialData: navigationHandoff?.result,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  // React Query's initialData is successful but isFetched remains false until
  // a queryFn runs. The single-use handoff is itself a completed transport.
  const earlyPublicPageFetched = earlyPublicTransportFetched || !!navigationHandoff?.result;
  useLayoutEffect(() => {
    if (routePrerequisitesReady && earlyPublicPageFetched
      && !earlyPublicPageError && earlyPublicPageResult?.data === null) {
      publicPageMisses?.add(publicMissKey);
    }
  }, [routePrerequisitesReady, earlyPublicPageFetched, earlyPublicPageError,
    earlyPublicPageResult, publicPageMisses, publicMissKey]);
  const pageQueryEnabled = routePrerequisitesReady && !routeMetadataError && !earlyPublicPageError &&
    !!slug && !dynamicArticleRoute && (canPreviewDrafts || earlyPublicPageFetched) &&
    (!isMicrositeRoute || (micrositesLoaded && !!micrositeMatch));

  // Fetch page and elements together using public endpoint first, fall back to authenticated
  // Public page payloads can be redacted for a guest and full for a validated
  // member. Re-keying on the resolved audience refreshes the page after login
  // without putting editor preview drafts through a session-driven overwrite.
  const pageAudience = canPreviewDrafts
    ? 'editor'
    : (authResolved
      ? (sessionValidated && !!memberInfo ? 'member' : 'guest')
      : 'checking');
  const { data: queriedPageData, isLoading: projectedPageLoading, isFetching: pageFetching, isFetched: projectedPageFetched, error: pageError } = useQuery({
    queryKey: ['iedit-dynamic-page', publicRequestScope, branding?.id, effectivePrefix, effectiveSlug, canPreviewDrafts ? 'preview' : 'live', pageAudience, memberInfo?.id, audienceGeneration],
    queryFn: async () => {
      if (!canPreviewDrafts && earlyPublicPageResult?.data) {
        return projectPublicPageDataForAudience(
          earlyPublicPageResult.data,
          sessionValidated && !!memberInfo,
        );
      }
      // Task #2426/#2764: microsite pages (both /{prefix}/{slug} and the bare
      // /{prefix} home page) are public-only — resolve strictly via the public
      // endpoint scoped to the microsite prefix (no authenticated fallback:
      // bare-slug auth reads would leak pages across microsites).
      if (isAnyMicrositeRoute && !canPreviewDrafts) {
        return { page: null, elements: [] };
      }
      // The public miss is not authentication authority. Guests can still
      // resolve pretty forms, but must not issue protected entity reads.
      if (!canPreviewDrafts && !(sessionValidated && memberInfo)) {
        return { page: null, elements: [] };
      }
      // Once a verified editor capability is available, skip the public
      // endpoint entirely — it only serves published pages, and the preview
      // iframe is explicitly authoring an unpublished draft. An unverified
      // `_canvasPreview` URL must stay on the public projection.
      // Fall back to authenticated endpoints for protected pages or logged-in users
      const pages = await base44.entities.IEditPage.list({ 
        filter: {
          slug: effectiveSlug,
          ...(isAnyMicrositeRoute ? { microsite_id: effectiveMicrosite.id } : {}),
        },
      });
      const page = pages[0] || null;
      if (!page) return { page: null, elements: [] };

      // Default (non-prefixed) path: a page assigned to a microsite is only
      // served under its prefix. Mirror the public endpoint's bare-slug guard
      // (`!microsite && page.microsite_id` → 404) so the authenticated fallback
      // does not leak microsite pages at their bare /{slug} URL.
      if (isAnyMicrositeRoute
        ? page.microsite_id !== effectiveMicrosite.id
        : !!page.microsite_id) return { page: null, elements: [] };

      // Static AI-generated pages (Task #3371) carry their whole body on the
      // page row (static_html/static_css) — no element rows, no symbols.
      if (page.builder_type === 'ai_static') {
        return { page, elements: [] };
      }

      // Canvas Builder pages have no i_edit_page_element rows — their
      // layout lives in canvas_design on the page row itself. Skip the
      // element fetch to save a round trip.
      if (page.builder_type === 'canvas') {
        if (!canvasNeedsSymbols(page.canvas_design)) return { page, elements: [], symbols: [] };
        // This path is authenticated (preview iframe or a logged-in viewer of
        // a hybrid/member page). The public page endpoint did not run, so pull
        // symbol designs from the authenticated endpoint and embed them so the
        // renderer resolves symbols without depending on the published-only
        // public fallback — this is what makes preview show symbol children
        // even before the page/symbol is published.
        let symbols;
        try {
          const r = await fetch('/api/canvas-symbols?full=1', { credentials: 'include' });
          if (r.ok) {
            const body = await r.json();
            symbols = body?.symbols;
          }
        } catch (e) {
          // Best-effort: fall back to the public fetch inside the renderer.
        }
        return { page, elements: [], symbols };
      }

      const elements = await base44.entities.IEditPageElement.list({ 
        filter: { page_id: page.id },
        sort: { display_order: 'asc' }
      });
      return { page, elements };
    },
    enabled: pageQueryEnabled,
    staleTime: 0,
    retry: false,
  });

  // Public projection is synchronous, not a second loading phase. Prefer the
  // *current* transport over a previously projected query result: changed
  // hide_chrome/public_chrome policy must apply on A-B-A before any mount.
  const publicProjection = useMemo(() => pageQueryEnabled && !canPreviewDrafts && earlyPublicPageResult?.data
    ? projectPublicPageDataForAudience(earlyPublicPageResult.data, sessionValidated && !!memberInfo)
    : null, [pageQueryEnabled, canPreviewDrafts, earlyPublicPageResult, sessionValidated, memberInfo]);
  const pageData = publicProjection || queriedPageData;
  const pageLoading = !publicProjection && projectedPageLoading;
  const pageFetched = !!publicProjection || projectedPageFetched;
  const page = pageData?.page;
  const directoryCarouselBootstrap = useDirectoryCarouselBootstrap({
    page,
    navigationIdentity: `${location.key}|${location.pathname}|${audienceGeneration}`,
    enabled: pageQueryEnabled && page?.slug === effectiveSlug && !audienceTransitionPending && !storageInvalidationPending && authResolved
      && (!memberInfo || isAccessReady) && (canPreviewDrafts || page?.status === 'published')
      && (page?.layout_type !== 'member' || (sessionValidated && !!memberInfo && isAccessReady)),
  });
  const elements = pageData?.elements || [];
  const elementsLoading = pageLoading;
  const pageQueryPending = pageQueryEnabled && !pageFetched;
  // Only retain an already-public, guest-redacted event canvas. Never retain a
  // member response across an identity boundary. Fresh page reads still run.
  const eventCanvasPath = location.pathname + location.search;
  if (guestEventCanvas.current?.path !== eventCanvasPath) guestEventCanvas.current = null;
  if (authResolved && !memberInfo && page?.status === 'published'
    && page.builder_type === 'canvas'
    && page.canvas_design?.root?.sections?.some(section => section.children?.some(block => block.type === 'event-registration'))) {
    guestEventCanvas.current = { path: eventCanvasPath, page, symbols: pageData?.symbols };
  }
  useEffect(() => {
    if (!eventLoginReturnPath) return;
    if (eventLoginReturnPath !== eventCanvasPath) {
      setEventLoginReturnPath?.(null);
    }
  }, [eventLoginReturnPath, eventCanvasPath, setEventLoginReturnPath]);

  // "Not settled" = the query is enabled but hasn't returned yet. During the
  // brief idle→fetching transition React Query's isLoading is still false, so
  // without this guard the `!page` not-found branch would flash for a frame
  // before the real page paints. Treat that window as loading instead.

  // Set page title and meta description
  useEffect(() => {
    if (page) {
      document.title = page.meta_title || page.title || branding?.name || 'Portal';
      
      if (page.meta_description) {
        let metaDesc = document.querySelector('meta[name="description"]');
        if (!metaDesc) {
          metaDesc = document.createElement('meta');
          metaDesc.name = 'description';
          document.head.appendChild(metaDesc);
        }
        metaDesc.content = page.meta_description;
      }
    }
  }, [page]);

  // Handle anchor scrolling after elements are loaded
  useEffect(() => {
    // Only proceed if we have elements loaded and there's a hash in the URL
    if (elements.length > 0 && !elementsLoading && location.hash) {
      const anchorId = location.hash.substring(1); // Remove the # prefix
      let cancelled = false;
      
      const scrollToAnchor = () => {
        const targetElement = document.getElementById(anchorId);
        console.log('[Anchor Debug] Scrolling to anchor:', anchorId, 'Element found:', !!targetElement);
        
        if (targetElement) {
          // Get the sticky header height to offset the scroll position
          const header = document.querySelector('header.sticky, header[class*="sticky"]');
          const headerHeight = header ? header.offsetHeight : 0;
          
          // Calculate the target scroll position with header offset
          const elementPosition = targetElement.getBoundingClientRect().top;
          const offsetPosition = elementPosition + window.pageYOffset - headerHeight - 20;
          
          console.log('[Anchor Debug] Final scroll calculation:', {
            elementPosition,
            pageYOffset: window.pageYOffset,
            headerHeight,
            offsetPosition,
            documentHeight: document.body.scrollHeight
          });
          
          window.scrollTo({
            top: offsetPosition,
            behavior: 'smooth'
          });
        }
      };
      
      // Wait for document height to stabilize (indicates images/content have loaded)
      let lastHeight = 0;
      let stableCount = 0;
      const checkInterval = setInterval(() => {
        if (cancelled) {
          clearInterval(checkInterval);
          return;
        }
        
        const currentHeight = document.body.scrollHeight;
        console.log('[Anchor Debug] Checking height stability:', { currentHeight, lastHeight, stableCount });
        
        if (currentHeight === lastHeight) {
          stableCount++;
          // Consider stable after 3 consecutive checks (600ms of no change)
          if (stableCount >= 3) {
            clearInterval(checkInterval);
            scrollToAnchor();
          }
        } else {
          stableCount = 0;
          lastHeight = currentHeight;
        }
      }, 200);
      
      // Fallback: scroll after 3 seconds max regardless of stability
      const fallbackTimeout = setTimeout(() => {
        if (!cancelled) {
          clearInterval(checkInterval);
          console.log('[Anchor Debug] Fallback timeout reached, scrolling now');
          scrollToAnchor();
        }
      }, 3000);

      return () => {
        cancelled = true;
        clearInterval(checkInterval);
        clearTimeout(fallbackTimeout);
      };
    }
  }, [elements, elementsLoading, location.hash]);

  // Check if page is accessible
  const isPublished = page?.status === 'published';
  const layoutType = page?.layout_type || 'public';
  const isMemberPage = layoutType === 'member';
  const isHybridPage = layoutType === 'hybrid';
  const isPublicPage = layoutType === 'public';
  // Never use retained member state as an audience signal after the session
  // has become unresolved/invalid.
  const isLoggedIn = authResolved && sessionValidated && !!memberInfo;

  // A pretty form is a real route; resolve it before any redirect rule.
  const unknownMicrosite = isMicrositeRoute && micrositesLoaded && !micrositeMatch;
  const missingPage = routePrerequisitesReady && !routeMetadataError && !earlyPublicPageError &&
    !pageError && !page && !dynamicArticleRoute && !!slug &&
    (canPreviewDrafts || !earlyPublicRequest || earlyPublicPageFetched) &&
    (unknownMicrosite || (pageFetched && !pageFetching));
  const shouldCheckForm = missingPage && !isAnyMicrositeRoute;
  const { data: fallbackForm, isFetching: formFallbackLoading, isFetched: formFallbackFetched, error: formFallbackError } = useQuery({
    queryKey: ['public-form-by-slug', publicRequestScope, publicTenantRequestIdentity, slug, pageAudience, memberInfo?.id, audienceGeneration],
    queryFn: async () => {
      try {
        const form = await publicClient.getForm(slug, { authenticated: isLoggedIn });
        return form || null;
      } catch (e) {
        // A policy-denied form still exists at this pretty URL. Preserve the
        // structured access result so FormView can render its shared sign-in
        // or access-requirements state instead of collapsing to "not found".
        if (e?.errorData?.access) {
          return { __access: e.errorData.access };
        }
        if (e?.status === 404) return null;
        throw e;
      }
    },
    enabled: shouldCheckForm,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const formFallbackPending = shouldCheckForm && (!formFallbackFetched || formFallbackLoading);
  const hasFormFallback = shouldCheckForm && !!fallbackForm;
  const shouldCheckRedirect = missingPage && !formFallbackError && !hasFormFallback &&
    (!shouldCheckForm || (formFallbackFetched && !formFallbackLoading));
  const { data: redirectResult, isLoading: redirectLoading, isError: redirectError, error: redirectRequestError } = useQuery({
    queryKey: ['redirect-resolve', publicRequestScope, publicTenantRequestIdentity, location.pathname, location.key, audienceGeneration],
    queryFn: ({ signal }) => resolveUnknownPage(location.pathname, signal),
    enabled: shouldCheckRedirect,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const redirectTarget = shouldCheckRedirect ? getUnknownPageRedirectTarget(redirectResult, location.pathname) : null;

   // Fresh public discovery already proves this destination's policy. A
   // projection-only background refresh must not take down its chrome. Keep
   // the non-fetching gate for protected fallback/editor authority.
   const terminalPage = pageFetched && (!pageFetching || (!canPreviewDrafts && !!earlyPublicPageResult?.data));
  const fallbackSettled = !formFallbackPending && (!shouldCheckRedirect || redirectResult !== undefined || redirectError);
  const pageRequestError = routeMetadataError || earlyPublicPageError || pageError ||
    redirectRequestError || formFallbackError;
  const routePending = !routePrerequisitesReady || pageLoading || pageQueryPending ||
    (!canPreviewDrafts && !!earlyPublicRequest && !earlyPublicPageFetched) ||
    (shouldCheckRedirect && redirectResult === undefined && !redirectError) ||
    formFallbackPending || (isMemberPage && isLoggedIn && !isAccessReady);
  const pendingScope = `${location.key}|${audienceGeneration}|${publicTenantRequestIdentity}`;
  const [timedOutScope, setTimedOutScope] = useState(null);
  useEffect(() => {
    if (!routePending || pageRequestError) {
      setTimedOutScope(null);
      return;
    }
    const timer = setTimeout(() => setTimedOutScope(pendingScope), DYNAMIC_PAGE_PENDING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [routePending, pageRequestError, pendingScope]);
  const pendingTimedOut = routePending && timedOutScope === pendingScope;
  const terminalError = pageRequestError || pendingTimedOut;
  const decisionReady = !!terminalError || (routePrerequisitesReady && (
    !!routeMetadataError || !!dynamicArticleRoute || unknownMicrosite || (terminalPage && (!!page || fallbackSettled))
  ));
  const shouldForcePublic = dynamicArticleRoute
    ? dynamicArticleRoute.component === 'PublicArticles' || !isLoggedIn
    : page ? (forcePublicPreview || isPublicPage || (isHybridPage && !isLoggedIn))
      : hasFormFallback ? !isLoggedIn : true;
  const activeCmsPageId = !terminalError && !dynamicArticleRoute && !hasFormFallback
    && page?.id && (isPublished || canPreviewDrafts) && (!isMemberPage || isLoggedIn)
    ? page.id
    : null;
  usePageLayoutDecision(decisionReady ? {
    forcePublicLayout: shouldForcePublic,
    forceBlankLayout: !!page?.hide_chrome || !!fallbackForm?.blank_layout,
    // A missing/error response proves no chrome settings. Render its message,
    // not a default header/footer; forms/articles have an explicit policy.
    publicChrome: terminalError || fallbackForm?.__access ? 'none' : dynamicArticleRoute || hasFormFallback ? 'both'
      : page ? (page.public_chrome || 'both') : 'none',
    activeCmsPageId,
  } : null);

  // Only a confirmed route miss can consume the server's final redirect decision.
  // Determine if redirect check is complete:
  // - If we should check redirects, wait for the result to be defined (not just not loading)
  // - If we shouldn't check redirects, consider it complete
  const redirectCheckComplete = shouldCheckRedirect 
    ? ((redirectResult !== undefined || redirectError) && !redirectLoading)
    : true;
  
  useEffect(() => {
    // Wait for page loading to complete and we're in a 404 scenario
    if (terminalError || !shouldCheckRedirect || pageLoading || page || dynamicArticleRoute) {
      return;
    }
    
    // If we should check redirects, wait for that to complete
    if (!redirectCheckComplete) {
      console.log('[DynamicPage] Waiting for redirect check to complete...');
      return;
    }
    
    // Check if we have a redirect mapping
    if (redirectTarget) {
      console.log('[DynamicPage] Redirect mapping found:', redirectResult.target_url);
      // Handle external vs internal redirects
      if (redirectTarget.startsWith('http://') || redirectTarget.startsWith('https://')) {
        window.location.replace(redirectTarget);
      } else {
        navigate(redirectTarget, { replace: true });
      }
      return;
    }
    
  }, [page, pageLoading, dynamicArticleRoute, redirectCheckComplete, redirectTarget, shouldCheckRedirect, terminalError, navigate]);

  // Debug: Log what's being rendered
  console.log('[DynamicPage] slug:', slug);
  console.log('[DynamicPage] dynamicArticleRoute:', dynamicArticleRoute);
  console.log('[DynamicPage] mySlug:', mySlug, 'isCustomSlug:', isCustomSlug);

  if (terminalError) {
    return (
      <div className="min-h-screen flex items-center justify-center" role="alert">
        <div>
          <h1 className="text-2xl font-bold mb-4">Page unavailable</h1>
          <p>{pendingTimedOut
            ? 'Loading this page took too long. Please try again.'
            : "We couldn't load this page. Please try again."}</p>
          <button type="button" className="underline mr-4" onClick={() => window.location.reload()}>
            Retry loading page
          </button>
          <a href="/">Go to homepage</a>
        </div>
      </div>
    );
  }

  if (dynamicArticleRoute) {
    console.log('[DynamicPage] Rendering component:', dynamicArticleRoute.component);
    let routeEl = null;
    switch (dynamicArticleRoute.component) {
      case 'Articles':
        routeEl = <Articles />;
        break;
      case 'ArticleView':
        routeEl = <ArticleView />;
        break;
      case 'ArticleEditor':
        routeEl = <ArticleEditor />;
        break;
      case 'PublicArticles':
        routeEl = <PublicArticles />;
        break;
      default:
        routeEl = null;
    }
    return (
      <ErrorBoundary name={`DynamicArticleRoute:${dynamicArticleRoute.component}`}>
        {routeEl}
      </ErrorBoundary>
    );
  }

  // Task #2426: microsite route gating. Wait for the microsites list, then
  // treat an unknown prefix as a plain 404 (same as the old catch-all).
  if (eventLoginReturnPath === eventCanvasPath && guestEventCanvas.current
    && (!routePrerequisitesReady || pageLoading || elementsLoading || pageQueryPending
      || (!canPreviewDrafts && !!earlyPublicRequest && !earlyPublicPageFetched))) {
    return (
      <div className="w-full" data-testid={`dynamic-page-${slug}`}>
        <CanvasPageRenderer page={guestEventCanvas.current.page} symbols={guestEventCanvas.current.symbols} editorPreview={false} />
      </div>
    );
  }
  if (!routePrerequisitesReady) {
    return <NeutralPageLoading testId="loading-microsite" />;
  }
  if (unknownMicrosite && fallbackSettled && !redirectTarget) {
    return (
      <div className="min-h-screen flex items-center justify-center" data-testid="page-not-found">
        <div className="text-center max-w-md px-4">
          <h1 className="text-4xl font-bold mb-4" data-testid="text-not-found-title">Page not found</h1>
          <p className="text-muted-foreground mb-6" data-testid="text-not-found-message">
            The page you're looking for doesn't exist or has been removed.
          </p>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover-elevate"
            data-testid="link-go-home"
          >
            Go to homepage
          </a>
        </div>
      </div>
    );
  }

  if (
    pageLoading || elementsLoading || pageQueryPending ||
    (!canPreviewDrafts && !!earlyPublicRequest && !earlyPublicPageFetched)
  ) {
    return <NeutralPageLoading testId="loading-dynamic-page" />;
  }

  if (!page) {
    if (redirectTarget || redirectLoading || (shouldCheckRedirect && !redirectCheckComplete) || formFallbackPending) {
      return <NeutralPageLoading testId="page-checking-redirect" label="Checking page…" />;
    }

    // Task #2785: an active form matching the top-level slug renders the full
    // FormView experience at the pretty URL (prefill params, drafts, contract
    // signing and blank-layout handling all live inside FormView itself).
    if (hasFormFallback) {
      return (
        <ErrorBoundary name={`DynamicFormFallback:${slug}`}>
          <FormView slug={slug} />
        </ErrorBoundary>
      );
    }

    return (
      <div className="min-h-screen flex items-center justify-center" data-testid="page-not-found">
        <div className="text-center max-w-md px-4">
          <h1 className="text-4xl font-bold mb-4" data-testid="text-not-found-title">Page not found</h1>
          <p className="text-muted-foreground mb-6" data-testid="text-not-found-message">
            The page you're looking for doesn't exist or has been removed.
          </p>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover-elevate"
            data-testid="link-go-home"
          >
            Go to homepage
          </a>
        </div>
      </div>
    );
  }

  if (!isPublished && !canPreviewDrafts) {
    return (
      <div className="min-h-screen flex items-center justify-center" data-testid="page-not-published">
        <div className="text-center">
          <p className="text-slate-600">
            This page is currently being updated. Please check back soon.
          </p>
        </div>
      </div>
    );
  }

  if (isMemberPage && isLoggedIn && !isAccessReady) {
    return <NeutralPageLoading testId="loading-access-check" label="Checking access…" />;
  }

  if (isMemberPage && !isLoggedIn) {
    return (
      <div className="min-h-screen flex items-center justify-center" data-testid="page-requires-login">
        <div className="text-center">
          <p className="text-slate-600 mb-6">
            This page is only accessible to logged-in members.
          </p>
          <a 
            href="/Home" 
            className="inline-flex items-center justify-center px-6 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
            data-testid="link-login"
          >
            Log In
          </a>
        </div>
      </div>
    );
  }

  // Static AI-generated pages (Task #3371): pre-sanitized HTML + page-scoped
  // CSS stored on the row itself; rendered read-only inside normal chrome.
  // This is intentionally below every DynamicPage authorization/redirect gate.
  // Never present on editor previews, unresolved identity or retained guest flow.
  const popupRuntime = isPublished && !isCanvasPreview && authResolved
    && !audienceTransitionPending && !storageInvalidationPending
    && (!memberInfo || (sessionValidated && isAccessReady))
    ? <PopupRuntime key={`${publicTenantRequestIdentity}|${page.id}|${resolvedAudienceIdentity}|${audienceGeneration}`}
        page={page} viewerIdentity={resolvedAudienceIdentity} />
    : null;
  if (page.builder_type === 'ai_static') {
    return (
      <div className="w-full" data-testid={`dynamic-page-${slug}`}>
        <StaticHtmlPageRenderer page={page} />
        {popupRuntime}
      </div>
    );
  }

  // Canvas Builder pages render via their own design document instead of
  // the stacked IEditPageElement list. Phase 1 only ships a stub renderer.
  if (page.builder_type === 'canvas') {
    return (
      <div className="w-full" data-testid={`dynamic-page-${slug}`}>
        <DirectoryCarouselBootstrapContext.Provider value={directoryCarouselBootstrap}>
        <CanvasPageRenderer
          page={page}
          symbols={pageData?.symbols}
          editorPreview={canPreviewDrafts && !forcePublicPreview}
          auditPreviewView={canPreviewDrafts ? (forcePublicPreview || isPublicPage ? 'public' : 'member') : null}
        />
        </DirectoryCarouselBootstrapContext.Provider>
        {popupRuntime}
      </div>
    );
  }

  // Render the page content - Layout handles the appropriate wrapper (PublicLayout or sidebar)
  return (
    <div className="w-full" data-testid={`dynamic-page-${slug}`}>
      {popupRuntime}
      {elements.map((element, index) => (
        <React.Fragment key={element.id}>
          <IEditElementRenderer element={element} memberInfo={memberInfo} />
          {/* Insert below-first-element banners after the first element */}
          {index === 0 && belowFirstElementBanners.length > 0 && (
            <div className="w-full">
              {belowFirstElementBanners.map((banner) => (
                banner.banner_type === 'image'
                  ? <PageBannerDisplay key={banner.id} banner={banner} />
                  : <PortalHeroBanner key={banner.id} banner={banner} />
              ))}
            </div>
          )}
        </React.Fragment>
      ))}
      
      {elements.length === 0 && (
        <div className="min-h-screen flex items-center justify-center" data-testid="page-no-content">
          <div className="text-center">
            <p className="text-slate-600">This page is currently being updated. Please check back soon.</p>
          </div>
        </div>
      )}
    </div>
  );
}

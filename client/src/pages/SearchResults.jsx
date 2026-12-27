import SampleBadge from "@/components/common/SampleBadge";
import { useState, useEffect } from "react";
import { useSearchParams, useParams, Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search, Loader2, Calendar, BookOpen, Newspaper, FolderOpen, FileText, ArrowRight, Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { publicClient } from "@/api/publicClient";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { resolveSearchResultsBranding } from "@/lib/searchResultsBranding";
import { readInjectedMicrositeContext } from "@/contexts/MicrositeContext";

const typeIconMap = {
  event: Calendar,
  article: BookOpen,
  news: Newspaper,
  resource: FolderOpen,
  page: FileText
};

const typeColors = {
  event: 'bg-blue-100 text-blue-700',
  article: 'bg-purple-100 text-purple-700',
  news: 'bg-green-100 text-green-700',
  resource: 'bg-warning/10 text-warning',
  page: 'bg-slate-100 text-slate-700'
};

export default function SearchResults() {
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useParams();
  const navigate = useNavigate();
  const { memberInfo } = useMemberAccess();
  const isAuthenticated = !!memberInfo;
  
  const initialQuery = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  // Task #2629: resolve the microsite scope. Paths that reach this page:
  //   1. Route-based /{prefix}/search — the microsite header's scope-only
  //      "View all results" link (no micrositeScope query param), and the
  //      Canvas Search Input block (which carries an explicit micrositeScope
  //      query param to preserve its "Include results from outside this
  //      microsite" toggle).
  //   2. Query-param /search?microsite=…&micrositeScope=… — legacy Canvas
  //      Search Input path.
  // When both a route prefix and a micrositeScope query param are present, the
  // query param takes precedence so the canvas block's toggle is respected;
  // otherwise a route prefix implies scope "only".
  const routeMicrositePrefix = params.micrositePrefix || null;
  const micrositePrefix = routeMicrositePrefix || searchParams.get('microsite') || null;
  const queryMicrositeScope = searchParams.get('micrositeScope') || null;
  const micrositeScope = routeMicrositePrefix
    ? (queryMicrositeScope || 'only')
    : queryMicrositeScope;

  // Resolve branding scoped to the resolved microsite so microsite searches use
  // that microsite's identity. The server merges microsite → tenant for these
  // keys, and unset values simply come back absent (built-in default).
  const brandingMicrositePrefix = micrositePrefix;
  // Seed from the SSR-injected microsite chrome (window.__MICROSITE_CONTEXT__)
  // when it's for this route, so the microsite's search-results font and
  // type-label colour paint on the very first frame instead of flashing the
  // fallback. The injected global holds the branding object directly, whereas
  // this query reads brandingData.branding.brandingConfig — so wrap it as
  // { branding } to match getTenantBranding's response shape.
  // initialDataUpdatedAt: 0 keeps it stale so a background refetch still runs.
  const injected = readInjectedMicrositeContext();
  const injectedBrandingForRoute =
    (injected?.activeMicrosite?.path_prefix === brandingMicrositePrefix)
      ? injected.branding
      : undefined;
  const { data: brandingData } = useQuery({
    queryKey: ['search-results-branding', brandingMicrositePrefix],
    queryFn: () => publicClient.getTenantBranding(brandingMicrositePrefix),
    staleTime: 5 * 60 * 1000,
    initialData: injectedBrandingForRoute ? { branding: injectedBrandingForRoute } : undefined,
    initialDataUpdatedAt: injectedBrandingForRoute ? 0 : undefined,
  });
  const { font: searchResultsFont, typeLabelColor, typeLabelBg } =
    resolveSearchResultsBranding(brandingData?.branding?.brandingConfig);

  // Fetch article display name setting
  const { data: articleDisplayName } = useQuery({
    queryKey: ['public-article-display-name-setting'],
    queryFn: async () => {
      const setting = await publicClient.getSystemSetting('article_display_name');
      return setting?.setting_value || 'Article';
    },
    staleTime: 5 * 60 * 1000
  });

  // Dynamic type labels that use custom article display name
  const getTypeLabel = (type) => {
    if (type === 'article') {
      // Remove trailing 's' if present (e.g., "Insights" -> "Insight")
      const name = articleDisplayName || 'Article';
      return name.endsWith('s') ? name.slice(0, -1) : name;
    }
    const labels = {
      event: 'Event',
      news: 'News',
      resource: 'Resource',
      page: 'Page'
    };
    return labels[type] || type;
  };

  // Get plural form for section header
  const getTypeLabelPlural = (type) => {
    if (type === 'article') {
      return articleDisplayName || 'Articles';
    }
    const labels = {
      event: 'Events',
      news: 'News',
      resource: 'Resources',
      page: 'Pages'
    };
    return labels[type] || `${type}s`;
  };

  useEffect(() => {
    const q = searchParams.get('q');
    if (q && q.trim().length >= 2) {
      setQuery(q);
      performSearch(q);
    }
  }, [searchParams]);

  const performSearch = async (searchTerm) => {
    if (!searchTerm || searchTerm.trim().length < 2) {
      setResults([]);
      return;
    }

    setIsLoading(true);
    setHasSearched(true);

    try {
      // Honour the microsite scope resolved from the route (/{prefix}/search)
      // or query params (Canvas Search Input) so the toggle controls the full
      // results page, not just the popover.
      const data = await publicClient.search(searchTerm.trim(), micrositePrefix
        ? { micrositePrefix, micrositeScope }
        : undefined);
      setResults(data.results || []);
    } catch (error) {
      console.error('Search error:', error);
      setResults([]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (query.trim().length >= 2) {
      const next = { q: query.trim() };
      // Preserve the microsite scope on re-submit. On the /{prefix}/search
      // route the scope lives in the path (which setSearchParams leaves
      // untouched), so we only need to carry query-param scope here.
      if (!routeMicrositePrefix) {
        const microsite = searchParams.get('microsite');
        const scope = searchParams.get('micrositeScope');
        if (microsite) {
          next.microsite = microsite;
          if (scope) next.micrositeScope = scope;
        }
      }
      setSearchParams(next);
      performSearch(query);
    }
  };

  const groupedResults = results.reduce((acc, result) => {
    if (!acc[result.type]) {
      acc[result.type] = [];
    }
    acc[result.type].push(result);
    return acc;
  }, {});

  const formatDate = (dateString) => {
    if (!dateString) return '';
    try {
      return new Date(dateString).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      });
    } catch {
      return '';
    }
  };

  return (
    <div className="min-h-screen bg-slate-50" style={searchResultsFont ? { fontFamily: searchResultsFont } : undefined}>
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-4xl mx-auto px-4 py-8">
          <h1 className="text-2xl font-bold text-slate-900 mb-6" style={{ fontFamily: searchResultsFont || 'Poppins, sans-serif' }}>
            Search Results
          </h1>
          
          <form onSubmit={handleSubmit} className="relative">
            <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 w-5 h-5 text-slate-400" />
            <Input
              type="text"
              placeholder="Search events, articles, news, resources, pages..."
              className="pl-12 pr-4 py-6 text-lg"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="input-search-page"
            />
            <Button
              type="submit"
              className="absolute right-2 top-1/2 transform -translate-y-1/2"
              disabled={query.trim().length < 2}
              data-testid="button-search-submit"
            >
              Search
            </Button>
          </form>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-8">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
            <span className="ml-3 text-slate-600">Searching...</span>
          </div>
        ) : hasSearched && results.length === 0 ? (
          <div className="text-center py-16">
            <Search className="w-16 h-16 mx-auto mb-4 text-slate-300" />
            <h2 className="text-xl font-semibold text-slate-700 mb-2">No results found</h2>
            <p className="text-slate-500">
              We couldn't find anything matching "{searchParams.get('q')}"
            </p>
            <p className="text-slate-400 text-sm mt-2">
              Try different keywords or check your spelling
            </p>
          </div>
        ) : results.length > 0 ? (
          <div className="space-y-8">
            <p className="text-slate-600">
              Found <span className="font-semibold">{results.length}</span> result{results.length !== 1 ? 's' : ''} for "{searchParams.get('q')}"
            </p>

            {Object.entries(groupedResults).map(([type, items]) => {
              const TypeIcon = typeIconMap[type] || FileText;
              return (
                <div key={type} className="space-y-4">
                  <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                    <TypeIcon className="w-5 h-5 text-slate-600" />
                    <h2 className="text-lg font-semibold text-slate-900">
                      {getTypeLabelPlural(type)}
                    </h2>
                    <Badge variant="secondary" className="ml-2">
                      {items.length}
                    </Badge>
                  </div>

                  <div className="grid gap-4">
                    {items.map((result) => {
                      // Check if this is a member-only resource
                      const isMemberOnlyResource = result.type === 'resource' && result.isPublic === false;
                      const requiresLogin = isMemberOnlyResource && !isAuthenticated;
                      
                      const handleClick = (e) => {
                        if (requiresLogin) {
                          e.preventDefault();
                          // Redirect to login with return URL
                          navigate(`/login?redirect=${encodeURIComponent(result.url)}`);
                        }
                      };
                      
                      return (
                        <Link
                          key={`${result.type}-${result.id}`}
                          to={requiresLogin ? '#' : result.url}
                          onClick={handleClick}
                          className="block"
                          data-testid={`result-card-${result.type}-${result.id}`}
                        >
                          <Card className="hover:shadow-md transition-shadow">
                            <CardContent className="p-4">
                              <div className="flex gap-4">
                                {result.image && (
                                  <div className="flex-shrink-0 w-24 h-24 rounded-lg overflow-hidden bg-slate-100">
                                    <img
                                      src={result.image}
                                      alt={result.title}
                                      className="w-full h-full object-cover"
                                      onError={(e) => {
                                        e.target.style.display = 'none';
                                      }}
                                    />
                                  </div>
                                )}
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                                    <Badge
                                      className={typeLabelColor ? '' : (typeColors[result.type] || 'bg-slate-100 text-slate-700')}
                                      style={typeLabelColor ? { color: typeLabelColor, backgroundColor: typeLabelBg || undefined } : undefined}
                                    >
                                      {getTypeLabel(result.type)}
                                    </Badge>
                                    {isMemberOnlyResource && !isAuthenticated && (
                                      <Badge variant="outline" className="gap-1 text-warning border-warning/30 bg-warning/10">
                                        <Lock className="w-3 h-3" />
                                        Members only
                                      </Badge>
                                    )}
                                    {result.date && (
                                      <span className="text-sm text-slate-500">
                                        {formatDate(result.date)}
                                      </span>
                                    )}
                                  </div>
                                  <h3 className="font-semibold text-slate-900 mb-1 line-clamp-1">
                                    {result.title}<SampleBadge record={result} />
                                  </h3>
                                  {result.description && (
                                    <p className="text-sm text-slate-600 line-clamp-2">
                                      {result.description}
                                    </p>
                                  )}
                                  <div
                                    className={`flex items-center gap-1 mt-2 text-sm font-medium${typeLabelColor ? '' : ' text-purple-600'}`}
                                    style={typeLabelColor ? { color: typeLabelColor } : undefined}
                                  >
                                    {requiresLogin ? (
                                      <>
                                        <span>Sign in to view</span>
                                        <Lock className="w-4 h-4" />
                                      </>
                                    ) : (
                                      <>
                                        <span>View {getTypeLabel(result.type)?.toLowerCase()}</span>
                                        <ArrowRight className="w-4 h-4" />
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </CardContent>
                          </Card>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : !hasSearched && (
          <div className="text-center py-16">
            <Search className="w-16 h-16 mx-auto mb-4 text-slate-300" />
            <h2 className="text-xl font-semibold text-slate-700 mb-2">Search our content</h2>
            <p className="text-slate-500">
              Find events, articles, news, resources, and pages across our platform
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

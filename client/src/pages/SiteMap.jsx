import React, { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ExternalLink, FileText, Newspaper, Briefcase, Calendar, Globe, Layout, Copy, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { createPageUrl } from "@/utils";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { getTenantSlugFromLocation } from "@/api/publicClient";
import SampleBadge from "@/components/common/SampleBadge";

const GROUPS = [
  { type: 'main', label: 'Main pages', icon: Globe },
  { type: 'events', label: 'Events', icon: Calendar },
  { type: 'articles', label: 'Articles', icon: FileText },
  { type: 'news', label: 'News', icon: Newspaper },
  { type: 'jobs', label: 'Jobs', icon: Briefcase },
  { type: 'pages', label: 'Custom pages', icon: Layout },
];

// The server builds /sitemap.xml and this list from the same entries. The
// workspace comes from the address, except on development hosts, which have none.
async function fetchSitemapEntries() {
  const params = new URLSearchParams({ format: 'entries' });
  const { hostname } = window.location;
  if (/^(localhost|127\.0\.0\.1)$|\.(replit\.dev|repl\.co)$/.test(hostname)) {
    const tenant = getTenantSlugFromLocation();
    if (tenant) params.set('tenant', tenant);
  }
  const response = await fetch(`/api/public/sitemap.xml?${params}`);
  if (!response.ok) throw new Error(`Sitemap request failed (${response.status})`);
  const data = await response.json();
  if (typeof data?.indexingEnabled !== 'boolean' || !Array.isArray(data.entries)) {
    throw new Error('Unexpected sitemap response');
  }
  return data;
}

const linkClass = "inline-flex items-center justify-center gap-2 px-4 py-2 text-white rounded-lg transition-colors text-sm font-medium text-center";

export default function SiteMapPage() {
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const appBaseUrl = window.location.origin;

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('system.site-map')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['sitemap-entries'],
    queryFn: fetchSitemapEntries,
    enabled: accessChecked,
    staleTime: 0,
    retry: 1,
  });

  const copyToClipboard = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('URL copied to clipboard');
    } catch {
      toast.error('Could not copy the URL');
    }
  };

  if (!accessChecked) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <Card>
          <CardContent className="p-8 text-center">
            <p className="text-slate-600">Loading...</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const published = !isError && data?.indexingEnabled === true;
  const entries = published ? data.entries : [];

  return (
    <div className="min-h-screen min-w-0 p-4 md:p-8">
      <div className="max-w-7xl mx-auto min-w-0">
        <div className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-2 [overflow-wrap:anywhere]">
            Public Site Map
          </h1>
          <p className="text-slate-600 mb-4">
            The addresses published in your XML sitemap for search engines
          </p>
          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3">
            {published && (
              <a
                href="/sitemap.xml"
                target="_blank"
                rel="noopener noreferrer"
                className={`${linkClass} bg-blue-600 hover:bg-blue-700`}
                data-testid="link-sitemap-xml"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                View XML Sitemap
              </a>
            )}
            <a
              href="/robots.txt"
              target="_blank"
              rel="noopener noreferrer"
              className={`${linkClass} bg-slate-600 hover:bg-slate-700`}
              data-testid="link-robots-txt"
            >
              <FileText className="w-4 h-4 shrink-0" />
              View robots.txt
            </a>
            {published && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => copyToClipboard(`${appBaseUrl}/sitemap.xml`)}
                className="gap-2"
                data-testid="button-copy-sitemap-url"
              >
                <Copy className="w-4 h-4" />
                Copy Sitemap URL
              </Button>
            )}
          </div>
        </div>

        {isError ? (
          <Card className="border-red-200" role="alert" data-testid="sitemap-error">
            <CardContent className="p-4 sm:p-6">
              <p className="font-medium text-red-800">The sitemap could not be loaded</p>
              <p className="text-sm text-slate-600 mt-1">
                This does not mean that nothing is published. Please try again.
              </p>
              <Button variant="outline" size="sm" className="mt-4" onClick={() => refetch()} disabled={isFetching}>
                Try again
              </Button>
            </CardContent>
          </Card>
        ) : isPending ? (
          <Card>
            <CardContent className="p-8 text-center">
              <p className="text-slate-600" data-testid="sitemap-loading">Loading sitemap...</p>
            </CardContent>
          </Card>
        ) : !data.indexingEnabled ? (
          <Card className="border-amber-200 bg-amber-50" data-testid="sitemap-indexing-off">
            <CardContent className="p-4 sm:p-6 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
              <div className="min-w-0 text-amber-900">
                <p className="font-medium">No sitemap is published for this workspace</p>
                <p className="text-sm mt-1">
                  Search engine indexing is turned off, so crawlers are told to stay away.
                </p>
                <p className="text-sm mt-1">
                  An administrator can turn on &ldquo;Allow Search Engine Indexing&rdquo; in{' '}
                  <a href="/admin/settings" className="underline font-medium">Admin &gt; Settings</a>, under Member access.
                </p>
              </div>
            </CardContent>
          </Card>
        ) : entries.length === 0 ? (
          <p className="text-sm text-slate-500 text-center py-8">The published sitemap has no addresses</p>
        ) : (
          <div className="grid grid-cols-1 gap-6">
            {GROUPS.map(({ type, label, icon: Icon }) => {
              const rows = entries.filter((entry) => entry.type === type);
              if (rows.length === 0) return null;
              return (
                <Card key={type} className="border-slate-200 shadow-sm min-w-0" data-testid={`sitemap-group-${type}`}>
                  <CardHeader className="border-b border-slate-200 p-4 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="flex items-center gap-2 min-w-0 text-xl sm:text-2xl">
                        <Icon className="w-5 h-5 shrink-0 text-blue-600" />
                        {label}
                      </CardTitle>
                      <Badge>{rows.length}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="p-3 sm:p-6">
                    <ul className="space-y-2 max-h-96 overflow-y-auto">
                      {rows.map((entry, index) => (
                        <li
                          key={`${entry.loc}-${index}`}
                          className="flex flex-col sm:flex-row sm:items-start gap-3 p-3 bg-slate-50 rounded-lg hover:bg-slate-100 transition-colors"
                        >
                          <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
                            <p className="font-medium text-slate-900">
                              {entry.title}
                              <SampleBadge record={{ is_sample: entry.sample }} />
                            </p>
                            <p className="text-xs text-slate-500 font-mono mt-1" data-testid="sitemap-entry-url">{entry.loc}</p>
                          </div>
                          <div className="flex gap-2 shrink-0">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => copyToClipboard(entry.loc)}
                              aria-label={`Copy address of ${entry.title}`}
                            >
                              <Copy className="w-3 h-3" />
                            </Button>
                            <Button asChild variant="outline" size="sm">
                              <a href={entry.loc} target="_blank" rel="noopener noreferrer" aria-label={`Open ${entry.title}`}>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

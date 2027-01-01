import React, { useEffect } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getActiveTenantId } from "@/api/base44Client";
import GuideView from "./GuideView";
import { helpFetch } from "./helpApi";

/** One guide page, shared by the portal and /admin. Links stay under `basePath`. */
export default function HelpArticle({ basePath, indexPath, surface, ready = true }) {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const { hash, search } = useLocation();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["/api/help/guide", getActiveTenantId(), surface || "", slug],
    queryFn: () => helpFetch(`/api/help/guide?${new URLSearchParams({ slug, ...(surface ? { surface } : {}) })}`),
    enabled: Boolean(slug) && ready,
    staleTime: 60 * 1000,
    retry: false,
  });

  useEffect(() => {
    if (data?.guide && hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [data, hash]);

  if (data?.redirect) return <Navigate to={`${basePath}/${data.redirect}${search}${hash}`} replace />;

  if (!ready || isLoading) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-8" data-testid="help-article-loading">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (error || !data?.guide) {
    const missing = !error || error.status === 404;
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-12 text-center" data-testid="help-article-notfound">
        <p className="text-muted-foreground">{missing ? "This help guide isn't available." : "We couldn't load this guide just now."}</p>
        <div className="mt-3 flex justify-center gap-2">
          {!missing && <Button variant="outline" onClick={() => refetch()}>Try again</Button>}
          <Button asChild variant="outline"><Link to={indexPath}>Browse all guides</Link></Button>
        </div>
      </div>
    );
  }

  return (
    <GuideView
      key={data.guide.id}
      guide={data.guide}
      basePath={basePath}
      indexPath={indexPath}
      surface={surface}
      startAt={Number(params.get("t")) || 0}
    />
  );
}

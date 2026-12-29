import ConsentFrame from '../components/ConsentFrame';
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, useSearchParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, Lock, Download, ExternalLink, PlayCircle, ClipboardList, Calendar, User, Share2 } from "lucide-react";
import { Toaster } from "sonner";
import { format } from "date-fns";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { extractVideoEmbedSrc } from "@/lib/resourceVideoEmbed.mjs";
import { getResourceTypeLabel, TENANT_FORM_RESOURCE_TYPE } from "@/lib/resourcePresentation";
import { recordEmbeddedResourceView } from "@/lib/resourceViewTracking";
import ResourceShareMenu from "@/components/resources/ResourceShareMenu";
import { resolveEnabledShareIds } from "@/lib/resourceSharePlatforms";

export default function EmbedResourcePage() {
  const { identifier } = useParams();
  const [searchParams] = useSearchParams();
  const [videoOpen, setVideoOpen] = useState(false);
  
  const tenantParam = searchParams.get('tenant');

  const { data: resource, isLoading, error } = useQuery({
    queryKey: ['embed-resource', identifier, tenantParam],
    queryFn: async () => {
      const url = tenantParam 
        ? `/api/public/resource/${identifier}?tenant=${encodeURIComponent(tenantParam)}`
        : `/api/public/resource/${identifier}`;
      const response = await fetch(url);
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to load resource');
      }
      return response.json();
    },
    enabled: !!identifier
  });

  // The embed reads the public settings with the same tenant hint as the
  // resource itself, so guests and members see one list.
  const { data: shareSettings, isPending: shareSettingsPending } = useQuery({
    queryKey: ['public-resource-author-settings', 'embed', tenantParam],
    queryFn: async () => {
      const url = tenantParam
        ? `/api/public/resource-author-settings?tenant=${encodeURIComponent(tenantParam)}`
        : '/api/public/resource-author-settings';
      const response = await fetch(url);
      if (!response.ok) throw new Error('Failed to load resource settings');
      return response.json();
    },
    enabled: !!resource?.is_public
  });
  const enabledSocialIcons = shareSettingsPending
    ? []
    : resolveEnabledShareIds(shareSettings?.enabled_social_icons);

  // Video resources hold raw iframe embed code in target_url; play via a
  // validated embed src in our own iframe, never by opening the raw markup.
  const videoEmbedSrc = resource?.resource_type === 'video' ? extractVideoEmbedSrc(resource.target_url) : null;

  const notifyParentResize = () => {
    setTimeout(() => {
      const height = document.documentElement.scrollHeight;
      window.parent.postMessage({ type: 'iconn-resource-resize', height }, '*');
    }, 100);
  };

  useEffect(() => {
    notifyParentResize();
  }, [resource]);

  useEffect(() => {
    const resizeObserver = new ResizeObserver(() => {
      notifyParentResize();
    });
    resizeObserver.observe(document.body);
    return () => resizeObserver.disconnect();
  }, []);

  const getResourceIcon = (type) => {
    switch (type) {
      case 'download':
        return <Download className="w-4 h-4" />;
      case 'video':
        return <PlayCircle className="w-4 h-4" />;
      case TENANT_FORM_RESOURCE_TYPE:
        return <ClipboardList className="w-4 h-4" />;
      case 'external_link':
        return <ExternalLink className="w-4 h-4" />;
      default:
        return <ExternalLink className="w-4 h-4" />;
    }
  };

  const handleResourceClick = () => {
    void recordEmbeddedResourceView(resource?.id);
    if (videoEmbedSrc) {
      setVideoOpen(true);
      return;
    }
    if (resource?.target_url) {
      if (resource.open_in_new_tab !== false) {
        window.open(resource.target_url, '_blank', 'noopener,noreferrer');
      } else {
        window.top.location.href = resource.target_url;
      }
    }
  };

  const handleLockedClick = () => {
    if (resource?.login_redirect_url) {
      window.top.location.href = resource.login_redirect_url;
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[200px] p-4" data-testid="embed-resource-loading">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error || !resource) {
    return (
      <div className="flex items-center justify-center min-h-[200px] p-4" data-testid="embed-resource-error">
        <Card className="w-full max-w-md">
          <CardContent className="pt-6">
            <p className="text-center text-muted-foreground">
              {error?.message || 'Resource not found or no longer available'}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4" data-testid="embed-resource-container">
      <Toaster />
      <Card className="w-full overflow-hidden" data-testid={`embed-resource-${resource.id}`}>
        {resource.image_url && (
          <>
            <div className="h-48 overflow-hidden bg-slate-100 relative">
              <img 
                src={resource.image_url} 
                alt={resource.title}
                className="w-full h-full object-cover"
                data-testid="resource-image"
              />
            </div>
            <div className="w-full h-[3px] bg-purple-800"></div>
          </>
        )}
        
        <CardHeader className="pb-3">
          <CardTitle className="text-lg line-clamp-2" data-testid="resource-title">
            {resource.title}
          </CardTitle>
          
          {resource.release_date && (
            <div className="flex items-center gap-1 text-xs text-slate-500 py-2">
              <Calendar className="w-3 h-3" />
              <span data-testid="resource-date">
                {format(new Date(resource.release_date), 'dd MMM yyyy')}
              </span>
            </div>
          )}
          
          {resource.author_name && (
            <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-1">
              <User className="w-3 h-3" />
              <span data-testid="resource-author">by {resource.author_name}</span>
            </div>
          )}
          
          {resource.description && (
            <p className="text-sm text-slate-600 mt-2" data-testid="resource-description">
              {resource.description}
            </p>
          )}

          {resource.tags && resource.tags.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-3">
              {resource.tags.map((tag, index) => (
                <Badge 
                  key={index}
                  variant="secondary"
                  className="text-xs"
                  data-testid={`resource-tag-${index}`}
                >
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </CardHeader>

        <CardContent className="pt-0 pb-4">
          {resource.is_locked ? (
            <Button 
              onClick={handleLockedClick}
              className="w-full bg-slate-600 hover:bg-slate-700"
              data-testid="button-login-required"
            >
              <Lock className="w-4 h-4 mr-2" />
              Member login required
            </Button>
          ) : (
            <div className="flex gap-2">
              <Button 
                onClick={handleResourceClick}
                className="flex-1 bg-blue-600 hover:bg-blue-700"
                data-testid="button-resource-cta"
              >
                {getResourceIcon(resource.resource_type)}
                <span className="ml-2">{getResourceTypeLabel(resource.resource_type)}</span>
              </Button>
              
              <ResourceShareMenu
                resource={resource}
                enabledSocialIcons={enabledSocialIcons}
                publicFallbackUrl={window.location.href}
              >
                <Button variant="outline" size="icon" data-testid="button-share" aria-label="Share resource">
                  <Share2 className="w-4 h-4" />
                </Button>
              </ResourceShareMenu>
            </div>
          )}
        </CardContent>
      </Card>

      {videoEmbedSrc && (
        <Dialog open={videoOpen} onOpenChange={setVideoOpen}>
          <DialogContent className="max-w-3xl p-0 overflow-hidden" data-testid="dialog-resource-video">
            <DialogTitle className="sr-only">{resource.title}</DialogTitle>
            <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
              <ConsentFrame
                src={videoOpen ? videoEmbedSrc : undefined}
                title={resource.title}
                className="absolute inset-0 w-full h-full"
                frameBorder="0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
                data-testid="iframe-resource-video"
              />
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

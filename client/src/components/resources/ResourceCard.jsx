import SampleBadge from "@/components/common/SampleBadge";
import ConsentFrame from '../ConsentFrame';
import React, { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Download, ExternalLink, PlayCircle, Calendar, User, Share2, Mail, Lock, ArrowUpRight, Eye, FileText, ClipboardList, Plus, Bookmark, Pencil, Trash2, Pin, PinOff, Loader2 } from "lucide-react";
import { format } from "date-fns";
import { createPageUrl } from "@/utils";
import AGCASButton from "../ui/AGCASButton";
import AGCASSquareButton from "../ui/AGCASSquareButton";
import BookmarkButton from "../bookmarks/BookmarkButton";
import ResourceShareMenu from "./ResourceShareMenu";
import TenantCtaButton from "@/components/common/TenantCtaButton";
import { useTenantBranding } from "@/contexts/TenantBrandingContext";
import { resolveTenantButtonStyle } from "@/lib/tenantButtonStyle";
import { resolveCardAccentBar } from "@/lib/cardAccentBar";
import { extractVideoEmbedSrc } from "@/lib/resourceVideoEmbed.mjs";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { getResourceTypeLabel, TENANT_FORM_RESOURCE_TYPE } from "@/lib/resourcePresentation";
import { recordEmbeddedResourceView } from "@/lib/resourceViewTracking";

const iconMap = {
  ArrowUpRight,
  Download,
  ExternalLink,
  PlayCircle,
  Eye,
  FileText,
  ClipboardList,
  Mail,
  Plus,
};

// `cornerRadius` (px, optional) rounds the card container. Default null keeps
// the historical square corners (rounded-none) so /resources and every other
// existing caller render byte-identically; the Canvas Resource list block
// passes a clamped value through. overflow-hidden on the Card already clips
// the image/top edge to the rounded corners.
export default function ResourceCard({ resource, isLocked = false, isEventLocked = false, joinLocked = false, buttonStyles = [], enabledSocialIcons, isAuthenticated = true, viewCount = null, onResourceView, onEdit, onDelete, openInNewTab, cornerRadius = null, groupPinned = false, onToggleGroupPin, groupPinPending = false }) {
  const [videoOpen, setVideoOpen] = useState(false);
  // Video resources store raw iframe embed code in target_url (see Resource
  // Management admin UI). Never inject that markup: extract + validate the
  // embed src and play it in our own iframe inside a dialog.
  const videoEmbedSrc = resource.resource_type === 'video' ? extractVideoEmbedSrc(resource.target_url) : null;
  
  // Get button style from props instead of fetching
  const buttonStyle = buttonStyles.find(s => s.resource_type === resource.resource_type) || null;

  // Tenant Primary button style (Button Style Creator). When configured it
  // takes precedence for the prominent CTA so resource cards match the brand.
  const branding = useTenantBranding()?.branding || null;
  const accentBar = resolveCardAccentBar(branding);
  const tenantPrimaryStyle = resolveTenantButtonStyle('tenant-primary', branding);
  
  // Check if this resource requires login (non-public resource and user not authenticated)
  const requiresLogin = !isAuthenticated && !resource.is_public;
  
  const handleLoginClick = () => {
    // Include resourceId so after login we can filter to show this specific resource
    window.location.href = `/login?returnTo=/resources&resourceId=${resource.id}`;
  };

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
    if (!resource.target_url) {
      if (resource.login_redirect_url) {
        window.location.href = resource.login_redirect_url;
      }
      return;
    }
    if (onResourceView) {
      onResourceView(resource.id);
    } else {
      void recordEmbeddedResourceView(resource.id);
    }
    if (videoEmbedSrc) {
      setVideoOpen(true);
      return;
    }
    const shouldOpenInNewTab = openInNewTab ?? resource.open_in_new_tab !== false;
    if (resource.resource_type === 'external_link') {
      // Domain-authenticated sites need the source origin, but never the
      // resource ID, path or query. Scope this policy to this navigation only.
      // strict-origin also suppresses referrers on HTTPS -> HTTP downgrades.
      const link = document.createElement('a');
      link.href = resource.target_url;
      link.target = shouldOpenInNewTab ? '_blank' : '_self';
      link.rel = 'noopener';
      link.referrerPolicy = 'strict-origin';
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
      }
      return;
    }
    if (shouldOpenInNewTab) {
      window.open(resource.target_url, '_blank', 'noopener,noreferrer');
    } else {
      window.location.href = resource.target_url;
    }
  };

  const shareMenu = (
    <ResourceShareMenu resource={resource} enabledSocialIcons={enabledSocialIcons}>
      <button
        className="shrink-0 w-10 self-stretch inline-flex items-center justify-center bg-transparent rounded-none transition-all duration-300 hover:text-white agcas-share-button"
        aria-label="Share resource"
      >
        <Share2 className="w-4 h-4" />
      </button>
    </ResourceShareMenu>
  );

  const renderButton = () => {
    // Show "Member login required" button for non-public resources when user is not authenticated
    if (requiresLogin) {
      return (
        <Button 
          onClick={handleLoginClick}
          className="w-full bg-slate-600 hover:bg-slate-700"
          data-testid={`button-login-required-${resource.id}`}
        >
          <Lock className="w-4 h-4 mr-2" />
          Member login required
        </Button>
      );
    }

    // Show locked CTA for non-members of the group on a group detail page
    if (joinLocked) {
      return (
        <Button
          className="w-full"
          variant="secondary"
          disabled
          data-testid={`button-join-locked-${resource.id}`}
        >
          <Lock className="w-4 h-4 mr-2" />
          Join group to access
        </Button>
      );
    }
    
    // Tenant Primary button style takes precedence for the prominent CTA.
    if (tenantPrimaryStyle) {
      const IconComponent = buttonStyle?.icon_name && iconMap[buttonStyle.icon_name];
      const ctaIcon = IconComponent && buttonStyle?.icon_name !== 'none'
        ? <IconComponent className="w-4 h-4" />
        : getResourceIcon(resource.resource_type);
      const ctaText = buttonStyle?.button_text || getResourceTypeLabel(resource.resource_type);
      return (
        <div className="flex gap-2">
          <TenantCtaButton
            onClick={handleResourceClick}
            className={resource.is_public ? 'flex-1' : 'w-full'}
            data-testid={`button-resource-cta-${resource.id}`}
          >
            {ctaIcon}
            <span>{ctaText}</span>
          </TenantCtaButton>

          {shareMenu}
        </div>
      );
    }

    if (!buttonStyle) {
      // Default fallback
      return (
        <div className="flex gap-2">
          <Button 
            onClick={handleResourceClick}
            className={`bg-blue-600 hover:bg-blue-700 ${resource.is_public ? 'flex-1' : 'w-full'}`}
          >
            {getResourceIcon(resource.resource_type)}
            <span className="ml-2">{getResourceTypeLabel(resource.resource_type)}</span>
          </Button>
          
          {shareMenu}
        </div>
      );
    }

    const buttonText = buttonStyle.button_text || getResourceTypeLabel(resource.resource_type);
    const buttonType = buttonStyle.button_type;
    const IconComponent = buttonStyle.icon_name && iconMap[buttonStyle.icon_name];

    if (buttonType === "square_agcas") {
      return (
        <div className="flex gap-2">
          <AGCASSquareButton onClick={handleResourceClick} className="shrink-0" />
          {shareMenu}
        </div>
      );
    } else if (buttonType === "rectangular_agcas") {
      return (
        <div className="flex gap-2">
          <AGCASButton 
            onClick={handleResourceClick}
            icon={IconComponent && buttonStyle.icon_name !== 'none' ? IconComponent : undefined}
            className={resource.is_public ? 'flex-1' : 'w-full'}
          >
            {buttonText}
          </AGCASButton>
          
          {shareMenu}
        </div>
      );
    } else {
      // Standard button
      return (
        <div className="flex gap-2">
          <Button 
            onClick={handleResourceClick}
            className={`bg-blue-600 hover:bg-blue-700 ${resource.is_public ? 'flex-1' : 'w-full'}`}
          >
            {IconComponent && buttonStyle.icon_name !== 'none' ? <IconComponent className="w-4 h-4 mr-2" /> : getResourceIcon(resource.resource_type)}
            {buttonText}
          </Button>
          
          {shareMenu}
        </div>
      );
    }
  };

  return (
    <Card
      className="border-slate-200 hover:shadow-lg transition-shadow duration-300 overflow-hidden h-full flex flex-col rounded-none relative"
      style={Number.isFinite(Number(cornerRadius)) && Number(cornerRadius) > 0 ? { borderRadius: `${Number(cornerRadius)}px` } : undefined}
    >
      <style>{`
        .agcas-share-button {
          box-shadow: inset 0 0 0 2px black;
        }
        .agcas-share-button:hover {
          background: linear-gradient(to right top, rgb(92, 0, 133), rgb(186, 0, 135), rgb(238, 0, 195), rgb(255, 66, 41), rgb(255, 176, 0));
          box-shadow: none !important;
        }
      `}</style>
      
      {(isLocked || isEventLocked) && (
        <div className="absolute top-0 right-0 z-10 bg-slate-900 p-2 shadow-lg">
          <Lock className="w-5 h-5 text-white" />
        </div>
      )}

      {(onEdit || onDelete) && (
        <div className="absolute top-2 left-2 z-10 flex items-center gap-1">
          {onEdit && (
            <Button
              size="icon"
              variant="secondary"
              className="bg-white/90 backdrop-blur"
              onClick={() => onEdit(resource)}
              aria-label="Edit resource"
              data-testid={`button-edit-resource-${resource.id}`}
            >
              <Pencil className="w-4 h-4" />
            </Button>
          )}
          {onDelete && (
            <Button
              size="icon"
              variant="secondary"
              className="bg-white/90 backdrop-blur text-destructive"
              onClick={() => onDelete(resource)}
              aria-label="Delete resource"
              data-testid={`button-delete-resource-${resource.id}`}
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          )}
        </div>
      )}
      
      {(groupPinned || onToggleGroupPin) && (
        <div className={`flex items-center justify-end gap-2 px-3 pb-2 ${onEdit || onDelete ? 'pt-14' : 'pt-3'}`}>
          {groupPinned && <Badge variant="secondary" data-testid={`group-pinned-${resource.id}`}><Pin className="w-3 h-3 mr-1" />Pinned in group</Badge>}
          {onToggleGroupPin && <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={groupPinPending}
            aria-pressed={groupPinned}
            aria-label={`${groupPinned ? 'Unpin' : 'Pin'} ${resource.title} in group`}
            data-testid={`button-group-pin-${resource.id}`}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onToggleGroupPin(resource);
            }}
          >
            {groupPinPending ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : groupPinned ? <PinOff className="w-4 h-4 mr-1" /> : <Pin className="w-4 h-4 mr-1" />}
            {groupPinPending ? 'Saving…' : groupPinned ? 'Unpin' : 'Pin'}
          </Button>}
        </div>
      )}
      {resource.image_url && (
        <>
          <div className="h-48 overflow-hidden bg-slate-100 relative">
            <img 
              src={resource.image_url} 
              alt={resource.title}
              className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
            />
          </div>
          {accentBar.enabled && (
            <div className="w-full h-[3px]" style={{ backgroundColor: accentBar.color }}></div>
          )}
        </>
      )}
      
      <CardHeader className="pb-3 flex-grow">
        <div className="flex items-start gap-2">
          <CardTitle className="text-lg line-clamp-2 flex-1">{resource.title}<SampleBadge record={resource} /></CardTitle>
          {isAuthenticated && resource.id && (
            <BookmarkButton entityType="resource" entityId={resource.id} />
          )}
        </div>
        
        <div className="flex items-center gap-3 py-3">
          {(resource.published_date || resource.created_date) && (
            <div className="flex items-center gap-1 text-xs text-slate-500">
              <Calendar className="w-3 h-3" />
              <span>{format(new Date(resource.published_date || resource.created_date), 'dd MMM yyyy')}</span>
            </div>
          )}
          {viewCount !== null && viewCount !== undefined && (
            <div className="flex items-center gap-1 text-xs text-slate-500" data-testid={`text-resource-views-${resource.id}`}>
              {resource.resource_type === 'download'
                ? <Download className="w-3 h-3" />
                : resource.resource_type === 'video'
                  ? <PlayCircle className="w-3 h-3" />
                  : resource.resource_type === TENANT_FORM_RESOURCE_TYPE
                    ? <ClipboardList className="w-3 h-3" />
                    : <ExternalLink className="w-3 h-3" />}
              <span>{viewCount} {resource.resource_type === 'download'
                ? (viewCount === 1 ? 'Download' : 'Downloads')
                : resource.resource_type === 'video'
                  ? (viewCount === 1 ? 'View' : 'Views')
                  : resource.resource_type === TENANT_FORM_RESOURCE_TYPE
                    ? (viewCount === 1 ? 'Open' : 'Opens')
                    : (viewCount === 1 ? 'Visit' : 'Visits')}</span>
            </div>
          )}
        </div>
        
        {resource.author_name && (
          <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-2">
            <User className="w-3 h-3" />
            <span>by {resource.author_name}</span>
          </div>
        )}
        
        {resource.description && (
          <p className="text-sm text-slate-600">
            {resource.description}
          </p>
        )}

        {resource.tags && resource.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-4">
            {resource.tags.map((tag, index) => (
              <span 
                key={index}
                className="text-xs bg-slate-100 text-slate-600 px-2 py-1 rounded-none"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-0 pb-4 mt-auto">
        {isEventLocked ? (
          <Button 
            variant="outline"
            className="w-full border-warning/30 hover:bg-warning/10 rounded-none cursor-default"
            disabled
            data-testid={`button-event-locked-${resource.id}`}
          >
            <Lock className="w-4 h-4 mr-2 text-warning" />
            <span className="text-warning">Event attendance required</span>
          </Button>
        ) : isLocked ? (
          <Button 
            onClick={() => {
              const loginUrl = createPageUrl('Login') + `?returnTo=${encodeURIComponent('/Resources')}&resourceId=${encodeURIComponent(resource.id)}`;
              window.location.href = loginUrl;
            }}
            variant="outline"
            className="w-full border-slate-300 hover:bg-slate-50 rounded-none"
          >
            <Lock className="w-4 h-4 mr-2 text-slate-600" />
            <span className="text-slate-700">Member only content - click to login</span>
          </Button>
        ) : (
          renderButton()
        )}
      </CardContent>

      {videoEmbedSrc && (
        <Dialog open={videoOpen} onOpenChange={setVideoOpen}>
          <DialogContent className="max-w-3xl p-0 overflow-hidden" data-testid={`dialog-resource-video-${resource.id}`}>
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
                data-testid={`iframe-resource-video-${resource.id}`}
              />
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}
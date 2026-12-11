
import React, { useState, useEffect, useMemo } from "react";
import { showUploadErrorToast } from "@/lib/planQuotaError";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loader2, Plus, Pencil, Trash2, Upload, MousePointer2, Eye, EyeOff, Link as LinkIcon, Webhook, FileText, Search, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { createPageUrl } from "@/utils";
import { publicClient } from "@/api/publicClient";
import {
  normalizeFloaterSiteTargets,
  selectedFloaterCmsPageIds,
  selectedFloaterTargetIds,
  serializeFloaterSiteTargets,
} from "@/lib/floaterSiteTargets";

export default function FloaterManagementPage() {
  const { isAdmin, isFeatureExcluded, isAccessReady, authResolved, sessionValidated } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [editingFloater, setEditingFloater] = useState(null);
  const [deletingFloater, setDeletingFloater] = useState(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [cmsPageSearch, setCmsPageSearch] = useState("");

  const [formData, setFormData] = useState({
    name: "",
    description: "",
    image_url: "",
    action_type: "webhook",
    webhook_url: "",
    redirect_url: "",
    form_slug: "", // Added form_slug
    window_target: "new_tab",
    popup_width: 800,
    popup_height: 600,
    display_location: "both",
    device_target: "both",
    audience_target: "both",
    position: "bottom-right",
    offset_x: 20,
    offset_y: 20,
    width: 80,
    height: 80,
    show_background: true,
    is_active: true,
    display_order: 0,
    selected_site_targets: [],
    selected_cms_page_ids: [],
    preserve_legacy_site_targets: false
  });

  const queryClient = useQueryClient();

  // SECURITY: Only consider authenticated when auth check complete AND session validated
  const isAuthenticated = authResolved && sessionValidated;

  // SECURITY: Gate query on auth to prevent fetching before tenant context is ready
  const { data: floaters = [], isLoading } = useQuery({
    queryKey: ['floaters'],
    queryFn: async () => {
      const allFloaters = await base44.entities.Floater.list();
      return allFloaters.sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
    },
    staleTime: 0, // Admin views need instant freshness after edits
    enabled: isAuthenticated,
  });

  // SECURITY: Gate on auth to prevent cross-tenant data leakage
  const { data: forms = [] } = useQuery({
    queryKey: ['forms'],
    queryFn: async () => {
      return await base44.entities.Form.list();
    },
    enabled: isAuthenticated,
  });

  // Public microsites are already tenant-scoped by the host and this endpoint
  // only returns active sites, which are the available floater targets.
  const { data: activeMicrosites = [], isLoading: micrositesLoading } = useQuery({
    queryKey: ['floater-active-microsites'],
    queryFn: async () => {
      const result = await publicClient.listMicrosites();
      return Array.isArray(result?.microsites) ? result.microsites : [];
    },
    enabled: isAuthenticated,
    staleTime: 5 * 60 * 1000,
  });

  const { data: cmsPages = [], isLoading: cmsPagesLoading } = useQuery({
    queryKey: ['floater-cms-pages'],
    queryFn: async () => {
      const pages = await base44.entities.IEditPage.listAll();
      return Array.isArray(pages)
        ? [...pages].sort((a, b) => (a.title || a.slug || '').localeCompare(b.title || b.slug || ''))
        : [];
    },
    enabled: isAuthenticated,
    staleTime: 60 * 1000,
  });

  const micrositesById = useMemo(() => {
    const map = new Map();
    for (const microsite of activeMicrosites) {
      if (microsite?.id) map.set(microsite.id, microsite);
    }
    return map;
  }, [activeMicrosites]);

  const cmsPagesById = useMemo(() => {
    const map = new Map();
    for (const page of cmsPages) {
      if (page?.id) map.set(page.id, page);
    }
    return map;
  }, [cmsPages]);

  const getCmsPageSiteLabel = (page) => {
    if (!page?.microsite_id) return 'Main site';
    return micrositesById.get(page.microsite_id)?.name || 'Microsite';
  };

  const getCmsPagePath = (page) => {
    const slug = page?.slug || '';
    if (!slug) return '';
    const microsite = page?.microsite_id ? micrositesById.get(page.microsite_id) : null;
    return microsite?.path_prefix ? `/${microsite.path_prefix}/${slug}` : `/${slug}`;
  };

  const getCmsPageStatusLabel = (status) => {
    if (!status) return 'Draft';
    return status.charAt(0).toUpperCase() + status.slice(1);
  };

  const filteredCmsPages = useMemo(() => {
    const query = cmsPageSearch.trim().toLowerCase();
    if (!query) return cmsPages;
    return cmsPages.filter((page) => {
      const title = (page.title || '').toLowerCase();
      const slug = (page.slug || '').toLowerCase();
      const siteLabel = getCmsPageSiteLabel(page).toLowerCase();
      const status = (page.status || '').toLowerCase();
      return title.includes(query)
        || slug.includes(query)
        || siteLabel.includes(query)
        || status.includes(query);
    });
  }, [cmsPages, cmsPageSearch, micrositesById]);

  const unavailableSelectedCmsPageIds = useMemo(() => {
    if (cmsPagesLoading) return [];
    return formData.selected_cms_page_ids.filter((id) => !cmsPagesById.has(id));
  }, [cmsPagesLoading, formData.selected_cms_page_ids, cmsPagesById]);

  const allSiteTargetIds = () => ['main-site', ...activeMicrosites.map((microsite) => microsite.id)];

  const siteTargetLabel = (targetId) => {
    if (targetId === 'main-site') return 'Main site';
    return micrositesById.get(targetId)?.name || 'Unavailable microsite';
  };

  const createFloaterMutation = useMutation({
    mutationFn: async (floaterData) => {
      return await base44.entities.Floater.create(floaterData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['floaters'] });
      toast.success('Floater created successfully');
      handleCloseDialog();
    },
    onError: (error) => {
      toast.error('Failed to create floater');
    }
  });

  const updateFloaterMutation = useMutation({
    mutationFn: async ({ id, floaterData }) => {
      return await base44.entities.Floater.update(id, floaterData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['floaters'] });
      toast.success('Floater updated successfully');
      handleCloseDialog();
    },
    onError: (error) => {
      toast.error('Failed to update floater');
    }
  });

  const deleteFloaterMutation = useMutation({
    mutationFn: async (id) => {
      return await base44.entities.Floater.delete(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['floaters'] });
      toast.success('Floater deleted successfully');
      setDeleteDialogOpen(false);
      setDeletingFloater(null);
    },
    onError: (error) => {
      toast.error('Failed to delete floater');
    }
  });

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_FloaterManagement')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  const handleOpenDialog = (floater = null) => {
    setCmsPageSearch("");
    if (floater) {
      setEditingFloater(floater);
      setFormData({
        name: floater.name || "",
        description: floater.description || "",
        image_url: floater.image_url || "",
        action_type: floater.action_type || "webhook",
        webhook_url: floater.webhook_url || "",
        redirect_url: floater.redirect_url || "",
        form_slug: floater.form_slug || "", // Set form_slug from existing floater
        window_target: floater.window_target || "new_tab",
        popup_width: floater.popup_width || 800,
        popup_height: floater.popup_height || 600,
        display_location: floater.display_location || "both",
        device_target: ['desktop', 'mobile', 'both'].includes(floater.device_target) ? floater.device_target : "both",
        audience_target: ['authenticated', 'public', 'both'].includes(floater.audience_target) ? floater.audience_target : "both",
        position: floater.position || "bottom-right",
        offset_x: floater.offset_x ?? 20,
        offset_y: floater.offset_y ?? 20,
        width: floater.width || 80,
        height: floater.height || 80,
        show_background: floater.show_background ?? true,
        is_active: floater.is_active ?? true,
        display_order: floater.display_order || 0,
        selected_site_targets: selectedFloaterTargetIds(floater.site_targets, activeMicrosites),
        selected_cms_page_ids: selectedFloaterCmsPageIds(floater.site_targets),
        preserve_legacy_site_targets: !normalizeFloaterSiteTargets(floater.site_targets)
      });
    } else {
      setEditingFloater(null);
      setFormData({
        name: "",
        description: "",
        image_url: "",
        action_type: "webhook",
        webhook_url: "",
        redirect_url: "",
        form_slug: "", // Reset form_slug
        window_target: "new_tab",
        popup_width: 800,
        popup_height: 600,
        display_location: "both",
        device_target: "both",
        audience_target: "both",
        position: "bottom-right",
        offset_x: 20,
        offset_y: 20,
        width: 80,
        height: 80,
        show_background: true,
        is_active: true,
        display_order: 0,
        selected_site_targets: allSiteTargetIds(),
        selected_cms_page_ids: [],
        preserve_legacy_site_targets: false
      });
    }
    setDialogOpen(true);
  };

  const handleCloseDialog = () => {
    setDialogOpen(false);
    setEditingFloater(null);
    setCmsPageSearch("");
    setFormData({
      name: "",
      description: "",
      image_url: "",
      action_type: "webhook",
      webhook_url: "",
      redirect_url: "",
      form_slug: "", // Reset form_slug
      window_target: "new_tab",
      popup_width: 800,
      popup_height: 600,
      display_location: "both",
      device_target: "both",
      audience_target: "both",
      position: "bottom-right",
      offset_x: 20,
      offset_y: 20,
      width: 80,
      height: 80,
      show_background: true,
      is_active: true,
      display_order: 0,
      selected_site_targets: [],
      selected_cms_page_ids: [],
      preserve_legacy_site_targets: false
    });
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }

    setIsUploadingImage(true);
    try {
      const result = await base44.integrations.Core.UploadFile({ file });
      setFormData(prev => ({ ...prev, image_url: result.file_url }));
      toast.success('Image uploaded successfully');
    } catch (error) {
      showUploadErrorToast(error, 'Failed to upload image');
    } finally {
      setIsUploadingImage(false);
    }
  };

  const handleSubmit = () => {
    if (!formData.name || !formData.image_url) {
      toast.error('Please fill in name and image');
      return;
    }

    if (formData.action_type === 'webhook' && !formData.webhook_url) {
      toast.error('Please provide a webhook URL');
      return;
    }

    if (formData.action_type === 'url' && !formData.redirect_url) {
      toast.error('Please provide a redirect URL');
      return;
    }

    if (formData.action_type === 'form' && !formData.form_slug) {
      toast.error('Please select a form');
      return;
    }

    if (formData.selected_site_targets.length === 0 && formData.selected_cms_page_ids.length === 0) {
      toast.error('Select at least one public site or CMS page target');
      return;
    }

    const floaterData = {
      name: formData.name,
      description: formData.description,
      image_url: formData.image_url,
      action_type: formData.action_type,
      webhook_url: formData.webhook_url,
      redirect_url: formData.redirect_url,
      form_slug: formData.form_slug, // Included form_slug
      window_target: formData.window_target,
      popup_width: Number(formData.popup_width),
      popup_height: Number(formData.popup_height),
      display_location: formData.display_location,
      device_target: formData.device_target,
      audience_target: formData.audience_target,
      position: formData.position,
      offset_x: Number(formData.offset_x),
      offset_y: Number(formData.offset_y),
      width: Number(formData.width),
      height: Number(formData.height),
      show_background: formData.show_background,
      is_active: formData.is_active,
      display_order: Number(formData.display_order),
      site_targets: serializeFloaterSiteTargets(
        formData.selected_site_targets,
        formData.preserve_legacy_site_targets,
        formData.selected_cms_page_ids,
      )
    };

    if (editingFloater) {
      updateFloaterMutation.mutate({ id: editingFloater.id, floaterData });
    } else {
      createFloaterMutation.mutate(floaterData);
    }
  };

  const handleDelete = () => {
    if (!deletingFloater) return;
    deleteFloaterMutation.mutate(deletingFloater.id);
  };

  const getLocationBadgeInfo = (location) => {
    switch (location) {
      case 'portal':
        return { text: 'Portal Only', className: 'bg-blue-100 text-blue-700' };
      case 'public':
        return { text: 'Public Only', className: 'bg-green-100 text-green-700' };
      case 'both':
        return { text: 'Portal & Public', className: 'bg-purple-100 text-purple-700' };
      default:
        return { text: location, className: 'bg-slate-100 text-slate-700' };
    }
  };

  const getSiteTargetBadges = (floater) => {
    const targets = normalizeFloaterSiteTargets(floater.site_targets);
    if (!targets) return [{ id: 'legacy-all-sites', label: 'All sites (legacy)' }];
    const selectedIds = [
      ...(targets.main_site ? ['main-site'] : []),
      ...targets.microsite_ids,
    ];
    return selectedIds.map((targetId) => ({ id: targetId, label: siteTargetLabel(targetId) }));
  };

  const getCmsPageTargetBadges = (floater) => {
    const targets = normalizeFloaterSiteTargets(floater.site_targets);
    if (!targets || targets.cms_page_ids.length === 0) return [];
    return targets.cms_page_ids.map((pageId) => {
      const page = cmsPagesById.get(pageId);
      if (!page) {
        return {
          id: pageId,
          label: cmsPagesLoading ? 'Loading page…' : 'Unavailable page',
          unavailable: !cmsPagesLoading,
        };
      }
      const title = page.title || page.slug || 'Untitled page';
      const siteLabel = getCmsPageSiteLabel(page);
      return {
        id: pageId,
        label: page.microsite_id ? `${title} (${siteLabel})` : title,
        unavailable: false,
      };
    });
  };

  if (!accessChecked || isLoading) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col items-start justify-between gap-4 mb-8 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-2">
              Floater Management
            </h1>
            <p className="text-slate-600">Create and manage floating widget elements</p>
          </div>
          <Button
            onClick={() => handleOpenDialog()}
            disabled={micrositesLoading}
            className="bg-blue-600 hover:bg-blue-700"
          >
            <Plus className="w-4 h-4 mr-2" />
            Create Floater
          </Button>
        </div>

        {floaters.length === 0 ? (
          <Card className="border-slate-200">
            <CardContent className="p-12 text-center">
              <MousePointer2 className="w-16 h-16 text-slate-300 mx-auto mb-4" />
              <h3 className="text-xl font-semibold text-slate-900 mb-2">No floaters yet</h3>
              <p className="text-slate-600 mb-6">Create your first floating widget to get started</p>
              <Button
                onClick={() => handleOpenDialog()}
                disabled={micrositesLoading}
                className="bg-blue-600 hover:bg-blue-700"
              >
                <Plus className="w-4 h-4 mr-2" />
                Create Floater
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {floaters.map(floater => {
              const locationBadge = getLocationBadgeInfo(floater.display_location);
              return (
                <Card key={floater.id} className="border-slate-200 hover:shadow-lg transition-shadow">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <CardTitle className="text-base mb-2">{floater.name}</CardTitle>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge className={locationBadge.className}>
                            {locationBadge.text} {/* Changed to .text */}
                          </Badge>
                          <Badge variant="outline" className="gap-1">
                            {floater.action_type === 'webhook' ? (
                              <>
                                <Webhook className="w-3 h-3" />
                                Webhook
                              </>
                            ) : floater.action_type === 'url' ? (
                              <>
                                <LinkIcon className="w-3 h-3" />
                                {floater.window_target === 'popup' ? 'Popup' :
                                 floater.window_target === 'parent' ? 'Parent' :
                                 floater.window_target === 'current' ? 'Current' : 'New Tab'}
                              </>
                            ) : (
                              <>
                                <LinkIcon className="w-3 h-3" /> {/* Or a new icon for forms */}
                                Form
                              </>
                            )}
                          </Badge>
                          <Badge variant={floater.is_active ? "default" : "secondary"}>
                            {floater.is_active ? (
                              <>
                                <Eye className="w-3 h-3 mr-1" />
                                Active
                              </>
                            ) : (
                              <>
                                <EyeOff className="w-3 h-3 mr-1" />
                                Inactive
                              </>
                            )}
                          </Badge>
                           {getSiteTargetBadges(floater).map((target) => (
                              <Badge key={target.id} variant="outline" className="max-w-full whitespace-normal break-all bg-amber-50 text-amber-800 border-amber-200">
                               {target.label}
                             </Badge>
                           ))}
                           {getCmsPageTargetBadges(floater).map((pageTarget) => (
                              <Badge
                                key={`cms-page-${pageTarget.id}`}
                                variant="outline"
                                className={
                                  pageTarget.unavailable
                                    ? "max-w-full whitespace-normal break-all gap-1 bg-slate-100 text-slate-600 border-slate-300"
                                    : "max-w-full whitespace-normal break-all gap-1 bg-sky-50 text-sky-800 border-sky-200"
                                }
                              >
                               <FileText className="w-3 h-3 shrink-0" />
                               {pageTarget.label}
                             </Badge>
                           ))}
                        </div>
                      </div>
                      {floater.image_url && (
                        <img
                          src={floater.image_url}
                          alt={floater.name}
                          className="w-16 h-16 object-contain border border-slate-200 rounded ml-2"
                        />
                      )}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {floater.description && (
                      <p className="text-xs text-slate-600 line-clamp-2">{floater.description}</p>
                    )}
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-600">Action:</span>
                      <span className="text-xs text-slate-900 truncate max-w-[180px]" title={
                        floater.action_type === 'webhook' ? floater.webhook_url :
                        floater.action_type === 'url' ? floater.redirect_url :
                        floater.action_type === 'form' ? floater.form_slug : ''
                      }>
                        {floater.action_type === 'webhook' ? floater.webhook_url :
                         floater.action_type === 'url' ? floater.redirect_url :
                         floater.action_type === 'form' ? `Form: ${floater.form_slug}` : 'N/A'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-600">Position:</span>
                      <Badge variant="secondary">{floater.position}</Badge>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-600">Devices:</span>
                      <Badge variant="secondary" className="capitalize">{floater.device_target || 'both'}</Badge>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-600">Audience:</span>
                      <Badge variant="secondary">
                        {floater.audience_target === 'authenticated' ? 'Authenticated users' :
                         floater.audience_target === 'public' ? 'Public viewers' : 'Both'}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-600">Size:</span>
                      <Badge variant="secondary">{floater.width}x{floater.height}px</Badge>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-600">Background:</span>
                      <Badge variant="secondary">{floater.show_background ?? true ? 'Yes' : 'No'}</Badge>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-600">Clicks:</span>
                      <Badge variant="secondary">{floater.click_count || 0}</Badge>
                    </div>
                    <div className="flex gap-2 pt-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => handleOpenDialog(floater)}
                      >
                        <Pencil className="w-3 h-3 mr-1" />
                        Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setDeletingFloater(floater);
                          setDeleteDialogOpen(true);
                        }}
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 p-4 pr-12 sm:p-6 sm:pr-12">
            <DialogTitle>{editingFloater ? 'Edit' : 'Create'} Floater</DialogTitle>
            <DialogDescription>
              Configure a floating widget that can trigger a webhook, navigate to a URL, or open a form.
            </DialogDescription>
          </DialogHeader>

          {/* Only settings scroll; min-h-0 lets this flex child shrink below its content. */}
          <div
            role="region"
            aria-label="Floater settings"
            className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 [overflow-wrap:anywhere] sm:px-6"
          >
            <div className="space-y-2">
              <Label htmlFor="name">Name *</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="e.g., Help Widget, Contact Button"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="What does this floater do?"
                rows={2}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="image">Image *</Label>
              <div className="flex items-center gap-4">
                {formData.image_url && (
                  <img src={formData.image_url} alt="Floater" className="w-20 h-20 object-contain border border-slate-200 rounded" />
                )}
                <div className="flex-1">
                  <input
                    type="file"
                    id="image-upload"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isUploadingImage}
                    onClick={() => document.getElementById('image-upload').click()}
                  >
                    {isUploadingImage ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Uploading...
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4 mr-2" />
                        Upload Image
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="action-type">Click Action *</Label>
              <Select
                value={formData.action_type}
                onValueChange={(value) => setFormData({ ...formData, action_type: value })}
              >
                <SelectTrigger id="action-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="webhook">Call Webhook</SelectItem>
                  <SelectItem value="url">Navigate to URL</SelectItem>
                  <SelectItem value="form">Open Form</SelectItem> {/* Added Open Form */}
                </SelectContent>
              </Select>
            </div>

            {formData.action_type === 'webhook' && (
              <div className="space-y-2">
                <Label htmlFor="webhook-url">Webhook URL *</Label>
                <Input
                  id="webhook-url"
                  type="url"
                  value={formData.webhook_url}
                  onChange={(e) => setFormData({ ...formData, webhook_url: e.target.value })}
                  placeholder="https://example.com/webhook"
                />
                <p className="text-xs text-slate-500">URL to call when the floater is clicked</p>
              </div>
            )}

            {formData.action_type === 'url' && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="redirect-url">Redirect URL *</Label>
                  <Input
                    id="redirect-url"
                    type="url"
                    value={formData.redirect_url}
                    onChange={(e) => setFormData({ ...formData, redirect_url: e.target.value })}
                    placeholder="https://example.com/page"
                  />
                  <p className="text-xs text-slate-500">URL to navigate to when clicked</p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="window-target">Window Target *</Label>
                  <Select
                    value={formData.window_target}
                    onValueChange={(value) => setFormData({ ...formData, window_target: value })}
                  >
                    <SelectTrigger id="window-target">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="current">Current Window</SelectItem>
                      <SelectItem value="new_tab">New Tab</SelectItem>
                      <SelectItem value="parent">Parent Window</SelectItem>
                      <SelectItem value="popup">Popup Window</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {formData.window_target === 'popup' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pl-4 border-l-2 border-blue-200 bg-blue-50 p-3 rounded">
                    <div className="space-y-2">
                      <Label htmlFor="popup-width">Popup Width (px)</Label>
                      <Input
                        id="popup-width"
                        type="number"
                        value={formData.popup_width}
                        onChange={(e) => setFormData({ ...formData, popup_width: parseInt(e.target.value, 10) })}
                        min={200}
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="popup-height">Popup Height (px)</Label>
                      <Input
                        id="popup-height"
                        type="number"
                        value={formData.popup_height}
                        onChange={(e) => setFormData({ ...formData, popup_height: parseInt(e.target.value, 10) })}
                        min={200}
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            {formData.action_type === 'form' && (
              <div className="space-y-2">
                <Label htmlFor="form-slug">Form *</Label>
                <Select
                  value={formData.form_slug}
                  onValueChange={(value) => setFormData({ ...formData, form_slug: value })}
                >
                  <SelectTrigger id="form-slug">
                    <SelectValue placeholder="Select a form" />
                  </SelectTrigger>
                  <SelectContent>
                    {forms.map(form => (
                      <SelectItem key={form.id} value={form.slug}>
                        {form.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {forms.length === 0 && (
                  <p className="text-xs text-warning">No forms available. Create a form first.</p>
                )}
                <p className="text-xs text-slate-500">The form to open when the floater is clicked</p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="display_location">Display Location *</Label>
                <Select
                  value={formData.display_location}
                  onValueChange={(value) => setFormData({ ...formData, display_location: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="portal">Portal Only</SelectItem>
                    <SelectItem value="public">Public Only</SelectItem>
                    <SelectItem value="both">Both</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="position">Position *</Label>
                <Select
                  value={formData.position}
                  onValueChange={(value) => setFormData({ ...formData, position: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bottom-right">Bottom Right</SelectItem>
                    <SelectItem value="bottom-left">Bottom Left</SelectItem>
                    <SelectItem value="top-right">Top Right</SelectItem>
                    <SelectItem value="top-left">Top Left</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="device_target">Devices *</Label>
                <Select
                  value={formData.device_target}
                  onValueChange={(value) => setFormData({ ...formData, device_target: value })}
                >
                  <SelectTrigger id="device_target">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="desktop">Desktop</SelectItem>
                    <SelectItem value="mobile">Mobile</SelectItem>
                    <SelectItem value="both">Both</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="audience_target">Viewer Audience *</Label>
                <Select
                  value={formData.audience_target}
                  onValueChange={(value) => setFormData({ ...formData, audience_target: value })}
                >
                  <SelectTrigger id="audience_target">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="authenticated">Authenticated users</SelectItem>
                    <SelectItem value="public">Public viewers</SelectItem>
                    <SelectItem value="both">Both</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-slate-500">
                  Uses the viewer's validated login session on portal and public pages.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <Label>Public Site &amp; Page Targets *</Label>
                <p className="text-xs text-slate-500">
                  Choose whole public sites, individual CMS pages, or both. Select at least one site or CMS page. Portal display remains controlled by Display Location.
                </p>
              </div>
              <div className="space-y-2 rounded-md border border-slate-200 p-3">
                <p className="text-xs font-medium text-slate-700">Whole Sites</p>
                {micrositesLoading ? (
                  <div className="flex items-center gap-2 text-sm text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading available sites…
                  </div>
                ) : (
                  [
                    { id: 'main-site', name: 'Main site' },
                    ...activeMicrosites,
                  ].map((site) => {
                    const checked = formData.selected_site_targets.includes(site.id);
                    return (
                      <div key={site.id} className="flex items-center gap-2">
                        <Checkbox
                          id={`floater-site-${site.id}`}
                          checked={checked}
                          onCheckedChange={(nextChecked) => {
                            setFormData((current) => ({
                              ...current,
                              preserve_legacy_site_targets: false,
                              selected_site_targets: nextChecked
                                ? [...new Set([...current.selected_site_targets, site.id])]
                                : current.selected_site_targets.filter((id) => id !== site.id),
                            }));
                          }}
                        />
                        <Label htmlFor={`floater-site-${site.id}`} className="min-w-0 font-normal cursor-pointer">
                          {site.name}{site.path_prefix ? ` (/${site.path_prefix})` : ''}
                        </Label>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="space-y-2 rounded-md border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="floater-cms-page-search" className="text-xs font-medium text-slate-700">
                      Individual CMS Pages
                    </Label>
                    {formData.selected_cms_page_ids.length > 0 && (
                      <Badge variant="secondary" className="text-xs">
                        {formData.selected_cms_page_ids.length} selected
                      </Badge>
                    )}
                  </div>
                  {formData.selected_cms_page_ids.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-xs text-slate-500 hover:text-slate-900"
                      onClick={() => {
                        setFormData((current) => ({
                          ...current,
                          preserve_legacy_site_targets: false,
                          selected_cms_page_ids: [],
                        }));
                      }}
                    >
                      <X className="w-3 h-3 mr-1" />
                      Clear
                    </Button>
                  )}
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <Input
                    id="floater-cms-page-search"
                    data-testid="input-floater-cms-page-search"
                    value={cmsPageSearch}
                    onChange={(e) => setCmsPageSearch(e.target.value)}
                    placeholder="Search CMS pages by title, slug, site, or status…"
                    className="pl-8 h-8 text-sm"
                  />
                </div>

                {cmsPagesLoading ? (
                  <div className="flex items-center gap-2 text-sm text-slate-500 py-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading CMS pages…
                  </div>
                ) : (
                  <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                    {unavailableSelectedCmsPageIds.map((pageId) => (
                      <div
                        key={`unavailable-${pageId}`}
                        className="flex items-start gap-2 rounded px-1.5 py-1 bg-slate-50"
                      >
                        <Checkbox
                          id={`floater-cms-page-${pageId}`}
                          checked={true}
                          onCheckedChange={() => {
                            setFormData((current) => ({
                              ...current,
                              preserve_legacy_site_targets: false,
                              selected_cms_page_ids: current.selected_cms_page_ids.filter((id) => id !== pageId),
                            }));
                          }}
                          className="mt-0.5"
                        />
                        <Label htmlFor={`floater-cms-page-${pageId}`} className="min-w-0 flex-1 font-normal cursor-pointer">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm text-slate-600">Unavailable page</span>
                            <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-slate-100 text-slate-600 border-slate-300">
                              Deleted or missing
                            </Badge>
                          </div>
                        </Label>
                      </div>
                    ))}

                    {filteredCmsPages.length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">
                        {cmsPages.length === 0
                          ? 'No CMS pages found.'
                          : 'No CMS pages match your search.'}
                      </p>
                    ) : (
                      filteredCmsPages.map((page) => {
                        const checked = formData.selected_cms_page_ids.includes(page.id);
                        const pagePath = getCmsPagePath(page);
                        const siteLabel = getCmsPageSiteLabel(page);
                        const statusLabel = getCmsPageStatusLabel(page.status);
                        return (
                          <div
                            key={page.id}
                            className="flex items-start gap-2 rounded px-1.5 py-1 hover:bg-slate-50"
                          >
                            <Checkbox
                              id={`floater-cms-page-${page.id}`}
                              checked={checked}
                              onCheckedChange={(nextChecked) => {
                                setFormData((current) => ({
                                  ...current,
                                  preserve_legacy_site_targets: false,
                                  selected_cms_page_ids: nextChecked
                                    ? [...new Set([...current.selected_cms_page_ids, page.id])]
                                    : current.selected_cms_page_ids.filter((id) => id !== page.id),
                                }));
                              }}
                              className="mt-0.5"
                            />
                            <Label
                              htmlFor={`floater-cms-page-${page.id}`}
                              className="min-w-0 flex-1 font-normal cursor-pointer"
                            >
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-sm text-slate-900">
                                  {page.title || page.slug || 'Untitled page'}
                                </span>
                                <Badge variant="outline" className="text-[10px] px-1.5 py-0 bg-amber-50 text-amber-800 border-amber-200">
                                  {siteLabel}
                                </Badge>
                                <Badge
                                  variant="outline"
                                  className={
                                    page.status === 'published'
                                      ? "text-[10px] px-1.5 py-0 bg-green-50 text-green-700 border-green-200"
                                      : "text-[10px] px-1.5 py-0 bg-slate-100 text-slate-600 border-slate-200"
                                  }
                                >
                                  {statusLabel}
                                </Badge>
                              </div>
                              {pagePath && (
                                <p className="text-xs text-slate-500 truncate">{pagePath}</p>
                              )}
                            </Label>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="offset_x">Offset X (px)</Label>
                <Input
                  id="offset_x"
                  type="number"
                  value={formData.offset_x}
                  onChange={(e) => setFormData({ ...formData, offset_x: parseInt(e.target.value, 10) })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="offset_y">Offset Y (px)</Label>
                <Input
                  id="offset_y"
                  type="number"
                  value={formData.offset_y}
                  onChange={(e) => setFormData({ ...formData, offset_y: parseInt(e.target.value, 10) })}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="width">Width (px)</Label>
                <Input
                  id="width"
                  type="number"
                  value={formData.width}
                  onChange={(e) => setFormData({ ...formData, width: parseInt(e.target.value, 10) })}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="height">Height (px)</Label>
                <Input
                  id="height"
                  type="number"
                  value={formData.height}
                  onChange={(e) => setFormData({ ...formData, height: parseInt(e.target.value, 10) })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="display_order">Display Order</Label>
              <Input
                id="display_order"
                type="number"
                value={formData.display_order}
                onChange={(e) => setFormData({ ...formData, display_order: parseInt(e.target.value, 10) })}
              />
              <p className="text-xs text-slate-500">Lower numbers appear first</p>
            </div>

            <div className="flex items-center justify-between">
              <Label htmlFor="show_background">Show Background</Label>
              <Switch
                id="show_background"
                checked={formData.show_background}
                onCheckedChange={(checked) => setFormData({ ...formData, show_background: checked })}
              />
            </div>
            <p className="text-xs text-slate-500 -mt-2">Display rounded background and shadow</p>

            <div className="flex items-center justify-between">
              <Label htmlFor="is_active">Active</Label>
              <Switch
                id="is_active"
                checked={formData.is_active}
                onCheckedChange={(checked) => setFormData({ ...formData, is_active: checked })}
              />
            </div>
          </div>

          <DialogFooter className="shrink-0 gap-2 border-t p-4 sm:gap-0 sm:p-6">
            <Button variant="outline" onClick={handleCloseDialog}>
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
               disabled={micrositesLoading}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {editingFloater ? 'Update' : 'Create'} Floater
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the floater "{deletingFloater?.name}". This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-red-600 hover:bg-red-700"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

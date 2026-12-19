import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  ExternalLink,
  GripVertical,
  Info,
  Loader2,
  RotateCcw,
  Save,
  Shield,
  Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { createPageUrl } from "@/utils";

const LABEL_MAX_LENGTH = 40;
const NONE_DEFAULT_SENTINEL = "__none__";

async function fetchMobileNavigation() {
  const res = await fetch("/api/admin/mobile-navigation", {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.error || "Unable to load Mobile App Navigation settings.");
    err.status = res.status;
    err.code = payload?.code;
    throw err;
  }
  return payload.data;
}

async function saveMobileNavigation(body) {
  const res = await fetch("/api/admin/mobile-navigation", {
    method: "PUT",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.error || "Unable to save Mobile App Navigation settings.");
    err.status = res.status;
    err.code = payload?.code;
    throw err;
  }
  return payload.data;
}

function formatAuditTimestamp(iso) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ReadinessBadge({ readiness }) {
  if (!readiness) return null;
  if (readiness.ready) {
    return (
      <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700 gap-1">
        <CheckCircle2 className="w-3 h-3" />
        Ready
      </Badge>
    );
  }
  const label = readiness.status === "setup_required" ? "Setup Required" : "Not Installed";
  return (
    <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-800 gap-1">
      <AlertTriangle className="w-3 h-3" />
      {label}
    </Badge>
  );
}

export default function MobileNavigationManagement() {
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const [draftItems, setDraftItems] = useState([]);
  const [draftDefaultKey, setDraftDefaultKey] = useState(null);
  const [dirty, setDirty] = useState(false);

  const queryClient = useQueryClient();

  useEffect(() => {
    if (!isAccessReady) return;
    if (isFeatureExcluded("system.mobile-navigation")) {
      window.location.href = createPageUrl("Events");
    } else {
      setAccessChecked(true);
    }
  }, [isFeatureExcluded, isAccessReady]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-mobile-navigation"],
    queryFn: fetchMobileNavigation,
    enabled: accessChecked,
    retry: false,
    staleTime: 0,
  });

  useEffect(() => {
    if (!data) return;
    setDraftItems(
      (data.items || []).map((item, idx) => ({
        ...item,
        order: idx,
      })),
    );
    setDraftDefaultKey(data.defaultKey ?? null);
    setDirty(false);
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: saveMobileNavigation,
    onSuccess: (updated) => {
      queryClient.setQueryData(["admin-mobile-navigation"], updated);
      setDirty(false);
      toast.success("Mobile App Navigation saved. Changes apply immediately on the next mobile refresh.");
    },
    onError: (err) => {
      toast.error(err?.message || "Failed to save Mobile App Navigation settings.");
    },
  });

  const enabledItems = useMemo(
    () => draftItems.filter((item) => item.enabled),
    [draftItems],
  );

  const validationError = useMemo(() => {
    for (const item of draftItems) {
      if ((item.label || "").trim().length > LABEL_MAX_LENGTH) {
        return `Display label for "${item.defaultLabel}" must be ${LABEL_MAX_LENGTH} characters or fewer.`;
      }
    }
    return null;
  }, [draftItems]);

  const updateItem = (key, patch) => {
    setDraftItems((prev) =>
      prev.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
    setDirty(true);
  };

  const moveItem = (fromIndex, toIndex) => {
    if (toIndex < 0 || toIndex >= draftItems.length || fromIndex === toIndex) return;
    setDraftItems((prev) => {
      const next = Array.from(prev);
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next.map((item, idx) => ({ ...item, order: idx }));
    });
    setDirty(true);
  };

  const handleDragEnd = (result) => {
    if (!result.destination) return;
    moveItem(result.source.index, result.destination.index);
  };

  const handleResetDefaults = () => {
    setDraftItems((prev) =>
      prev
        .map((item) => ({
          ...item,
          enabled: true,
          label: item.defaultLabel,
          section: item.defaultSection,
        }))
        .sort((a, b) => {
          const order = ["conference", "member_groups", "announcements", "about_me", "news", "blogs", "resources", "job_board", "directories", "checkin_desk"];
          return order.indexOf(a.key) - order.indexOf(b.key);
        })
        .map((item, idx) => ({ ...item, order: idx })),
    );
    setDraftDefaultKey("conference");
    setDirty(true);
  };

  const handleSave = () => {
    if (validationError) {
      toast.error(validationError);
      return;
    }
    saveMutation.mutate({
      defaultKey: draftDefaultKey,
      items: draftItems.map((item, idx) => ({
        key: item.key,
        enabled: Boolean(item.enabled),
        order: idx,
        label: (item.label || "").trim() || item.defaultLabel,
        section: item.section,
      })),
    });
  };

  if (!accessChecked || isLoading) {
    return (
      <div className="p-6 max-w-5xl mx-auto flex items-center justify-center min-h-[300px]">
        <Loader2 className="w-6 h-6 animate-spin text-slate-500" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <Card className="border-red-200 bg-red-50/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-red-800 text-lg">
              <AlertTriangle className="w-5 h-5" />
              Unable to load Mobile App Navigation
            </CardTitle>
            <CardDescription className="text-red-700">
              {error.message}
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const auditTimestamp = formatAuditTimestamp(data?.audit?.updatedAt);
  const roleManagementPath = data?.roleManagementPath || createPageUrl("RoleManagement");

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-6 h-6 text-slate-700" />
            <h1 className="text-2xl font-bold text-slate-900">Mobile App Navigation</h1>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Control which destinations appear in the mobile app drawer, their order, section placement, display labels, and preferred landing screen.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" asChild>
            <Link to={roleManagementPath} className="gap-1.5">
              <Shield className="w-4 h-4" />
              Role Management
              <ExternalLink className="w-3.5 h-3.5 opacity-70" />
            </Link>
          </Button>
          <Button
            variant="outline"
            onClick={handleResetDefaults}
            disabled={saveMutation.isPending}
            className="gap-1.5"
          >
            <RotateCcw className="w-4 h-4" />
            Reset to Defaults
          </Button>
          <Button
            onClick={handleSave}
            disabled={!dirty || Boolean(validationError) || saveMutation.isPending || data?.tableReady === false}
            className="gap-1.5"
          >
            {saveMutation.isPending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            Save Changes
          </Button>
        </div>
      </div>

      {data?.tableReady === false && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="pt-4 pb-4 flex items-start gap-3 text-sm text-amber-900">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">Database migration pending</p>
              <p className="text-amber-800 mt-0.5">
                Showing default mobile navigation layout. Saving customisations will be enabled once the Mobile App Navigation database migration is applied.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-slate-200 bg-slate-50/70">
        <CardContent className="pt-4 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-sm text-slate-700">
          <div className="flex items-start gap-2.5">
            <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p>
                <strong>Role access is controlled exclusively in Role Management.</strong> Each destination below shows the existing Role Management permission(s) required for a user to see it.
              </p>
              <p className="text-xs text-slate-500">
                Built-in mobile utilities (Organisation switcher, Light/Dark theme toggle, and Sign Out) always remain available and are not configured here.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 shrink-0">
            <Clock className="w-3.5 h-3.5" />
            {auditTimestamp ? (
              <span>
                Last saved {auditTimestamp}
                {data?.audit?.updatedByLabel ? ` by ${data.audit.updatedByLabel}` : ""}
              </span>
            ) : (
              <span>Using default configuration (not yet customised)</span>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Preferred Default Landing Destination</CardTitle>
          <CardDescription>
            Choose which destination opens first when a user signs in to the mobile app. If a user does not have access to the preferred destination (or it is disabled), the app automatically falls back to their first eligible destination.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="max-w-sm space-y-2">
            <Label htmlFor="mobile-nav-default-key">Default destination</Label>
            <Select
              value={draftDefaultKey ?? NONE_DEFAULT_SENTINEL}
              onValueChange={(value) => {
                setDraftDefaultKey(value === NONE_DEFAULT_SENTINEL ? null : value);
                setDirty(true);
              }}
            >
              <SelectTrigger id="mobile-nav-default-key">
                <SelectValue placeholder="First eligible destination" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_DEFAULT_SENTINEL}>
                  Automatic (first eligible destination)
                </SelectItem>
                {draftItems.map((item) => (
                  <SelectItem key={item.key} value={item.key}>
                    {(item.label || "").trim() || item.defaultLabel}
                    {!item.enabled ? " (Disabled)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {enabledItems.length === 0 && (
              <p className="text-xs text-amber-700">
                All destinations are currently disabled. Mobile users will see an empty navigation state until at least one destination is enabled.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Mobile Drawer Destinations</CardTitle>
          <CardDescription>
            Drag rows or use the arrow buttons to set drawer order. Clearing a display label falls back to its default name.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DragDropContext onDragEnd={handleDragEnd}>
            <Droppable droppableId="mobile-navigation-destinations">
              {(provided) => (
                <div
                  ref={provided.innerRef}
                  {...provided.droppableProps}
                  className="space-y-3"
                >
                  {draftItems.map((item, index) => {
                    const labelLength = (item.label || "").trim().length;
                    const labelTooLong = labelLength > LABEL_MAX_LENGTH;

                    return (
                      <Draggable key={item.key} draggableId={item.key} index={index}>
                        {(dragProvided, snapshot) => (
                          <div
                            ref={dragProvided.innerRef}
                            {...dragProvided.draggableProps}
                            className={`rounded-lg border p-4 transition-colors ${
                              snapshot.isDragging
                                ? "border-slate-400 bg-white shadow-md"
                                : item.enabled
                                  ? "border-slate-200 bg-white"
                                  : "border-slate-200 bg-slate-50/80 opacity-80"
                            }`}
                          >
                            <div className="flex flex-col lg:flex-row lg:items-start gap-4">
                              <div className="flex items-center gap-2 shrink-0 pt-1">
                                <div
                                  {...dragProvided.dragHandleProps}
                                  className="cursor-grab text-slate-400 hover:text-slate-600 p-1"
                                  title="Drag to reorder"
                                >
                                  <GripVertical className="w-4 h-4" />
                                </div>
                                <div className="flex flex-col gap-1">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6"
                                    disabled={index === 0}
                                    onClick={() => moveItem(index, index - 1)}
                                    aria-label={`Move ${item.defaultLabel} up`}
                                  >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6"
                                    disabled={index === draftItems.length - 1}
                                    onClick={() => moveItem(index, index + 1)}
                                    aria-label={`Move ${item.defaultLabel} down`}
                                  >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                  </Button>
                                </div>
                              </div>

                              <div className="flex-1 min-w-0 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-slate-900">
                                      {item.defaultLabel}
                                    </span>
                                    <Badge variant="secondary" className="font-mono text-[11px]">
                                      {item.key}
                                    </Badge>
                                    <ReadinessBadge readiness={item.readiness} />
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <Label
                                      htmlFor={`enable-${item.key}`}
                                      className="text-xs text-slate-600 cursor-pointer"
                                    >
                                      {item.enabled ? "Enabled" : "Disabled"}
                                    </Label>
                                    <Switch
                                      id={`enable-${item.key}`}
                                      checked={Boolean(item.enabled)}
                                      onCheckedChange={(checked) => updateItem(item.key, { enabled: checked })}
                                    />
                                  </div>
                                </div>

                                <p className="text-xs text-slate-600">{item.description}</p>
                                {item.readiness && !item.readiness.ready && (
                                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                                    {item.readiness.message}
                                  </p>
                                )}

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                                  <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                      <Label htmlFor={`label-${item.key}`} className="text-xs">
                                        Display label
                                      </Label>
                                      <span className={`text-[11px] ${labelTooLong ? "text-red-600 font-medium" : "text-slate-400"}`}>
                                        {labelLength}/{LABEL_MAX_LENGTH}
                                      </span>
                                    </div>
                                    <Input
                                      id={`label-${item.key}`}
                                      value={item.label}
                                      maxLength={LABEL_MAX_LENGTH}
                                      placeholder={item.defaultLabel}
                                      onChange={(e) => updateItem(item.key, { label: e.target.value })}
                                    />
                                  </div>

                                  <div className="space-y-1.5">
                                    <Label htmlFor={`section-${item.key}`} className="text-xs">
                                      Drawer section
                                    </Label>
                                    <Select
                                      value={item.section}
                                      onValueChange={(value) => updateItem(item.key, { section: value })}
                                    >
                                      <SelectTrigger id={`section-${item.key}`}>
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="member">Member section</SelectItem>
                                        <SelectItem value="staff">Staff section</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </div>
                                </div>

                                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex flex-wrap items-center gap-1.5 text-slate-600">
                                    <Shield className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    <span className="text-slate-500">Role Management gate:</span>
                                    {(item.roleManagementGates || []).map((gate) => (
                                      <Badge
                                        key={gate.key}
                                        variant="outline"
                                        className="font-normal text-slate-700 bg-slate-50"
                                        title={gate.key}
                                      >
                                        {gate.label}
                                      </Badge>
                                    ))}
                                  </div>
                                  <Link
                                    to={roleManagementPath}
                                    className="text-xs text-blue-600 hover:text-blue-700 hover:underline inline-flex items-center gap-1"
                                  >
                                    Manage roles
                                    <ExternalLink className="w-3 h-3" />
                                  </Link>
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </Draggable>
                    );
                  })}
                  {provided.placeholder}
                </div>
              )}
            </Droppable>
          </DragDropContext>
        </CardContent>
      </Card>
    </div>
  );
}

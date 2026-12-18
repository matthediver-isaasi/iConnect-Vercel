import { useState, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useQueries, useMutation, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  MessageSquare,
  MessageCircle,
  Clock,
  Plus,
  ChevronRight,
  Lock,
  Pencil,
  Loader2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { createPageUrl } from "@/utils";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { formatForumDate } from "@/components/forum/ForumThreadList";

const parseFocalPoint = (fp) => {
  if (!fp) return null;
  if (typeof fp === "string") {
    try { return JSON.parse(fp); } catch { return null; }
  }
  return fp;
};

export default function GroupForumsSection({
  group,
  forums = [],
  canManageForums = false,
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { isFeatureExcluded } = useMemberAccess();

  const groupId = group?.id;
  const groupRoles = useMemo(
    () => (Array.isArray(group?.roles) ? group.roles.filter(Boolean) : []),
    [group?.roles]
  );

  const activeForums = useMemo(
    () =>
      (forums || [])
        .filter((f) => f && f.is_active !== false)
        .sort((a, b) => (a.display_order || 0) - (b.display_order || 0) || (a.created_at || "").localeCompare(b.created_at || "")),
    [forums]
  );

  const canCreateThread = !isFeatureExcluded("forum.create-thread");

  // Lightweight per-forum stats + latest 3 threads for the 2-column cards.
  const forumThreadQueries = useQueries({
    queries: activeForums.map((forum) => ({
      queryKey: ["group-forum-card-threads", forum.id],
      queryFn: () =>
        base44.entities.ForumThread.list({
          filter: { category_id: forum.id },
          sort: { last_post_at: "desc" },
          limit: 3,
          queryParams: { count: "exact" },
        }),
      staleTime: 30000,
      enabled: !!forum.id,
    })),
  });

  // Create / Edit modal state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingForum, setEditingForum] = useState(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedRoles, setSelectedRoles] = useState([]);
  const [formError, setFormError] = useState("");

  const openCreateDialog = () => {
    setEditingForum(null);
    setName("");
    setDescription("");
    setSelectedRoles([]);
    setFormError("");
    setDialogOpen(true);
  };

  const openEditDialog = (forum) => {
    setEditingForum(forum);
    setName(forum.name || "");
    setDescription(forum.description || "");
    setSelectedRoles(Array.isArray(forum.allowed_group_roles) ? forum.allowed_group_roles : []);
    setFormError("");
    setDialogOpen(true);
  };

  const toggleRole = (role) => {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  };

  const saveForumMutation = useMutation({
    mutationFn: async () => {
      const trimmedName = name.trim();
      if (!trimmedName) {
        throw new Error("Please enter a forum name.");
      }
      const isEdit = !!editingForum;
      const res = await fetch("/api/member-groups/forums", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          groupId,
          ...(isEdit ? { forumId: editingForum.id } : {}),
          name: trimmedName,
          description: description.trim(),
          allowedGroupRoles: selectedRoles,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to save forum.");
      }
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["member-group-forum-category", groupId] });
      queryClient.invalidateQueries({ queryKey: ["forum-categories-browse"] });
      setDialogOpen(false);
      toast.success(editingForum ? "Forum updated" : "Forum created");
    },
    onError: (err) => {
      setFormError(err?.message || "Failed to save forum.");
    },
  });

  const deactivateForumMutation = useMutation({
    mutationFn: async (forum) => {
      const res = await fetch("/api/member-groups/forums", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ groupId, forumId: forum.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to remove forum.");
      }
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["member-group-forum-category", groupId] });
      queryClient.invalidateQueries({ queryKey: ["forum-categories-browse"] });
      setDialogOpen(false);
      toast.success("Forum hidden");
    },
    onError: (err) => {
      toast.error(err?.message || "Failed to remove forum.");
    },
  });

  if (activeForums.length === 0 && !(canManageForums && group?.forum_enabled)) {
    return null;
  }

  return (
    <>
      <Card className="mt-6" data-testid="card-group-forum-summary">
        <CardContent className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-slate-600" />
              <h2
                className="text-lg font-semibold text-slate-900"
                data-testid="text-forum-heading"
              >
                {activeForums.length === 1 ? "Group forum" : "Group forums"}
              </h2>
            </div>
            {canManageForums && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={openCreateDialog}
                data-testid="button-create-group-forum"
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Create forum
              </Button>
            )}
          </div>

          {activeForums.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500">
              No forums created for this group yet. Use &ldquo;Create forum&rdquo; to add one.
            </div>
          ) : (
            <div
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
              data-testid="grid-group-forums"
            >
              {activeForums.map((forum, index) => {
                const statsQuery = forumThreadQueries[index];
                const threadCount = statsQuery?.data?.count ?? 0;
                const recentThreads = statsQuery?.data?.data || [];
                const latestThread = recentThreads[0] || null;
                const latestActivity = latestThread
                  ? latestThread.last_post_at || latestThread.created_at
                  : null;
                const restrictedRoles = Array.isArray(forum.allowed_group_roles)
                  ? forum.allowed_group_roles.filter(Boolean)
                  : [];

                return (
                  <Card
                    key={forum.id}
                    className="flex flex-col border-slate-200 overflow-hidden"
                    data-testid={`card-group-forum-${forum.id}`}
                  >
                    {forum.header_image_url && (
                      <div className="relative w-full h-28 overflow-hidden">
                        <img
                          src={forum.header_image_url}
                          alt={forum.name}
                          className="w-full h-full object-cover"
                          style={{
                            objectPosition: (() => {
                              const fp = parseFocalPoint(forum.header_image_focal_point);
                              return fp ? `${fp.x}% ${fp.y}%` : "50% 50%";
                            })(),
                          }}
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/50 to-transparent" />
                      </div>
                    )}

                    <CardContent className="p-4 flex flex-col flex-1 gap-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <h3
                            className="text-base font-semibold text-slate-900 truncate"
                            data-testid={`text-group-forum-name-${forum.id}`}
                          >
                            {forum.icon && <span className="mr-1.5">{forum.icon}</span>}
                            {forum.name}
                          </h3>
                          {forum.description && (
                            <p
                              className="text-xs text-slate-600 line-clamp-2"
                              data-testid={`text-group-forum-description-${forum.id}`}
                            >
                              {forum.description}
                            </p>
                          )}
                        </div>
                        {canManageForums && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0 shrink-0 text-slate-500 hover:text-slate-900"
                            onClick={() => openEditDialog(forum)}
                            aria-label={`Edit ${forum.name}`}
                            data-testid={`button-edit-group-forum-${forum.id}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>

                      {restrictedRoles.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5" data-testid={`badges-forum-roles-${forum.id}`}>
                          <Badge variant="secondary" className="text-xs gap-1 font-normal">
                            <Lock className="w-3 h-3" />
                            {restrictedRoles.join(", ")}
                          </Badge>
                        </div>
                      )}

                      {/* Latest activity summary + recent threads */}
                      <div className="flex-1 rounded-md bg-slate-50 border border-slate-100 p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                            <MessageCircle className="w-3.5 h-3.5" />
                            {threadCount} {threadCount === 1 ? "thread" : "threads"}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {latestActivity ? `Latest: ${formatForumDate(latestActivity)}` : "No activity yet"}
                          </span>
                        </div>

                        {statsQuery?.isLoading ? (
                          <div className="py-2 flex items-center justify-center">
                            <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
                          </div>
                        ) : recentThreads.length === 0 ? (
                          <p className="text-xs text-slate-400 italic py-1">
                            No threads yet in this forum.
                          </p>
                        ) : (
                          <ul className="divide-y divide-slate-200/70">
                            {recentThreads.map((thread) => (
                              <li key={thread.id} className="py-1.5 first:pt-0 last:pb-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigate(
                                      `${createPageUrl("ForumThread")}?threadId=${thread.id}&groupId=${groupId}`
                                    )
                                  }
                                  className="w-full text-left flex items-center justify-between gap-2 group"
                                  data-testid={`link-forum-recent-thread-${thread.id}`}
                                >
                                  <span className="text-xs font-medium text-slate-800 group-hover:text-blue-600 truncate">
                                    {thread.title}
                                  </span>
                                  <span className="text-[11px] text-slate-400 shrink-0">
                                    {formatForumDate(thread.last_post_at || thread.created_at)}
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {/* Card footer actions */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        {canCreateThread ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              navigate(
                                `${createPageUrl("ForumThread")}?newThread=true&categoryId=${forum.id}&groupId=${groupId}`
                              )
                            }
                            data-testid={`button-new-thread-forum-${forum.id}`}
                          >
                            <Plus className="w-3.5 h-3.5 mr-1" />
                            New Thread
                          </Button>
                        ) : (
                          <span />
                        )}
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            navigate(`/Forum?categoryId=${forum.id}&groupId=${groupId}`)
                          }
                          data-testid={`button-open-group-forum-${forum.id}`}
                        >
                          Open forum
                          <ChevronRight className="w-4 h-4 ml-1" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg" data-testid="dialog-group-forum">
          <DialogHeader>
            <DialogTitle>{editingForum ? "Edit group forum" : "Create group forum"}</DialogTitle>
            <DialogDescription>
              {editingForum
                ? "Update this forum's details and which group roles can see and access it."
                : "Add a new discussion forum to this group and choose which roles can access it."}
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setFormError("");
              saveForumMutation.mutate();
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <Label htmlFor="group-forum-name">Forum name *</Label>
              <Input
                id="group-forum-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Committee Discussion"
                maxLength={120}
                disabled={saveForumMutation.isPending}
                data-testid="input-group-forum-name"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="group-forum-description">Description</Label>
              <Textarea
                id="group-forum-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is this forum for?"
                rows={3}
                maxLength={500}
                disabled={saveForumMutation.isPending}
                data-testid="input-group-forum-description"
              />
            </div>

            <div className="space-y-2">
              <Label>Group roles with access</Label>
              {groupRoles.length === 0 ? (
                <p className="text-xs text-slate-500">
                  This group has no custom roles configured — all group members will have access.
                </p>
              ) : (
                <>
                  <p className="text-xs text-slate-500">
                    Leave all unchecked to allow every member of this group. Select specific roles to hide this forum from members who do not hold those roles (group admins always have access).
                  </p>
                  <div className="space-y-2 max-h-48 overflow-y-auto rounded-md border border-slate-200 p-3 bg-slate-50">
                    {groupRoles.map((role) => {
                      const checked = selectedRoles.includes(role);
                      return (
                        <label
                          key={role}
                          className="flex items-center gap-2.5 text-sm cursor-pointer"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={() => toggleRole(role)}
                            disabled={saveForumMutation.isPending}
                            data-testid={`checkbox-forum-role-${role}`}
                          />
                          <span className="text-slate-800">{role}</span>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {formError && (
              <p className="text-xs text-red-600 font-medium" role="alert">
                {formError}
              </p>
            )}

            <DialogFooter className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div>
                {editingForum && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-red-600 hover:text-red-700 hover:bg-red-50"
                    disabled={deactivateForumMutation.isPending || saveForumMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`Hide "${editingForum.name}" from this group? Existing threads will be preserved.`)) {
                        deactivateForumMutation.mutate(editingForum);
                      }
                    }}
                    data-testid="button-deactivate-group-forum"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                    Hide forum
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialogOpen(false)}
                  disabled={saveForumMutation.isPending || deactivateForumMutation.isPending}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={saveForumMutation.isPending || !name.trim()}
                  data-testid="button-save-group-forum"
                >
                  {saveForumMutation.isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                      Saving...
                    </>
                  ) : editingForum ? (
                    "Save changes"
                  ) : (
                    "Create forum"
                  )}
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

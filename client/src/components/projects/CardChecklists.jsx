import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { DragDropContext, Droppable, Draggable } from "@hello-pangea/dnd";
import {
  ArrowUpRight,
  Calendar,
  Check,
  CheckSquare,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";
import { apiRequest } from "@/lib/queryClient";
import {
  publishCreatedProjectCard,
  publishProjectCardChecklists,
} from "@/lib/projectBoardCache";
import { readCalendarDate } from "./projectCalendarDates";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

const personName = (person) =>
  [person?.first_name, person?.last_name].filter(Boolean).join(" ") ||
  person?.email ||
  "Board member";

const personInitials = (person) => {
  const first = person?.first_name?.[0] || "";
  const last = person?.last_name?.[0] || "";
  if (first || last) return `${first}${last}`.toUpperCase();
  return (person?.email?.[0] || "M").toUpperCase();
};

function isItemOverdue(item) {
  if (!item?.due_date || item.is_complete) return false;
  const due = readCalendarDate(item.due_date);
  if (!due) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return due < today;
}

function formatDueBadge(value) {
  const date = readCalendarDate(value);
  return date ? format(date, "d MMM") : "";
}

function toDateInputValue(value) {
  if (!value) return "";
  return String(value).split("T")[0];
}

export default function CardChecklists({
  cardId,
  boardId,
  checklists = [],
  members = [],
  getMemberById = (id) => members.find((m) => m.identity_id === id),
  canEdit = false,
  canAssign = canEdit,
  canCreateCards = canEdit,
  refresh,
}) {
  const queryClient = useQueryClient();

  const [showAddChecklist, setShowAddChecklist] = useState(false);
  const [newChecklistName, setNewChecklistName] = useState("Checklist");
  const [editingChecklistId, setEditingChecklistId] = useState(null);
  const [editingChecklistName, setEditingChecklistName] = useState("");
  const [confirmDeleteChecklist, setConfirmDeleteChecklist] = useState(null);
  const [hideCompletedByChecklist, setHideCompletedByChecklist] = useState({});

  // Per-checklist add-item composer state
  const [openComposerId, setOpenComposerId] = useState(null);
  const [newItemText, setNewItemText] = useState("");
  const [newItemDueDate, setNewItemDueDate] = useState("");
  const [newItemAssigneeId, setNewItemAssigneeId] = useState("");
  const [showNewItemAssignPicker, setShowNewItemAssignPicker] = useState(false);
  const [showNewItemDuePicker, setShowNewItemDuePicker] = useState(false);

  // Per-item inline editing / pickers
  const [editingItemId, setEditingItemId] = useState(null);
  const [editingItemText, setEditingItemText] = useState("");
  const [assignPickerItemId, setAssignPickerItemId] = useState(null);
  const [duePickerItemId, setDuePickerItemId] = useState(null);
  const [duePickerValue, setDuePickerValue] = useState("");

  useEffect(() => {
    setShowAddChecklist(false);
    setNewChecklistName("Checklist");
    setEditingChecklistId(null);
    setEditingChecklistName("");
    setConfirmDeleteChecklist(null);
    setHideCompletedByChecklist({});
    setOpenComposerId(null);
    setNewItemText("");
    setNewItemDueDate("");
    setNewItemAssigneeId("");
    setShowNewItemAssignPicker(false);
    setShowNewItemDuePicker(false);
    setEditingItemId(null);
    setEditingItemText("");
    setAssignPickerItemId(null);
    setDuePickerItemId(null);
    setDuePickerValue("");
  }, [cardId]);

  const onChecklistsConfirmed = async (nextChecklists) => {
    await publishProjectCardChecklists(queryClient, boardId, cardId, nextChecklists);
    if (refresh) void refresh();
  };

  const reportError = (error, fallback = "Could not update checklist") => {
    toast.error(error?.message || fallback);
  };

  const createChecklistMutation = useMutation({
    mutationFn: (name) =>
      apiRequest("POST", `/api/projects/cards/${cardId}/checklists`, { name }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
      setShowAddChecklist(false);
      setNewChecklistName("Checklist");
      if (data.checklist?.id) {
        setOpenComposerId(data.checklist.id);
      }
    },
    onError: (err) => reportError(err, "Failed to create checklist"),
  });

  const renameChecklistMutation = useMutation({
    mutationFn: ({ checklistId, name }) =>
      apiRequest("PATCH", `/api/projects/cards/${cardId}/checklists`, {
        checklist_id: checklistId,
        name,
      }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
      setEditingChecklistId(null);
      setEditingChecklistName("");
    },
    onError: (err) => reportError(err, "Failed to rename checklist"),
  });

  const deleteChecklistMutation = useMutation({
    mutationFn: (checklistId) =>
      apiRequest("DELETE", `/api/projects/cards/${cardId}/checklists`, {
        checklist_id: checklistId,
      }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
      setConfirmDeleteChecklist(null);
    },
    onError: (err) => reportError(err, "Failed to delete checklist"),
  });

  const createItemMutation = useMutation({
    mutationFn: ({ checklistId, text, due_date, assignee_id }) =>
      apiRequest("POST", `/api/projects/cards/${cardId}/checklists/${checklistId}/items`, {
        text,
        ...(due_date ? { due_date } : {}),
        ...(assignee_id ? { assignee_id } : {}),
      }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
      setNewItemText("");
      setNewItemDueDate("");
      setNewItemAssigneeId("");
      setShowNewItemAssignPicker(false);
      setShowNewItemDuePicker(false);
    },
    onError: (err) => reportError(err, "Failed to add checklist item"),
  });

  const updateItemMutation = useMutation({
    mutationFn: ({ checklistId, itemId, patch }) =>
      apiRequest("PATCH", `/api/projects/cards/${cardId}/checklists/${checklistId}/items`, {
        item_id: itemId,
        ...patch,
      }),
    onSuccess: async (data, variables) => {
      await onChecklistsConfirmed(data.checklists);
      if (variables.patch.text !== undefined) {
        setEditingItemId(null);
        setEditingItemText("");
      }
      if (variables.patch.assignee_id !== undefined) {
        setAssignPickerItemId(null);
      }
      if (variables.patch.due_date !== undefined) {
        setDuePickerItemId(null);
        setDuePickerValue("");
      }
    },
    onError: (err) => reportError(err, "Failed to update checklist item"),
  });

  const reorderItemsMutation = useMutation({
    mutationFn: ({ checklistId, itemIds }) =>
      apiRequest("PATCH", `/api/projects/cards/${cardId}/checklists/${checklistId}/items`, {
        item_ids: itemIds,
      }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
    },
    onError: (err) => {
      reportError(err, "Failed to reorder checklist items");
      void queryClient.invalidateQueries({ queryKey: ["card-detail", cardId], exact: true });
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: ({ checklistId, itemId }) =>
      apiRequest("DELETE", `/api/projects/cards/${cardId}/checklists/${checklistId}/items`, {
        item_id: itemId,
      }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
    },
    onError: (err) => reportError(err, "Failed to delete checklist item"),
  });

  const convertItemMutation = useMutation({
    mutationFn: ({ checklistId, itemId }) =>
      apiRequest(
        "POST",
        `/api/projects/cards/${cardId}/checklists/${checklistId}/items/${itemId}/convert`
      ),
    onSuccess: async (data) => {
      if (data.card && boardId) {
        await publishCreatedProjectCard(queryClient, boardId, data.card);
      }
      await onChecklistsConfirmed(data.checklists);
      toast.success("Converted to card");
    },
    onError: (err) => reportError(err, "Failed to convert item to card"),
  });

  const handleDragEnd = (checklist) => (result) => {
    if (!canEdit || !result.destination) return;
    const { source, destination } = result;
    if (source.index === destination.index) return;

    const allItems = checklist.project_checklist_item || [];
    const hideCompleted = Boolean(hideCompletedByChecklist[checklist.id]);
    const visibleItems = hideCompleted
      ? allItems.filter((item) => !item.is_complete)
      : allItems;

    const reorderedVisible = [...visibleItems];
    const [moved] = reorderedVisible.splice(source.index, 1);
    if (!moved) return;
    reorderedVisible.splice(destination.index, 0, moved);

    let nextIds;
    if (!hideCompleted) {
      nextIds = reorderedVisible.map((item) => item.id);
    } else {
      // Preserve completed items in place while updating visible items' order.
      let visibleCursor = 0;
      nextIds = allItems.map((item) =>
        item.is_complete ? item.id : reorderedVisible[visibleCursor++].id
      );
    }

    // Optimistic local order update in cache
    const itemMap = new Map(allItems.map((item) => [item.id, item]));
    const nextChecklists = checklists.map((c) =>
      c.id !== checklist.id
        ? c
        : {
            ...c,
            project_checklist_item: nextIds.map((id, position) => ({
              ...itemMap.get(id),
              position,
            })),
          }
    );
    queryClient.setQueryData(["card-detail", cardId], (old) =>
      old?.card
        ? { ...old, card: { ...old.card, project_card_checklist: nextChecklists } }
        : old
    );

    reorderItemsMutation.mutate({ checklistId: checklist.id, itemIds: nextIds });
  };

  if (!canEdit && checklists.length === 0) return null;

  return (
    <div className="space-y-4" data-testid="card-checklists-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label className="flex items-center gap-2 text-sm font-semibold">
          <CheckSquare className="h-4 w-4 text-muted-foreground" />
          Checklists
        </Label>
        {canEdit && !showAddChecklist && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="button-add-checklist"
            onClick={() => {
              setNewChecklistName("Checklist");
              setShowAddChecklist(true);
            }}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            Add checklist
          </Button>
        )}
      </div>

      {canEdit && showAddChecklist && (
        <div
          className="space-y-2 rounded-lg border bg-background p-3"
          data-testid="add-checklist-form"
        >
          <Label htmlFor="new-checklist-name" className="text-xs font-medium">
            Checklist title
          </Label>
          <Input
            id="new-checklist-name"
            data-testid="input-new-checklist-name"
            value={newChecklistName}
            disabled={createChecklistMutation.isPending}
            onChange={(event) => setNewChecklistName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && newChecklistName.trim()) {
                event.preventDefault();
                createChecklistMutation.mutate(newChecklistName.trim());
              } else if (event.key === "Escape") {
                setShowAddChecklist(false);
              }
            }}
            placeholder="Checklist"
            autoFocus
          />
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              data-testid="button-create-checklist"
              disabled={!newChecklistName.trim() || createChecklistMutation.isPending}
              onClick={() => createChecklistMutation.mutate(newChecklistName.trim())}
            >
              {createChecklistMutation.isPending ? "Adding…" : "Add"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={createChecklistMutation.isPending}
              onClick={() => setShowAddChecklist(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {checklists.map((checklist) => {
        const items = checklist.project_checklist_item || [];
        const total = items.length;
        const completed = items.filter((item) => item.is_complete).length;
        const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
        const allComplete = total > 0 && completed === total;
        const hideCompleted = Boolean(hideCompletedByChecklist[checklist.id]);
        const visibleItems = hideCompleted
          ? items.filter((item) => !item.is_complete)
          : items;
        const isComposerOpen = openComposerId === checklist.id;
        const isRenaming = editingChecklistId === checklist.id;

        return (
          <div
            key={checklist.id}
            data-testid={`checklist-${checklist.id}`}
            className="space-y-3 rounded-lg border bg-muted/20 p-3.5"
          >
            {/* Header row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              {isRenaming && canEdit ? (
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <Input
                    aria-label="Checklist name"
                    data-testid={`input-checklist-name-${checklist.id}`}
                    value={editingChecklistName}
                    disabled={renameChecklistMutation.isPending}
                    onChange={(event) => setEditingChecklistName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && editingChecklistName.trim()) {
                        event.preventDefault();
                        renameChecklistMutation.mutate({
                          checklistId: checklist.id,
                          name: editingChecklistName.trim(),
                        });
                      } else if (event.key === "Escape") {
                        setEditingChecklistId(null);
                      }
                    }}
                    className="h-8 text-sm font-semibold"
                    autoFocus
                  />
                  <Button
                    type="button"
                    size="sm"
                    data-testid={`button-save-checklist-name-${checklist.id}`}
                    disabled={
                      !editingChecklistName.trim() || renameChecklistMutation.isPending
                    }
                    onClick={() =>
                      renameChecklistMutation.mutate({
                        checklistId: checklist.id,
                        name: editingChecklistName.trim(),
                      })
                    }
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={renameChecklistMutation.isPending}
                    onClick={() => setEditingChecklistId(null)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <div className="flex min-w-0 items-center gap-1.5">
                  <CheckSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
                  {canEdit ? (
                    <button
                      type="button"
                      data-testid={`button-rename-checklist-${checklist.id}`}
                      onClick={() => {
                        setEditingChecklistId(checklist.id);
                        setEditingChecklistName(checklist.name);
                      }}
                      className="truncate rounded px-1 py-0.5 text-left text-sm font-semibold hover:bg-muted"
                      title="Click to rename checklist"
                    >
                      {checklist.name}
                    </button>
                  ) : (
                    <h3 className="truncate text-sm font-semibold">{checklist.name}</h3>
                  )}
                </div>
              )}

              <div className="flex items-center gap-1.5">
                {completed > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    data-testid={`button-toggle-hide-completed-${checklist.id}`}
                    onClick={() =>
                      setHideCompletedByChecklist((prev) => ({
                        ...prev,
                        [checklist.id]: !prev[checklist.id],
                      }))
                    }
                  >
                    {hideCompleted
                      ? `Show checked items (${completed})`
                      : "Hide checked items"}
                  </Button>
                )}
                {canEdit && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                    data-testid={`button-delete-checklist-${checklist.id}`}
                    onClick={() => setConfirmDeleteChecklist(checklist)}
                  >
                    Delete
                  </Button>
                )}
              </div>
            </div>

            {/* Progress bar */}
            <div className="flex items-center gap-2.5">
              <span
                className="w-8 shrink-0 text-right text-xs font-medium text-muted-foreground"
                data-testid={`checklist-progress-text-${checklist.id}`}
              >
                {percent}%
              </span>
              <div
                role="progressbar"
                aria-label={`${checklist.name} progress`}
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
                data-testid={`checklist-progress-bar-${checklist.id}`}
                className="h-2 flex-1 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={`h-full rounded-full transition-all duration-200 ${
                    allComplete ? "bg-[#5a7f23]" : "bg-primary"
                  }`}
                  style={{ width: `${percent}%` }}
                />
              </div>
            </div>

            {/* Items */}
            {visibleItems.length > 0 && (
              <DragDropContext onDragEnd={handleDragEnd(checklist)}>
                <Droppable droppableId={`checklist-items-${checklist.id}`}>
                  {(dropProvided) => (
                    <div
                      ref={dropProvided.innerRef}
                      {...dropProvided.droppableProps}
                      className="space-y-1.5"
                    >
                      {visibleItems.map((item, index) => {
                        const assignee = item.assignee_id
                          ? getMemberById(item.assignee_id)
                          : null;
                        const overdue = isItemOverdue(item);
                        const dueLabel = formatDueBadge(item.due_date);
                        const isEditingItem = editingItemId === item.id;
                        const itemBusy =
                          updateItemMutation.isPending ||
                          deleteItemMutation.isPending ||
                          convertItemMutation.isPending;

                        return (
                          <Draggable
                            key={item.id}
                            draggableId={item.id}
                            index={index}
                            isDragDisabled={!canEdit || isEditingItem}
                          >
                            {(dragProvided, snapshot) => (
                              <div
                                ref={dragProvided.innerRef}
                                {...dragProvided.draggableProps}
                                data-testid={`checklist-item-${item.id}`}
                                className={`rounded-md border border-transparent px-1.5 py-1.5 transition-colors ${
                                  snapshot.isDragging
                                    ? "border-border bg-background shadow-sm"
                                    : "hover:bg-background/80"
                                }`}
                              >
                                <div className="flex items-start gap-2">
                                  {canEdit && (
                                    <span
                                      {...dragProvided.dragHandleProps}
                                      aria-label={`Reorder ${item.text}`}
                                      className="mt-1 cursor-grab text-muted-foreground/60 hover:text-muted-foreground"
                                    >
                                      <GripVertical className="h-3.5 w-3.5" />
                                    </span>
                                  )}

                                  <button
                                    type="button"
                                    role="checkbox"
                                    aria-checked={Boolean(item.is_complete)}
                                    aria-label={
                                      item.is_complete
                                        ? `Mark "${item.text}" incomplete`
                                        : `Mark "${item.text}" complete`
                                    }
                                    data-testid={`checklist-item-checkbox-${item.id}`}
                                    disabled={!canEdit || itemBusy}
                                    onClick={() =>
                                      updateItemMutation.mutate({
                                        checklistId: checklist.id,
                                        itemId: item.id,
                                        patch: { is_complete: !item.is_complete },
                                      })
                                    }
                                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default ${
                                      item.is_complete
                                        ? "border-[#5a7f23] bg-[#5a7f23] text-white"
                                        : "border-muted-foreground/50 bg-background hover:border-[#5a7f23]"
                                    }`}
                                  >
                                    {item.is_complete && (
                                      <Check className="h-3 w-3" strokeWidth={3} />
                                    )}
                                  </button>

                                  <div className="min-w-0 flex-1">
                                    {isEditingItem && canEdit ? (
                                      <div className="space-y-2">
                                        <Input
                                          aria-label="Edit checklist item"
                                          data-testid={`input-edit-item-${item.id}`}
                                          value={editingItemText}
                                          disabled={updateItemMutation.isPending}
                                          onChange={(event) =>
                                            setEditingItemText(event.target.value)
                                          }
                                          onKeyDown={(event) => {
                                            if (
                                              event.key === "Enter" &&
                                              editingItemText.trim()
                                            ) {
                                              event.preventDefault();
                                              updateItemMutation.mutate({
                                                checklistId: checklist.id,
                                                itemId: item.id,
                                                patch: { text: editingItemText.trim() },
                                              });
                                            } else if (event.key === "Escape") {
                                              setEditingItemId(null);
                                            }
                                          }}
                                          className="h-8 text-sm"
                                          autoFocus
                                        />
                                        <div className="flex items-center gap-1.5">
                                          <Button
                                            type="button"
                                            size="sm"
                                            className="h-7 px-2.5 text-xs"
                                            data-testid={`button-save-item-${item.id}`}
                                            disabled={
                                              !editingItemText.trim() ||
                                              updateItemMutation.isPending
                                            }
                                            onClick={() =>
                                              updateItemMutation.mutate({
                                                checklistId: checklist.id,
                                                itemId: item.id,
                                                patch: { text: editingItemText.trim() },
                                              })
                                            }
                                          >
                                            Save
                                          </Button>
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 px-2 text-xs"
                                            onClick={() => setEditingItemId(null)}
                                          >
                                            Cancel
                                          </Button>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        {canEdit ? (
                                          <button
                                            type="button"
                                            data-testid={`checklist-item-text-${item.id}`}
                                            onClick={() => {
                                              setEditingItemId(item.id);
                                              setEditingItemText(item.text);
                                            }}
                                            className={`min-w-0 flex-1 text-left text-sm leading-snug [overflow-wrap:anywhere] ${
                                              item.is_complete
                                                ? "line-through text-muted-foreground"
                                                : ""
                                            }`}
                                          >
                                            {item.text}
                                          </button>
                                        ) : (
                                          <span
                                            data-testid={`checklist-item-text-${item.id}`}
                                            className={`min-w-0 flex-1 text-sm leading-snug [overflow-wrap:anywhere] ${
                                              item.is_complete
                                                ? "line-through text-muted-foreground"
                                                : ""
                                            }`}
                                          >
                                            {item.text}
                                          </span>
                                        )}

                                        <div className="flex flex-wrap items-center gap-1">
                                          {dueLabel && (
                                            <span
                                              data-testid={`checklist-item-due-badge-${item.id}`}
                                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                                item.is_complete
                                                  ? "bg-[#5a7f23] text-white"
                                                  : overdue
                                                    ? "bg-[#c62828] text-white"
                                                    : "bg-secondary text-secondary-foreground"
                                              }`}
                                            >
                                              <Calendar className="h-3 w-3" />
                                              {dueLabel}
                                            </span>
                                          )}

                                          {item.assignee_id && (
                                            <span
                                              data-testid={`checklist-item-assignee-badge-${item.id}`}
                                              title={personName(assignee)}
                                              className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px]"
                                            >
                                              <Avatar className="h-4 w-4">
                                                <AvatarImage src={assignee?.avatar_url} />
                                                <AvatarFallback className="text-[9px]">
                                                  {personInitials(assignee)}
                                                </AvatarFallback>
                                              </Avatar>
                                              <span className="max-w-[90px] truncate">
                                                {personName(assignee)}
                                              </span>
                                            </span>
                                          )}

                                          {canEdit && (
                                            <>
                                              <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon"
                                                className="h-6 w-6"
                                                aria-label={`Set due date for ${item.text}`}
                                                title="Set due date"
                                                data-testid={`button-item-due-${item.id}`}
                                                disabled={itemBusy}
                                                onClick={() => {
                                                  setAssignPickerItemId(null);
                                                  if (duePickerItemId === item.id) {
                                                    setDuePickerItemId(null);
                                                  } else {
                                                    setDuePickerItemId(item.id);
                                                    setDuePickerValue(
                                                      toDateInputValue(item.due_date)
                                                    );
                                                  }
                                                }}
                                              >
                                                <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                                              </Button>

                                              {canAssign && (
                                                <Button
                                                  type="button"
                                                  variant="ghost"
                                                  size="icon"
                                                  className="h-6 w-6"
                                                  aria-label={`Assign ${item.text}`}
                                                  title="Assign member"
                                                  data-testid={`button-item-assign-${item.id}`}
                                                  disabled={itemBusy}
                                                  onClick={() => {
                                                    setDuePickerItemId(null);
                                                    setAssignPickerItemId(
                                                      assignPickerItemId === item.id
                                                        ? null
                                                        : item.id
                                                    );
                                                  }}
                                                >
                                                  <UserPlus className="h-3.5 w-3.5 text-muted-foreground" />
                                                </Button>
                                              )}

                                              {canCreateCards && (
                                                <Button
                                                  type="button"
                                                  variant="ghost"
                                                  size="icon"
                                                  className="h-6 w-6"
                                                  aria-label={`Convert "${item.text}" to card`}
                                                  title="Convert to card"
                                                  data-testid={`button-item-convert-${item.id}`}
                                                  disabled={itemBusy}
                                                  onClick={() =>
                                                    convertItemMutation.mutate({
                                                      checklistId: checklist.id,
                                                      itemId: item.id,
                                                    })
                                                  }
                                                >
                                                  <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" />
                                                </Button>
                                              )}

                                              <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon"
                                                className="h-6 w-6 text-muted-foreground hover:text-destructive"
                                                aria-label={`Delete "${item.text}"`}
                                                title="Delete item"
                                                data-testid={`button-item-delete-${item.id}`}
                                                disabled={itemBusy}
                                                onClick={() =>
                                                  deleteItemMutation.mutate({
                                                    checklistId: checklist.id,
                                                    itemId: item.id,
                                                  })
                                                }
                                              >
                                                <Trash2 className="h-3.5 w-3.5" />
                                              </Button>
                                            </>
                                          )}
                                        </div>
                                      </div>
                                    )}

                                    {/* Inline due date picker for existing item */}
                                    {canEdit && duePickerItemId === item.id && (
                                      <div
                                        className="mt-2 flex flex-wrap items-center gap-2 rounded-md border bg-background p-2"
                                        data-testid={`item-due-picker-${item.id}`}
                                      >
                                        <Input
                                          type="date"
                                          aria-label="Item due date"
                                          data-testid={`input-item-due-${item.id}`}
                                          value={duePickerValue}
                                          onChange={(event) =>
                                            setDuePickerValue(event.target.value)
                                          }
                                          className="h-8 w-40 text-xs"
                                        />
                                        <Button
                                          type="button"
                                          size="sm"
                                          className="h-7 px-2 text-xs"
                                          data-testid={`button-save-item-due-${item.id}`}
                                          disabled={updateItemMutation.isPending}
                                          onClick={() =>
                                            updateItemMutation.mutate({
                                              checklistId: checklist.id,
                                              itemId: item.id,
                                              patch: {
                                                due_date: duePickerValue || null,
                                              },
                                            })
                                          }
                                        >
                                          Save
                                        </Button>
                                        {item.due_date && (
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 px-2 text-xs"
                                            data-testid={`button-clear-item-due-${item.id}`}
                                            disabled={updateItemMutation.isPending}
                                            onClick={() =>
                                              updateItemMutation.mutate({
                                                checklistId: checklist.id,
                                                itemId: item.id,
                                                patch: { due_date: null },
                                              })
                                            }
                                          >
                                            Clear
                                          </Button>
                                        )}
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="ghost"
                                          className="h-7 px-2 text-xs"
                                          onClick={() => setDuePickerItemId(null)}
                                        >
                                          Cancel
                                        </Button>
                                      </div>
                                    )}

                                    {/* Inline assignee picker for existing item */}
                                    {canEdit &&
                                      canAssign &&
                                      assignPickerItemId === item.id && (
                                        <div
                                          className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-md border bg-background p-2"
                                          data-testid={`item-assign-picker-${item.id}`}
                                        >
                                          {item.assignee_id && (
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              size="sm"
                                              className="h-7 w-full justify-start text-xs text-muted-foreground"
                                              data-testid={`button-unassign-item-${item.id}`}
                                              disabled={updateItemMutation.isPending}
                                              onClick={() =>
                                                updateItemMutation.mutate({
                                                  checklistId: checklist.id,
                                                  itemId: item.id,
                                                  patch: { assignee_id: null },
                                                })
                                              }
                                            >
                                              <X className="mr-1.5 h-3.5 w-3.5" />
                                              Unassign
                                            </Button>
                                          )}
                                          {!members.length && (
                                            <p className="p-1 text-xs text-muted-foreground">
                                              No board members available.
                                            </p>
                                          )}
                                          {members.map((member) => {
                                            const selected =
                                              item.assignee_id === member.identity_id;
                                            return (
                                              <Button
                                                key={member.identity_id}
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="h-7 w-full justify-start text-xs"
                                                aria-pressed={selected}
                                                disabled={updateItemMutation.isPending}
                                                onClick={() =>
                                                  updateItemMutation.mutate({
                                                    checklistId: checklist.id,
                                                    itemId: item.id,
                                                    patch: {
                                                      assignee_id: selected
                                                        ? null
                                                        : member.identity_id,
                                                    },
                                                  })
                                                }
                                              >
                                                {personName(member)}
                                                {selected && (
                                                  <Check className="ml-auto h-3.5 w-3.5" />
                                                )}
                                              </Button>
                                            );
                                          })}
                                        </div>
                                      )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </Draggable>
                        );
                      })}
                      {dropProvided.placeholder}
                    </div>
                  )}
                </Droppable>
              </DragDropContext>
            )}

            {hideCompleted && completed > 0 && visibleItems.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Everything in this checklist is complete.
              </p>
            )}

            {/* Add item composer (Trello layout) */}
            {canEdit && (
              <div>
                {isComposerOpen ? (
                  <div
                    className="space-y-2 rounded-md border bg-background p-2.5"
                    data-testid={`add-item-composer-${checklist.id}`}
                  >
                    <Input
                      aria-label="New checklist item"
                      data-testid={`input-new-item-${checklist.id}`}
                      placeholder="Add an item"
                      value={newItemText}
                      disabled={createItemMutation.isPending}
                      onChange={(event) => setNewItemText(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && newItemText.trim()) {
                          event.preventDefault();
                          createItemMutation.mutate({
                            checklistId: checklist.id,
                            text: newItemText.trim(),
                            due_date: newItemDueDate || undefined,
                            assignee_id: newItemAssigneeId || undefined,
                          });
                        } else if (event.key === "Escape") {
                          setOpenComposerId(null);
                        }
                      }}
                      autoFocus
                    />

                    {(newItemAssigneeId || newItemDueDate) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {newItemAssigneeId && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                            {personName(getMemberById(newItemAssigneeId))}
                            <button
                              type="button"
                              aria-label="Clear item assignee"
                              onClick={() => setNewItemAssigneeId("")}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        )}
                        {newItemDueDate && (
                          <span className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-xs">
                            <Calendar className="h-3 w-3" />
                            {formatDueBadge(newItemDueDate) || newItemDueDate}
                            <button
                              type="button"
                              aria-label="Clear item due date"
                              onClick={() => setNewItemDueDate("")}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          data-testid={`button-submit-new-item-${checklist.id}`}
                          disabled={!newItemText.trim() || createItemMutation.isPending}
                          onClick={() =>
                            createItemMutation.mutate({
                              checklistId: checklist.id,
                              text: newItemText.trim(),
                              due_date: newItemDueDate || undefined,
                              assignee_id: newItemAssigneeId || undefined,
                            })
                          }
                        >
                          {createItemMutation.isPending ? "Adding…" : "Add"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={createItemMutation.isPending}
                          onClick={() => {
                            setOpenComposerId(null);
                            setNewItemText("");
                            setNewItemDueDate("");
                            setNewItemAssigneeId("");
                            setShowNewItemAssignPicker(false);
                            setShowNewItemDuePicker(false);
                          }}
                        >
                          Cancel
                        </Button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {canAssign && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            data-testid={`button-new-item-assign-${checklist.id}`}
                            aria-expanded={showNewItemAssignPicker}
                            onClick={() => {
                              setShowNewItemDuePicker(false);
                              setShowNewItemAssignPicker((v) => !v);
                            }}
                          >
                            <UserPlus className="mr-1 h-3.5 w-3.5" />
                            Assign
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          data-testid={`button-new-item-due-${checklist.id}`}
                          aria-expanded={showNewItemDuePicker}
                          onClick={() => {
                            setShowNewItemAssignPicker(false);
                            setShowNewItemDuePicker((v) => !v);
                          }}
                        >
                          <Calendar className="mr-1 h-3.5 w-3.5" />
                          Due date
                        </Button>
                      </div>
                    </div>

                    {canAssign && showNewItemAssignPicker && (
                      <div
                        className="max-h-36 space-y-1 overflow-y-auto rounded-md border p-1.5"
                        data-testid={`new-item-assign-picker-${checklist.id}`}
                      >
                        {!members.length && (
                          <p className="p-1 text-xs text-muted-foreground">
                            No board members available.
                          </p>
                        )}
                        {members.map((member) => {
                          const selected = newItemAssigneeId === member.identity_id;
                          return (
                            <Button
                              key={member.identity_id}
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 w-full justify-start text-xs"
                              aria-pressed={selected}
                              onClick={() => {
                                setNewItemAssigneeId(selected ? "" : member.identity_id);
                                setShowNewItemAssignPicker(false);
                              }}
                            >
                              {personName(member)}
                              {selected && <Check className="ml-auto h-3.5 w-3.5" />}
                            </Button>
                          );
                        })}
                      </div>
                    )}

                    {showNewItemDuePicker && (
                      <div
                        className="flex items-center gap-2 rounded-md border p-2"
                        data-testid={`new-item-due-picker-${checklist.id}`}
                      >
                        <Input
                          type="date"
                          aria-label="New item due date"
                          data-testid={`input-new-item-due-${checklist.id}`}
                          value={newItemDueDate}
                          onChange={(event) => setNewItemDueDate(event.target.value)}
                          className="h-8 w-44 text-xs"
                        />
                        {newItemDueDate && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-xs"
                            onClick={() => setNewItemDueDate("")}
                          >
                            Clear
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid={`button-open-add-item-${checklist.id}`}
                    onClick={() => {
                      setOpenComposerId(checklist.id);
                      setNewItemText("");
                      setNewItemDueDate("");
                      setNewItemAssigneeId("");
                      setShowNewItemAssignPicker(false);
                      setShowNewItemDuePicker(false);
                    }}
                  >
                    Add an item
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {/* Delete checklist confirmation dialog */}
      <AlertDialog
        open={Boolean(confirmDeleteChecklist)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleteChecklistMutation.isPending) {
            setConfirmDeleteChecklist(null);
          }
        }}
      >
        <AlertDialogContent data-testid="checklist-delete-confirmation">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete checklist?</AlertDialogTitle>
            <AlertDialogDescription>
              Delete “{confirmDeleteChecklist?.name}”? All items in this checklist will be
              permanently removed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={deleteChecklistMutation.isPending}
              data-testid="button-cancel-delete-checklist"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteChecklistMutation.isPending}
              data-testid="button-confirm-delete-checklist"
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                if (confirmDeleteChecklist?.id) {
                  deleteChecklistMutation.mutate(confirmDeleteChecklist.id);
                }
              }}
            >
              {deleteChecklistMutation.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

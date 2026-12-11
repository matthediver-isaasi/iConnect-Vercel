// client/src/lib/inboxSources.mjs
function invalidateInboxViews(queryClient, boardId) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["inbox"], exact: true }),
    queryClient.invalidateQueries({ queryKey: ["inbox", "unread"], exact: true }),
    queryClient.invalidateQueries({ queryKey: ["inbox", "search"] }),
    queryClient.invalidateQueries({ queryKey: boardId ? ["board-inbox", boardId] : ["board-inbox"] })
  ]);
}

// client/src/components/projects/useBoardInbox.js
import { useMutation as useMutation2, useQuery as useQuery2, useQueryClient as useQueryClient2 } from "@tanstack/react-query";

// client/src/lib/queryClient.js
function emitTenantContextChanged() {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent("tenant-context-changed", {}));
  } catch {
  }
}
function emitPlanQuotaExceeded(quota, errorMessage) {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent("plan-quota-exceeded", {
        detail: { quota: quota || null, message: errorMessage || "" }
      })
    );
  } catch {
  }
}
async function apiRequest(method, url, data, requestOptions = {}) {
  const options = {
    ...requestOptions,
    method,
    credentials: "include",
    headers: { ...requestOptions.headers }
  };
  if (data) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(data);
  }
  const response = await fetch(url, options);
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    const message = errorData.error || `Request failed with status ${response.status}`;
    const err = new Error(message);
    err.status = response.status;
    err.code = errorData.code;
    err.body = errorData;
    if (errorData.code === "PLAN_QUOTA_EXCEEDED") {
      err.quota = errorData.quota;
      emitPlanQuotaExceeded(errorData.quota, message);
    }
    if (errorData.code === "TENANT_CONTEXT_CHANGED") {
      emitTenantContextChanged();
    }
    throw err;
  }
  return response.json();
}

// client/src/components/sales/useSalesProjectTasks.js
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
async function projectTaskRequest(path, options = {}) {
  const response = await fetch(path, {
    credentials: "include",
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers }
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.message || data?.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return data;
}
function refreshSalesProjects(queryClient) {
  const roots = /* @__PURE__ */ new Set(["sales-project-tasks", "opportunity", "opportunities", "project-board", "project-boards", "card-detail", "sales-dashboard", "sales-reports"]);
  return queryClient.invalidateQueries({ predicate: (query) => roots.has(query.queryKey[0]) });
}

// client/src/components/projects/useBoardInbox.js
var boardInboxSummaryKey = (boardId) => ["board-inbox", boardId, "summary"];

// client/src/components/sales/ProjectCardDetailModal.jsx
import { useEffect as useEffect5, useRef as useRef5, useState as useState6 } from "react";
import { useMutation as useMutation4, useQuery as useQuery3, useQueryClient as useQueryClient8 } from "@tanstack/react-query";
import { Calendar as Calendar2, Check as Check3, History, MessageSquare, Pencil as Pencil3, Plus as Plus3, Tag, Trash2 as Trash23, Users, X as X4 } from "lucide-react";
import { format as format3 } from "date-fns";

// toast-fixture:sonner
var toast = { error: (...args) => globalThis.cardMentionErrors?.push(args), success: () => {
} };

// client/src/lib/projectBoardCache.js
async function publishProjectCardAssignee(queryClient, cardId, identityId, assignee) {
  const predicate = (query) => query.queryKey[0] === "card-detail" && query.queryKey[1] === cardId || query.queryKey[0] === "project-board" && query.state.data?.cards?.some((card) => card.id === cardId);
  await queryClient.cancelQueries({ predicate });
  const merge = (card) => {
    const remaining = (card.project_card_assignee || []).filter((item) => item.identity_id !== identityId);
    return { ...card, project_card_assignee: assignee ? [...remaining, assignee] : remaining };
  };
  queryClient.setQueriesData({ predicate }, (old) => !old ? old : old.cards ? { ...old, cards: old.cards.map((card) => card.id === cardId ? merge(card) : card) } : { ...old, card: old.card ? merge(old.card) : old.card });
}
function orderProjectDiscussion(comments = []) {
  const compare = (a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.id).localeCompare(String(b.id));
  const roots = comments.filter((comment) => !comment.parent_comment_id).sort((a, b) => -compare(a, b));
  const children = /* @__PURE__ */ new Map();
  for (const comment of comments) if (comment.parent_comment_id) {
    if (!children.has(comment.parent_comment_id)) children.set(comment.parent_comment_id, []);
    children.get(comment.parent_comment_id).push(comment);
  }
  return roots.flatMap((root) => [root, ...(children.get(root.id) || []).sort(compare)]);
}
async function publishProjectDiscussion(client, boardId, cardId, result) {
  if (!Array.isArray(result?.comments)) throw new Error("Incomplete discussion response; reopen this task to confirm the saved change.");
  const detailKey = ["card-detail", cardId];
  const boardKey = ["project-board", boardId];
  await Promise.all([
    client.cancelQueries({ queryKey: detailKey, exact: true }),
    client.cancelQueries({ queryKey: boardKey, exact: true })
  ]);
  const oldDetail = client.getQueryData(detailKey);
  if (Number(oldDetail?.discussionVersion ?? -1) > Number(result.discussionVersion ?? -1)) return;
  const comments = orderProjectDiscussion(result.comments);
  const count = (card) => ({ ...card, project_card_comment: [{ count: comments.length }] });
  client.setQueryData(detailKey, (old) => old ? {
    ...old,
    comments,
    discussionVersion: result.discussionVersion,
    ...typeof result.discussionCanWrite === "boolean" ? { discussionCanWrite: result.discussionCanWrite } : {},
    card: old.card ? count(old.card) : old.card
  } : old);
  client.setQueryData(boardKey, (old) => old ? {
    ...old,
    cards: old.cards?.map((card) => card.id === cardId ? count(card) : card)
  } : old);
  void client.invalidateQueries({ queryKey: [...boardKey, "search-index"], exact: true });
  void invalidateInboxViews(client, boardId);
}
async function publishProjectCardUpdate(queryClient, cardId, patch = {}, {
  attachment,
  removedAttachmentId
} = {}) {
  const predicate = (query) => query.queryKey[0] === "card-detail" && query.queryKey[1] === cardId || query.queryKey[0] === "project-board" && query.state.data?.cards?.some((card) => card.id === cardId);
  await queryClient.cancelQueries({ predicate });
  const mergeAttachments = (items = []) => {
    const remaining = items.filter((item) => item.id !== removedAttachmentId);
    return attachment ? [...remaining.filter((item) => item.id !== attachment.id), attachment] : remaining;
  };
  const mergeCard = (card) => ({
    ...card,
    ...patch,
    ...attachment || removedAttachmentId ? {
      project_card_attachment: mergeAttachments(card.project_card_attachment)
    } : {}
  });
  queryClient.setQueriesData({ predicate }, (old) => {
    if (!old) return old;
    if (old.cards) return { ...old, cards: old.cards.map((card) => card.id === cardId ? mergeCard(card) : card) };
    return {
      ...old,
      card: old.card ? mergeCard(old.card) : old.card,
      ...attachment || removedAttachmentId ? { attachments: mergeAttachments(old.attachments) } : {}
    };
  });
  void queryClient.invalidateQueries({ predicate });
  void queryClient.invalidateQueries({
    predicate: (query) => query.queryKey[0] === "project-board" && query.queryKey[2] === "search-index" && query.state.data?.documents?.some((document2) => document2.cardId === cardId)
  });
}
async function publishCreatedProjectCard(queryClient, boardId, card) {
  if (!card?.id || card.board_id !== boardId) return;
  const queryKey = ["project-board", boardId];
  await queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData(queryKey, (old) => {
    if (!old) return old;
    if (old.cards?.some((existing) => existing.id === card.id)) return old;
    return {
      ...old,
      cards: [...old.cards || [], {
        ...card,
        project_card_label: card.project_card_label || [],
        project_card_assignee: card.project_card_assignee || [],
        project_card_attachment: card.project_card_attachment || [],
        checklist_summary: card.checklist_summary || { completed: 0, total: 0 }
      }]
    };
  });
  void queryClient.invalidateQueries({ queryKey, exact: true });
  void queryClient.invalidateQueries({ queryKey: [...queryKey, "search-index"], exact: true });
}
function computeChecklistSummary(checklists = []) {
  let completed = 0;
  let total = 0;
  for (const checklist of checklists || []) {
    for (const item of checklist.project_checklist_item || []) {
      total += 1;
      if (item.is_complete) completed += 1;
    }
  }
  return { completed, total };
}
async function publishProjectCardChecklists(queryClient, boardId, cardId, checklists) {
  if (!cardId || !Array.isArray(checklists)) return;
  const summary = computeChecklistSummary(checklists);
  const predicate = (query) => query.queryKey[0] === "card-detail" && query.queryKey[1] === cardId || query.queryKey[0] === "project-board" && (boardId && query.queryKey[1] === boardId && query.queryKey.length === 2 || query.state.data?.cards?.some((card) => card.id === cardId));
  await queryClient.cancelQueries({ predicate });
  queryClient.setQueriesData({ predicate }, (old) => {
    if (!old) return old;
    if (old.cards) {
      return {
        ...old,
        cards: old.cards.map((card) => card.id === cardId ? { ...card, checklist_summary: summary } : card)
      };
    }
    return {
      ...old,
      card: old.card ? { ...old.card, project_card_checklist: checklists, checklist_summary: summary } : old.card
    };
  });
  void queryClient.invalidateQueries({ queryKey: ["card-detail", cardId], exact: true });
  if (boardId) {
    void queryClient.invalidateQueries({ queryKey: ["project-board", boardId, "search-index"], exact: true });
  }
}

// fixture:@/components/projects/CardAttachments
var CardCoverSection = ({ coverImage, onCoverChange, presentation, canEdit }) => /* @__PURE__ */ React.createElement("button", { "data-testid": "fixture-cover", "data-presentation": presentation, "data-cover": coverImage || "", disabled: !canEdit, onClick: () => onCoverChange("new-cover").catch((error) => {
  globalThis.coverError = error.message;
}) }, "Change cover");
var CardAttachments = ({ coverImage }) => /* @__PURE__ */ React.createElement("div", { "data-testid": "fixture-attachments", "data-cover": coverImage || "" });

// client/src/components/projects/CardChecklists.jsx
import { useEffect, useState } from "react";
import { useMutation as useMutation3, useQueryClient as useQueryClient3 } from "@tanstack/react-query";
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
  X
} from "lucide-react";
import { format as format2 } from "date-fns";

// client/src/components/projects/projectCalendarDates.js
import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isBefore,
  isSameDay,
  isValid,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek
} from "date-fns";
function readCalendarDate(value) {
  if (!value) return null;
  const date = typeof value === "string" ? parseISO(/^\d{4}-\d{2}-\d{2}(?:T|\s|$)/.test(value) ? value.slice(0, 10) : value) : new Date(value);
  return isValid(date) ? startOfDay(date) : null;
}
function isCardOverdue(card, today = /* @__PURE__ */ new Date()) {
  const due = readCalendarDate(card.due_date);
  return Boolean(!card.is_complete && due && isBefore(due, startOfDay(today)));
}

// client/src/components/ui/avatar.jsx
import * as React2 from "react";
import * as AvatarPrimitive from "@radix-ui/react-avatar";

// client/src/lib/utils.js
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
function cn(...inputs) {
  return twMerge(clsx(inputs));
}

// client/src/components/ui/avatar.jsx
var Avatar = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React2.createElement(
  AvatarPrimitive.Root,
  {
    ref,
    className: cn("relative flex h-10 w-10 shrink-0 overflow-hidden rounded-full", className),
    ...props
  }
));
Avatar.displayName = AvatarPrimitive.Root.displayName;
var AvatarImage = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React2.createElement(
  AvatarPrimitive.Image,
  {
    ref,
    className: cn("aspect-square h-full w-full", className),
    ...props
  }
));
AvatarImage.displayName = AvatarPrimitive.Image.displayName;
var AvatarFallback = React2.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React2.createElement(
  AvatarPrimitive.Fallback,
  {
    ref,
    className: cn(
      "flex h-full w-full items-center justify-center rounded-full bg-muted",
      className
    ),
    ...props
  }
));
AvatarFallback.displayName = AvatarPrimitive.Fallback.displayName;

// client/src/components/ui/button.jsx
import * as React3 from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
var buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow hover:bg-primary/90",
        destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
        outline: "border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground",
        secondary: "bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline"
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-10 rounded-md px-8",
        icon: "h-9 w-9"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
);
var Button = React3.forwardRef(({ className, variant, size, asChild = false, ...props }, ref) => {
  const Comp = asChild ? Slot : "button";
  return /* @__PURE__ */ React3.createElement(
    Comp,
    {
      className: cn(buttonVariants({ variant, size, className })),
      ref,
      ...props
    }
  );
});
Button.displayName = "Button";

// client/src/components/ui/input.jsx
import * as React4 from "react";
var Input = React4.forwardRef(({ className, type, ...props }, ref) => {
  return /* @__PURE__ */ React4.createElement(
    "input",
    {
      type,
      className: cn(
        "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className
      ),
      ref,
      ...props
    }
  );
});
Input.displayName = "Input";

// client/src/components/ui/label.jsx
import * as React5 from "react";
import * as LabelPrimitive from "@radix-ui/react-label";
import { cva as cva2 } from "class-variance-authority";
var labelVariants = cva2(
  "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
);
var Label = React5.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React5.createElement(LabelPrimitive.Root, { ref, className: cn(labelVariants(), className), ...props }));
Label.displayName = LabelPrimitive.Root.displayName;

// client/src/components/ui/alert-dialog.jsx
import * as React6 from "react";
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
var AlertDialog = AlertDialogPrimitive.Root;
var AlertDialogPortal = AlertDialogPrimitive.Portal;
var AlertDialogOverlay = React6.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React6.createElement(
  AlertDialogPrimitive.Overlay,
  {
    className: cn(
      "fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    ),
    ...props,
    ref
  }
));
AlertDialogOverlay.displayName = AlertDialogPrimitive.Overlay.displayName;
var AlertDialogContent = React6.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React6.createElement(AlertDialogPortal, null, /* @__PURE__ */ React6.createElement(AlertDialogOverlay, null), /* @__PURE__ */ React6.createElement(
  AlertDialogPrimitive.Content,
  {
    ref,
    className: cn(
      "fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border bg-background p-6 shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg",
      className
    ),
    ...props
  }
)));
AlertDialogContent.displayName = AlertDialogPrimitive.Content.displayName;
var AlertDialogHeader = ({
  className,
  ...props
}) => /* @__PURE__ */ React6.createElement(
  "div",
  {
    className: cn("flex flex-col space-y-2 text-center sm:text-left", className),
    ...props
  }
);
AlertDialogHeader.displayName = "AlertDialogHeader";
var AlertDialogFooter = ({
  className,
  ...props
}) => /* @__PURE__ */ React6.createElement(
  "div",
  {
    className: cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className),
    ...props
  }
);
AlertDialogFooter.displayName = "AlertDialogFooter";
var AlertDialogTitle = React6.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React6.createElement(AlertDialogPrimitive.Title, { ref, className: cn("text-lg font-semibold", className), ...props }));
AlertDialogTitle.displayName = AlertDialogPrimitive.Title.displayName;
var AlertDialogDescription = React6.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React6.createElement(
  AlertDialogPrimitive.Description,
  {
    ref,
    className: cn("text-sm text-muted-foreground", className),
    ...props
  }
));
AlertDialogDescription.displayName = AlertDialogPrimitive.Description.displayName;
var AlertDialogAction = React6.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React6.createElement(AlertDialogPrimitive.Action, { ref, className: cn(buttonVariants(), className), ...props }));
AlertDialogAction.displayName = AlertDialogPrimitive.Action.displayName;
var AlertDialogCancel = React6.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React6.createElement(
  AlertDialogPrimitive.Cancel,
  {
    ref,
    className: cn(buttonVariants({ variant: "outline" }), "mt-2 sm:mt-0", className),
    ...props
  }
));
AlertDialogCancel.displayName = AlertDialogPrimitive.Cancel.displayName;

// client/src/components/projects/CardChecklists.jsx
var personName = (person) => [person?.first_name, person?.last_name].filter(Boolean).join(" ") || person?.email || "Board member";
var personInitials = (person) => {
  const first = person?.first_name?.[0] || "";
  const last = person?.last_name?.[0] || "";
  if (first || last) return `${first}${last}`.toUpperCase();
  return (person?.email?.[0] || "M").toUpperCase();
};
function isItemOverdue(item) {
  if (!item?.due_date || item.is_complete) return false;
  const due = readCalendarDate(item.due_date);
  if (!due) return false;
  const today = /* @__PURE__ */ new Date();
  today.setHours(0, 0, 0, 0);
  return due < today;
}
function formatDueBadge(value) {
  const date = readCalendarDate(value);
  return date ? format2(date, "d MMM") : "";
}
function toDateInputValue(value) {
  if (!value) return "";
  return String(value).split("T")[0];
}
function CardChecklists({
  cardId,
  boardId,
  checklists = [],
  members = [],
  getMemberById = (id) => members.find((m) => m.identity_id === id),
  canEdit = false,
  canAssign = canEdit,
  canCreateCards = canEdit,
  refresh
}) {
  const queryClient = useQueryClient3();
  const [showAddChecklist, setShowAddChecklist] = useState(false);
  const [newChecklistName, setNewChecklistName] = useState("Checklist");
  const [editingChecklistId, setEditingChecklistId] = useState(null);
  const [editingChecklistName, setEditingChecklistName] = useState("");
  const [confirmDeleteChecklist, setConfirmDeleteChecklist] = useState(null);
  const [hideCompletedByChecklist, setHideCompletedByChecklist] = useState({});
  const [openComposerId, setOpenComposerId] = useState(null);
  const [newItemText, setNewItemText] = useState("");
  const [newItemDueDate, setNewItemDueDate] = useState("");
  const [newItemAssigneeId, setNewItemAssigneeId] = useState("");
  const [showNewItemAssignPicker, setShowNewItemAssignPicker] = useState(false);
  const [showNewItemDuePicker, setShowNewItemDuePicker] = useState(false);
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
  const createChecklistMutation = useMutation3({
    mutationFn: (name) => apiRequest("POST", `/api/projects/cards/${cardId}/checklists`, { name }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
      setShowAddChecklist(false);
      setNewChecklistName("Checklist");
      if (data.checklist?.id) {
        setOpenComposerId(data.checklist.id);
      }
    },
    onError: (err) => reportError(err, "Failed to create checklist")
  });
  const renameChecklistMutation = useMutation3({
    mutationFn: ({ checklistId, name }) => apiRequest("PATCH", `/api/projects/cards/${cardId}/checklists`, {
      checklist_id: checklistId,
      name
    }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
      setEditingChecklistId(null);
      setEditingChecklistName("");
    },
    onError: (err) => reportError(err, "Failed to rename checklist")
  });
  const deleteChecklistMutation = useMutation3({
    mutationFn: (checklistId) => apiRequest("DELETE", `/api/projects/cards/${cardId}/checklists`, {
      checklist_id: checklistId
    }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
      setConfirmDeleteChecklist(null);
    },
    onError: (err) => reportError(err, "Failed to delete checklist")
  });
  const createItemMutation = useMutation3({
    mutationFn: ({ checklistId, text, due_date, assignee_id }) => apiRequest("POST", `/api/projects/cards/${cardId}/checklists/${checklistId}/items`, {
      text,
      ...due_date ? { due_date } : {},
      ...assignee_id ? { assignee_id } : {}
    }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
      setNewItemText("");
      setNewItemDueDate("");
      setNewItemAssigneeId("");
      setShowNewItemAssignPicker(false);
      setShowNewItemDuePicker(false);
    },
    onError: (err) => reportError(err, "Failed to add checklist item")
  });
  const updateItemMutation = useMutation3({
    mutationFn: ({ checklistId, itemId, patch }) => apiRequest("PATCH", `/api/projects/cards/${cardId}/checklists/${checklistId}/items`, {
      item_id: itemId,
      ...patch
    }),
    onSuccess: async (data, variables) => {
      await onChecklistsConfirmed(data.checklists);
      if (variables.patch.text !== void 0) {
        setEditingItemId(null);
        setEditingItemText("");
      }
      if (variables.patch.assignee_id !== void 0) {
        setAssignPickerItemId(null);
      }
      if (variables.patch.due_date !== void 0) {
        setDuePickerItemId(null);
        setDuePickerValue("");
      }
    },
    onError: (err) => reportError(err, "Failed to update checklist item")
  });
  const reorderItemsMutation = useMutation3({
    mutationFn: ({ checklistId, itemIds }) => apiRequest("PATCH", `/api/projects/cards/${cardId}/checklists/${checklistId}/items`, {
      item_ids: itemIds
    }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
    },
    onError: (err) => {
      reportError(err, "Failed to reorder checklist items");
      void queryClient.invalidateQueries({ queryKey: ["card-detail", cardId], exact: true });
    }
  });
  const deleteItemMutation = useMutation3({
    mutationFn: ({ checklistId, itemId }) => apiRequest("DELETE", `/api/projects/cards/${cardId}/checklists/${checklistId}/items`, {
      item_id: itemId
    }),
    onSuccess: async (data) => {
      await onChecklistsConfirmed(data.checklists);
    },
    onError: (err) => reportError(err, "Failed to delete checklist item")
  });
  const convertItemMutation = useMutation3({
    mutationFn: ({ checklistId, itemId }) => apiRequest(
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
    onError: (err) => reportError(err, "Failed to convert item to card")
  });
  const handleDragEnd = (checklist) => (result) => {
    if (!canEdit || !result.destination) return;
    const { source, destination } = result;
    if (source.index === destination.index) return;
    const allItems = checklist.project_checklist_item || [];
    const hideCompleted = Boolean(hideCompletedByChecklist[checklist.id]);
    const visibleItems = hideCompleted ? allItems.filter((item) => !item.is_complete) : allItems;
    const reorderedVisible = [...visibleItems];
    const [moved] = reorderedVisible.splice(source.index, 1);
    if (!moved) return;
    reorderedVisible.splice(destination.index, 0, moved);
    let nextIds;
    if (!hideCompleted) {
      nextIds = reorderedVisible.map((item) => item.id);
    } else {
      let visibleCursor = 0;
      nextIds = allItems.map(
        (item) => item.is_complete ? item.id : reorderedVisible[visibleCursor++].id
      );
    }
    const itemMap = new Map(allItems.map((item) => [item.id, item]));
    const nextChecklists = checklists.map(
      (c) => c.id !== checklist.id ? c : {
        ...c,
        project_checklist_item: nextIds.map((id, position) => ({
          ...itemMap.get(id),
          position
        }))
      }
    );
    queryClient.setQueryData(
      ["card-detail", cardId],
      (old) => old?.card ? { ...old, card: { ...old.card, project_card_checklist: nextChecklists } } : old
    );
    reorderItemsMutation.mutate({ checklistId: checklist.id, itemIds: nextIds });
  };
  if (!canEdit && checklists.length === 0) return null;
  return /* @__PURE__ */ React.createElement("div", { className: "space-y-4", "data-testid": "card-checklists-section" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement(Label, { className: "flex items-center gap-2 text-sm font-semibold" }, /* @__PURE__ */ React.createElement(CheckSquare, { className: "h-4 w-4 text-muted-foreground" }), "Checklists"), canEdit && !showAddChecklist && /* @__PURE__ */ React.createElement(
    Button,
    {
      type: "button",
      variant: "outline",
      size: "sm",
      "data-testid": "button-add-checklist",
      onClick: () => {
        setNewChecklistName("Checklist");
        setShowAddChecklist(true);
      }
    },
    /* @__PURE__ */ React.createElement(Plus, { className: "mr-1.5 h-3.5 w-3.5" }),
    "Add checklist"
  )), canEdit && showAddChecklist && /* @__PURE__ */ React.createElement(
    "div",
    {
      className: "space-y-2 rounded-lg border bg-background p-3",
      "data-testid": "add-checklist-form"
    },
    /* @__PURE__ */ React.createElement(Label, { htmlFor: "new-checklist-name", className: "text-xs font-medium" }, "Checklist title"),
    /* @__PURE__ */ React.createElement(
      Input,
      {
        id: "new-checklist-name",
        "data-testid": "input-new-checklist-name",
        value: newChecklistName,
        disabled: createChecklistMutation.isPending,
        onChange: (event) => setNewChecklistName(event.target.value),
        onKeyDown: (event) => {
          if (event.key === "Enter" && newChecklistName.trim()) {
            event.preventDefault();
            createChecklistMutation.mutate(newChecklistName.trim());
          } else if (event.key === "Escape") {
            setShowAddChecklist(false);
          }
        },
        placeholder: "Checklist",
        autoFocus: true
      }
    ),
    /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement(
      Button,
      {
        type: "button",
        size: "sm",
        "data-testid": "button-create-checklist",
        disabled: !newChecklistName.trim() || createChecklistMutation.isPending,
        onClick: () => createChecklistMutation.mutate(newChecklistName.trim())
      },
      createChecklistMutation.isPending ? "Adding\u2026" : "Add"
    ), /* @__PURE__ */ React.createElement(
      Button,
      {
        type: "button",
        size: "sm",
        variant: "ghost",
        disabled: createChecklistMutation.isPending,
        onClick: () => setShowAddChecklist(false)
      },
      "Cancel"
    ))
  ), checklists.map((checklist) => {
    const items = checklist.project_checklist_item || [];
    const total = items.length;
    const completed = items.filter((item) => item.is_complete).length;
    const percent = total > 0 ? Math.round(completed / total * 100) : 0;
    const allComplete = total > 0 && completed === total;
    const hideCompleted = Boolean(hideCompletedByChecklist[checklist.id]);
    const visibleItems = hideCompleted ? items.filter((item) => !item.is_complete) : items;
    const isComposerOpen = openComposerId === checklist.id;
    const isRenaming = editingChecklistId === checklist.id;
    return /* @__PURE__ */ React.createElement(
      "div",
      {
        key: checklist.id,
        "data-testid": `checklist-${checklist.id}`,
        className: "space-y-3 rounded-lg border bg-muted/20 p-3.5"
      },
      /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-2" }, isRenaming && canEdit ? /* @__PURE__ */ React.createElement("div", { className: "flex min-w-0 flex-1 items-center gap-2" }, /* @__PURE__ */ React.createElement(
        Input,
        {
          "aria-label": "Checklist name",
          "data-testid": `input-checklist-name-${checklist.id}`,
          value: editingChecklistName,
          disabled: renameChecklistMutation.isPending,
          onChange: (event) => setEditingChecklistName(event.target.value),
          onKeyDown: (event) => {
            if (event.key === "Enter" && editingChecklistName.trim()) {
              event.preventDefault();
              renameChecklistMutation.mutate({
                checklistId: checklist.id,
                name: editingChecklistName.trim()
              });
            } else if (event.key === "Escape") {
              setEditingChecklistId(null);
            }
          },
          className: "h-8 text-sm font-semibold",
          autoFocus: true
        }
      ), /* @__PURE__ */ React.createElement(
        Button,
        {
          type: "button",
          size: "sm",
          "data-testid": `button-save-checklist-name-${checklist.id}`,
          disabled: !editingChecklistName.trim() || renameChecklistMutation.isPending,
          onClick: () => renameChecklistMutation.mutate({
            checklistId: checklist.id,
            name: editingChecklistName.trim()
          })
        },
        "Save"
      ), /* @__PURE__ */ React.createElement(
        Button,
        {
          type: "button",
          size: "sm",
          variant: "ghost",
          disabled: renameChecklistMutation.isPending,
          onClick: () => setEditingChecklistId(null)
        },
        "Cancel"
      )) : /* @__PURE__ */ React.createElement("div", { className: "flex min-w-0 items-center gap-1.5" }, /* @__PURE__ */ React.createElement(CheckSquare, { className: "h-4 w-4 shrink-0 text-muted-foreground" }), canEdit ? /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          "data-testid": `button-rename-checklist-${checklist.id}`,
          onClick: () => {
            setEditingChecklistId(checklist.id);
            setEditingChecklistName(checklist.name);
          },
          className: "truncate rounded px-1 py-0.5 text-left text-sm font-semibold hover:bg-muted",
          title: "Click to rename checklist"
        },
        checklist.name
      ) : /* @__PURE__ */ React.createElement("h3", { className: "truncate text-sm font-semibold" }, checklist.name)), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, completed > 0 && /* @__PURE__ */ React.createElement(
        Button,
        {
          type: "button",
          variant: "ghost",
          size: "sm",
          className: "h-7 px-2 text-xs",
          "data-testid": `button-toggle-hide-completed-${checklist.id}`,
          onClick: () => setHideCompletedByChecklist((prev) => ({
            ...prev,
            [checklist.id]: !prev[checklist.id]
          }))
        },
        hideCompleted ? `Show checked items (${completed})` : "Hide checked items"
      ), canEdit && /* @__PURE__ */ React.createElement(
        Button,
        {
          type: "button",
          variant: "ghost",
          size: "sm",
          className: "h-7 px-2 text-xs text-muted-foreground hover:text-destructive",
          "data-testid": `button-delete-checklist-${checklist.id}`,
          onClick: () => setConfirmDeleteChecklist(checklist)
        },
        "Delete"
      ))),
      /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-2.5" }, /* @__PURE__ */ React.createElement(
        "span",
        {
          className: "w-8 shrink-0 text-right text-xs font-medium text-muted-foreground",
          "data-testid": `checklist-progress-text-${checklist.id}`
        },
        percent,
        "%"
      ), /* @__PURE__ */ React.createElement(
        "div",
        {
          role: "progressbar",
          "aria-label": `${checklist.name} progress`,
          "aria-valuenow": percent,
          "aria-valuemin": 0,
          "aria-valuemax": 100,
          "data-testid": `checklist-progress-bar-${checklist.id}`,
          className: "h-2 flex-1 overflow-hidden rounded-full bg-muted"
        },
        /* @__PURE__ */ React.createElement(
          "div",
          {
            className: `h-full rounded-full transition-all duration-200 ${allComplete ? "bg-[#5a7f23]" : "bg-primary"}`,
            style: { width: `${percent}%` }
          }
        )
      )),
      visibleItems.length > 0 && /* @__PURE__ */ React.createElement(DragDropContext, { onDragEnd: handleDragEnd(checklist) }, /* @__PURE__ */ React.createElement(Droppable, { droppableId: `checklist-items-${checklist.id}` }, (dropProvided) => /* @__PURE__ */ React.createElement(
        "div",
        {
          ref: dropProvided.innerRef,
          ...dropProvided.droppableProps,
          className: "space-y-1.5"
        },
        visibleItems.map((item, index) => {
          const assignee = item.assignee_id ? getMemberById(item.assignee_id) : null;
          const overdue = isItemOverdue(item);
          const dueLabel = formatDueBadge(item.due_date);
          const isEditingItem = editingItemId === item.id;
          const itemBusy = updateItemMutation.isPending || deleteItemMutation.isPending || convertItemMutation.isPending;
          return /* @__PURE__ */ React.createElement(
            Draggable,
            {
              key: item.id,
              draggableId: item.id,
              index,
              isDragDisabled: !canEdit || isEditingItem
            },
            (dragProvided, snapshot) => /* @__PURE__ */ React.createElement(
              "div",
              {
                ref: dragProvided.innerRef,
                ...dragProvided.draggableProps,
                "data-testid": `checklist-item-${item.id}`,
                className: `rounded-md border border-transparent px-1.5 py-1.5 transition-colors ${snapshot.isDragging ? "border-border bg-background shadow-sm" : "hover:bg-background/80"}`
              },
              /* @__PURE__ */ React.createElement("div", { className: "flex items-start gap-2" }, canEdit && /* @__PURE__ */ React.createElement(
                "span",
                {
                  ...dragProvided.dragHandleProps,
                  "aria-label": `Reorder ${item.text}`,
                  className: "mt-1 cursor-grab text-muted-foreground/60 hover:text-muted-foreground"
                },
                /* @__PURE__ */ React.createElement(GripVertical, { className: "h-3.5 w-3.5" })
              ), /* @__PURE__ */ React.createElement(
                "button",
                {
                  type: "button",
                  role: "checkbox",
                  "aria-checked": Boolean(item.is_complete),
                  "aria-label": item.is_complete ? `Mark "${item.text}" incomplete` : `Mark "${item.text}" complete`,
                  "data-testid": `checklist-item-checkbox-${item.id}`,
                  disabled: !canEdit || itemBusy,
                  onClick: () => updateItemMutation.mutate({
                    checklistId: checklist.id,
                    itemId: item.id,
                    patch: { is_complete: !item.is_complete }
                  }),
                  className: `mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default ${item.is_complete ? "border-[#5a7f23] bg-[#5a7f23] text-white" : "border-muted-foreground/50 bg-background hover:border-[#5a7f23]"}`
                },
                item.is_complete && /* @__PURE__ */ React.createElement(Check, { className: "h-3 w-3", strokeWidth: 3 })
              ), /* @__PURE__ */ React.createElement("div", { className: "min-w-0 flex-1" }, isEditingItem && canEdit ? /* @__PURE__ */ React.createElement("div", { className: "space-y-2" }, /* @__PURE__ */ React.createElement(
                Input,
                {
                  "aria-label": "Edit checklist item",
                  "data-testid": `input-edit-item-${item.id}`,
                  value: editingItemText,
                  disabled: updateItemMutation.isPending,
                  onChange: (event) => setEditingItemText(event.target.value),
                  onKeyDown: (event) => {
                    if (event.key === "Enter" && editingItemText.trim()) {
                      event.preventDefault();
                      updateItemMutation.mutate({
                        checklistId: checklist.id,
                        itemId: item.id,
                        patch: { text: editingItemText.trim() }
                      });
                    } else if (event.key === "Escape") {
                      setEditingItemId(null);
                    }
                  },
                  className: "h-8 text-sm",
                  autoFocus: true
                }
              ), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, /* @__PURE__ */ React.createElement(
                Button,
                {
                  type: "button",
                  size: "sm",
                  className: "h-7 px-2.5 text-xs",
                  "data-testid": `button-save-item-${item.id}`,
                  disabled: !editingItemText.trim() || updateItemMutation.isPending,
                  onClick: () => updateItemMutation.mutate({
                    checklistId: checklist.id,
                    itemId: item.id,
                    patch: { text: editingItemText.trim() }
                  })
                },
                "Save"
              ), /* @__PURE__ */ React.createElement(
                Button,
                {
                  type: "button",
                  size: "sm",
                  variant: "ghost",
                  className: "h-7 px-2 text-xs",
                  onClick: () => setEditingItemId(null)
                },
                "Cancel"
              ))) : /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-2" }, canEdit ? /* @__PURE__ */ React.createElement(
                "button",
                {
                  type: "button",
                  "data-testid": `checklist-item-text-${item.id}`,
                  onClick: () => {
                    setEditingItemId(item.id);
                    setEditingItemText(item.text);
                  },
                  className: `min-w-0 flex-1 text-left text-sm leading-snug [overflow-wrap:anywhere] ${item.is_complete ? "line-through text-muted-foreground" : ""}`
                },
                item.text
              ) : /* @__PURE__ */ React.createElement(
                "span",
                {
                  "data-testid": `checklist-item-text-${item.id}`,
                  className: `min-w-0 flex-1 text-sm leading-snug [overflow-wrap:anywhere] ${item.is_complete ? "line-through text-muted-foreground" : ""}`
                },
                item.text
              ), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1" }, dueLabel && /* @__PURE__ */ React.createElement(
                "span",
                {
                  "data-testid": `checklist-item-due-badge-${item.id}`,
                  className: `inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${item.is_complete ? "bg-[#5a7f23] text-white" : overdue ? "bg-[#c62828] text-white" : "bg-secondary text-secondary-foreground"}`
                },
                /* @__PURE__ */ React.createElement(Calendar, { className: "h-3 w-3" }),
                dueLabel
              ), item.assignee_id && /* @__PURE__ */ React.createElement(
                "span",
                {
                  "data-testid": `checklist-item-assignee-badge-${item.id}`,
                  title: personName(assignee),
                  className: "inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px]"
                },
                /* @__PURE__ */ React.createElement(Avatar, { className: "h-4 w-4" }, /* @__PURE__ */ React.createElement(AvatarImage, { src: assignee?.avatar_url }), /* @__PURE__ */ React.createElement(AvatarFallback, { className: "text-[9px]" }, personInitials(assignee))),
                /* @__PURE__ */ React.createElement("span", { className: "max-w-[90px] truncate" }, personName(assignee))
              ), canEdit && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(
                Button,
                {
                  type: "button",
                  variant: "ghost",
                  size: "icon",
                  className: "h-6 w-6",
                  "aria-label": `Set due date for ${item.text}`,
                  title: "Set due date",
                  "data-testid": `button-item-due-${item.id}`,
                  disabled: itemBusy,
                  onClick: () => {
                    setAssignPickerItemId(null);
                    if (duePickerItemId === item.id) {
                      setDuePickerItemId(null);
                    } else {
                      setDuePickerItemId(item.id);
                      setDuePickerValue(
                        toDateInputValue(item.due_date)
                      );
                    }
                  }
                },
                /* @__PURE__ */ React.createElement(Calendar, { className: "h-3.5 w-3.5 text-muted-foreground" })
              ), canAssign && /* @__PURE__ */ React.createElement(
                Button,
                {
                  type: "button",
                  variant: "ghost",
                  size: "icon",
                  className: "h-6 w-6",
                  "aria-label": `Assign ${item.text}`,
                  title: "Assign member",
                  "data-testid": `button-item-assign-${item.id}`,
                  disabled: itemBusy,
                  onClick: () => {
                    setDuePickerItemId(null);
                    setAssignPickerItemId(
                      assignPickerItemId === item.id ? null : item.id
                    );
                  }
                },
                /* @__PURE__ */ React.createElement(UserPlus, { className: "h-3.5 w-3.5 text-muted-foreground" })
              ), canCreateCards && /* @__PURE__ */ React.createElement(
                Button,
                {
                  type: "button",
                  variant: "ghost",
                  size: "icon",
                  className: "h-6 w-6",
                  "aria-label": `Convert "${item.text}" to card`,
                  title: "Convert to card",
                  "data-testid": `button-item-convert-${item.id}`,
                  disabled: itemBusy,
                  onClick: () => convertItemMutation.mutate({
                    checklistId: checklist.id,
                    itemId: item.id
                  })
                },
                /* @__PURE__ */ React.createElement(ArrowUpRight, { className: "h-3.5 w-3.5 text-muted-foreground" })
              ), /* @__PURE__ */ React.createElement(
                Button,
                {
                  type: "button",
                  variant: "ghost",
                  size: "icon",
                  className: "h-6 w-6 text-muted-foreground hover:text-destructive",
                  "aria-label": `Delete "${item.text}"`,
                  title: "Delete item",
                  "data-testid": `button-item-delete-${item.id}`,
                  disabled: itemBusy,
                  onClick: () => deleteItemMutation.mutate({
                    checklistId: checklist.id,
                    itemId: item.id
                  })
                },
                /* @__PURE__ */ React.createElement(Trash2, { className: "h-3.5 w-3.5" })
              )))), canEdit && duePickerItemId === item.id && /* @__PURE__ */ React.createElement(
                "div",
                {
                  className: "mt-2 flex flex-wrap items-center gap-2 rounded-md border bg-background p-2",
                  "data-testid": `item-due-picker-${item.id}`
                },
                /* @__PURE__ */ React.createElement(
                  Input,
                  {
                    type: "date",
                    "aria-label": "Item due date",
                    "data-testid": `input-item-due-${item.id}`,
                    value: duePickerValue,
                    onChange: (event) => setDuePickerValue(event.target.value),
                    className: "h-8 w-40 text-xs"
                  }
                ),
                /* @__PURE__ */ React.createElement(
                  Button,
                  {
                    type: "button",
                    size: "sm",
                    className: "h-7 px-2 text-xs",
                    "data-testid": `button-save-item-due-${item.id}`,
                    disabled: updateItemMutation.isPending,
                    onClick: () => updateItemMutation.mutate({
                      checklistId: checklist.id,
                      itemId: item.id,
                      patch: {
                        due_date: duePickerValue || null
                      }
                    })
                  },
                  "Save"
                ),
                item.due_date && /* @__PURE__ */ React.createElement(
                  Button,
                  {
                    type: "button",
                    size: "sm",
                    variant: "ghost",
                    className: "h-7 px-2 text-xs",
                    "data-testid": `button-clear-item-due-${item.id}`,
                    disabled: updateItemMutation.isPending,
                    onClick: () => updateItemMutation.mutate({
                      checklistId: checklist.id,
                      itemId: item.id,
                      patch: { due_date: null }
                    })
                  },
                  "Clear"
                ),
                /* @__PURE__ */ React.createElement(
                  Button,
                  {
                    type: "button",
                    size: "sm",
                    variant: "ghost",
                    className: "h-7 px-2 text-xs",
                    onClick: () => setDuePickerItemId(null)
                  },
                  "Cancel"
                )
              ), canEdit && canAssign && assignPickerItemId === item.id && /* @__PURE__ */ React.createElement(
                "div",
                {
                  className: "mt-2 max-h-40 space-y-1 overflow-y-auto rounded-md border bg-background p-2",
                  "data-testid": `item-assign-picker-${item.id}`
                },
                item.assignee_id && /* @__PURE__ */ React.createElement(
                  Button,
                  {
                    type: "button",
                    variant: "ghost",
                    size: "sm",
                    className: "h-7 w-full justify-start text-xs text-muted-foreground",
                    "data-testid": `button-unassign-item-${item.id}`,
                    disabled: updateItemMutation.isPending,
                    onClick: () => updateItemMutation.mutate({
                      checklistId: checklist.id,
                      itemId: item.id,
                      patch: { assignee_id: null }
                    })
                  },
                  /* @__PURE__ */ React.createElement(X, { className: "mr-1.5 h-3.5 w-3.5" }),
                  "Unassign"
                ),
                !members.length && /* @__PURE__ */ React.createElement("p", { className: "p-1 text-xs text-muted-foreground" }, "No board members available."),
                members.map((member) => {
                  const selected = item.assignee_id === member.identity_id;
                  return /* @__PURE__ */ React.createElement(
                    Button,
                    {
                      key: member.identity_id,
                      type: "button",
                      variant: "ghost",
                      size: "sm",
                      className: "h-7 w-full justify-start text-xs",
                      "aria-pressed": selected,
                      disabled: updateItemMutation.isPending,
                      onClick: () => updateItemMutation.mutate({
                        checklistId: checklist.id,
                        itemId: item.id,
                        patch: {
                          assignee_id: selected ? null : member.identity_id
                        }
                      })
                    },
                    personName(member),
                    selected && /* @__PURE__ */ React.createElement(Check, { className: "ml-auto h-3.5 w-3.5" })
                  );
                })
              )))
            )
          );
        }),
        dropProvided.placeholder
      ))),
      hideCompleted && completed > 0 && visibleItems.length === 0 && /* @__PURE__ */ React.createElement("p", { className: "text-xs text-muted-foreground" }, "Everything in this checklist is complete."),
      canEdit && /* @__PURE__ */ React.createElement("div", null, isComposerOpen ? /* @__PURE__ */ React.createElement(
        "div",
        {
          className: "space-y-2 rounded-md border bg-background p-2.5",
          "data-testid": `add-item-composer-${checklist.id}`
        },
        /* @__PURE__ */ React.createElement(
          Input,
          {
            "aria-label": "New checklist item",
            "data-testid": `input-new-item-${checklist.id}`,
            placeholder: "Add an item",
            value: newItemText,
            disabled: createItemMutation.isPending,
            onChange: (event) => setNewItemText(event.target.value),
            onKeyDown: (event) => {
              if (event.key === "Enter" && newItemText.trim()) {
                event.preventDefault();
                createItemMutation.mutate({
                  checklistId: checklist.id,
                  text: newItemText.trim(),
                  due_date: newItemDueDate || void 0,
                  assignee_id: newItemAssigneeId || void 0
                });
              } else if (event.key === "Escape") {
                setOpenComposerId(null);
              }
            },
            autoFocus: true
          }
        ),
        (newItemAssigneeId || newItemDueDate) && /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-1.5" }, newItemAssigneeId && /* @__PURE__ */ React.createElement("span", { className: "inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs" }, personName(getMemberById(newItemAssigneeId)), /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            "aria-label": "Clear item assignee",
            onClick: () => setNewItemAssigneeId("")
          },
          /* @__PURE__ */ React.createElement(X, { className: "h-3 w-3" })
        )), newItemDueDate && /* @__PURE__ */ React.createElement("span", { className: "inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-xs" }, /* @__PURE__ */ React.createElement(Calendar, { className: "h-3 w-3" }), formatDueBadge(newItemDueDate) || newItemDueDate, /* @__PURE__ */ React.createElement(
          "button",
          {
            type: "button",
            "aria-label": "Clear item due date",
            onClick: () => setNewItemDueDate("")
          },
          /* @__PURE__ */ React.createElement(X, { className: "h-3 w-3" })
        ))),
        /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, /* @__PURE__ */ React.createElement(
          Button,
          {
            type: "button",
            size: "sm",
            "data-testid": `button-submit-new-item-${checklist.id}`,
            disabled: !newItemText.trim() || createItemMutation.isPending,
            onClick: () => createItemMutation.mutate({
              checklistId: checklist.id,
              text: newItemText.trim(),
              due_date: newItemDueDate || void 0,
              assignee_id: newItemAssigneeId || void 0
            })
          },
          createItemMutation.isPending ? "Adding\u2026" : "Add"
        ), /* @__PURE__ */ React.createElement(
          Button,
          {
            type: "button",
            size: "sm",
            variant: "ghost",
            disabled: createItemMutation.isPending,
            onClick: () => {
              setOpenComposerId(null);
              setNewItemText("");
              setNewItemDueDate("");
              setNewItemAssigneeId("");
              setShowNewItemAssignPicker(false);
              setShowNewItemDuePicker(false);
            }
          },
          "Cancel"
        )), /* @__PURE__ */ React.createElement("div", { className: "flex items-center gap-1.5" }, canAssign && /* @__PURE__ */ React.createElement(
          Button,
          {
            type: "button",
            size: "sm",
            variant: "ghost",
            className: "h-7 px-2 text-xs",
            "data-testid": `button-new-item-assign-${checklist.id}`,
            "aria-expanded": showNewItemAssignPicker,
            onClick: () => {
              setShowNewItemDuePicker(false);
              setShowNewItemAssignPicker((v) => !v);
            }
          },
          /* @__PURE__ */ React.createElement(UserPlus, { className: "mr-1 h-3.5 w-3.5" }),
          "Assign"
        ), /* @__PURE__ */ React.createElement(
          Button,
          {
            type: "button",
            size: "sm",
            variant: "ghost",
            className: "h-7 px-2 text-xs",
            "data-testid": `button-new-item-due-${checklist.id}`,
            "aria-expanded": showNewItemDuePicker,
            onClick: () => {
              setShowNewItemAssignPicker(false);
              setShowNewItemDuePicker((v) => !v);
            }
          },
          /* @__PURE__ */ React.createElement(Calendar, { className: "mr-1 h-3.5 w-3.5" }),
          "Due date"
        ))),
        canAssign && showNewItemAssignPicker && /* @__PURE__ */ React.createElement(
          "div",
          {
            className: "max-h-36 space-y-1 overflow-y-auto rounded-md border p-1.5",
            "data-testid": `new-item-assign-picker-${checklist.id}`
          },
          !members.length && /* @__PURE__ */ React.createElement("p", { className: "p-1 text-xs text-muted-foreground" }, "No board members available."),
          members.map((member) => {
            const selected = newItemAssigneeId === member.identity_id;
            return /* @__PURE__ */ React.createElement(
              Button,
              {
                key: member.identity_id,
                type: "button",
                variant: "ghost",
                size: "sm",
                className: "h-7 w-full justify-start text-xs",
                "aria-pressed": selected,
                onClick: () => {
                  setNewItemAssigneeId(selected ? "" : member.identity_id);
                  setShowNewItemAssignPicker(false);
                }
              },
              personName(member),
              selected && /* @__PURE__ */ React.createElement(Check, { className: "ml-auto h-3.5 w-3.5" })
            );
          })
        ),
        showNewItemDuePicker && /* @__PURE__ */ React.createElement(
          "div",
          {
            className: "flex items-center gap-2 rounded-md border p-2",
            "data-testid": `new-item-due-picker-${checklist.id}`
          },
          /* @__PURE__ */ React.createElement(
            Input,
            {
              type: "date",
              "aria-label": "New item due date",
              "data-testid": `input-new-item-due-${checklist.id}`,
              value: newItemDueDate,
              onChange: (event) => setNewItemDueDate(event.target.value),
              className: "h-8 w-44 text-xs"
            }
          ),
          newItemDueDate && /* @__PURE__ */ React.createElement(
            Button,
            {
              type: "button",
              size: "sm",
              variant: "ghost",
              className: "h-7 px-2 text-xs",
              onClick: () => setNewItemDueDate("")
            },
            "Clear"
          )
        )
      ) : /* @__PURE__ */ React.createElement(
        Button,
        {
          type: "button",
          variant: "outline",
          size: "sm",
          "data-testid": `button-open-add-item-${checklist.id}`,
          onClick: () => {
            setOpenComposerId(checklist.id);
            setNewItemText("");
            setNewItemDueDate("");
            setNewItemAssigneeId("");
            setShowNewItemAssignPicker(false);
            setShowNewItemDuePicker(false);
          }
        },
        "Add an item"
      ))
    );
  }), /* @__PURE__ */ React.createElement(
    AlertDialog,
    {
      open: Boolean(confirmDeleteChecklist),
      onOpenChange: (nextOpen) => {
        if (!nextOpen && !deleteChecklistMutation.isPending) {
          setConfirmDeleteChecklist(null);
        }
      }
    },
    /* @__PURE__ */ React.createElement(AlertDialogContent, { "data-testid": "checklist-delete-confirmation" }, /* @__PURE__ */ React.createElement(AlertDialogHeader, null, /* @__PURE__ */ React.createElement(AlertDialogTitle, null, "Delete checklist?"), /* @__PURE__ */ React.createElement(AlertDialogDescription, null, "Delete \u201C", confirmDeleteChecklist?.name, "\u201D? All items in this checklist will be permanently removed.")), /* @__PURE__ */ React.createElement(AlertDialogFooter, null, /* @__PURE__ */ React.createElement(
      AlertDialogCancel,
      {
        disabled: deleteChecklistMutation.isPending,
        "data-testid": "button-cancel-delete-checklist"
      },
      "Cancel"
    ), /* @__PURE__ */ React.createElement(
      AlertDialogAction,
      {
        disabled: deleteChecklistMutation.isPending,
        "data-testid": "button-confirm-delete-checklist",
        className: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        onClick: (event) => {
          event.preventDefault();
          if (confirmDeleteChecklist?.id) {
            deleteChecklistMutation.mutate(confirmDeleteChecklist.id);
          }
        }
      },
      deleteChecklistMutation.isPending ? "Deleting\u2026" : "Delete"
    )))
  ));
}

// client/src/components/ui/badge.jsx
import * as React7 from "react";
import { cva as cva3 } from "class-variance-authority";
var badgeVariants = cva3(
  "inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground shadow hover:bg-primary/80",
        secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive: "border-transparent bg-destructive text-destructive-foreground shadow hover:bg-destructive/80",
        warning: "border-transparent bg-warning text-warning-foreground shadow hover:bg-warning/80",
        outline: "text-foreground"
      }
    },
    defaultVariants: {
      variant: "default"
    }
  }
);
function Badge({
  className,
  variant,
  ...props
}) {
  return /* @__PURE__ */ React7.createElement("div", { className: cn(badgeVariants({ variant }), className), ...props });
}

// fixture:@/components/ui/dialog
var Dialog = ({ open, children }) => open ? /* @__PURE__ */ React.createElement("div", null, children) : null;
var DialogContent = ({ children, ...props }) => /* @__PURE__ */ React.createElement("div", { ...props }, children);
var DialogHeader = ({ children, ...props }) => /* @__PURE__ */ React.createElement("header", { ...props }, children);
var DialogTitle = ({ children, ...props }) => /* @__PURE__ */ React.createElement("h1", { ...props }, children);
var DialogDescription = ({ children, ...props }) => /* @__PURE__ */ React.createElement("p", { ...props }, children);
var DialogFooter = ({ children, ...props }) => /* @__PURE__ */ React.createElement("footer", { ...props }, children);

// fixture:@/components/ui/select
var Select = ({ value, disabled, onValueChange, children }) => /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("select", { "aria-label": "fixture-select", value, disabled, onChange: (e) => onValueChange(e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "list-a" }, "Planning"), /* @__PURE__ */ React.createElement("option", { value: "list-b" }, "Doing"), /* @__PURE__ */ React.createElement("option", { value: "none" }, "none"), /* @__PURE__ */ React.createElement("option", { value: "high" }, "high")), children);
var SelectTrigger = ({ children, ...props }) => /* @__PURE__ */ React.createElement("div", { ...props }, children);
var SelectValue = () => null;
var SelectContent = () => null;
var SelectItem = () => null;

// client/src/components/ui/textarea.jsx
import * as React8 from "react";
var Textarea = React8.forwardRef(({ className, ...props }, ref) => {
  return /* @__PURE__ */ React8.createElement(
    "textarea",
    {
      className: cn(
        "flex min-h-[60px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        className
      ),
      ref,
      ...props
    }
  );
});
Textarea.displayName = "Textarea";

// client/src/components/projects/ActivityComposer.jsx
import { useCallback, useEffect as useEffect3, useRef as useRef2, useState as useState3 } from "react";
import { useQueryClient as useQueryClient4 } from "@tanstack/react-query";
import { Check as Check2, CornerDownRight, Loader2, Send, X as X3 } from "lucide-react";

// client/src/components/projects/DiscussionEditor.jsx
import { createContext, useContext, useEffect as useEffect2, useId, useMemo, useRef, useState as useState2 } from "react";
import { EditorContent, Node, NodeViewWrapper, ReactNodeViewRenderer, mergeAttributes, useEditor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { StarterKit } from "@tiptap/starter-kit";
import { Link } from "@tiptap/extension-link";
import { Underline } from "@tiptap/extension-underline";
import { AtSign, Bold, ChevronDown, ImagePlus, Italic, Link2, List, ListOrdered, Plus as Plus2, Quote, Search, Smile, Strikethrough, Underline as UnderlineIcon, X as X2 } from "lucide-react";

// client/src/components/projects/boardMentionHelpers.mjs
function mentionLabel(member) {
  return [member?.first_name, member?.last_name].filter(Boolean).join(" ").trim() || member?.email || "";
}
function boardMentionOptions(members = []) {
  const seen = /* @__PURE__ */ new Set();
  return members.flatMap((member) => {
    const label = mentionLabel(member);
    if (!member.identity_id || !label || seen.has(member.identity_id)) return [];
    seen.add(member.identity_id);
    return [{ id: member.identity_id, label, email: member.email || "" }];
  });
}
var mentionCollator = new Intl.Collator(void 0, { sensitivity: "base", numeric: true });
function taskMentionOptions(members = [], assignees = []) {
  const assigned = new Set(assignees.map((item) => String(item?.identity_id ?? item)).filter(Boolean));
  return boardMentionOptions(members).filter((option) => assigned.has(String(option.id))).sort((a, b) => mentionCollator.compare(a.label, b.label) || mentionCollator.compare(a.email, b.email));
}

// client/src/components/projects/discussionFormat.mjs
var DISCUSSION_EMOJIS = ["\u{1F44D}", "\u2764\uFE0F", "\u{1F602}", "\u{1F62E}", "\u{1F622}", "\u{1F60A}"];
function safeDiscussionUrl(value = "") {
  const url = String(value).trim();
  if (!url || url.length > 2048 || /[\s\u0000-\u001f\u007f]/u.test(url)) return null;
  try {
    const parsed = new URL(url);
    if (!["https:", "http:", "mailto:"].includes(parsed.protocol)) return null;
    if (parsed.protocol === "mailto:") return parsed.pathname ? url : null;
    return parsed.hostname && !parsed.username && !parsed.password ? url : null;
  } catch {
    return null;
  }
}
function mergeDiscussionDetails(oldData, incoming) {
  if (oldData && Number.isFinite(Number(oldData.discussionVersion)) && Number.isFinite(Number(incoming?.discussionVersion)) && Number(incoming.discussionVersion) < Number(oldData.discussionVersion)) {
    return { ...incoming, comments: oldData.comments, discussionVersion: oldData.discussionVersion };
  }
  return incoming;
}
function discussionText(doc) {
  if (!doc) return "";
  if (typeof doc === "string") return doc;
  const walk = (node) => {
    if (!node) return "";
    if (node.type === "text") return node.text || "";
    if (node.type === "mention") return `@${node.attrs?.label || ""}`;
    if (node.type === "hardBreak") return "\n";
    if (node.type === "commentImage") return "";
    const content = (node.content || []).map(walk).join("");
    return ["paragraph", "heading", "listItem", "blockquote"].includes(node.type) ? `${content}
` : content;
  };
  return walk(doc).replace(/\n+$/, "");
}
function legacyDiscussionDoc(comment = {}) {
  const collectImages = (node, ids = []) => {
    if (node?.type === "commentImage" && node.attrs?.attachmentId) ids.push(String(node.attrs.attachmentId));
    (node?.content || []).forEach((child) => collectImages(child, ids));
    return ids;
  };
  const textNodes = (line, mentions2) => {
    const nodes = [];
    let cursor = 0;
    while (cursor < line.length) {
      const found = mentions2.flatMap((mention) => {
        const token = `@${mention.label}`;
        const index = line.indexOf(token, cursor);
        return index >= 0 && (index === 0 || /\s/.test(line[index - 1])) ? [{ mention, token, index }] : [];
      }).sort((a, b) => a.index - b.index || b.token.length - a.token.length)[0];
      if (!found) {
        if (cursor < line.length) nodes.push({ type: "text", text: line.slice(cursor) });
        break;
      }
      if (found.index > cursor) nodes.push({ type: "text", text: line.slice(cursor, found.index) });
      nodes.push({ type: "mention", attrs: { id: found.mention.id, label: found.mention.label } });
      cursor = found.index + found.token.length;
    }
    return nodes;
  };
  const rich = comment.rich_content?.version === 1 ? structuredClone(comment.rich_content.doc) : null;
  const mentions = !rich ? (comment.mentions || []).filter((mention) => mention?.id && mention?.label) : [];
  const doc = rich || {
    type: "doc",
    content: (comment.content || "").split(/\r?\n/).map((line) => ({
      type: "paragraph",
      content: textNodes(line, mentions)
    }))
  };
  const attachmentIds = (comment.images || []).flatMap((item) => item?.attachment?.id ? [String(item.attachment.id)] : []);
  const represented = new Set(collectImages(doc));
  const missing = attachmentIds.filter((id) => !represented.has(id));
  if (missing.length) {
    if (!doc.content?.length) doc.content = [{ type: "paragraph", content: [] }];
    let paragraph = [...doc.content].reverse().find((node) => node.type === "paragraph");
    if (!paragraph) {
      paragraph = { type: "paragraph", content: [] };
      doc.content.push(paragraph);
    }
    paragraph.content = [...paragraph.content || [], ...missing.map((attachmentId) => ({
      type: "commentImage",
      attrs: { attachmentId }
    }))];
  }
  return doc;
}
function groupDiscussion(comments = []) {
  const byId = new Map(comments.map((comment) => [String(comment.id), { ...comment, replies: [] }]));
  const roots = [];
  for (const comment of comments) {
    const node = byId.get(String(comment.id));
    const parent = comment.parent_comment_id == null ? null : byId.get(String(comment.parent_comment_id));
    if (parent) parent.replies.push(node);
    else roots.push(node);
  }
  return roots;
}

// client/src/components/projects/DiscussionEditor.jsx
var ImageViewContext = createContext({ resolveImageUrl: null, onRemoveImage: null, disabled: false });
function InlineCommentImageView({ node, deleteNode }) {
  const { resolveImageUrl, onRemoveImage, disabled } = useContext(ImageViewContext);
  const attachmentId = node.attrs?.attachmentId || "";
  const resolved = resolveImageUrl?.(attachmentId) || null;
  if (!resolved?.url) {
    return /* @__PURE__ */ React.createElement(NodeViewWrapper, { as: "span", className: "discussion-image-token", "data-comment-attachment": attachmentId }, "Attached image", !disabled && onRemoveImage && /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        className: "ml-1 inline-flex items-center hover:text-foreground",
        "aria-label": `Remove image ${attachmentId}`,
        onMouseDown: (e) => e.preventDefault(),
        onClick: () => {
          onRemoveImage(attachmentId);
          deleteNode();
        }
      },
      /* @__PURE__ */ React.createElement(X2, { className: "h-3 w-3" })
    ));
  }
  return /* @__PURE__ */ React.createElement(NodeViewWrapper, { as: "span", className: "discussion-inline-image", "data-comment-attachment": attachmentId }, /* @__PURE__ */ React.createElement("img", { src: resolved.url, alt: resolved.alt || "Inline image", className: "max-h-64 max-w-full rounded border object-contain" }), resolved.stage && resolved.stage !== "Attached" && /* @__PURE__ */ React.createElement("span", { className: "discussion-inline-image-stage" }, resolved.stage), !disabled && /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      className: "discussion-inline-image-remove",
      "aria-label": `Remove image ${resolved.alt || attachmentId}`,
      onMouseDown: (e) => e.preventDefault(),
      onClick: () => {
        onRemoveImage?.(attachmentId);
        deleteNode();
      }
    },
    /* @__PURE__ */ React.createElement(X2, { className: "h-3 w-3" })
  ));
}
var Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes() {
    return { id: { default: null }, label: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "span[data-discussion-mention]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-discussion-mention": "", class: "discussion-mention" }), `@${HTMLAttributes.label}`];
  }
});
var CommentImage = Node.create({
  name: "commentImage",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { attachmentId: { default: null } };
  },
  parseHTML() {
    return [{ tag: "img[data-comment-attachment]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, {
      "data-comment-attachment": HTMLAttributes.attachmentId || "",
      class: "discussion-image-token"
    }), "Attached image"];
  },
  addNodeView() {
    return ReactNodeViewRenderer(InlineCommentImageView);
  }
});
var safeLink = Link.configure({
  openOnClick: false,
  autolink: true,
  HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" },
  isAllowedUri: (url) => Boolean(safeDiscussionUrl(url))
});
var emptyDoc = { type: "doc", content: [{ type: "paragraph" }] };
var types = [
  { name: "Link", description: "Connect readers to related content", icon: Link2 },
  { name: "Image", description: "Add an attachment-backed image", icon: ImagePlus },
  { name: "Mention", description: "Notify a board member", icon: AtSign },
  { name: "Emoji", description: "Insert an emoji in your message", icon: Smile },
  { name: "Quote", description: "Insert a quote or citation", icon: Quote }
];
var formatOptions = [
  { command: "bold", label: "Bold", icon: Bold, shortcut: "Ctrl B" },
  { command: "italic", label: "Italic", icon: Italic, shortcut: "Ctrl I" },
  { command: "underline", label: "Underline", icon: UnderlineIcon, shortcut: "Ctrl U" },
  { command: "strike", label: "Strikethrough", icon: Strikethrough, shortcut: "" }
];
function DiscussionEditor({
  initialDoc,
  initialText = "",
  members = [],
  mentionOptions,
  disabled = false,
  onChange,
  onPasteImages,
  onChooseImage,
  editorRef,
  placeholder = "Write a comment\u2026",
  ariaLabel = "Write a comment",
  testId = "input-new-comment",
  toolbarLabel = "Comment formatting",
  insertMenuLabel = "Insert into comment",
  resolveImageUrl,
  onRemoveImage,
  proseClassName = ""
}) {
  const [menu, setMenu] = useState2(false);
  const [formatMenu, setFormatMenu] = useState2(false);
  const [listMenu, setListMenu] = useState2(false);
  const [query, setQuery] = useState2("");
  const [insertPanel, setInsertPanel] = useState2("");
  const [linkValue, setLinkValue] = useState2("");
  const [linkError, setLinkError] = useState2("");
  const [mentionQuery, setMentionQuery] = useState2("");
  const [mentionTrigger, setMentionTrigger] = useState2(null);
  const [mentionActive, setMentionActive] = useState2(0);
  const fileRef = useRef(null);
  const savedSelection = useRef(null);
  const editorKeyHandler = useRef(null);
  const linkRange = useRef(null);
  const formatTrigger = useRef(null);
  const listTrigger = useRef(null);
  const menuId = useId();
  const memberOptions = useMemo(() => mentionOptions || boardMentionOptions(members), [mentionOptions, members]);
  const updateMentionTrigger = (current) => {
    const selection = current.state.selection;
    if (!selection.empty) {
      setMentionTrigger(null);
      return;
    }
    const $from = selection.$from;
    const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\n");
    const match = before.match(/(?:^|\s)@([^@\n\r]*)$/);
    if (!match) {
      setMentionTrigger(null);
      return;
    }
    setMentionTrigger({
      from: selection.from - match[1].length - 1,
      to: selection.from,
      query: match[1]
    });
    setMentionActive(0);
  };
  const captureSelection = (state) => {
    if (!state) return;
    savedSelection.current = {
      from: state.selection.from,
      to: state.selection.to,
      anchor: state.selection.anchor,
      head: state.selection.head,
      storedMarks: state.storedMarks?.map((mark) => mark.toJSON()) ?? null
    };
  };
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ code: false, codeBlock: false, horizontalRule: false, link: false, underline: false }),
      Underline,
      safeLink,
      Mention,
      CommentImage
    ],
    content: initialDoc || (initialText ? { type: "doc", content: initialText.split("\n").map((text) => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] })) } : emptyDoc),
    editable: !disabled,
    editorProps: {
      attributes: {
        "aria-label": ariaLabel,
        "data-testid": testId,
        "data-placeholder": placeholder,
        class: `discussion-prose${proseClassName ? ` ${proseClassName}` : ""}`
      },
      handlePaste: (_view, event) => onPasteImages?.(event) || false,
      // Mention selection must run before StarterKit's Enter/arrow keymaps.
      // A bubbling React handler is too late: Enter has already split the block.
      handleKeyDown: (view, event) => editorKeyHandler.current?.(view, event) || false,
      handleDOMEvents: { blur: (view) => {
        captureSelection(view.state);
        return false;
      } }
    },
    onUpdate: ({ editor: current }) => {
      onChange?.(current.getJSON(), current.getText());
      updateMentionTrigger(current);
    },
    onSelectionUpdate: ({ editor: current }) => {
      if (current.isFocused) captureSelection(current.state);
      updateMentionTrigger(current);
    }
  });
  useEffect2(() => {
    if (editor && editorRef && typeof editorRef === "object") editorRef.current = editor;
  }, [editor, editorRef]);
  useEffect2(() => {
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);
  useEffect2(() => {
    if (!disabled) return;
    setMenu(false);
    setFormatMenu(false);
    setListMenu(false);
    setInsertPanel("");
    setMentionTrigger(null);
  }, [disabled]);
  const mentionMatches = mentionTrigger ? memberOptions.filter((member) => `${member.label} ${member.email}`.toLocaleLowerCase().includes(mentionTrigger.query.toLocaleLowerCase())) : [];
  useEffect2(() => {
    const dom = editor?.view.dom;
    if (!dom) return;
    if (mentionTrigger) {
      dom.setAttribute("aria-autocomplete", "list");
      dom.setAttribute("aria-haspopup", "listbox");
      dom.setAttribute("aria-controls", `${menuId}-typed-mentions`);
      dom.setAttribute("aria-expanded", "true");
      if (mentionMatches.length) dom.setAttribute("aria-activedescendant", `${menuId}-typed-${mentionActive}`);
      else dom.removeAttribute("aria-activedescendant");
    } else {
      dom.removeAttribute("aria-autocomplete");
      dom.removeAttribute("aria-haspopup");
      dom.removeAttribute("aria-controls");
      dom.removeAttribute("aria-expanded");
      dom.removeAttribute("aria-activedescendant");
    }
  }, [editor, mentionTrigger, mentionMatches.length, mentionActive, menuId]);
  useEffect2(() => {
    if (!mentionTrigger || !mentionMatches.length) return;
    document.getElementById(`${menuId}-typed-${mentionActive}`)?.scrollIntoView?.({ block: "nearest" });
  }, [mentionTrigger, mentionMatches.length, mentionActive, menuId]);
  const stashSelection = () => {
    if (editor) captureSelection(editor.state);
  };
  const restore = () => {
    if (!editor || !savedSelection.current) return;
    const saved = savedSelection.current;
    const docSize = editor.state.doc.content.size;
    const anchor = Math.max(1, Math.min(saved.anchor, docSize));
    const head = Math.max(1, Math.min(saved.head, docSize));
    const tr = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, anchor, head)).setStoredMarks(saved.storedMarks?.map((mark) => editor.schema.marks[mark.type].create(mark.attrs)) || null);
    editor.view.dispatch(tr);
    editor.view.focus();
  };
  const openPanel = (name) => {
    stashSelection();
    if (name === "Link" && editor) {
      const selection = editor.state.selection;
      let existing = null;
      editor.state.doc.descendants((node, pos) => {
        if (!node.isText) return;
        const mark = node.marks.find((item) => item.type.name === "link");
        if (!mark) return;
        const end = pos + node.nodeSize;
        const overlaps = selection.empty ? selection.from >= pos && selection.from <= end : end > selection.from && pos < selection.to;
        if (overlaps) existing = { from: pos, to: end, href: mark.attrs.href };
      });
      linkRange.current = existing;
      setLinkValue(existing?.href || editor.getAttributes("link").href || "");
    } else {
      linkRange.current = null;
    }
    setMenu(false);
    setInsertPanel(name);
    setFormatMenu(false);
    setListMenu(false);
    setQuery("");
    setLinkError("");
    if (name !== "Link") setLinkValue("");
  };
  const insert = (name) => {
    setMenu(false);
    setInsertPanel("");
    if (name === "Link") {
      openPanel("Link");
      return;
    }
    if (name === "Image") {
      fileRef.current?.click();
      return;
    }
    if (name === "Mention") {
      openPanel("Mention");
      return;
    }
    if (name === "Emoji") {
      openPanel("Emoji");
      return;
    }
    if (name === "Quote") {
      restore();
      editor?.chain().focus().toggleBlockquote().run();
    }
  };
  const applyLink = () => {
    const href = safeDiscussionUrl(linkValue);
    if (!href) {
      setLinkError("Use a safe https://, http:// or mailto: link.");
      return;
    }
    const existingRange = linkRange.current;
    if (existingRange) {
      editor?.chain().focus().setTextSelection({ from: existingRange.from, to: existingRange.to }).setLink({ href }).run();
    } else if (savedSelection.current && savedSelection.current.from !== savedSelection.current.to) {
      restore();
      editor?.chain().focus().setLink({ href }).run();
    } else {
      restore();
      editor.chain().focus().insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
    }
    linkRange.current = null;
    setInsertPanel("");
  };
  const runFormat = (command, returnFocus = false) => {
    restore();
    const chain = editor?.chain().focus();
    if (!chain) return;
    if (command === "bold") chain.toggleBold().run();
    if (command === "italic") chain.toggleItalic().run();
    if (command === "underline") chain.toggleUnderline().run();
    if (command === "strike") chain.toggleStrike().run();
    setFormatMenu(false);
    if (returnFocus) formatTrigger.current?.focus();
  };
  const runList = (kind, returnFocus = false) => {
    restore();
    const chain = editor?.chain().focus();
    if (kind === "bullet") chain?.toggleBulletList().run();
    if (kind === "ordered") chain?.toggleOrderedList().run();
    setListMenu(false);
    if (returnFocus) listTrigger.current?.focus();
  };
  const closeMenuOnEscape = (event, close, trigger) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(false);
      trigger.current?.focus();
    }
  };
  const chooseMention = (member, range = mentionTrigger) => {
    if (!editor || !range) return;
    editor.chain().focus().deleteRange({ from: range.from, to: range.to }).insertContent({ type: "mention", attrs: { id: member.id, label: member.label } }).insertContent(" ").run();
    setMentionTrigger(null);
    setInsertPanel("");
  };
  const onComposerKeyDown = (event) => {
    if (disabled) return;
    if (event.key === "Escape") {
      if (insertPanel || menu || formatMenu || listMenu || mentionTrigger) event.stopPropagation();
      if (insertPanel) {
        event.preventDefault();
        setInsertPanel("");
        return;
      }
      if (menu) {
        event.preventDefault();
        setMenu(false);
        return;
      }
      if (formatMenu) {
        event.preventDefault();
        setFormatMenu(false);
        formatTrigger.current?.focus();
        return;
      }
      if (listMenu) {
        event.preventDefault();
        setListMenu(false);
        listTrigger.current?.focus();
        return;
      }
      if (mentionTrigger) {
        event.preventDefault();
        event.stopPropagation();
        setMentionTrigger(null);
        return;
      }
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openPanel("Link");
      return;
    }
  };
  editorKeyHandler.current = (_view, event) => {
    if (!mentionTrigger || !mentionMatches.length) return false;
    if (event.key === "ArrowDown") {
      setMentionActive((index) => (index + 1) % mentionMatches.length);
      return true;
    }
    if (event.key === "ArrowUp") {
      setMentionActive((index) => (index - 1 + mentionMatches.length) % mentionMatches.length);
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      chooseMention(mentionMatches[mentionActive] || mentionMatches[0]);
      return true;
    }
    return false;
  };
  const filtered = types.filter((item) => `${item.name} ${item.description}`.toLowerCase().includes(query.toLowerCase()));
  const matches = memberOptions.filter((member) => `${member.label} ${member.email}`.toLowerCase().includes(mentionQuery.toLowerCase()));
  const imageViewValue = useMemo(() => ({ resolveImageUrl, onRemoveImage, disabled }), [resolveImageUrl, onRemoveImage, disabled]);
  return /* @__PURE__ */ React.createElement(ImageViewContext.Provider, { value: imageViewValue }, /* @__PURE__ */ React.createElement(
    "div",
    {
      className: "discussion-editor",
      "data-discussion-popup-open": Boolean(menu || formatMenu || listMenu || insertPanel || mentionTrigger),
      onKeyDown: onComposerKeyDown
    },
    /* @__PURE__ */ React.createElement("div", { className: "discussion-toolbar", "aria-label": toolbarLabel, onFocusCapture: stashSelection }, /* @__PURE__ */ React.createElement("label", { className: "sr-only", htmlFor: `${menuId}-style` }, "Text style"), /* @__PURE__ */ React.createElement(
      "select",
      {
        id: `${menuId}-style`,
        "aria-label": "Text style",
        disabled,
        value: editor?.isActive("heading") ? String(editor.getAttributes("heading").level) : "paragraph",
        onMouseDown: stashSelection,
        onChange: (event) => {
          restore();
          if (event.target.value === "paragraph") editor?.chain().focus().setParagraph().run();
          else editor?.chain().focus().toggleHeading({ level: Number(event.target.value) }).run();
        }
      },
      /* @__PURE__ */ React.createElement("option", { value: "paragraph" }, "Text"),
      /* @__PURE__ */ React.createElement("option", { value: "1" }, "Heading 1"),
      /* @__PURE__ */ React.createElement("option", { value: "2" }, "Heading 2"),
      /* @__PURE__ */ React.createElement("option", { value: "3" }, "Heading 3")
    ), /* @__PURE__ */ React.createElement("span", { className: "discussion-divider" }), /* @__PURE__ */ React.createElement("div", { className: "relative" }, /* @__PURE__ */ React.createElement(
      Button,
      {
        ref: formatTrigger,
        type: "button",
        size: "sm",
        variant: "ghost",
        disabled,
        "aria-label": "Formatting options",
        "aria-haspopup": "menu",
        "aria-expanded": formatMenu,
        className: "h-7 gap-1 px-2 text-xs",
        onMouseDown: (event) => {
          event.preventDefault();
          stashSelection();
        },
        onClick: () => {
          setFormatMenu((value) => !value);
          setListMenu(false);
        }
      },
      "Format ",
      /* @__PURE__ */ React.createElement(ChevronDown, { className: "h-3 w-3" })
    ), formatMenu && /* @__PURE__ */ React.createElement(
      "div",
      {
        role: "menu",
        "aria-label": "Formatting options",
        className: "discussion-toolbar-menu",
        onKeyDown: (event) => closeMenuOnEscape(event, setFormatMenu, formatTrigger)
      },
      formatOptions.map(({ command, label, icon: Icon, shortcut }, index) => /* @__PURE__ */ React.createElement(
        "button",
        {
          type: "button",
          autoFocus: index === 0,
          role: "menuitemcheckbox",
          "aria-checked": Boolean(editor?.isActive(command)),
          key: command,
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => runFormat(command, true)
        },
        /* @__PURE__ */ React.createElement(Icon, { className: "h-3.5 w-3.5" }),
        label,
        /* @__PURE__ */ React.createElement("kbd", null, shortcut)
      ))
    )), /* @__PURE__ */ React.createElement("span", { className: "discussion-divider" }), /* @__PURE__ */ React.createElement("div", { className: "relative" }, /* @__PURE__ */ React.createElement(
      Button,
      {
        ref: listTrigger,
        type: "button",
        size: "sm",
        variant: "ghost",
        disabled,
        "aria-label": "List options",
        "aria-haspopup": "menu",
        "aria-expanded": listMenu,
        className: "h-7 gap-1 px-2 text-xs",
        onMouseDown: (event) => {
          event.preventDefault();
          stashSelection();
        },
        onClick: () => {
          setListMenu((value) => !value);
          setFormatMenu(false);
        }
      },
      "Lists ",
      /* @__PURE__ */ React.createElement(ChevronDown, { className: "h-3 w-3" })
    ), listMenu && /* @__PURE__ */ React.createElement(
      "div",
      {
        role: "menu",
        "aria-label": "List options",
        className: "discussion-toolbar-menu",
        onKeyDown: (event) => closeMenuOnEscape(event, setListMenu, listTrigger)
      },
      /* @__PURE__ */ React.createElement("button", { type: "button", autoFocus: true, role: "menuitemcheckbox", "aria-checked": Boolean(editor?.isActive("bulletList")), onMouseDown: (event) => event.preventDefault(), onClick: () => runList("bullet", true) }, /* @__PURE__ */ React.createElement(List, { className: "h-4 w-4" }), "Bulleted list"),
      /* @__PURE__ */ React.createElement("button", { type: "button", role: "menuitemcheckbox", "aria-checked": Boolean(editor?.isActive("orderedList")), onMouseDown: (event) => event.preventDefault(), onClick: () => runList("ordered", true) }, /* @__PURE__ */ React.createElement(ListOrdered, { className: "h-4 w-4" }), "Numbered list")
    )), editor?.isActive("link") && /* @__PURE__ */ React.createElement(ToolbarButton, { label: "Remove link", disabled, onMouseDown: stashSelection, onClick: () => {
      restore();
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } }, /* @__PURE__ */ React.createElement(Link2, null)), /* @__PURE__ */ React.createElement("div", { className: "relative ml-auto" }, /* @__PURE__ */ React.createElement(Button, { type: "button", size: "sm", variant: "ghost", disabled, "aria-expanded": menu, "aria-haspopup": "dialog", "aria-controls": menuId, onMouseDown: (event) => {
      event.preventDefault();
      stashSelection();
    }, onClick: () => {
      setMenu((value) => !value);
      setInsertPanel("");
      setFormatMenu(false);
      setListMenu(false);
    }, className: "h-8 gap-1.5" }, /* @__PURE__ */ React.createElement(Plus2, { className: "h-4 w-4" }), "Insert", /* @__PURE__ */ React.createElement(ChevronDown, { className: "h-3 w-3" })), menu && /* @__PURE__ */ React.createElement("div", { id: menuId, className: "discussion-insert-menu", role: "dialog", "aria-label": insertMenuLabel }, /* @__PURE__ */ React.createElement("div", { className: "relative" }, /* @__PURE__ */ React.createElement(Search, { className: "absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" }), /* @__PURE__ */ React.createElement("input", { autoFocus: true, "aria-label": "Search insert options", value: query, onChange: (event) => setQuery(event.target.value), placeholder: "Search", onKeyDown: (event) => {
      if (event.key === "Escape") setMenu(false);
      if (event.key === "Enter" && filtered[0]) insert(filtered[0].name);
    } })), filtered.map(({ name, description, icon: Icon }) => /* @__PURE__ */ React.createElement("button", { type: "button", key: name, onMouseDown: (event) => event.preventDefault(), onClick: () => insert(name), className: "discussion-insert-option" }, /* @__PURE__ */ React.createElement("span", { className: "discussion-insert-icon" }, /* @__PURE__ */ React.createElement(Icon, null)), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("strong", null, name), /* @__PURE__ */ React.createElement("small", null, description)))), !filtered.length && /* @__PURE__ */ React.createElement("p", { role: "status", className: "p-4 text-sm text-muted-foreground" }, "No matching insert options."))), /* @__PURE__ */ React.createElement("input", { ref: fileRef, type: "file", disabled, accept: "image/png,image/jpeg,image/gif,image/webp", className: "sr-only", "aria-label": "Choose image", onChange: (event) => {
      const file = event.target.files?.[0];
      if (file) onChooseImage?.(file);
      event.target.value = "";
    } })),
    insertPanel && /* @__PURE__ */ React.createElement("div", { className: "discussion-panel" }, insertPanel === "Link" && /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2" }, /* @__PURE__ */ React.createElement("input", { "aria-label": "Link URL", autoFocus: true, value: linkValue, onChange: (event) => setLinkValue(event.target.value), placeholder: "https://example.com", onKeyDown: (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        applyLink();
      }
      if (event.key === "Escape") setInsertPanel("");
    } }), /* @__PURE__ */ React.createElement(Button, { size: "sm", type: "button", onClick: applyLink }, "Save link"), /* @__PURE__ */ React.createElement(Button, { size: "sm", variant: "ghost", type: "button", onClick: () => setInsertPanel("") }, "Cancel"), linkError && /* @__PURE__ */ React.createElement("p", { role: "alert", className: "w-full text-xs text-destructive" }, linkError)), insertPanel === "Mention" && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(
      "input",
      {
        "aria-label": "Search board members",
        autoFocus: true,
        value: mentionQuery,
        onChange: (event) => {
          setMentionQuery(event.target.value);
          setMentionActive(0);
        },
        placeholder: mentionOptions ? "Find an assignee\u2026" : "Find a board member\u2026",
        onKeyDown: (event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            setInsertPanel("");
            restore();
          } else if (matches.length && event.key === "ArrowDown") {
            event.preventDefault();
            setMentionActive((index) => (index + 1) % matches.length);
          } else if (matches.length && event.key === "ArrowUp") {
            event.preventDefault();
            setMentionActive((index) => (index - 1 + matches.length) % matches.length);
          } else if (matches.length && event.key === "Enter") {
            event.preventDefault();
            restore();
            chooseMention(matches[mentionActive], savedSelection.current);
          }
        }
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "discussion-mention-list", role: "listbox", "aria-label": "Board members", onKeyDown: (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setInsertPanel("");
        restore();
      } else if (matches.length && event.key === "ArrowDown") {
        event.preventDefault();
        setMentionActive((index) => (index + 1) % matches.length);
      } else if (matches.length && event.key === "ArrowUp") {
        event.preventDefault();
        setMentionActive((index) => (index - 1 + matches.length) % matches.length);
      } else if (matches.length && event.key === "Enter") {
        event.preventDefault();
        restore();
        chooseMention(matches[mentionActive], savedSelection.current);
      }
    } }, matches.map((member, index) => /* @__PURE__ */ React.createElement("button", { type: "button", role: "option", key: member.id, "aria-selected": index === mentionActive, onMouseDown: (event) => event.preventDefault(), onClick: () => {
      restore();
      chooseMention(member, savedSelection.current);
    } }, /* @__PURE__ */ React.createElement(AtSign, { className: "h-4 w-4" }), member.label)), !matches.length && /* @__PURE__ */ React.createElement("p", { role: "status", className: "p-3 text-sm text-muted-foreground" }, memberOptions.length ? "No matching people." : mentionOptions ? "Assign people to this task to mention them." : "No matching board members."))), insertPanel === "Emoji" && /* @__PURE__ */ React.createElement("div", { className: "flex gap-1", "aria-label": "Inline emoji" }, DISCUSSION_EMOJIS.map((emoji) => /* @__PURE__ */ React.createElement("button", { type: "button", key: emoji, "aria-label": `Insert ${emoji}`, className: "discussion-emoji", onMouseDown: (event) => event.preventDefault(), onClick: () => {
      restore();
      editor?.chain().focus().insertContent(emoji).run();
      setInsertPanel("");
    } }, emoji)))),
    /* @__PURE__ */ React.createElement(EditorContent, { editor, className: "discussion-content" }),
    mentionTrigger && /* @__PURE__ */ React.createElement("div", { id: `${menuId}-typed-mentions`, role: "listbox", "aria-label": "Mention a board member", className: "discussion-typed-mentions" }, mentionMatches.map((member, index) => /* @__PURE__ */ React.createElement(
      "button",
      {
        type: "button",
        role: "option",
        id: `${menuId}-typed-${index}`,
        key: member.id,
        "aria-selected": index === mentionActive,
        onMouseDown: (event) => event.preventDefault(),
        onMouseEnter: () => setMentionActive(index),
        onClick: () => chooseMention(member)
      },
      /* @__PURE__ */ React.createElement(AtSign, { className: "h-4 w-4" }),
      /* @__PURE__ */ React.createElement("span", null, member.label),
      member.email !== member.label && /* @__PURE__ */ React.createElement("small", null, member.email)
    )), !mentionMatches.length && /* @__PURE__ */ React.createElement("p", { role: "status" }, memberOptions.length ? "No matching people." : mentionOptions ? "Assign people to this task to mention them." : "No matching board members."), /* @__PURE__ */ React.createElement("small", null, "\u2191 \u2193 to browse \xB7 Enter to mention \xB7 Esc to close"))
  ));
}
function ToolbarButton({ label, active, disabled, onClick, onMouseDown, children }) {
  const Icon = children.type;
  return /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      title: label,
      "aria-label": label,
      "aria-pressed": Boolean(active),
      disabled,
      onMouseDown: (event) => {
        event.preventDefault();
        onMouseDown?.();
      },
      onClick,
      className: `discussion-tool${active ? " is-active" : ""}`
    },
    /* @__PURE__ */ React.createElement(Icon, { "aria-hidden": "true" })
  );
}

// client/src/components/projects/projectPastedImages.js
var imageTypes = /* @__PURE__ */ new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
function pastedImages(event, existingCount = 0) {
  if (event.defaultPrevented) return [];
  const clipboard = event.clipboardData;
  const items = Array.from(clipboard?.items || []);
  const files = items.length ? items.filter((item) => item.kind === "file").map((item) => item.getAsFile()).filter(Boolean) : Array.from(clipboard?.files || []);
  const images = files.filter((file) => file.type.startsWith("image/"));
  if (!images.length) return [];
  if (!clipboard.getData("text/plain")) event.preventDefault();
  if (images.some((file) => !imageTypes.has(file.type) || !file.size || file.size > 104857600)) {
    throw new Error("Choose PNG, JPEG, GIF or WebP images, up to 100MB each.");
  }
  if (existingCount + images.length > 10) throw new Error("You can include up to 10 images.");
  return images.map((file) => ({ id: crypto.randomUUID(), file, stage: "Ready to upload" }));
}
async function uploadPastedImage(cardId, image, progress) {
  if (image.attachment) return image.attachment;
  if (!image.upload) {
    progress("Preparing upload\u2026");
    image.upload = await apiRequest("POST", `/api/projects/cards/${cardId}/attachments`, {
      fileName: image.file.name || "screenshot.png",
      fileSize: image.file.size,
      mimeType: image.file.type,
      purpose: "activity"
    });
  }
  if (!image.uploaded) {
    progress("Uploading image\u2026");
    try {
      const response = await fetch(image.upload.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": image.file.type },
        body: image.file
      });
      if (!response.ok) throw new Error("Image upload failed. Retry to keep your draft.");
    } catch (error) {
      try {
        const recovered = await apiRequest(
          "POST",
          `/api/projects/cards/${cardId}/attachments/confirm`,
          { uploadToken: image.upload.uploadToken }
        );
        image.attachment = recovered.attachment;
      } catch (confirmError) {
        if (/expired/i.test(confirmError.message)) image.upload = null;
        throw error;
      }
    }
    image.uploaded = true;
  }
  progress("Confirming upload\u2026");
  try {
    if (!image.attachment) {
      const confirmed = await apiRequest(
        "POST",
        `/api/projects/cards/${cardId}/attachments/confirm`,
        { uploadToken: image.upload.uploadToken }
      );
      image.attachment = confirmed.attachment;
    }
  } catch (error) {
    if (/expired/i.test(error.message)) {
      image.upload = null;
      image.uploaded = false;
    }
    throw error;
  }
  progress("Uploaded");
  return image.attachment;
}

// client/src/components/projects/ActivityComposer.jsx
var emptyDraft = () => ({ doc: null, text: "", images: [], requestId: null, busy: false, error: "" });
var draftText = (draft) => draft.doc ? discussionText(draft.doc) : draft.text;
var fileTypes = /* @__PURE__ */ new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
var collectMentions = (node, into = []) => {
  if (node?.type === "mention" && node.attrs?.id && !into.includes(node.attrs.id)) into.push(node.attrs.id);
  (node?.content || []).forEach((child) => collectMentions(child, into));
  return into;
};
var collectImageIds = (node, into = []) => {
  if (node?.type === "commentImage" && node.attrs?.attachmentId) into.push(String(node.attrs.attachmentId));
  (node?.content || []).forEach((child) => collectImageIds(child, into));
  return into;
};
function Preview({ image, onRemove, disabled }) {
  const [url, setUrl] = useState3("");
  useEffect3(() => {
    if (!image.file) return void 0;
    const objectUrl = URL.createObjectURL(image.file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [image.file]);
  const previewUrl = url || image.attachment?.url;
  return /* @__PURE__ */ React.createElement("div", { className: "relative h-16 w-20 overflow-hidden rounded-md border bg-muted" }, previewUrl && /* @__PURE__ */ React.createElement("img", { src: previewUrl, alt: `Preview ${image.file?.name || image.attachment?.name || "comment image"}`, className: "h-full w-full object-cover" }), /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      "aria-label": `Remove image ${image.file?.name || image.attachment?.name || "comment image"}`,
      disabled,
      onClick: onRemove,
      className: "absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-background/90 text-foreground shadow"
    },
    /* @__PURE__ */ React.createElement(X3, { className: "h-3 w-3" })
  ));
}
function ActivityComposer({
  cardId,
  boardId,
  members = [],
  mentionOptions,
  drafts,
  refresh,
  mode = "create",
  targetComment,
  onCancel,
  onSuccess,
  placeholder,
  compact = false
}) {
  const client = useQueryClient4();
  const draftKey = `${cardId}:${mode}:${targetComment?.id || targetComment?.parent_comment_id || "root"}`;
  const [seedDraft] = useState3(() => {
    const saved = drafts.get(draftKey);
    if (saved) return saved;
    if (mode !== "edit") return emptyDraft();
    const initialDoc = legacyDiscussionDoc(targetComment);
    const images = (targetComment?.images || []).flatMap((item) => item?.attachment ? [{ id: String(item.attachment.id), attachment: item.attachment, stage: "Attached" }] : []);
    return { ...emptyDraft(), doc: initialDoc, text: targetComment?.content || "", images };
  });
  const draft = useRef2(seedDraft);
  if (!drafts.has(draftKey)) drafts.set(draftKey, draft.current);
  const imageNodeTracking = useRef2(collectImageIds(draft.current.doc));
  const [, render] = useState3(0);
  const [editorRevision, setEditorRevision] = useState3(0);
  const editorRef = useRef2(null);
  const notify = useCallback(() => render((value) => value + 1), []);
  const update = (patch) => {
    Object.assign(draft.current, patch);
    drafts.set(draftKey, draft.current);
    notify();
  };
  const edit = (patch) => update({ ...patch, requestId: null, error: "" });
  const receivePaste = (event) => {
    if (draft.current.busy || event.defaultPrevented) return false;
    try {
      const incoming = pastedImages(event, draft.current.images.length);
      if (incoming.length) edit({ images: [...draft.current.images, ...incoming] });
      return Boolean(incoming.length);
    } catch (error) {
      update({ error: error.message });
      return true;
    }
  };
  const addFile = (file) => {
    if (draft.current.busy) return;
    if (!fileTypes.has(file.type) || !file.size || file.size > 104857600) {
      update({ error: "Choose PNG, JPEG, GIF or WebP images, up to 100MB each." });
      return;
    }
    if (draft.current.images.length >= 10) {
      update({ error: "You can include up to 10 images." });
      return;
    }
    edit({ images: [...draft.current.images, { id: crypto.randomUUID(), file, stage: "Ready to upload" }] });
  };
  const removeImage = (image) => {
    const nextImages = draft.current.images.filter((item) => item.id !== image.id);
    edit({ images: nextImages });
    const editor = editorRef.current;
    if (!editor) return;
    const removeNode = (node) => {
      if (!node?.content) return node;
      return {
        ...node,
        content: node.content.filter(
          (child) => !(child.type === "commentImage" && String(child.attrs?.attachmentId) === String(image.attachment?.id))
        ).map(removeNode)
      };
    };
    editor.commands.setContent(removeNode(editor.getJSON()));
  };
  const submit = async () => {
    const current2 = draft.current;
    const text = draftText(current2);
    if (current2.busy || !text.trim() && !current2.images.length && mode !== "edit") return;
    if (mode === "edit" && !text.trim() && !current2.images.length) {
      update({ error: "A comment must contain text or an image." });
      return;
    }
    const requestId = current2.requestId || crypto.randomUUID();
    update({ busy: true, error: "", requestId });
    try {
      const attachmentIds = [];
      for (const image of current2.images) {
        let attachment = image.attachment;
        if (!attachment && image.file) {
          const progress = (stage) => {
            image.stage = stage;
            update({});
          };
          attachment = await uploadPastedImage(cardId, image, progress);
          image.attachment = attachment;
          await publishProjectCardUpdate?.(client, cardId, {}, { attachment });
        }
        if (attachment?.id) attachmentIds.push(attachment.id);
      }
      let doc = structuredClone(current2.doc || { type: "doc", content: [{ type: "paragraph" }] });
      const originalImageIds = collectImageIds(doc);
      const retainedIds = /* @__PURE__ */ new Set([
        ...current2.images.filter((image) => image.attachment?.id).map((image) => String(image.attachment.id)),
        ...attachmentIds.map(String)
      ]);
      const pruneRemovedImages = (node) => {
        if (!node?.content) return node;
        return { ...node, content: node.content.filter(
          (child) => child.type !== "commentImage" || retainedIds.has(String(child.attrs?.attachmentId))
        ).map(pruneRemovedImages) };
      };
      doc = pruneRemovedImages(doc);
      const newlyUploadedIds = current2.images.filter((image) => image.file && image.attachment?.id).map((image) => String(image.attachment.id));
      const newImageIds = newlyUploadedIds.filter((id) => !originalImageIds.includes(id));
      if (newImageIds.length) {
        const paragraph = [...doc.content || []].reverse().find((node) => node.type === "paragraph");
        const target = paragraph || { type: "paragraph", content: [] };
        target.content = [...target.content || [], ...newImageIds.map((attachmentId) => ({
          type: "commentImage",
          attrs: { attachmentId }
        }))];
        if (!paragraph) doc.content = [...doc.content || [], target];
      }
      const content = discussionText(doc);
      let result;
      if (mode === "edit") {
        const retainedAttachmentIds = [
          ...collectImageIds(doc),
          ...current2.images.filter((image) => image.attachment?.id).map((image) => String(image.attachment.id))
        ];
        result = await apiRequest("PATCH", `/api/projects/cards/${cardId}/comments`, {
          commentId: targetComment.id,
          content,
          richContent: { version: 1, doc },
          attachmentIds: [...new Set(retainedAttachmentIds)]
        });
      } else {
        result = await apiRequest("POST", `/api/projects/cards/${cardId}/comments`, {
          content,
          mentionIdentityIds: collectMentions(doc),
          attachmentIds,
          requestId,
          richContent: { version: 1, doc },
          ...mode === "reply" ? { replyToCommentId: targetComment.id } : {}
        });
      }
      await publishProjectDiscussion(client, boardId, cardId, result);
      drafts.delete(draftKey);
      draft.current = emptyDraft();
      setEditorRevision((value) => value + 1);
      notify();
      void refresh?.();
      onSuccess?.(result);
    } catch (error) {
      update({ error: error.message || `Could not ${mode === "edit" ? "save" : "post"} comment. Your draft is kept; try again.` });
    } finally {
      update({ busy: false });
    }
  };
  const current = draft.current;
  const isEdit = mode === "edit";
  const canSubmit = Boolean(draftText(current).trim() || current.images.length);
  return /* @__PURE__ */ React.createElement("div", { className: `discussion-composer${compact ? " is-compact" : ""}`, "data-discussion-mode": mode }, mode === "reply" && /* @__PURE__ */ React.createElement("div", { className: "mb-2 flex items-center gap-1.5 text-xs text-muted-foreground" }, /* @__PURE__ */ React.createElement(CornerDownRight, { className: "h-3.5 w-3.5" }), "Replying to ", /* @__PURE__ */ React.createElement("strong", { className: "text-foreground" }, targetComment?.author?.name || [targetComment?.author?.first_name, targetComment?.author?.last_name].filter(Boolean).join(" ") || targetComment?.reply_to_name || "Board member")), /* @__PURE__ */ React.createElement(
    DiscussionEditor,
    {
      key: `${draftKey}:${editorRevision}`,
      initialDoc: current.doc,
      initialText: current.text,
      members,
      mentionOptions,
      disabled: current.busy,
      placeholder: placeholder || (isEdit ? "Edit your comment\u2026" : "Write a comment\u2026"),
      onChange: (doc, text) => {
        const imageIds = collectImageIds(doc);
        const removedNodeIds = new Set(imageNodeTracking.current.filter((id) => !imageIds.includes(id)));
        imageNodeTracking.current = imageIds;
        edit({
          doc,
          text,
          ...removedNodeIds.size ? {
            images: draft.current.images.filter((image) => !removedNodeIds.has(String(image.attachment?.id)))
          } : {}
        });
      },
      onPasteImages: receivePaste,
      onChooseImage: addFile,
      editorRef
    }
  ), current.images.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex flex-wrap gap-2" }, current.images.map((image) => /* @__PURE__ */ React.createElement("div", { key: image.id, className: "space-y-1" }, /* @__PURE__ */ React.createElement(Preview, { image, disabled: current.busy, onRemove: () => removeImage(image) }), /* @__PURE__ */ React.createElement("span", { className: "block max-w-20 truncate text-[10px] text-muted-foreground" }, image.stage))), /* @__PURE__ */ React.createElement("p", { className: "basis-full text-[11px] text-muted-foreground" }, "Images are stored as task attachments and linked only when submitted.")), isEdit && (targetComment?.images || []).length > 0 && !current.images.length && /* @__PURE__ */ React.createElement("p", { className: "mt-2 text-xs text-muted-foreground" }, "Existing comment images are retained unless removed from the attachment list."), current.error && /* @__PURE__ */ React.createElement("p", { role: "alert", className: "mt-2 text-xs text-destructive" }, current.error), /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex justify-end gap-2" }, onCancel && /* @__PURE__ */ React.createElement(Button, { type: "button", size: "sm", variant: "ghost", disabled: current.busy, onClick: () => {
    drafts.delete(draftKey);
    onCancel();
  } }, /* @__PURE__ */ React.createElement(X3, { className: "mr-1 h-3.5 w-3.5" }), "Cancel"), /* @__PURE__ */ React.createElement(Button, { type: "button", size: "sm", "data-testid": isEdit ? "button-save-comment-edit" : "button-add-comment", disabled: current.busy || !canSubmit, onClick: submit, className: "gap-1.5" }, current.busy ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Loader2, { className: "h-3.5 w-3.5 animate-spin" }), isEdit ? "Saving\u2026" : "Posting\u2026") : isEdit ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Check2, { className: "h-3.5 w-3.5" }), "Save") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Send, { className: "h-3.5 w-3.5" }), current.error ? "Retry" : mode === "reply" ? "Reply" : "Submit"))));
}

// client/src/components/projects/DiscussionThread.jsx
import { useMemo as useMemo2, useRef as useRef3, useState as useState4 } from "react";
import { useQueryClient as useQueryClient5 } from "@tanstack/react-query";
import { CornerDownRight as CornerDownRight2, Pencil as Pencil2, SmilePlus, Trash2 as Trash22 } from "lucide-react";

// client/src/components/projects/DiscussionRenderer.jsx
function renderInline(node, key, attachments) {
  if (node.type === "text") {
    let content = node.text || "";
    for (const mark of node.marks || []) {
      if (mark.type === "link") {
        const href = safeDiscussionUrl(mark.attrs?.href);
        if (href) content = /* @__PURE__ */ React.createElement("a", { key: `${key}-link`, href, target: "_blank", rel: "noopener noreferrer" }, content);
      } else {
        const Tag2 = { bold: "strong", italic: "em", underline: "u", strike: "s" }[mark.type];
        if (Tag2) content = /* @__PURE__ */ React.createElement(Tag2, { key: `${key}-${mark.type}` }, content);
      }
    }
    return /* @__PURE__ */ React.createElement("span", { key }, content);
  }
  if (node.type === "mention") return /* @__PURE__ */ React.createElement("span", { key, className: "discussion-mention", "data-identity-id": node.attrs?.id }, "@", node.attrs?.label || "Board member");
  if (node.type === "hardBreak") return /* @__PURE__ */ React.createElement("br", { key });
  if (node.type === "commentImage") {
    const attachment = attachments.find((item) => String(item?.attachment?.id || item?.id) === String(node.attrs?.attachmentId));
    const image = attachment?.attachment || attachment;
    return image?.url && /^(https?:\/\/|\/(?!\/))/i.test(image.url) ? /* @__PURE__ */ React.createElement("img", { key, src: image.url, alt: node.attrs?.alt || image.name || "Comment image", loading: "lazy", className: "my-2 max-h-64 max-w-full rounded-md border object-contain" }) : /* @__PURE__ */ React.createElement("span", { key, className: "text-xs text-muted-foreground" }, "Image attachment removed.");
  }
  return null;
}
function renderNode(node, key, attachments) {
  const children = (node.content || []).map((child, index) => renderNode(child, `${key}-${index}`, attachments));
  if (node.type === "doc") return /* @__PURE__ */ React.createElement(React.Fragment, null, children);
  if (node.type === "text" || node.type === "mention" || node.type === "hardBreak" || node.type === "commentImage") return renderInline(node, key, attachments);
  const Tag2 = node.type === "heading" ? `h${Math.max(1, Math.min(3, Number(node.attrs?.level) || 2))}` : { paragraph: "p", bulletList: "ul", orderedList: "ol", listItem: "li", blockquote: "blockquote" }[node.type];
  return Tag2 ? /* @__PURE__ */ React.createElement(
    Tag2,
    {
      key,
      ...node.type === "orderedList" && Number(node.attrs?.start) > 1 ? { start: Number(node.attrs.start) } : {},
      className: node.type === "blockquote" ? "border-l-2 border-primary/40 pl-3 italic" : void 0
    },
    children
  ) : /* @__PURE__ */ React.createElement(React.Fragment, null, children);
}
function DiscussionRenderer({ richContent, content = "", attachments = [] }) {
  if (richContent?.version === 1 && richContent.doc) return /* @__PURE__ */ React.createElement("div", { className: "discussion-renderer" }, renderNode(richContent.doc, "doc", attachments));
  return content ? /* @__PURE__ */ React.createElement("p", { className: "whitespace-pre-wrap break-words" }, content) : null;
}

// client/src/components/projects/DiscussionThread.jsx
var displayName = (person, fallback = "Board member") => [person?.first_name, person?.last_name].filter(Boolean).join(" ").trim() || person?.name || person?.email || fallback;
var identityName = (id, members) => {
  const member = members.find((item) => String(item.identity_id) === String(id));
  return displayName(member, "Board member");
};
var timestamp = (value) => value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
var dateOrder = (a, b) => {
  const timeA = new Date(a.created_at || 0).getTime() || 0;
  const timeB = new Date(b.created_at || 0).getTime() || 0;
  return timeA - timeB || String(a.id).localeCompare(String(b.id));
};
function DiscussionThread({ comments = [], cardId, boardId, members = [], mentionOptions, canWrite, drafts, refresh }) {
  const threads = useMemo2(() => groupDiscussion(comments).sort((a, b) => dateOrder(b, a)).map((root) => ({ ...root, replies: root.replies.sort(dateOrder) })), [comments]);
  if (!threads.length) return /* @__PURE__ */ React.createElement("div", { className: "rounded-lg border border-dashed border-border/80 bg-background/60 p-4 text-sm" }, /* @__PURE__ */ React.createElement("p", { className: "font-medium text-foreground" }, "No comments yet"), /* @__PURE__ */ React.createElement("p", { className: "mt-1 text-muted-foreground" }, "Keep updates and decisions with this task."));
  return /* @__PURE__ */ React.createElement("div", { className: "space-y-4", "aria-label": "Discussion threads" }, threads.map((root) => /* @__PURE__ */ React.createElement(
    DiscussionCard,
    {
      key: root.id,
      comment: root,
      depth: 0,
      cardId,
      boardId,
      members,
      mentionOptions,
      canWrite,
      drafts,
      refresh
    }
  )));
}
function DiscussionCard({ comment, depth, cardId, boardId, members, mentionOptions, canWrite, drafts, refresh }) {
  const queryClient = useQueryClient5();
  const [replying, setReplying] = useState4(false);
  const [editing, setEditing] = useState4(false);
  const [showReactions, setShowReactions] = useState4(false);
  const [busy, setBusy] = useState4(false);
  const busyRef = useRef3(false);
  const [error, setError] = useState4("");
  const [retryReaction, setRetryReaction] = useState4(null);
  const [reactorsOpen, setReactorsOpen] = useState4(false);
  const author = comment.author || members.find((member) => String(member.identity_id) === String(comment.identity_id));
  const name = displayName(author);
  const editable = Boolean(canWrite && comment.can_edit);
  const publish = async (result) => {
    await publishProjectDiscussion(queryClient, boardId, cardId, result);
    void refresh?.();
  };
  const remove = async () => {
    if (!editable || busyRef.current) return;
    const promotion = depth === 0 && comment.replies?.length > 0 ? ` Deleting this thread starter will promote \u201C${displayName(comment.replies[0].author, comment.replies[0].reply_to_name || "the earliest reply")}\u201D and keep the rest of the conversation.` : "";
    if (!window.confirm(`Delete this comment?${promotion} This cannot be undone.`)) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest("DELETE", `/api/projects/cards/${cardId}/comments`, { commentId: comment.id });
      await publish(result);
    } catch (failure) {
      setError(failure.message || "Could not delete comment. Try again.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const sendReaction = async (emoji, desired) => {
    if (!canWrite || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setRetryReaction(null);
    try {
      const result = await apiRequest("PUT", `/api/projects/cards/${cardId}/comments`, {
        commentId: comment.id,
        emoji: desired
      });
      await publish(result);
      setShowReactions(false);
    } catch (failure) {
      setError(failure.message || "Could not update reaction. Try again.");
      setRetryReaction({ emoji, desired });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const setReaction = (emoji) => {
    const selected = comment.reactions?.find((item) => item.selected)?.emoji;
    return sendReaction(emoji, selected === emoji ? null : emoji);
  };
  const photos = comment.images || [];
  return /* @__PURE__ */ React.createElement("article", { className: `discussion-comment${depth ? " is-reply" : ""}`, "data-comment-id": comment.id }, /* @__PURE__ */ React.createElement("div", { className: "flex gap-2.5" }, /* @__PURE__ */ React.createElement(Avatar, { className: `${depth ? "h-7 w-7" : "h-8 w-8"} shrink-0` }, /* @__PURE__ */ React.createElement(AvatarImage, { src: author?.avatar_url }), /* @__PURE__ */ React.createElement(AvatarFallback, { className: "text-[10px]" }, name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase())), /* @__PURE__ */ React.createElement("div", { className: "min-w-0 flex-1" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-baseline gap-x-2 gap-y-0.5" }, /* @__PURE__ */ React.createElement("span", { className: "text-sm font-semibold" }, name), /* @__PURE__ */ React.createElement("time", { className: "text-[11px] text-muted-foreground", dateTime: comment.created_at || void 0 }, timestamp(comment.created_at)), comment.edited_at && /* @__PURE__ */ React.createElement("span", { className: "text-[10px] text-muted-foreground" }, "(edited)")), depth > 0 && comment.reply_to_name && /* @__PURE__ */ React.createElement("p", { className: "mt-0.5 text-[11px] text-muted-foreground" }, "Replying to ", comment.reply_to_name), editing ? /* @__PURE__ */ React.createElement("div", { className: "mt-2" }, /* @__PURE__ */ React.createElement(
    ActivityComposer,
    {
      cardId,
      boardId,
      members,
      mentionOptions,
      drafts,
      refresh,
      mode: "edit",
      targetComment: comment,
      compact: true,
      onCancel: () => setEditing(false),
      onSuccess: () => setEditing(false)
    }
  )) : /* @__PURE__ */ React.createElement("div", { className: "mt-1.5 rounded-lg border border-border/70 bg-background px-3 py-2.5 text-sm shadow-[0_1px_2px_hsl(var(--foreground)/.035)]" }, /* @__PURE__ */ React.createElement(DiscussionRenderer, { richContent: comment.rich_content, content: comment.content || "", attachments: photos }), !comment.rich_content && photos.map((item) => {
    const image = item?.attachment;
    if (!image || !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(image.file_type) || !/^(https?:\/\/|\/(?!\/))/i.test(image.url || "")) return null;
    return /* @__PURE__ */ React.createElement("a", { key: image.id, href: image.url, target: "_blank", rel: "noopener noreferrer", className: "mt-2 block" }, /* @__PURE__ */ React.createElement("img", { src: image.url, alt: image.name || "Comment image", loading: "lazy", className: "max-h-64 max-w-full rounded-md border object-contain" }));
  }), !comment.content && !comment.rich_content && !photos.length && /* @__PURE__ */ React.createElement("span", { className: "text-muted-foreground" }, "Image attachment removed.")), comment.reactions?.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mt-1.5 flex flex-wrap gap-1.5" }, comment.reactions.map((reaction) => {
    const names = reaction.reactors?.map((reactor) => reactor.name || identityName(reactor.id, members)) || [];
    return /* @__PURE__ */ React.createElement(
      "button",
      {
        key: reaction.emoji,
        type: "button",
        "aria-label": `${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? "reaction" : "reactions"}; show reactors${names.length ? `: ${names.join(", ")}` : ""}`,
        title: names.length ? names.join(", ") : `${reaction.count} reactions`,
        "aria-expanded": reactorsOpen,
        onClick: () => setReactorsOpen((value) => !value),
        className: `discussion-reaction${reaction.selected ? " is-selected" : ""}`
      },
      /* @__PURE__ */ React.createElement("span", { "aria-hidden": "true" }, reaction.emoji),
      /* @__PURE__ */ React.createElement("span", null, reaction.count)
    );
  })), reactorsOpen && comment.reactions?.some((reaction) => reaction.reactors?.length) && /* @__PURE__ */ React.createElement("div", { className: "mt-1 rounded-md border bg-background px-2.5 py-2 text-xs", role: "status", "aria-label": "People who reacted" }, comment.reactions.filter((reaction) => reaction.reactors?.length).map((reaction) => /* @__PURE__ */ React.createElement("p", { key: reaction.emoji }, /* @__PURE__ */ React.createElement("span", { "aria-hidden": "true" }, reaction.emoji), " ", reaction.reactors.map((reactor) => reactor.name || identityName(reactor.id, members)).join(", ")))), canWrite && !editing && /* @__PURE__ */ React.createElement("div", { className: "mt-1.5 flex flex-wrap items-center gap-1" }, /* @__PURE__ */ React.createElement(
    Button,
    {
      variant: "ghost",
      size: "sm",
      className: "h-7 px-2 text-xs text-muted-foreground",
      disabled: busy,
      onClick: () => {
        setReplying((value) => !value);
        setEditing(false);
      }
    },
    /* @__PURE__ */ React.createElement(CornerDownRight2, { className: "mr-1 h-3.5 w-3.5" }),
    "Reply"
  ), /* @__PURE__ */ React.createElement("div", { className: "relative" }, /* @__PURE__ */ React.createElement(Button, { variant: "ghost", size: "icon", className: "h-7 w-7 text-muted-foreground", disabled: busy, "aria-label": "Add reaction", "aria-expanded": showReactions, onClick: () => setShowReactions((value) => !value) }, /* @__PURE__ */ React.createElement(SmilePlus, { className: "h-4 w-4" })), showReactions && /* @__PURE__ */ React.createElement("div", { className: "discussion-reaction-picker", role: "group", "aria-label": "Choose a reaction" }, DISCUSSION_EMOJIS.map((emoji) => /* @__PURE__ */ React.createElement("button", { key: emoji, type: "button", disabled: busy, "aria-label": `React with ${emoji}`, onClick: () => setReaction(emoji) }, emoji)))), editable && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Button, { variant: "ghost", size: "icon", className: "h-7 w-7 text-muted-foreground", disabled: busy, "aria-label": "Edit comment", onClick: () => {
    setEditing(true);
    setReplying(false);
  } }, /* @__PURE__ */ React.createElement(Pencil2, { className: "h-3.5 w-3.5" })), /* @__PURE__ */ React.createElement(Button, { variant: "ghost", size: "icon", className: "h-7 w-7 text-muted-foreground hover:text-destructive", disabled: busy, "aria-label": "Delete comment", onClick: remove }, /* @__PURE__ */ React.createElement(Trash22, { className: "h-3.5 w-3.5" })))), error && /* @__PURE__ */ React.createElement("div", { className: "mt-1 flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement("p", { role: "alert", className: "text-xs text-destructive" }, error), retryReaction && /* @__PURE__ */ React.createElement(Button, { type: "button", size: "sm", variant: "outline", disabled: busy, onClick: () => sendReaction(retryReaction.emoji, retryReaction.desired) }, "Retry reaction")), replying && canWrite && /* @__PURE__ */ React.createElement("div", { className: "mt-2" }, /* @__PURE__ */ React.createElement(
    ActivityComposer,
    {
      cardId,
      boardId,
      members,
      mentionOptions,
      drafts,
      refresh,
      mode: "reply",
      targetComment: comment,
      compact: true,
      onCancel: () => setReplying(false),
      onSuccess: () => setReplying(false)
    }
  )), (comment.replies || []).length > 0 && /* @__PURE__ */ React.createElement("div", { className: "mt-3 space-y-3 border-l border-border/80 pl-3" }, (comment.replies || []).map((reply) => /* @__PURE__ */ React.createElement(
    DiscussionCard,
    {
      key: reply.id,
      comment: reply,
      depth: depth + 1,
      cardId,
      boardId,
      members,
      mentionOptions,
      canWrite,
      drafts,
      refresh
    }
  ))))));
}

// client/src/components/projects/ProjectDescription.jsx
import { forwardRef as forwardRef7, useCallback as useCallback2, useEffect as useEffect4, useImperativeHandle, useMemo as useMemo3, useRef as useRef4, useState as useState5 } from "react";
import { useQueryClient as useQueryClient6 } from "@tanstack/react-query";
var tokenPattern = /\n?\[project-image:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/gi;
var uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var fileTypes2 = /* @__PURE__ */ new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
var emptyDoc2 = { type: "doc", content: [{ type: "paragraph" }] };
var withImages = (text, ids) => {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (!uniqueIds.length) return text || "";
  return (text || "") + uniqueIds.map((id) => `
[project-image:${id}]`).join("");
};
function collectDescriptionImageIds(node, into = []) {
  if (!node || typeof node !== "object") return into;
  if (node.type === "commentImage" && node.attrs?.attachmentId) {
    into.push(String(node.attrs.attachmentId));
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) collectDescriptionImageIds(child, into);
  }
  return into;
}
function descriptionDocFromPlain(value = "") {
  const raw = String(value || "");
  if (!raw) return structuredClone(emptyDoc2);
  const paragraphs = [];
  let cursor = 0;
  const regex = new RegExp(tokenPattern.source, "gi");
  const pushTextChunk = (chunk) => {
    const lines = chunk.split(/\r?\n/);
    for (const line of lines) {
      paragraphs.push({
        type: "paragraph",
        content: line ? [{ type: "text", text: line }] : []
      });
    }
  };
  let match;
  let sawToken = false;
  while ((match = regex.exec(raw)) !== null) {
    sawToken = true;
    const before = raw.slice(cursor, match.index);
    if (before) pushTextChunk(before);
    const id = match[1];
    paragraphs.push({
      type: "paragraph",
      content: [{ type: "commentImage", attrs: { attachmentId: id } }]
    });
    cursor = match.index + match[0].length;
  }
  const rest = raw.slice(cursor);
  if (rest || !sawToken) pushTextChunk(rest);
  return { type: "doc", content: paragraphs.length ? paragraphs : [{ type: "paragraph" }] };
}
function initialDescriptionDoc(value, richValue) {
  if (richValue?.version === 1 && richValue.doc?.type === "doc") {
    return structuredClone(richValue.doc);
  }
  return descriptionDocFromPlain(value);
}
function rewriteDocImages(node, idMap) {
  if (!node || typeof node !== "object") return node;
  if (node.type === "commentImage") {
    const rawId = String(node.attrs?.attachmentId || "");
    const mapped = idMap.get(rawId) || rawId;
    if (!uuidPattern.test(mapped)) return null;
    return { ...node, attrs: { ...node.attrs, attachmentId: mapped } };
  }
  if (!Array.isArray(node.content)) return node;
  return {
    ...node,
    content: node.content.map((child) => rewriteDocImages(child, idMap)).filter(Boolean)
  };
}
var ProjectDescription = forwardRef7(function ProjectDescription2({
  cardId,
  value = "",
  richValue = null,
  onChange,
  attachments = [],
  members = [],
  mentionOptions,
  canEdit,
  disabled
}, ref) {
  const client = useQueryClient6();
  const editorRef = useRef4(null);
  const draftImages = useRef4(/* @__PURE__ */ new Map());
  const latestDoc = useRef4(initialDescriptionDoc(value, richValue));
  const lastEmitted = useRef4({ value, richValue });
  const [, redraw] = useState5(0);
  const [error, setError] = useState5("");
  const render = useCallback2(() => redraw((n) => n + 1), []);
  useEffect4(() => {
    const drafts = draftImages.current;
    return () => {
      for (const entry of drafts.values()) {
        if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      }
      drafts.clear();
    };
  }, []);
  useEffect4(() => {
    if (value === lastEmitted.current.value && richValue === lastEmitted.current.richValue) return;
    lastEmitted.current = { value, richValue };
    const nextDoc = initialDescriptionDoc(value, richValue);
    latestDoc.current = nextDoc;
    if (editorRef.current) {
      editorRef.current.commands.setContent(nextDoc, { emitUpdate: false });
    }
  }, [value, richValue]);
  const countActiveImages = () => {
    const doc = editorRef.current?.getJSON() || latestDoc.current;
    return new Set(collectDescriptionImageIds(doc)).size;
  };
  const insertDraftEntries = (entries) => {
    if (!entries.length) return;
    const nodes = entries.map((entry) => {
      const objectUrl = URL.createObjectURL(entry.file);
      const record = { ...entry, objectUrl };
      draftImages.current.set(record.id, record);
      return { type: "commentImage", attrs: { attachmentId: record.id } };
    });
    setError("");
    if (editorRef.current) {
      editorRef.current.chain().focus().insertContent(nodes).run();
    } else {
      const doc = structuredClone(latestDoc.current || emptyDoc2);
      doc.content = [...doc.content || [], { type: "paragraph", content: nodes }];
      latestDoc.current = doc;
      const text = discussionText(doc);
      const nextPlain = withImages(text, collectDescriptionImageIds(doc));
      const nextRich = { version: 1, doc };
      lastEmitted.current = { value: nextPlain, richValue: nextRich };
      onChange?.(nextPlain, nextRich);
    }
    render();
  };
  const handlePasteImages = (event) => {
    if (!canEdit || disabled || event.defaultPrevented) return false;
    try {
      const incoming = pastedImages(event, countActiveImages());
      if (!incoming.length) return false;
      insertDraftEntries(incoming);
      return true;
    } catch (err) {
      setError(err.message);
      return true;
    }
  };
  const handleChooseImage = (file) => {
    if (!canEdit || disabled) return;
    if (!fileTypes2.has(file.type) || !file.size || file.size > 104857600) {
      setError("Choose PNG, JPEG, GIF or WebP images, up to 100MB each.");
      return;
    }
    if (countActiveImages() >= 10) {
      setError("You can include up to 10 images.");
      return;
    }
    insertDraftEntries([{ id: crypto.randomUUID(), file, stage: "Ready to upload" }]);
  };
  const handleRemoveImage = useCallback2((attachmentId) => {
    const entry = draftImages.current.get(attachmentId);
    if (entry) {
      if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      draftImages.current.delete(attachmentId);
      render();
    }
  }, [render]);
  const resolveImageUrl = useCallback2((attachmentId) => {
    const id = String(attachmentId || "");
    const draft = draftImages.current.get(id);
    if (draft) {
      return {
        url: draft.attachment?.url || draft.objectUrl,
        alt: draft.file?.name || draft.attachment?.name || "Description image",
        stage: draft.stage
      };
    }
    const attachment = attachments.find((item) => String(item?.id) === id);
    if (attachment?.file_type?.startsWith("image/") && attachment.url) {
      return {
        url: attachment.url,
        alt: attachment.name || "Description image",
        stage: "Attached"
      };
    }
    return null;
  }, [attachments]);
  useImperativeHandle(ref, () => ({
    hasPendingImages() {
      const doc = editorRef.current?.getJSON() || latestDoc.current;
      const activeIds = new Set(collectDescriptionImageIds(doc));
      for (const id of draftImages.current.keys()) {
        if (activeIds.has(id)) return true;
      }
      return false;
    },
    async prepare() {
      const rawDoc = structuredClone(editorRef.current?.getJSON() || latestDoc.current || emptyDoc2);
      const activeIds = [...new Set(collectDescriptionImageIds(rawDoc))];
      const idMap = /* @__PURE__ */ new Map();
      setError("");
      try {
        for (const id of activeIds) {
          const entry = draftImages.current.get(id);
          if (!entry) continue;
          let attachment = entry.attachment;
          if (!attachment && entry.file) {
            attachment = await uploadPastedImage(cardId, entry, (stage) => {
              entry.stage = stage;
              render();
            });
            entry.attachment = attachment;
            await publishProjectCardUpdate(client, cardId, {}, { attachment });
          }
          if (attachment?.id) idMap.set(id, String(attachment.id));
        }
        const finalDoc = rewriteDocImages(rawDoc, idMap);
        const text = discussionText(finalDoc);
        const imageIds = [...new Set(collectDescriptionImageIds(finalDoc))];
        const hasContent = Boolean(text.trim() || imageIds.length);
        const description = hasContent ? withImages(text, imageIds) : "";
        const description_rich = hasContent ? { version: 1, doc: finalDoc } : null;
        return { description, description_rich };
      } catch (err) {
        setError(err.message || "Could not upload images. Your draft is kept; try Save again.");
        throw err;
      }
    }
  }), [cardId, client, render]);
  const activeImageCount = countActiveImages();
  const readOnlyRich = useMemo3(() => {
    if (richValue?.version === 1 && richValue.doc) return richValue;
    if (!value) return null;
    return { version: 1, doc: descriptionDocFromPlain(value) };
  }, [value, richValue]);
  return /* @__PURE__ */ React.createElement("div", { className: "mt-2 space-y-2", "data-testid": "card-description-section" }, canEdit ? /* @__PURE__ */ React.createElement(
    DiscussionEditor,
    {
      initialDoc: latestDoc.current,
      members,
      mentionOptions,
      disabled,
      editorRef,
      placeholder: "Add a more detailed description or paste a screenshot...",
      ariaLabel: "Description",
      testId: "input-card-description",
      toolbarLabel: "Description formatting",
      insertMenuLabel: "Insert into description",
      proseClassName: "min-h-[110px]",
      resolveImageUrl,
      onRemoveImage: handleRemoveImage,
      onPasteImages: handlePasteImages,
      onChooseImage: handleChooseImage,
      onChange: (doc) => {
        latestDoc.current = doc;
        const text = discussionText(doc);
        const imageIds = [...new Set(collectDescriptionImageIds(doc))];
        const hasContent = Boolean(text.trim() || imageIds.length);
        const nextPlain = hasContent ? withImages(text, imageIds) : "";
        const nextRich = hasContent ? { version: 1, doc } : null;
        lastEmitted.current = { value: nextPlain, richValue: nextRich };
        onChange?.(nextPlain, nextRich);
      }
    }
  ) : readOnlyRich ? /* @__PURE__ */ React.createElement("div", { className: "rounded-md border bg-muted/20 p-3" }, /* @__PURE__ */ React.createElement(DiscussionRenderer, { richContent: readOnlyRich, content: "", attachments })) : /* @__PURE__ */ React.createElement("p", { className: "text-sm text-muted-foreground" }, "No description"), canEdit && activeImageCount > 0 && /* @__PURE__ */ React.createElement("p", { className: "text-xs text-muted-foreground" }, "Pasted or inserted images upload when you save. Removing an image from the description keeps its uploaded file in Attachments."), error && /* @__PURE__ */ React.createElement("p", { role: "alert", className: "text-sm text-destructive" }, error));
});
var ProjectDescription_default = ProjectDescription;

// client/src/components/ui/card.jsx
import * as React9 from "react";
var Card = React9.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React9.createElement(
  "div",
  {
    ref,
    className: cn("rounded-xl border bg-card text-card-foreground shadow", className),
    ...props
  }
));
Card.displayName = "Card";
var CardHeader = React9.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React9.createElement(
  "div",
  {
    ref,
    className: cn("flex flex-col space-y-1.5 p-6", className),
    ...props
  }
));
CardHeader.displayName = "CardHeader";
var CardTitle = React9.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React9.createElement(
  "div",
  {
    ref,
    className: cn("font-semibold leading-none tracking-tight", className),
    ...props
  }
));
CardTitle.displayName = "CardTitle";
var CardDescription = React9.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React9.createElement(
  "div",
  {
    ref,
    className: cn("text-sm text-muted-foreground", className),
    ...props
  }
));
CardDescription.displayName = "CardDescription";
var CardContent = React9.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React9.createElement("div", { ref, className: cn("p-6 pt-0", className), ...props }));
CardContent.displayName = "CardContent";
var CardFooter = React9.forwardRef(({ className, ...props }, ref) => /* @__PURE__ */ React9.createElement(
  "div",
  {
    ref,
    className: cn("flex items-center p-6 pt-0", className),
    ...props
  }
));
CardFooter.displayName = "CardFooter";

// client/src/components/sales/SalesProjectTaskStates.jsx
function TaskError({ error, onRetry }) {
  return /* @__PURE__ */ React.createElement(Card, { className: "border-destructive/30" }, /* @__PURE__ */ React.createElement(CardContent, { className: "flex flex-wrap items-center justify-between gap-3 p-5" }, /* @__PURE__ */ React.createElement("p", { role: "alert", className: "text-sm text-destructive" }, error?.message || "Could not load tasks."), /* @__PURE__ */ React.createElement(Button, { variant: "outline", onClick: onRetry }, "Retry")));
}

// client/src/components/projects/useProjectCardCompletion.js
import { useSyncExternalStore } from "react";
import { useQueryClient as useQueryClient7 } from "@tanstack/react-query";
var stores = /* @__PURE__ */ new WeakMap();
function storeFor(client) {
  if (!stores.has(client)) {
    const store = { ids: /* @__PURE__ */ new Set(), listeners: /* @__PURE__ */ new Set() };
    store.subscribe = (listener) => {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    };
    store.snapshot = () => store.ids;
    store.set = (id, pending) => {
      store.ids = new Set(store.ids);
      if (pending) store.ids.add(id);
      else store.ids.delete(id);
      store.listeners.forEach((listener) => listener());
    };
    stores.set(client, store);
  }
  return stores.get(client);
}
function useProjectCardCompletion() {
  const client = useQueryClient7();
  const store = storeFor(client);
  const pendingIds = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const toggle = async (card, canEdit) => {
    if (!canEdit || !card?.id || store.ids.has(card.id)) return;
    store.set(card.id, true);
    try {
      const { card: saved } = await apiRequest("PATCH", `/api/projects/cards/${card.id}`, {
        is_complete: !card.is_complete
      });
      await publishProjectCardUpdate(client, card.id, {
        is_complete: saved.is_complete,
        completed_at: saved.completed_at,
        completed_by: saved.completed_by
      });
    } catch (error) {
      toast.error(error.message || "Could not update card completion");
    } finally {
      store.set(card.id, false);
    }
  };
  return { pendingIds, isPending: (id) => store.ids.has(id), toggle };
}

// client/src/components/sales/ProjectCardDetailModal.jsx
import { Link as Link3 } from "react-router-dom";
var LABEL_COLORS = ["#ef4444", "#f97316", "#f59e0b", "#eab308", "#84cc16", "#22c55e", "#14b8a6", "#06b6d4", "#3b82f6", "#6366f1", "#8b5cf6", "#a855f7", "#ec4899", "#f43f5e", "#78716c"];
var editableValues = (card) => ({
  title: card.title || "",
  description: card.description || "",
  description_rich: card.settings?.description_rich || null,
  start_date: card.start_date?.split("T")[0] || "",
  due_date: card.due_date?.split("T")[0] || "",
  priority: card.priority || "none",
  is_complete: Boolean(card.is_complete),
  list_id: card.list_id
});
var dateText = (value, pattern = "MMM d, h:mm a") => {
  if (!value || Number.isNaN(new Date(value).getTime())) return "";
  return format3(new Date(value), pattern);
};
var personName2 = (person) => [person?.first_name, person?.last_name].filter(Boolean).join(" ") || person?.email || "Board member";
function activityText(activity, lists, getMemberById) {
  const data = activity.action_data || {};
  const listName = lists.find((list) => list.id === (data.to_list || data.moved_to_list))?.name;
  const actions = {
    created: "created this card",
    updated: "updated this card",
    completed: "completed this card",
    reopened: "reopened this card",
    archived: "archived this card",
    moved: listName ? `moved this card to ${listName}` : "moved this card",
    assigned: `assigned ${personName2(getMemberById(data.assignee_id))}`,
    unassigned: `unassigned ${personName2(getMemberById(data.assignee_id))}`,
    cover_set: "changed the cover",
    cover_cleared: "removed the cover",
    attachment_added: `added attachment${data.fileName ? `: ${data.fileName}` : ""}`,
    attachment_deleted: `removed attachment${data.fileName ? `: ${data.fileName}` : ""}`,
    commented: "added a comment",
    checklist_added: `added checklist${data.checklist_name ? ` "${data.checklist_name}"` : ""}`,
    checklist_renamed: `renamed checklist${data.checklist_name ? ` to "${data.checklist_name}"` : ""}`,
    checklist_deleted: `deleted checklist${data.checklist_name ? ` "${data.checklist_name}"` : ""}`,
    checklist_item_added: `added "${data.item_text || "an item"}"${data.checklist_name ? ` to ${data.checklist_name}` : ""}`,
    checklist_item_updated: `updated "${data.item_text || "a checklist item"}"`,
    checklist_item_completed: `completed "${data.item_text || "a checklist item"}"`,
    checklist_item_reopened: `marked "${data.item_text || "a checklist item"}" incomplete`,
    checklist_item_deleted: `removed "${data.item_text || "a checklist item"}"`,
    checklist_item_converted: `converted "${data.item_text || "a checklist item"}" to a card`
  };
  return actions[activity.action_type] || "updated this card";
}
function CardDetailModal({
  card,
  open,
  onOpenChange,
  boardId,
  labels = [],
  members = [],
  lists = [],
  canEdit,
  canManage,
  canAssign = canEdit,
  canManageLabels = canManage,
  canCreateCards = canEdit,
  onUpdate,
  onDelete,
  getLabelById = (id) => labels.find((label) => label.id === id),
  getMemberById = (id) => members.find((member) => member.identity_id === id)
}) {
  const [editedCard, setEditedCard] = useState6({});
  const activityDrafts = useRef5(/* @__PURE__ */ new Map());
  const descriptionEditor = useRef5(null);
  const activeCardId = useRef5(card?.id);
  activeCardId.current = open ? card?.id : null;
  const [showLabelPicker, setShowLabelPicker] = useState6(false);
  const [showMemberPicker, setShowMemberPicker] = useState6(false);
  const [editingLabel, setEditingLabel] = useState6(null);
  const [labelOverrides, setLabelOverrides] = useState6({});
  const [showActivity, setShowActivity] = useState6(true);
  const [saving, setSaving] = useState6(false);
  const savePending = useRef5(false);
  const completion = useProjectCardCompletion();
  const [confirmDelete, setConfirmDelete] = useState6(false);
  const [deleting, setDeleting] = useState6(false);
  const [deleteError, setDeleteError] = useState6("");
  const deletePending = useRef5(false);
  useEffect5(() => {
    setConfirmDelete(false);
    setDeleteError("");
  }, [card?.id, open]);
  const initialized = useRef5(null);
  const dirtyFields = useRef5(/* @__PURE__ */ new Set());
  const queryClient = useQueryClient8();
  const details = useQuery3({
    queryKey: ["card-detail", card?.id],
    queryFn: ({ signal }) => projectTaskRequest(`/api/projects/cards/${card.id}`, { signal }),
    enabled: Boolean(card?.id && open),
    refetchOnWindowFocus: true,
    structuralSharing: mergeDiscussionDetails
  });
  const mentionOpening = useRef5(null);
  const mentionsMounted = useRef5(false);
  useEffect5(() => {
    mentionsMounted.current = true;
    return () => {
      mentionsMounted.current = false;
    };
  }, []);
  const markMentionsRead = useMutation4({
    retry: false,
    mutationFn: ({ cardId, cardBoardId }) => apiRequest(
      "PATCH",
      `/api/projects/boards/${encodeURIComponent(cardBoardId)}/inbox`,
      { cardId, read: true }
    ),
    onSuccess: async (_, { cardId, cardBoardId, opening }) => {
      opening.status = "read";
      await queryClient.cancelQueries({ queryKey: boardInboxSummaryKey(cardBoardId), exact: true });
      queryClient.setQueryData(boardInboxSummaryKey(cardBoardId), (old) => old ? { ...old, unreadCardIds: (old.unreadCardIds || []).filter((id) => id !== cardId) } : old);
      void invalidateInboxViews(queryClient, cardBoardId);
    },
    onError: (_, variables) => {
      const { opening } = variables;
      opening.status = "failed";
      if (!mentionsMounted.current || mentionOpening.current !== opening) return;
      toast.error("Could not mark this card's mentions as read. They remain unread in both inboxes.", {
        action: {
          label: "Retry",
          onClick: () => {
            if (!mentionsMounted.current || mentionOpening.current !== opening || opening.status !== "failed") return;
            opening.status = "pending";
            markMentionsRead.mutate(variables);
          }
        }
      });
    }
  });
  const markMentionsReadRef = useRef5(markMentionsRead.mutate);
  markMentionsReadRef.current = markMentionsRead.mutate;
  useEffect5(() => {
    if (!open || !card?.id) {
      mentionOpening.current = null;
      return;
    }
    if (mentionOpening.current?.cardId !== card.id) {
      mentionOpening.current = { cardId: card.id, status: "waiting" };
    }
    const loadedCard = details.data?.card;
    const opening = mentionOpening.current;
    if (opening.status !== "waiting" || !details.isSuccess || details.isFetching || !details.isFetchedAfterMount || details.isPlaceholderData || loadedCard?.id !== card.id || loadedCard.is_archived) return;
    const cardBoardId = loadedCard.board_id || boardId;
    if (!cardBoardId) return;
    opening.status = "pending";
    markMentionsReadRef.current({ cardId: loadedCard.id, cardBoardId, opening });
  }, [open, card?.id, boardId, details.isSuccess, details.isFetching, details.isFetchedAfterMount, details.isPlaceholderData, details.data?.card]);
  useEffect5(() => {
    if (!open) {
      initialized.current = null;
      dirtyFields.current.clear();
      setEditingLabel(null);
      setShowMemberPicker(false);
      setShowLabelPicker(false);
      return;
    }
    if (!card) return;
    const values = editableValues({ ...card, ...details.data?.card });
    if (initialized.current !== card.id) {
      initialized.current = card.id;
      dirtyFields.current.clear();
      setEditedCard(values);
      setEditingLabel(null);
      setShowMemberPicker(false);
      setShowLabelPicker(false);
    } else {
      setEditedCard((draft) => {
        const next = { ...draft };
        for (const [key, value] of Object.entries(values)) {
          if (!dirtyFields.current.has(key)) next[key] = value;
        }
        return next;
      });
    }
  }, [card, open, details.data?.card]);
  useEffect5(() => {
    setLabelOverrides({});
  }, [boardId]);
  const editField = (key, value) => {
    dirtyFields.current.add(key);
    setEditedCard((draft) => ({ ...draft, [key]: value }));
  };
  const refresh = () => refreshSalesProjects(queryClient);
  const reportError = (error) => toast.error(error.message || "Could not update card");
  const publishLabel = async (label, deletedId) => {
    const id = deletedId || label.id;
    await queryClient.cancelQueries({ queryKey: ["project-board", boardId], exact: true });
    if (deletedId) {
      await queryClient.cancelQueries({
        predicate: (query) => query.queryKey[0] === "card-detail" && query.state.data?.card?.board_id === boardId
      });
    }
    setLabelOverrides((old) => ({ ...old, [id]: deletedId ? null : label }));
    const stripLabel = (item) => ({
      ...item,
      project_card_label: item.project_card_label?.filter((entry) => entry.label_id !== deletedId)
    });
    queryClient.setQueryData(["project-board", boardId], (old) => {
      if (!old) return old;
      const nextLabels = (old.labels || []).filter((item) => item.id !== id);
      if (!deletedId) nextLabels.push(label);
      return { ...old, labels: nextLabels, ...deletedId ? { cards: old.cards?.map(stripLabel) } : {} };
    });
    if (deletedId) {
      queryClient.setQueriesData({
        predicate: (query) => query.queryKey[0] === "card-detail" && (query.state.data?.card?.board_id === boardId || query.queryKey[1] === card?.id)
      }, (old) => old?.card ? { ...old, card: stripLabel(old.card) } : old);
    }
    void refresh();
  };
  const toggleLabel = useMutation4({
    mutationFn: ({ id, applied }) => apiRequest(applied ? "DELETE" : "POST", `/api/projects/cards/${card.id}/labels`, { label_id: id }),
    onSuccess: async (_, { id, applied }) => {
      await queryClient.cancelQueries({ queryKey: ["card-detail", card.id], exact: true });
      const updateLabels = (value) => {
        const remaining = (value.project_card_label || []).filter((entry) => entry.label_id !== id);
        return { ...value, project_card_label: applied ? remaining : [...remaining, { label_id: id }] };
      };
      queryClient.setQueryData(["card-detail", card.id], (old) => ({ ...old, card: updateLabels(old?.card || card) }));
      queryClient.setQueryData(["project-board", boardId], (old) => old ? { ...old, cards: old.cards?.map((item) => item.id === card.id ? updateLabels(item) : item) } : old);
      void refresh();
    },
    onError: reportError
  });
  const saveLabel = useMutation4({
    mutationFn: ({ id, name, color }) => apiRequest(
      id ? "PATCH" : "POST",
      `/api/projects/boards/${boardId}/labels`,
      { ...id ? { id } : {}, name: name.trim(), color }
    ),
    onSuccess: async ({ label }) => {
      await publishLabel(label);
      setEditingLabel(null);
    },
    onError: reportError
  });
  const deleteLabel = useMutation4({
    mutationFn: (id) => apiRequest("DELETE", `/api/projects/boards/${boardId}/labels`, { id }),
    onSuccess: async (_, id) => {
      await publishLabel(null, id);
      if (editingLabel?.id === id) setEditingLabel(null);
    },
    onError: reportError
  });
  const assignmentBusy = useRef5(false);
  const toggleAssignee = useMutation4({
    mutationFn: ({ id, assigned, cardId }) => apiRequest(assigned ? "DELETE" : "POST", `/api/projects/cards/${cardId}/assignees`, { identity_id: id }),
    onSuccess: async (result, { id, assigned, cardId }) => {
      await publishProjectCardAssignee(queryClient, cardId, id, assigned ? null : result.assignee);
      void refresh();
    },
    onError: reportError,
    onSettled: () => {
      assignmentBusy.current = false;
    }
  });
  const assign = (variables) => {
    if (!canAssign || !details.data?.card || assignmentBusy.current) return;
    assignmentBusy.current = true;
    toggleAssignee.mutate({ ...variables, cardId: card.id });
  };
  if (!card) return null;
  const cardDetails = details.data;
  const liveCard = { ...card, ...cardDetails?.card };
  const meetingSource = liveCard.settings?.crm_meeting_source;
  const sourceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const meetingSourceUrl = sourceIdPattern.test(meetingSource?.member_id || "") && sourceIdPattern.test(meetingSource?.meeting_id || "") ? `/members/${meetingSource.member_id}?tab=communications&meeting=${meetingSource.meeting_id}` : null;
  const appliedLabels = liveCard.project_card_label || [];
  const assignees = liveCard.project_card_assignee || [];
  const mentionOptions = taskMentionOptions(members, assignees);
  const boardLabels = [
    ...labels.filter((label) => !Object.hasOwn(labelOverrides, label.id)),
    ...Object.values(labelOverrides).filter(Boolean)
  ];
  const lookupLabel = (id) => Object.hasOwn(labelOverrides, id) ? labelOverrides[id] : boardLabels.find((label) => label.id === id) || getLabelById(id);
  const labelBusy = saveLabel.isPending || deleteLabel.isPending;
  const discussionAccessDenied = details.isError && [401, 403, 404, 410].includes(details.error?.status);
  const discussionCanWrite = Boolean(canEdit && cardDetails?.discussionCanWrite !== false && !discussionAccessDenied);
  const updateCover = async (cover_image) => {
    await onUpdate({ cover_image });
    queryClient.setQueryData(["card-detail", card.id], (old) => ({
      ...old,
      card: { ...old?.card || liveCard, cover_image }
    }));
  };
  const save = async () => {
    if (!canEdit || savePending.current || completion.isPending(card.id)) return;
    savePending.current = true;
    setSaving(true);
    const savingCardId = card.id;
    try {
      const changes = Object.fromEntries([...dirtyFields.current].filter((key) => key !== "list_id" && key !== "is_complete").map((key) => [key, ["start_date", "due_date"].includes(key) ? editedCard[key] || null : editedCard[key]]));
      const descriptionDirty = dirtyFields.current.has("description") || dirtyFields.current.has("description_rich") || descriptionEditor.current?.hasPendingImages?.();
      if (descriptionDirty && descriptionEditor.current?.prepare) {
        const prepared = await descriptionEditor.current.prepare(editedCard.description || "");
        if (prepared && typeof prepared === "object") {
          changes.description = prepared.description;
          changes.description_rich = prepared.description_rich;
        } else if (typeof prepared === "string") {
          changes.description = prepared;
        }
      }
      if (Object.keys(changes).length) await onUpdate(changes);
      if (dirtyFields.current.has("list_id") && editedCard.list_id && editedCard.list_id !== liveCard.list_id) {
        await apiRequest("POST", `/api/projects/cards/${card.id}/move`, { list_id: editedCard.list_id, position: 0 });
      }
      await refresh();
      if (activeCardId.current === savingCardId) onOpenChange(false);
    } catch (error) {
      reportError(error);
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  };
  const deleteCard = async () => {
    if (!canManage || saving || deletePending.current) return;
    deletePending.current = true;
    setDeleting(true);
    setDeleteError("");
    try {
      await onDelete();
      setConfirmDelete(false);
      onOpenChange(false);
    } catch (error) {
      setDeleteError(error?.message || "Could not delete card. Please try again.");
    } finally {
      deletePending.current = false;
      setDeleting(false);
    }
  };
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Dialog, { open, onOpenChange: (nextOpen) => {
    if (!saving && !deletePending.current && !confirmDelete) onOpenChange(nextOpen);
  } }, /* @__PURE__ */ React.createElement(DialogContent, { "data-testid": "card-detail-modal", onEscapeKeyDown: (event) => {
    if (event.target?.closest?.('[data-discussion-popup-open="true"]')) event.preventDefault();
  }, className: "flex max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-[1180px] flex-col gap-0 overflow-hidden rounded-xl p-0" }, /* @__PURE__ */ React.createElement(CardCoverSection, { presentation: "header", cardId: card.id, coverImage: liveCard.cover_image, attachments: cardDetails?.attachments || [], canEdit, onCoverChange: updateCover }), /* @__PURE__ */ React.createElement("div", { className: "flex min-h-0 flex-1 flex-col overflow-y-auto md:grid md:grid-cols-[minmax(0,1.45fr)_minmax(320px,1fr)] md:overflow-hidden" }, /* @__PURE__ */ React.createElement("section", { "aria-label": "Card details", className: "min-w-0 px-5 pb-6 pt-8 md:overflow-y-auto md:px-8" }, /* @__PURE__ */ React.createElement(DialogHeader, { className: "text-left" }, /* @__PURE__ */ React.createElement(DialogTitle, { className: "flex items-start gap-3" }, /* @__PURE__ */ React.createElement("button", { type: "button", role: "checkbox", "aria-label": editedCard.is_complete ? "Reopen card" : "Mark card complete", "aria-checked": Boolean(editedCard.is_complete), "aria-busy": completion.pendingIds.has(card.id), "data-testid": "button-toggle-card-complete", disabled: !canEdit || saving || completion.pendingIds.has(card.id), onClick: () => {
    if (!savePending.current) void completion.toggle(liveCard, canEdit);
  }, className: `mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-default ${editedCard.is_complete ? "border-[#5a7f23] bg-[#5a7f23] text-white" : "border-muted-foreground/50 bg-background text-muted-foreground hover:border-[#5a7f23]"}` }, editedCard.is_complete && /* @__PURE__ */ React.createElement(Check3, { "aria-hidden": "true", className: "h-4 w-4", strokeWidth: 3 })), canEdit ? /* @__PURE__ */ React.createElement(Textarea, { "aria-label": "Card title", "data-testid": "input-card-title", value: editedCard.title || "", disabled: saving, onChange: (event) => editField("title", event.target.value), rows: 2, className: `min-h-[72px] resize-none border-transparent bg-transparent px-2 text-xl md:text-xl font-semibold leading-snug shadow-none focus-visible:border-input ${editedCard.is_complete ? "line-through text-muted-foreground" : ""}` }) : /* @__PURE__ */ React.createElement("span", { className: `py-2 text-xl leading-snug ${liveCard.is_complete ? "line-through text-muted-foreground" : ""}` }, liveCard.title)), /* @__PURE__ */ React.createElement(DialogDescription, { className: "pl-8" }, "Project task details, dates and attachments.")), details.error && /* @__PURE__ */ React.createElement("div", { className: "mt-4" }, /* @__PURE__ */ React.createElement(TaskError, { error: details.error, onRetry: () => details.refetch() })), /* @__PURE__ */ React.createElement("div", { className: "mt-6 space-y-6" }, meetingSourceUrl && /* @__PURE__ */ React.createElement("p", { className: "text-sm" }, /* @__PURE__ */ React.createElement(Link3, { className: "underline underline-offset-2", to: meetingSourceUrl }, "Open source meeting in CRM"), /* @__PURE__ */ React.createElement("span", { className: "ml-2 text-muted-foreground" }, "CRM access required")), /* @__PURE__ */ React.createElement("div", { className: "grid gap-4 sm:grid-cols-2" }, /* @__PURE__ */ React.createElement("div", { className: "space-y-2" }, /* @__PURE__ */ React.createElement(Label, null, "List / task status"), /* @__PURE__ */ React.createElement(Select, { disabled: !canEdit || saving, value: editedCard.list_id || liveCard.list_id, onValueChange: (value) => editField("list_id", value) }, /* @__PURE__ */ React.createElement(SelectTrigger, null, /* @__PURE__ */ React.createElement(SelectValue, null)), /* @__PURE__ */ React.createElement(SelectContent, null, lists.map((list) => /* @__PURE__ */ React.createElement(SelectItem, { key: list.id, value: list.id }, list.name))))), /* @__PURE__ */ React.createElement("div", { className: "space-y-2" }, /* @__PURE__ */ React.createElement(Label, null, "Priority"), /* @__PURE__ */ React.createElement(Select, { disabled: !canEdit || saving, value: editedCard.priority || "none", onValueChange: (value) => editField("priority", value) }, /* @__PURE__ */ React.createElement(SelectTrigger, { "data-testid": "select-priority" }, /* @__PURE__ */ React.createElement(SelectValue, null)), /* @__PURE__ */ React.createElement(SelectContent, null, ["none", "low", "medium", "high", "urgent"].map((priority) => /* @__PURE__ */ React.createElement(SelectItem, { key: priority, value: priority }, priority)))))), /* @__PURE__ */ React.createElement("div", { className: "grid gap-4 sm:grid-cols-2" }, ["start_date", "due_date"].map((key) => /* @__PURE__ */ React.createElement("div", { key, className: "space-y-2" }, /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap items-center gap-2" }, /* @__PURE__ */ React.createElement(Label, { htmlFor: `card-${key}`, className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement(Calendar2, { className: "h-4 w-4 text-muted-foreground" }), key === "start_date" ? "Start date" : "Due date"), key === "due_date" && editedCard.is_complete && /* @__PURE__ */ React.createElement("span", { "data-testid": "card-complete-pill", className: "inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold text-white bg-[#5a7f23]" }, /* @__PURE__ */ React.createElement(Check3, { "aria-hidden": "true", className: "h-3 w-3" }), "Complete")), canEdit ? /* @__PURE__ */ React.createElement(Input, { id: `card-${key}`, type: "date", "data-testid": `input-${key.replace("_", "-")}`, value: editedCard[key] || "", disabled: saving, onChange: (event) => editField(key, event.target.value) }) : /* @__PURE__ */ React.createElement("p", { className: "text-sm" }, dateText(liveCard[key], "MMM d, yyyy") || "Not set")))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(Label, { className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement(Tag, { className: "h-4 w-4 text-muted-foreground" }), "Labels"), /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex flex-wrap items-center gap-2" }, appliedLabels.map((item) => {
    const label = lookupLabel(item.label_id);
    return label && /* @__PURE__ */ React.createElement(Badge, { key: label.id, style: { backgroundColor: label.color }, className: "px-2 py-1 text-white" }, /* @__PURE__ */ React.createElement("button", { disabled: !canEdit || toggleLabel.isPending, onClick: () => toggleLabel.mutate({ id: label.id, applied: true }), "aria-label": canEdit ? `Remove label ${label.name}` : label.name, className: "flex items-center gap-1" }, label.name, canEdit && /* @__PURE__ */ React.createElement(X4, { className: "h-3 w-3" })));
  }), !appliedLabels.some((item) => lookupLabel(item.label_id)) && /* @__PURE__ */ React.createElement("span", { className: "text-sm text-muted-foreground" }, "No labels"), (canEdit || canManageLabels) && /* @__PURE__ */ React.createElement(Button, { variant: "outline", size: "sm", "aria-label": "Add label", "data-testid": "button-add-label", onClick: () => setShowLabelPicker(!showLabelPicker), "aria-expanded": showLabelPicker }, /* @__PURE__ */ React.createElement(Tag, { className: "mr-1.5 h-3.5 w-3.5" }), canEdit ? "Labels" : "Manage labels")), showLabelPicker && (canEdit || canManageLabels) && /* @__PURE__ */ React.createElement("div", { className: "mt-3 rounded-lg border bg-background p-3" }, /* @__PURE__ */ React.createElement("p", { className: "mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground" }, "Board labels"), !boardLabels.length && /* @__PURE__ */ React.createElement("p", { className: "mb-3 text-sm text-muted-foreground" }, "No labels on this board yet.", canManageLabels ? " Create one to organise your cards." : ""), /* @__PURE__ */ React.createElement("div", { className: "space-y-1" }, boardLabels.map((label) => {
    const applied = appliedLabels.some((item) => item.label_id === label.id);
    return /* @__PURE__ */ React.createElement("div", { key: label.id, className: "flex items-center gap-1" }, /* @__PURE__ */ React.createElement(Button, { className: "h-auto min-h-9 flex-1 justify-start gap-2 whitespace-normal text-left", variant: "ghost", size: "sm", disabled: !canEdit || toggleLabel.isPending || labelBusy, onClick: () => toggleLabel.mutate({ id: label.id, applied }), "aria-pressed": applied }, /* @__PURE__ */ React.createElement("span", { className: "h-4 w-6 shrink-0 rounded-sm", style: { backgroundColor: label.color } }), label.name, applied && /* @__PURE__ */ React.createElement(Check3, { className: "ml-auto h-4 w-4 shrink-0" })), canManageLabels && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Button, { variant: "ghost", size: "icon", disabled: labelBusy, "aria-label": `Edit ${label.name}`, onClick: () => setEditingLabel({ id: label.id, name: label.name, color: label.color }) }, /* @__PURE__ */ React.createElement(Pencil3, { className: "h-3.5 w-3.5" })), /* @__PURE__ */ React.createElement(Button, { variant: "ghost", size: "icon", disabled: labelBusy || toggleLabel.isPending, "aria-label": `Delete label ${label.name}`, onClick: () => {
      if (window.confirm(`Delete the board label "${label.name}"? It will be removed from all cards on this board. This cannot be undone.`)) deleteLabel.mutate(label.id);
    } }, /* @__PURE__ */ React.createElement(Trash23, { className: "h-3.5 w-3.5 text-destructive" }))));
  })), canManageLabels && !editingLabel && /* @__PURE__ */ React.createElement(Button, { variant: "outline", size: "sm", className: "mt-3", disabled: labelBusy, "data-testid": "button-create-label", onClick: () => setEditingLabel({ name: "", color: LABEL_COLORS[5] }) }, /* @__PURE__ */ React.createElement(Plus3, { className: "mr-1 h-4 w-4" }), "Create board label"), canManageLabels && editingLabel && /* @__PURE__ */ React.createElement("div", { className: "mt-3 space-y-3 border-t pt-3" }, /* @__PURE__ */ React.createElement(Label, { htmlFor: "board-label-name" }, editingLabel.id ? "Edit board label" : "New board label"), /* @__PURE__ */ React.createElement(Input, { id: "board-label-name", "aria-label": "Label name", value: editingLabel.name, disabled: labelBusy, onChange: (event) => setEditingLabel({ ...editingLabel, name: event.target.value }) }), /* @__PURE__ */ React.createElement("div", { className: "flex flex-wrap gap-2", "aria-label": "Label colours" }, LABEL_COLORS.map((color) => /* @__PURE__ */ React.createElement("button", { key: color, disabled: labelBusy, "aria-label": `Label colour ${color}`, "aria-pressed": editingLabel.color === color, className: `flex h-7 w-7 items-center justify-center rounded border-2 ${editingLabel.color === color ? "border-foreground" : "border-transparent"}`, style: { backgroundColor: color }, onClick: () => setEditingLabel({ ...editingLabel, color }) }, editingLabel.color === color && /* @__PURE__ */ React.createElement(Check3, { className: "h-4 w-4 text-white" })))), /* @__PURE__ */ React.createElement("div", { className: "flex justify-end gap-2" }, /* @__PURE__ */ React.createElement(Button, { size: "sm", variant: "ghost", disabled: labelBusy, onClick: () => setEditingLabel(null) }, "Cancel"), /* @__PURE__ */ React.createElement(Button, { size: "sm", disabled: !editingLabel.name.trim() || labelBusy, "data-testid": "button-save-label", onClick: () => saveLabel.mutate(editingLabel) }, saveLabel.isPending ? "Saving\u2026" : "Save label"))))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(Label, { className: "flex items-center gap-2" }, /* @__PURE__ */ React.createElement(Users, { className: "h-4 w-4 text-muted-foreground" }), "Assignees"), /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex flex-wrap items-center gap-2" }, assignees.map((item) => {
    const member = getMemberById(item.identity_id);
    return /* @__PURE__ */ React.createElement("button", { key: item.identity_id, disabled: !canAssign || !cardDetails?.card || toggleAssignee.isPending, "aria-label": canAssign ? `Unassign ${personName2(member)}` : personName2(member), className: "flex items-center gap-1 rounded-full bg-muted px-3 py-1.5 text-xs", onClick: () => assign({ id: item.identity_id, assigned: true }) }, personName2(member), canAssign && /* @__PURE__ */ React.createElement(X4, { className: "h-3 w-3" }));
  }), !assignees.length && /* @__PURE__ */ React.createElement("span", { className: "text-sm text-muted-foreground" }, "Unassigned"), canAssign && /* @__PURE__ */ React.createElement(Button, { variant: "outline", size: "sm", "aria-label": "Add assignee", "data-testid": "button-add-assignee", "aria-expanded": showMemberPicker, onClick: () => setShowMemberPicker(!showMemberPicker) }, /* @__PURE__ */ React.createElement(Plus3, { className: "h-4 w-4" }))), showMemberPicker && canAssign && /* @__PURE__ */ React.createElement("div", { className: "mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg border p-2" }, !members.length && /* @__PURE__ */ React.createElement("p", { className: "p-2 text-sm text-muted-foreground" }, "No board members available."), members.map((member) => /* @__PURE__ */ React.createElement(Button, { key: member.identity_id, variant: "ghost", size: "sm", className: "h-auto w-full justify-start whitespace-normal", disabled: !cardDetails?.card || toggleAssignee.isPending, "aria-pressed": assignees.some((item) => item.identity_id === member.identity_id), onClick: () => assign({ id: member.identity_id, assigned: assignees.some((item) => item.identity_id === member.identity_id) }) }, personName2(member), assignees.some((item) => item.identity_id === member.identity_id) && /* @__PURE__ */ React.createElement(Check3, { className: "ml-auto h-4 w-4" }))))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(Label, { className: "text-sm font-semibold" }, "Description"), /* @__PURE__ */ React.createElement(
    ProjectDescription_default,
    {
      key: `${card.id}-${open}`,
      ref: descriptionEditor,
      cardId: card.id,
      value: canEdit ? editedCard.description : liveCard.description,
      richValue: canEdit ? editedCard.description_rich : liveCard.settings?.description_rich,
      onChange: (description, descriptionRich) => {
        dirtyFields.current.add("description");
        dirtyFields.current.add("description_rich");
        setEditedCard((draft) => ({ ...draft, description, description_rich: descriptionRich }));
      },
      attachments: cardDetails?.attachments || liveCard.project_card_attachment || [],
      members,
      mentionOptions,
      canEdit,
      disabled: saving
    }
  )), /* @__PURE__ */ React.createElement(
    CardChecklists,
    {
      cardId: card.id,
      boardId: liveCard.board_id || boardId,
      checklists: liveCard.project_card_checklist || [],
      members,
      getMemberById,
      canEdit,
      canAssign,
      canCreateCards,
      refresh
    }
  ), /* @__PURE__ */ React.createElement(CardAttachments, { cardId: card.id, attachments: cardDetails?.attachments || [], coverImage: liveCard.cover_image, canEdit, onCoverChange: updateCover }))), /* @__PURE__ */ React.createElement("aside", { "aria-label": "Comments and activity", className: "min-w-0 border-t bg-muted/40 px-5 py-6 md:overflow-y-auto md:border-l md:border-t-0 md:px-6 md:pt-9" }, /* @__PURE__ */ React.createElement("div", { className: "mb-5 flex flex-wrap items-center justify-between gap-2" }, /* @__PURE__ */ React.createElement("h2", { className: "flex items-center gap-2 text-sm font-semibold" }, /* @__PURE__ */ React.createElement(MessageSquare, { className: "h-4 w-4" }), "Comments and activity"), /* @__PURE__ */ React.createElement(Button, { variant: "outline", size: "sm", "aria-expanded": showActivity, onClick: () => setShowActivity(!showActivity) }, showActivity ? "Hide activity" : "Show activity")), discussionCanWrite && open && /* @__PURE__ */ React.createElement(
    ActivityComposer,
    {
      key: card.id,
      cardId: card.id,
      boardId: liveCard.board_id || boardId,
      members,
      mentionOptions,
      drafts: activityDrafts.current,
      refresh
    }
  ), details.isLoading ? /* @__PURE__ */ React.createElement("div", { role: "status", "aria-label": "Loading comments and activity", className: "space-y-4" }, [0, 1, 2].map((index) => /* @__PURE__ */ React.createElement("div", { key: index, className: "h-20 animate-pulse rounded-lg bg-muted" }))) : /* @__PURE__ */ React.createElement("div", { className: "space-y-5" }, /* @__PURE__ */ React.createElement(
    DiscussionThread,
    {
      comments: cardDetails?.comments || [],
      cardId: card.id,
      boardId: liveCard.board_id || boardId,
      members,
      mentionOptions,
      canWrite: discussionCanWrite,
      drafts: activityDrafts.current,
      refresh
    }
  ), showActivity && /* @__PURE__ */ React.createElement("div", { className: "space-y-4 border-t pt-5" }, /* @__PURE__ */ React.createElement("h3", { className: "flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground" }, /* @__PURE__ */ React.createElement(History, { className: "h-3.5 w-3.5" }), "Activity"), !cardDetails?.activity?.length && /* @__PURE__ */ React.createElement("p", { className: "text-sm text-muted-foreground" }, "No activity recorded yet."), (cardDetails?.activity || []).map((activity) => {
    const actor = getMemberById(activity.identity_id);
    return /* @__PURE__ */ React.createElement("div", { key: activity.id, "data-testid": "card-activity-entry", className: "flex gap-3 text-sm" }, /* @__PURE__ */ React.createElement(Avatar, { className: "h-7 w-7 shrink-0" }, /* @__PURE__ */ React.createElement(AvatarImage, { src: actor?.avatar_url }), /* @__PURE__ */ React.createElement(AvatarFallback, { className: "text-[10px]" }, actor?.first_name?.[0] || "B", actor?.last_name?.[0] || "M")), /* @__PURE__ */ React.createElement("div", { className: "min-w-0" }, /* @__PURE__ */ React.createElement("p", { className: "break-words leading-relaxed" }, /* @__PURE__ */ React.createElement("span", { className: "font-medium" }, personName2(actor)), " ", activityText(activity, lists, getMemberById), "."), /* @__PURE__ */ React.createElement("time", { className: "text-xs text-muted-foreground" }, dateText(activity.created_at))));
  }))))), /* @__PURE__ */ React.createElement(DialogFooter, { className: "shrink-0 gap-2 border-t bg-background px-5 py-4 sm:items-center md:px-8" }, canManage && /* @__PURE__ */ React.createElement(Button, { variant: "ghost", size: "sm", "data-testid": "button-delete-card", className: "text-destructive sm:mr-auto", disabled: saving || deleting, onClick: () => {
    setDeleteError("");
    setConfirmDelete(true);
  } }, /* @__PURE__ */ React.createElement(Trash23, { className: "mr-2 h-4 w-4" }), "Delete card"), /* @__PURE__ */ React.createElement(Button, { variant: "outline", disabled: saving || deleting, onClick: () => onOpenChange(false) }, canEdit ? "Cancel" : "Close"), canEdit && /* @__PURE__ */ React.createElement(Button, { "data-testid": "button-save-card", disabled: !editedCard.title?.trim() || saving || deleting || completion.pendingIds.has(card.id), onClick: save }, saving ? "Saving\u2026" : "Save changes")))), /* @__PURE__ */ React.createElement(AlertDialog, { open: open && confirmDelete, onOpenChange: (nextOpen) => {
    if (!deletePending.current) setConfirmDelete(nextOpen);
  } }, /* @__PURE__ */ React.createElement(AlertDialogContent, { "data-testid": "card-delete-confirmation", className: "w-[calc(100%-2rem)]", onEscapeKeyDown: (event) => {
    if (deletePending.current) event.preventDefault();
  } }, /* @__PURE__ */ React.createElement(AlertDialogHeader, null, /* @__PURE__ */ React.createElement(AlertDialogTitle, null, "Delete card?"), /* @__PURE__ */ React.createElement(AlertDialogDescription, null, "Delete \u201C", liveCard.title, "\u201D? This cannot be undone.")), deleteError && /* @__PURE__ */ React.createElement("p", { role: "alert", className: "text-sm text-destructive" }, deleteError), /* @__PURE__ */ React.createElement(AlertDialogFooter, null, /* @__PURE__ */ React.createElement(AlertDialogCancel, { disabled: deleting, "data-testid": "button-cancel-delete-card" }, "Cancel"), /* @__PURE__ */ React.createElement(AlertDialogAction, { disabled: deleting, "data-testid": "button-confirm-delete-card", className: "bg-destructive text-destructive-foreground hover:bg-destructive/90", onClick: (event) => {
    event.preventDefault();
    void deleteCard();
  } }, deleting ? "Deleting\u2026" : "Delete")))));
}

// client/src/components/projects/ProjectCardTileSummary.jsx
import { AlignLeft, Bell, Check as Check4, CheckSquare as CheckSquare2, Clock, MessageSquare as MessageSquare2, Paperclip } from "lucide-react";
import { format as format4 } from "date-fns";
function readChecklistSummary(card) {
  if (card.checklist_summary && typeof card.checklist_summary.total === "number") {
    return {
      completed: Number(card.checklist_summary.completed) || 0,
      total: Number(card.checklist_summary.total) || 0
    };
  }
  if (Array.isArray(card.project_card_checklist) && card.project_card_checklist.length > 0) {
    let completed = 0;
    let total = 0;
    for (const checklist of card.project_card_checklist) {
      for (const item of checklist.project_checklist_item || []) {
        total += 1;
        if (item.is_complete) completed += 1;
      }
    }
    return { completed, total };
  }
  return { completed: 0, total: 0 };
}
function ProjectCardTileSummary({ card, children, hasUnreadMention = false, compact = false, onToggleComplete, completionPending = false }) {
  const start = readCalendarDate(card.start_date);
  const due = readCalendarDate(card.due_date);
  const overdue = isCardOverdue(card);
  const dateRange = [start, due].filter(Boolean).map((date) => format4(date, "d MMM")).join(" \u2013 ");
  const dateLabel = [
    start && `Starts ${format4(start, "d MMM yyyy")}`,
    due && `Due ${format4(due, "d MMM yyyy")}`,
    card.is_complete ? "Completed" : overdue && "Overdue"
  ].filter(Boolean).join(". ");
  const commentCount = Number(card.project_card_comment?.[0]?.count) || 0;
  const attachmentCount = card.project_card_attachment?.length || 0;
  const checklist = readChecklistSummary(card);
  const checklistComplete = checklist.total > 0 && checklist.completed === checklist.total;
  const checklistLabel = `${checklist.completed} of ${checklist.total} checklist items complete`;
  const hasDescription = Boolean(card.description?.trim());
  const hasMetadata = dateRange || hasUnreadMention || hasDescription || commentCount > 0 || attachmentCount > 0 || checklist.total > 0 || children;
  return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", { className: "flex min-w-0 items-start gap-2 text-sm font-medium" }, onToggleComplete ? /* @__PURE__ */ React.createElement(
    "button",
    {
      type: "button",
      role: "checkbox",
      "aria-label": `${card.is_complete ? "Reopen" : "Complete"} ${card.title}`,
      "aria-checked": Boolean(card.is_complete),
      "aria-busy": completionPending,
      disabled: completionPending,
      "data-testid": `tile-complete-${card.id}`,
      onPointerDown: (event) => event.stopPropagation(),
      onMouseDown: (event) => event.stopPropagation(),
      onTouchStart: (event) => event.stopPropagation(),
      onKeyDown: (event) => event.stopPropagation(),
      onKeyUp: (event) => event.stopPropagation(),
      onClick: (event) => {
        event.stopPropagation();
        if (!completionPending) onToggleComplete();
      },
      className: `flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 ${card.is_complete ? "border-[#5a7f23] bg-[#5a7f23] text-white" : "border-muted-foreground/50"}`
    },
    card.is_complete && /* @__PURE__ */ React.createElement(Check4, { "aria-hidden": "true", className: "h-4 w-4", strokeWidth: 3 })
  ) : card.is_complete && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": "Completed", title: "Completed", className: "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#5a7f23] text-white" }, /* @__PURE__ */ React.createElement(Check4, { "aria-hidden": "true", className: "h-3 w-3", strokeWidth: 3 })), /* @__PURE__ */ React.createElement("span", { className: "min-w-0 [overflow-wrap:anywhere]" }, card.title), compact && hasUnreadMention && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": "Unread mentions", title: "You have unread mentions on this card", className: "shrink-0 text-primary" }, /* @__PURE__ */ React.createElement(Bell, { "aria-hidden": "true", className: "h-3.5 w-3.5" })), compact && overdue && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": "Overdue", title: dateLabel, className: "shrink-0 text-destructive" }, /* @__PURE__ */ React.createElement(Clock, { "aria-hidden": "true", className: "h-3.5 w-3.5" }))), !compact && hasMetadata && /* @__PURE__ */ React.createElement("div", { className: "mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground" }, dateRange && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": dateLabel, title: dateLabel, "data-testid": "tile-date-badge", className: `inline-flex max-w-full items-center gap-1 rounded px-1.5 py-1 font-medium ${card.is_complete ? "bg-[#5a7f23] text-white" : overdue ? "bg-[#c62828] text-white" : "bg-secondary text-secondary-foreground"}` }, /* @__PURE__ */ React.createElement(Clock, { "aria-hidden": "true", className: "h-3.5 w-3.5 shrink-0" }), /* @__PURE__ */ React.createElement("span", null, dateRange)), hasUnreadMention && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": "Unread mentions", title: "You have unread mentions on this card", "data-testid": "tile-mention-badge", className: "inline-flex items-center rounded-full bg-primary/10 px-2 py-1 text-primary" }, /* @__PURE__ */ React.createElement(Bell, { "aria-hidden": "true", className: "h-3.5 w-3.5" })), hasDescription && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": "Has description", title: "Has description" }, /* @__PURE__ */ React.createElement(AlignLeft, { "aria-hidden": "true", className: "h-3.5 w-3.5" })), commentCount > 0 && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": `${commentCount} ${commentCount === 1 ? "comment" : "comments"}`, title: `${commentCount} ${commentCount === 1 ? "comment" : "comments"}`, className: "inline-flex items-center gap-1" }, /* @__PURE__ */ React.createElement(MessageSquare2, { "aria-hidden": "true", className: "h-3.5 w-3.5 shrink-0" }), /* @__PURE__ */ React.createElement("span", null, commentCount)), attachmentCount > 0 && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": `${attachmentCount} ${attachmentCount === 1 ? "attachment" : "attachments"}`, title: `${attachmentCount} ${attachmentCount === 1 ? "attachment" : "attachments"}`, className: "inline-flex items-center gap-1" }, /* @__PURE__ */ React.createElement(Paperclip, { "aria-hidden": "true", className: "h-3.5 w-3.5 shrink-0" }), /* @__PURE__ */ React.createElement("span", null, attachmentCount)), checklist.total > 0 && /* @__PURE__ */ React.createElement("span", { role: "img", "aria-label": checklistLabel, title: checklistLabel, "data-testid": "tile-checklist-badge", className: `inline-flex items-center gap-1 ${checklistComplete ? "rounded bg-[#5a7f23] px-1.5 py-0.5 font-medium text-white" : ""}` }, /* @__PURE__ */ React.createElement(CheckSquare2, { "aria-hidden": "true", className: "h-3.5 w-3.5 shrink-0" }), /* @__PURE__ */ React.createElement("span", null, checklist.completed, "/", checklist.total)), children));
}
export {
  ProjectCardTileSummary as Summary,
  CardDetailModal as default
};

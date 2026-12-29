import { Badge } from "@/components/ui/badge";
import { PRIORITIES, STATUSES, labelOf } from "@shared/platformSupport.js";

const STATUS_CLASS = {
  open: "bg-blue-100 text-blue-800",
  in_progress: "bg-warning/10 text-warning",
  resolved: "bg-green-100 text-green-800",
  closed: "bg-slate-100 text-slate-800",
};

export const StatusBadge = ({ status }) => <Badge className={STATUS_CLASS[status]}>{labelOf(STATUSES, status)}</Badge>;

export const PriorityBadge = ({ priority }) => (
  <Badge variant={priority === "urgent" || priority === "high" ? "destructive" : "outline"}>
    {labelOf(PRIORITIES, priority)}
  </Badge>
);

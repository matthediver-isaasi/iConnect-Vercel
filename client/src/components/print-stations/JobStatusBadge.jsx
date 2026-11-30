import { Badge } from "@/components/ui/badge";
import { jobStatusLabel } from "@/lib/printStations";

const CLASSES = {
  PRINTED: "border-green-300 bg-green-100 text-green-800 dark:border-green-800 dark:bg-green-900 dark:text-green-100",
  FAILED: "border-red-300 bg-red-100 text-red-800 dark:border-red-800 dark:bg-red-900 dark:text-red-100",
  CANCELLED: "border-border bg-muted text-muted-foreground",
  RETRY_WAITING: "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-800 dark:bg-amber-900 dark:text-amber-100",
};
const PENDING_CLASS = "border-sky-300 bg-sky-100 text-sky-900 dark:border-sky-800 dark:bg-sky-900 dark:text-sky-100";

export function JobStatusBadge({ status, prefix = "", testId }) {
  return (
    <Badge variant="outline" className={CLASSES[status] || PENDING_CLASS} data-testid={testId}>
      {prefix}{jobStatusLabel(status)}
    </Badge>
  );
}

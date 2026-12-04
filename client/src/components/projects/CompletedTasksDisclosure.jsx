import { ChevronDown } from "lucide-react";

export default function CompletedTasksDisclosure({
  expanded,
  count,
  onToggle,
  controlsId,
  listName,
  disabled = false,
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={controlsId}
      aria-label={`Completed tasks for ${listName}, ${count} ${count === 1 ? "task" : "tasks"}, ${expanded ? "expanded" : "collapsed"}`}
      data-testid={`completed-toggle-${controlsId}`}
      disabled={disabled}
      onClick={onToggle}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
    >
      <ChevronDown
        aria-hidden="true"
        className={`h-4 w-4 shrink-0 transition-transform ${expanded ? "" : "-rotate-90"}`}
      />
      <span>Completed tasks</span>
      <span className="ml-auto tabular-nums text-xs">{count}</span>
    </button>
  );
}

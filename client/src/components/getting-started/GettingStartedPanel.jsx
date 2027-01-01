import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Circle, Eye, MinusCircle, Rocket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import PreviewMemberDialog from "./PreviewMemberDialog";
import RemoveSampleContent from "./RemoveSampleContent";
import { tourForPath } from "@shared/standardTours.js";

// Admin screens sit outside the portal's routes, so they need a full load.
function GetStarted({ task }) {
  const content = <>Get started <ArrowRight className="ml-1 h-4 w-4" /></>;
  return (
    <Button asChild variant="ghost" size="sm">
      {task.link.startsWith("/admin/")
        ? <a href={task.link} aria-label={`Get started: ${task.label}`} data-testid={`link-task-${task.key}`}>{content}</a>
        : <Link to={task.link} aria-label={`Get started: ${task.label}`} data-testid={`link-task-${task.key}`}>{content}</Link>}
    </Button>
  );
}

function Task({ task, update }) {
  const Icon = task.done ? CheckCircle2 : task.skipped ? MinusCircle : Circle;
  const act = (action) => update.mutate({ action, taskKey: task.key });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5" data-testid={`task-${task.key}`}>
      <span className="flex min-w-0 items-center gap-3">
        <Icon aria-hidden="true" className={`h-5 w-5 shrink-0 ${task.done ? "text-green-700" : "text-muted-foreground"}`} />
        <span className={`text-sm ${task.done || task.skipped ? "text-muted-foreground" : "font-medium"}`}>
          {task.label}
          <span className="sr-only">{task.done ? " (completed)" : task.skipped ? " (skipped)" : " (to do)"}</span>
        </span>
      </span>
      {!task.done && (
        <span className="ml-auto flex items-center gap-1">
          {task.skipped ? (
            <>
              <span className="text-xs text-muted-foreground">Skipped</span>
              <Button variant="ghost" size="sm" onClick={() => act("unskip")} disabled={update.isPending}>Undo</Button>
            </>
          ) : (
            <>
              {!task.essential && (
                <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => act("skip")}
                  disabled={update.isPending} aria-label={`Skip: ${task.label}`} data-testid={`button-skip-${task.key}`}>
                  Skip
                </Button>
              )}
              {task.link && tourForPath(task.link) && (
                <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
                  <Link to={`${task.link}?tour=${tourForPath(task.link).key}`} aria-label={`Show me: ${task.label}`}
                    data-testid={`link-show-${task.key}`}>
                    Show me
                  </Link>
                </Button>
              )}
              {task.link && <GetStarted task={task} />}
            </>
          )}
        </span>
      )}
    </li>
  );
}

/**
 * `variant="banner"` sits above page content and can be minimised or dismissed;
 * `variant="page"` is the permanent guidance reached from the admin menu.
 */
export default function GettingStartedPanel({ guide, update, variant = "banner", previewOpen, onPreviewOpenChange }) {
  const [ownPreview, setOwnPreview] = useState(false);
  const preview = previewOpen ?? ownPreview;
  const setPreview = onPreviewOpenChange || setOwnPreview;
  const banner = variant === "banner";
  const { progress, complete } = guide;
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 100;
  const minimised = banner && guide.minimised;
  const toggle = () => update.mutate({ action: "minimise", minimised: !guide.minimised });
  const summary = `${progress.done} of ${progress.total} tasks completed`;
  const heading = complete ? "You're ready to go!" : "Let's bring your workspace to life.";

  if (banner && guide.dismissed) return null;

  const dismiss = banner && complete && (
    <Button size="sm" onClick={() => update.mutate({ action: "dismiss" })} disabled={update.isPending} data-testid="button-dismiss-guide">
      Dismiss
    </Button>
  );

  if (minimised) {
    return (
      <section style={ICONNECT_BRAND} aria-label="Getting started" data-testid="getting-started-minimised"
        className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-card py-2 pl-4 pr-12 text-card-foreground sm:pr-4">
        <Rocket aria-hidden="true" className="h-4 w-4 text-primary" />
        <span className="text-sm font-medium">{complete ? heading : "Getting started"}</span>
        <Progress value={percent} className="h-1.5 w-24 sm:w-48" aria-label={summary} />
        <span className="text-xs text-muted-foreground">{progress.done}/{progress.total}</span>
        <span className="ml-auto flex gap-1">
          <Button variant="ghost" size="sm" onClick={toggle} data-testid="button-expand-guide">
            {complete ? "Show" : "Continue setup"} <ChevronDown className="ml-1 h-4 w-4" />
          </Button>
          {dismiss}
        </span>
      </section>
    );
  }

  return (
    <section style={ICONNECT_BRAND} aria-label="Getting started" data-testid="getting-started-guide"
      className={`shrink-0 rounded-xl border bg-card p-4 text-card-foreground shadow-sm sm:p-5 ${banner ? "m-3 md:m-4" : ""}`}>
      <div className="flex items-start gap-3">
        <Rocket aria-hidden="true" className="mt-0.5 h-6 w-6 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{heading}</h2>
          <p className="text-sm text-muted-foreground">
            {complete
              ? "Your iConnect workspace is ready for you to make the most of it. Keep exploring, connecting and building your member community."
              : "Complete a few simple steps to make iConnect your own."}
          </p>
        </div>
        {banner && (
          <Button variant="ghost" size="icon" className="mr-6 sm:mr-0" onClick={toggle} aria-label="Minimise getting started" data-testid="button-minimise-guide">
            <ChevronUp className="h-5 w-5" />
          </Button>
        )}
      </div>

      <Progress value={percent} className="mt-4" aria-label={summary} />
      <div className="mt-2 flex justify-between gap-3 text-sm text-muted-foreground">
        <span data-testid="text-guide-progress">
          {summary} · {progress.outstanding} to go{progress.skipped ? ` · ${progress.skipped} skipped` : ""}
        </span>
        <span>{percent}%</span>
      </div>

      <ul className="mt-3 border-t pt-2" data-tour="guide-tasks">
        {guide.tasks.map((task) => <Task key={task.key} task={task} update={update} />)}
      </ul>
      {update.isError && <p role="alert" className="mt-2 text-sm text-destructive">{update.error.message}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
        <Button variant="outline" size="sm" onClick={() => setPreview(true)} data-testid="button-preview-member" data-tour="guide-preview">
          <Eye className="mr-2 h-4 w-4" /> Preview member experience
        </Button>
        <RemoveSampleContent present={guide.sampleContentPresent} />
        <span className="ml-auto">{dismiss}</span>
      </div>
      <PreviewMemberDialog open={preview} onOpenChange={setPreview} />
    </section>
  );
}

import { useEffect, useState } from "react";
import { Progress } from "@/components/ui/progress";

const SETUP = [
  "Your organisation and administrator account",
  "Roles and permissions",
  "Website menus and header",
  "Your email sending address",
];

/**
 * Setup is a single request that reports no intermediate steps, so this shows
 * that time is passing without claiming any particular step has finished.
 */
export default function WorkspaceProgress() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  // Keeps moving but never reaches the end before the server answers.
  const value = Math.round(95 * (1 - Math.exp(-(seconds + 1) / 25)));

  return (
    <div className="space-y-4" data-testid="panel-workspace-progress">
      <Progress value={value} aria-label="Setting up your workspace" />
      <div className="text-sm text-muted-foreground">
        <p>We're setting up:</p>
        <ul className="mt-1 list-disc pl-5">
          {SETUP.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </div>
      <p className="text-center text-sm text-muted-foreground" role="status" data-testid="text-workspace-progress-note">
        {seconds < 45
          ? "This can take a minute or so. Please keep this page open."
          : "Still working. Please don't refresh or close this page."}
      </p>
      <p className="text-center text-xs text-muted-foreground" aria-hidden="true" data-testid="text-workspace-elapsed">
        {seconds} seconds
      </p>
    </div>
  );
}

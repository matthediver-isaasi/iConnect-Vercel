/** Creates the sample content a batch at a time, showing how far it has got. */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

const PAUSE_MS = 2000;

async function step(action) {
  const resp = await fetch("/api/admin/onboarding", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ action }),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(json.error || "Sample content could not be created just now.");
  return json.job;
}

export default function SampleContentProgress({ initialJob, onContinue }) {
  const [job, setJob] = useState(initialJob);
  const [failure, setFailure] = useState("");
  const current = useRef(null);
  const finish = useRef(onContinue);
  finish.current = onContinue;

  /** One loop at a time; leaving the screen stops it (the server finishes the job). */
  const drive = useCallback(async (first) => {
    const loop = { stopped: false };
    current.current = loop;
    setFailure("");
    try {
      let next = await step(first);
      while (!loop.stopped) {
        setJob(next);
        if (!next || next.status === "complete" || next.status === "cancelled") { finish.current(); return; }
        if (next.status === "failed") { setFailure(next.error); return; }
        const done = next.done;
        next = await step("run_sample_content");
        if (next?.done === done) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
      }
    } catch (error) {
      if (!loop.stopped) setFailure(error.message);
    }
  }, []);

  useEffect(() => {
    drive(initialJob?.status === "failed" ? "retry_sample_content" : "run_sample_content");
    return () => { current.current.stopped = true; };
  }, [drive, initialJob]);

  return (
    <div className="space-y-3" data-testid="panel-sample-progress">
      <h1 className="text-lg font-semibold">Adding your sample content</h1>
      <Progress value={job?.total ? (job.done / job.total) * 100 : 0} aria-label="Sample content progress" />
      {failure ? (
        <>
          <p className="text-sm text-destructive" role="alert" data-testid="text-sample-error">{failure}</p>
          <p className="text-sm text-muted-foreground">Your setup is saved. We will keep trying in the background.</p>
          <div className="flex flex-col gap-2">
            <Button onClick={() => drive("retry_sample_content")} data-testid="button-sample-retry">Try again</Button>
            <Button variant="outline" onClick={onContinue} data-testid="button-sample-continue">Continue to your workspace</Button>
          </div>
        </>
      ) : (
        <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" />
          {job?.total ? `${job.done} of ${job.total} done` : "Getting ready"}
        </p>
      )}
      {!failure && (
        <p className="text-sm text-muted-foreground" data-testid="text-sample-estimate">
          This usually takes 1 to 2 minutes. Please keep this page open.
        </p>
      )}
    </div>
  );
}

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { readJson } from "@/hooks/useGettingStarted";

const TYPES = { event: "Event", blog_post: "Article", resource: "Resource", member: "Member", organization: "Organisation", file: "File", speaker: "Speaker", event_sponsor: "Sponsor", complex_event: "Conference", lms_course: "Course", member_group: "Member group",
  form: "Form or survey", email_template: "Email template", email_campaign: "Newsletter or campaign",
  workflow: "Workflow", offline_award: "Recognition award", external_writer: "Publication author",
  article_brief: "Publication brief", fundraising_campaign: "Fundraising campaign", job_posting: "Job vacancy",
  vacancy: "Volunteer opportunity", opportunity: "Sales opportunity", opportunity_stage: "Pipeline stage",
  sales_quote: "Proposal", project_board: "Project board",
};
const ENDPOINT = "/api/admin/sample-content";

export default function RemoveSampleContent({ present }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [saving, setSaving] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const samples = useQuery({
    queryKey: ["sample-content"],
    queryFn: async () => readJson(await fetch(ENDPOINT, { credentials: "include" })),
    enabled: open && !result,
    staleTime: 0,
  });

  const run = async (options) => readJson(await fetch(ENDPOINT, { credentials: "include", ...options }));

  const remove = async () => {
    setRemoving(true);
    setError("");
    try {
      setResult(await run({ method: "DELETE" }));
      queryClient.invalidateQueries();
    } catch (err) {
      setError(err.message);
    } finally {
      setRemoving(false);
    }
  };

  const keep = async (item) => {
    setSaving(item.id);
    setError("");
    try {
      await run({
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: item.type, id: item.id, kept: !item.kept }),
      });
      await samples.refetch();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving("");
    }
  };

  const change = (next) => {
    if (removing) return;
    setOpen(next);
    if (!next) { setResult(null); setError(""); }
  };

  const removed = result
    ? Object.entries(result.removed || {}).reduce((sum, [type, count]) => (type === "file" ? sum : sum + count), 0)
    : 0;
  const files = result?.removed?.file || 0;
  const items = samples.data?.items || [];

  return (
    <>
      {present && (
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)} data-testid="button-remove-sample-content">
          <Trash2 className="mr-2 h-4 w-4" /> Remove sample content
        </Button>
      )}
      <AlertDialog open={open} onOpenChange={change}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{result ? "Sample content removal finished" : "Remove sample content?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {result
                ? `${removed} sample ${removed === 1 ? "record was" : "records were"} removed${files ? `, with ${files} sample ${files === 1 ? "file" : "files"}` : ""}.`
                : "This removes the example records we added, along with their own files and activity records. Anything you choose to keep, have edited, or your own data depends on stays. Kept items are still samples, so nothing is ever sent or charged for them. This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {!result && samples.isLoading && <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading sample items" />}
          {!result && samples.isError && <p role="alert" className="text-sm text-destructive">{samples.error.message}</p>}
          {!result && items.length > 0 && (
            <ul className="max-h-56 space-y-1 overflow-y-auto text-sm" data-testid="list-sample-items">
              {items.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2">
                  <span>{TYPES[item.type] || "Record"}: {item.name}</span>
                  {samples.data.keepAvailable && (
                    <Button
                      variant={item.kept ? "secondary" : "outline"}
                      size="sm"
                      aria-pressed={item.kept}
                      disabled={removing || !!saving}
                      onClick={() => keep(item)}
                      data-testid={`button-keep-sample-${item.id}`}
                    >
                      {saving === item.id && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}
                      {item.kept ? "Keeping" : "Keep this"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {result?.kept?.length > 0 && (
            <div className="max-h-56 overflow-y-auto text-sm" data-testid="list-sample-kept">
              <p className="font-medium">Kept:</p>
              <ul className="list-disc pl-5">
                {result.kept.map((item, index) => (
                  <li key={index}>{TYPES[item.type] || "Record"}: {item.name} — {item.reason}</li>
                ))}
              </ul>
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removing}>{result ? "Close" : "Cancel"}</AlertDialogCancel>
            {!result && (
              <Button variant="destructive" onClick={remove} disabled={removing || !!saving} data-testid="button-confirm-remove-sample">
                {removing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Remove sample content
              </Button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

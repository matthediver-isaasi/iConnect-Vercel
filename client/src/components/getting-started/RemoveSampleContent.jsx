import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { readJson } from "@/hooks/useGettingStarted";

const TYPES = { event: "Event", blog_post: "Article", resource: "Resource", member: "Member", organization: "Organisation" };

export default function RemoveSampleContent({ present }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const remove = async () => {
    setRemoving(true);
    setError("");
    try {
      setResult(await readJson(await fetch("/api/admin/sample-content", { method: "DELETE", credentials: "include" })));
      queryClient.invalidateQueries();
    } catch (err) {
      setError(err.message);
    } finally {
      setRemoving(false);
    }
  };

  const change = (next) => {
    if (removing) return;
    setOpen(next);
    if (!next) { setResult(null); setError(""); }
  };

  const removed = result ? Object.values(result.removed || {}).reduce((sum, count) => sum + count, 0) : 0;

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
                ? `${removed} sample ${removed === 1 ? "record was" : "records were"} removed.`
                : "This removes the example records we added. Anything your own data depends on, or that you have edited, is kept. This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {result?.kept?.length > 0 && (
            <div className="max-h-48 overflow-y-auto text-sm" data-testid="list-sample-kept">
              <p className="font-medium">Kept (you can delete these yourself):</p>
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
              <Button variant="destructive" onClick={remove} disabled={removing} data-testid="button-confirm-remove-sample">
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

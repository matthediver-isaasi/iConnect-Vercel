import { useRef, useState } from "react";
import { FileText, Loader2, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { LIMITS } from "@shared/platformSupport.js";

export default function AttachmentPicker({ files, onChange, upload, onBusy }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  const add = async (list) => {
    const chosen = Array.from(list || []);
    if (!chosen.length) return;
    if (files.length + chosen.length > LIMITS.files) {
      toast({ title: `Attach up to ${LIMITS.files} files`, variant: "destructive" });
      input.current.value = "";
      return;
    }
    setBusy(true);
    onBusy?.(true);
    let next = files;
    try {
      for (const file of chosen) {
        next = [...next, await upload(file)];
        onChange(next);
      }
    } catch (error) {
      toast({ title: "Upload failed", description: error.message, variant: "destructive" });
    } finally {
      setBusy(false);
      onBusy?.(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input ref={input} type="file" multiple className="hidden" onChange={(e) => add(e.target.files)}
        data-testid="input-support-file" />
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}
        data-testid="button-support-attach">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
        Attach files
      </Button>
      {files.map((file) => (
        <span key={file.path} className="flex max-w-[220px] items-center gap-1 rounded-md border px-2 py-1 text-xs">
          <FileText className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{file.name}</span>
          <button type="button" aria-label={`Remove ${file.name}`} onClick={() => onChange(files.filter((f) => f !== file))}>
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      ))}
    </div>
  );
}

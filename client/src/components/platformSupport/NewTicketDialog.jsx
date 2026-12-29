import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { LIMITS, PRIORITIES, TICKET_TYPES } from "@shared/platformSupport.js";
import AttachmentPicker from "./AttachmentPicker";
import { uploadAttachment, workspaceCall } from "./api";

const EMPTY = { type: "general", priority: "normal", subject: "", description: "", attachments: [] };

function Choice({ label, value, options, onChange, testId }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label} data-testid={testId}><SelectValue /></SelectTrigger>
        <SelectContent style={ICONNECT_BRAND}>
          {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

export default function NewTicketDialog({ open, onOpenChange, onCreated }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const { toast } = useToast();
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));

  useEffect(() => { if (open) setForm(EMPTY); }, [open]);

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { ticket } = await workspaceCall("/api/admin/platform-support", "POST", form);
      onCreated(ticket);
    } catch (error) {
      toast({ title: "Could not send your request", description: error.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" style={ICONNECT_BRAND}>
        <DialogHeader><DialogTitle>New support request</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Choice label="Type" value={form.type} options={TICKET_TYPES} onChange={set("type")} testId="select-support-type" />
            <Choice label="Priority" value={form.priority} options={PRIORITIES} onChange={set("priority")} testId="select-support-priority" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="support-subject">Subject</Label>
            <Input id="support-subject" value={form.subject} maxLength={LIMITS.subject} required
              onChange={(e) => set("subject")(e.target.value)} data-testid="input-support-subject" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="support-description">Description</Label>
            <Textarea id="support-description" rows={6} value={form.description} maxLength={LIMITS.text} required
              onChange={(e) => set("description")(e.target.value)} data-testid="input-support-description" />
          </div>
          <AttachmentPicker files={form.attachments} onChange={set("attachments")} onBusy={setUploading}
            upload={(file) => uploadAttachment(workspaceCall, "/api/admin/platform-support/upload", file)} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving || uploading || !form.subject.trim() || !form.description.trim()}
              data-testid="button-submit-support">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Send request
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

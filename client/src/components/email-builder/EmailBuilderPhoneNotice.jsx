import { Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";

/** Shown in the builder's dialog on phones, which are too narrow to design an email on. */
export default function EmailBuilderPhoneNotice({ onBack }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center" data-testid="panel-builder-phone-notice">
      <Monitor aria-hidden="true" className="h-12 w-12 text-muted-foreground" />
      <DialogTitle>Use a larger screen</DialogTitle>
      <DialogDescription>
        The visual email builder needs more room than a phone. Save your work, then design the email on a tablet or computer.
      </DialogDescription>
      <Button type="button" onClick={onBack} data-testid="button-builder-phone-back">Go back</Button>
    </div>
  );
}

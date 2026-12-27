import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { normalizeMemberLanding } from "@shared/memberLanding.js";
import { readJson } from "@/hooks/useGettingStarted";

/** Uses the existing view-as-member session; "Return to Admin" brings you back. */
export default function PreviewMemberDialog({ open, onOpenChange }) {
  const [search, setSearch] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const options = useQuery({
    queryKey: ["getting-started-preview", search],
    enabled: open,
    retry: false,
    gcTime: 0,
    queryFn: async () => readJson(await fetch(
      `/api/admin/onboarding-checklist?view=preview-members&search=${encodeURIComponent(search)}`,
      { credentials: "include" },
    )),
  });

  const start = async (memberId) => {
    setStarting(true);
    setError("");
    try {
      const data = await readJson(await fetch("/api/auth/masquerade", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId, returnUrl: window.location.pathname }),
      }));
      window.location.href = normalizeMemberLanding(data.landingUrl);
    } catch (err) {
      setError(err.message);
      setStarting(false);
    }
  };

  const sample = options.data?.sample;
  const members = options.data?.members || [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Preview member experience</DialogTitle>
          <DialogDescription>
            See your workspace as a member does, with ordinary member permissions. Choose
            "Return to Admin" at the top of the page when you're done.
          </DialogDescription>
        </DialogHeader>
        {(error || options.error) && (
          <Alert variant="destructive"><AlertDescription>{error || options.error.message}</AlertDescription></Alert>
        )}
        {options.isLoading && <Loader2 className="mx-auto h-5 w-5 animate-spin" />}
        {sample && (
          <Button onClick={() => start(sample.id)} disabled={starting} data-testid="button-preview-sample">
            {starting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Preview as {sample.name} (Sample)
          </Button>
        )}
        {options.data && !sample && (
          <div className="space-y-2">
            <Input
              aria-label="Search members"
              placeholder="Search members"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {members.map((member) => (
              <Button
                key={member.id}
                variant="outline"
                className="h-auto w-full justify-between gap-2 py-2"
                disabled={starting}
                onClick={() => start(member.id)}
                data-testid={`button-preview-member-${member.id}`}
              >
                <span>{member.name}</span>
                <span className="truncate text-xs text-muted-foreground">{member.email}</span>
              </Button>
            ))}
            {!members.length && (
              <p className="text-sm text-muted-foreground" data-testid="text-preview-no-members">
                {search ? "No members match your search. " : "Add a member with ordinary member permissions first. "}
                <a className="underline" href="/MemberRoleAssignment">Add a member</a>
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

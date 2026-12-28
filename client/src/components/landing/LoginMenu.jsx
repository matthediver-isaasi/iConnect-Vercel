import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ShieldCheck, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { memberLoginUrl } from "@/lib/memberLoginUrl";

/** "Log in" on the sales website: administrators here, members on their organisation's own site. */
export default function LoginMenu() {
  const [asking, setAsking] = useState(false);
  const [address, setAddress] = useState("");
  const [problem, setProblem] = useState(false);

  const submit = (event) => {
    event.preventDefault();
    const url = memberLoginUrl(address);
    if (url) window.location.assign(url);
    else setProblem(true);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" data-testid="button-login-menu">
            Log in <ChevronDown className="ml-1 h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" style={ICONNECT_BRAND}>
          <DropdownMenuItem className="cursor-pointer gap-2" onSelect={() => setAsking(true)} data-testid="menu-member-login">
            <Users className="h-4 w-4" /> Member login
          </DropdownMenuItem>
          <DropdownMenuItem asChild className="cursor-pointer gap-2">
            <Link to="/admin/login" data-testid="link-login"><ShieldCheck className="h-4 w-4" /> Admin login</Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="max-w-md" style={ICONNECT_BRAND}>
          <DialogHeader>
            <DialogTitle>Member login</DialogTitle>
            <DialogDescription>Members sign in on their organisation’s own site. Enter its web address.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3" noValidate>
            <Label htmlFor="organisation-address">Organisation web address</Label>
            <Input id="organisation-address" data-testid="input-organisation-address" autoComplete="url" autoCapitalize="none" spellCheck={false}
              placeholder="yourorganisation.iconn.app" value={address} aria-invalid={problem}
              onChange={(e) => { setAddress(e.target.value); setProblem(false); }} />
            {problem
              ? <p role="alert" className="text-sm text-destructive">Enter a web address such as yourorganisation.iconn.app</p>
              : <p className="text-xs text-muted-foreground">Not sure? It’s in the emails your organisation sends you.</p>}
            <Button type="submit" className="w-full" data-testid="button-member-continue">Continue</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

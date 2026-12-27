import { Loader2 } from "lucide-react";

/** The title block of an /admin page; AdminShell draws the frame around it. */
export default function AdminPageShell({ title, intro, loading, children }) {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">{title}</h1>
        {intro && <p className="mt-2 text-muted-foreground">{intro}</p>}
      </div>
      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
      ) : children}
    </div>
  );
}

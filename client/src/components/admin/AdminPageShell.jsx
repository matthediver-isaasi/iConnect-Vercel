import { Link } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { ICONNECT_BRAND, ICONNECT_LOGO } from "@/lib/iconnectBrand";

/** The shared frame of an /admin page: iConnect header, way back, title. */
export default function AdminPageShell({ title, intro, loading, children }) {
  return (
    <div className="min-h-screen bg-muted/40 text-foreground" style={ICONNECT_BRAND}>
      <header className="sticky top-0 z-50 border-b bg-background">
        <div className="mx-auto flex h-16 max-w-5xl items-center gap-4 px-4">
          <div className="flex items-center gap-2">
            <img src={ICONNECT_LOGO} alt="" className="h-8 w-8" />
            <span className="text-xl font-bold">iConnect</span>
          </div>
          <div className="h-8 w-px bg-border" />
          <Link to="/admin/dashboard" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground" data-testid="link-back">
            <ArrowLeft className="h-4 w-4" /> Admin home
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-6 px-4 py-8">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">{title}</h1>
          {intro && <p className="mt-2 text-muted-foreground">{intro}</p>}
        </div>
        {loading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
        ) : children}
      </main>
    </div>
  );
}

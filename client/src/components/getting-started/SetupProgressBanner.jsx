import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ICONNECT_BRAND } from "@/lib/iconnectBrand";
import { platformDomain } from "@shared/platformHost.js";

const readCollapsed = (key) => {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
};

/**
 * Unfinished setup, shown across the portal and /admin to administrators. It can
 * be rolled up but not dismissed; it leaves only when every step is done.
 * `enabled` must be false for members, visitors and member previews.
 * `onContinue` replaces the trip to the dashboard; null hides the button.
 */
const openAdminDashboard = () => {
  window.location.href = `https://${platformDomain(window.location.hostname)}/admin/dashboard`;
};

export default function SetupProgressBanner({ memberId, enabled, path, onContinue = openAdminDashboard }) {
  const storageKey = `setup-banner-collapsed:${memberId}`;
  const [collapsed, setCollapsed] = useState(() => readCollapsed(storageKey));
  const { data, refetch } = useQuery({
    queryKey: ["setup-progress", memberId],
    enabled: Boolean(enabled && memberId),
    queryFn: async () => {
      const response = await fetch("/api/admin/onboarding-checklist?view=progress", { credentials: "include" });
      return response.ok ? response.json() : null;
    },
    retry: false,
    staleTime: 30_000,
  });
  const progress = enabled ? data?.progress : null;
  const unfinished = Boolean(progress && progress.done < progress.total);

  // A step finished on the previous page shows on the next one.
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current === path) return;
    lastPath.current = path;
    if (unfinished) refetch();
  }, [path, unfinished, refetch]);

  if (!unfinished) return null;

  const percent = Math.round((progress.done / progress.total) * 100);
  const toggle = () => {
    setCollapsed(!collapsed);
    try { localStorage.setItem(storageKey, collapsed ? "0" : "1"); } catch { /* private browsing */ }
  };
  const Chevron = collapsed ? ChevronDown : ChevronUp;

  return (
    <section
      aria-label="Workspace setup progress"
      className="flex-shrink-0 border-b bg-card text-foreground"
      style={ICONNECT_BRAND}
      data-testid="banner-setup-progress"
      data-tour="setup-progress"
    >
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 ${collapsed ? "py-1" : "py-3"}`}>
        <p className={`font-semibold ${collapsed ? "text-xs" : "text-sm"}`}>
          {collapsed ? "Setup" : "Finish setting up your workspace"}
        </p>
        <div className="flex min-w-40 flex-1 items-center gap-3">
          <Progress value={percent} className={`max-w-md ${collapsed ? "h-1" : "h-2"}`} aria-label="Setup steps completed" />
          <span className="whitespace-nowrap text-xs text-muted-foreground" data-testid="text-setup-progress">
            {progress.done} of {progress.total} steps &middot; {percent}%
          </span>
        </div>
        {!collapsed && onContinue && (
          <Button
            size="sm"
            onClick={onContinue}
            data-testid="button-continue-setup"
          >
            Continue setup
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className={collapsed ? "h-6 w-6" : "h-8 w-8"}
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Show setup banner" : "Roll up setup banner"}
          data-testid="button-toggle-setup-banner"
        >
          <Chevron className="h-4 w-4" />
        </Button>
      </div>
    </section>
  );
}

import { useLocation, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { useGettingStarted } from "@/hooks/useGettingStarted";
import GettingStartedPanel from "@/components/getting-started/GettingStartedPanel";

export default function GettingStarted() {
  const { memberInfo } = useMemberAccess();
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const enabled = Boolean((memberInfo?.isAdmin || memberInfo?.hasTenantUserLink) && !memberInfo?.isMasquerading);
  const { guide, isLoading, isError, refetch, update } = useGettingStarted({ memberId: memberInfo?.id, enabled, path: pathname });

  return (
    <div className="mx-auto w-full max-w-3xl p-4 md:p-8">
      <h1 className="mb-4 text-2xl font-bold">Getting started</h1>
      {isLoading ? <Loader2 className="h-6 w-6 animate-spin" />
        : isError ? (
          <div role="alert" className="space-y-2 text-sm">
            <p>Your guidance could not be loaded.</p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
          </div>
        ) : guide ? (
          <GettingStartedPanel
            guide={guide}
            update={update}
            variant="page"
            previewOpen={params.get("preview") === "1"}
            onPreviewOpenChange={(open) => setParams(open ? { preview: "1" } : {}, { replace: true })}
          />
        ) : <p className="text-sm text-muted-foreground">Getting started guidance isn't available for this account.</p>}
    </div>
  );
}

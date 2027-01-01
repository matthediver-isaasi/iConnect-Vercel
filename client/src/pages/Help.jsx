import React, { useEffect, useState } from "react";
import { createPageUrl } from "@/utils";
import HelpCenter from "@/components/help/HelpCenter";
import { useMemberAccess } from "@/hooks/useMemberAccess";

export default function Help() {
  const { isFeatureExcluded, isAccessReady, isAdmin } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);

  useEffect(() => {
    if (isAccessReady) {
      if (!isAdmin && isFeatureExcluded("page_Help")) {
        window.location.href = createPageUrl("Dashboard");
      } else {
        setAccessChecked(true);
      }
    }
  }, [isAccessReady, isAdmin, isFeatureExcluded]);

  return (
    <HelpCenter
      basePath="/help"
      supportPath={isFeatureExcluded("page_user_Support") ? null : "/Support"}
      ready={isAccessReady && accessChecked}
    />
  );
}

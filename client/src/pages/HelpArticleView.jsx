import React from "react";
import HelpArticle from "@/components/help/HelpArticle";
import { useMemberAccess } from "@/hooks/useMemberAccess";

export default function HelpArticleView() {
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  return (
    <HelpArticle
      basePath="/help"
      indexPath="/Help"
      isFeatureExcluded={isFeatureExcluded}
      isAccessReady={isAccessReady}
    />
  );
}

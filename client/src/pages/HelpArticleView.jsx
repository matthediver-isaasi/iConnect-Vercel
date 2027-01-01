import React from "react";
import HelpArticle from "@/components/help/HelpArticle";
import { useMemberAccess } from "@/hooks/useMemberAccess";

export default function HelpArticleView() {
  const { isAccessReady } = useMemberAccess();
  return <HelpArticle basePath="/help" indexPath="/Help" ready={isAccessReady} />;
}

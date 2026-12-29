import { Loader2 } from "lucide-react";
import HelpArticle from "@/components/help/HelpArticle";
import { useAdminSignIn } from "@/hooks/useAdminSignIn";

const nothingExcluded = () => false;

export default function AdminHelpArticle() {
  const session = useAdminSignIn();
  if (!session) {
    return <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }
  return (
    <HelpArticle basePath="/admin/help" indexPath="/admin/help" isFeatureExcluded={nothingExcluded} isAccessReady />
  );
}

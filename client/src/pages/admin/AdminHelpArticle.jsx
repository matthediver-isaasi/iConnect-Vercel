import HelpArticle from "@/components/help/HelpArticle";
import { useAdminSignIn } from "@/hooks/useAdminSignIn";

export default function AdminHelpArticle() {
  const session = useAdminSignIn();
  return <HelpArticle basePath="/admin/help" indexPath="/admin/help" surface="admin" ready={Boolean(session)} />;
}

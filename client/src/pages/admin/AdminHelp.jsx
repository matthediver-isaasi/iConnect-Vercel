import HelpCenter from "@/components/help/HelpCenter";
import { useAdminSignIn } from "@/hooks/useAdminSignIn";

export default function AdminHelp() {
  const session = useAdminSignIn();
  return <HelpCenter basePath="/admin/help" surface="admin" supportPath="/admin/support" ready={Boolean(session)} />;
}

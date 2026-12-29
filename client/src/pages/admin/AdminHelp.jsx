import HelpCenter from "@/components/help/HelpCenter";
import { useAdminSignIn } from "@/hooks/useAdminSignIn";

// Administrators can read every article and section.
const nothingExcluded = () => false;

export default function AdminHelp() {
  const session = useAdminSignIn();
  return <HelpCenter basePath="/admin/help" surface="admin" isFeatureExcluded={nothingExcluded} ready={Boolean(session)} />;
}

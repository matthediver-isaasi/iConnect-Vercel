import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import LaunchWorkshop from "../LaunchWorkshop";
import AdminPageShell from "@/components/admin/AdminPageShell";
import { useWorkspaceWorkshop } from "@/components/admin/WorkshopCard";

export default function AdminLaunchWorkshop() {
  const { data, isLoading, isError } = useWorkspaceWorkshop();
  if (isLoading) return <div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  // Stays on the success screen after sending: the answer is not read again here.
  if (data?.eligible && !data.booking && data.account.email) return <LaunchWorkshop account={data.account} />;
  return (
    <AdminPageShell title="Discovery workshop" intro={isError ? "Your workshop booking could not be loaded. Sign in again, then reload this page."
      : data?.booking ? "Your organisation already has a workshop request." : "A workshop cannot be booked from this workspace."}>
      <Button asChild><Link to="/admin/plan-usage">Back to Plan &amp; billing</Link></Button>
    </AdminPageShell>
  );
}

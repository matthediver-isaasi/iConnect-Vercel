import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { Loader2, ExternalLink } from "lucide-react";
import OnboardingChecklist from "@/components/dashboard/OnboardingChecklist";
import { setActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";

export default function AdminDashboard() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [portalLoading, setPortalLoading] = useState(false);
  const [tenantUser, setTenantUser] = useState(null);
  const [tenant, setTenant] = useState(null);
  useEffect(() => {
    const checkAuth = async () => {
      try {
        const response = await adminFetch('/api/auth/tenant-user-me', { credentials: 'include' });
        if (response.ok) {
          const data = await response.json();
          if (data.authenticated && data.tenantUser) {
            // Blocking onboarding wizard: if the tenant hasn't finished
            // self-serve onboarding yet, force them through it before they
            // see the dashboard. Legacy tenants are backfilled to
            // 'complete' so this only fires for new self-serve signups.
            if (data.tenant?.onboarding_status === 'pending') {
              navigate('/admin/onboarding');
              return;
            }
            setTenantUser(data.tenantUser);
            setTenant(data.tenant);
            setActiveTenantId(data.tenant?.id);
          } else {
            navigate('/admin/login');
          }
        } else {
          navigate('/admin/login');
        }
      } catch (err) {
        navigate('/admin/login');
      } finally {
        setLoading(false);
      }
    };
    checkAuth();
  }, [navigate]);

  const handleAccessPortal = async () => {
    setPortalLoading(true);
    try {
      const response = await adminFetch('/api/admin/portal-session', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' }
      });

      const data = await response.json();

      if (response.ok && data.success) {
        window.location.href = data.redirectUrl;
      } else {
        toast({
          title: "Portal Access Failed",
          description: data.error || data.message || "Unable to access portal",
          variant: "destructive"
        });
      }
    } catch (err) {
      console.error('Portal access error:', err);
      toast({
        title: "Error",
        description: "Failed to connect to portal",
        variant: "destructive"
      });
    } finally {
      setPortalLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight" data-testid="text-dashboard-title">
              {tenantUser?.first_name ? `Welcome, ${tenantUser.first_name}` : 'Welcome'}
            </h1>
            <p className="mt-2 text-muted-foreground">Set up and manage your workspace.</p>
          </div>
          <Button size="lg" onClick={handleAccessPortal} disabled={portalLoading} data-testid="button-access-portal">
            {portalLoading
              ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              : <ExternalLink className="mr-2 h-4 w-4" />}
            Open member portal
          </Button>
        </div>

        <OnboardingChecklist />
    </div>
  );
}

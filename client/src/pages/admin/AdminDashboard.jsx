import { platformDomain } from "@shared/platformHost.js";
import { useState, useEffect } from "react";
import { useNavigate, Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Building2,
  Settings,
  Globe,
  Users,
  LogOut,
  Loader2,
  ChevronRight,
  Palette,
  ExternalLink,
  ChevronDown,
  Check,
  Plus,
  Mail,
  Clock,
  Plug,
  BarChart3,
  Earth,
} from "lucide-react";
import OnboardingChecklist from "@/components/dashboard/OnboardingChecklist";
import { setActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";
import { ICONNECT_BRAND, ICONNECT_LOGO } from "@/lib/iconnectBrand";

// Billing lives inside Plan & usage.
const SECTIONS = [
  {
    title: "Your organisation",
    items: [
      { title: "Organisation details", description: "Registered name, address and VAT number", icon: Building2, href: "/admin/organisation-details" },
      { title: "Branding", description: "Colours, fonts and styling", icon: Palette, href: "/admin/branding" },
      { title: "Domains", description: "Custom domains and subdomains", icon: Globe, href: "/admin/domains" },
      { title: "Workspace settings", description: "Name, logo and basic configuration", icon: Settings, href: "/admin/settings" },
    ],
  },
  {
    title: "Team and plan",
    items: [
      { title: "Team", description: "Manage your administrators", icon: Users, href: "/admin/team" },
      { title: "Plan & billing", description: "Your plan, usage and payments", icon: BarChart3, href: "/admin/plan-usage" },
    ],
  },
  {
    title: "Connections and activity",
    items: [
      { title: "Integrations", description: "Payments, accounting, Zoom and more", icon: Plug, href: "/admin/integrations" },
      { title: "Email logs", description: "Delivery and statistics", icon: Mail, href: "/admin/email-logs" },
      { title: "Scheduled tasks", description: "History of automated tasks", icon: Clock, href: "/admin/scheduled-tasks" },
      { title: "LMIC country list", description: "Low and middle income countries for dashboard filters", icon: Earth, href: "/admin/lmic-countries" },
    ],
  },
];

export default function AdminDashboard() {
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [portalLoading, setPortalLoading] = useState(false);
  const [tenantUser, setTenantUser] = useState(null);
  const [tenant, setTenant] = useState(null);
  const [availableTenants, setAvailableTenants] = useState([]);
  const [hasMultipleTenants, setHasMultipleTenants] = useState(false);
  const [switchingTenant, setSwitchingTenant] = useState(false);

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
            
            // Always check for available tenants (unified identity may have multiple)
            fetchAvailableTenants();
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

  const fetchAvailableTenants = async () => {
    try {
      const response = await adminFetch('/api/auth/tenant-list', { credentials: 'include' });
      if (response.ok) {
        const data = await response.json();
        if (data.success && data.tenants?.length > 1) {
          setAvailableTenants(data.tenants);
          setHasMultipleTenants(true);
        }
      }
    } catch (err) {
      console.log('Failed to fetch tenant list:', err);
    }
  };

  const handleSwitchTenant = async (tenantId) => {
    if (tenantId === tenant?.id) return;
    
    setSwitchingTenant(true);
    try {
      const response = await adminFetch('/api/auth/tenant-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ tenantId })
      });

      const data = await response.json();

      if (data.success) {
        localStorage.setItem('saas_admin', JSON.stringify({
          tenantUser: data.tenantUser,
          tenant: data.tenant,
          hasMultipleTenants: true
        }));
        // Stay on iconn.app - the session now has the new tenant context
        // Tenant owners manage all tenants from iconn.app, only access portals via "Open Portal"
        window.location.reload();
      } else {
        toast({
          title: "Switch Failed",
          description: data.error || "Failed to switch workspace",
          variant: "destructive"
        });
      }
    } catch (err) {
      toast({
        title: "Error",
        description: "Failed to switch workspace",
        variant: "destructive"
      });
    } finally {
      setSwitchingTenant(false);
    }
  };

  const handleLogout = async () => {
    try {
      await adminFetch('/api/auth/logout', { 
        method: 'POST', 
        credentials: 'include' 
      });
    } catch (err) {
      console.log('Logout error:', err);
    }
    localStorage.removeItem('saas_admin');
    navigate('/admin/login');
  };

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
      <div className="min-h-screen flex items-center justify-center bg-muted/40" style={ICONNECT_BRAND}>
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const platform = platformDomain(window.location.hostname);
  const address = tenant?.domain || `${tenant?.slug}.${platform}`;
  const canSwitch = hasMultipleTenants && availableTenants.length > 1;

  const workspace = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-card">
        {tenant?.logo_url ? (
          <img src={tenant.logo_url} alt="" className="h-7 w-7 rounded object-contain" />
        ) : (
          <Building2 className="h-4 w-4 text-primary" />
        )}
      </span>
      <span className="min-w-0 text-left">
        <span className="block truncate text-sm font-semibold" data-testid="text-tenant-name">
          {tenant?.name || 'Your workspace'}
        </span>
        <span className="block truncate text-xs text-muted-foreground" data-testid="text-tenant-domain">{address}</span>
      </span>
    </>
  );

  return (
    <div className="min-h-screen bg-muted/40 text-foreground" style={ICONNECT_BRAND}>
      <header className="sticky top-0 z-50 border-b bg-background">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4">
          <div className="flex shrink-0 items-center gap-2">
            <img src={ICONNECT_LOGO} alt="iConnect" className="h-8 w-8" />
            <span className="hidden text-xl font-bold sm:inline">iConnect</span>
          </div>
          <div className="h-8 w-px bg-border" />
          {canSwitch ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="flex min-w-0 items-center gap-3 rounded-lg p-1 hover-elevate"
                  disabled={switchingTenant}
                  data-testid="button-tenant-switcher"
                >
                  {workspace}
                  {switchingTenant
                    ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />
                    : <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />}
                </button>
              </DropdownMenuTrigger>
              {/* Menus render outside the page, so they need the brand colours too. */}
              <DropdownMenuContent align="start" className="w-72" style={ICONNECT_BRAND}>
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Switch workspace</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {availableTenants.map((t) => (
                  <DropdownMenuItem
                    key={t.id}
                    onClick={() => handleSwitchTenant(t.id)}
                    className="flex cursor-pointer items-center gap-3"
                    data-testid={`menu-item-tenant-${t.id}`}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded border">
                      {t.logo_url
                        ? <img src={t.logo_url} alt="" className="h-6 w-6 rounded object-contain" />
                        : <Building2 className="h-4 w-4 text-primary" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm">{t.name}</span>
                        <Badge variant={t.membership_type === 'owner' ? 'default' : 'outline'} className="px-1.5 py-0 text-[10px]">
                          {t.membership_type === 'owner' ? 'Owner' : 'Member'}
                        </Badge>
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">{t.slug}.{platform}</span>
                    </span>
                    {t.id === tenant?.id && <Check className="h-4 w-4 text-primary" />}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => window.open('/signup', '_blank')}
                  className="flex cursor-pointer items-center gap-3"
                  data-testid="menu-item-create-workspace"
                >
                  <Plus className="h-4 w-4" />
                  <span>Create new workspace</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="flex min-w-0 items-center gap-3">{workspace}</div>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-3">
            <div className="hidden text-right md:block">
              <p className="text-sm font-medium" data-testid="text-user-name">
                {tenantUser?.first_name} {tenantUser?.last_name}
              </p>
              <p className="text-xs text-muted-foreground" data-testid="text-user-email">{tenantUser?.email}</p>
            </div>
            <Button variant="ghost" size="icon" onClick={handleLogout} aria-label="Log out" title="Log out" data-testid="button-logout">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-4 py-8">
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

        {SECTIONS.map((section) => (
          <section key={section.title}>
            <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{section.title}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {section.items.map((item) => (
                <Link
                  key={item.href}
                  to={item.href}
                  className="group flex items-center gap-3 rounded-xl border bg-card p-4 hover-elevate"
                  data-testid={`link-${item.title.toLowerCase().replace(/\s+/g, '-')}`}
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <item.icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold leading-snug">{item.title}</span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">{item.description}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </Link>
              ))}
            </div>
          </section>
        ))}
      </main>
    </div>
  );
}

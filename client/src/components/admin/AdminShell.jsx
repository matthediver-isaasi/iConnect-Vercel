import { Suspense, useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Building2, Check, ChevronDown, ExternalLink, Home, Loader2, LogOut, Menu, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";
import { ICONNECT_BRAND, ICONNECT_LOGO } from "@/lib/iconnectBrand";
import { platformDomain } from "@shared/platformHost.js";
import SetupProgressBanner from "@/components/getting-started/SetupProgressBanner";
import { BillingNotice } from "@/components/PackageScreenGate";
import { usePackageAccess } from "@/hooks/usePackageAccess";
import { openWorkspace } from "@/lib/openWorkspace";
import { ADMIN_SECTIONS } from "./adminSections";
import { ADMIN_RETURN_KEY } from "@/hooks/useAdminSignIn";
import PlatformFooterDetails from "@/components/landing/PlatformFooterDetails";
import StandardTour from "@/components/tour/StandardTour";
import ShowMeAroundButton from "@/components/tour/ShowMeAroundButton";

const linkClass = ({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${
  isActive ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover-elevate"
}`;

function AdminNav({ onNavigate }) {
  const { pathname } = useLocation();
  const { toast } = useToast();
  const [opening, setOpening] = useState(false);

  const openPortal = async () => {
    setOpening(true);
    try {
      await openWorkspace({ fetchImpl: adminFetch, landing: null, navigate: (url) => window.location.assign(url) });
    } catch (err) {
      toast({ title: "Portal Access Failed", description: err.message, variant: "destructive" });
    } finally {
      setOpening(false);
    }
  };

  return (
    <nav aria-label="Admin" className="space-y-5 p-3">
      <div className="space-y-1">
        <NavLink to="/admin/dashboard" onClick={onNavigate} data-testid="nav-admin-home"
          className={({ isActive }) => linkClass({ isActive: isActive || /^\/admin\/?$/i.test(pathname) })}>
          <Home className="h-4 w-4 shrink-0" /> Home
        </NavLink>
        <button type="button" onClick={openPortal} disabled={opening} data-testid="nav-member-portal" data-tour="admin-member-portal"
          className={`w-full ${linkClass({ isActive: false })}`}>
          {opening
            ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            : <ExternalLink className="h-4 w-4 shrink-0" />}
          Member portal
        </button>
      </div>
      {ADMIN_SECTIONS.map((section) => (
        <div key={section.title} className="space-y-1">
          <p className="px-3 text-xs font-semibold text-muted-foreground">{section.title}</p>
          {section.items.map((item) => (
            <NavLink key={item.href} to={item.href} onClick={onNavigate} className={linkClass}
              data-testid={`nav-${item.href.split("/").pop()}`}>
              <item.icon className="h-4 w-4 shrink-0" /> {item.title}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );
}

/** The frame around every /admin page: header, left menu and the page itself. */
export default function AdminShell() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { toast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [tenantUser, setTenantUser] = useState(null);
  const [tenant, setTenant] = useState(null);
  const [availableTenants, setAvailableTenants] = useState([]);
  const [hasMultipleTenants, setHasMultipleTenants] = useState(false);
  const [switchingTenant, setSwitchingTenant] = useState(false);
  const content = useRef(null);
  const { isAdmin, billing } = usePackageAccess();

  // Each page checks its own access; this only fills in the header.
  useEffect(() => {
    (async () => {
      try {
        const response = await adminFetch('/api/auth/tenant-user-me', { credentials: 'include' });
        const data = response.ok ? await response.json() : null;
        if (!data?.authenticated || !data.tenantUser) return;
        setTenantUser(data.tenantUser);
        setTenant(data.tenant);
        setActiveTenantId(data.tenant?.id);
        fetchAvailableTenants();
        // Signing in lands on the dashboard; go on to the page a link asked for.
        const returnTo = sessionStorage.getItem(ADMIN_RETURN_KEY);
        sessionStorage.removeItem(ADMIN_RETURN_KEY);
        if (returnTo?.startsWith('/admin/') && /^\/admin\/dashboard\/?$/i.test(window.location.pathname)) {
          navigate(returnTo, { replace: true });
        }
      } catch (err) {
        console.log('Failed to load admin header:', err);
      }
    })();
  }, []);

  // A new page starts at the top.
  useEffect(() => { content.current?.scrollTo(0, 0); }, [pathname]);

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

  const platform = platformDomain(window.location.hostname);
  const address = tenant?.domain || (tenant?.slug ? `${tenant.slug}.${platform}` : '');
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
    <div className="flex h-screen flex-col bg-muted/40 text-foreground" style={ICONNECT_BRAND}>
      <header className="z-40 shrink-0 border-b bg-background">
        <div className="flex h-16 items-center gap-3 px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMenuOpen(true)}
            aria-label="Open menu" data-testid="button-admin-menu" data-tour="admin-menu-button">
            <Menu className="h-5 w-5" />
          </Button>
          <div className="flex shrink-0 items-center gap-2 lg:w-52">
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
            <div className="hidden sm:block">
              <ShowMeAroundButton area="admin" viewer={tenantUser && `${tenant?.id}:${tenantUser.id}`} />
            </div>
            <div className="sm:hidden">
              <ShowMeAroundButton area="admin" viewer={tenantUser && `${tenant?.id}:${tenantUser.id}`} iconOnly />
            </div>
            <div className="hidden text-right md:block">
              <p className="text-sm font-medium" data-testid="text-user-name">
                {tenantUser?.first_name} {tenantUser?.last_name}
              </p>
              <p className="text-xs text-muted-foreground" data-testid="text-user-email">{tenantUser?.email}</p>
            </div>
            <Button variant="ghost" size="icon" onClick={handleLogout} aria-label="Log out" title="Log out" data-testid="button-logout">
              <LogOut className="h-4 w-4" />
            </Button>
            {isAdmin && billing && pathname.toLowerCase() !== '/admin/plan-usage' && (
              <BillingNotice billing={billing} className="" />
            )}
          </div>
        </div>
      </header>

      {/* The same bar the portal shows; the home page already is the list. */}
      {tenant?.id && (
        <SetupProgressBanner
          key={tenant.id}
          memberId={tenant.id}
          enabled
          path={pathname}
          onContinue={/^\/admin(\/dashboard)?\/?$/i.test(pathname) ? null : () => navigate('/admin/dashboard')}
        />
      )}

      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 overflow-y-auto border-r bg-background lg:block" data-tour="admin-menu">
          <AdminNav />
        </aside>
        <main ref={content} className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          <div className="flex-1 shrink-0">
            <Suspense fallback={<div className="flex justify-center py-16"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>}>
              <Outlet />
            </Suspense>
          </div>
          <footer className="shrink-0 border-t bg-background px-4 py-6">
            <PlatformFooterDetails />
          </footer>
        </main>
      </div>

      <StandardTour area="admin" viewer={tenantUser && `${tenant?.id}:${tenantUser.id}`} path={pathname} />

      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        {/* Rendered outside the page, so it needs the brand colours too. */}
        <SheetContent side="left" className="w-64 overflow-y-auto p-0 pt-8" style={ICONNECT_BRAND}>
          <SheetTitle className="sr-only">Admin menu</SheetTitle>
          <AdminNav onNavigate={() => setMenuOpen(false)} />
        </SheetContent>
      </Sheet>
    </div>
  );
}

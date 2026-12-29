import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useToast } from '@/components/ui/use-toast';
import { Loader2, Trash2, Building2, RefreshCw, Navigation, LogIn } from 'lucide-react';
import { format } from 'date-fns';
import TenantDeleteDialog from './TenantDeleteDialog';

export default function TenantManagement() {
  const { toast } = useToast();
  const [tenants, setTenants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedTenant, setSelectedTenant] = useState(null);
  const [seedingNav, setSeedingNav] = useState(false);
  const [navTemplateStats, setNavTemplateStats] = useState(null);
  const [impersonating, setImpersonating] = useState(null);

  useEffect(() => {
    fetchTenants();
  }, []);

  const fetchTenants = async () => {
    try {
      const response = await fetch('/api/platform/tenants', {
        credentials: 'include'
      });
      const data = await response.json();

      if (response.ok) {
        setTenants(data.tenants || []);
      } else {
        toast({
          title: 'Error',
          description: data.error || 'Failed to fetch tenants',
          variant: 'destructive'
        });
      }
    } catch (error) {
      toast({
        title: 'Error',
        description: 'Failed to fetch tenants',
        variant: 'destructive'
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSeedNavigationTemplates = async () => {
    setSeedingNav(true);
    try {
      const response = await fetch('/api/platform/seed-navigation-templates', {
        method: 'POST',
        credentials: 'include'
      });
      const data = await response.json();

      if (response.ok) {
        setNavTemplateStats(data.stats);
        toast({
          title: 'Templates Updated',
          description: `Navigation templates reseeded: ${data.stats.portal_menus} menus, ${data.stats.portal_navigation_items} portal nav items`
        });
      } else {
        toast({
          title: 'Error',
          description: data.error || 'Failed to seed navigation templates',
          variant: 'destructive'
        });
      }
    } catch (error) {
      toast({
        title: 'Error',
        description: 'Failed to seed navigation templates',
        variant: 'destructive'
      });
    } finally {
      setSeedingNav(false);
    }
  };

  const handleEnterAdmin = async (tenant) => {
    setImpersonating(tenant.id);
    try {
      const response = await fetch('/api/platform/tenants/impersonate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ tenantId: tenant.id })
      });

      const data = await response.json();

      if (response.ok && data.redirectUrl) {
        toast({
          title: 'Entering Admin',
          description: `Redirecting to ${tenant.name} admin...`
        });
        window.location.href = data.redirectUrl;
      } else {
        toast({
          title: 'Error',
          description: data.error || 'Failed to create admin session',
          variant: 'destructive'
        });
        setImpersonating(null);
      }
    } catch (error) {
      toast({
        title: 'Error',
        description: 'Failed to enter admin',
        variant: 'destructive'
      });
      setImpersonating(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-8">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Navigation className="w-5 h-5" />
            Tenant Provisioning Templates
          </CardTitle>
          <CardDescription>
            Re-seed portal navigation templates from the GFI tenant to update what new tenants receive when provisioned. The public website menu is not affected.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between gap-4">
            <div className="text-sm text-muted-foreground">
              {navTemplateStats ? (
                <span>
                  Last seeded: {navTemplateStats.portal_menus} menus ({navTemplateStats.portal_menus_with_parents} with parents), {navTemplateStats.portal_navigation_items} portal nav items
                </span>
              ) : (
                <span>Click to reseed navigation templates from GFI tenant</span>
              )}
            </div>
            <Button
              onClick={handleSeedNavigationTemplates}
              disabled={seedingNav}
              data-testid="button-seed-nav-templates"
            >
              {seedingNav ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Seeding...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Reseed Navigation Templates
                </>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="w-5 h-5" />
            Tenant Workspaces
          </CardTitle>
          <CardDescription>
            Manage all tenant workspaces on the platform. Deleting a tenant removes all associated data permanently.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {tenants.length === 0 ? (
            <p className="text-muted-foreground text-center py-8">No tenants found</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Subdomain</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tenants.map((tenant) => (
                  <TableRow key={tenant.id} data-testid={`row-tenant-${tenant.id}`}>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-2">
                        {tenant.name}
                        {tenant.is_demo && (
                          <span
                            className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium uppercase tracking-wide bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400"
                            title={`Demo tenant (${tenant.demo_seed_key || 'demo'})`}
                            data-testid={`badge-demo-tenant-${tenant.id}`}
                          >
                            Demo
                          </span>
                        )}
                      </span>
                    </TableCell>
                    <TableCell>
                      <code className="text-sm bg-muted px-2 py-1 rounded">{tenant.slug}</code>
                    </TableCell>
                    <TableCell>
                      {tenant.created_at ? format(new Date(tenant.created_at), 'MMM d, yyyy') : '-'}
                    </TableCell>
                    <TableCell>
                      <span className={`inline-flex items-center px-2 py-1 rounded-full text-xs ${
                        tenant.subscription_status === 'active' 
                          ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400'
                          : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400'
                      }`}>
                        {tenant.subscription_status || 'trial'}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleEnterAdmin(tenant)}
                          disabled={impersonating === tenant.id}
                          data-testid={`button-enter-admin-${tenant.id}`}
                        >
                          {impersonating === tenant.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <>
                              <LogIn className="w-4 h-4 mr-1" />
                              Enter Admin
                            </>
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setSelectedTenant(tenant)}
                          disabled={impersonating === tenant.id}
                          data-testid={`button-delete-tenant-${tenant.id}`}
                        >
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {selectedTenant && (
        <TenantDeleteDialog
          tenant={selectedTenant}
          onClose={() => { setSelectedTenant(null); fetchTenants(); }}
          onDeleted={fetchTenants}
        />
      )}
    </div>
  );
}

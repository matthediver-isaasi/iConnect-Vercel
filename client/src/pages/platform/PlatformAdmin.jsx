import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useToast } from '@/components/ui/use-toast';
import { BookOpen, Loader2, LogOut, Shield, Settings, Users, Building2, Sliders, LifeBuoy, DatabaseBackup, FlaskConical, Video, Package } from 'lucide-react';
import RoleTemplatesEditor from './RoleTemplatesEditor';
import TenantManagement from './TenantManagement';
import TenantProvisioning from './TenantProvisioning';
import IndustryContentLibrary from './IndustryContentLibrary';
import PlatformDefaults from './PlatformDefaults';
import HelpArticlesEditor from './HelpArticlesEditor';
import HelpAiPersonaEditor from './HelpAiPersonaEditor';
import BackupManagement from './BackupManagement';
import DemoTenants from './DemoTenants';
import VideoUsageManagement from './VideoUsageManagement';
import PackageManagement from './PackageManagement';
import CaseStudiesPanel from './CaseStudiesPanel';
import SupportPanel from './SupportPanel';
import { Badge } from '@/components/ui/badge';
import { platformCall } from '@/components/platformSupport/api';

export default function PlatformAdmin() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [owner, setOwner] = useState(null);
  const [loading, setLoading] = useState(true);
  const { data: supportCount } = useQuery({
    queryKey: ['platform-support-queue', 'awaiting'],
    queryFn: () => platformCall('/api/platform/support?countOnly=1'),
    enabled: Boolean(owner),
    refetchInterval: 60000,
  });
  // Links in emails open a workshop or a support request directly.
  const linkedTab = /[?&]workshop=/.test(window.location.search) ? 'packages'
    : /[?&]ticket=/.test(window.location.search) ? 'support' : 'tenants';

  useEffect(() => {
    checkSession();
  }, []);

  const checkSession = async () => {
    try {
      const response = await fetch('/api/platform/auth/session', {
        credentials: 'include'
      });
      const data = await response.json();

      if (!data.authenticated) {
        // Signing in drops the address, so keep the linked request.
        if (/[?&](workshop|ticket)=/.test(window.location.search)) sessionStorage.setItem('platform-return', window.location.search);
        navigate('/platform/login');
        return;
      }

      const returnTo = sessionStorage.getItem('platform-return');
      if (returnTo) {
        sessionStorage.removeItem('platform-return');
        navigate(`/platform/admin${returnTo}`, { replace: true });
      }
      setOwner(data.owner);
    } catch (error) {
      navigate('/platform/login');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/platform/auth/logout', {
        method: 'POST',
        credentials: 'include'
      });
      navigate('/platform/login');
    } catch (error) {
      toast({ title: 'Error', description: 'Logout failed', variant: 'destructive' });
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="container mx-auto px-4 py-4 flex items-center justify-between max-lg:flex-wrap max-lg:gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-primary/10 rounded-full flex items-center justify-center">
              <Shield className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="font-semibold">Platform Admin</h1>
              <p className="text-sm text-muted-foreground">{owner?.email}</p>
            </div>
          </div>
          <Button 
            variant="outline" 
            onClick={handleLogout}
            data-testid="button-logout"
          >
            <LogOut className="w-4 h-4 mr-2" />
            Logout
          </Button>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        <Tabs defaultValue={linkedTab} className="space-y-6">
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="tenants" data-testid="tab-tenants">
              <Building2 className="w-4 h-4 mr-2" />
              Tenants
            </TabsTrigger>
            <TabsTrigger value="packages" data-testid="tab-packages">
              <Package className="w-4 h-4 mr-2" />
              Packages
            </TabsTrigger>
            <TabsTrigger value="case-studies" data-testid="tab-case-studies">
              <BookOpen className="w-4 h-4 mr-2" />
              Case Studies
            </TabsTrigger>
            <TabsTrigger value="roles" data-testid="tab-roles">
              <Users className="w-4 h-4 mr-2" />
              Default Roles
            </TabsTrigger>
            <TabsTrigger value="defaults" data-testid="tab-defaults">
              <Sliders className="w-4 h-4 mr-2" />
              Defaults
            </TabsTrigger>
            <TabsTrigger value="demo-tenants" data-testid="tab-demo-tenants">
              <FlaskConical className="w-4 h-4 mr-2" />
              Demo Tenants
            </TabsTrigger>
            <TabsTrigger value="backups" data-testid="tab-backups">
              <DatabaseBackup className="w-4 h-4 mr-2" />
              Backups
            </TabsTrigger>
            <TabsTrigger value="video-usage" data-testid="tab-video-usage">
              <Video className="w-4 h-4 mr-2" />
              Video Usage
            </TabsTrigger>
            <TabsTrigger value="settings" data-testid="tab-settings">
              <Settings className="w-4 h-4 mr-2" />
              Provisioning
            </TabsTrigger>
            <TabsTrigger value="help" data-testid="tab-help">
              <LifeBuoy className="w-4 h-4 mr-2" />
              Help Center
            </TabsTrigger>
            <TabsTrigger value="support" data-testid="tab-support">
              <LifeBuoy className="w-4 h-4 mr-2" />
              Support
              {supportCount?.awaiting > 0 && (
                <Badge className="ml-2" data-testid="badge-support-awaiting">{supportCount.awaiting}</Badge>
              )}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="tenants">
            <TenantManagement />
          </TabsContent>

          <TabsContent value="packages">
            <PackageManagement />
          </TabsContent>

          <TabsContent value="case-studies">
            <CaseStudiesPanel />
          </TabsContent>

          <TabsContent value="roles">
            <Card>
              <CardHeader>
                <CardTitle>Default Role Templates</CardTitle>
                <CardDescription>
                  Configure the roles that will be automatically created when a new tenant is provisioned.
                  These are independent templates - changes here won't affect existing tenants.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <RoleTemplatesEditor />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="defaults">
            <PlatformDefaults />
          </TabsContent>

          <TabsContent value="demo-tenants">
            <DemoTenants />
          </TabsContent>

          <TabsContent value="backups">
            <BackupManagement />
          </TabsContent>

          <TabsContent value="video-usage">
            <VideoUsageManagement />
          </TabsContent>

          <TabsContent value="settings" className="space-y-6">
            <TenantProvisioning />
            <IndustryContentLibrary />
          </TabsContent>

          <TabsContent value="support">
            <SupportPanel />
          </TabsContent>

          <TabsContent value="help" className="space-y-6">
            <HelpAiPersonaEditor />
            <HelpArticlesEditor />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}

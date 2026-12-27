import { useState, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import AdminPageShell from "@/components/admin/AdminPageShell";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Loader2, Save, Upload, Image, Trash2, Calendar, Mail, ExternalLink, CheckCircle2, AlertTriangle, RefreshCw, Database, Users, Building2, Menu, Eye, Shield, Search } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import { format } from "date-fns";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import OutlookConnection from "@/components/OutlookConnection";
import { base44, setActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";
import MemberAiAssistantSettings from "@/components/admin/MemberAiAssistantSettings";
import JobAlertsSettings from "@/components/admin/JobAlertsSettings";
import MembershipChangePolicySettings from "@/components/admin/MembershipChangePolicySettings";
import MembershipRenewalJourneySettings from "@/components/admin/MembershipRenewalJourneySettings";
import CookieConsentSettings from "@/components/admin/CookieConsentSettings";
import { voucherSettingsForm, voucherSettingsPayload } from '@/lib/voucherSettingsForm';
import { useQueryClient } from '@tanstack/react-query';
import { memberRecordPreferencesKey } from '@/hooks/useMemberBalancesVisibility';
import { memberBalancesVisible } from '@shared/memberBalancesVisibility.js';
import { memberCpdPresentation } from '@shared/memberCpdPresentation.js';
import MemberCpdPresentationSettings from '@/components/admin/MemberCpdPresentationSettings';

const DATE_FORMAT_OPTIONS = [
  { value: 'dd/MM/yyyy', label: 'DD/MM/YYYY (31/12/2024)' },
  { value: 'MM/dd/yyyy', label: 'MM/DD/YYYY (12/31/2024)' },
  { value: 'yyyy-MM-dd', label: 'YYYY-MM-DD (2024-12-31)' },
  { value: 'dd MMM yyyy', label: 'DD Mon YYYY (31 Dec 2024)' },
  { value: 'MMM dd, yyyy', label: 'Mon DD, YYYY (Dec 31, 2024)' },
  { value: 'MMMM dd, yyyy', label: 'Month DD, YYYY (December 31, 2024)' },
  { value: 'dd MMMM yyyy', label: 'DD Month YYYY (31 December 2024)' },
];

const FORM_TABS = ['general', 'logo', 'email', 'access'];

export default function AdminSettings() {
  const queryClient = useQueryClient();
  const [tenant, setTenant] = useState(null);
  const [voucherSettings, setVoucherSettings] = useState(null);
  const [voucherSettingsError, setVoucherSettingsError] = useState('');
  const [savingVoucherSettings, setSavingVoucherSettings] = useState(false);
  useEffect(() => {
    if (!tenant?.id) return;
    let cancelled = false;
    setVoucherSettings(null);
    base44.entities.SystemSettings.list().then(rows => {
      if (cancelled) return;
      setVoucherSettings(voucherSettingsForm(rows));
    }).catch(() => { if (!cancelled) setVoucherSettingsError('Unable to load voucher settings. Reload before editing.'); });
    return () => { cancelled = true; };
  }, [tenant?.id]);
  const saveVoucherSettings = async () => {
    if (savingVoucherSettings || !voucherSettings) return;
    setSavingVoucherSettings(true);
    setVoucherSettingsError('');
    try {
      const next = { ...voucherSettings };
      for (const [key, row] of Object.entries(voucherSettings)) {
        const payload = voucherSettingsPayload(key, row);
        const saved = row.id
          ? await base44.entities.SystemSettings.update(row.id, payload)
          : await base44.entities.SystemSettings.create(payload);
        next[key] = { id: row.id || saved.id, value: payload.setting_value };
        setVoucherSettings({ ...next });
      }
      toast({ title: 'Voucher settings saved' });
    } catch (error) {
      setVoucherSettingsError(`Voucher settings could not be fully saved: ${error.message}`);
    } finally {
      setSavingVoucherSettings(false);
    }
  };
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [tenantUser, setTenantUser] = useState(null);
  
  const [formData, setFormData] = useState({
    name: '',
    billing_email: '',
    logo_url: '',
    favicon_url: '',
    settings: {
      logo_height: 'medium',
      logo_link: '',
      date_display_format: 'dd MMM yyyy',
      welcome_email_from_address: '',
      welcome_email_from_name: '',
      email_from_name: '',
      email_from_address: '',
      member_portal_login_enabled: true,
      show_member_balances_tab: true,
      ...memberCpdPresentation({}),
      member_google_login_enabled: true,
      allow_search_indexing: false
    }
  });
  
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('general');
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingFavicon, setUploadingFavicon] = useState(false);
  
  const [xeroLoading, setXeroLoading] = useState(false);
  const [xeroTokens, setXeroTokens] = useState([]);
  const [vatSyncLoading, setVatSyncLoading] = useState(false);
  const [vatSyncResult, setVatSyncResult] = useState(null);
  const [accountingProvider, setAccountingProvider] = useState('none');
  
  const [backfillDate, setBackfillDate] = useState(new Date());
  const [backfillLoading, setBackfillLoading] = useState(false);
  const [backfillResult, setBackfillResult] = useState(null);
  
  const [fixBlogHandlesLoading, setFixBlogHandlesLoading] = useState(false);
  const [fixBlogHandlesResult, setFixBlogHandlesResult] = useState(null);
  
  const [navDiagnosticsLoading, setNavDiagnosticsLoading] = useState(false);
  const [navDiagnosticsResult, setNavDiagnosticsResult] = useState(null);
  const [navBackfillLoading, setNavBackfillLoading] = useState(false);
  const [navBackfillResult, setNavBackfillResult] = useState(null);

  const [photoGalleryMaxMb, setPhotoGalleryMaxMb] = useState(5);
  const [photoGalleryMaxMbSettingId, setPhotoGalleryMaxMbSettingId] = useState(null);
  const [resourceMaxMb, setResourceMaxMb] = useState(25);
  const [resourceMaxMbSettingId, setResourceMaxMbSettingId] = useState(null);
  
  const logoInputRef = useRef(null);
  const faviconInputRef = useRef(null);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const response = await adminFetch('/api/auth/tenant-user-me', { credentials: 'include' });
        if (response.ok) {
          const data = await response.json();
          if (data.authenticated && data.tenantUser) {
            setTenantUser(data.tenantUser);
            setTenant(data.tenant);
            setActiveTenantId(data.tenant?.id);
            const settings = data.tenant?.settings || {};
            const emailDomain = settings.email_domain || {};
            setFormData({
              name: data.tenant?.name || '',
              billing_email: data.tenant?.billing_email || '',
              logo_url: data.tenant?.logo_url || '',
              favicon_url: data.tenant?.favicon_url || '',
              settings: {
                logo_height: settings.logo_height || 'medium',
                logo_link: settings.logo_link || '',
                date_display_format: settings.date_display_format || 'dd MMM yyyy',
                welcome_email_from_address: settings.welcome_email_from_address || '',
                welcome_email_from_name: settings.welcome_email_from_name || '',
                email_from_name: emailDomain.from_name || settings.welcome_email_from_name || '',
                email_from_address: emailDomain.from_email || settings.welcome_email_from_address || '',
                member_portal_login_enabled: settings.member_portal_login_enabled !== false,
                show_member_balances_tab: memberBalancesVisible(settings),
                ...memberCpdPresentation(settings),
                member_google_login_enabled: settings.member_google_login_enabled !== false,
                allow_search_indexing: settings.allow_search_indexing === true
              }
            });
            
            fetchXeroTokens(data.tenant?.id);
            fetchPhotoGalleryMaxMb();
            fetchResourceMaxMb();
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

  const fetchPhotoGalleryMaxMb = async () => {
    try {
      const list = await base44.entities.SystemSettings.filter({
        setting_key: 'photo_gallery_max_upload_mb',
      });
      const setting = Array.isArray(list) && list.length > 0 ? list[0] : null;
      if (setting) {
        setPhotoGalleryMaxMbSettingId(setting.id);
        const num = Number(setting.setting_value);
        if (Number.isFinite(num) && num > 0) setPhotoGalleryMaxMb(num);
      }
    } catch (err) {
      console.error('Failed to fetch photo gallery max upload setting:', err);
    }
  };

  const fetchResourceMaxMb = async () => {
    try {
      const list = await base44.entities.SystemSettings.filter({
        setting_key: 'resource_max_upload_mb',
      });
      const setting = Array.isArray(list) && list.length > 0 ? list[0] : null;
      if (setting) {
        setResourceMaxMbSettingId(setting.id);
        const num = Number(setting.setting_value);
        if (Number.isFinite(num) && num > 0) setResourceMaxMb(num);
      }
    } catch (err) {
      console.error('Failed to fetch resource max upload setting:', err);
    }
  };

  const fetchXeroTokens = async (tenantId) => {
    try {
      const response = await adminFetch(`/api/admin/xero-status?tenant_id=${tenantId}`);
      if (response.ok) {
        const data = await response.json();
        setXeroTokens(data.tokens || []);
        const qb = data.accounting?.quickbooks || null;
        const qbValid = !!(qb && (qb.connected || qb.realm_id));
        const xeroValid = (data.tokens || []).some(t => t.tenant_id !== 'PENDING_SELECTION');
        const activeProvider = data.accounting?.provider;
        if (activeProvider === 'xero' || activeProvider === 'quickbooks') {
          setAccountingProvider(activeProvider);
        } else if (qbValid) {
          setAccountingProvider('quickbooks');
        } else if (xeroValid) {
          setAccountingProvider('xero');
        }
      }
    } catch (err) {
      console.error('Failed to fetch accounting status:', err);
    }
  };

  const handleFileUpload = async (file, type) => {
    if (!file) return;
    
    const isLogo = type === 'logo';
    const setUploading = isLogo ? setUploadingLogo : setUploadingFavicon;
    
    if (isLogo && !file.type.startsWith('image/')) {
      toast({ title: "Invalid file", description: "Please upload an image file", variant: "destructive" });
      return;
    }
    
    if (!isLogo) {
      const validTypes = ['image/png', 'image/x-icon', 'image/svg+xml', 'image/vnd.microsoft.icon'];
      if (!validTypes.includes(file.type) && !file.name.endsWith('.ico')) {
        toast({ title: "Invalid file", description: "Please upload a PNG, ICO, or SVG file", variant: "destructive" });
        return;
      }
    }
    
    setUploading(true);
    
    try {
      const formDataUpload = new FormData();
      formDataUpload.append('file', file);
      
      const response = await adminFetch('/api/integrations/upload-file', {
        method: 'POST',
        credentials: 'include',
        body: formDataUpload
      });
      
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Upload failed');
      }
      
      const result = await response.json();
      
      setFormData(prev => ({
        ...prev,
        [isLogo ? 'logo_url' : 'favicon_url']: result.file_url
      }));
      
      toast({
        title: "File uploaded",
        description: `${isLogo ? 'Logo' : 'Favicon'} uploaded successfully.`
      });
    } catch (err) {
      toast({
        title: "Upload failed",
        description: err.message || "Failed to upload file.",
        variant: "destructive"
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);

    try {
      const response = await adminFetch('/api/admin/tenant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          name: formData.name,
          billing_email: formData.billing_email,
          logo_url: formData.logo_url,
          favicon_url: formData.favicon_url,
          settings: formData.settings
        })
      }, tenant.id);

      if (response.ok) {
        const data = await response.json();
        if (data.tenant) {
          await queryClient.invalidateQueries({ queryKey: memberRecordPreferencesKey(tenant.id) });
          setTenant(data.tenant);
          const settings = data.tenant.settings || {};
          const emailDomain = settings.email_domain || {};
          setFormData(prev => ({
            ...prev,
            settings: {
              ...prev.settings,
              ...memberCpdPresentation(settings),
              email_from_name: emailDomain.from_name || prev.settings.email_from_name,
              email_from_address: emailDomain.from_email || prev.settings.email_from_address
            }
          }));
        }

        // Persist photo gallery max upload size in system_settings
        let galleryError = null;
        try {
          const mb = Math.max(1, Math.min(500, Number(photoGalleryMaxMb) || 5));
          if (photoGalleryMaxMbSettingId) {
            await base44.entities.SystemSettings.update(photoGalleryMaxMbSettingId, {
              setting_value: String(mb),
              setting_type: 'number',
            });
          } else {
            const created = await base44.entities.SystemSettings.create({
              setting_key: 'photo_gallery_max_upload_mb',
              setting_value: String(mb),
              setting_type: 'number',
              description: 'Maximum upload size in MB for photo gallery images',
            });
            if (created?.id) setPhotoGalleryMaxMbSettingId(created.id);
          }
        } catch (settingErr) {
          console.error('Failed to save photo gallery max upload setting:', settingErr);
          galleryError = settingErr;
        }

        // Persist resource max upload size in system_settings
        let resourceError = null;
        try {
          const mb = Math.max(1, Math.min(500, Number(resourceMaxMb) || 25));
          if (resourceMaxMbSettingId) {
            await base44.entities.SystemSettings.update(resourceMaxMbSettingId, {
              setting_value: String(mb),
              setting_type: 'number',
            });
          } else {
            const created = await base44.entities.SystemSettings.create({
              setting_key: 'resource_max_upload_mb',
              setting_value: String(mb),
              setting_type: 'number',
              description: 'Maximum upload size in MB for resource file uploads',
            });
            if (created?.id) setResourceMaxMbSettingId(created.id);
          }
        } catch (settingErr) {
          console.error('Failed to save resource max upload setting:', settingErr);
          resourceError = settingErr;
        }

        if (galleryError || resourceError) {
          const parts = [];
          if (galleryError) parts.push(`photo gallery limit (${galleryError.message || 'Unknown error'})`);
          if (resourceError) parts.push(`resource limit (${resourceError.message || 'Unknown error'})`);
          toast({
            title: "Upload limits not saved",
            description: `Other settings were saved, but the following could not be updated: ${parts.join('; ')}`,
            variant: "destructive",
          });
        } else {
          toast({
            title: "Settings saved",
            description: "Your workspace settings have been updated."
          });
        }
      } else {
        throw new Error('Failed to save');
      }
    } catch (err) {
      toast({
        title: "Error",
        description: "Failed to save settings. Please try again.",
        variant: "destructive"
      });
    } finally {
      setSaving(false);
    }
  };

  const handleXeroAuthenticate = async () => {
    setXeroLoading(true);
    try {
      const response = await adminFetch('/api/xero/auth-url', {
        method: 'POST',
        credentials: 'include'
      });
      
      if (!response.ok) throw new Error('Failed to get auth URL');
      
      const { authUrl } = await response.json();
      const popup = window.open(authUrl, 'XeroAuth', 'width=600,height=700');
      
      const checkClosed = setInterval(() => {
        if (popup?.closed) {
          clearInterval(checkClosed);
          setXeroLoading(false);
          if (tenant?.id) fetchXeroTokens(tenant.id);
        }
      }, 1000);
    } catch (error) {
      console.error('Xero auth error:', error);
      toast({ title: "Error", description: "Failed to start Xero authentication", variant: "destructive" });
      setXeroLoading(false);
    }
  };

  const handleSyncVatRates = async () => {
    setVatSyncLoading(true);
    setVatSyncResult(null);
    const providerLabel = accountingProvider === 'quickbooks' ? 'QuickBooks' : 'Xero';
    const url = accountingProvider === 'quickbooks'
      ? '/api/quickbooks/sync-vat-rates'
      : '/api/xero/sync-vat-rates';
    try {
      const response = await adminFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include'
      });
      const data = await response.json();

      if (!response.ok) throw new Error(data.error || 'Failed to sync VAT rates');

      setVatSyncResult({ success: true, count: data.count });
      toast({ title: "Success", description: `Synced ${data.count} VAT rates from ${providerLabel}` });
    } catch (error) {
      setVatSyncResult({ success: false, error: error.message });
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setVatSyncLoading(false);
    }
  };

  const handleBackfillOrgDates = async () => {
    setBackfillLoading(true);
    setBackfillResult(null);
    try {
      const response = await adminFetch('/api/admin/backfill-organization-dates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ date: backfillDate.toISOString() })
      });
      const data = await response.json();
      
      if (!response.ok) throw new Error(data.error || 'Failed to backfill dates');
      
      setBackfillResult({ success: true, updated: data.updated });
      toast({ title: "Success", description: `Updated ${data.updated} organisations` });
    } catch (error) {
      setBackfillResult({ success: false, error: error.message });
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setBackfillLoading(false);
    }
  };

  const handleFixBlogHandles = async () => {
    setFixBlogHandlesLoading(true);
    setFixBlogHandlesResult(null);
    try {
      const response = await adminFetch('/api/admin/fix-blog-handles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include'
      });
      const data = await response.json();
      
      if (!response.ok) throw new Error(data.error || 'Failed to fix blog handles');
      
      setFixBlogHandlesResult({ success: true, ...data });
      toast({ title: "Success", description: `Fixed ${data.slugsUpdated} blog slugs` });
    } catch (error) {
      setFixBlogHandlesResult({ success: false, error: error.message });
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setFixBlogHandlesLoading(false);
    }
  };

  const handleNavDiagnostics = async () => {
    setNavDiagnosticsLoading(true);
    setNavDiagnosticsResult(null);
    try {
      const response = await adminFetch('/api/admin/navigation-diagnostics', {
        method: 'GET',
        credentials: 'include'
      });
      const data = await response.json();
      
      if (!response.ok) throw new Error(data.error || 'Failed to get diagnostics');
      
      setNavDiagnosticsResult({ success: true, ...data });
      toast({ title: "Success", description: "Navigation diagnostics loaded" });
    } catch (error) {
      setNavDiagnosticsResult({ success: false, error: error.message });
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setNavDiagnosticsLoading(false);
    }
  };

  const handleNavBackfill = async () => {
    if (!tenant?.id) {
      toast({ title: "Error", description: "No workspace selected", variant: "destructive" });
      return;
    }
    
    setNavBackfillLoading(true);
    setNavBackfillResult(null);
    try {
      const response = await adminFetch('/api/admin/backfill-tenant-navigation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ targetTenantId: tenant.id })
      });
      const data = await response.json();
      
      if (!response.ok) throw new Error(data.error || 'Failed to backfill');
      
      setNavBackfillResult({ success: true, ...data });
      const totalUpdated = Object.values(data.updated || {}).reduce((sum, t) => sum + (t.count || 0), 0);
      toast({ title: "Success", description: `Updated ${totalUpdated} navigation records` });
    } catch (error) {
      setNavBackfillResult({ success: false, error: error.message });
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } finally {
      setNavBackfillLoading(false);
    }
  };

  const isXeroAuthenticated = xeroTokens.length > 0;

  const logoHeightPx = formData.settings.logo_height === 'small' ? '40px' 
    : formData.settings.logo_height === 'large' ? '80px' : '60px';

  // A browser cannot point at an invalid field on a hidden tab, so open that tab first.
  const showInvalidField = (e) => {
    const owner = e.target.closest?.('[data-settings-tab]')?.dataset.settingsTab;
    if (!owner || owner === tab) return;
    const field = e.target;
    flushSync(() => setTab(owner));
    field.reportValidity();
  };

  return (
    <AdminPageShell title="Workspace settings" intro="Your workspace name, logo, email sender and member options." loading={loading}>
      <Tabs value={tab} onValueChange={setTab} className="space-y-6">
        <TabsList className="h-auto flex-wrap justify-start">
          <TabsTrigger value="general" data-testid="tab-settings-general">General</TabsTrigger>
          <TabsTrigger value="logo" data-testid="tab-settings-logo">Logo &amp; favicon</TabsTrigger>
          <TabsTrigger value="email" data-testid="tab-settings-email">Email</TabsTrigger>
          <TabsTrigger value="access" data-testid="tab-settings-access">Member access</TabsTrigger>
          <TabsTrigger value="membership" data-testid="tab-settings-membership">Membership</TabsTrigger>
          <TabsTrigger value="features" data-testid="tab-settings-features">Features</TabsTrigger>
          <TabsTrigger value="connections" data-testid="tab-settings-connections">Connections</TabsTrigger>
          <TabsTrigger value="maintenance" data-testid="tab-settings-maintenance">Maintenance</TabsTrigger>
        </TabsList>

        {/* The first four tabs are one form with one Save button. The rest save themselves. */}
        <form onSubmit={handleSubmit} onInvalidCapture={showInvalidField} className="space-y-6">
            {/* General */}
            <TabsContent value="general" forceMount data-settings-tab="general" className="mt-0 space-y-6 data-[state=inactive]:hidden">
          <Card>
            <CardHeader>
              <CardTitle >Basic Information</CardTitle>
              <CardDescription className="text-muted-foreground">
                Your workspace name and billing contact
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="name" className="text-foreground">Workspace name</Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                 
                  data-testid="input-tenant-name"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="billing_email" className="text-foreground">Billing Email</Label>
                <Input
                  id="billing_email"
                  type="email"
                  value={formData.billing_email}
                  onChange={(e) => setFormData({ ...formData, billing_email: e.target.value })}
                  placeholder="billing@company.com"
                 
                  data-testid="input-billing-email"
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Calendar className="w-5 h-5" />
                Date Display Format
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Configure how dates are displayed across the portal
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="date-format" className="text-foreground">Date Format</Label>
                <Select 
                  value={formData.settings.date_display_format} 
                  onValueChange={(value) => setFormData({
                    ...formData,
                    settings: { ...formData.settings, date_display_format: value }
                  })}
                >
                  <SelectTrigger data-testid="select-date-format">
                    <SelectValue placeholder="Select date format" />
                  </SelectTrigger>
                  <SelectContent>
                    {DATE_FORMAT_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="p-4 bg-muted/40 rounded-lg border border-border">
                <p className="text-sm text-muted-foreground mb-1">Preview:</p>
                <p className="text-lg font-medium">
                  {format(new Date(), formData.settings.date_display_format)}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Image className="w-5 h-5" />
                Photo Galleries & Resources
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Configure upload limits for the photo gallery and resources modules
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="photo-gallery-max-mb" className="text-foreground">
                    Photo gallery max upload size (MB)
                  </Label>
                  <Input
                    id="photo-gallery-max-mb"
                    type="number"
                    min={1}
                    max={500}
                    step={1}
                    value={photoGalleryMaxMb}
                    onChange={(e) => setPhotoGalleryMaxMb(e.target.value === '' ? '' : Number(e.target.value))}
                    className="max-w-xs"
                    data-testid="input-photo-gallery-max-mb"
                  />
                  <p className="text-xs text-muted-foreground">
                    Applies to both public and members-only galleries. Defaults to 5MB.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="resource-max-mb" className="text-foreground">
                    Resource max upload size (MB)
                  </Label>
                  <Input
                    id="resource-max-mb"
                    type="number"
                    min={1}
                    max={500}
                    step={1}
                    value={resourceMaxMb}
                    onChange={(e) => setResourceMaxMb(e.target.value === '' ? '' : Number(e.target.value))}
                    className="max-w-xs"
                    data-testid="input-resource-max-mb"
                  />
                  <p className="text-xs text-muted-foreground">
                    Applies to files uploaded via Resources / File Management. Defaults to 25MB.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
            </TabsContent>
            {/* Logo & favicon */}
            <TabsContent value="logo" forceMount data-settings-tab="logo" className="mt-0 space-y-6 data-[state=inactive]:hidden">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Image className="w-5 h-5" />
                Portal Logo
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Upload a custom logo to display in the portal navigation
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label className="text-foreground">Current Logo</Label>
                <div className="border-2 border-dashed border-border rounded-lg p-4 bg-muted/40">
                  {formData.logo_url ? (
                    <div className="flex items-center gap-4">
                      <div 
                        className="bg-white border border-border rounded-lg p-2 flex items-center justify-center"
                        style={{ width: '200px', height: logoHeightPx }}
                      >
                        <img 
                          src={formData.logo_url} 
                          alt="Portal Logo" 
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <Button 
                        type="button"
                        variant="outline" 
                        size="sm"
                        onClick={() => setFormData({ ...formData, logo_url: '' })}
                        className="text-destructive hover:text-red-300 border-border"
                        data-testid="button-remove-logo"
                      >
                        <Trash2 className="w-4 h-4 mr-1" />
                        Remove
                      </Button>
                    </div>
                  ) : (
                    <div className="text-center py-4">
                      <Image className="w-12 h-12 text-muted-foreground mx-auto mb-2" />
                      <p className="text-sm text-muted-foreground">No logo uploaded</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-foreground">Upload New Logo</Label>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e.target.files?.[0], 'logo')}
                  data-testid="input-logo-file"
                />
                <div 
                  onClick={() => !uploadingLogo && logoInputRef.current?.click()}
                  className="flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-border rounded-lg cursor-pointer hover:border-primary hover:bg-muted transition-colors"
                >
                  {uploadingLogo ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin text-primary" />
                      <span className="text-sm text-primary">Uploading...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-5 h-5 text-muted-foreground" />
                      <span className="text-sm text-foreground">Click to upload image</span>
                    </>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="logo-height" className="text-foreground">Logo Height</Label>
                <Select 
                  value={formData.settings.logo_height} 
                  onValueChange={(value) => setFormData({
                    ...formData, 
                    settings: { ...formData.settings, logo_height: value }
                  })}
                >
                  <SelectTrigger data-testid="select-logo-height">
                    <SelectValue placeholder="Select height" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="small">Small (40px)</SelectItem>
                    <SelectItem value="medium">Medium (60px)</SelectItem>
                    <SelectItem value="large">Large (80px)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="logo-link" className="text-foreground">Logo Click Link (optional)</Label>
                <Input
                  id="logo-link"
                  type="url"
                  placeholder="https://example.com"
                  value={formData.settings.logo_link}
                  onChange={(e) => setFormData({
                    ...formData,
                    settings: { ...formData.settings, logo_link: e.target.value }
                  })}
                 
                  data-testid="input-logo-link"
                />
                <p className="text-xs text-muted-foreground">
                  When clicked, the logo will navigate to this URL. Leave empty to link to Events page.
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Image className="w-5 h-5" />
                Site Favicon
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Upload a custom favicon (browser tab icon)
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2">
                <Label className="text-foreground">Current Favicon</Label>
                <div className="border-2 border-dashed border-border rounded-lg p-4 bg-muted/40">
                  {formData.favicon_url ? (
                    <div className="flex items-center gap-4">
                      <div 
                        className="bg-white border border-border rounded-lg p-2 flex items-center justify-center"
                        style={{ width: '64px', height: '64px' }}
                      >
                        <img 
                          src={formData.favicon_url} 
                          alt="Site Favicon" 
                          className="max-h-full max-w-full object-contain"
                          style={{ imageRendering: 'pixelated' }}
                        />
                      </div>
                      <div className="flex-1">
                        <p className="text-sm font-medium text-foreground">Favicon uploaded</p>
                        <p className="text-xs text-muted-foreground">Preview at 64x64 pixels</p>
                      </div>
                      <Button 
                        type="button"
                        variant="outline" 
                        size="sm"
                        onClick={() => setFormData({ ...formData, favicon_url: '' })}
                        className="text-destructive hover:text-red-300 border-border"
                        data-testid="button-remove-favicon"
                      >
                        <Trash2 className="w-4 h-4 mr-1" />
                        Remove
                      </Button>
                    </div>
                  ) : (
                    <div className="text-center py-4">
                      <Image className="w-12 h-12 text-muted-foreground mx-auto mb-2" />
                      <p className="text-sm text-muted-foreground">No favicon uploaded</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-foreground">Upload New Favicon</Label>
                <input
                  ref={faviconInputRef}
                  type="file"
                  accept=".png,.ico,.svg,image/png,image/x-icon,image/svg+xml"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e.target.files?.[0], 'favicon')}
                  data-testid="input-favicon-file"
                />
                <div 
                  onClick={() => !uploadingFavicon && faviconInputRef.current?.click()}
                  className="flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-border rounded-lg cursor-pointer hover:border-primary hover:bg-muted transition-colors"
                >
                  {uploadingFavicon ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin text-primary" />
                      <span className="text-sm text-primary">Uploading...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-5 h-5 text-muted-foreground" />
                      <span className="text-sm text-foreground">Click to upload favicon</span>
                    </>
                  )}
                </div>
              </div>

              <div className="p-4 bg-blue-50 rounded-lg border border-blue-200">
                <h4 className="text-sm font-medium text-blue-900 mb-2">Recommended Specifications</h4>
                <ul className="text-xs text-blue-800 space-y-1">
                  <li><strong>Size:</strong> 32x32 pixels (or 16x16, 48x48, 64x64)</li>
                  <li><strong>Format:</strong> PNG (recommended), ICO, or SVG</li>
                  <li><strong>Background:</strong> Transparent PNG works best</li>
                </ul>
              </div>
            </CardContent>
          </Card>
            </TabsContent>
            {/* Email */}
            <TabsContent value="email" forceMount data-settings-tab="email" className="mt-0 space-y-6 data-[state=inactive]:hidden">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Mail className="w-5 h-5" />
                Email Settings
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Configure your outgoing email domain and sender details
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {tenant?.settings?.email_domain && (
                <div className="space-y-4 p-4 bg-muted/40 rounded-lg border border-border">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-medium text-foreground">Email Sending Domain</h4>
                    {tenant.settings.email_domain.status === 'verified' ? (
                      <span className="flex items-center gap-1 text-xs text-green-700">
                        <CheckCircle2 className="w-3 h-3" />
                        Verified
                      </span>
                    ) : tenant.settings.email_domain.status === 'pending' ? (
                      <span className="flex items-center gap-1 text-xs text-amber-800">
                        <AlertTriangle className="w-3 h-3" />
                        Pending Verification
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <AlertTriangle className="w-3 h-3" />
                        {tenant.settings.email_domain.status || 'Not configured'}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-foreground font-mono">
                    {tenant.settings.email_domain.domain}
                  </p>
                  {tenant.settings.email_domain.status === 'pending' && (
                    <p className="text-xs text-amber-800">
                      DNS records have been created. Verification can take up to 48 hours.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="email-from-name" className="text-foreground">Sender Name</Label>
                <Input
                  id="email-from-name"
                  value={formData.settings.email_from_name || ''}
                  onChange={(e) => setFormData({
                    ...formData,
                    settings: { 
                      ...formData.settings, 
                      email_from_name: e.target.value
                    }
                  })}
                  placeholder={tenant?.name || "Your Organization"}
                 
                  data-testid="input-email-from-name"
                />
                <p className="text-xs text-muted-foreground">
                  This name will appear in the "From" field of all emails sent from your portal.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="email-from-address" className="text-foreground">Sender Email Address</Label>
                <Input
                  id="email-from-address"
                  type="email"
                  value={formData.settings.email_from_address || ''}
                  onChange={(e) => setFormData({
                    ...formData,
                    settings: { 
                      ...formData.settings, 
                      email_from_address: e.target.value
                    }
                  })}
                  placeholder={tenant?.settings?.email_domain?.domain ? `noreply@${tenant.settings.email_domain.domain}` : "noreply@yourdomain.com"}
                 
                  data-testid="input-email-from-address"
                />
                <p className="text-xs text-muted-foreground">
                  {tenant?.settings?.email_domain?.domain 
                    ? `Leave blank to use the default: noreply@${tenant.settings.email_domain.domain}`
                    : "The email address that will appear in the 'From' field of outgoing emails."}
                </p>
              </div>
            </CardContent>
          </Card>
            </TabsContent>
            {/* Member access */}
            <TabsContent value="access" forceMount data-settings-tab="access" className="mt-0 space-y-6 data-[state=inactive]:hidden">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Shield className="w-5 h-5" />
                Member Authentication
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Configure login options for portal members
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4 p-4 bg-muted/40 rounded-lg border border-border">
                <div className="space-y-1">
                  <Label htmlFor="member-portal-login" className="text-foreground font-medium">Allow member portal login</Label>
                  <p className="text-sm text-muted-foreground">
                    When disabled, only members of the primary organisation can start a portal session.
                    Admin login and existing member sessions are not affected.
                  </p>
                </div>
                <Switch
                  id="member-portal-login"
                  checked={formData.settings.member_portal_login_enabled}
                  onCheckedChange={(checked) => setFormData({
                    ...formData,
                    settings: { ...formData.settings, member_portal_login_enabled: checked }
                  })}
                  data-testid="switch-member-portal-login"
                />
              </div>
              <div className="flex items-center justify-between gap-4 p-4 bg-muted/40 rounded-lg border border-border">
                <div className="space-y-1">
                  <Label htmlFor="show-member-balances-tab" className="text-foreground font-medium">Show Balances tab on member records</Label>
                  <p className="text-sm text-muted-foreground">Controls both member record views only. Saved balances, reports and the portal Balances page are unchanged.</p>
                </div>
                <Switch
                  id="show-member-balances-tab"
                  checked={formData.settings.show_member_balances_tab}
                  disabled={saving}
                  onCheckedChange={checked => setFormData(prev => ({
                    ...prev, settings: { ...prev.settings, show_member_balances_tab: checked }
                  }))}
                />
              </div>
              <MemberCpdPresentationSettings settings={formData.settings}
                disabled={saving || !['owner', 'admin', 'super_admin'].includes(tenantUser?.role)}
                onChange={updates => setFormData(prev => ({
                  ...prev, settings: { ...prev.settings, ...updates }
                }))} />
              {!formData.settings.member_portal_login_enabled && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  <p>Member portal access is paused for members outside the primary organisation.</p>
                </div>
              )}
              <div className="flex items-center justify-between p-4 bg-muted/40 rounded-lg border border-border">
                <div className="space-y-1">
                  <Label htmlFor="google-login" className="text-foreground font-medium">Allow Google Sign-In for Portal Members</Label>
                  <p className="text-sm text-muted-foreground">
                    When disabled, portal members can only log in with email and password. 
                    This does not affect your admin account login or "Access Portal" SSO.
                  </p>
                </div>
                <Switch
                  id="google-login"
                  checked={formData.settings.member_google_login_enabled}
                  onCheckedChange={(checked) => setFormData({
                    ...formData,
                    settings: { ...formData.settings, member_google_login_enabled: checked }
                  })}
                  data-testid="switch-member-google-login"
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Search className="w-5 h-5" />
                Search Engine Indexing
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Control whether search engines can discover and index your site
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-4 bg-muted/40 rounded-lg border border-border">
                <div className="space-y-1">
                  <Label htmlFor="search-indexing" className="text-foreground font-medium">Allow Search Engine Indexing</Label>
                  <p className="text-sm text-muted-foreground">
                    When disabled, search engines like Google and Bing will be instructed not to index your site. 
                    Keep this off for development and staging sites.
                  </p>
                </div>
                <Switch
                  id="search-indexing"
                  checked={formData.settings.allow_search_indexing}
                  onCheckedChange={(checked) => setFormData({
                    ...formData,
                    settings: { ...formData.settings, allow_search_indexing: checked }
                  })}
                  data-testid="switch-allow-search-indexing"
                />
              </div>
              {!formData.settings.allow_search_indexing && (
                <div className="flex items-start gap-3 p-3 bg-amber-50 border border-amber-200 rounded-lg">
                  <AlertTriangle className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
                  <p className="text-sm text-amber-800">
                    Search engines will be blocked from indexing this site. Enable this when your site is ready for production.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
            </TabsContent>

          {FORM_TABS.includes(tab) && (
            <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-end gap-3 border-t bg-background px-4 py-3">
              <p className="text-sm text-muted-foreground">Saves General, Logo &amp; favicon, Email and Member access.</p>
              <Button type="submit" disabled={saving} data-testid="button-save">
                {saving
                  ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  : <Save className="mr-2 h-4 w-4" />}
                Save settings
              </Button>
            </div>
          )}
        </form>

            {/* Membership */}
            <TabsContent value="membership" forceMount data-settings-tab="membership" className="mt-0 space-y-6 data-[state=inactive]:hidden">
          <Card>
            <CardHeader><CardTitle >Voucher schemes</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {voucherSettingsError && <p role="alert" className="text-destructive">{voucherSettingsError}</p>}
              {voucherSettings && <>
                <div className="flex items-center justify-between">
                  <Label htmlFor="individual-vouchers-enabled" className="text-foreground font-medium">Enable individual member vouchers</Label>
                  <Switch id="individual-vouchers-enabled" checked={voucherSettings.individual_vouchers_enabled.value === 'true'} onCheckedChange={checked => setVoucherSettings(previous => ({ ...previous, individual_vouchers_enabled: { ...previous.individual_vouchers_enabled, value: String(checked) } }))} />
                </div>
                <p className="text-sm text-muted-foreground">Turning this off prevents new personal issuance and spending; existing balances and history remain available.</p>
                {['organization', 'member'].map(owner => {
                  const key = `${owner}_voucher_display_name`;
                  return <div key={key} className="space-y-2">
                    <Label htmlFor={key} className="text-foreground">{owner === 'organization' ? 'Organisation' : 'Individual member'} display name</Label>
                    <Input id={key} value={voucherSettings[key].value} placeholder="Training Voucher" onChange={event => setVoucherSettings(previous => ({ ...previous, [key]: { ...previous[key], value: event.target.value } }))} />
                    <p className="text-sm text-muted-foreground">Blank uses Training Voucher, independently of the other scheme.</p>
                  </div>;
                })}
                <Button type="button" disabled={savingVoucherSettings} onClick={saveVoucherSettings}>{savingVoucherSettings ? 'Saving…' : 'Save voucher settings'}</Button>
              </>}
            </CardContent>
          </Card>

          <MembershipChangePolicySettings key={`membership-change-policy-${tenant?.id}`} tenantId={tenant?.id} />

          <MembershipRenewalJourneySettings key={`membership-renewal-journey-${tenant?.id}`} tenantId={tenant?.id} />

          <MembershipRenewalJourneySettings key={`membership-joining-journey-${tenant?.id}`} tenantId={tenant?.id} joining />
            </TabsContent>
            {/* Features */}
            <TabsContent value="features" forceMount data-settings-tab="features" className="mt-0 space-y-6 data-[state=inactive]:hidden">
          <CookieConsentSettings key={`cookie-consent-${tenant?.id}`} tenantId={tenant?.id} />

          <JobAlertsSettings key={`job-alerts-${tenant?.id}`} tenantId={tenant?.id} />

          <MemberAiAssistantSettings key={tenant?.id} tenantId={tenant?.id} />
            </TabsContent>
            {/* Connections */}
            <TabsContent value="connections" forceMount data-settings-tab="connections" className="mt-0 space-y-6 data-[state=inactive]:hidden">
          <Card>
            <CardHeader>
              <CardTitle >Xero Integration</CardTitle>
              <CardDescription className="text-muted-foreground">
                Connect your Xero account for automatic invoice creation
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {isXeroAuthenticated ? (
                <div className="flex items-start gap-3 p-4 bg-green-50 border border-green-200 rounded-lg">
                  <CheckCircle2 className="w-5 h-5 text-green-700 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <h3 className="font-semibold text-green-700 mb-1">Connected</h3>
                    <p className="text-sm text-green-800">
                      Your Xero account is connected and ready to create invoices.
                    </p>
                    {xeroTokens[0]?.tenant_name && (
                      <p className="text-sm text-green-800 mt-1">
                        <strong>Company:</strong> {xeroTokens[0].tenant_name}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg">
                  <p className="text-sm text-amber-800">
                    <strong>Authentication Required</strong> - Connect to Xero to enable automatic invoice creation.
                  </p>
                </div>
              )}

              <Button
                type="button"
                onClick={handleXeroAuthenticate}
                disabled={xeroLoading}
                className="w-full"
                data-testid="button-xero-auth"
              >
                {xeroLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Authenticating...
                  </>
                ) : isXeroAuthenticated ? (
                  <>
                    <ExternalLink className="w-4 h-4 mr-2" />
                    Re-authenticate with Xero
                  </>
                ) : (
                  <>
                    <ExternalLink className="w-4 h-4 mr-2" />
                    Authenticate with Xero
                  </>
                )}
              </Button>

              {(isXeroAuthenticated || accountingProvider === 'quickbooks') && (
                <>
                  <div className="pt-4 border-t border-border">
                    <h4 className="text-sm font-medium text-foreground mb-3">VAT Rates</h4>
                    {vatSyncResult && (
                      <div className={`mb-3 flex items-start gap-2 p-3 rounded-lg ${
                        vatSyncResult.success 
                          ? 'bg-green-50 border border-green-200' 
                          : 'bg-red-50 border border-red-200'
                      }`}>
                        {vatSyncResult.success ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-green-700 mt-0.5" />
                            <span className="text-sm text-green-800">Synced {vatSyncResult.count} VAT rates</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-4 h-4 text-destructive mt-0.5" />
                            <span className="text-sm text-red-800">{vatSyncResult.error}</span>
                          </>
                        )}
                      </div>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleSyncVatRates}
                      disabled={vatSyncLoading}
                      className="w-full border-border text-foreground"
                      data-testid="button-sync-vat"
                    >
                      {vatSyncLoading ? (
                        <>
                          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                          Syncing...
                        </>
                      ) : (
                        <>
                          <RefreshCw className="w-4 h-4 mr-2" />
                          Sync VAT Rates from {accountingProvider === 'quickbooks' ? 'QuickBooks' : 'Xero'}
                        </>
                      )}
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <OutlookConnection />
            </TabsContent>
            {/* Maintenance */}
            <TabsContent value="maintenance" forceMount data-settings-tab="maintenance" className="mt-0 space-y-6 data-[state=inactive]:hidden">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Database className="w-5 h-5" />
                Database Utilities
              </CardTitle>
              <CardDescription className="text-muted-foreground">
                Administrative tools for data maintenance
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-3">
                <h4 className="text-sm font-medium text-foreground flex items-center gap-2">
                  <Building2 className="w-4 h-4" />
                  Backfill Organisation Created Dates
                </h4>
                <p className="text-xs text-muted-foreground">
                  Set a created date for organisations that don't have one.
                </p>
                <div className="flex gap-3">
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="outline" className="border-border text-foreground" data-testid="button-backfill-date">
                        <Calendar className="w-4 h-4 mr-2" />
                        {format(backfillDate, 'dd MMM yyyy')}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0">
                      <CalendarComponent
                        mode="single"
                        selected={backfillDate}
                        onSelect={(date) => date && setBackfillDate(date)}
                        initialFocus
                      />
                    </PopoverContent>
                  </Popover>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleBackfillOrgDates}
                    disabled={backfillLoading}
                    className="border-border text-foreground"
                    data-testid="button-backfill-run"
                  >
                    {backfillLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Running...
                      </>
                    ) : (
                      'Run Backfill'
                    )}
                  </Button>
                </div>
                {backfillResult && (
                  <div className={`flex items-center gap-2 text-sm ${
                    backfillResult.success ? 'text-green-700' : 'text-destructive'
                  }`}>
                    {backfillResult.success ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Updated {backfillResult.updated} organisations
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-4 h-4" />
                        {backfillResult.error}
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-border pt-6 space-y-3">
                <h4 className="text-sm font-medium text-foreground flex items-center gap-2">
                  <Users className="w-4 h-4" />
                  Fix Blog Author Handles
                </h4>
                <p className="text-xs text-muted-foreground">
                  Create member handles and fix blog author slugs for existing posts.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleFixBlogHandles}
                  disabled={fixBlogHandlesLoading}
                  className="border-border text-foreground"
                  data-testid="button-fix-handles"
                >
                  {fixBlogHandlesLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Running...
                    </>
                  ) : (
                    'Fix Blog Handles'
                  )}
                </Button>
                {fixBlogHandlesResult && (
                  <div className={`flex items-center gap-2 text-sm ${
                    fixBlogHandlesResult.success ? 'text-green-700' : 'text-destructive'
                  }`}>
                    {fixBlogHandlesResult.success ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Fixed {fixBlogHandlesResult.slugsUpdated} slugs, created {fixBlogHandlesResult.handlesCreated} handles
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-4 h-4" />
                        {fixBlogHandlesResult.error}
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="border-t border-border pt-6 space-y-3">
                <h4 className="text-sm font-medium text-foreground flex items-center gap-2">
                  <Menu className="w-4 h-4" />
                  Navigation Tenant Assignment
                </h4>
                <p className="text-xs text-muted-foreground">
                  View and fix tenant assignments for portal navigation items, menus, and navigation items.
                </p>
                <div className="flex flex-wrap gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleNavDiagnostics}
                    disabled={navDiagnosticsLoading}
                    className="border-border text-foreground"
                    data-testid="button-nav-diagnostics"
                  >
                    {navDiagnosticsLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Loading...
                      </>
                    ) : (
                      <>
                        <Eye className="w-4 h-4 mr-2" />
                        View Diagnostics
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleNavBackfill}
                    disabled={navBackfillLoading}
                    className="border-border text-foreground"
                    data-testid="button-nav-backfill"
                  >
                    {navBackfillLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                        Running...
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-4 h-4 mr-2" />
                        Backfill to Current Tenant
                      </>
                    )}
                  </Button>
                </div>
                {navBackfillResult && (
                  <div className={`flex items-center gap-2 text-sm ${
                    navBackfillResult.success ? 'text-green-700' : 'text-destructive'
                  }`}>
                    {navBackfillResult.success ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        Backfill complete for {navBackfillResult.targetTenant}
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-4 h-4" />
                        {navBackfillResult.error}
                      </>
                    )}
                  </div>
                )}
                {navDiagnosticsResult && navDiagnosticsResult.success && (
                  <div className="mt-4 space-y-3">
                    <div className="text-xs text-muted-foreground">
                      <strong className="text-foreground">Tenants:</strong>
                      <ul className="mt-1 ml-4 list-disc">
                        {navDiagnosticsResult.tenants?.map(t => (
                          <li key={t.id}>{t.name} ({t.slug}) - {t.id}</li>
                        ))}
                      </ul>
                    </div>
                    {Object.entries(navDiagnosticsResult.navigation || {}).map(([table, info]) => (
                      <div key={table} className="text-xs text-muted-foreground">
                        <strong className="text-foreground">{table}:</strong> {info.total || 0} records
                        {info.byTenantId && (
                          <ul className="mt-1 ml-4 list-disc">
                            {Object.entries(info.byTenantId).map(([tid, items]) => (
                              <li key={tid}>
                                tenant_id={tid === 'null' ? <span className="text-amber-800">NULL</span> : tid.substring(0, 8) + '...'}: {items.length} items
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
            </TabsContent>
      </Tabs>
    </AdminPageShell>
  );
}

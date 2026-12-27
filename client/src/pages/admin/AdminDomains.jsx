import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Loader2, Globe, Plus, Trash2, RefreshCw, CheckCircle2, AlertCircle, Clock, Copy, ExternalLink, Mail } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import { setActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";
import AdminPageShell from "@/components/admin/AdminPageShell";
import { getEmailDomainWebhookDisplayState } from "@shared/emailDomainWebhooks.js";
import { withoutProviderName } from "@shared/emailProviderWording.js";
import { platformDomain } from "@shared/platformHost.js";

async function apiRequest(url, options = {}) {
  const response = await adminFetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });
  
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(withoutProviderName(error.error || error.message || 'Request failed'));
  }
  
  return response.json();
}

export default function AdminDomains() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [tenant, setTenant] = useState(null);
  const [domains, setDomains] = useState([]);
  const [newDomain, setNewDomain] = useState("");
  const [addingDomain, setAddingDomain] = useState(false);
  const [newEmailDomain, setNewEmailDomain] = useState("");
  const [configuringEmailDomain, setConfiguringEmailDomain] = useState(false);
  const [latestWebhookStatus, setLatestWebhookStatus] = useState(undefined);
  const [actionLoading, setActionLoading] = useState({});

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const response = await fetch('/api/auth/tenant-user-me', { credentials: 'include' });
        if (response.ok) {
          const data = await response.json();
          if (data.authenticated && data.tenantUser) {
            setTenant(data.tenant);
            setActiveTenantId(data.tenant?.id);
            fetchDomainData();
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

  const fetchDomainData = async () => {
    try {
      const data = await apiRequest('/api/functions/get-tenant-domains');
      setTenant(prev => ({ ...prev, ...data.tenant }));
      setDomains(data.domains || []);
    } catch (err) {
      console.error('Failed to fetch domain data:', err);
      toast({
        title: "Error",
        description: "Failed to load domain settings",
        variant: "destructive"
      });
    }
  };

  const handleAddDomain = async (e) => {
    e.preventDefault();
    if (!newDomain.trim()) return;
    
    const domain = newDomain.trim().toLowerCase();
    if (!domain.includes('.') || domain.includes(' ')) {
      toast({
        title: "Invalid domain",
        description: "Please enter a valid domain name (e.g., example.com)",
        variant: "destructive"
      });
      return;
    }
    
    setActionLoading(prev => ({ ...prev, addDomain: true }));
    try {
      await apiRequest('/api/functions/add-tenant-domain', {
        method: 'POST',
        body: JSON.stringify({ domain }),
      });
      setNewDomain("");
      setAddingDomain(false);
      toast({
        title: "Domain added",
        description: "Your custom domain has been added. Please configure your DNS."
      });
      fetchDomainData();
    } catch (err) {
      toast({
        title: "Failed to add domain",
        description: err.message || "Please try again.",
        variant: "destructive"
      });
    } finally {
      setActionLoading(prev => ({ ...prev, addDomain: false }));
    }
  };

  const handleRemoveDomain = async (domain) => {
    if (!window.confirm(`Remove ${domain}? Visitors will no longer reach your workspace at this address.`)) return;
    setActionLoading(prev => ({ ...prev, [`remove-${domain}`]: true }));
    try {
      await apiRequest('/api/functions/remove-tenant-domain', {
        method: 'POST',
        body: JSON.stringify({ domain }),
      });
      toast({
        title: "Domain removed",
        description: "Your custom domain has been removed."
      });
      fetchDomainData();
    } catch (err) {
      toast({
        title: "Failed to remove domain",
        description: err.message || "Please try again.",
        variant: "destructive"
      });
    } finally {
      setActionLoading(prev => ({ ...prev, [`remove-${domain}`]: false }));
    }
  };

  const handleVerifyDomain = async (domain) => {
    setActionLoading(prev => ({ ...prev, [`verify-${domain}`]: true }));
    try {
      const data = await apiRequest('/api/functions/verify-tenant-domain', {
        method: 'POST',
        body: JSON.stringify({ domain }),
      });
      if (data.verified) {
        toast({
          title: "Domain verified",
          description: "Your DNS is pointing to us. The security certificate can take a few minutes."
        });
      } else {
        toast({
          title: "Verification pending",
          description: data.checked === false
            ? "We could not check the domain just now. Please try again."
            : "DNS records not yet detected. This can take up to 48 hours."
        });
      }
      fetchDomainData();
    } catch (err) {
      toast({
        title: "Verification failed",
        description: err.message || "Please check your DNS settings.",
        variant: "destructive"
      });
    } finally {
      setActionLoading(prev => ({ ...prev, [`verify-${domain}`]: false }));
    }
  };

  const handleProvisionEmailDomain = async (customDomain = null) => {
    setActionLoading(prev => ({ ...prev, provisionEmail: true }));
    try {
      const body = customDomain ? { emailDomain: customDomain } : {};
      const result = await apiRequest('/api/functions/provision-mailgun-domain', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setNewEmailDomain("");
      setConfiguringEmailDomain(false);
      setLatestWebhookStatus(undefined);
      toast({
        title: "Email domain provisioned",
        description: result.is_custom 
          ? "Email domain created. Please configure the required DNS records at your domain registrar."
          : "Your email domain has been created. Verification may take a few minutes."
      });
      fetchDomainData();
    } catch (err) {
      toast({
        title: "Failed to provision email domain",
        description: err.message || "Please try again.",
        variant: "destructive"
      });
    } finally {
      setActionLoading(prev => ({ ...prev, provisionEmail: false }));
    }
  };

  const handleSubmitEmailDomain = (e) => {
    e.preventDefault();
    if (!newEmailDomain.trim()) {
      handleProvisionEmailDomain();
      return;
    }
    const domain = newEmailDomain.trim().toLowerCase();
    if (!domain.includes('.') || domain.includes(' ')) {
      toast({
        title: "Invalid domain",
        description: "Please enter a valid domain name (e.g., mail.example.com)",
        variant: "destructive"
      });
      return;
    }
    handleProvisionEmailDomain(domain);
  };

  const handleVerifyEmailDomain = async () => {
    setActionLoading(prev => ({ ...prev, verifyEmail: true }));
    try {
      const data = await apiRequest('/api/functions/verify-mailgun-domain', {
        method: 'POST',
      });
      setLatestWebhookStatus(data.webhooks ?? null);
      const isVerified = data.verified || data.status === 'verified';
      const webhookDisplay = getEmailDomainWebhookDisplayState({
        webhooks: data.webhooks,
        emailStatus: isVerified ? 'verified' : data.status,
      });
      if (isVerified && data.tracking_tls_ready && webhookDisplay.allRegistered) {
        toast({
          title: "Email domain verified",
          description: "Sending, link tracking and delivery reports are all ready."
        });
      } else if (isVerified && webhookDisplay.state === 'error') {
        toast({
          title: "Sending domain verified, delivery reports not ready",
          description: "Try Check status again in a few minutes.",
          variant: "destructive"
        });
      } else if (isVerified) {
        toast({
          title: "Sending domain verified",
          description: withoutProviderName(data.tracking_tls_action) || "Secure link tracking is still waiting for its certificate.",
        });
      } else {
        toast({
          title: "Verification pending",
          description: "DNS records are propagating. This can take a few hours."
        });
      }
      fetchDomainData();
    } catch (err) {
      toast({
        title: "Verification failed",
        description: err.message || "Please try again later.",
        variant: "destructive"
      });
    } finally {
      setActionLoading(prev => ({ ...prev, verifyEmail: false }));
    }
  };

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case 'verified':
      case 'active':
        return <Badge variant="secondary" className="bg-green-100 text-green-800"><CheckCircle2 className="w-3 h-3 mr-1" /> Active</Badge>;
      case 'pending':
        return <Badge variant="secondary" className="bg-amber-100 text-amber-800"><Clock className="w-3 h-3 mr-1" /> Pending DNS</Badge>;
      case 'error':
        return <Badge variant="destructive"><AlertCircle className="w-3 h-3 mr-1" /> Error</Badge>;
      default:
        return <Badge variant="outline"><Clock className="w-3 h-3 mr-1" /> {status}</Badge>;
    }
  };

  const defaultDomain = tenant?.slug ? `${tenant.slug}.${platformDomain(window.location.hostname)}` : null;
  const emailDomain = tenant?.settings?.email_domain;
  const emailStatus = emailDomain?.status;
  const emailDomainName = emailDomain?.domain;
  const fromEmail = emailDomain?.from_email;
  const trackingReady = emailDomain?.tracking_tls_ready === true;
  const effectiveWebhooks = latestWebhookStatus !== undefined ? latestWebhookStatus : emailDomain?.webhooks;
  const webhookDisplay = getEmailDomainWebhookDisplayState({
    webhooks: effectiveWebhooks,
    emailStatus,
  });

  const needsSetup = !emailDomain || emailStatus === 'pending_setup' || !emailDomainName;
  const checks = [
    ['Sending', emailStatus === 'verified' ? 'Verified' : 'Waiting for DNS', emailStatus === 'verified'],
    ['Secure link tracking', trackingReady ? 'Ready' : 'Not ready', trackingReady],
    ['Delivery reports', ...{
      ready: ['Ready', true], error: ['Needs attention', false],
      unchecked: ['Not checked yet', false], pending_domain: ['Waiting for verification', false],
    }[webhookDisplay.state]],
  ];

  const copyRow = (type, name, value, testId) => (
    <div className="flex items-center gap-3 rounded-lg border bg-muted/40 p-3 text-sm" key={testId}>
      <div className="grid min-w-0 flex-1 grid-cols-[4rem_minmax(0,1fr)] gap-x-2 font-mono text-xs">
        <span className="text-muted-foreground">Type</span><span>{type}</span>
        <span className="text-muted-foreground">Name</span><span className="break-all">{name}</span>
        <span className="text-muted-foreground">Value</span><span className="break-all">{value}</span>
      </div>
      <Button size="icon" variant="ghost" onClick={() => copyToClipboard(value)} aria-label="Copy value" data-testid={testId}>
        <Copy className="h-4 w-4" />
      </Button>
    </div>
  );

  const emailForm = (
    <form onSubmit={handleSubmitEmailDomain} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="email-domain">{needsSetup ? 'Your own email domain (optional)' : 'New email domain (optional)'}</Label>
        <Input id="email-domain" placeholder="mail.example.com" value={newEmailDomain}
          onChange={(e) => setNewEmailDomain(e.target.value)} data-testid="input-email-domain" />
        <p className="text-xs text-muted-foreground">
          Leave blank to use the address we provide. With your own domain, you add the DNS records yourself.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={actionLoading.provisionEmail} data-testid="button-submit-email-domain">
          {actionLoading.provisionEmail && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {newEmailDomain.trim() ? 'Use my domain' : 'Use the provided address'}
        </Button>
        {!needsSetup && (
          <Button type="button" variant="outline" data-testid="button-cancel-email-domain"
            onClick={() => { setConfiguringEmailDomain(false); setNewEmailDomain(""); }}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );

  return (
    <AdminPageShell title="Domains" intro="Where people find your workspace, and the address your emails come from." loading={loading}>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Globe className="h-5 w-5 text-primary" />Web address</CardTitle>
          <CardDescription>Your iConnect address always works. You can also add your own domain.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {defaultDomain && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
              <span className="w-full min-w-0 break-all text-sm font-semibold sm:w-auto sm:flex-1" data-testid="text-default-domain">{defaultDomain}</span>
              <Badge variant="outline">iConnect address</Badge>
              {getStatusBadge('active')}
              <Button size="icon" variant="ghost" aria-label="Open in a new tab" data-testid="button-open-default-domain"
                onClick={() => window.open(`https://${defaultDomain}`, '_blank')}>
                <ExternalLink className="h-4 w-4" />
              </Button>
            </div>
          )}

          {domains.map((domain) => (
            <div key={domain.name} className="space-y-2">
              <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3" data-testid={`domain-item-${domain.name}`}>
                <span className="w-full min-w-0 break-all text-sm font-semibold sm:w-auto sm:flex-1">{domain.name}</span>
                {domain.checked === false ? <Badge variant="outline"><Clock className="w-3 h-3 mr-1" /> Not checked</Badge> : getStatusBadge(domain.verified ? 'verified' : 'pending')}
                <Button size="sm" variant="outline" onClick={() => handleVerifyDomain(domain.name)}
                  disabled={actionLoading[`verify-${domain.name}`]} data-testid={`button-verify-${domain.name}`}>
                  <RefreshCw className={`mr-1 h-4 w-4 ${actionLoading[`verify-${domain.name}`] ? 'animate-spin' : ''}`} />
                  Verify
                </Button>
                <Button size="icon" variant="ghost" onClick={() => handleRemoveDomain(domain.name)} aria-label={`Remove ${domain.name}`}
                  disabled={actionLoading[`remove-${domain.name}`]} className="text-destructive" data-testid={`button-remove-${domain.name}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              {!domain.verified && domain.records?.length > 0 && (
                <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-4" data-testid={`dns-required-${domain.name}`}>
                  <p className="text-sm">
                    <span className="font-semibold">
                      {domain.records.length > 1 ? 'Add these records' : 'Add this record'} at your domain registrar, then press Verify.
                    </span>{" "}
                    <span className="text-muted-foreground">Changes can take up to 48 hours.</span>
                  </p>
                  {domain.records.map((record, index) => copyRow(record.type, record.name, record.value, `button-copy-record-${index}`))}
                </div>
              )}
            </div>
          ))}

          {addingDomain ? (
            <form onSubmit={handleAddDomain} className="space-y-3">
              <Label htmlFor="new-domain">Domain name</Label>
              <div className="flex flex-wrap gap-2">
                <Input id="new-domain" className="min-w-48 flex-1" placeholder="members.example.org" value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value)} data-testid="input-new-domain" />
                <Button type="submit" disabled={actionLoading.addDomain} data-testid="button-add-domain-submit">
                  {actionLoading.addDomain && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Add domain
                </Button>
                <Button type="button" variant="outline" onClick={() => setAddingDomain(false)} data-testid="button-cancel-add-domain">
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <Button variant="outline" onClick={() => setAddingDomain(true)} data-testid="button-add-domain">
              <Plus className="mr-2 h-4 w-4" /> Add your own domain
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5 text-primary" />Email sending</CardTitle>
          <CardDescription>The domain your workspace sends email from.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {needsSetup ? emailForm : (
            <>
              <div className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                  <span className="block break-all text-sm font-semibold" data-testid="text-email-domain">{emailDomainName}</span>
                  {fromEmail && <span className="block break-all text-xs text-muted-foreground">Sends from {fromEmail}</span>}
                </div>
                {emailDomain?.is_custom && <Badge variant="outline" data-testid="badge-email-custom">Your domain</Badge>}
                <Button variant="outline" size="sm" onClick={handleVerifyEmailDomain} disabled={actionLoading.verifyEmail} data-testid="button-verify-email-domain">
                  <RefreshCw className={`mr-1 h-4 w-4 ${actionLoading.verifyEmail ? 'animate-spin' : ''}`} />
                  Check status
                </Button>
                {!configuringEmailDomain && (
                  <Button variant="ghost" size="sm" onClick={() => setConfiguringEmailDomain(true)} data-testid="button-change-email-domain">
                    Change domain
                  </Button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-3" data-testid="tracking-readiness-states">
                {checks.map(([label, value, ok]) => (
                  <div key={label} className="flex items-center gap-2 rounded-lg border p-3">
                    {ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" /> : <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />}
                    <span className="text-sm">
                      <span className="block font-semibold">{label}</span>
                      <span className="block text-muted-foreground">{value}</span>
                    </span>
                  </div>
                ))}
              </div>

              {configuringEmailDomain && emailForm}

              {emailStatus !== 'verified' && emailDomain?.is_custom && emailDomain?.required_dns_records && (
                <div className="space-y-2" data-testid="alert-dns-records">
                  <p className="text-sm font-semibold">Add these records at your domain registrar</p>
                  {emailDomain.required_dns_records.map((record, idx) => copyRow(
                    record.priority ? `${record.type} (priority ${record.priority})` : record.type,
                    record.name, record.value, `button-copy-dns-${idx}`,
                  ))}
                </div>
              )}

              {(!trackingReady || emailStatus !== 'verified') && (
                <Alert>
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle>{emailStatus !== 'verified' ? 'Verification in progress' : 'Link tracking is not ready'}</AlertTitle>
                  <AlertDescription>
                    {withoutProviderName(emailDomain?.tracking_tls_action) || 'This usually takes a few minutes to a few hours. Press "Check status" to update.'}
                    {emailDomain?.tracking_tls_dns_records?.length > 0 && (
                      <ul className="mt-2 list-disc break-all pl-5 font-mono text-xs">
                        {emailDomain.tracking_tls_dns_records.map((record, index) => (
                          <li key={`${record.type}-${record.name}-${index}`}>{record.type} {record.name}</li>
                        ))}
                      </ul>
                    )}
                  </AlertDescription>
                </Alert>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </AdminPageShell>
  );
}

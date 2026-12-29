import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Loader2, Mail, RefreshCw, CheckCircle2, AlertTriangle, ExternalLink, Unlink, Clock, Video } from 'lucide-react';
import { useToast } from '@/components/ui/use-toast';

function formatSyncFrequency(minutes) {
  if (!minutes) return null;
  if (minutes < 60) return `every ${minutes} minutes`;
  if (minutes === 60) return 'every hour';
  if (minutes < 1440) return `every ${minutes / 60} hours`;
  return 'daily';
}

const OUTLOOK_ERROR_MESSAGES = {
  access_denied: 'Microsoft authorization was cancelled or denied. Retry when you are ready and approve the requested permissions.',
  oauth_denied: 'Microsoft authorization was cancelled or denied. Retry when you are ready and approve the requested permissions.',
  no_refresh_token: 'Microsoft did not issue an offline token. Reconnect and approve the requested permissions.',
  token_exchange_failed: 'Microsoft could not complete authorization. Please reconnect.',
  save_failed: 'Microsoft authorization succeeded, but the connection could not be saved. Retry the connection; if it fails again, contact support.',
  csrf_error: 'The authorization session expired. Please start the connection again.',
  invalid_state: 'The Microsoft authorization session is invalid or expired. Start the connection again from this page.',
  missing_params: 'Microsoft returned an incomplete authorization response. Start the connection again; if it continues, contact support.',
  user_info_failed: 'Microsoft authorized access, but we could not load your account details. Retry the connection and confirm your account is available.',
  callback_failed: 'We could not finish the Microsoft connection. Retry from this page; if it fails again, contact support.',
  config: 'Microsoft 365 is not configured for this site. Contact an administrator before retrying.',
  configuration_error: 'Microsoft 365 is not configured for this site. Contact an administrator before retrying.',
  configuration_failed: 'Microsoft 365 is not configured for this site. Contact an administrator before retrying.',
  config_error: 'Microsoft 365 is not configured for this site. Contact an administrator before retrying.',
  provider: 'Microsoft could not complete the request. Retry the connection; if Microsoft continues to reject it, contact your administrator.',
  provider_failed: 'Microsoft could not complete the request. Retry the connection; if Microsoft continues to reject it, contact your administrator.',
  provider_error: 'Microsoft could not complete the request. Retry the connection; if Microsoft continues to reject it, contact your administrator.'
};

const GENERIC_OUTLOOK_ERROR = 'Microsoft authorization could not be completed because of a provider or site configuration error. Retry the connection; if it fails again, contact your administrator.';

function removeOutlookCallbackParams() {
  const url = new URL(window.location.href);
  url.searchParams.delete('outlook_connected');
  url.searchParams.delete('outlook_error');
  const search = url.searchParams.toString();
  window.history.replaceState(
    window.history.state,
    '',
    `${url.pathname}${search ? `?${search}` : ''}${url.hash}`
  );
}

// tone="dark" matches the slate admin settings page; the default keeps the light look used elsewhere.
const DARK_CARD = 'dark admin-dark-surface bg-slate-800/50 border-slate-700 text-slate-200';
const AMBER_LIGHT = 'bg-amber-50 border-amber-200 text-amber-900';
const AMBER_DARK = 'bg-amber-950/30 border-amber-700/60 text-amber-200';

// variant="teams" presents the same Microsoft 365 connection as the Teams card on admin Integrations.
export default function OutlookConnection({ isAdmin = false, tone = 'light', variant = 'outlook' }) {
  const dark = tone === 'dark';
  const teams = variant === 'teams';
  const amber = dark ? AMBER_DARK : AMBER_LIGHT;
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [connection, setConnection] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [syncFrequency, setSyncFrequency] = useState(null);
  const [connectionError] = useState(() => {
    const code = new URLSearchParams(window.location.search).get('outlook_error');
    return code ? (OUTLOOK_ERROR_MESSAGES[code] || GENERIC_OUTLOOK_ERROR) : null;
  });
  const [statusError, setStatusError] = useState(null);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const justConnected = urlParams.get('outlook_connected') === 'true';

    if (justConnected) {
      toast({
        title: teams ? 'Microsoft account connected' : 'Outlook Connected',
        description: `Your ${teams ? 'Microsoft' : 'Outlook'} account has been connected successfully.`,
      });
    }

    fetchConnectionStatus();
    fetchSyncFrequency();

    if (connectionError) {
      toast({
        title: 'Connection Failed',
        description: connectionError,
        variant: 'destructive',
      });
    }

    if (justConnected || connectionError) removeOutlookCallbackParams();
  }, []);

  const fetchConnectionStatus = async () => {
    setStatusError(null);
    try {
      const response = await fetch('/api/outlook/status', { credentials: 'include' });
      if (!response.ok) {
        throw new Error(`status request returned ${response.status}`);
      }
      const data = await response.json();
      setConnection(data);
    } catch (err) {
      console.error('Failed to fetch Outlook status:', err);
      setStatusError('We could not load the Outlook connection status. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  };

  const fetchSyncFrequency = async () => {
    try {
      const response = await fetch('/api/admin/outlook-sync-settings', { credentials: 'include' });
      if (response.ok) {
        const data = await response.json();
        setSyncFrequency(data.frequency_minutes || 15);
      }
    } catch (err) {
    }
  };

  const getConnectUrl = (teamsOrganizer = false) => {
    const params = new URLSearchParams({
      returnTo: window.location.pathname,
      originHost: window.location.host
    });
    if (teamsOrganizer) params.set('teamsOrganizer', 'true');
    return `/api/auth/outlook?${params.toString()}`;
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    try {
      const response = await fetch('/api/outlook/status', {
        method: 'DELETE',
        credentials: 'include'
      });
      
      if (response.ok) {
        setConnection({ connected: false });
        toast({
          title: 'Outlook Disconnected',
          description: 'Your Outlook account has been disconnected.',
        });
      } else {
        const data = await response.json();
        toast({
          title: 'Disconnection Failed',
          description: data.error || 'Failed to disconnect Outlook',
          variant: 'destructive',
        });
      }
    } catch (err) {
      toast({
        title: 'Error',
        description: 'Failed to disconnect Outlook',
        variant: 'destructive',
      });
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      const response = await fetch('/api/outlook/sync', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      
      const data = await response.json();
      
      if (response.ok) {
        toast({
          title: 'Sync Complete',
          description: data.message || `Synced ${data.synced} emails`,
        });
        fetchConnectionStatus();
      } else {
        toast({
          title: 'Sync Failed',
          description: data.error || 'Failed to sync emails',
          variant: 'destructive',
        });
      }
    } catch (err) {
      toast({
        title: 'Error',
        description: 'Failed to sync emails',
        variant: 'destructive',
      });
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return (
      <Card className={dark ? DARK_CARD : undefined}>
        <CardContent className="flex items-center justify-center py-8">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className={dark ? DARK_CARD : undefined}>
      <CardHeader>
        <div className="flex items-center gap-2">
          {teams
            ? <Video className="h-5 w-5 text-violet-700" />
            : <Mail className={`h-5 w-5 ${dark ? 'text-blue-400' : 'text-blue-600'}`} />}
          <CardTitle className={dark ? 'text-white' : undefined}>{teams ? 'Microsoft Teams' : 'Outlook Integration'}</CardTitle>
        </div>
        <CardDescription className={dark ? 'text-slate-400' : undefined}>
          {teams
            ? 'Your own Microsoft 365 account, used to organise Teams meetings. It also connects your Outlook mail and calendar, and each organiser connects theirs.'
            : 'Connect Microsoft 365 for Outlook mail, calendar, Teams meetings and attendance reports'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {(connectionError || statusError) && (
          <div
            className={`mb-4 space-y-3 rounded-lg border p-3 ${dark ? 'border-red-800 bg-red-950/30 text-red-300' : 'border-destructive/30 bg-destructive/10 text-destructive'}`}
            role="alert"
            aria-live="assertive"
            data-testid="outlook-connection-error"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm font-medium">
                  {connectionError ? 'Microsoft connection failed' : 'Outlook status unavailable'}
                </p>
                <p className="text-sm">{connectionError || statusError}</p>
              </div>
            </div>
            {connectionError ? (
              <Button size="sm" variant="outline" asChild>
                <a href={getConnectUrl(isAdmin)} data-testid="button-retry-outlook">
                  <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                  Retry Microsoft connection
                </a>
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={fetchConnectionStatus}
                data-testid="button-retry-outlook-status"
              >
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                Retry status
              </Button>
            )}
          </div>
        )}
        {connection?.connected ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between p-4 bg-muted/50 rounded-lg">
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-full ${dark ? 'bg-green-900/40' : 'bg-green-100'}`}>
                  <CheckCircle2 className={`h-5 w-5 ${dark ? 'text-green-400' : 'text-green-600'}`} />
                </div>
                <div>
                  <p className="font-medium">{connection.displayName || 'Connected'}</p>
                  <p className="text-sm text-muted-foreground">{connection.email}</p>
                </div>
              </div>
              <Badge variant={connection.status === 'active' ? 'default' : 'destructive'}>
                {connection.status === 'active' ? 'Active' : connection.status}
              </Badge>
            </div>

            {connection.syncError && (
              <div className="flex items-center gap-2 p-3 bg-warning/10 border border-warning/30 rounded-lg text-warning">
                <AlertTriangle className="h-4 w-4" />
                <span className="text-sm">Last sync had errors</span>
              </div>
            )}

            {connection.healthState === 'reconnect_required' && (
              <div className={`space-y-3 p-3 border rounded-lg ${amber}`}>
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium">Microsoft authorization needs attention</p>
                    <p className="text-sm">Reconnect to restore access. Existing mail and calendar data is not removed.</p>
                  </div>
                </div>
                <Button size="sm" variant="outline" asChild>
                  <a href={getConnectUrl(false)} data-testid="button-reconnect-outlook">
                    <RefreshCw className="h-4 w-4 mr-2" />
                    Reconnect Microsoft 365
                  </a>
                </Button>
              </div>
            )}

            {connection.healthState === 'admin_consent_required' && (
              <div className={`space-y-3 p-3 border rounded-lg ${amber}`}>
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium">Teams permissions need administrator consent</p>
                    <p className="text-sm">
                      {connection.healthError || 'A Microsoft 365 administrator must approve online meeting and attendance report access.'}
                    </p>
                  </div>
                </div>
                {(connection.canConfigureTeams || isAdmin) ? (
                  <Button size="sm" variant="outline" asChild>
                    <a href={getConnectUrl(true)} data-testid="button-authorize-teams">
                      <ExternalLink className="h-4 w-4 mr-2" />
                      Authorize Teams as administrator
                    </a>
                  </Button>
                ) : (
                  <p className="text-sm font-medium">Ask a workspace administrator to complete Teams organiser setup.</p>
                )}
              </div>
            )}

            {connection.teamsReady && (
              <div className={`flex items-center gap-2 p-3 border rounded-lg ${dark ? 'bg-green-900/30 border-green-800 text-green-300' : 'bg-green-50 border-green-200 text-green-800'}`}>
                <CheckCircle2 className="h-4 w-4" />
                <span className="text-sm">Teams meetings and attendance reports are authorized.</span>
              </div>
            )}

            {!teams && <div className="text-sm text-muted-foreground space-y-1">
              <div>
                {connection.lastSyncAt ? (
                  <span>Last synced: {new Date(connection.lastSyncAt).toLocaleString()}</span>
                ) : (
                  <span>Not synced yet</span>
                )}
              </div>
              {syncFrequency && (
                <div className="flex items-center gap-1.5" data-testid="text-outlook-sync-frequency">
                  <Clock className="h-3.5 w-3.5" />
                  <span>Emails sync automatically {formatSyncFrequency(syncFrequency)}</span>
                </div>
              )}
            </div>}

            <div className="flex gap-2">
              {!teams && <Button
                onClick={handleSync}
                disabled={syncing}
                variant="outline"
                data-testid="button-sync-outlook"
              >
                {syncing ? (
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                ) : (
                  <RefreshCw className="h-4 w-4 mr-2" />
                )}
                Sync Emails
              </Button>}
              <Button
                onClick={handleDisconnect}
                disabled={disconnecting}
                variant="outline"
                className={dark ? 'text-red-300 hover:text-red-200' : 'text-destructive hover:text-destructive'}
                data-testid="button-disconnect-outlook"
              >
                {disconnecting ? (
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                ) : (
                  <Unlink className="h-4 w-4 mr-2" />
                )}
                {teams ? 'Disconnect Microsoft 365' : 'Disconnect'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {teams ? 'Connect your Microsoft account to:' : 'Connect your Microsoft Outlook account to:'}
            </p>
            <ul className="text-sm text-muted-foreground space-y-1 ml-4 list-disc">
              {!teams && <>
                <li>View email history on member records</li>
                <li>Send emails directly from member profiles</li>
                <li>Track all communication in one place</li>
              </>}
               <li>Create Microsoft Teams online meetings</li>
               <li>Retrieve Teams attendance reports</li>
            </ul>
            <Button asChild>
              <a
                href={getConnectUrl(isAdmin)}
                className="gap-2"
                data-testid="button-connect-outlook"
              >
                <Mail className="h-4 w-4" />
                {teams ? 'Connect Microsoft Teams' : 'Connect Outlook'}
                <ExternalLink className="h-3 w-3" />
              </a>
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

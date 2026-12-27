import { withoutProviderName } from "@shared/emailProviderWording.js";
import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import AdminPageShell from "@/components/admin/AdminPageShell";
import { setActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Clock, Loader2, Mail, Send, CheckCircle2, XCircle, AlertTriangle, MousePointer, Eye, RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

const EVENTS = {
  accepted: { icon: Send, label: 'Sent', className: '' },
  delivered: { icon: CheckCircle2, label: 'Delivered', className: 'border-green-600/30 bg-green-500/10 text-green-700' },
  opened: { icon: Eye, label: 'Opened', className: 'border-purple-600/30 bg-purple-500/10 text-purple-700' },
  clicked: { icon: MousePointer, label: 'Clicked', className: 'border-blue-600/30 bg-blue-500/10 text-blue-700' },
  delayed: { icon: Clock, label: 'Delayed', className: 'border-amber-600/30 bg-amber-500/10 text-amber-800' },
  failed: { icon: XCircle, label: 'Failed', className: 'border-red-600/30 bg-red-500/10 text-red-700' },
  rejected: { icon: XCircle, label: 'Rejected', className: 'border-red-600/30 bg-red-500/10 text-red-700' },
  complained: { icon: AlertTriangle, label: 'Complained', className: 'border-red-600/30 bg-red-500/10 text-red-700' },
  unsubscribed: { icon: AlertTriangle, label: 'Unsubscribed', className: '' },
};

const STATS = [
  { key: 'accepted', label: 'Sent', icon: Send, colour: 'text-blue-600', testId: 'stat-sent' },
  { key: 'delivered', label: 'Delivered', icon: CheckCircle2, colour: 'text-green-600', testId: 'stat-delivered' },
  { key: 'opened', label: 'Opened', icon: Eye, colour: 'text-purple-600', testId: 'stat-opened' },
  { key: 'failed', label: 'Failed attempts', icon: XCircle, colour: 'text-red-600', testId: 'stat-failed' },
];

export default function AdminEmailLogs() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [tenant, setTenant] = useState(null);
  const [eventFilter, setEventFilter] = useState('all');

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const response = await fetch('/api/auth/tenant-user-me', { credentials: 'include' });
        if (response.ok) {
          const data = await response.json();
          if (data.authenticated && data.tenantUser) {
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

  const { data: statsData, isLoading: statsLoading, isFetching: statsFetching, error: statsError, refetch: refetchStats } = useQuery({
    queryKey: ['/api/tenant/email-logs'],
    queryFn: async () => {
      const response = await adminFetch('/api/tenant/email-logs', { 
        credentials: 'include' 
      });
      if (!response.ok) throw new Error('Failed to fetch stats');
      return response.json();
    },
    enabled: !loading && !!tenant
  });

  const { data: eventsData, isLoading: eventsLoading, isFetching: eventsFetching, error: eventsError, refetch: refetchEvents } = useQuery({
    queryKey: ['/api/tenant/email-logs', 'events', eventFilter],
    queryFn: async () => {
      const params = new URLSearchParams({ type: 'events', limit: '50' });
      if (eventFilter && eventFilter !== 'all') {
        params.append('event', eventFilter);
      }
      const response = await adminFetch(`/api/tenant/email-logs?${params.toString()}`, { 
        credentials: 'include' 
      });
      if (!response.ok) throw new Error('Failed to fetch events');
      return response.json();
    },
    enabled: !loading && !!tenant
  });

  const handleRefresh = () => {
    refetchStats();
    refetchEvents();
  };
  const refreshing = statsFetching || eventsFetching;

  const getEventBadge = (event, severity) => {
    // A temporary failure is retried, so it is not the final outcome.
    const key = event === 'failed' && severity === 'temporary' ? 'delayed' : event;
    const config = EVENTS[key] || { icon: Mail, label: event, className: '' };
    const Icon = config.icon;

    return (
      <Badge variant="outline" className={config.className}>
        <Icon className="h-3 w-3 mr-1" />
        {config.label}
      </Badge>
    );
  };

  const formatTimestamp = (timestamp) => {
    if (!timestamp) return '-';
    return new Date(timestamp * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  };

  const stats = statsData?.stats || {};
  const noOwnDomain = statsData?.noOwnDomain || eventsData?.noOwnDomain;
  const problem = (data, error) => withoutProviderName(data?.error || error?.message || '');
  const statsProblem = problem(statsData, statsError);
  const eventsProblem = problem(eventsData, eventsError);

  const notice = (message) => (
    <Card>
      <CardContent className="flex flex-col items-center gap-2 py-8 text-center">
        <AlertTriangle className="h-8 w-8 text-amber-600" />
        <p className="text-muted-foreground">{message}</p>
      </CardContent>
    </Card>
  );
  const spinner = (
    <div className="flex items-center justify-center py-8">
      <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
    </div>
  );

  return (
    <AdminPageShell title="Email logs" intro="Delivery of the emails sent from your own sending domain." loading={loading}>
      {noOwnDomain ? (
        <Card data-testid="card-no-sending-domain">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Mail className="h-10 w-10 text-primary" />
            <h2 className="text-lg font-semibold">Set up your sending domain first</h2>
            <p className="max-w-md text-muted-foreground">
              Email logs appear here once your workspace has its own verified sending domain.
            </p>
            <Button asChild><Link to="/admin/domains" data-testid="link-set-up-domain">Go to Domains</Link></Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold" data-testid="text-section-overview">Last 30 days</h2>
              {statsData?.domain && <p className="text-sm text-muted-foreground">{statsData.domain}</p>}
            </div>
            <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing} data-testid="button-refresh">
              <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>

          {statsLoading ? spinner : statsProblem ? notice(statsProblem) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {STATS.map(({ key, label, icon: Icon, colour, testId }) => (
                <Card key={key}>
                  <CardContent className="p-4">
                    <p className="text-sm text-muted-foreground">{label}</p>
                    <div className="mt-2 flex items-center gap-2">
                      <Icon className={`h-5 w-5 ${colour}`} />
                      <span className="text-2xl font-bold" data-testid={testId}>
                        {(stats[key] || 0).toLocaleString('en-GB')}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold" data-testid="text-section-events">Recent activity</h2>
              <p className="text-sm text-muted-foreground">The latest 50 entries</p>
            </div>
            <Select value={eventFilter} onValueChange={setEventFilter}>
              <SelectTrigger className="w-40" data-testid="select-event-filter">
                <SelectValue placeholder="Filter events" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All activity</SelectItem>
                <SelectItem value="accepted">Sent</SelectItem>
                <SelectItem value="delivered">Delivered</SelectItem>
                <SelectItem value="opened">Opened</SelectItem>
                <SelectItem value="clicked">Clicked</SelectItem>
                <SelectItem value="failed">Failed or delayed</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {eventsLoading ? spinner : eventsProblem ? notice(eventsProblem) : (
            <Card>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Status</TableHead>
                    <TableHead>Recipient</TableHead>
                    <TableHead>Subject</TableHead>
                    <TableHead>Time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!eventsData?.events?.length ? (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                        No email activity found
                      </TableCell>
                    </TableRow>
                  ) : (
                    eventsData.events.map((event, index) => (
                      <TableRow key={event.id || index} data-testid={`row-event-${index}`}>
                        <TableCell>{getEventBadge(event.event, event.severity)}</TableCell>
                        <TableCell className="font-medium">{event.recipient || '-'}</TableCell>
                        <TableCell className="max-w-xs truncate" title={event.subject || undefined}>
                          {event.subject || '-'}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                          {formatTimestamp(event.timestamp)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </Card>
          )}
        </>
      )}
    </AdminPageShell>
  );
}

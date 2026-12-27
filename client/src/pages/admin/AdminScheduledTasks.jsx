import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { setActiveTenantId } from "@/api/base44Client";
import { adminFetch } from "@/lib/adminFetch";
import AdminPageShell from "@/components/admin/AdminPageShell";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loader2, Clock, CheckCircle2, XCircle, AlertTriangle, RefreshCw, Timer, Minus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import RenewalExecutionDetails from "@/components/admin/RenewalExecutionDetails";
import { renewalExecutionLog } from "@/lib/renewalExecutionLog";

const failed = { label: 'Failed', icon: XCircle, className: 'border-red-600/30 bg-red-500/10 text-red-700' };
const STATUSES = {
  success: { label: 'Success', icon: CheckCircle2, className: 'border-green-600/30 bg-green-500/10 text-green-700' },
  error: failed,
  failed,
  partial: { label: 'Partial', icon: AlertTriangle, className: 'border-amber-600/30 bg-amber-500/10 text-amber-800' },
  no_action: { label: 'No action', icon: Minus, className: 'text-muted-foreground' },
};

export default function AdminScheduledTasks() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [tenant, setTenant] = useState(null);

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

  const { data: logsData, isLoading: logsLoading, isFetching: logsFetching, isError: logsError, refetch: refetchLogs } = useQuery({
    queryKey: ['/api/admin/scheduled-task-logs', tenant?.id],
    queryFn: async () => {
      const response = await adminFetch('/api/admin/scheduled-task-logs?limit=100', { 
        credentials: 'include' 
      });
      if (!response.ok) throw new Error('Failed to fetch logs');
      return response.json();
    },
    enabled: !loading && !!tenant
  });

  const { data: renewalLogs, isError: renewalStatusError, isFetching: renewalsFetching, refetch: refetchRenewals } = useQuery({
    queryKey: ['/api/admin/scheduled-task-logs', tenant?.id, 'latest-renewal'],
    queryFn: async () => {
      const response = await adminFetch('/api/admin/scheduled-task-logs?task_name=membership_renewals&limit=1', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch renewal status');
      return response.json();
    },
    enabled: !loading && !!tenant,
  });
  const latestRenewal = renewalExecutionLog(renewalLogs?.logs?.[0]);

  const handleRefresh = () => {
    refetchLogs();
    refetchRenewals();
  };
  const refreshing = logsFetching || renewalsFetching;

  const getStatusBadge = (status) => {
    const { label, icon: Icon, className } = STATUSES[status] || { label: status, icon: Minus, className: '' };
    return (
      <Badge variant="outline" className={className}>
        <Icon className="w-3 h-3 mr-1" />
        {label}
      </Badge>
    );
  };

  const formatDuration = (ms) => {
    if (!ms) return '-';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  };

  return (
    <AdminPageShell title="Scheduled tasks" intro="What the automated jobs for your workspace have done." loading={loading}>
      {renewalStatusError && <p role="alert" className="text-destructive">Renewal status could not be loaded. Refresh to try again; this is not confirmation that renewals are healthy.</p>}
      {latestRenewal?.reviewCount > 0 && (
        <div role="status" className="rounded-lg border border-amber-600/40 bg-amber-500/10 p-4 text-amber-900">
          <p className="font-semibold">Membership renewals need attention: {latestRenewal.reviewCount} unresolved {latestRenewal.reviewCount === 1 ? 'review' : 'reviews'}</p>
          <p className="mt-1 text-sm">These reviews remain open even when renewals are running. Open a Membership Renewals entry below for records, reasons and age.</p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">History</h2>
          <p className="text-sm text-muted-foreground">The latest 100 runs</p>
        </div>
        <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing} data-testid="button-refresh-logs">
          <RefreshCw className={`w-4 h-4 mr-2 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      <Card data-testid="card-execution-history">
        {logsLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
          </div>
        ) : logsError ? (
          <CardContent className="py-12 text-center text-destructive" role="alert">
            The history could not be loaded. Refresh to try again.
          </CardContent>
        ) : !logsData?.logs?.length ? (
          <CardContent className="py-12 text-center">
            <Clock className="w-10 h-10 mx-auto mb-3 text-primary" />
            <p className="text-lg font-semibold">Nothing has run yet</p>
            <p className="text-sm mt-1 text-muted-foreground">Automated jobs for your workspace will be listed here.</p>
          </CardContent>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Task</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Summary</TableHead>
                  <TableHead title="Succeeded / processed">Items</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Run at</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logsData.logs.map((log) => (
                  <TableRow key={log.id} data-testid={`row-log-${log.id}`}>
                    <TableCell className="font-medium">{log.task_display_name}</TableCell>
                    <TableCell>{getStatusBadge(log.status)}</TableCell>
                    <TableCell className="max-w-xs text-muted-foreground">
                      <RenewalExecutionDetails log={log} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      <span className="text-green-700">{log.items_succeeded || 0}</span>
                      <span className="text-muted-foreground"> / {log.items_processed || 0}</span>
                      {log.items_failed > 0 && <span className="text-red-700"> ({log.items_failed} failed)</span>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                      <div className="flex items-center gap-1">
                        <Timer className="w-3 h-3" />
                        {formatDuration(log.duration_ms ?? renewalExecutionLog(log)?.durationMs)}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{formatDate(log.executed_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </AdminPageShell>
  );
}

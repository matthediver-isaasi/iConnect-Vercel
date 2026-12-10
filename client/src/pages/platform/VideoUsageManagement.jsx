import { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Progress } from '@/components/ui/progress';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/use-toast';
import {
  Video,
  HardDrive,
  Activity,
  DollarSign,
  AlertTriangle,
  Lock,
  Sliders,
  Loader2,
  RefreshCw,
  Search,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { formatVideoMinutes, formatUsd } from '@/lib/videoUtils';

function getCurrentMonthValue() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export default function VideoUsageManagement() {
  const { toast } = useToast();
  const [month, setMonth] = useState(getCurrentMonthValue);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'warnings' | 'restricted'
  const [togglingTenantId, setTogglingTenantId] = useState(null);

  // Configure allowances dialog
  const [editingTenant, setEditingTenant] = useState(null);
  const [formState, setFormState] = useState(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const fetchUsage = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/platform/video-usage?month=${encodeURIComponent(month)}`, {
        credentials: 'include',
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to load video usage');
      }
      const payload = await res.json();
      setData(payload);
    } catch (err) {
      toast({
        title: 'Error',
        description: err.message || 'Could not load video usage',
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  }, [month, toast]);

  useEffect(() => {
    fetchUsage();
  }, [fetchUsage]);

  const openEditDialog = (tenantRow) => {
    setEditingTenant(tenantRow);
    setFormState({
      storage_allowance_minutes: tenantRow.settings.storage_allowance_minutes,
      monthly_streaming_allowance_minutes: tenantRow.settings.monthly_streaming_allowance_minutes,
      warning_threshold_percent: tenantRow.settings.warning_threshold_percent,
      uploads_restricted: tenantRow.settings.uploads_restricted,
      restriction_reason: tenantRow.settings.restriction_reason || '',
      storage_cost_per_minute_usd: tenantRow.settings.storage_cost_per_minute_usd,
      streaming_cost_per_minute_usd: tenantRow.settings.streaming_cost_per_minute_usd,
      encoding_cost_per_minute_usd: tenantRow.settings.encoding_cost_per_minute_usd,
    });
  };

  const handleQuickToggleRestriction = async (tenantRow, nextRestricted) => {
    setTogglingTenantId(tenantRow.tenant_id);
    try {
      const res = await fetch(`/api/platform/video-usage/${encodeURIComponent(tenantRow.tenant_id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          uploads_restricted: nextRestricted,
          restriction_reason: nextRestricted
            ? tenantRow.settings.restriction_reason || 'Uploads paused by platform administration'
            : null,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to update upload restriction');
      }
      toast({
        title: nextRestricted ? 'Uploads restricted' : 'Uploads enabled',
        description: `${tenantRow.tenant_name} video uploads ${nextRestricted ? 'paused' : 're-enabled'}.`,
      });
      await fetchUsage();
    } catch (err) {
      toast({
        title: 'Error',
        description: err.message,
        variant: 'destructive',
      });
    } finally {
      setTogglingTenantId(null);
    }
  };

  const handleSaveSettings = async () => {
    if (!editingTenant || !formState) return;
    setSavingSettings(true);
    try {
      const res = await fetch(
        `/api/platform/video-usage/${encodeURIComponent(editingTenant.tenant_id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({
            storage_allowance_minutes: Number(formState.storage_allowance_minutes),
            monthly_streaming_allowance_minutes: Number(formState.monthly_streaming_allowance_minutes),
            warning_threshold_percent: Number(formState.warning_threshold_percent),
            uploads_restricted: Boolean(formState.uploads_restricted),
            restriction_reason: formState.restriction_reason.trim() || null,
            storage_cost_per_minute_usd: Number(formState.storage_cost_per_minute_usd),
            streaming_cost_per_minute_usd: Number(formState.streaming_cost_per_minute_usd),
            encoding_cost_per_minute_usd: Number(formState.encoding_cost_per_minute_usd),
          }),
        }
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload.error || 'Failed to save video settings');
      }
      toast({
        title: 'Allowances updated',
        description: `Saved video usage allowances for ${editingTenant.tenant_name}.`,
      });
      setEditingTenant(null);
      setFormState(null);
      await fetchUsage();
    } catch (err) {
      toast({
        title: 'Error',
        description: err.message,
        variant: 'destructive',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const filteredTenants = useMemo(() => {
    const rows = data?.tenants || [];
    return rows.filter((row) => {
      if (filterMode === 'warnings' && (!row.warnings || row.warnings.length === 0)) return false;
      if (filterMode === 'restricted' && !row.settings?.uploads_restricted) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          (row.tenant_name || '').toLowerCase().includes(q) ||
          (row.tenant_slug || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, filterMode, search]);

  const summary = data?.summary;
  const muxStatus = data?.muxStatus;

  return (
    <div className="space-y-6" data-testid="platform-video-usage">
      {/* Header & Environment Status */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Platform Video Usage</h2>
          <p className="text-sm text-muted-foreground">
            Monitor per-tenant Mux video storage, monthly streaming minutes, estimated attributable
            costs, allowances, warnings, and upload restrictions.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value || getCurrentMonthValue())}
            className="w-[170px]"
            data-testid="input-video-usage-month"
          />
          <Button variant="outline" size="sm" onClick={fetchUsage} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Environment readiness strip */}
      {muxStatus && (
        <Card>
          <CardContent className="py-3 px-4 flex flex-wrap items-center justify-between gap-3 text-sm">
            <div className="flex items-center gap-2">
              <Video className="w-4 h-4 text-primary" />
              <span className="font-medium">Mux Environment:</span>
              <Badge variant="outline" className="capitalize">
                {muxStatus.environment}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1">
                {muxStatus.configured ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-500" />
                )}
                API Credentials {muxStatus.configured ? 'Configured' : 'Missing'}
              </span>
              <span className="inline-flex items-center gap-1">
                {muxStatus.signingConfigured ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-500" />
                )}
                Playback Signing {muxStatus.signingConfigured ? 'Configured' : 'Missing'}
              </span>
              <span className="inline-flex items-center gap-1">
                {muxStatus.webhookConfigured ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-500" />
                )}
                Webhook Verification {muxStatus.webhookConfigured ? 'Configured' : 'Missing'}
              </span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Video className="w-3.5 h-3.5" />
              Stored Videos
            </CardDescription>
            <CardTitle className="text-2xl" data-testid="stat-total-stored-videos">
              {summary ? summary.total_stored_videos.toLocaleString() : '—'}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5" />
              Stored Duration
            </CardDescription>
            <CardTitle className="text-2xl" data-testid="stat-total-stored-duration">
              {summary ? formatVideoMinutes(summary.total_stored_duration_minutes) : '—'}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5" />
              Monthly Streaming
            </CardDescription>
            <CardTitle className="text-2xl" data-testid="stat-total-streaming-minutes">
              {summary ? formatVideoMinutes(summary.total_monthly_streaming_minutes) : '—'}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5" />
              Est. Attributable Cost
            </CardDescription>
            <CardTitle className="text-2xl" data-testid="stat-total-estimated-cost">
              {summary ? formatUsd(summary.total_estimated_cost_usd) : '—'}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5" />
              Warnings / Restricted
            </CardDescription>
            <CardTitle className="text-2xl" data-testid="stat-warnings-restricted">
              {summary
                ? `${summary.tenants_with_warnings} / ${summary.tenants_restricted}`
                : '—'}
            </CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* Per-Tenant Table */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Tenant Video Consumption ({month})</CardTitle>
              <CardDescription>
                Configure storage and monthly streaming allowances, monitor usage warnings, or
                restrict uploads per tenant.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-60">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter tenants..."
                  className="pl-9 h-9"
                  data-testid="input-filter-video-tenants"
                />
              </div>
              <div className="flex items-center gap-1">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'warnings', label: 'Warnings' },
                  { id: 'restricted', label: 'Restricted' },
                ].map((tab) => (
                  <Button
                    key={tab.id}
                    type="button"
                    size="sm"
                    variant={filterMode === tab.id ? 'default' : 'outline'}
                    onClick={() => setFilterMode(tab.id)}
                  >
                    {tab.label}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground">
              <Loader2 className="w-6 h-6 animate-spin mr-2" />
              Loading tenant video usage...
            </div>
          ) : filteredTenants.length === 0 ? (
            <div className="text-center py-10 text-sm text-muted-foreground">
              No tenants match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="py-2.5 pr-4">Tenant</th>
                    <th className="py-2.5 px-3 text-right">Videos</th>
                    <th className="py-2.5 px-3 min-w-[180px]">Stored Duration</th>
                    <th className="py-2.5 px-3 min-w-[180px]">Monthly Streaming</th>
                    <th className="py-2.5 px-3 text-right">Est. Cost</th>
                    <th className="py-2.5 px-3">Status / Warnings</th>
                    <th className="py-2.5 px-3 text-center">Restrict Uploads</th>
                    <th className="py-2.5 pl-3 text-right">Allowances</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredTenants.map((row) => {
                    const storagePct = Math.min(100, row.storage_usage_percent || 0);
                    const streamPct = Math.min(100, row.streaming_usage_percent || 0);
                    return (
                      <tr key={row.tenant_id} data-testid={`video-usage-row-${row.tenant_slug}`}>
                        <td className="py-3 pr-4">
                          <div className="font-medium">{row.tenant_name}</div>
                          <div className="text-xs text-muted-foreground">{row.tenant_slug}</div>
                        </td>

                        <td className="py-3 px-3 text-right font-mono">
                          {row.stored_video_count}
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span>{formatVideoMinutes(row.stored_duration_minutes)}</span>
                            <span className="text-muted-foreground">
                              / {row.settings.storage_allowance_minutes.toLocaleString()} min
                            </span>
                          </div>
                          <Progress value={storagePct} className="h-1.5" />
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span>{formatVideoMinutes(row.monthly_streaming_minutes)}</span>
                            <span className="text-muted-foreground">
                              / {row.settings.monthly_streaming_allowance_minutes.toLocaleString()} min
                            </span>
                          </div>
                          <Progress value={streamPct} className="h-1.5" />
                        </td>

                        <td className="py-3 px-3 text-right">
                          <div className="font-medium font-mono">
                            {formatUsd(row.estimated_total_cost_usd)}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            S {formatUsd(row.estimated_storage_cost_usd)} · D{' '}
                            {formatUsd(row.estimated_streaming_cost_usd)}
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex flex-wrap gap-1">
                            {row.settings.uploads_restricted && (
                              <Badge
                                variant="outline"
                                className="bg-red-50 text-red-800 border-red-200 text-[11px]"
                              >
                                <Lock className="w-3 h-3 mr-1" />
                                Restricted
                              </Badge>
                            )}
                            {row.warnings.map((w) => (
                              <Badge
                                key={w.kind}
                                variant="outline"
                                className={
                                  w.severity === 'critical'
                                    ? 'bg-red-100 text-red-800 border-red-300 text-[11px]'
                                    : 'bg-amber-100 text-amber-800 border-amber-300 text-[11px]'
                                }
                                title={w.message}
                              >
                                <AlertTriangle className="w-3 h-3 mr-1" />
                                {w.kind.replace('_', ' ')} ({Math.round(w.percent)}%)
                              </Badge>
                            ))}
                            {!row.settings.uploads_restricted && row.warnings.length === 0 && (
                              <span className="text-xs text-muted-foreground">Within allowance</span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-center">
                          <Switch
                            checked={Boolean(row.settings.uploads_restricted)}
                            disabled={togglingTenantId === row.tenant_id}
                            onCheckedChange={(checked) => handleQuickToggleRestriction(row, checked)}
                            aria-label={`Restrict uploads for ${row.tenant_name}`}
                            data-testid={`switch-restrict-${row.tenant_slug}`}
                          />
                        </td>

                        <td className="py-3 pl-3 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openEditDialog(row)}
                            data-testid={`button-configure-video-${row.tenant_slug}`}
                          >
                            <Sliders className="w-3.5 h-3.5 mr-1.5" />
                            Configure
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Configure Allowances Dialog */}
      <Dialog
        open={Boolean(editingTenant)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingTenant(null);
            setFormState(null);
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Video Allowances — {editingTenant?.tenant_name}</DialogTitle>
            <DialogDescription>
              Adjust storage and monthly streaming allowances, warning threshold, attributable cost
              rates, and upload restrictions for this tenant.
            </DialogDescription>
          </DialogHeader>

          {formState && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="storage-allowance">Storage Allowance (minutes)</Label>
                  <Input
                    id="storage-allowance"
                    type="number"
                    min={0}
                    value={formState.storage_allowance_minutes}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        storage_allowance_minutes: e.target.value,
                      }))
                    }
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="streaming-allowance">Monthly Streaming (minutes)</Label>
                  <Input
                    id="streaming-allowance"
                    type="number"
                    min={0}
                    value={formState.monthly_streaming_allowance_minutes}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        monthly_streaming_allowance_minutes: e.target.value,
                      }))
                    }
                    className="mt-1"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="warning-threshold">Warning Threshold (%)</Label>
                <Input
                  id="warning-threshold"
                  type="number"
                  min={1}
                  max={100}
                  value={formState.warning_threshold_percent}
                  onChange={(e) =>
                    setFormState((prev) => ({
                      ...prev,
                      warning_threshold_percent: e.target.value,
                    }))
                  }
                  className="mt-1"
                />
              </div>

              <div className="rounded-md border p-3 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <Label htmlFor="uploads-restricted" className="text-sm font-medium">
                      Restrict New Video Uploads
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      Blocks new uploads for this tenant while keeping existing videos playable.
                    </p>
                  </div>
                  <Switch
                    id="uploads-restricted"
                    checked={Boolean(formState.uploads_restricted)}
                    onCheckedChange={(checked) =>
                      setFormState((prev) => ({ ...prev, uploads_restricted: checked }))
                    }
                  />
                </div>

                {formState.uploads_restricted && (
                  <div>
                    <Label htmlFor="restriction-reason" className="text-xs">
                      Restriction Message (shown to tenant admins)
                    </Label>
                    <Input
                      id="restriction-reason"
                      value={formState.restriction_reason}
                      onChange={(e) =>
                        setFormState((prev) => ({ ...prev, restriction_reason: e.target.value }))
                      }
                      placeholder="e.g., Video storage allowance exceeded — contact support"
                      className="mt-1"
                    />
                  </div>
                )}
              </div>

              <div className="border-t pt-3 space-y-2">
                <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                  Attributable Cost Rates (USD / minute)
                </Label>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <Label htmlFor="rate-storage" className="text-xs">
                      Storage
                    </Label>
                    <Input
                      id="rate-storage"
                      type="number"
                      step="0.0001"
                      min={0}
                      value={formState.storage_cost_per_minute_usd}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          storage_cost_per_minute_usd: e.target.value,
                        }))
                      }
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="rate-streaming" className="text-xs">
                      Streaming
                    </Label>
                    <Input
                      id="rate-streaming"
                      type="number"
                      step="0.0001"
                      min={0}
                      value={formState.streaming_cost_per_minute_usd}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          streaming_cost_per_minute_usd: e.target.value,
                        }))
                      }
                      className="mt-1"
                    />
                  </div>
                  <div>
                    <Label htmlFor="rate-encoding" className="text-xs">
                      Encoding
                    </Label>
                    <Input
                      id="rate-encoding"
                      type="number"
                      step="0.0001"
                      min={0}
                      value={formState.encoding_cost_per_minute_usd}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          encoding_cost_per_minute_usd: e.target.value,
                        }))
                      }
                      className="mt-1"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setEditingTenant(null);
                setFormState(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={savingSettings}
              onClick={handleSaveSettings}
              data-testid="button-save-video-allowances"
            >
              {savingSettings && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Save Allowances
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

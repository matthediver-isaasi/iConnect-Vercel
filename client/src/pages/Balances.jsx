
import React, { useMemo, useEffect, useCallback, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Wallet, Ticket, Calendar, AlertCircle, Wifi, WifiOff, Shield, ChevronDown, ChevronUp, Loader2, Plus, Clock } from "lucide-react";
import { format, differenceInDays } from "date-fns";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { useBalancesRealtime } from "@/hooks/useBalancesRealtime";
import { toast } from "sonner";
import BuyFundsModal from "@/components/balances/BuyFundsModal";
import { useTicketViewerKey } from '@/hooks/useTicketViewerKey';
import { voucherDisplayName, voucherOwnerType } from '../../../shared/voucherPolicy.js';
import { compareVoucherExpiry, VoucherExpiry, MembershipCreditNotice } from "@/components/vouchers/VoucherPresentation";

export default function BalancesPage({ hasBanner }) {
  const { memberInfo, organizationInfo, isFeatureExcluded, refreshOrganizationInfo } = useMemberAccess();
  const queryClient = useQueryClient();
  const viewerKey = useTicketViewerKey(memberInfo);
  const { data: personalProgram = {}, error: programError } = useQuery({
    queryKey: ['personal-program-entitlements', ...viewerKey], enabled: !!memberInfo?.id,
    queryFn: async () => {
      const response = await base44.functions.invoke('getProgramEntitlements', {});
      if (response.data?.error) throw new Error(response.data.error);
      return response.data.personal_balances;
    },
  });
  const { data: voucherSettings = [] } = useQuery({ queryKey: ['voucher-settings', ...viewerKey], queryFn: () => base44.entities.SystemSettings.list() });
  const creditLabel = voucher => `${voucherDisplayName(voucherSettings, voucherOwnerType(voucher))} · ${voucherOwnerType(voucher) === 'member' ? 'Personal' : 'Organisation'}`;
  
  // Refresh organization info on mount to get latest training fund balance
  useEffect(() => {
    if (refreshOrganizationInfo) {
      refreshOrganizationInfo();
    }
  }, [refreshOrganizationInfo]);

  // Realtime callbacks for balance updates
  const handleVoucherUpdated = useCallback(({ eventType, voucher }) => {
    console.log('[BalancesPage] Voucher updated via realtime:', eventType, voucher?.id);
    toast.info('Voucher balance updated', {
      description: 'Another booking has used voucher funds.',
      duration: 3000
    });
  }, []);

  const handleTrainingFundUpdated = useCallback(({ oldBalance, newBalance, balanceChanged }) => {
    console.log('[BalancesPage] Training fund updated via realtime:', oldBalance, '->', newBalance);
    if (refreshOrganizationInfo) {
      refreshOrganizationInfo();
    }
    if (balanceChanged) {
      toast.info('Training fund updated', {
        description: `Balance changed from £${(oldBalance || 0).toFixed(2)} to £${(newBalance || 0).toFixed(2)}`,
        duration: 3000
      });
    }
  }, [refreshOrganizationInfo]);

  // Subscribe to realtime updates for vouchers and training fund
  const { isConnected: realtimeConnected } = useBalancesRealtime(organizationInfo?.id, {
    onVoucherUpdated: handleVoucherUpdated,
    onTrainingFundUpdated: handleTrainingFundUpdated
  });
  
  // Role restrictions state
  const [trainingFundRolesOpen, setTrainingFundRolesOpen] = useState(false);
  const [voucherRolesOpen, setVoucherRolesOpen] = useState(false);
  const [savingRestrictions, setSavingRestrictions] = useState(false);
  const [buyFundsOpen, setBuyFundsOpen] = useState(false);

  const canBuyFunds = !isFeatureExcluded('commerce.balances.buy-funds');

  const { data: rolesData = [], isLoading: rolesLoading } = useQuery({
    queryKey: ['membership-roles', organizationInfo?.id],
    queryFn: async () => {
      const response = await fetch(`/api/membership/roles?organizationId=${encodeURIComponent(organizationInfo.id)}`, { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch roles');
      const result = await response.json();
      return result.data || [];
    },
    enabled: !!organizationInfo?.id
  });

  const { data: roleRestrictions, isLoading: restrictionsLoading } = useQuery({
    queryKey: ['role-restrictions', organizationInfo?.id],
    queryFn: async () => {
      const response = await fetch('/api/membership/role-restrictions', { credentials: 'include' });
      if (!response.ok) throw new Error('Failed to fetch role restrictions');
      const result = await response.json();
      return result.data || { training_fund_allowed_role_ids: [], voucher_allowed_role_ids: [] };
    },
    enabled: !!organizationInfo?.id
  });

  const trainingFundAllowedRoles = roleRestrictions?.training_fund_allowed_role_ids || [];
  const voucherAllowedRoles = roleRestrictions?.voucher_allowed_role_ids || [];

  const { data: eligibleRolesSetting } = useQuery({
    queryKey: ['balances-eligible-roles'],
    queryFn: async () => {
      const allSettings = await base44.entities.SystemSettings.list();
      const setting = allSettings.find(s => s.setting_key === 'balances_eligible_roles');
      let value = { training_fund_role_ids: [], voucher_role_ids: [] };
      if (setting?.setting_value) {
        try {
          const parsed = JSON.parse(setting.setting_value);
          value = {
            training_fund_role_ids: Array.isArray(parsed.training_fund_role_ids) ? parsed.training_fund_role_ids : [],
            voucher_role_ids: Array.isArray(parsed.voucher_role_ids) ? parsed.voucher_role_ids : []
          };
        } catch {
          // keep defaults
        }
      }
      return { record: setting || null, value };
    },
    staleTime: 60_000
  });

  const trainingFundEligibleIds = eligibleRolesSetting?.value?.training_fund_role_ids || [];
  const voucherEligibleIds = eligibleRolesSetting?.value?.voucher_role_ids || [];

  const trainingFundRoleOptions = useMemo(() => {
    if (trainingFundEligibleIds.length === 0) return rolesData;
    const eligible = new Set(trainingFundEligibleIds);
    return rolesData.filter(r => eligible.has(r.id));
  }, [rolesData, trainingFundEligibleIds]);

  const voucherRoleOptions = useMemo(() => {
    if (voucherEligibleIds.length === 0) return rolesData;
    const eligible = new Set(voucherEligibleIds);
    return rolesData.filter(r => eligible.has(r.id));
  }, [rolesData, voucherEligibleIds]);

  const saveRoleRestrictions = useCallback(async (field, roleIds) => {
    setSavingRestrictions(true);
    try {
      const response = await fetch('/api/membership/role-restrictions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ [field]: roleIds })
      });
      if (!response.ok) {
        const err = await response.json();
        throw new Error(err.error || 'Failed to update');
      }
      queryClient.invalidateQueries({ queryKey: ['role-restrictions', organizationInfo?.id] });
      if (refreshOrganizationInfo) {
        refreshOrganizationInfo();
      }
      toast.success('Role restrictions updated');
    } catch (error) {
      console.error('[BalancesPage] Error saving role restrictions:', error);
      toast.error('Failed to save role restrictions');
    } finally {
      setSavingRestrictions(false);
    }
  }, [organizationInfo?.id, queryClient]);

  const handleToggleRole = useCallback((field, roleId, currentRoles, visibleRoles) => {
    const visibleIds = new Set((visibleRoles || []).map(r => r.id));
    const sanitized = currentRoles.filter(id => visibleIds.has(id));
    const newRoles = sanitized.includes(roleId)
      ? sanitized.filter(id => id !== roleId)
      : [...sanitized, roleId];
    saveRoleRestrictions(field, newRoles);
  }, [saveRoleRestrictions]);

  // Check feature exclusions for each section
  const hideTrainingFundCard = isFeatureExcluded('commerce.balances.training-fund-card');
  const hideTrainingVouchersCard = isFeatureExcluded('commerce.balances.training-vouchers-card');
  const hideProgramTicketsCard = isFeatureExcluded('commerce.balances.program-tickets-card');
  const hideVouchersList = isFeatureExcluded('commerce.balances.vouchers-list');
  
  // Fetch all vouchers (both active and expired)
  const { data: allVouchers = [], isLoading } = useQuery({
    queryKey: ['vouchers', ...viewerKey, organizationInfo?.id],
    queryFn: async () => {
      const personal = await base44.entities.Voucher.filter({ member_id: memberInfo.id });
      const shared = organizationInfo?.id
        ? await base44.entities.Voucher.filter({ organization_id: organizationInfo.id })
        : [];
      return [...new Map([...personal, ...shared].map(voucher => [voucher.id, voucher])).values()];
    },
    enabled: !!memberInfo?.id,
    staleTime: 0,
    refetchOnMount: true,
  });

  // Separate active and expired vouchers
  const { activeVouchers, expiredVouchers } = useMemo(() => {
    const now = new Date();
    const active = [];
    const expired = [];
    
    for (const v of allVouchers) {
      if (!v.expires_at || new Date(v.expires_at) > now) {
        active.push(v);
      } else {
        expired.push(v);
      }
    }
    
    // Sort active by expiry date (soonest first)
    active.sort(compareVoucherExpiry);
    
    // Sort expired by expiry date (most recently expired first)
    expired.sort((a, b) => 
      new Date(b.expires_at).getTime() - new Date(a.expires_at).getTime()
    );
    
    return { activeVouchers: active, expiredVouchers: expired };
  }, [allVouchers]);

  // Use activeVouchers for balance calculations
  const vouchers = activeVouchers;

  if (!memberInfo) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <div className="animate-pulse text-slate-600" aria-busy="true">Loading...</div>
      </div>
    );
  }

  const totalVoucherValue = vouchers.reduce((sum, v) => sum + v.value, 0);
  const programTicketBalances = organizationInfo?.program_ticket_balances || personalProgram;
  const programNames = Object.keys(programTicketBalances).sort();
  const totalProgramTickets = Object.values(programTicketBalances).reduce((sum, val) => sum + val, 0);

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="max-w-7xl mx-auto">
        {programError && <p role="alert" className="mb-4 text-red-700">{programError.message}</p>}
        {organizationInfo && Object.keys(personalProgram).length > 0 && (
          <Card className="mb-4"><CardHeader><CardTitle>Personal programme tickets</CardTitle></CardHeader>
            <CardContent>{Object.entries(personalProgram).map(([tag, balance]) => <p key={tag}>{tag}: {balance}</p>)}
              <p className="text-sm text-slate-500">Kept separately from your organisation’s tickets.</p>
            </CardContent>
          </Card>
        )}
        {/* Header - hidden when custom banner is present */}
        {!hasBanner && (
          <div className="mb-8">
            <div className="flex items-center justify-between max-lg:flex-wrap max-lg:gap-3">
              <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-2">
                Account Balances
              </h1>
              {realtimeConnected && (
                <div className="flex items-center gap-1.5 text-xs text-green-600" title="Live updates enabled">
                  <Wifi className="w-3 h-3" />
                  <span>Live</span>
                </div>
              )}
            </div>
            <p className="text-slate-600">
              View your personal credit and permitted organisation balances
            </p>
          </div>
        )}

        {(!hideTrainingFundCard || !hideTrainingVouchersCard) && (
          <div className="grid lg:grid-cols-2 gap-6 mb-8">
            {/* Training Fund Card */}
            {!hideTrainingFundCard && organizationInfo && (
              <Card className="border-slate-200 shadow-sm bg-gradient-to-br from-green-50 to-emerald-50">
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <div className="p-3 bg-green-600 rounded-lg">
                      <Wallet className="w-6 h-6 text-white" />
                    </div>
                    <div>
                      <CardTitle className="text-xl">Training Fund</CardTitle>
                      <p className="text-sm text-slate-600 mt-1">Available for program ticket purchases</p>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="flex items-baseline gap-2">
                    <span className="text-4xl font-bold text-green-700" data-testid="text-training-fund-balance">
                      £{(organizationInfo.training_fund_balance || 0).toFixed(2)}
                    </span>
                  </div>
                  {(organizationInfo.training_fund_pending_balance || 0) > 0 && (
                    <div className="flex items-center gap-1.5 mt-2 text-sm text-amber-700" data-testid="text-training-fund-pending">
                      <Clock className="w-4 h-4" />
                      <span>£{(organizationInfo.training_fund_pending_balance || 0).toFixed(2)} pending (awaiting invoice payment)</span>
                    </div>
                  )}
                  <p className="text-sm text-slate-600 mt-3">
                    Use your training fund balance when purchasing event tickets and training
                  </p>
                  {canBuyFunds && (
                    <Button
                      type="button"
                      className="mt-4"
                      onClick={() => setBuyFundsOpen(true)}
                      data-testid="button-buy-funds"
                    >
                      <Plus className="w-4 h-4 mr-1" />
                      Buy Funds
                    </Button>
                  )}
                  {!isFeatureExcluded('commerce.balances.availability') && rolesData.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-green-200">
                      <button
                        type="button"
                        onClick={() => setTrainingFundRolesOpen(!trainingFundRolesOpen)}
                        className="flex items-center gap-2 text-sm font-medium text-green-800 w-full justify-between"
                        data-testid="button-training-fund-role-restrictions"
                      >
                        <span className="flex items-center gap-1.5">
                          <Shield className="w-4 h-4" />
                          Role Restrictions
                          {trainingFundAllowedRoles.length > 0 && (
                            <Badge className="bg-green-200 text-green-800 text-xs ml-1">
                              {trainingFundAllowedRoles.length} role{trainingFundAllowedRoles.length !== 1 ? 's' : ''}
                            </Badge>
                          )}
                          {trainingFundAllowedRoles.length === 0 && (
                            <span className="text-xs text-slate-500 font-normal">(All roles allowed)</span>
                          )}
                        </span>
                        {trainingFundRolesOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                      {trainingFundRolesOpen && (
                        <div className="mt-3 space-y-2">
                          <p className="text-xs text-slate-500">
                            Select which roles can use the training fund. If none are selected, all roles can use it.
                          </p>
                          {rolesLoading || restrictionsLoading ? (
                            <div className="flex items-center gap-2 text-xs text-slate-500">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              Loading...
                            </div>
                          ) : (
                            <div className="space-y-1.5 max-h-48 overflow-y-auto">
                              {trainingFundRoleOptions.length === 0 ? (
                                <p className="text-xs text-slate-500">No eligible roles available. Ask your workspace administrator to configure eligible roles in Team Settings.</p>
                              ) : trainingFundRoleOptions.map((role) => (
                                <label
                                  key={role.id}
                                  className="flex items-center gap-2 p-2 rounded-md bg-white/60 cursor-pointer"
                                  data-testid={`checkbox-training-fund-role-${role.id}`}
                                >
                                  <Checkbox
                                    checked={trainingFundAllowedRoles.includes(role.id)}
                                    onCheckedChange={() => handleToggleRole('training_fund_allowed_role_ids', role.id, trainingFundAllowedRoles, trainingFundRoleOptions)}
                                    disabled={savingRestrictions}
                                  />
                                  <span className="text-sm text-slate-700">{role.name}</span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Vouchers Summary Card */}
            {!hideTrainingVouchersCard && (
              <Card className="border-slate-200 shadow-sm bg-gradient-to-br from-blue-50 to-indigo-50">
                <CardHeader>
                  <div className="flex items-center gap-3">
                    <div className="p-3 bg-blue-600 rounded-lg">
                      <Ticket className="w-6 h-6 text-white" />
                    </div>
                    <div>
                      <CardTitle className="text-xl">Voucher balances</CardTitle>
                      <p className="text-sm text-slate-600 mt-1">Active vouchers available</p>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    <div className="flex items-baseline gap-2">
                      <span className="text-4xl font-bold text-blue-700">
                        £{totalVoucherValue.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-sm text-slate-600">
                      <span>{vouchers.length} active {vouchers.length === 1 ? 'voucher' : 'vouchers'}</span>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 mt-3">
                    Apply vouchers when purchasing event and training tickets
                  </p>
                  {!isFeatureExcluded('commerce.balances.availability') && rolesData.length > 0 && (
                    <div className="mt-4 pt-4 border-t border-blue-200">
                      <button
                        type="button"
                        onClick={() => setVoucherRolesOpen(!voucherRolesOpen)}
                        className="flex items-center gap-2 text-sm font-medium text-blue-800 w-full justify-between"
                        data-testid="button-voucher-role-restrictions"
                      >
                        <span className="flex items-center gap-1.5">
                          <Shield className="w-4 h-4" />
                          Role Restrictions
                          {voucherAllowedRoles.length > 0 && (
                            <Badge className="bg-blue-200 text-blue-800 text-xs ml-1">
                              {voucherAllowedRoles.length} role{voucherAllowedRoles.length !== 1 ? 's' : ''}
                            </Badge>
                          )}
                          {voucherAllowedRoles.length === 0 && (
                            <span className="text-xs text-slate-500 font-normal">(All roles allowed)</span>
                          )}
                        </span>
                        {voucherRolesOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                      {voucherRolesOpen && (
                        <div className="mt-3 space-y-2">
                          <p className="text-xs text-slate-500">
                            Select which roles can use {voucherDisplayName(voucherSettings, 'organization')} (organisation credit). If none are selected, all roles can use it. Personal credit is not restricted by organisation roles.
                          </p>
                          {rolesLoading || restrictionsLoading ? (
                            <div className="flex items-center gap-2 text-xs text-slate-500">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              Loading...
                            </div>
                          ) : (
                            <div className="space-y-1.5 max-h-48 overflow-y-auto">
                              {voucherRoleOptions.length === 0 ? (
                                <p className="text-xs text-slate-500">No eligible roles available. Ask your workspace administrator to configure eligible roles in Team Settings.</p>
                              ) : voucherRoleOptions.map((role) => (
                                <label
                                  key={role.id}
                                  className="flex items-center gap-2 p-2 rounded-md bg-white/60 cursor-pointer"
                                  data-testid={`checkbox-voucher-role-${role.id}`}
                                >
                                  <Checkbox
                                    checked={voucherAllowedRoles.includes(role.id)}
                                    onCheckedChange={() => handleToggleRole('voucher_allowed_role_ids', role.id, voucherAllowedRoles, voucherRoleOptions)}
                                    disabled={savingRestrictions}
                                  />
                                  <span className="text-sm text-slate-700">{role.name}</span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* Program Tickets Card */}
        {!hideProgramTicketsCard && (
          <Card className="border-slate-200 shadow-sm mb-8 bg-gradient-to-br from-purple-50 to-pink-50">
            <CardHeader className="border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-purple-600 rounded-lg">
                  <Ticket className="w-6 h-6 text-white" />
                </div>
                <div>
                  <CardTitle className="text-xl">Program Tickets</CardTitle>
                  <p className="text-sm text-slate-600 mt-1">Available tickets by program</p>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              {programNames.length === 0 ? (
                <div className="text-center py-8">
                  <Ticket className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                  <p className="text-slate-600">No program tickets</p>
                  <p className="text-sm text-slate-500 mt-1">
                    Purchase program tickets to see them here
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between p-4 bg-white rounded-lg border-2 border-purple-200">
                    <span className="font-semibold text-slate-700">{organizationInfo ? 'Organisation' : 'Personal'} Tickets</span>
                    <span className="text-2xl font-bold text-purple-600">{totalProgramTickets}</span>
                  </div>
                  
                  <div className="grid md:grid-cols-2 gap-4">
                    {programNames.map((programName) => (
                      <Card key={programName} className="border-2 border-purple-200 bg-white">
                        <CardContent className="p-4">
                          <div className="flex items-center justify-between">
                            <div className="flex-1">
                              <h3 className="font-semibold text-slate-900 mb-1">{programName}</h3>
                              <p className="text-xs text-slate-500">Available tickets</p>
                            </div>
                            <div className="text-right">
                              <span className="text-3xl font-bold text-purple-600">
                                {programTicketBalances[programName]}
                              </span>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Vouchers List with Tabs */}
        {!hideVouchersList && (
          <Card className="border-slate-200 shadow-sm">
            <CardHeader className="border-b border-slate-200">
              <CardTitle className="text-xl">Vouchers</CardTitle>
            </CardHeader>
          <CardContent className="pt-6">
            {isLoading ? (
              <div className="text-center py-8 text-slate-600">Loading vouchers...</div>
            ) : (
              <Tabs defaultValue="active" className="w-full">
                <TabsList className="mb-4">
                  <TabsTrigger value="active" data-testid="tab-active-vouchers">
                    Active ({activeVouchers.length})
                  </TabsTrigger>
                  <TabsTrigger value="expired" data-testid="tab-expired-vouchers">
                    Expired ({expiredVouchers.length})
                  </TabsTrigger>
                </TabsList>
                
                <TabsContent value="active">
                  {activeVouchers.length === 0 ? (
                    <div className="text-center py-8">
                      <Ticket className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                      <p className="text-slate-600">No active vouchers</p>
                      <p className="text-sm text-slate-500 mt-1">
                        Vouchers will appear here when allocated to your organisation
                      </p>
                    </div>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-4">
                      {activeVouchers.map((voucher) => {
                        const expiryDate = voucher.expires_at ? new Date(voucher.expires_at) : null;
                        const daysUntilExpiry = expiryDate ? differenceInDays(expiryDate, new Date()) : null;
                        const isExpiringSoon = daysUntilExpiry !== null && daysUntilExpiry <= 30 && daysUntilExpiry >= 0;
                        
                        return (
                          <Card 
                            key={voucher.id}
                            className={`border-2 ${
                              isExpiringSoon ? 'border-warning/30 bg-warning/10' : 
                              'border-blue-200 bg-blue-50'
                            }`}
                          >
                            <CardContent className="p-4">
                              <div className="flex items-start justify-between mb-3">
                                <div className="flex-1">
                                  <div className="flex items-center gap-2 mb-1">
                                    <Ticket className={`w-4 h-4 ${
                                      isExpiringSoon ? 'text-warning' : 'text-blue-600'
                                    }`} />
                                    <h3 className="font-semibold text-slate-900">{voucher.code}<span className="block text-sm font-normal">{creditLabel(voucher)}</span></h3>
                                  </div>
                                  {voucher.description && (
                                    <p className="text-sm text-slate-600 mb-2">{voucher.description}</p>
                                  )}
                                </div>
                                <Badge className="bg-green-100 text-green-700 font-semibold shrink-0 ml-2">
                                  £{voucher.value.toFixed(2)}
                                </Badge>
                              </div>
                              
                              <div className="flex items-center gap-2 text-xs">
                                <Calendar className={`w-3 h-3 ${
                                  isExpiringSoon ? 'text-warning' : 'text-slate-400'
                                }`} />
                                <span className={
                                  isExpiringSoon ? 'text-warning font-medium' : 'text-slate-500'
                                }>
                                  <VoucherExpiry voucher={voucher} />
                                  {isExpiringSoon && ` (${daysUntilExpiry} days)`}
                                </span>
                              </div>
                              <MembershipCreditNotice voucher={voucher} />

                              {isExpiringSoon && (
                                <div className="flex items-start gap-2 mt-3 p-2 bg-warning/10 rounded-lg">
                                  <AlertCircle className="w-4 h-4 text-warning shrink-0 mt-0.5" />
                                  <p className="text-xs text-warning">
                                    This voucher expires soon. Use it before it becomes invalid.
                                  </p>
                                </div>
                              )}
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </TabsContent>
                
                <TabsContent value="expired">
                  {expiredVouchers.length === 0 ? (
                    <div className="text-center py-8">
                      <Ticket className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                      <p className="text-slate-600">No expired vouchers</p>
                    </div>
                  ) : (
                    <div className="grid md:grid-cols-2 gap-4">
                      {expiredVouchers.map((voucher) => {
                        const expiryDate = new Date(voucher.expires_at);
                        const daysSinceExpiry = differenceInDays(new Date(), expiryDate);
                        
                        return (
                          <Card 
                            key={voucher.id}
                            className="border-2 border-red-200 bg-red-50 opacity-75"
                          >
                            <CardContent className="p-4">
                              <div className="flex items-start justify-between mb-3">
                                <div className="flex-1">
                                  <div className="flex items-center gap-2 mb-1">
                                    <Ticket className="w-4 h-4 text-red-600" />
                                    <h3 className="font-semibold text-slate-900">{voucher.code}<span className="block text-sm font-normal">{creditLabel(voucher)}</span></h3>
                                  </div>
                                  {voucher.description && (
                                    <p className="text-sm text-slate-600 mb-2">{voucher.description}</p>
                                  )}
                                </div>
                                <Badge className="bg-red-100 text-red-700 font-semibold shrink-0 ml-2 line-through">
                                  £{voucher.value.toFixed(2)}
                                </Badge>
                              </div>
                              
                              <div className="flex items-center gap-2 text-xs">
                                <Calendar className="w-3 h-3 text-red-600" />
                                <span className="text-red-600 font-medium">
                                  Expired {format(expiryDate, 'MMM d, yyyy')}
                                  {daysSinceExpiry > 0 && ` (${daysSinceExpiry} days ago)`}
                                </span>
                              </div>
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            )}
          </CardContent>
          </Card>
        )}
      </div>

      <BuyFundsModal
        key={`${memberInfo?.tenant_id}:${memberInfo?.id}:${organizationInfo?.id}`}
        checkoutScope={`${memberInfo?.tenant_id}:${memberInfo?.id}:${organizationInfo?.id}`}
        open={buyFundsOpen}
        onOpenChange={setBuyFundsOpen}
        onCompleted={refreshOrganizationInfo}
      />
    </div>
  );
}

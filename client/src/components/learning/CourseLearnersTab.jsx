import { SampleMark } from "@/components/common/useSampleRecords";
import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  UserPlus,
  Users,
  Search,
  Loader2,
  ShieldAlert,
  Clock,
  CheckCircle2,
  X,
  Calendar,
} from 'lucide-react';
import { toast } from 'sonner';
import { lmsApi } from '@/lib/lmsApi';

const STATUS_BADGE_MAP = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  completed: 'bg-blue-50 text-blue-700 border-blue-200',
  expired: 'bg-amber-50 text-amber-800 border-amber-200',
  cancelled: 'bg-slate-100 text-slate-600 border-slate-200',
  pending_payment: 'bg-purple-50 text-purple-700 border-purple-200',
};

function formatDate(iso) {
  if (!iso) return 'Permanent';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function CourseLearnersTab({ courseId }) {
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Enrol dialog state
  const [enrolOpen, setEnrolOpen] = useState(false);
  const [enrolMode, setEnrolMode] = useState('individual'); // 'individual' | 'bulk'
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState([]);
  const [selectedRoleIds, setSelectedRoleIds] = useState([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState([]);
  const [selectedOrgIds, setSelectedOrgIds] = useState([]);
  const [customExpiry, setCustomExpiry] = useState('');

  // Prerequisite override confirmation state
  const [overridePrompt, setOverridePrompt] = useState(null);
  const [overrideReason, setOverrideReason] = useState('');

  // Edit enrolment expiry/status dialog state
  const [editingEnrolment, setEditingEnrolment] = useState(null);
  const [editExpiryValue, setEditExpiryValue] = useState('');
  const [editPermanent, setEditPermanent] = useState(false);
  const [editStatus, setEditStatus] = useState('active');

  const { data, isLoading, error } = useQuery({
    queryKey: ['lms-course-enrolments', courseId, search, statusFilter],
    queryFn: () =>
      lmsApi.listCourseEnrolments(courseId, {
        search,
        status: statusFilter,
        includeOptions: true,
      }),
    enabled: Boolean(courseId),
  });

  const enrolments = data?.enrolments || [];
  const options = data?.options || { members: [], roles: [], groups: [], organizations: [] };

  const resetEnrolDialog = () => {
    setSelectedMemberIds([]);
    setSelectedRoleIds([]);
    setSelectedGroupIds([]);
    setSelectedOrgIds([]);
    setCustomExpiry('');
    setMemberSearch('');
    setOverridePrompt(null);
    setOverrideReason('');
  };

  const enrolMutation = useMutation({
    mutationFn: ({ overridePrerequisites = false, reason = '' } = {}) =>
      lmsApi.adminEnrolLearners(courseId, {
        member_ids: enrolMode === 'individual' ? selectedMemberIds : [],
        role_ids: enrolMode === 'bulk' ? selectedRoleIds : [],
        group_ids: enrolMode === 'bulk' ? selectedGroupIds : [],
        organization_ids: enrolMode === 'bulk' ? selectedOrgIds : [],
        expires_at: customExpiry ? new Date(customExpiry).toISOString() : undefined,
        override_prerequisites: overridePrerequisites,
        override_reason: reason,
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['lms-course-enrolments', courseId] });
      queryClient.invalidateQueries({ queryKey: ['lms-course', courseId] });
      setEnrolOpen(false);
      resetEnrolDialog();
      if (res.enrolled_count > 0) {
        toast.success(
          `Enrolled ${res.enrolled_count} learner${res.enrolled_count === 1 ? '' : 's'}${
            res.overridden_count > 0 ? ` (${res.overridden_count} with prerequisite override)` : ''
          }`
        );
      } else {
        toast.info(res.message || 'No new enrolments were needed');
      }
    },
    onError: (err) => {
      if (err.code === 'PREREQUISITE_OVERRIDE_REQUIRED') {
        setOverridePrompt({
          message: err.message,
          unmetLearners: err.payload?.unmet_learners || [],
        });
        return;
      }
      toast.error(err.message || 'Failed to enrol learners');
    },
  });

  const updateEnrolmentMutation = useMutation({
    mutationFn: () =>
      lmsApi.updateCourseEnrolment(courseId, {
        enrolment_id: editingEnrolment.id,
        expires_at: editPermanent ? null : editExpiryValue ? new Date(editExpiryValue).toISOString() : null,
        status: editStatus,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lms-course-enrolments', courseId] });
      setEditingEnrolment(null);
      toast.success('Learner access updated');
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to update learner access');
    },
  });

  const toggleId = (list, setter, id) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const filteredMembers = options.members.filter((m) => {
    if (!memberSearch.trim()) return true;
    const q = memberSearch.trim().toLowerCase();
    return m.name.toLowerCase().includes(q) || (m.email && m.email.toLowerCase().includes(q));
  });

  return (
    <div className="space-y-4" data-testid="tab-panel-learners">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle className="text-base">Enrolled Learners</CardTitle>
            <CardDescription>
              Enrol individuals or groups, adjust access expiry dates, and review enrolment status.
            </CardDescription>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              resetEnrolDialog();
              setEnrolOpen(true);
            }}
            data-testid="button-open-enrol-dialog"
          >
            <UserPlus className="w-4 h-4 mr-1.5" />
            Enrol Learners
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Search & Status filter */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search enrolled learners by name, email, or organisation…"
                className="pl-9"
                data-testid="input-search-enrolments"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-44" data-testid="select-enrolment-status-filter">
                <SelectValue placeholder="All statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="expired">Expired</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {isLoading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-slate-500 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading learners…
            </div>
          ) : error ? (
            <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              {error.message || 'Failed to load enrolled learners'}
            </div>
          ) : enrolments.length === 0 ? (
            <div className="py-12 text-center border border-dashed rounded-lg space-y-2">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">No enrolled learners yet</p>
              <p className="text-xs text-slate-500">
                Use &ldquo;Enrol Learners&rdquo; to add individuals or bulk-enrol by classification, group, or organisation.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border rounded-lg">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 border-b text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Learner</th>
                    <th className="px-4 py-2.5 font-medium">Classification / Org</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Source</th>
                    <th className="px-4 py-2.5 font-medium">Access Expiry</th>
                    <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y bg-white">
                  {enrolments.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/60" data-testid={`enrolment-row-${item.id}`}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{item.learner_name}<SampleMark id={item.member_id} /></div>
                        {item.learner_email && (
                          <div className="text-xs text-slate-500">{item.learner_email}</div>
                        )}
                        {item.prerequisite_override && (
                          <Badge
                            variant="outline"
                            className="mt-1 text-[11px] bg-amber-50 text-amber-800 border-amber-200"
                          >
                            Prerequisite overridden
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div>{item.learner_role_name || (item.is_guest_learner ? 'Non-member' : '—')}</div>
                        {item.learner_organization_name && (
                          <div className="text-slate-400">{item.learner_organization_name}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          variant="outline"
                          className={`capitalize ${STATUS_BADGE_MAP[item.effective_status] || ''}`}
                        >
                          {item.effective_status.replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 capitalize">
                        <div>{item.source}</div>
                        {item.amount_paid > 0 && (
                          <div className="text-slate-400">
                            {item.currency || 'GBP'} {Number(item.amount_paid).toFixed(2)}
                            {item.accounting_invoice_number ? ` • ${item.accounting_invoice_number}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div className="flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          <span>{formatDate(item.expires_at)}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingEnrolment(item);
                            setEditPermanent(!item.expires_at);
                            setEditExpiryValue(
                              item.expires_at ? new Date(item.expires_at).toISOString().slice(0, 16) : ''
                            );
                            setEditStatus(item.status || 'active');
                          }}
                          data-testid={`button-manage-enrolment-${item.id}`}
                        >
                          Manage Access
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Enrol Individual / Bulk Dialog */}
      <Dialog
        open={enrolOpen}
        onOpenChange={(open) => {
          setEnrolOpen(open);
          if (!open) resetEnrolDialog();
        }}
      >
        <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto" data-testid="dialog-admin-enrol">
          <DialogHeader>
            <DialogTitle>Enrol Learners</DialogTitle>
            <DialogDescription>
              Enrol individual learners or bulk-enrol by membership classification, group, or organisation.
            </DialogDescription>
          </DialogHeader>

          {overridePrompt ? (
            <div className="space-y-4 py-2" data-testid="prerequisite-override-confirm">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900 flex items-start gap-2.5">
                <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Prerequisite override confirmation required</p>
                  <p className="text-xs mt-1">{overridePrompt.message}</p>
                </div>
              </div>

              <div className="max-h-40 overflow-y-auto rounded-md border divide-y text-xs">
                {overridePrompt.unmetLearners.map((u) => (
                  <div key={u.member_id} className="px-3 py-2">
                    <div className="font-medium text-slate-900">{u.name}</div>
                    <div className="text-slate-500">
                      Missing:{' '}
                      {(u.missing_prerequisites || []).map((p) => p.title).join(', ')}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="override-reason">Override Reason (logged to audit history)</Label>
                <Textarea
                  id="override-reason"
                  rows={2}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="e.g. Prior equivalent external training verified"
                  data-testid="input-override-reason"
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOverridePrompt(null)}>
                  Back
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={enrolMutation.isPending}
                  onClick={() =>
                    enrolMutation.mutate({ overridePrerequisites: true, reason: overrideReason })
                  }
                  data-testid="button-confirm-override"
                >
                  {enrolMutation.isPending && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                  Confirm Override &amp; Enrol
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-4 py-2">
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={enrolMode === 'individual' ? 'default' : 'outline'}
                  onClick={() => setEnrolMode('individual')}
                  data-testid="button-mode-individual"
                >
                  Individual Learners
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={enrolMode === 'bulk' ? 'default' : 'outline'}
                  onClick={() => setEnrolMode('bulk')}
                  data-testid="button-mode-bulk"
                >
                  Bulk by Audience
                </Button>
              </div>

              {enrolMode === 'individual' ? (
                <div className="space-y-2">
                  <Label>Select Learners ({selectedMemberIds.length} selected)</Label>
                  <Input
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Search members by name or email…"
                    data-testid="input-enrol-member-search"
                  />
                  <div className="max-h-48 overflow-y-auto rounded-md border divide-y text-sm">
                    {filteredMembers.slice(0, 50).map((m) => {
                      const checked = selectedMemberIds.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => toggleId(selectedMemberIds, setSelectedMemberIds, m.id)}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between hover:bg-slate-50 ${
                            checked ? 'bg-blue-50/60' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">{m.name}</div>
                            {m.email && <div className="text-xs text-slate-500 truncate">{m.email}</div>}
                          </div>
                          {checked && <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />}
                        </button>
                      );
                    })}
                    {filteredMembers.length === 0 && (
                      <div className="p-3 text-xs text-slate-400 text-center">No matching learners</div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Membership Classifications ({selectedRoleIds.length})</Label>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 border rounded-md">
                      {options.roles.map((r) => {
                        const active = selectedRoleIds.includes(r.id);
                        return (
                          <Badge
                            key={r.id}
                            variant={active ? 'default' : 'outline'}
                            className="cursor-pointer"
                            onClick={() => toggleId(selectedRoleIds, setSelectedRoleIds, r.id)}
                          >
                            {r.name}
                          </Badge>
                        );
                      })}
                      {options.roles.length === 0 && (
                        <span className="text-xs text-slate-400">No classifications available</span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Member Groups ({selectedGroupIds.length})</Label>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 border rounded-md">
                      {options.groups.map((g) => {
                        const active = selectedGroupIds.includes(g.id);
                        return (
                          <Badge
                            key={g.id}
                            variant={active ? 'default' : 'outline'}
                            className="cursor-pointer"
                            onClick={() => toggleId(selectedGroupIds, setSelectedGroupIds, g.id)}
                          >
                            {g.name}
                          </Badge>
                        );
                      })}
                      {options.groups.length === 0 && (
                        <span className="text-xs text-slate-400">No groups available</span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label className="text-xs">Organisations ({selectedOrgIds.length})</Label>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 border rounded-md">
                      {options.organizations.map((o) => {
                        const active = selectedOrgIds.includes(o.id);
                        return (
                          <Badge
                            key={o.id}
                            variant={active ? 'default' : 'outline'}
                            className="cursor-pointer"
                            onClick={() => toggleId(selectedOrgIds, setSelectedOrgIds, o.id)}
                          >
                            {o.name}
                          </Badge>
                        );
                      })}
                      {options.organizations.length === 0 && (
                        <span className="text-xs text-slate-400">No organisations available</span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div className="space-y-1.5 pt-2 border-t">
                <Label htmlFor="custom-enrolment-expiry" className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  Custom Access Expiry (Optional)
                </Label>
                <Input
                  id="custom-enrolment-expiry"
                  type="datetime-local"
                  value={customExpiry}
                  onChange={(e) => setCustomExpiry(e.target.value)}
                />
                <p className="text-[11px] text-slate-500">
                  Leave blank to apply the course&apos;s default access duration policy.
                </p>
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEnrolOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={enrolMutation.isPending}
                  onClick={() => enrolMutation.mutate({ overridePrerequisites: false })}
                  data-testid="button-submit-admin-enrol"
                >
                  {enrolMutation.isPending && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                  Enrol Selected
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Manage Individual Enrolment Expiry / Status Dialog */}
      <Dialog
        open={Boolean(editingEnrolment)}
        onOpenChange={(open) => {
          if (!open) setEditingEnrolment(null);
        }}
      >
        <DialogContent className="max-w-md" data-testid="dialog-manage-enrolment">
          <DialogHeader>
            <DialogTitle>Manage Learner Access</DialogTitle>
            <DialogDescription>
              {editingEnrolment?.learner_name} ({editingEnrolment?.learner_email})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>Enrolment Status</Label>
              <Select value={editStatus} onValueChange={setEditStatus}>
                <SelectTrigger data-testid="select-edit-enrolment-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="expired">Expired</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="edit-expiry-input">Access Expiry</Label>
                <button
                  type="button"
                  onClick={() => {
                    setEditPermanent(!editPermanent);
                    if (!editPermanent) setEditExpiryValue('');
                  }}
                  className="text-xs text-blue-600 hover:underline"
                >
                  {editPermanent ? 'Set an expiry date' : 'Make permanent'}
                </button>
              </div>
              {editPermanent ? (
                <div className="rounded-md border bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  Permanent access (no expiry date)
                </div>
              ) : (
                <Input
                  id="edit-expiry-input"
                  type="datetime-local"
                  value={editExpiryValue}
                  onChange={(e) => setEditExpiryValue(e.target.value)}
                  data-testid="input-edit-enrolment-expiry"
                />
              )}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditingEnrolment(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={updateEnrolmentMutation.isPending}
              onClick={() => updateEnrolmentMutation.mutate()}
              data-testid="button-save-enrolment-access"
            >
              {updateEnrolmentMutation.isPending && (
                <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
              )}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

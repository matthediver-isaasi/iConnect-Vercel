import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Globe,
  Users,
  Lock,
  EyeOff,
  CreditCard,
  Clock,
  GitBranch,
  Save,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { lmsApi } from '@/lib/lmsApi';

const VISIBILITY_OPTIONS = [
  {
    value: 'public',
    label: 'Public (including non-members)',
    description: 'Visible in the public course catalogue to anyone, including non-members.',
    icon: Globe,
  },
  {
    value: 'members_only',
    label: 'Members only',
    description: 'Visible only to signed-in iConnect members.',
    icon: Users,
  },
  {
    value: 'restricted',
    label: 'Restricted audience',
    description: 'Visible only to selected membership classifications, groups, or organisations.',
    icon: Lock,
  },
  {
    value: 'private',
    label: 'Hidden from catalogue',
    description: 'Not listed in any catalogue; accessible only to enrolled learners or admins.',
    icon: EyeOff,
  },
];

const ELIGIBILITY_OPTIONS = [
  { value: 'match_visibility', label: 'Same as course visibility' },
  { value: 'all_authenticated', label: 'Any signed-in user (including registered non-members)' },
  { value: 'members_only', label: 'Members only' },
  { value: 'restricted', label: 'Specific classifications, groups, or organisations' },
];

const ENROLMENT_MODE_OPTIONS = [
  { value: 'free', label: 'Free self-enrolment', hint: 'Eligible learners can enrol immediately at no charge.' },
  { value: 'paid', label: 'Paid self-enrolment', hint: 'Eligible learners pay via Stripe checkout with member/non-member pricing.' },
  { value: 'admin_only', label: 'Administrator-only enrolment', hint: 'Only administrators can enrol learners from the Learners tab.' },
];

const DURATION_OPTIONS = [
  { value: 'permanent', label: 'Permanent access' },
  { value: 'days_from_enrolment', label: 'Time-limited (days after enrolment)' },
  { value: 'fixed_date', label: 'Fixed expiry date' },
];

function MultiSelectPicker({ label, items = [], selectedIds = [], onChange, placeholder = 'Select…', testId }) {
  const [search, setSearch] = useState('');
  const selectedSet = new Set(selectedIds);
  const selectedItems = items.filter((item) => selectedSet.has(item.id));
  const filtered = items.filter((item) => {
    if (selectedSet.has(item.id)) return false;
    if (!search.trim()) return true;
    return (item.name || item.title || '').toLowerCase().includes(search.trim().toLowerCase());
  });

  const add = (id) => {
    if (!selectedSet.has(id)) onChange([...selectedIds, id]);
  };
  const remove = (id) => {
    onChange(selectedIds.filter((existing) => existing !== id));
  };

  return (
    <div className="space-y-2" data-testid={testId}>
      <Label className="text-xs font-medium text-slate-700">{label}</Label>
      {selectedItems.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedItems.map((item) => (
            <Badge key={item.id} variant="secondary" className="gap-1 pr-1 font-normal">
              <span>{item.name || item.title}</span>
              <button
                type="button"
                onClick={() => remove(item.id)}
                className="rounded-full p-0.5 hover:bg-slate-200"
                aria-label={`Remove ${item.name || item.title}`}
              >
                <X className="w-3 h-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <Input
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={placeholder}
        className="h-8 text-sm"
      />
      {filtered.length > 0 ? (
        <div className="max-h-36 overflow-y-auto rounded-md border bg-white divide-y text-sm">
          {filtered.slice(0, 30).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => add(item.id)}
              className="w-full text-left px-3 py-1.5 hover:bg-slate-50 flex items-center justify-between gap-2"
            >
              <span className="truncate text-slate-700">{item.name || item.title}</span>
              {item.status && (
                <span className="text-[11px] text-slate-400 capitalize shrink-0">{item.status}</span>
              )}
            </button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-400">
          {items.length === 0 ? 'None available in this workspace.' : 'No matching items.'}
        </p>
      )}
    </div>
  );
}

export default function CourseAccessTab({ courseId }) {
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['lms-course-access', courseId],
    queryFn: () => lmsApi.getCourseAccess(courseId),
    enabled: Boolean(courseId),
  });

  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [serverError, setServerError] = useState(null);

  useEffect(() => {
    if (!data?.access) return;
    setForm({
      visibility: data.access.visibility || 'members_only',
      visibility_restrictions: {
        role_ids: data.access.visibility_restrictions?.role_ids || [],
        group_ids: data.access.visibility_restrictions?.group_ids || [],
        organization_ids: data.access.visibility_restrictions?.organization_ids || [],
      },
      enrolment_eligibility: {
        mode: data.access.enrolment_eligibility?.mode || 'match_visibility',
        role_ids: data.access.enrolment_eligibility?.role_ids || [],
        group_ids: data.access.enrolment_eligibility?.group_ids || [],
        organization_ids: data.access.enrolment_eligibility?.organization_ids || [],
      },
      enrolment_mode: data.access.enrolment_mode || 'free',
      currency: data.access.currency || data.defaults?.default_currency || 'GBP',
      member_price_amount:
        data.access.member_price_amount !== null && data.access.member_price_amount !== undefined
          ? String(data.access.member_price_amount)
          : '',
      non_member_price_amount:
        data.access.non_member_price_amount !== null && data.access.non_member_price_amount !== undefined
          ? String(data.access.non_member_price_amount)
          : '',
      access_duration_type: data.access.access_duration_type || 'permanent',
      access_duration_days:
        data.access.access_duration_days != null ? String(data.access.access_duration_days) : '365',
      access_expires_at: data.access.access_expires_at
        ? new Date(data.access.access_expires_at).toISOString().slice(0, 16)
        : '',
      prerequisites_enabled: Boolean(data.access.prerequisites_enabled),
      prerequisite_mode: data.access.prerequisite_mode || 'all',
      prerequisite_course_ids: data.access.prerequisite_course_ids || [],
      non_member_registration_enabled: data.access.non_member_registration_enabled !== false,
    });
    setDirty(false);
    setServerError(null);
  }, [data]);

  const patchForm = (patch) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setDirty(true);
    setServerError(null);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        visibility: form.visibility,
        visibility_restrictions: form.visibility_restrictions,
        enrolment_eligibility: form.enrolment_eligibility,
        enrolment_mode: form.enrolment_mode,
        currency: form.currency,
        member_price_amount:
          form.enrolment_mode === 'paid' && form.member_price_amount !== ''
            ? Number(form.member_price_amount)
            : null,
        non_member_price_amount:
          form.enrolment_mode === 'paid' && form.non_member_price_amount !== ''
            ? Number(form.non_member_price_amount)
            : null,
        access_duration_type: form.access_duration_type,
        access_duration_days:
          form.access_duration_type === 'days_from_enrolment'
            ? Number(form.access_duration_days)
            : null,
        access_expires_at:
          form.access_duration_type === 'fixed_date' && form.access_expires_at
            ? new Date(form.access_expires_at).toISOString()
            : null,
        prerequisites_enabled: form.prerequisites_enabled,
        prerequisite_mode: form.prerequisite_mode,
        prerequisite_course_ids: form.prerequisites_enabled ? form.prerequisite_course_ids : [],
        non_member_registration_enabled: form.non_member_registration_enabled,
      };
      return lmsApi.saveCourseAccess(courseId, payload);
    },
    onSuccess: () => {
      setDirty(false);
      setServerError(null);
      queryClient.invalidateQueries({ queryKey: ['lms-course-access', courseId] });
      queryClient.invalidateQueries({ queryKey: ['lms-course', courseId] });
      toast.success('Access and enrolment settings saved');
    },
    onError: (err) => {
      setServerError(err.message || 'Failed to save access settings');
      toast.error(err.message || 'Failed to save access settings');
    },
  });

  if (isLoading || !form) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span className="text-sm">Loading access settings…</span>
      </div>
    );
  }

  if (error) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="py-6 text-sm text-red-700">
          {error.message || 'Failed to load access settings'}
        </CardContent>
      </Card>
    );
  }

  const options = data?.options || { roles: [], groups: [], organizations: [], courses: [] };
  const paymentReadiness = data?.payment_readiness || {};

  return (
    <div className="space-y-6" data-testid="tab-panel-access">
      {serverError && (
        <div
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start gap-2.5"
          role="alert"
          data-testid="access-error-banner"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
          <span>{serverError}</span>
        </div>
      )}

      {/* 1. Course Visibility */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Course Visibility</CardTitle>
          <CardDescription>
            Choose who can see this course in the catalogue. Visibility can be configured independently from who is eligible to enrol.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="visibility-options">
            {VISIBILITY_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = form.visibility === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => patchForm({ visibility: opt.value })}
                  data-testid={`visibility-option-${opt.value}`}
                  className={`text-left rounded-lg border p-3.5 transition-colors ${
                    selected
                      ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600/20'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2 font-medium text-sm text-slate-900">
                    <Icon className={`w-4 h-4 ${selected ? 'text-blue-600' : 'text-slate-400'}`} />
                    <span>{opt.label}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{opt.description}</p>
                </button>
              );
            })}
          </div>

          {/* Progressive disclosure: Restricted visibility pickers */}
          {form.visibility === 'restricted' && (
            <div
              className="rounded-lg border bg-slate-50/70 p-4 grid grid-cols-1 md:grid-cols-3 gap-4"
              data-testid="visibility-restrictions-panel"
            >
              <MultiSelectPicker
                label="Membership Classifications"
                items={options.roles}
                selectedIds={form.visibility_restrictions.role_ids}
                onChange={(role_ids) =>
                  patchForm({
                    visibility_restrictions: { ...form.visibility_restrictions, role_ids },
                  })
                }
                placeholder="Filter classifications…"
                testId="visibility-roles-picker"
              />
              <MultiSelectPicker
                label="Member Groups"
                items={options.groups}
                selectedIds={form.visibility_restrictions.group_ids}
                onChange={(group_ids) =>
                  patchForm({
                    visibility_restrictions: { ...form.visibility_restrictions, group_ids },
                  })
                }
                placeholder="Filter groups…"
                testId="visibility-groups-picker"
              />
              <MultiSelectPicker
                label="Organisations"
                items={options.organizations}
                selectedIds={form.visibility_restrictions.organization_ids}
                onChange={(organization_ids) =>
                  patchForm({
                    visibility_restrictions: { ...form.visibility_restrictions, organization_ids },
                  })
                }
                placeholder="Filter organisations…"
                testId="visibility-orgs-picker"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Independent Enrolment Eligibility */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Enrolment Eligibility</CardTitle>
          <CardDescription>
            Control who can enrol in this course. For example, a course can be visible in the public catalogue while restricting enrolment to members.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="max-w-md space-y-1.5">
            <Label htmlFor="enrolment-eligibility-mode">Who can enrol?</Label>
            <Select
              value={form.enrolment_eligibility.mode}
              onValueChange={(mode) =>
                patchForm({
                  enrolment_eligibility: { ...form.enrolment_eligibility, mode },
                })
              }
            >
              <SelectTrigger id="enrolment-eligibility-mode" data-testid="select-eligibility-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ELIGIBILITY_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {form.enrolment_eligibility.mode === 'restricted' && (
            <div
              className="rounded-lg border bg-slate-50/70 p-4 grid grid-cols-1 md:grid-cols-3 gap-4"
              data-testid="eligibility-restrictions-panel"
            >
              <MultiSelectPicker
                label="Eligible Membership Classifications"
                items={options.roles}
                selectedIds={form.enrolment_eligibility.role_ids}
                onChange={(role_ids) =>
                  patchForm({
                    enrolment_eligibility: { ...form.enrolment_eligibility, role_ids },
                  })
                }
                placeholder="Filter classifications…"
                testId="eligibility-roles-picker"
              />
              <MultiSelectPicker
                label="Eligible Member Groups"
                items={options.groups}
                selectedIds={form.enrolment_eligibility.group_ids}
                onChange={(group_ids) =>
                  patchForm({
                    enrolment_eligibility: { ...form.enrolment_eligibility, group_ids },
                  })
                }
                placeholder="Filter groups…"
                testId="eligibility-groups-picker"
              />
              <MultiSelectPicker
                label="Eligible Organisations"
                items={options.organizations}
                selectedIds={form.enrolment_eligibility.organization_ids}
                onChange={(organization_ids) =>
                  patchForm({
                    enrolment_eligibility: { ...form.enrolment_eligibility, organization_ids },
                  })
                }
                placeholder="Filter organisations…"
                testId="eligibility-orgs-picker"
              />
            </div>
          )}

          {(form.visibility === 'public' || form.enrolment_eligibility.mode === 'all_authenticated') && (
            <div className="rounded-md border border-blue-100 bg-blue-50/60 px-3.5 py-2.5 text-xs text-blue-900">
              Non-members enrolling in a public course are routed through the standard iConnect account registration flow so all learning progress, CPD, and certificates link to an identifiable learner record.
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Enrolment Mode & Pricing */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-slate-500" />
            Enrolment &amp; Pricing
          </CardTitle>
          <CardDescription>
            Choose whether learners can self-enrol for free, purchase access via Stripe, or only be enrolled by administrators.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3" data-testid="enrolment-mode-options">
            {ENROLMENT_MODE_OPTIONS.map((opt) => {
              const selected = form.enrolment_mode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => patchForm({ enrolment_mode: opt.value })}
                  data-testid={`enrolment-mode-${opt.value}`}
                  className={`text-left rounded-lg border p-3.5 transition-colors ${
                    selected
                      ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600/20'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="font-medium text-sm text-slate-900">{opt.label}</div>
                  <p className="text-xs text-slate-500 mt-1">{opt.hint}</p>
                </button>
              );
            })}
          </div>

          {/* Progressive disclosure: Paid pricing fields */}
          {form.enrolment_mode === 'paid' && (
            <div className="rounded-lg border bg-slate-50/70 p-4 space-y-4" data-testid="paid-pricing-panel">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="course-currency">Currency</Label>
                  <Input
                    id="course-currency"
                    value={form.currency}
                    onChange={(e) => patchForm({ currency: e.target.value.toUpperCase() })}
                    placeholder="GBP"
                    maxLength={3}
                    data-testid="input-course-currency"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="member-price">Member Price ({form.currency || 'GBP'})</Label>
                  <Input
                    id="member-price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.member_price_amount}
                    onChange={(e) => patchForm({ member_price_amount: e.target.value })}
                    placeholder="0.00"
                    data-testid="input-member-price"
                  />
                  <p className="text-[11px] text-slate-500">Enter 0 for free member access.</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="non-member-price">Non-Member Price ({form.currency || 'GBP'})</Label>
                  <Input
                    id="non-member-price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.non_member_price_amount}
                    onChange={(e) => patchForm({ non_member_price_amount: e.target.value })}
                    placeholder="Leave blank if members only"
                    data-testid="input-non-member-price"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                {paymentReadiness.stripe_enabled ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-0.5">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Stripe connected ({paymentReadiness.stripe_mode || 'live'} mode)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-0.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Stripe is not configured for Learning payments yet
                  </span>
                )}
                {paymentReadiness.accounting_connected ? (
                  <span className="inline-flex items-center gap-1.5 text-slate-700 bg-white border rounded-full px-2.5 py-0.5 capitalize">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    {paymentReadiness.accounting_provider} invoice sync active
                  </span>
                ) : (
                  <span className="text-slate-500">
                    No accounting integration connected (payments will still process via Stripe)
                  </span>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. Access Duration */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            Access Duration
          </CardTitle>
          <CardDescription>
            Choose whether enrolled learners keep permanent access or time-limited access.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div className="space-y-1.5">
              <Label htmlFor="access-duration-type">Duration Policy</Label>
              <Select
                value={form.access_duration_type}
                onValueChange={(val) => patchForm({ access_duration_type: val })}
              >
                <SelectTrigger id="access-duration-type" data-testid="select-duration-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DURATION_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {form.access_duration_type === 'days_from_enrolment' && (
              <div className="space-y-1.5">
                <Label htmlFor="access-duration-days">Days of access from enrolment</Label>
                <Input
                  id="access-duration-days"
                  type="number"
                  min={1}
                  max={3650}
                  value={form.access_duration_days}
                  onChange={(e) => patchForm({ access_duration_days: e.target.value })}
                  placeholder="e.g. 90"
                  data-testid="input-duration-days"
                />
              </div>
            )}

            {form.access_duration_type === 'fixed_date' && (
              <div className="space-y-1.5">
                <Label htmlFor="access-expires-at">Fixed Expiry Date &amp; Time</Label>
                <Input
                  id="access-expires-at"
                  type="datetime-local"
                  value={form.access_expires_at}
                  onChange={(e) => patchForm({ access_expires_at: e.target.value })}
                  data-testid="input-fixed-expiry"
                />
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 5. Prerequisite Courses */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-slate-500" />
                Prerequisite Courses
              </CardTitle>
              <CardDescription>
                Optionally require completion of other courses before a learner can enrol. Previously completed courses satisfy prerequisites automatically.
              </CardDescription>
            </div>
            <Switch
              checked={form.prerequisites_enabled}
              onCheckedChange={(checked) => patchForm({ prerequisites_enabled: checked })}
              aria-label="Require prerequisite courses"
              data-testid="switch-prerequisites-enabled"
            />
          </div>
        </CardHeader>

        {form.prerequisites_enabled && (
          <CardContent className="space-y-4 border-t pt-4" data-testid="prerequisites-panel">
            <div className="max-w-sm space-y-1.5">
              <Label htmlFor="prerequisite-mode">Requirement Rule</Label>
              <Select
                value={form.prerequisite_mode}
                onValueChange={(val) => patchForm({ prerequisite_mode: val })}
              >
                <SelectTrigger id="prerequisite-mode" data-testid="select-prerequisite-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Learner must complete ALL selected courses</SelectItem>
                  <SelectItem value="any">Learner must complete ANY ONE of the selected courses</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <MultiSelectPicker
              label="Required Courses"
              items={options.courses}
              selectedIds={form.prerequisite_course_ids}
              onChange={(prerequisite_course_ids) => patchForm({ prerequisite_course_ids })}
              placeholder="Search courses to add as prerequisites…"
              testId="prerequisites-courses-picker"
            />
          </CardContent>
        )}
      </Card>

      <div className="flex items-center justify-end gap-3 pt-2">
        {dirty && <span className="text-xs text-amber-700 font-medium">Unsaved access changes</span>}
        <Button
          type="button"
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
          data-testid="button-save-access"
        >
          {saveMutation.isPending ? (
            <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
          ) : (
            <Save className="w-4 h-4 mr-1.5" />
          )}
          Save Access Settings
        </Button>
      </div>
    </div>
  );
}

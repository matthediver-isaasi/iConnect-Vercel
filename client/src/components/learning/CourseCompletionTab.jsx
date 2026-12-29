import { SampleMark } from "@/components/common/useSampleRecords";
import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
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
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileBadge,
  Info,
  Loader2,
  Mail,
  Save,
  ShieldCheck,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { formatAvailabilityLabel, lmsApi } from '@/lib/lmsApi';
import { deriveCourseCompletionRequirements } from '../../../../shared/lmsCompletionRequirements.js';

export default function CourseCompletionTab({
  courseId,
  liveCourse = null,
  hasUnsavedContent = false,
  onJumpToContent,
}) {
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['lms-course-completion', courseId],
    queryFn: () => lmsApi.getCourseCompletion(courseId),
    enabled: Boolean(courseId),
  });

  const [form, setForm] = useState({
    cpd_enabled: false,
    cpd_points: '',
    cpd_activity_title: '',
    certificate_enabled: false,
    certificate_template_id: '',
    completion_email_enabled: false,
    completion_email_subject: '',
    completion_email_body: '',
    attach_certificate_to_email: true,
    drip_notifications_enabled: true,
  });
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!data?.config) return;
    const cfg = data.config;
    setForm({
      cpd_enabled: Boolean(cfg.cpd_enabled),
      cpd_points: cfg.cpd_points != null ? String(cfg.cpd_points) : '',
      cpd_activity_title: cfg.cpd_activity_title || '',
      certificate_enabled: Boolean(cfg.certificate_enabled),
      certificate_template_id: cfg.certificate_template_id || '',
      completion_email_enabled: Boolean(cfg.completion_email_enabled),
      completion_email_subject: cfg.completion_email_subject || '',
      completion_email_body: cfg.completion_email_body || '',
      attach_certificate_to_email: cfg.attach_certificate_to_email !== false,
      drip_notifications_enabled: cfg.drip_notifications_enabled !== false,
    });
    setDirty(false);
  }, [data]);

  const updateForm = (patch) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  // Derive live requirements from the Content tab state when available so edits reflect immediately
  const requirements = useMemo(() => {
    if (liveCourse) {
      return deriveCourseCompletionRequirements(liveCourse);
    }
    return data?.requirements || deriveCourseCompletionRequirements({});
  }, [liveCourse, data?.requirements]);

  const saveMutation = useMutation({
    mutationFn: () =>
      lmsApi.saveCourseCompletion(courseId, {
        cpd_enabled: form.cpd_enabled,
        cpd_points: form.cpd_enabled && form.cpd_points !== '' ? Number(form.cpd_points) : null,
        cpd_activity_title: form.cpd_activity_title.trim(),
        certificate_enabled: form.certificate_enabled,
        certificate_template_id: form.certificate_enabled ? form.certificate_template_id || null : null,
        completion_email_enabled: form.completion_email_enabled,
        completion_email_subject: form.completion_email_subject.trim(),
        completion_email_body: form.completion_email_body.trim(),
        attach_certificate_to_email: form.attach_certificate_to_email,
        drip_notifications_enabled: form.drip_notifications_enabled,
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(['lms-course-completion', courseId], res);
      queryClient.invalidateQueries({ queryKey: ['lms-course', courseId] });
      setDirty(false);
      toast.success('Completion settings saved');
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to save completion settings');
    },
  });

  if (isLoading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading completion settings…</span>
      </div>
    );
  }

  if (error) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="py-6 text-sm text-red-700">
          {error.message || 'Failed to load completion settings'}
        </CardContent>
      </Card>
    );
  }

  const templates = data?.certificate_templates || [];
  const enrolmentCounts = data?.enrolment_counts || { active: 0, completed: 0, total: 0 };

  return (
    <div className="space-y-6" data-testid="tab-panel-completion">
      {/* Historical achievement protection callout */}
      {(enrolmentCounts.completed > 0 || data?.course_status === 'published') && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-4 py-3 flex items-start gap-3 text-sm text-blue-900">
          <ShieldCheck className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
          <div className="space-y-0.5">
            <p className="font-medium">Historical completions are protected</p>
            <p className="text-xs text-blue-800">
              Changes to completion rewards apply to future completions only. Previously earned
              completions
              {enrolmentCounts.completed > 0 ? ` (${enrolmentCounts.completed} learner${enrolmentCounts.completed === 1 ? '' : 's'})` : ''},
              issued certificates, and CPD point awards are preserved as immutable records.
            </p>
          </div>
        </div>
      )}

      {/* 1. Read-only Derived Mandatory Requirements */}
      <Card data-testid="completion-requirements-summary">
        <CardHeader className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Mandatory Completion Requirements
            </CardTitle>
            <CardDescription>
              Automatically derived from your Content tab — no duplicate configuration needed.
            </CardDescription>
          </div>
          {onJumpToContent && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onJumpToContent}
              data-testid="button-edit-in-content-tab"
            >
              Edit in Content Tab
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-5">
          {hasUnsavedContent && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 flex items-center gap-2">
              <Info className="w-3.5 h-3.5 shrink-0" />
              Showing live preview of unsaved Content tab changes. Save the course to persist them.
            </div>
          )}

          {/* Metric strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="rounded-lg border bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <BookOpen className="w-3.5 h-3.5" />
                Mandatory Lessons
              </div>
              <p className="text-xl font-bold text-slate-900 mt-1" data-testid="count-required-lessons">
                {requirements.required_lessons.length}
              </p>
              {requirements.optional_lessons.length > 0 && (
                <p className="text-[11px] text-slate-500">
                  +{requirements.optional_lessons.length} optional
                </p>
              )}
            </div>

            <div className="rounded-lg border bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Video className="w-3.5 h-3.5" />
                Video Thresholds
              </div>
              <p className="text-xl font-bold text-slate-900 mt-1" data-testid="count-video-thresholds">
                {requirements.video_thresholds.length}
              </p>
            </div>

            <div className="rounded-lg border bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Required Quizzes
              </div>
              <p className="text-xl font-bold text-slate-900 mt-1" data-testid="count-required-quizzes">
                {requirements.required_quizzes.length}
              </p>
            </div>

            <div className="rounded-lg border bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <ClipboardCheck className="w-3.5 h-3.5" />
                Marked Assignments
              </div>
              <p className="text-xl font-bold text-slate-900 mt-1" data-testid="count-required-assignments">
                {requirements.required_assignments.length}
              </p>
            </div>

            <div className="rounded-lg border bg-slate-50/70 p-3">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Calendar className="w-3.5 h-3.5" />
                Linked Events
              </div>
              <p className="text-xl font-bold text-slate-900 mt-1" data-testid="count-linked-events">
                {requirements.linked_events.length}
              </p>
            </div>
          </div>

          {!requirements.has_mandatory_requirements ? (
            <div className="rounded-lg border border-dashed bg-slate-50/50 p-6 text-center space-y-1.5">
              <p className="text-sm font-medium text-slate-800">
                No mandatory lessons configured yet
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Add at least one required lesson in the Content tab. Learners are automatically
                marked complete once all mandatory lessons, thresholds, assessments, and linked
                events are satisfied.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {requirements.video_thresholds.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Video Watch Thresholds
                  </h4>
                  <ul className="divide-y rounded-md border bg-white">
                    {requirements.video_thresholds.map((vt) => (
                      <li
                        key={vt.block_id}
                        className="px-3 py-2 text-sm flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-slate-800">{vt.title}</span>
                          <span className="text-xs text-slate-500 ml-2">
                            in {vt.lesson_title}
                          </span>
                        </div>
                        <Badge variant="secondary">{vt.threshold_percent}% watched</Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(requirements.required_quizzes.length > 0 ||
                requirements.required_assignments.length > 0) && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Mandatory Assessments &amp; Manually Marked Assignments
                  </h4>
                  <ul className="divide-y rounded-md border bg-white">
                    {[...requirements.required_quizzes, ...requirements.required_assignments].map(
                      (a) => (
                        <li
                          key={a.assessment_id}
                          className="px-3 py-2 text-sm flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-slate-800">{a.title}</span>
                            <span className="text-xs text-slate-500 ml-2">
                              in {a.lesson_title}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {a.requires_manual_marking ? (
                              <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-200">
                                Manual Marking
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="bg-indigo-50 text-indigo-700 border-indigo-200">
                                Auto-Graded Quiz
                              </Badge>
                            )}
                            {a.passing_score_percent != null && (
                              <Badge variant="secondary">Pass: {a.passing_score_percent}%</Badge>
                            )}
                          </div>
                        </li>
                      )
                    )}
                  </ul>
                </div>
              )}

              {requirements.linked_events.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Mandatory Linked iConnect Events &amp; Webinars
                  </h4>
                  <ul className="divide-y rounded-md border bg-white">
                    {requirements.linked_events.map((ev) => (
                      <li
                        key={`${ev.block_id}-${ev.event_id}`}
                        className="px-3 py-2 text-sm flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-slate-800">{ev.event_title}<SampleMark id={ev.event_id} /></span>
                          <span className="text-xs text-slate-500 ml-2">
                            in {ev.lesson_title}
                          </span>
                        </div>
                        <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                          Attendance synced automatically
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. CPD Points Award (Progressive Disclosure) */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base flex items-center gap-2">
              <Award className="w-4 h-4 text-indigo-600" />
              CPD Points Award
            </CardTitle>
            <CardDescription>
              Automatically award CPD points into the member&apos;s CPD ledger on completion.
            </CardDescription>
          </div>
          <Switch
            checked={form.cpd_enabled}
            onCheckedChange={(checked) => updateForm({ cpd_enabled: checked })}
            aria-label="Enable CPD points award"
            data-testid="switch-cpd-enabled"
          />
        </CardHeader>
        {form.cpd_enabled && (
          <CardContent className="pt-0 space-y-4 border-t mt-2 pt-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="lms-cpd-points">CPD Points *</Label>
                <Input
                  id="lms-cpd-points"
                  type="number"
                  step="0.5"
                  min="0.01"
                  value={form.cpd_points}
                  onChange={(e) => updateForm({ cpd_points: e.target.value })}
                  placeholder="e.g. 2.5"
                  data-testid="input-cpd-points"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="lms-cpd-title">CPD Ledger Activity Title (Optional)</Label>
                <Input
                  id="lms-cpd-title"
                  value={form.cpd_activity_title}
                  onChange={(e) => updateForm({ cpd_activity_title: e.target.value })}
                  placeholder={data?.course_title || 'Defaults to course title'}
                  data-testid="input-cpd-activity-title"
                />
              </div>
            </div>
          </CardContent>
        )}
      </Card>

      {/* 3. Completion Certificate (Progressive Disclosure) */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base flex items-center gap-2">
              <FileBadge className="w-4 h-4 text-indigo-600" />
              Completion Certificate
            </CardTitle>
            <CardDescription>
              Generate and retain an immutable PDF certificate using an existing CPD certificate template.
            </CardDescription>
          </div>
          <Switch
            checked={form.certificate_enabled}
            onCheckedChange={(checked) =>
              updateForm({
                certificate_enabled: checked,
                certificate_template_id:
                  checked && !form.certificate_template_id
                    ? data?.tenant_defaults?.default_certificate_template_id || ''
                    : form.certificate_template_id,
              })
            }
            aria-label="Enable completion certificate"
            data-testid="switch-certificate-enabled"
          />
        </CardHeader>
        {form.certificate_enabled && (
          <CardContent className="pt-0 space-y-3 border-t mt-2 pt-4">
            <div className="space-y-1.5 max-w-md">
              <Label>CPD Certificate Template *</Label>
              {templates.length === 0 ? (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3">
                  No active CPD certificate templates were found for this workspace. Activate a
                  template in CPD Certificate Templates first.
                </p>
              ) : (
                <Select
                  value={form.certificate_template_id || undefined}
                  onValueChange={(value) => updateForm({ certificate_template_id: value })}
                >
                  <SelectTrigger data-testid="select-certificate-template">
                    <SelectValue placeholder="Choose an active certificate template…" />
                  </SelectTrigger>
                  <SelectContent>
                    {templates.map((tpl) => (
                      <SelectItem key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </CardContent>
        )}
      </Card>

      {/* 4. Completion Notification Email (Progressive Disclosure) */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base flex items-center gap-2">
              <Mail className="w-4 h-4 text-indigo-600" />
              Completion Email Notification
            </CardTitle>
            <CardDescription>
              Send an automatic congratulatory email to learners when they complete the course.
            </CardDescription>
          </div>
          <Switch
            checked={form.completion_email_enabled}
            onCheckedChange={(checked) => updateForm({ completion_email_enabled: checked })}
            aria-label="Enable completion email notification"
            data-testid="switch-completion-email-enabled"
          />
        </CardHeader>
        {form.completion_email_enabled && (
          <CardContent className="pt-0 space-y-4 border-t mt-2 pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="lms-completion-email-subject">Email Subject (Optional)</Label>
              <Input
                id="lms-completion-email-subject"
                value={form.completion_email_subject}
                onChange={(e) => updateForm({ completion_email_subject: e.target.value })}
                placeholder={`Congratulations — you have completed ${data?.course_title || '{{course_title}}'}`}
                data-testid="input-completion-email-subject"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="lms-completion-email-body">Custom Message (Optional)</Label>
              <Textarea
                id="lms-completion-email-body"
                rows={4}
                value={form.completion_email_body}
                onChange={(e) => updateForm({ completion_email_body: e.target.value })}
                placeholder="Leave blank to use the default completion email. Supported tokens: {{learner_name}}, {{course_title}}, {{cpd_points}}, {{completion_date}}"
                data-testid="input-completion-email-body"
              />
            </div>

            {form.certificate_enabled && (
              <div className="flex items-center justify-between rounded-md border bg-slate-50 px-3 py-2.5">
                <div>
                  <p className="text-sm font-medium text-slate-800">
                    Attach issued certificate PDF
                  </p>
                  <p className="text-xs text-slate-500">
                    Include the retained PDF certificate as an email attachment.
                  </p>
                </div>
                <Switch
                  checked={form.attach_certificate_to_email}
                  onCheckedChange={(checked) =>
                    updateForm({ attach_certificate_to_email: checked })
                  }
                  aria-label="Attach certificate to completion email"
                  data-testid="switch-attach-certificate"
                />
              </div>
            )}
          </CardContent>
        )}
      </Card>

      {/* 5. Scheduled Drip-Content Unlock Emails */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4 space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="w-4 h-4 text-indigo-600" />
              Drip-Content Unlock Emails
            </CardTitle>
            <CardDescription>
              Email enrolled learners once when date-based or days-after-enrolment modules or
              lessons unlock.
            </CardDescription>
          </div>
          <Switch
            checked={form.drip_notifications_enabled}
            onCheckedChange={(checked) => updateForm({ drip_notifications_enabled: checked })}
            aria-label="Enable drip-content unlock notifications"
            data-testid="switch-drip-notifications-enabled"
          />
        </CardHeader>
        {requirements.drip_items.length > 0 && (
          <CardContent className="pt-0 border-t mt-2 pt-4">
            <p className="text-xs font-medium text-slate-600 mb-2">
              Scheduled drip items in this course ({requirements.drip_items.length}):
            </p>
            <ul className="divide-y rounded-md border bg-white">
              {requirements.drip_items.map((item) => (
                <li
                  key={`${item.target_type}-${item.target_id}`}
                  className="px-3 py-2 text-xs flex items-center justify-between gap-2"
                >
                  <span className="font-medium text-slate-800">
                    <span className="capitalize text-slate-500 mr-1.5">{item.target_type}:</span>
                    {item.title}
                  </span>
                  <Badge variant="outline">{formatAvailabilityLabel(item)}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        )}
      </Card>

      {/* Save bar */}
      <div className="flex items-center justify-end gap-3 pt-2">
        {dirty && <span className="text-xs text-amber-700 font-medium">Unsaved completion settings</span>}
        <Button
          type="button"
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
          data-testid="button-save-completion"
        >
          {saveMutation.isPending ? (
            <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
          ) : (
            <Save className="w-4 h-4 mr-1.5" />
          )}
          Save Completion Settings
        </Button>
      </div>
    </div>
  );
}

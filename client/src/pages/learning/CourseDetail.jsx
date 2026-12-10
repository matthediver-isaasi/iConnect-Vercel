import React, { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import DOMPurify from 'dompurify';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  GraduationCap,
  Layers,
  Loader2,
  Lock,
  LogIn,
  Play,
  ShieldCheck,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { useLayoutContext } from '@/contexts/LayoutContext';
import CourseCheckoutDialog from '@/components/learning/CourseCheckoutDialog';
import {
  formatAvailabilityLabel,
  formatCoursePrice,
  formatDurationMinutes,
  lmsApi,
} from '@/lib/lmsApi';

export default function CourseDetail() {
  const { slugOrId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { authResolved, sessionValidated, memberInfo } = useLayoutContext();

  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const isAuthenticated = Boolean(sessionValidated && memberInfo?.id);

  const { data, isLoading, error } = useQuery({
    queryKey: ['lms-catalogue-course', slugOrId, isAuthenticated ? memberInfo?.id : 'guest'],
    queryFn: () => lmsApi.getCatalogueCourse(slugOrId),
    enabled: Boolean(authResolved && slugOrId),
    retry: false,
  });

  const course = data?.course || null;
  const access = data?.access || null;

  const enrolMutation = useMutation({
    mutationFn: () => lmsApi.selfEnrolInCourse(course.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lms-catalogue-course', slugOrId] });
      queryClient.invalidateQueries({ queryKey: ['lms-catalogue'] });
      queryClient.invalidateQueries({ queryKey: ['lms-my-learning'] });
      toast.success(`You are enrolled in "${course.title}"`);
      navigate(`/my-learning/courses/${course.id}`);
    },
    onError: (err) => {
      toast.error(err.message || 'Unable to enrol in this course');
    },
  });

  if (!authResolved || isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span className="text-sm">Loading course…</span>
      </div>
    );
  }

  if (error || !course) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <GraduationCap className="w-12 h-12 text-slate-300 mx-auto" />
        <h1 className="text-xl font-semibold text-slate-900">Course not found</h1>
        <p className="text-sm text-slate-600">
          This course may not be published yet, or you may need to sign in with an eligible account to view it.
        </p>
        <div className="flex items-center justify-center gap-2">
          <Button variant="outline" asChild>
            <Link to="/courses">
              <ArrowLeft className="w-4 h-4 mr-1.5" />
              Back to Catalogue
            </Link>
          </Button>
          {!isAuthenticated && (
            <Button asChild>
              <Link to={`/login?returnTo=${encodeURIComponent(location.pathname)}`}>
                <LogIn className="w-4 h-4 mr-1.5" />
                Sign In
              </Link>
            </Button>
          )}
        </div>
      </div>
    );
  }

  const durationLabel = formatDurationMinutes(course.estimated_duration_minutes);
  const pricing = access?.pricing || {};
  const prerequisites = access?.prerequisites || { required: false, items: [], satisfied: true };
  const hasActiveAccess = Boolean(access?.has_active_access);
  const canEnrol = Boolean(access?.can_enrol);
  const requiresPayment = Boolean(pricing.requires_payment);
  const applicablePriceLabel = requiresPayment
    ? formatCoursePrice(pricing.applicable_amount, pricing.currency)
    : access?.enrolment_mode === 'admin_only'
      ? 'By invitation'
      : 'Free';

  const loginUrl = `/login?returnTo=${encodeURIComponent(location.pathname)}`;

  const accessDurationText = (() => {
    const dur = access?.access_duration;
    if (!dur || dur.type === 'permanent') return 'Lifetime access';
    if (dur.type === 'days_from_enrolment' && dur.days) {
      return `${dur.days} days access from enrolment`;
    }
    if (dur.type === 'fixed_date' && dur.expires_at) {
      return `Access until ${new Date(dur.expires_at).toLocaleDateString()}`;
    }
    return null;
  })();

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6" data-testid="course-detail-page">
      {/* Breadcrumb */}
      <div>
        <Button variant="ghost" size="sm" asChild className="-ml-2 text-slate-600">
          <Link to="/courses">
            <ArrowLeft className="w-4 h-4 mr-1.5" />
            Back to Course Catalogue
          </Link>
        </Button>
      </div>

      {/* Hero + Sidebar Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Main Column */}
        <div className="lg:col-span-8 space-y-6">
          {/* Banner */}
          <div className="rounded-2xl overflow-hidden border bg-slate-100 aspect-[16/9]">
            {course.banner_image_url ? (
              <img
                src={course.banner_image_url}
                alt={course.title}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-slate-800 to-slate-600 flex items-center justify-center">
                <GraduationCap className="w-16 h-16 text-white/30" />
              </div>
            )}
          </div>

          {/* Title & Metadata */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {course.category && (
                <Badge variant="outline" className="bg-slate-50">
                  {course.category}
                </Badge>
              )}
              {course.cpd_points != null && course.cpd_points > 0 && (
                <Badge className="bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-50">
                  <Award className="w-3.5 h-3.5 mr-1" />
                  {course.cpd_points} CPD {course.cpd_points === 1 ? 'Point' : 'Points'}
                </Badge>
              )}
              {course.has_certificate && (
                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                  <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                  Certificate included
                </Badge>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              {course.title}
            </h1>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-600">
              {durationLabel && (
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-slate-400" />
                  {durationLabel}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-slate-400" />
                {course.module_count > 0 ? `${course.module_count} modules • ` : ''}
                {course.lesson_count} {course.lesson_count === 1 ? 'lesson' : 'lessons'}
              </span>
              {accessDurationText && (
                <span className="inline-flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-slate-400" />
                  {accessDurationText}
                </span>
              )}
            </div>
          </div>

          {/* Description */}
          {course.description && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">About this course</CardTitle>
              </CardHeader>
              <CardContent>
                <div
                  className="prose prose-sm max-w-none text-slate-700"
                  dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(course.description) }}
                />
              </CardContent>
            </Card>
          )}

          {/* Learning Objectives */}
          {Array.isArray(course.learning_objectives) && course.learning_objectives.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">What you will learn</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {course.learning_objectives.map((obj, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-sm text-slate-700">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{obj}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {/* Prerequisites */}
          {prerequisites.required && (
            <Card
              className={
                prerequisites.satisfied
                  ? 'border-emerald-200 bg-emerald-50/30'
                  : 'border-amber-200 bg-amber-50/30'
              }
              data-testid="course-prerequisites-card"
            >
              <CardHeader className="pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  {prerequisites.satisfied ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <Lock className="w-4 h-4 text-amber-600" />
                  )}
                  <span>
                    Prerequisites ({prerequisites.mode === 'any' ? 'Complete any one' : 'Complete all'})
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {prerequisites.items.map((item) => (
                  <div
                    key={item.course_id}
                    className="flex items-center justify-between gap-3 rounded-lg border bg-white px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {item.completed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <Lock className="w-4 h-4 text-amber-500 shrink-0" />
                      )}
                      <Link
                        to={`/courses/${encodeURIComponent(item.slug || item.course_id)}`}
                        className="text-sm font-medium text-slate-900 hover:text-primary underline-offset-2 hover:underline truncate"
                      >
                        {item.title}
                      </Link>
                    </div>
                    <Badge
                      variant="outline"
                      className={
                        item.completed
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }
                    >
                      {item.completed ? 'Completed' : 'Required'}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {/* Curriculum Outline */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center justify-between">
                <span>Course Curriculum</span>
                {course.sequential_learning && (
                  <Badge variant="outline" className="text-xs font-normal">
                    Sequential order
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {course.standalone_lessons?.length > 0 && (
                <ul className="divide-y rounded-lg border">
                  {course.standalone_lessons.map((les) => (
                    <li key={les.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <BookOpen className="w-4 h-4 text-slate-400 shrink-0" />
                        <span className="font-medium text-slate-800 truncate">{les.title}</span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0">
                        {les.availability_mode && les.availability_mode !== 'immediate' && (
                          <Badge variant="outline" className="text-[11px]">
                            {formatAvailabilityLabel(les)}
                          </Badge>
                        )}
                        {les.estimated_duration_minutes && (
                          <span>{formatDurationMinutes(les.estimated_duration_minutes)}</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {course.modules?.map((mod, mIdx) => (
                <div key={mod.id} className="rounded-lg border overflow-hidden">
                  <div className="bg-slate-50 px-4 py-3 border-b flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Module {mIdx + 1}
                      </p>
                      <h3 className="text-sm font-semibold text-slate-900">{mod.title}</h3>
                    </div>
                    {mod.availability_mode && mod.availability_mode !== 'immediate' && (
                      <Badge variant="outline" className="text-[11px] bg-white">
                        {formatAvailabilityLabel(mod)}
                      </Badge>
                    )}
                  </div>
                  <ul className="divide-y">
                    {(mod.lessons || []).map((les) => (
                      <li key={les.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm">
                        <span className="text-slate-700 truncate">{les.title}</span>
                        <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0">
                          {les.availability_mode && les.availability_mode !== 'immediate' && (
                            <Badge variant="outline" className="text-[11px]">
                              {formatAvailabilityLabel(les)}
                            </Badge>
                          )}
                          {les.estimated_duration_minutes && (
                            <span>{formatDurationMinutes(les.estimated_duration_minutes)}</span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Tutor Card */}
          {course.tutor_name && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Course Tutor</CardTitle>
              </CardHeader>
              <CardContent className="flex items-start gap-4">
                {course.tutor_avatar_url ? (
                  <img
                    src={course.tutor_avatar_url}
                    alt={course.tutor_name}
                    className="w-14 h-14 rounded-full object-cover border shrink-0"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-full bg-slate-100 flex items-center justify-center shrink-0">
                    <User className="w-6 h-6 text-slate-400" />
                  </div>
                )}
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900">{course.tutor_name}</p>
                  {course.tutor_title && <p className="text-xs text-slate-500">{course.tutor_title}</p>}
                  {course.tutor_bio && (
                    <p className="text-sm text-slate-600 pt-1 whitespace-pre-wrap">{course.tutor_bio}</p>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Sticky Enrolment Sidebar */}
        <aside className="lg:col-span-4 lg:sticky lg:top-6 space-y-4">
          <Card className="shadow-md border-slate-200" data-testid="course-enrolment-card">
            <CardContent className="p-6 space-y-5">
              {/* Price Display */}
              <div className="space-y-1">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  {hasActiveAccess ? 'Your Access' : 'Course Fee'}
                </p>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-slate-900">
                    {hasActiveAccess ? 'Enrolled' : applicablePriceLabel}
                  </span>
                  {!hasActiveAccess && requiresPayment && pricing.pricing_tier && (
                    <span className="text-xs text-slate-500">
                      ({pricing.pricing_tier === 'member' ? 'Member rate' : 'Non-member rate'})
                    </span>
                  )}
                </div>
                {!hasActiveAccess &&
                  access?.enrolment_mode === 'paid' &&
                  pricing.member_price_amount != null &&
                  pricing.non_member_price_amount != null &&
                  pricing.member_price_amount !== pricing.non_member_price_amount && (
                    <p className="text-xs text-slate-500">
                      Members: {formatCoursePrice(pricing.member_price_amount, pricing.currency)} •
                      Non-members: {formatCoursePrice(pricing.non_member_price_amount, pricing.currency)}
                    </p>
                  )}
              </div>

              {/* Action Button */}
              {hasActiveAccess ? (
                <div className="space-y-2.5">
                  <Button className="w-full" size="lg" asChild data-testid="button-open-course-player">
                    <Link to={`/my-learning/courses/${course.id}`}>
                      <Play className="w-4 h-4 mr-2" />
                      {access?.enrolment?.status === 'completed'
                        ? 'Review Course'
                        : 'Continue Learning'}
                    </Link>
                  </Button>
                  {access?.enrolment?.expires_at && (
                    <p className="text-xs text-slate-500 text-center">
                      Access valid until {new Date(access.enrolment.expires_at).toLocaleDateString()}
                    </p>
                  )}
                </div>
              ) : access?.access_expired ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Your access to this course expired
                    {access?.enrolment?.expires_at
                      ? ` on ${new Date(access.enrolment.expires_at).toLocaleDateString()}`
                      : ''}
                    . Contact an administrator if you need an extension.
                  </span>
                </div>
              ) : !isAuthenticated && access?.requires_account_registration ? (
                <div className="space-y-2.5">
                  <Button className="w-full" size="lg" asChild>
                    <Link to={loginUrl}>
                      <LogIn className="w-4 h-4 mr-2" />
                      Sign In to Enrol
                    </Link>
                  </Button>
                  <p className="text-xs text-slate-500 text-center">
                    Sign in to your account to enrol and track your progress.
                  </p>
                </div>
              ) : canEnrol && !requiresPayment ? (
                <Button
                  className="w-full"
                  size="lg"
                  onClick={() => enrolMutation.mutate()}
                  disabled={enrolMutation.isPending}
                  data-testid="button-self-enrol"
                >
                  {enrolMutation.isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Enrolling…
                    </>
                  ) : (
                    'Enrol Now — Free'
                  )}
                </Button>
              ) : canEnrol && requiresPayment ? (
                <Button
                  className="w-full"
                  size="lg"
                  onClick={() => setCheckoutOpen(true)}
                  data-testid="button-purchase-course"
                >
                  <CreditCard className="w-4 h-4 mr-2" />
                  Purchase & Enrol ({applicablePriceLabel})
                </Button>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700 flex items-start gap-2">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5 text-slate-500" />
                    <span>{access?.reason_message || 'Enrolment is not currently available.'}</span>
                  </div>
                  {!isAuthenticated && (
                    <Button variant="outline" className="w-full" asChild>
                      <Link to={loginUrl}>
                        <LogIn className="w-4 h-4 mr-2" />
                        Sign In
                      </Link>
                    </Button>
                  )}
                </div>
              )}

              {/* Quick Facts */}
              <ul className="space-y-2 pt-3 border-t text-xs text-slate-600">
                {durationLabel && (
                  <li className="flex items-center justify-between">
                    <span>Estimated duration</span>
                    <span className="font-medium text-slate-900">{durationLabel}</span>
                  </li>
                )}
                <li className="flex items-center justify-between">
                  <span>Lessons</span>
                  <span className="font-medium text-slate-900">{course.lesson_count}</span>
                </li>
                {course.cpd_points != null && course.cpd_points > 0 && (
                  <li className="flex items-center justify-between">
                    <span>CPD Award</span>
                    <span className="font-medium text-slate-900">{course.cpd_points} pts</span>
                  </li>
                )}
                {accessDurationText && (
                  <li className="flex items-center justify-between">
                    <span>Access</span>
                    <span className="font-medium text-slate-900">{accessDurationText}</span>
                  </li>
                )}
              </ul>
            </CardContent>
          </Card>
        </aside>
      </div>

      {/* Paid Course Checkout Dialog */}
      <CourseCheckoutDialog
        open={checkoutOpen}
        onOpenChange={setCheckoutOpen}
        course={course}
        pricing={pricing}
        onEnrolled={() => {
          setCheckoutOpen(false);
          queryClient.invalidateQueries({ queryKey: ['lms-catalogue-course', slugOrId] });
          queryClient.invalidateQueries({ queryKey: ['lms-catalogue'] });
          queryClient.invalidateQueries({ queryKey: ['lms-my-learning'] });
          toast.success(`Enrolment confirmed for "${course.title}"`);
          navigate(`/my-learning/courses/${course.id}`);
        }}
      />
    </div>
  );
}

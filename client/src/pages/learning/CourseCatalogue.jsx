import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  Layers,
  Loader2,
  Lock,
  Play,
  Search,
  User,
} from 'lucide-react';
import { useLayoutContext } from '@/contexts/LayoutContext';
import { formatCoursePrice, formatDurationMinutes, lmsApi } from '@/lib/lmsApi';

function stripHtml(html) {
  if (!html) return '';
  return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export default function CourseCatalogue() {
  const { authResolved, sessionValidated, memberInfo } = useLayoutContext();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');

  const isAuthenticated = Boolean(sessionValidated && memberInfo?.id);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['lms-catalogue', isAuthenticated ? memberInfo?.id : 'guest', search, category],
    queryFn: () => lmsApi.listCatalogue({ search: search.trim(), category }),
    enabled: Boolean(authResolved),
  });

  const catalogueTitle = data?.catalogue_title || 'Course Catalogue';
  const categories = data?.categories || [];
  const courses = data?.courses || [];

  const hasFilters = Boolean(search.trim() || category !== 'all');

  const sortedCategories = useMemo(() => ['all', ...categories], [categories]);

  if (!authResolved) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6" data-testid="course-catalogue-page">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
            <GraduationCap className="w-4 h-4" />
            <span>Learning</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {catalogueTitle}
          </h1>
          <p className="text-sm text-slate-600">
            Browse available courses, view learning objectives and CPD credits, and enrol when ready.
          </p>
        </div>

        {isAuthenticated && (
          <Button variant="outline" asChild>
            <Link to="/my-learning">
              <BookOpen className="w-4 h-4 mr-2" />
              My Learning
            </Link>
          </Button>
        )}
      </div>

      {/* Search & Category Filter Bar */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between bg-white rounded-xl border p-3.5 shadow-sm">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search courses by title, topic, or tutor…"
            className="pl-9"
            aria-label="Search courses"
            data-testid="catalogue-search-input"
          />
        </div>

        {categories.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter courses by category"
          >
            {sortedCategories.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  aria-pressed={active}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                    active
                      ? 'bg-primary text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {cat === 'all' ? 'All Categories' : cat}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin" />
          <p className="text-sm">Loading courses…</p>
        </div>
      ) : error ? (
        <Card className="border-red-200 bg-red-50/50">
          <CardContent className="py-10 text-center space-y-3">
            <p className="text-sm font-medium text-red-900">
              {error.message || 'Unable to load the course catalogue right now.'}
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : courses.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center space-y-3">
            <GraduationCap className="w-10 h-10 text-slate-300 mx-auto" />
            <h2 className="text-base font-semibold text-slate-900">
              {hasFilters ? 'No matching courses found' : 'No courses available yet'}
            </h2>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              {hasFilters
                ? 'Try clearing your search or choosing a different category.'
                : 'Check back soon for new learning programmes.'}
            </p>
            {hasFilters && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch('');
                  setCategory('all');
                }}
              >
                Clear filters
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {courses.map((course) => {
            const detailUrl = `/courses/${encodeURIComponent(course.slug || course.id)}`;
            const playerUrl = `/my-learning/courses/${encodeURIComponent(course.id)}`;
            const durationLabel = formatDurationMinutes(course.estimated_duration_minutes);
            const excerpt = stripHtml(course.description);
            const isEnrolled = Boolean(course.access?.has_active_access);
            const priceLabel = course.pricing?.requires_payment
              ? formatCoursePrice(course.pricing.applicable_amount, course.pricing.currency)
              : course.enrolment_mode === 'admin_only'
                ? 'Invite only'
                : 'Free';

            return (
              <Card
                key={course.id}
                className="overflow-hidden flex flex-col hover:shadow-md transition-shadow border-slate-200"
                data-testid={`catalogue-course-card-${course.id}`}
              >
                {/* Banner */}
                <Link to={detailUrl} className="block relative aspect-[16/9] bg-slate-100 overflow-hidden">
                  {course.banner_image_url ? (
                    <img
                      src={course.banner_image_url}
                      alt={course.title}
                      className="w-full h-full object-cover transition-transform duration-300 hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-slate-800 to-slate-600 flex items-center justify-center">
                      <GraduationCap className="w-12 h-12 text-white/40" />
                    </div>
                  )}
                  <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
                    {course.category && (
                      <Badge className="bg-white/95 text-slate-800 hover:bg-white shadow-xs border-0 text-xs">
                        {course.category}
                      </Badge>
                    )}
                    {course.cpd_points != null && course.cpd_points > 0 && (
                      <Badge className="bg-amber-500/95 text-white hover:bg-amber-500 border-0 text-xs">
                        <Award className="w-3 h-3 mr-1" />
                        {course.cpd_points} CPD
                      </Badge>
                    )}
                  </div>
                  <div className="absolute top-3 right-3">
                    {isEnrolled ? (
                      <Badge className="bg-emerald-600 text-white border-0 text-xs">
                        <CheckCircle2 className="w-3 h-3 mr-1" />
                        {course.enrolment?.status === 'completed' ? 'Completed' : 'Enrolled'}
                      </Badge>
                    ) : (
                      <Badge className="bg-slate-900/85 text-white border-0 text-xs">
                        {priceLabel}
                      </Badge>
                    )}
                  </div>
                </Link>

                {/* Body */}
                <CardContent className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <Link
                      to={detailUrl}
                      className="block text-base font-semibold text-slate-900 hover:text-primary transition-colors line-clamp-2"
                    >
                      {course.title}
                    </Link>

                    {excerpt && (
                      <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">
                        {excerpt}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 pt-1">
                      {durationLabel && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {durationLabel}
                        </span>
                      )}
                      {course.lesson_count > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Layers className="w-3.5 h-3.5" />
                          {course.lesson_count} {course.lesson_count === 1 ? 'lesson' : 'lessons'}
                        </span>
                      )}
                      {course.tutor_name && (
                        <span className="inline-flex items-center gap-1">
                          <User className="w-3.5 h-3.5" />
                          {course.tutor_name}
                        </span>
                      )}
                    </div>

                    {course.prerequisites?.required && !isEnrolled && (
                      <div
                        className={`rounded-md px-2.5 py-1.5 text-xs flex items-center gap-1.5 ${
                          course.prerequisites.satisfied
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-amber-50 text-amber-800 border border-amber-200'
                        }`}
                      >
                        {course.prerequisites.satisfied ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>
                          {course.prerequisites.satisfied
                            ? 'Prerequisites met'
                            : `Requires ${course.prerequisites.missing.length} prerequisite ${
                                course.prerequisites.missing.length === 1 ? 'course' : 'courses'
                              }`}
                        </span>
                      </div>
                    )}

                    {isEnrolled && (
                      <div className="space-y-1 pt-1">
                        <div className="flex items-center justify-between text-xs text-slate-600">
                          <span>Progress</span>
                          <span className="font-medium">
                            {Math.round(course.enrolment?.progress_percent || 0)}%
                          </span>
                        </div>
                        <Progress value={course.enrolment?.progress_percent || 0} className="h-1.5" />
                      </div>
                    )}
                  </div>

                  {/* Footer CTA */}
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                    {isEnrolled ? (
                      <>
                        <Button size="sm" className="flex-1" asChild>
                          <Link to={playerUrl}>
                            <Play className="w-3.5 h-3.5 mr-1.5" />
                            {course.enrolment?.status === 'completed'
                              ? 'Review Course'
                              : 'Continue Learning'}
                          </Link>
                        </Button>
                        <Button size="sm" variant="outline" asChild>
                          <Link to={detailUrl}>Details</Link>
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" className="w-full" asChild>
                        <Link to={detailUrl}>View Course</Link>
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

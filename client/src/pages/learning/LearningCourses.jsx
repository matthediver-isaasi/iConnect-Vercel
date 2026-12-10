import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  GraduationCap,
  Plus,
  Search,
  MoreVertical,
  Pencil,
  Copy,
  Eye,
  Archive,
  CheckCircle2,
  FileEdit,
  Trash2,
  Clock,
  BookOpen,
  Users,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import { COURSE_STATUS_META, formatDurationMinutes, lmsApi } from '@/lib/lmsApi';
import CoursePreviewModal from '@/components/learning/CoursePreviewModal';

export default function LearningCourses() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('');

  const [previewCourseId, setPreviewCourseId] = useState(null);
  const [statusConfirm, setStatusConfirm] = useState(null); // { course, nextStatus, learnerImpact, message }
  const [deleteConfirm, setDeleteConfirm] = useState(null); // course

  const { data, isLoading, error } = useQuery({
    queryKey: ['lms-courses', search, statusFilter, categoryFilter],
    queryFn: () =>
      lmsApi.listCourses({
        search: search.trim() || undefined,
        status: statusFilter,
        category: categoryFilter,
      }),
  });

  const courses = data?.courses || [];
  const categories = useMemo(() => {
    const set = new Set(data?.categories || []);
    for (const c of courses) {
      if (c.category) set.add(c.category);
    }
    return [...set].sort();
  }, [data?.categories, courses]);

  const createMutation = useMutation({
    mutationFn: (payload) => lmsApi.createCourse(payload),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['lms-courses'] });
      setCreateOpen(false);
      setNewTitle('');
      setNewCategory('');
      toast.success('Course draft created');
      if (res?.course?.id) {
        navigate(`/learning/courses/${res.course.id}`);
      }
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to create course');
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (courseId) => lmsApi.duplicateCourse(courseId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['lms-courses'] });
      toast.success(`Duplicated "${res?.course?.title || 'course'}" without learner history`);
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to duplicate course');
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ courseId, nextStatus, confirmed }) =>
      lmsApi.transitionCourseStatus(courseId, nextStatus, confirmed),
    onSuccess: (res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['lms-courses'] });
      setStatusConfirm(null);
      const label = COURSE_STATUS_META[vars.nextStatus]?.label || vars.nextStatus;
      toast.success(`Course moved to ${label}`);
    },
    onError: (err, vars) => {
      if (err.code === 'CONFIRMATION_REQUIRED' && vars.course) {
        setStatusConfirm({
          course: vars.course,
          nextStatus: vars.nextStatus,
          learnerImpact: err.payload?.learnerImpact,
          message: err.message,
        });
        return;
      }
      toast.error(err.message || 'Failed to update course status');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (courseId) => lmsApi.deleteCourse(courseId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lms-courses'] });
      setDeleteConfirm(null);
      toast.success('Course permanently deleted');
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to delete course');
    },
  });

  const handleRequestStatusChange = (course, nextStatus) => {
    // Always confirm archive actions, and warn about existing learners
    if (nextStatus === 'archived') {
      const impact = course.enrolment_counts || { active: 0, total: 0 };
      setStatusConfirm({
        course,
        nextStatus,
        learnerImpact: impact,
        message:
          impact.total > 0
            ? `This course has ${impact.total} enrolled learner(s) (${impact.active} active). Archiving will hide it from the catalogue and stop new enrolments while keeping existing learner history intact.`
            : 'Archiving hides this course from the catalogue and prevents new enrolments. You can restore it to Draft later.',
      });
      return;
    }

    if (nextStatus === 'draft' && course.status === 'published' && (course.enrolment_counts?.total || 0) > 0) {
      const impact = course.enrolment_counts;
      setStatusConfirm({
        course,
        nextStatus,
        learnerImpact: impact,
        message: `This course has ${impact.total} enrolled learner(s) (${impact.active} active). Moving it back to Draft will hide it from new enrolments.`,
      });
      return;
    }

    statusMutation.mutate({ courseId: course.id, nextStatus, confirmed: false, course });
  };

  const handleCreateSubmit = (e) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      toast.error('Please enter a course title');
      return;
    }
    createMutation.mutate({
      title: newTitle.trim(),
      category: newCategory.trim() || null,
    });
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6" data-testid="learning-courses-page">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <GraduationCap className="w-6 h-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Courses</h1>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Create, organise, preview, and publish courses for your members.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)} data-testid="button-create-course">
          <Plus className="w-4 h-4 mr-1.5" />
          New Course
        </Button>
      </div>

      {/* Filters bar */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search courses by title, category, or tutor…"
            className="pl-9"
            data-testid="input-search-courses"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border bg-slate-50 p-0.5">
            {[
              { id: 'all', label: 'All' },
              { id: 'draft', label: 'Draft' },
              { id: 'published', label: 'Published' },
              { id: 'archived', label: 'Archived' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                data-testid={`filter-status-${tab.id}`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {categories.length > 0 && (
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-[180px] h-9 text-xs" data-testid="select-category-filter">
                <SelectValue placeholder="All categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {categories.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      {/* Course list */}
      {isLoading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span>Loading courses…</span>
        </div>
      ) : error ? (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="py-6 text-sm text-red-700">
            {error.message || 'Failed to load courses'}
          </CardContent>
        </Card>
      ) : courses.length === 0 ? (
        <Card className="border-dashed border-slate-300 bg-slate-50/50">
          <CardContent className="py-14 text-center space-y-3">
            <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto">
              <BookOpen className="w-6 h-6 text-primary" />
            </div>
            <h2 className="text-base font-semibold text-slate-900">
              {search || statusFilter !== 'all' || categoryFilter !== 'all'
                ? 'No matching courses found'
                : 'Create your first course'}
            </h2>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              {search || statusFilter !== 'all' || categoryFilter !== 'all'
                ? 'Try clearing your search or status filters to see all courses.'
                : 'Start with a title and build out modules, lessons, hosted videos, downloads, and drip schedules at your own pace.'}
            </p>
            {!search && statusFilter === 'all' && categoryFilter === 'all' && (
              <Button onClick={() => setCreateOpen(true)} className="mt-2">
                <Plus className="w-4 h-4 mr-1.5" />
                Create Course
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="courses-grid">
          {courses.map((course) => {
            const meta = COURSE_STATUS_META[course.status] || COURSE_STATUS_META.draft;
            const durationText = formatDurationMinutes(course.estimated_duration_minutes);
            const totalLearners = course.enrolment_counts?.total || 0;

            return (
              <Card
                key={course.id}
                className="overflow-hidden border-slate-200 hover:border-slate-300 transition-colors flex flex-col"
                data-testid={`course-card-${course.id}`}
              >
                <div
                  className="h-32 bg-slate-100 relative cursor-pointer overflow-hidden"
                  onClick={() => navigate(`/learning/courses/${course.id}`)}
                >
                  {course.banner_image_url ? (
                    <img
                      src={course.banner_image_url}
                      alt={course.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200/70">
                      <GraduationCap className="w-10 h-10 text-slate-400" />
                    </div>
                  )}
                  <div className="absolute top-2.5 left-2.5">
                    <Badge variant="outline" className={`${meta.badgeClass} bg-white/95 shadow-sm`}>
                      {meta.label}
                    </Badge>
                  </div>
                </div>

                <CardContent className="p-4 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/learning/courses/${course.id}`)}
                        className="text-left font-semibold text-slate-900 hover:text-primary line-clamp-2"
                      >
                        {course.title}
                      </button>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 shrink-0"
                            aria-label={`Actions for ${course.title}`}
                            data-testid={`button-course-menu-${course.id}`}
                          >
                            <MoreVertical className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem onClick={() => navigate(`/learning/courses/${course.id}`)}>
                            <Pencil className="w-4 h-4 mr-2" />
                            Edit Course
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setPreviewCourseId(course.id)}>
                            <Eye className="w-4 h-4 mr-2" />
                            Preview
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => duplicateMutation.mutate(course.id)}>
                            <Copy className="w-4 h-4 mr-2" />
                            Duplicate
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {course.status !== 'published' && (
                            <DropdownMenuItem onClick={() => handleRequestStatusChange(course, 'published')}>
                              <CheckCircle2 className="w-4 h-4 mr-2 text-emerald-600" />
                              Publish
                            </DropdownMenuItem>
                          )}
                          {course.status !== 'draft' && (
                            <DropdownMenuItem onClick={() => handleRequestStatusChange(course, 'draft')}>
                              <FileEdit className="w-4 h-4 mr-2" />
                              Move to Draft
                            </DropdownMenuItem>
                          )}
                          {course.status !== 'archived' && (
                            <DropdownMenuItem
                              onClick={() => handleRequestStatusChange(course, 'archived')}
                              className="text-amber-700"
                            >
                              <Archive className="w-4 h-4 mr-2" />
                              Archive
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => setDeleteConfirm(course)}
                            className="text-red-600 focus:text-red-600"
                          >
                            <Trash2 className="w-4 h-4 mr-2" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    {course.category && (
                      <Badge variant="secondary" className="text-[11px]">
                        {course.category}
                      </Badge>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 pt-1">
                      <span className="inline-flex items-center gap-1">
                        <BookOpen className="w-3.5 h-3.5" />
                        {course.lesson_count || 0} {course.lesson_count === 1 ? 'lesson' : 'lessons'}
                      </span>
                      {durationText && (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {durationText}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {totalLearners} {totalLearners === 1 ? 'learner' : 'learners'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t">
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={() => navigate(`/learning/courses/${course.id}`)}
                    >
                      <Pencil className="w-3.5 h-3.5 mr-1.5" />
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setPreviewCourseId(course.id)}
                    >
                      <Eye className="w-3.5 h-3.5 mr-1" />
                      Preview
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create Course Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md" data-testid="create-course-dialog">
          <DialogHeader>
            <DialogTitle>Create New Course</DialogTitle>
            <DialogDescription>
              Only a title is required to start. You can add description, modules, lessons, and media in the Course Editor.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-course-title">Course Title *</Label>
              <Input
                id="new-course-title"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Foundations of Clinical Governance"
                autoFocus
                data-testid="input-new-course-title"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-course-category">Category (optional)</Label>
              <Input
                id="new-course-category"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                list="lms-default-categories"
                placeholder="Choose or type a category"
                data-testid="input-new-course-category"
              />
              {categories.length > 0 && (
                <datalist id="lms-default-categories">
                  {categories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={createMutation.isPending || !newTitle.trim()}
                data-testid="button-confirm-create-course"
              >
                {createMutation.isPending && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                Create Draft
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Status Transition Confirmation Dialog (Archive / Unpublish with Learner Impact) */}
      <AlertDialog open={Boolean(statusConfirm)} onOpenChange={(open) => !open && setStatusConfirm(null)}>
        <AlertDialogContent data-testid="status-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600" />
              {statusConfirm?.nextStatus === 'archived'
                ? `Archive "${statusConfirm?.course?.title}"?`
                : `Move "${statusConfirm?.course?.title}" back to Draft?`}
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <p>{statusConfirm?.message}</p>
              <p className="text-xs text-slate-500">This action will be recorded in the LMS audit log.</p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!statusConfirm) return;
                statusMutation.mutate({
                  courseId: statusConfirm.course.id,
                  nextStatus: statusConfirm.nextStatus,
                  confirmed: true,
                  course: statusConfirm.course,
                });
              }}
              className="bg-amber-600 hover:bg-amber-700"
              data-testid="button-confirm-status-change"
            >
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Permanent Delete Confirmation Dialog */}
      <AlertDialog open={Boolean(deleteConfirm)} onOpenChange={(open) => !open && setDeleteConfirm(null)}>
        <AlertDialogContent data-testid="delete-course-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-700">
              <Trash2 className="w-5 h-5" />
              Delete &ldquo;{deleteConfirm?.title}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {(deleteConfirm?.enrolment_counts?.total || 0) > 0 ? (
                <>
                  This course has {deleteConfirm.enrolment_counts.total} enrolled learner(s) and
                  cannot be permanently deleted. Archive the course instead to preserve learner history.
                </>
              ) : (
                <>
                  This permanently removes the course, its modules, lessons, and content blocks.
                  Hosted videos in your Video Library remain intact. This action is audit logged and cannot be undone.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            {(deleteConfirm?.enrolment_counts?.total || 0) === 0 && (
              <AlertDialogAction
                onClick={() => deleteConfirm && deleteMutation.mutate(deleteConfirm.id)}
                className="bg-red-600 hover:bg-red-700"
                data-testid="button-confirm-delete-course"
              >
                Delete Permanently
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Preview Modal */}
      <CoursePreviewModal
        open={Boolean(previewCourseId)}
        onOpenChange={(open) => !open && setPreviewCourseId(null)}
        courseId={previewCourseId}
      />
    </div>
  );
}

import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
  ArrowLeft,
  Save,
  Eye,
  CheckCircle2,
  Archive,
  Plus,
  X,
  Upload,
  Loader2,
  Shield,
  Award,
  Users,
  User,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import SimpleRichTextEditor from '@/components/SimpleRichTextEditor';
import CourseContentBuilder from '@/components/learning/CourseContentBuilder';
import CoursePreviewModal from '@/components/learning/CoursePreviewModal';
import ManualMarkingPanel from '@/components/learning/ManualMarkingPanel';
import CourseAccessTab from '@/components/learning/CourseAccessTab';
import CourseCompletionTab from '@/components/learning/CourseCompletionTab';
import CourseLearnersTab from '@/components/learning/CourseLearnersTab';
import { COURSE_STATUS_META, lmsApi } from '@/lib/lmsApi';

export default function LearningCourseEditor() {
  const { courseId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState('details');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [newObjective, setNewObjective] = useState('');
  const [statusConfirm, setStatusConfirm] = useState(null);
  const [contentSaveConfirm, setContentSaveConfirm] = useState(null);

  const [details, setDetails] = useState({
    title: '',
    description: '',
    learning_objectives: [],
    banner_image_url: '',
    category: '',
    estimated_duration_minutes: '',
    tutor_name: '',
    tutor_title: '',
    tutor_bio: '',
    tutor_avatar_url: '',
  });

  const [contentTree, setContentTree] = useState({
    modules: [],
    standalone_lessons: [],
    sequential_learning: false,
  });

  const { data: courseData, isLoading, error } = useQuery({
    queryKey: ['lms-course', courseId],
    queryFn: () => lmsApi.getCourse(courseId),
    enabled: Boolean(courseId),
  });

  const course = courseData?.course || null;
  const learningDefaults = courseData?.learning_defaults || null;
  const defaultCategories = learningDefaults?.default_course_categories || [];
  const defaultVideoThreshold = learningDefaults?.default_video_watch_threshold_percent || 90;

  useEffect(() => {
    if (!course) return;
    setDetails({
      title: course.title || '',
      description: course.description || '',
      learning_objectives: Array.isArray(course.learning_objectives)
        ? course.learning_objectives
        : [],
      banner_image_url: course.banner_image_url || '',
      category: course.category || '',
      estimated_duration_minutes:
        course.estimated_duration_minutes != null ? String(course.estimated_duration_minutes) : '',
      tutor_name: course.tutor_name || '',
      tutor_title: course.tutor_title || '',
      tutor_bio: course.tutor_bio || '',
      tutor_avatar_url: course.tutor_avatar_url || '',
    });
    setContentTree({
      modules: Array.isArray(course.modules) ? course.modules : [],
      standalone_lessons: Array.isArray(course.standalone_lessons)
        ? course.standalone_lessons
        : [],
      sequential_learning: Boolean(course.sequential_learning),
    });
    setDirty(false);
  }, [course?.id, course?.updated_at]);

  const updateDetail = (patch) => {
    setDetails((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const saveAll = async ({ confirmed = false } = {}) => {
    if (!details.title.trim()) {
      throw new Error('Course title is required');
    }

    await lmsApi.updateCourse(courseId, {
      ...details,
      title: details.title.trim(),
      banner_image_url: details.banner_image_url || null,
      category: details.category.trim() || null,
      estimated_duration_minutes:
        details.estimated_duration_minutes === ''
          ? null
          : Math.max(0, parseInt(details.estimated_duration_minutes, 10) || 0),
      tutor_name: details.tutor_name.trim() || null,
      tutor_title: details.tutor_title.trim() || null,
      tutor_bio: details.tutor_bio.trim() || null,
      tutor_avatar_url: details.tutor_avatar_url || null,
    });

    const contentRes = await lmsApi.saveCourseContent(courseId, {
      ...contentTree,
      confirmed,
    });
    queryClient.setQueryData(['lms-course', courseId], contentRes);
    queryClient.invalidateQueries({ queryKey: ['lms-courses'] });
    queryClient.invalidateQueries({ queryKey: ['lms-course-completion', courseId] });
    setDirty(false);
    setContentSaveConfirm(null);
    return contentRes.course;
  };

  const saveMutation = useMutation({
    mutationFn: (opts) => saveAll(opts),
    onSuccess: () => {
      toast.success('Course saved');
    },
    onError: (err) => {
      if (err.code === 'CONFIRMATION_REQUIRED') {
        setContentSaveConfirm({ message: err.message });
        return;
      }
      toast.error(err.message || 'Failed to save course');
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      await saveAll();
      return lmsApi.transitionCourseStatus(courseId, 'published', false);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lms-course', courseId] });
      queryClient.invalidateQueries({ queryKey: ['lms-courses'] });
      toast.success('Course published');
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to publish course');
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ nextStatus, confirmed }) =>
      lmsApi.transitionCourseStatus(courseId, nextStatus, confirmed),
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ['lms-course', courseId] });
      queryClient.invalidateQueries({ queryKey: ['lms-courses'] });
      setStatusConfirm(null);
      toast.success(`Course moved to ${COURSE_STATUS_META[vars.nextStatus]?.label || vars.nextStatus}`);
    },
    onError: (err, vars) => {
      if (err.code === 'CONFIRMATION_REQUIRED') {
        setStatusConfirm({ nextStatus: vars.nextStatus, message: err.message });
        return;
      }
      toast.error(err.message || 'Failed to update status');
    },
  });

  const handleUploadImage = async (file, uploadType, fieldKey, setLoadingFlag) => {
    if (!file) return;
    setLoadingFlag(true);
    try {
      const uploaded = await lmsApi.uploadFile(file, uploadType, courseId);
      updateDetail({ [fieldKey]: uploaded.file_url });
      toast.success('Image uploaded');
    } catch (err) {
      toast.error(err.message || 'Image upload failed');
    } finally {
      setLoadingFlag(false);
    }
  };

  const handleAddObjective = () => {
    const trimmed = newObjective.trim();
    if (!trimmed) return;
    updateDetail({ learning_objectives: [...details.learning_objectives, trimmed] });
    setNewObjective('');
  };

  if (isLoading) {
    return (
      <div className="p-10 flex items-center justify-center gap-2 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading course editor…</span>
      </div>
    );
  }

  if (error || !course) {
    return (
      <div className="p-6 max-w-4xl mx-auto space-y-4">
        <Button variant="ghost" size="sm" asChild>
          <Link to="/learning/courses">
            <ArrowLeft className="w-4 h-4 mr-1.5" />
            Back to Courses
          </Link>
        </Button>
        <Card className="border-red-200 bg-red-50">
          <CardContent className="py-6 text-sm text-red-700">
            {error?.message || 'Course not found'}
          </CardContent>
        </Card>
      </div>
    );
  }

  const statusMeta = COURSE_STATUS_META[course.status] || COURSE_STATUS_META.draft;
  const livePreviewCourse = {
    ...course,
    ...details,
    estimated_duration_minutes:
      details.estimated_duration_minutes === '' ? null : Number(details.estimated_duration_minutes),
    ...contentTree,
  };

  return (
    <div className="min-h-full bg-slate-50/40" data-testid="learning-course-editor">
      {/* Sticky Editor Header */}
      <div className="sticky top-0 z-20 bg-white border-b px-6 py-3.5">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={() => navigate('/learning/courses')}
              aria-label="Back to courses"
            >
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900 truncate">
                  {details.title || 'Untitled Course'}
                </h1>
                <Badge variant="outline" className={statusMeta.badgeClass}>
                  {statusMeta.label}
                </Badge>
                {dirty && (
                  <span className="text-xs text-amber-700 font-medium">Unsaved changes</span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {contentTree.modules.length} {contentTree.modules.length === 1 ? 'module' : 'modules'} •{' '}
                {contentTree.standalone_lessons.length +
                  contentTree.modules.reduce((acc, m) => acc + (m.lessons?.length || 0), 0)}{' '}
                lessons
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || publishMutation.isPending}
              data-testid="button-save-draft"
            >
              {saveMutation.isPending ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5 mr-1.5" />
              )}
              {course.status === 'draft' ? 'Save Draft' : 'Save Changes'}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPreviewOpen(true)}
              data-testid="button-preview-course"
            >
              <Eye className="w-3.5 h-3.5 mr-1.5" />
              Quick Preview
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                if (dirty) {
                  try {
                    await saveAll();
                  } catch (err) {
                    toast.error(err.message || 'Save course before launching Learner Preview');
                    return;
                  }
                }
                navigate(`/my-learning/courses/${encodeURIComponent(courseId)}?preview=true`);
              }}
              data-testid="button-learner-preview"
            >
              <Eye className="w-3.5 h-3.5 mr-1.5" />
              Learner Preview
            </Button>

            {course.status !== 'published' ? (
              <Button
                type="button"
                size="sm"
                onClick={() => publishMutation.mutate()}
                disabled={saveMutation.isPending || publishMutation.isPending}
                data-testid="button-publish-course"
              >
                {publishMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                )}
                Publish
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="text-amber-700 border-amber-200 hover:bg-amber-50"
                onClick={() =>
                  setStatusConfirm({
                    nextStatus: 'archived',
                    message:
                      (course.enrolment_counts?.total || 0) > 0
                        ? `This course has ${course.enrolment_counts.total} enrolled learner(s) (${course.enrolment_counts.active || 0} active, ${course.enrolment_counts.completed || 0} completed). Archiving hides it from the catalogue and stops new enrolments while preserving all previously earned completions, certificates, and CPD awards.`
                        : 'Archiving hides this course from the catalogue. You can restore it to Draft later.',
                  })
                }
                data-testid="button-archive-course"
              >
                <Archive className="w-3.5 h-3.5 mr-1.5" />
                Archive
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Five-Tab Course Editor Body */}
      <div className="max-w-6xl mx-auto p-6 space-y-5">
        {course.status === 'published' && (course.enrolment_counts?.total || 0) > 0 && (
          <div
            className="rounded-lg border border-amber-200 bg-amber-50/80 px-4 py-3 flex items-start gap-3 text-sm text-amber-900"
            data-testid="published-learners-warning"
          >
            <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">
                Published course with {course.enrolment_counts.total} enrolled learner
                {course.enrolment_counts.total === 1 ? '' : 's'}
                {course.enrolment_counts.active > 0
                  ? ` (${course.enrolment_counts.active} active)`
                  : ''}
              </p>
              <p className="text-xs text-amber-800 mt-0.5">
                Content edits affect active learners&apos; remaining requirements. Previously earned
                completions, issued certificates, and CPD point awards are never invalidated.
              </p>
            </div>
          </div>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="grid w-full max-w-2xl grid-cols-5" data-testid="course-editor-tabs">
            <TabsTrigger value="details" data-testid="tab-details">Details</TabsTrigger>
            <TabsTrigger value="content" data-testid="tab-content">Content</TabsTrigger>
            <TabsTrigger value="access" data-testid="tab-access">Access</TabsTrigger>
            <TabsTrigger value="completion" data-testid="tab-completion">Completion</TabsTrigger>
            <TabsTrigger value="learners" data-testid="tab-learners">Learners</TabsTrigger>
          </TabsList>

          {/* TAB 1: DETAILS */}
          <TabsContent value="details" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-8 space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Course Overview</CardTitle>
                    <CardDescription>
                      Only the course title is required to save a draft.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="course-title">Course Title *</Label>
                      <Input
                        id="course-title"
                        value={details.title}
                        onChange={(e) => updateDetail({ title: e.target.value })}
                        placeholder="Enter course title"
                        data-testid="input-course-title"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label>Description</Label>
                      <SimpleRichTextEditor
                        content={details.description}
                        onChange={(html) => updateDetail({ description: html })}
                        placeholder="Describe what learners will gain from this course…"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label>Learning Objectives</Label>
                      <div className="flex gap-2">
                        <Input
                          value={newObjective}
                          onChange={(e) => setNewObjective(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddObjective();
                            }
                          }}
                          placeholder="Add a learning objective and press Enter"
                          data-testid="input-new-objective"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleAddObjective}
                          data-testid="button-add-objective"
                        >
                          <Plus className="w-4 h-4 mr-1" />
                          Add
                        </Button>
                      </div>

                      {details.learning_objectives.length > 0 && (
                        <ul className="space-y-1.5 pt-1" data-testid="objectives-list">
                          {details.learning_objectives.map((obj, idx) => (
                            <li
                              key={idx}
                              className="flex items-center justify-between gap-2 rounded-md border bg-slate-50 px-3 py-2 text-sm"
                            >
                              <span className="text-slate-700">{obj}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateDetail({
                                    learning_objectives: details.learning_objectives.filter(
                                      (_, i) => i !== idx
                                    ),
                                  })
                                }
                                className="text-slate-400 hover:text-red-600"
                                aria-label="Remove learning objective"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Tutor / Author Details (Optional)</CardTitle>
                    <CardDescription>
                      Shown on the course overview to introduce the course lead or instructor.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="tutor-name">Tutor / Author Name</Label>
                        <Input
                          id="tutor-name"
                          value={details.tutor_name}
                          onChange={(e) => updateDetail({ tutor_name: e.target.value })}
                          placeholder="e.g. Dr. Hannah Reid"
                          data-testid="input-tutor-name"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="tutor-title">Role / Credentials</Label>
                        <Input
                          id="tutor-title"
                          value={details.tutor_title}
                          onChange={(e) => updateDetail({ tutor_title: e.target.value })}
                          placeholder="e.g. Lead Educator"
                          data-testid="input-tutor-title"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="tutor-bio">Short Biography</Label>
                      <Textarea
                        id="tutor-bio"
                        rows={3}
                        value={details.tutor_bio}
                        onChange={(e) => updateDetail({ tutor_bio: e.target.value })}
                        placeholder="Brief background on the tutor or course author…"
                      />
                    </div>

                    <div className="flex items-center gap-4">
                      {details.tutor_avatar_url ? (
                        <img
                          src={details.tutor_avatar_url}
                          alt={details.tutor_name || 'Tutor'}
                          className="w-12 h-12 rounded-full object-cover border"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-full bg-slate-100 border flex items-center justify-center">
                          <User className="w-5 h-5 text-slate-400" />
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <label className="inline-flex">
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              handleUploadImage(
                                e.target.files?.[0],
                                'lms-image',
                                'tutor_avatar_url',
                                setUploadingAvatar
                              );
                              e.target.value = '';
                            }}
                          />
                          <Button type="button" size="sm" variant="outline" asChild disabled={uploadingAvatar}>
                            <span className="cursor-pointer">
                              {uploadingAvatar ? (
                                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5 mr-1.5" />
                              )}
                              Upload Photo
                            </span>
                          </Button>
                        </label>
                        {details.tutor_avatar_url && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => updateDetail({ tutor_avatar_url: '' })}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Right sidebar: Banner, Category, Duration */}
              <div className="lg:col-span-4 space-y-6">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Banner Image</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {details.banner_image_url ? (
                      <div className="relative rounded-lg overflow-hidden border">
                        <img
                          src={details.banner_image_url}
                          alt="Course banner"
                          className="w-full h-36 object-cover"
                        />
                        <Button
                          type="button"
                          size="icon"
                          variant="secondary"
                          className="h-7 w-7 absolute top-2 right-2"
                          onClick={() => updateDetail({ banner_image_url: '' })}
                          aria-label="Remove banner image"
                        >
                          <X className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ) : (
                      <div className="h-32 rounded-lg border border-dashed bg-slate-50 flex items-center justify-center text-xs text-slate-400">
                        No banner image
                      </div>
                    )}
                    <label className="block">
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          handleUploadImage(
                            e.target.files?.[0],
                            'lms-banner',
                            'banner_image_url',
                            setUploadingBanner
                          );
                          e.target.value = '';
                        }}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="w-full"
                        asChild
                        disabled={uploadingBanner}
                      >
                        <span className="cursor-pointer">
                          {uploadingBanner ? (
                            <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5 mr-1.5" />
                          )}
                          Upload Banner Image
                        </span>
                      </Button>
                    </label>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Classification &amp; Duration</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="course-category">Category</Label>
                      <Input
                        id="course-category"
                        value={details.category}
                        onChange={(e) => updateDetail({ category: e.target.value })}
                        list="course-editor-categories"
                        placeholder="Select or type a category"
                        data-testid="input-course-category"
                      />
                      {defaultCategories.length > 0 && (
                        <datalist id="course-editor-categories">
                          {defaultCategories.map((cat) => (
                            <option key={cat} value={cat} />
                          ))}
                        </datalist>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="course-duration">Estimated Duration (minutes)</Label>
                      <Input
                        id="course-duration"
                        type="number"
                        min={0}
                        value={details.estimated_duration_minutes}
                        onChange={(e) =>
                          updateDetail({ estimated_duration_minutes: e.target.value })
                        }
                        placeholder="e.g. 90"
                        data-testid="input-course-duration"
                      />
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: CONTENT */}
          <TabsContent value="content">
            <CourseContentBuilder
              courseId={courseId}
              modules={contentTree.modules}
              standaloneLessons={contentTree.standalone_lessons}
              sequentialLearning={contentTree.sequential_learning}
              defaultVideoThreshold={defaultVideoThreshold}
              onChange={(next) => {
                setContentTree(next);
                setDirty(true);
              }}
            />
          </TabsContent>

          {/* TAB 3: ACCESS */}
          <TabsContent value="access">
            <CourseAccessTab courseId={courseId} />
          </TabsContent>

          {/* TAB 4: COMPLETION */}
          <TabsContent value="completion">
            <CourseCompletionTab
              courseId={courseId}
              liveCourse={livePreviewCourse}
              hasUnsavedContent={dirty}
              onJumpToContent={() => setActiveTab('content')}
            />
          </TabsContent>

          {/* TAB 5: LEARNERS & MANUAL MARKING */}
          <TabsContent value="learners" className="space-y-6">
            <CourseLearnersTab courseId={courseId} />

            <ManualMarkingPanel
              courseId={courseId}
              title="Course Assessment Marking Queue"
              description="Review written answers and protected file submissions for this course, assign scores and feedback, and approve or request resubmission."
            />
          </TabsContent>
        </Tabs>
      </div>

      {/* Live Preview Modal */}
      <CoursePreviewModal
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        course={livePreviewCourse}
      />

      {/* Published Course Active-Learner Save Confirmation */}
      <AlertDialog
        open={Boolean(contentSaveConfirm)}
        onOpenChange={(open) => !open && setContentSaveConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600" />
              Confirm Changes to Published Course
            </AlertDialogTitle>
            <AlertDialogDescription>{contentSaveConfirm?.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => saveMutation.mutate({ confirmed: true })}
              className="bg-amber-600 hover:bg-amber-700"
              data-testid="button-confirm-published-save"
            >
              Save Changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Archive / Unpublish Confirmation */}
      <AlertDialog open={Boolean(statusConfirm)} onOpenChange={(open) => !open && setStatusConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600" />
              Confirm Course Status Change
            </AlertDialogTitle>
            <AlertDialogDescription>{statusConfirm?.message}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                statusConfirm &&
                statusMutation.mutate({ nextStatus: statusConfirm.nextStatus, confirmed: true })
              }
              className="bg-amber-600 hover:bg-amber-700"
            >
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

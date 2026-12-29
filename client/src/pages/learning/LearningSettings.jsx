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
import { Settings, Plus, X, Save, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { lmsApi } from '@/lib/lmsApi';

const CURRENCIES = ['GBP', 'USD', 'EUR', 'AUD', 'CAD'];

export default function LearningSettings() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ['lms-settings'],
    queryFn: () => lmsApi.getSettings(),
  });

  const [form, setForm] = useState({
    default_video_watch_threshold_percent: 90,
    default_sequential_learning: false,
    default_course_categories: [],
    default_currency: 'GBP',
    default_catalogue_visibility: 'members_only',
    default_drip_notifications_enabled: true,
    learner_catalogue_title: 'Course Catalogue',
    learner_my_learning_title: 'My Learning',
  });
  const [newCategory, setNewCategory] = useState('');

  useEffect(() => {
    if (data?.settings) {
      setForm({
        default_video_watch_threshold_percent:
          data.settings.default_video_watch_threshold_percent ?? 90,
        default_sequential_learning: Boolean(data.settings.default_sequential_learning),
        default_course_categories: Array.isArray(data.settings.default_course_categories)
          ? data.settings.default_course_categories
          : [],
        default_currency: data.settings.default_currency || 'GBP',
        default_catalogue_visibility: data.settings.default_catalogue_visibility || 'members_only',
        default_drip_notifications_enabled:
          data.settings.default_drip_notifications_enabled !== false,
        learner_catalogue_title: data.settings.learner_catalogue_title || 'Course Catalogue',
        learner_my_learning_title: data.settings.learner_my_learning_title || 'My Learning',
      });
    }
  }, [data?.settings]);

  const saveMutation = useMutation({
    mutationFn: (payload) => lmsApi.updateSettings(payload),
    onSuccess: (res) => {
      queryClient.setQueryData(['lms-settings'], res);
      toast.success('Learning settings saved');
    },
    onError: (err) => {
      toast.error(err.message || 'Failed to save learning settings');
    },
  });

  const handleAddCategory = () => {
    const trimmed = newCategory.trim();
    if (!trimmed) return;
    if (form.default_course_categories.some((c) => c.toLowerCase() === trimmed.toLowerCase())) {
      setNewCategory('');
      return;
    }
    setForm((prev) => ({
      ...prev,
      default_course_categories: [...prev.default_course_categories, trimmed],
    }));
    setNewCategory('');
  };

  const handleRemoveCategory = (cat) => {
    setForm((prev) => ({
      ...prev,
      default_course_categories: prev.default_course_categories.filter((c) => c !== cat),
    }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    saveMutation.mutate(form);
  };

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center text-slate-500 gap-2">
        <Loader2 className="w-5 h-5 animate-spin" />
        <span>Loading learning settings…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <Card className="border-red-200 bg-red-50">
          <CardContent className="py-6 text-sm text-red-700">
            {error.message || 'Failed to load learning settings'}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6" data-testid="learning-settings-page">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Settings className="w-6 h-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Learning Settings</h1>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Configure workspace-wide defaults applied when creating new courses.
          </p>
        </div>
        <Button
          onClick={handleSubmit}
          disabled={saveMutation.isPending}
          data-testid="button-save-learning-settings"
        >
          {saveMutation.isPending ? (
            <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
          ) : (
            <Save className="w-4 h-4 mr-1.5" />
          )}
          Save Settings
        </Button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Course Content Defaults</CardTitle>
            <CardDescription>
              Default rules pre-filled when authors add new courses and hosted videos.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="video-threshold">
                  Default Video Watched Threshold (%)
                </Label>
                <Input
                  id="video-threshold"
                  type="number"
                  min={1}
                  max={100}
                  value={form.default_video_watch_threshold_percent}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      default_video_watch_threshold_percent: Math.min(
                        100,
                        Math.max(1, Number(e.target.value) || 90)
                      ),
                    }))
                  }
                  data-testid="input-default-video-threshold"
                />
                <p className="text-xs text-slate-500">
                  Applies when watched-percentage completion is enabled on iConnect hosted (Mux) videos. Defaults to 90%.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="default-currency">Default Course Currency</Label>
                <Select
                  value={form.default_currency}
                  onValueChange={(value) =>
                    setForm((prev) => ({ ...prev, default_currency: value }))
                  }
                >
                  <SelectTrigger id="default-currency" data-testid="select-default-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((cur) => (
                      <SelectItem key={cur} value={cur}>
                        {cur}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border p-3.5">
              <div>
                <Label htmlFor="default-sequential" className="text-sm font-medium">
                  Sequential Learning by Default
                </Label>
                <p className="text-xs text-slate-500 mt-0.5">
                  New courses require learners to complete lessons in order unless overridden in the course editor.
                </p>
              </div>
              <Switch
                id="default-sequential"
                checked={form.default_sequential_learning}
                onCheckedChange={(checked) =>
                  setForm((prev) => ({ ...prev, default_sequential_learning: checked }))
                }
                data-testid="switch-default-sequential"
              />
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border p-3.5">
              <div>
                <Label htmlFor="default-drip-notifications" className="text-sm font-medium">
                  Drip Release Email Notifications
                </Label>
                <p className="text-xs text-slate-500 mt-0.5">
                  Enable email notifications by default when scheduled drip modules or lessons unlock for learners.
                </p>
              </div>
              <Switch
                id="default-drip-notifications"
                checked={form.default_drip_notifications_enabled}
                onCheckedChange={(checked) =>
                  setForm((prev) => ({ ...prev, default_drip_notifications_enabled: checked }))
                }
                data-testid="switch-default-drip-notifications"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Course Categories</CardTitle>
            <CardDescription>
              Suggested categories available in the Course Editor and Courses filter.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Input
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCategory();
                  }
                }}
                placeholder="Add a category (e.g. Clinical Practice, Leadership)"
                data-testid="input-new-category"
              />
              <Button
                type="button"
                variant="outline"
                onClick={handleAddCategory}
                data-testid="button-add-category"
              >
                <Plus className="w-4 h-4 mr-1" />
                Add
              </Button>
            </div>

            {form.default_course_categories.length === 0 ? (
              <p className="text-xs text-slate-500">
                No default categories configured yet. Authors can still enter custom categories on any course.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2" data-testid="category-list">
                {form.default_course_categories.map((cat) => (
                  <Badge
                    key={cat}
                    variant="secondary"
                    className="pl-2.5 pr-1.5 py-1 flex items-center gap-1.5"
                  >
                    <span>{cat}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveCategory(cat)}
                      className="text-slate-500 hover:text-slate-900"
                      aria-label={`Remove category ${cat}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Catalogue &amp; Portal Defaults</CardTitle>
            <CardDescription>
              Default visibility and labels shown to members in the learner portal.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="default-visibility">Default Catalogue Visibility</Label>
              <Select
                value={form.default_catalogue_visibility}
                onValueChange={(value) =>
                  setForm((prev) => ({ ...prev, default_catalogue_visibility: value }))
                }
              >
                <SelectTrigger id="default-visibility" data-testid="select-default-visibility">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="members_only">Members only</SelectItem>
                  <SelectItem value="public">Public (visible to guests)</SelectItem>
                  <SelectItem value="private">Private (direct link / invite only)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="catalogue-title">Course Catalogue Title</Label>
                <Input
                  id="catalogue-title"
                  value={form.learner_catalogue_title}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, learner_catalogue_title: e.target.value }))
                  }
                  data-testid="input-catalogue-title"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="my-learning-title">My Learning Title</Label>
                <Input
                  id="my-learning-title"
                  value={form.learner_my_learning_title}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, learner_my_learning_title: e.target.value }))
                  }
                  data-testid="input-my-learning-title"
                />
              </div>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}

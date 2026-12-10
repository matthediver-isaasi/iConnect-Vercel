import React from 'react';
import { Link } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { GraduationCap, BookOpen, Users, Settings, ArrowRight, BarChart3 } from 'lucide-react';
import ManualMarkingPanel from '@/components/learning/ManualMarkingPanel';

export default function LearningOverview() {
  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6" data-testid="learning-overview-page">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <GraduationCap className="w-6 h-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Learning Overview</h1>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Create, organise, and manage your organisation&apos;s online courses and learning programmes.
          </p>
        </div>
        <Button asChild data-testid="button-overview-go-courses">
          <Link to="/learning/courses">
            Manage Courses
            <ArrowRight className="w-4 h-4 ml-1.5" />
          </Link>
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="border-slate-200">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <BookOpen className="w-5 h-5 text-primary" />
              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                Available
              </Badge>
            </div>
            <CardTitle className="text-base mt-2">Courses &amp; Editor</CardTitle>
            <CardDescription>
              Build courses with optional modules, drag-and-drop lessons, rich media, and drip schedules.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" size="sm" asChild className="w-full">
              <Link to="/learning/courses">Open Courses</Link>
            </Button>
          </CardContent>
        </Card>

        <Card className="border-slate-200">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <Settings className="w-5 h-5 text-primary" />
              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                Available
              </Badge>
            </div>
            <CardTitle className="text-base mt-2">Learning Settings</CardTitle>
            <CardDescription>
              Configure tenant-wide defaults for video thresholds, categories, visibility, and portal labels.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" size="sm" asChild className="w-full">
              <Link to="/learning/settings">Open Settings</Link>
            </Button>
          </CardContent>
        </Card>

        <Card className="border-slate-200 bg-slate-50/60">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <Users className="w-5 h-5 text-slate-500" />
              <Badge variant="outline" className="bg-slate-100 text-slate-600 border-slate-200">
                Coming Next
              </Badge>
            </div>
            <CardTitle className="text-base mt-2">Learners &amp; Reporting</CardTitle>
            <CardDescription>
              Cross-course enrolments, completion rates, assessment marking queue, and CRM activity.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="ghost" size="sm" asChild className="w-full">
              <Link to="/learning/learners">View Learners Shell</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      <ManualMarkingPanel
        title="Pending Assessment Marking Queue"
        description="Written quiz answers and protected assignment file submissions awaiting review across all courses."
        compact
      />

      <Card className="border-dashed border-slate-300 bg-slate-50/40">
        <CardContent className="py-10 text-center space-y-2">
          <BarChart3 className="w-8 h-8 text-slate-400 mx-auto" />
          <h2 className="text-base font-semibold text-slate-800">
            Learning Analytics &amp; Activity Dashboard
          </h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto">
            Enrolment trends, completion summaries, and recent learner activity will appear here
            once learner enrolment and reporting modules are enabled.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

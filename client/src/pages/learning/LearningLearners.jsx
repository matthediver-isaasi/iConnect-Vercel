import React from 'react';
import { Link } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Users, BookOpen } from 'lucide-react';

export default function LearningLearners() {
  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6" data-testid="learning-learners-page">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Users className="w-6 h-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Learners</h1>
          </div>
          <p className="text-sm text-slate-600 mt-1">
            Track enrolments, course progress, assessment marking, and completion history across all courses.
          </p>
        </div>
        <Button variant="outline" asChild>
          <Link to="/learning/courses">
            <BookOpen className="w-4 h-4 mr-1.5" />
            Go to Courses
          </Link>
        </Button>
      </div>

      <Card className="border-dashed border-slate-300 bg-slate-50/40">
        <CardContent className="py-14 text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto">
            <Users className="w-6 h-6 text-slate-500" />
          </div>
          <h2 className="text-base font-semibold text-slate-800">
            Cross-Course Learner Directory Coming Soon
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            This workspace will display enrolled members, course progress, manual enrolment controls,
            CPD &amp; certificate status, and assessment marking queues.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

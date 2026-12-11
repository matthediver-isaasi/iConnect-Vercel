import React from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';

const STAGES = [
  { id: 'draft', label: 'Draft' },
  { id: 'open', label: 'Open' },
  { id: 'closed', label: 'Closed' },
  { id: 'judging', label: 'Judging' },
  { id: 'moderation', label: 'Moderation' },
  { id: 'shortlisting', label: 'Shortlisting' },
  { id: 'results_approved', label: 'Approved' },
  { id: 'completed', label: 'Completed' },
];

function guidanceFor(award, allowedSections, activeSection) {
  switch (award.state) {
    case 'draft': {
      const missing = [];
      if (!award.opens_at || !award.closes_at) missing.push('application dates');
      if (!award.form_id) missing.push('an application form');
      if (!award.retention_policy?.retention_days) missing.push('a retention period');
      return {
        text: missing.length
          ? `Before opening applications, add ${missing.join(', ')} in Setup.`
          : 'Ready to open applications from Setup, or prepare rounds in Judging.',
        target: missing.length && activeSection !== 'setup' ? { id: 'setup', label: 'Go to Setup' } : null,
      };
    }
    case 'open':
      return {
        text: 'Applications are open. You can review incoming entries in Applications or prepare rounds in Judging.',
        target: allowedSections.applications && activeSection !== 'applications' ? { id: 'applications', label: 'View Applications' } : null,
      };
    case 'closed':
      return {
        text: 'Applications are closed. Configure criteria, assign judges, and start a round in Judging.',
        target: allowedSections.judging && activeSection !== 'judging' ? { id: 'judging', label: 'Go to Judging' } : null,
      };
    case 'judging':
      return {
        text: 'Judging is underway. Once required assessments are complete, move rounds to moderation in Judging.',
        target: allowedSections.judging && activeSection !== 'judging' ? { id: 'judging', label: 'Go to Judging' } : null,
      };
    case 'moderation':
      return {
        text: 'Complete required moderation in Applications, then move the competition to shortlisting in Setup.',
        target: allowedSections.applications && activeSection !== 'applications' ? { id: 'applications', label: 'Open Applications' } : null,
      };
    case 'shortlisting':
      return {
        text: 'Confirm shortlist selections and approve outcomes in Decisions.',
        target: allowedSections.decisions && activeSection !== 'decisions' ? { id: 'decisions', label: 'Go to Decisions' } : null,
      };
    case 'results_approved':
      return {
        text: 'Outcomes are approved. Publish results in Decisions, issue certificates, or schedule communications.',
        target: allowedSections.decisions && activeSection !== 'decisions' ? { id: 'decisions', label: 'Go to Decisions' } : null,
      };
    case 'completed':
      return {
        text: 'Competition completed. You can still publish updates, issue certificates, or archive when ready.',
        target: null,
      };
    case 'archived':
      return {
        text: 'Archived competition. All applications, scores, decisions, and audit history remain preserved.',
        target: null,
      };
    default:
      return { text: '', target: null };
  }
}

export default function CompetitionProgressHeader({ award, allowedSections, activeSection, disabled, onNavigate }) {
  if (!award?.state) return null;
  const archived = award.state === 'archived';
  const currentIndex = archived ? STAGES.length : STAGES.findIndex(stage => stage.id === award.state);
  const guide = guidanceFor(award, allowedSections, activeSection);

  return (
    <div className="rounded-lg border bg-white px-4 py-3 mb-4 space-y-3" aria-label="Competition progress">
      <ol className="flex flex-wrap items-center gap-y-2 gap-x-1.5 text-xs">
        {STAGES.map((stage, index) => {
          const done = currentIndex > index;
          const current = !archived && currentIndex === index;
          return (
            <li key={stage.id} className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${
                  current
                    ? 'bg-slate-900 text-white'
                    : done
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-slate-100 text-slate-500'
                }`}
                aria-current={current ? 'step' : undefined}
              >
                {done && <Check className="h-3 w-3" aria-hidden="true" />}
                {stage.label}
              </span>
              {index < STAGES.length - 1 && <span className="text-slate-300" aria-hidden="true">›</span>}
            </li>
          );
        })}
        {archived && (
          <li className="flex items-center gap-1.5">
            <span className="text-slate-300" aria-hidden="true">›</span>
            <span className="inline-flex items-center rounded-full bg-slate-900 text-white px-2.5 py-0.5 font-medium" aria-current="step">
              Archived
            </span>
          </li>
        )}
      </ol>
      {guide.text && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-sm text-slate-700">
          <p className="min-w-0">{guide.text}</p>
          {guide.target && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => onNavigate(guide.target.id)}
            >
              {guide.target.label}
              <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

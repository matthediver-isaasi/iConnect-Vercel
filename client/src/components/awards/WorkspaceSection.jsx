import { useEffect, useRef } from 'react';
import { scheduleScrollElementToTop } from '@/lib/scrollToFormTop';

export const WORKSPACE_SECTIONS = [
  { id: 'setup', label: 'Setup', description: 'Configure this competition, its application form and its lifecycle.' },
  { id: 'applications', label: 'Applications', description: 'Review applications, eligibility and moderation evidence.' },
  { id: 'judging', label: 'Judging', description: 'Manage assessment rounds, scoring criteria, judges and assignments.' },
  { id: 'decisions', label: 'Decisions', description: 'Record shortlist and outcome decisions, then manage publication and recipient release separately.' },
  { id: 'certificates', label: 'Certificates', description: 'Prepare artwork, preview certificates and review their issue and private-link history.' },
  { id: 'communications', label: 'Communications', description: 'Configure authorised messages, schedule delivery and review delivery records.' },
  { id: 'reports', label: 'Reports & History', description: 'Inspect submitted evidence and exports, or review recorded administration history.' },
];

// Keep editors and uncertain-write recovery mounted. Section navigation is not
// a discard action and must never run their unmount cleanup or change their keys.
export default function WorkspaceSection({ id, active, children }) {
  const heading = useRef(null);
  const section = WORKSPACE_SECTIONS.find(item => item.id === id);
  useEffect(() => {
    if (!active) return undefined;
    heading.current?.focus({ preventScroll: true });
    // Keep the competition identity and navigation above the new heading in
    // view, rather than making users scroll back up after every section change.
    return scheduleScrollElementToTop(() => heading.current?.closest('[data-award-competition-workspace]')
      ?.querySelector('[data-award-workspace-header]') || heading.current);
  }, [active]);
  return <section id={`award-section-${id}`} data-award-section={id}
    hidden={!active} inert={!active ? '' : undefined} aria-labelledby={`award-section-heading-${id}`}>
    <div className="mb-4 mt-5">
      <h2 id={`award-section-heading-${id}`} ref={heading} tabIndex={-1} className="text-lg font-semibold">{section.label}</h2>
      <p className="awards-help mt-1">{section.description}</p>
    </div>
    {children}
  </section>;
}

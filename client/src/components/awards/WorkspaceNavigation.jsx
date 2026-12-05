import React from 'react';
import './awards.css';

/**
 * Compact, accessible section navigation for the competition workspace.
 * `onChange` receives the selected section id; the parent owns selection,
 * dirty-state guards, and any focus or scroll management.
 */
export default function WorkspaceNavigation({
  sections = [],
  activeSection,
  onChange,
  disabled = false,
  retainedSections = [],
}) {
  const retained = new Set(retainedSections);

  const handleSelect = event => {
    const id = event.target.value;
    if (!disabled && id !== activeSection) onChange?.(id);
  };

  return (
    <nav className="awards-section-nav" aria-label="Competition sections">
      <div className="awards-section-nav__desktop" role="group" aria-label="Competition sections">
        {sections.map(section => {
          const isActive = section.id === activeSection;
          const isRetained = retained.has(section.id);
          return (
            <button
              className="awards-section-nav__button"
              type="button"
              key={section.id}
              disabled={disabled}
              aria-current={isActive ? 'page' : undefined}
              aria-controls={`award-section-${section.id}`}
              onClick={() => {
                if (!disabled && !isActive) onChange?.(section.id);
              }}
            >
              <span>{section.label}</span>
              {isRetained && (
                <span className="awards-section-nav__retained" aria-label="Local inputs or recovery details retained">
                  Retained
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="awards-section-nav__mobile">
        <label className="awards-section-nav__label" htmlFor="awards-competition-section">
          Competition section
        </label>
        <select
          id="awards-competition-section"
          className="awards-section-nav__select"
          value={sections.some(section => section.id === activeSection) ? activeSection : ''}
          disabled={disabled}
          aria-controls={`award-section-${activeSection}`}
          onChange={handleSelect}
        >
          {sections.map(section => (
            <option key={section.id} value={section.id}>
              {section.label}{retained.has(section.id) ? ' · Retained' : ''}
            </option>
          ))}
        </select>
      </div>
    </nav>
  );
}

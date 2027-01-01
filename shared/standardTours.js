/**
 * The tours iConnect ships to new (self-serve) workspaces. A step points at an
 * element marked data-tour="name" (the first visible of `targets`); a step with
 * no targets is centred. Steps whose target is not on screen are skipped, and a
 * `feature` on a tour or step hides it from plans without that feature.
 * Raise `version` to show a changed tour to everyone again.
 */
import { isOffered } from './onboardingOptions.js';

export const STANDARD_TOURS = [
  {
    key: 'admin-home',
    version: 1,
    area: 'admin',
    autoPaths: ['/admin', '/admin/dashboard'],
    steps: [
      { title: 'Welcome to your admin area', body: 'This short tour shows where things are. It takes less than a minute.' },
      { targets: ['setup-progress'], title: 'Your setup progress', body: 'This bar shows how much of your setup is left. It stays here until every step is done.' },
      { targets: ['admin-menu', 'admin-menu-button'], title: 'Your menu', body: 'Move between the areas you look after, such as your website, branding and team.' },
      { targets: ['admin-member-portal'], title: 'Your member portal', body: 'Open the portal to work with members, events and content, and to see what members see.' },
      { targets: ['show-me-around'], title: 'Come back any time', body: 'Choose Show me around whenever you want to see this tour again.' },
    ],
  },
  {
    key: 'portal-welcome',
    version: 1,
    area: 'portal',
    autoPaths: null,
    steps: [
      { title: 'Welcome to your portal', body: 'This short tour shows how to find your way around.' },
      { targets: ['portal-menu', 'portal-menu-button'], title: 'Your menu', body: 'Everything you can use is listed in this menu.' },
      { targets: ['portal-mode'], title: 'Member and Admin views', body: 'Switch between what members use and the tools for running your organisation.' },
      { targets: ['portal-finder'], title: 'Find a page', body: 'Search for any page in your menu by name.' },
      { targets: ['show-me-around'], title: 'Come back any time', body: 'Choose Show me around whenever you want to see this tour again.' },
    ],
  },
];

export const TOUR_STATUSES = ['completed', 'dismissed'];

export const tourByKey = (key) => STANDARD_TOURS.find((tour) => tour.key === key) || null;

/** The tours for one area, cut down to what the plan includes. */
export function toursFor(area, access, tours = STANDARD_TOURS) {
  return tours
    .filter((tour) => tour.area === area && (!tour.feature || isOffered(access, tour.feature)))
    .map((tour) => ({ ...tour, steps: tour.steps.filter((step) => !step.feature || isOffered(access, step.feature)) }))
    .filter((tour) => tour.steps.length > 0);
}

/** Whether this person has already closed this version of the tour. */
export const hasSeen = (tour, seen) => (seen?.[tour.key] || 0) >= tour.version;

/**
 * The tours iConnect ships to new (self-serve) workspaces. A step points at an
 * element marked data-tour="name" (the first visible of `targets`); a step with
 * no targets is centred. Steps whose target is not on screen are skipped, and a
 * `feature` on a tour or step hides it from plans without that feature.
 * A tour with `waitFor` does not open until that element is on screen, and one
 * with `admin` is only offered to administrators.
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
  {
    key: 'dashboard',
    version: 1,
    area: 'portal',
    autoPaths: ['/dashboard'],
    waitFor: 'dashboard-welcome',
    steps: [
      { targets: ['dashboard-welcome'], title: 'Your home page', body: 'This is where you start, with shortcuts to what you do most.' },
      { targets: ['dashboard-features'], title: 'Where to go next', body: 'Each card takes you straight to that part of the portal.' },
    ],
  },
  {
    key: 'events',
    version: 1,
    area: 'portal',
    feature: 'standard-events',
    autoPaths: ['/events'],
    waitFor: 'events-ready',
    steps: [
      { title: 'Events', body: 'See what is coming up and book your place.' },
      { targets: ['events-search'], title: 'Find an event', body: 'Search by name, description or location.' },
      { targets: ['events-featured', 'events-list'], title: 'Choose an event', body: 'Open an event to read about it and book.' },
    ],
  },
  {
    key: 'my-tickets',
    version: 1,
    area: 'portal',
    feature: 'standard-events',
    autoPaths: ['/mytickets'],
    waitFor: 'tickets-ready',
    steps: [
      { title: 'Your tickets', body: 'The events you are registered to attend are listed here.' },
      { targets: ['tickets-search'], title: 'Find a ticket', body: 'Search by event, location or reference.' },
      { targets: ['ticket-card'], title: 'Your booking', body: 'Check the details and see what you can do with this booking.' },
      { targets: ['tickets-empty'], title: 'Nothing here yet', body: 'When you book an event, your ticket appears here.' },
    ],
  },
  {
    key: 'member-directory',
    version: 1,
    area: 'portal',
    autoPaths: ['/memberdirectory'],
    waitFor: 'directory-search',
    steps: [
      { title: 'Member directory', body: 'Find and get to know other members.' },
      { targets: ['directory-search'], title: 'Search for someone', body: 'Search by name, email, job title or organisation.' },
      { targets: ['directory-filters'], title: 'Narrow the list', body: 'Filter and sort to find the people you want.' },
      { targets: ['directory-person'], title: 'See more', body: 'Choose a person to see more about them.' },
    ],
  },
  {
    key: 'profile',
    version: 1,
    area: 'portal',
    autoPaths: ['/preferences', '/about-me', '/aboutme'],
    waitFor: 'profile-details',
    steps: [
      { targets: ['profile-details'], title: 'Your profile', body: 'Keep your details up to date here.' },
      { targets: ['profile-photo'], title: 'Your photo', body: 'Add a photo so other members can recognise you.' },
      { targets: ['profile-directory'], title: 'Your directory listing', body: 'Choose whether other members can see you in the directory.' },
      { title: 'Saving changes', body: 'After you change your details, choose Save Profile to keep them.' },
    ],
  },
  {
    key: 'setup-checklist',
    version: 1,
    area: 'portal',
    admin: true,
    autoPaths: ['/workspace-guide'],
    waitFor: 'guide-tasks',
    steps: [
      { targets: ['guide-tasks'], title: 'Your Getting started list', body: 'These are the first jobs worth doing. Each one ticks itself once it is done.' },
      { targets: ['guide-preview'], title: 'See it as a member', body: 'Check what your members will see before you invite them.' },
      { title: 'Help with each job', body: 'Choose Show me beside a job for a short tour, or Get started to go straight there.' },
    ],
  },
  {
    key: 'members',
    version: 1,
    area: 'portal',
    admin: true,
    autoPaths: ['/members', '/contacts', '/individuals', '/people'],
    waitFor: 'members-add',
    steps: [
      { title: 'Your members', body: 'This is everyone in your organisation, with their details and status.' },
      { targets: ['members-add'], title: 'Add someone', body: 'Create a record for a new person here.' },
      { targets: ['members-search'], title: 'Find someone', body: 'Search by name or email to open a record.' },
    ],
  },
  {
    key: 'website-pages',
    version: 1,
    area: 'portal',
    admin: true,
    feature: 'website-builder',
    autoPaths: ['/ieditpagemanagement'],
    waitFor: 'pages-new',
    steps: [
      { title: 'Your website pages', body: 'Create and look after the pages of your website here.' },
      { targets: ['pages-new'], title: 'Start a new page', body: 'Build a page yourself, block by block.' },
      { targets: ['pages-ai'], title: 'Or let AI draft it', body: 'Describe the page you want and edit the draft it creates.' },
      { targets: ['pages-search'], title: 'Find a page', body: 'Search your pages to open and edit one.' },
    ],
  },
  {
    key: 'create-event',
    version: 1,
    area: 'portal',
    admin: true,
    feature: 'standard-events',
    autoPaths: ['/createevent'],
    waitFor: 'event-details-tab',
    steps: [
      { title: 'Create an event', body: 'Work through the tabs. Nothing is saved until you choose Save.' },
      // Each step falls back to its tab when the card is on a tab not showing.
      { targets: ['event-details', 'event-details-tab'], title: 'The basics', body: 'On the Details tab, give the event a clear title and description.' },
      { targets: ['event-status', 'event-details-tab'], title: 'Who can see it', body: 'Also on Details, choose when and how members can access the event.' },
      { targets: ['event-tickets', 'event-tickets-tab'], title: 'Tickets', body: 'On the Tickets tab, set up what people can book, and what it costs.' },
      { targets: ['event-save'], title: 'Save your event', body: 'Save when you are ready. You can come back and change it.' },
    ],
  },
  {
    key: 'membership-setup',
    version: 1,
    area: 'portal',
    admin: true,
    feature: 'membership',
    autoPaths: ['/membershiptiermanagement'],
    waitFor: 'tiers-list',
    steps: [
      { title: 'Membership fees', body: 'A tier structure sets what members pay to join and renew.' },
      { targets: ['tiers-new'], title: 'Create a structure', body: 'Start a new one here. You can preview it while you work.' },
      { targets: ['tiers-list'], title: 'Your structures', body: 'Open, copy and compare the structures you have created.' },
    ],
  },
];

export const TOUR_STATUSES = ['completed', 'dismissed'];

export const tourByKey = (key) => STANDARD_TOURS.find((tour) => tour.key === key) || null;

/** Whether a tour belongs to the page at this address (ignoring any query). */
export const tourMatchesPath = (tour, link) => {
  const path = String(link || '').split(/[?#]/)[0].toLowerCase().replace(/(.)\/$/, '$1');
  return Boolean(tour.autoPaths?.includes(path));
};

export const tourForPath = (link) => STANDARD_TOURS.find((tour) => tourMatchesPath(tour, link)) || null;

/** The tours for one area, cut down to what the plan and the person allow. */
export function toursFor(area, access, tours = STANDARD_TOURS, { admin = true } = {}) {
  return tours
    .filter((tour) => tour.area === area && (!tour.feature || isOffered(access, tour.feature)) && (admin || !tour.admin))
    .map((tour) => ({ ...tour, steps: tour.steps.filter((step) => !step.feature || isOffered(access, step.feature)) }))
    .filter((tour) => tour.steps.length > 0);
}

/** Whether this person has already closed this version of the tour. */
export const hasSeen = (tour, seen) => (seen?.[tour.key] || 0) >= tour.version;

/**
 * Pure helpers for Canvas Sponsor Grid and Sponsor Carousel event selection
 * and sponsor fetch resolution.
 *
 * Kept framework-free so both the Canvas inspector/renderer and unit tests
 * exercise the exact same selection, badge, and legacy-fallback rules.
 */

export function normalizeSponsorEventType(eventType) {
  if (eventType === 'simple' || eventType === 'complex') return eventType;
  return '';
}

export function isDraftEvent(event) {
  return event?.status === 'draft' || event?.event_state === 'draft';
}

export function buildSponsorEventBadges(event, eventType) {
  const badges = [];
  if (eventType === 'complex') badges.push('Complex');
  if (event?.is_private === true) badges.push('Private');
  if (isDraftEvent(event)) badges.push('Draft');
  return badges;
}

export function buildSponsorEventPickerOptions(simpleEvents, complexEvents) {
  const toOption = (event, eventType) => {
    const title = event?.title || event?.name || 'Untitled event';
    const badges = buildSponsorEventBadges(event, eventType);
    const label = badges.length > 0 ? `${title} (${badges.join(', ')})` : title;
    return {
      value: `${eventType}:${event.id}`,
      eventId: String(event.id),
      eventType,
      eventSlug: event?.slug ? String(event.slug) : '',
      title,
      badges,
      label,
    };
  };

  return [
    ...(Array.isArray(simpleEvents) ? simpleEvents : [])
      .filter((e) => e && e.id != null)
      .map((e) => toOption(e, 'simple')),
    ...(Array.isArray(complexEvents) ? complexEvents : [])
      .filter((e) => e && e.id != null)
      .map((e) => toOption(e, 'complex')),
  ];
}

export function findSponsorEventPickerOption(options, eventId, eventType) {
  const id = eventId ? String(eventId).trim() : '';
  if (!id || !Array.isArray(options) || options.length === 0) return null;

  const explicitType = normalizeSponsorEventType(eventType);
  if (explicitType) {
    return (
      options.find(
        (o) =>
          o.eventType === explicitType &&
          (o.eventId === id || (o.eventSlug && o.eventSlug === id)),
      ) || null
    );
  }

  // Legacy saved blocks stored only a slug or ID without an explicit eventType.
  return (
    options.find((o) => o.eventId === id) ||
    options.find((o) => o.eventSlug && o.eventSlug === id) ||
    null
  );
}

/**
 * When a block stores both `eventId` and an explicit `eventType`
 * ('simple' | 'complex'), sponsors can be fetched directly from
 * `/api/public/event-sponsors` without requiring the event to appear in
 * `/api/public/events` or `/api/public/complex-events`.
 */
export function resolveSponsorEventDirect(eventId, eventType) {
  const id = eventId ? String(eventId).trim() : '';
  const type = normalizeSponsorEventType(eventType);
  if (!id || !type) return null;
  return { id, eventType: type };
}

/**
 * Legacy fallback for older saved sponsor blocks that only stored a slug or ID
 * without an explicit `eventType`. Checks public simple events first, then
 * public complex events.
 */
export function resolveLegacySponsorEvent(eventValue, simpleEvents, complexEvents) {
  const value = eventValue ? String(eventValue).trim() : '';
  if (!value) return null;

  if (Array.isArray(simpleEvents)) {
    const simpleMatch = simpleEvents.find(
      (e) => e && (String(e.id) === value || (e.slug && String(e.slug) === value)),
    );
    if (simpleMatch && simpleMatch.id != null) {
      const eventType =
        simpleMatch.event_type === 'complex' || simpleMatch.is_complex
          ? 'complex'
          : 'simple';
      return { id: String(simpleMatch.id), eventType };
    }
  }

  if (Array.isArray(complexEvents)) {
    const complexMatch = complexEvents.find(
      (e) => e && (String(e.id) === value || (e.slug && String(e.slug) === value)),
    );
    if (complexMatch && complexMatch.id != null) {
      return { id: String(complexMatch.id), eventType: 'complex' };
    }
  }

  return null;
}

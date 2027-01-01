/**
 * Ask assistant behaviour for self-service workspaces: date-aware answers that
 * draw on news, articles, resources and events together. Established
 * workspaces (without the setup marker) keep the previous behaviour.
 */
import { validTimezone } from './libraryPlan.js';

export const SOURCE_FAMILIES = Object.freeze([
  Object.freeze({ key: 'news', types: Object.freeze(['news_post']) }),
  Object.freeze({ key: 'articles', types: Object.freeze(['blog_post']) }),
  Object.freeze({ key: 'resources', types: Object.freeze(['resource']) }),
  Object.freeze({ key: 'events', types: Object.freeze(['event', 'complex_event']) }),
]);
export const PER_FAMILY_CANDIDATES = 8;
const RESERVED_PER_FAMILY = 2;

const PAST_RE = /\b(past|previous|previously|last (week|month|year)|ago|earlier|was|were|did|ran|held|missed|recordings?)\b/i;
const AHEAD_RE = /\b(upcoming|coming|forthcoming|future|soon|next (week|month|few)|what'?s on|happening|latest|new|this (week|month)|events?|workshops?|webinars?|conferences?|training|learn(ing)?|attend|develop|get started|improve)\b/i;

/** Past events are left out when the question is about what is ahead. */
export const wantsUpcoming = (question) => !PAST_RE.test(question) && AHEAD_RE.test(question);

export async function loadDiscoveryProfile(db, tenantId) {
  try {
    const { data, error } = await db.from('tenant').select('settings, onboarding_data').eq('id', tenantId).single();
    if (error || !data) return { guided: false };
    return {
      guided: Boolean(data.onboarding_data?.getting_started?.enabled_at),
      timezone: validTimezone(data.settings?.timezone),
      settings: data.settings || {},
    };
  } catch {
    return { guided: false };
  }
}

/** The calendar day of `value` in the workspace's time zone, as YYYY-MM-DD. */
const dayIn = (value, timezone) => new Intl.DateTimeFormat('en-CA', {
  timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
}).format(value);

export const isEventChunk = (chunk) => chunk.content_type === 'event' || chunk.content_type === 'complex_event';

/** Events that started before today. An undated event is not called past. */
export function isPastEvent(chunk, { now = new Date(), timezone = 'Europe/London' } = {}) {
  if (!isEventChunk(chunk) || !chunk.start_date) return false;
  const start = new Date(chunk.start_date);
  return !Number.isNaN(start.getTime()) && dayIn(start, timezone) < dayIn(now, timezone);
}

export const todayIn = (now, timezone) => now.toLocaleDateString('en-GB', {
  timeZone: timezone, day: 'numeric', month: 'long', year: 'numeric',
});

const familyOf = (chunk) => SOURCE_FAMILIES.find((family) => family.types.includes(chunk.content_type))?.key;

/**
 * Puts the best two sources of each kind first, so one kind cannot fill the
 * context. The order is otherwise unchanged.
 */
export function balanceByFamily(ranked) {
  const taken = new Map();
  const first = [];
  const rest = [];
  for (const chunk of ranked) {
    const family = familyOf(chunk);
    const source = `${chunk.content_type}:${chunk.source_id}`;
    const seen = family && (taken.get(family) || taken.set(family, new Set()).get(family));
    if (seen && !seen.has(source) && seen.size < RESERVED_PER_FAMILY) {
      seen.add(source);
      first.push(chunk);
    } else rest.push(chunk);
  }
  return [...first, ...rest];
}

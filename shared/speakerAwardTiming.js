// One wire contract for the editor and all server consumers.
export const SPEAKER_AWARD_TIMING = {
  EVENT_START: 'event_start',
  ON_ASSIGNMENT: 'on_assignment',
  EVENT_END: 'event_end',
};

export function normalizeSpeakerAwardTiming(value) {
  if (['on_assignment', 'immediate', 'assignment', 'at_assignment'].includes(value)) return 'on_assignment';
  if (['event_end', 'end', 'at_end', 'on_end'].includes(value)) return 'event_end';
  return 'event_start';
}

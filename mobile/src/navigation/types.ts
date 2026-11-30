import type { EventType } from '@/types';

/** Event (and optional session) the staff member is checking in for. */
export interface CheckinContextParams {
  eventId: string;
  eventType: EventType;
  eventTitle: string;
  sessionId?: string;
  sessionTitle?: string;
}

export type RootStackParamList = {
  EventList: undefined;
  SessionSelect: {
    eventId: string;
    eventTitle: string;
  };
  /**
   * Print Station picker. `start` runs between event/session selection and the
   * scanner (skipped when the event has no badge printing); `change` is opened
   * from the scanner and returns to it.
   */
  StationSelect: CheckinContextParams & { mode: 'start' | 'change' };
  Scanner: CheckinContextParams;
};

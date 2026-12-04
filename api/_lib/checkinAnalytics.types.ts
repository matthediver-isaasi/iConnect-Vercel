/** JSON timestamps are ISO 8601 UTC strings, including PostgreSQL's +00:00 form. */
export interface CheckinAnalyticsResponse {
  data: {
    eventId: string;
    eventType: 'simple' | 'complex';
    generatedAt: string;
    countingPolicy: {
      unit: 'attendee_booking_checkins' | 'session_checkins';
      excludesUndone: true;
      leaderboardScope: 'event_lifetime';
      source: 'current_attendance_snapshot';
      uniquePeople: false;
    };
    coverage: {
      historicalComplete: false;
      historicalFrom: null;
      reasons: [
        'current_snapshot_only',
        'erased_checkins_not_recoverable',
        'historical_timestamp_and_attribution_coverage_unknown',
      ];
      currentCheckins: number;
      attributedCheckins: number;
      missingActorTotal: number;
      invalidActorTotal: number;
      unusableTimestampTotal: number;
      futureTimestampTotal: number;
    };
    leaderboard: {
      available: true;
      attributionComplete: boolean;
      entries: Array<{ scannerId: string; displayName: string; totalScanned: number }>;
      unattributedTotal: number;
    };
    activity: {
      available: boolean;
      unavailableReason: 'unusable_current_timestamps' | null;
      timezone: 'UTC';
      bucketSeconds: 60;
      from: string;
      to: string;
      buckets: Array<{ start: string; count: number | null }>;
      peakPerMinute: number | null;
    };
  };
}

export interface CheckinAnalyticsError {
  error: string;
  code?: 'INVALID_ANALYTICS_PARAMETERS' | 'EVENT_NOT_FOUND' | 'ANALYTICS_UNAVAILABLE';
}

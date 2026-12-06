/** Server contract only; not an implementation in the staff native app. */
export type ConferenceBadgeDiscovery = { delegateBadgePreviewV1?: boolean };
export type BadgeScope = { eventType: 'simple' | 'complex'; bookingId: string };
export type BadgeBinding = BadgeScope & { eventId: string };
export type BadgeState =
  | { status: 'not_configured'; code: 'BADGE_NOT_CONFIGURED' }
  | { status: 'disabled'; code: 'BADGE_DISABLED' }
  | { status: 'ambiguous'; code: 'BADGE_AMBIGUOUS' }
  | { status: 'preparation_required'; code: 'BADGE_PREPARATION_REQUIRED' }
  | { status: 'unsupported'; code: 'BADGE_QR_UNSUPPORTED' }
  | { status: 'unavailable'; code:
      'BADGE_RENDERER_UNAVAILABLE' | 'BADGE_TEMPLATE_INVALID'
      | 'BADGE_LIMIT_EXCEEDED' | 'BADGE_RENDER_TIMEOUT' };
export type BadgeStatus = BadgeState['status'];
export type BadgeStatusCode = BadgeState['code'];
export type BadgeReady = BadgeBinding & {
  delegateBadgePreviewV1: true;
  status: 'ready';
  template: { id: string; version: number };
  image: {
    mimeType: 'image/png'; base64: string;
    pixelWidth: number; pixelHeight: number;
    widthMm: number; heightMm: number; aspectRatio: number;
  };
  generatedAt: string;
  expiresAt: string;
  freshnessId: string;
};
export type BadgeResult = BadgeReady | (BadgeBinding & BadgeState & {
  delegateBadgePreviewV1: true;
});
export type BadgeErrorCode =
  | 'AUTHENTICATION_REQUIRED' | 'CONFERENCE_ACCESS_FORBIDDEN'
  | 'CONFERENCE_NOT_FOUND' | 'CONFERENCE_INVALID_REQUEST'
  | 'CONFERENCE_TICKET_INELIGIBLE' | 'CONFERENCE_UNAVAILABLE'
  | 'BADGE_PREVIEW_CHANGED' | 'BADGE_RENDERER_UNAVAILABLE';
/** 200 for ready/configuration/preparation states; 503 for unavailable.
 * Errors: 400/401/403/404/409/503. Every outcome private/no-store. */
export type BadgeEnvelope = { data: BadgeResult } | { error: string; code: BadgeErrorCode };

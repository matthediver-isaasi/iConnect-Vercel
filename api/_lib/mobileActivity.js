import { supabase } from './database.js';
import { getBearerToken, getSession } from './session.js';
import { isMissingColumnError } from './memberLoginEvidence.js';

export const MOBILE_ACTIVITY_THROTTLE_MS = 5 * 60 * 1000;
export const MOBILE_ACTIVITY_THROTTLE_SECONDS = Math.floor(MOBILE_ACTIVITY_THROTTLE_MS / 1000);

export function mobileActivityHeaders(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req?.headers?.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Origin, Authorization, Host');
}

export function isEligibleMobileActivityMemberSession(sessionData) {
  return Boolean(
    sessionData
    && sessionData.authMethod === 'bearer'
    && sessionData.userType === 'member'
    && sessionData.memberId
    && !sessionData.tenantUserId
    && !sessionData.isMasquerading
    && !sessionData.isPlatformImpersonation
    && !sessionData.masqueradeAdminSessionId
  );
}

/**
 * Record last_mobile_activity for a bearer-authenticated mobile member session
 * using server time and a server-side throttle window.
 *
 * - Cookie-only and unauthenticated requests are rejected with 401.
 * - Staff-only / non-member bearer sessions return a non-error 200 no-op.
 * - Client-supplied timestamps in the request body are ignored; server time is authoritative.
 */
export async function recordMobileActivity(req, {
  db = supabase,
  readSession = getSession,
  extractBearerToken = getBearerToken,
  now = () => new Date(),
  throttleMs = MOBILE_ACTIVITY_THROTTLE_MS,
} = {}) {
  const token = extractBearerToken(req);
  if (!token) {
    return {
      status: 401,
      body: {
        success: false,
        error: 'Bearer authentication required',
        code: 'BEARER_AUTH_REQUIRED',
      },
    };
  }

  // Strip any cookie header before calling getSession so a web cookie can never
  // authenticate or shadow the bearer token on this bearer-only endpoint.
  const bearerOnlyReq = {
    ...req,
    headers: {
      ...(req?.headers || {}),
      cookie: '',
    },
  };

  let session;
  try {
    session = await readSession(bearerOnlyReq);
  } catch (err) {
    if (err?.status === 503 || err?.code === 'SESSION_UNAVAILABLE') {
      return {
        status: 503,
        body: {
          success: false,
          error: 'Authentication service temporarily unavailable',
          code: 'SERVICE_UNAVAILABLE',
        },
      };
    }
    throw err;
  }

  if (!session?.data || session.data.authMethod !== 'bearer') {
    return {
      status: 401,
      body: {
        success: false,
        error: 'Invalid or expired bearer session',
        code: 'AUTHENTICATION_REQUIRED',
      },
    };
  }

  if (!isEligibleMobileActivityMemberSession(session.data)) {
    return {
      status: 200,
      body: {
        success: true,
        recorded: false,
        reason: 'non_member_session',
      },
    };
  }

  if (!db) {
    return {
      status: 503,
      body: {
        success: false,
        error: 'Database service temporarily unavailable',
        code: 'SERVICE_UNAVAILABLE',
      },
    };
  }

  const memberId = session.data.memberId;
  const throttleWindowSeconds = Math.floor(throttleMs / 1000);

  const { data: memberRow, error: readError } = await db
    .from('member')
    .select('id, last_mobile_activity')
    .eq('id', memberId)
    .maybeSingle();

  if (readError) {
    if (isMissingColumnError(readError, 'last_mobile_activity')) {
      return {
        status: 200,
        body: {
          success: true,
          recorded: false,
          reason: 'schema_not_ready',
        },
      };
    }
    console.error('[Mobile Activity] Failed to read member activity state');
    return {
      status: 503,
      body: {
        success: false,
        error: 'Unable to record mobile activity. Please retry.',
        code: 'MOBILE_ACTIVITY_UNAVAILABLE',
      },
    };
  }

  if (!memberRow) {
    return {
      status: 404,
      body: {
        success: false,
        error: 'Member not found',
        code: 'MEMBER_NOT_FOUND',
      },
    };
  }

  const currentNow = new Date(now());
  const nowMs = currentNow.getTime();
  if (memberRow.last_mobile_activity) {
    const previousMs = Date.parse(memberRow.last_mobile_activity);
    if (Number.isFinite(previousMs) && (nowMs - previousMs) < throttleMs) {
      return {
        status: 200,
        body: {
          success: true,
          recorded: false,
          throttled: true,
          lastMobileActivity: memberRow.last_mobile_activity,
          throttleWindowSeconds,
        },
      };
    }
  }

  const stampedAt = currentNow.toISOString();
  const { error: updateError } = await db
    .from('member')
    .update({ last_mobile_activity: stampedAt })
    .eq('id', memberId);

  if (updateError) {
    if (isMissingColumnError(updateError, 'last_mobile_activity')) {
      return {
        status: 200,
        body: {
          success: true,
          recorded: false,
          reason: 'schema_not_ready',
        },
      };
    }
    console.error('[Mobile Activity] Failed to update last_mobile_activity');
    return {
      status: 500,
      body: {
        success: false,
        error: 'Failed to record mobile activity',
        code: 'MOBILE_ACTIVITY_WRITE_FAILED',
      },
    };
  }

  return {
    status: 200,
    body: {
      success: true,
      recorded: true,
      throttled: false,
      lastMobileActivity: stampedAt,
      throttleWindowSeconds,
    },
  };
}

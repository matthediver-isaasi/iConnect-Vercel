import { parse, serialize } from 'cookie';
import crypto from 'crypto';
import cookieSignature from 'cookie-signature';
import { supabase } from './database.js';
import { evaluateMemberOrganisationLoginAccess } from './organisationLoginGate.js';
import { sessionUnavailable, boundedSessionLookup } from './sessionAvailability.js';
import { stampMemberLoginSession, stampMemberLoginTimestamp } from './memberLoginEvidence.js';

const SESSION_SECRET = process.env.SESSION_SECRET || 'iconnect-session-secret-change-in-production';

const SESSION_COOKIE_NAME = 'iconnect.sid';
const SESSION_MAX_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days in milliseconds

function generation(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/**
 * Load the durable member and tenant-gate fences that make revoked sessions
 * unusable even when best-effort deletion is interrupted. Legacy rows without
 * a fence remain valid only while the corresponding generation is zero.
 */
async function getMemberSessionAccessFence(sessionData) {
  return boundedSessionLookup(() => readMemberSessionAccessFence(sessionData), 5000, 'member_access_fence');
}

async function readMemberSessionAccessFence(sessionData) {
  const accessPromise = evaluateMemberOrganisationLoginAccess({
    supabase,
    memberId: sessionData?.memberId,
    tenantId: sessionData?.tenantId || null,
    checkMembershipCancellation: !sessionData?.userType || sessionData.userType === 'member',
  });

  // Load the member revocation fence in parallel with organisation/member
  // access checks so session verification does not stack an extra sequential
  // round-trip on every authenticated member request.
  const revocationPromise = (async () => {
    try {
      const { data: memberFence, error: memberError } = await supabase
        .from('member_login_session_revocation')
        .select('generation')
        .eq('member_id', sessionData.memberId)
        .maybeSingle();
      if (memberError) {
        console.error('[Session] Unable to load member session revocation fence:', memberError);
        throw sessionUnavailable(memberError);
      }
      return generation(memberFence?.generation);
    } catch (error) {
      console.error('[Session] Unable to load member session revocation fence:', error);
      throw sessionUnavailable(error);
    }
  })();
  // Prevent unhandled rejection if access settles or rejects first.
  revocationPromise.catch(() => {});

  const access = await accessPromise;
  if (access.blocked) return { allowed: false, access };

  const memberGeneration = await revocationPromise;
  const organizationGeneration = generation(access.organizationGeneration);
  return {
    allowed: true,
    access,
    memberGeneration,
    organizationGeneration,
    lifecycleGeneration: generation(access.lifecycleGeneration),
    gateGeneration: 0,
    tenantId: access.tenantId || sessionData?.tenantId || null,
  };
}

export function isMemberSessionFenceRevoked(sessionData, fence) {
  return generation(fence?.memberGeneration) > generation(sessionData?.memberLoginGeneration)
    || generation(fence?.organizationGeneration) > generation(sessionData?.organizationLoginGeneration)
    || generation(fence?.lifecycleGeneration) > generation(sessionData?.memberLifecycleGeneration);
}

async function applyMemberSessionAccessFence(sessionData) {
  if (!sessionData?.memberId) return { allowed: true, sessionData };
  const fence = await getMemberSessionAccessFence(sessionData);
  if (!fence.allowed) return fence;
  return {
    ...fence,
    allowed: true,
    sessionData: {
      ...sessionData,
      // Persist provenance with the actual session rather than trusting client
      // state. These values are compared on every request.
      memberLoginGeneration: fence.memberGeneration,
      memberLifecycleGeneration: fence.lifecycleGeneration,
      organizationLoginGeneration: fence.organizationGeneration,
      organisationLoginGateGeneration: fence.gateGeneration,
      memberLoginAccessTenantId: fence.tenantId,
    },
  };
}

function generateSessionId() {
  return crypto.randomBytes(32).toString('hex');
}

function signSessionId(sessionId) {
  return 's:' + cookieSignature.sign(sessionId, SESSION_SECRET);
}

function unsignSessionId(signedValue) {
  if (!signedValue) return null;
  
  // Handle signed format: s:sessionId.signature
  if (signedValue.startsWith('s:')) {
    const val = signedValue.slice(2); // Remove 's:' prefix
    const unsigned = cookieSignature.unsign(val, SESSION_SECRET);
    return unsigned || null;
  }
  
  // Fallback for unsigned (shouldn't happen in production)
  return signedValue;
}

/**
 * Extract a bearer token from the Authorization header.
 * Native/mobile clients (which have no browser cookie jar) authenticate by
 * sending `Authorization: Bearer <token>` instead of the iconnect.sid cookie.
 * Returns null when no usable bearer token is present.
 */
export function getBearerToken(req) {
  const header = req?.headers?.authorization || req?.headers?.Authorization || '';
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token || null;
  }
  return null;
}

export function isolateMasqueradeSession(data) {
  if (!data?.isMasquerading) return data;
  const memberOnly = { ...data, userType: 'member' };
  // Older sessions may already have been promoted. Strip effective team
  // authority on every read, retaining only the separately named return data.
  for (const key of ['tenantUserId', 'tenantUserEmail', 'preservedTenantUserId',
    'preservedTenantUserEmail', 'preservedIdentityId', 'preservedTenantId',
    'promotedFromMember', 'originalUserType']) delete memberOnly[key];
  return memberOnly;
}

/**
 * Every valid session id among the session cookies. A browser can hold two: a
 * host-only one left on a single address beside the `.iconn.app` one. It sends
 * both, oldest first, so reading only the first lets a dead cookie hide a live one.
 */
export function getCookieSessionIds(req) {
  const values = String(req?.headers?.cookie || '').split(';')
    .map((part) => parse(part)[SESSION_COOKIE_NAME])
    .filter(Boolean);
  return [...new Set(values.map(unsignSessionId).filter(Boolean))];
}

export async function getSession(req) {
  return boundedSessionLookup(() => readSession(req), 5000, 'session_lookup');
}

async function readSession(req) {
  if (!supabase) {
    console.log('[Session] getSession: No supabase client');
    throw sessionUnavailable();
  }
  
  const hasCookie = Boolean(parse(req.headers.cookie || '')[SESSION_COOKIE_NAME]);
  
  // The web cookie path is the unchanged default and is resolved first. Only
  // when no cookie session id can be derived do we fall back to an opaque
  // bearer token. This keeps behaviour byte-for-byte identical for any request
  // that does not carry a bearer token.
  let sessionIds = [];
  let viaBearer = false;
  
  if (hasCookie) {
    sessionIds = getCookieSessionIds(req);
    if (!sessionIds.length) {
      console.log('[Session] Invalid session signature');
      return null;
    }
  } else {
    const bearer = getBearerToken(req);
    if (bearer) {
      sessionIds = [bearer];
      viaBearer = true;
    }
  }
  
  if (!sessionIds.length) {
    console.log('[Session] getSession: No session cookie or bearer token found');
    return null;
  }
  
  console.log('[Session] getSession: Looking up session', viaBearer ? '(bearer)' : '(cookie)');
  
  try {
    let sessionId = null;
    let data = null;
    for (const candidate of sessionIds) {
      const { data: row, error } = await supabase
        .from('session')
        .select('sess, expire')
        .eq('sid', candidate)
        .maybeSingle();
      
      if (error) {
        console.log('[Session] getSession: Database error:', error.message);
        throw sessionUnavailable(error);
      }
      if (!row) continue;
      
      // Check if session expired
      if (new Date(row.expire) < new Date()) {
        console.log('[Session] getSession: Session expired');
        await supabase.from('session').delete().eq('sid', candidate);
        continue;
      }
      sessionId = candidate;
      data = row;
      break;
    }
    
    if (!data) {
      console.log('[Session] getSession: Session not found in database');
      return null;
    }
    
    const sessData = isolateMasqueradeSession(typeof data.sess === 'string' ? JSON.parse(data.sess) : data.sess);
    
    // A bearer token must resolve to a session that was issued as a bearer
    // session. This keeps the two auth methods cleanly separated so a web
    // cookie's underlying session id can never be replayed as a bearer token.
    if (viaBearer && sessData?.authMethod !== 'bearer') {
      console.log('[Session] Bearer token did not resolve to a bearer session, rejecting');
      return null;
    }

    // A session that carries member provenance is a member-derived session,
    // even if it was later promoted to tenant_user access. Validate the
    // current member/org state on every authenticated request so a block,
    // gate change, or reassignment cannot wait for background cleanup.
    if (sessData?.memberId) {
      const fence = await getMemberSessionAccessFence(sessData);
      if (!fence.allowed || isMemberSessionFenceRevoked(sessData, fence)) {
        console.log('[Session] Member organisation access blocked or revoked, rejecting session:', sessData.memberId, fence.access?.causes);
        await supabase.from('session').delete().eq('sid', sessionId);
        return null;
      }
    }
    
    console.log('[Session] getSession: Session found, userType:', sessData?.userType);
    
    return {
      id: sessionId,
      data: sessData
    };
  } catch (err) {
    console.error('[Session] getSession error:', err);
    throw sessionUnavailable(err);
  }
}

// Production cookie domain for cross-subdomain session sharing
const PRODUCTION_COOKIE_DOMAIN = '.iconn.app';

export async function createSession(res, sessionData, options = {}) {
  if (!supabase) return null;

  const fenced = await applyMemberSessionAccessFence(sessionData);
  if (!fenced.allowed) {
    console.log('[Session] Refusing member-derived session issuance:', sessionData?.memberId, fenced.access?.causes);
    return null;
  }
  // A replacement/refresh must not inherit an earlier genuine-login marker.
  const { memberLoginEvidence: discardedLoginEvidence, ...fencedSessionData } = fenced.sessionData;
  
  const sessionId = generateSessionId();
  const expire = new Date(Date.now() + SESSION_MAX_AGE);
  const { cookieDomain, replaceSessionId, req } = options;
  
  // Use host-based detection for cookie domain
  // Only use .iconn.app domain when actually on iconn.app (not Vercel preview URLs)
  const host = req?.headers?.host || '';
  const isOnIconnDomain = host.endsWith('.iconn.app') || host === 'iconn.app';
  const effectiveDomain = cookieDomain || (isOnIconnDomain ? PRODUCTION_COOKIE_DOMAIN : undefined);
  
  // Build session object in Express/connect-pg-simple compatible format
  // Spread sessionData to support both member and tenant_user sessions
  const sessObject = {
    cookie: {
      originalMaxAge: SESSION_MAX_AGE,
      expires: expire.toISOString(),
      secure: true,
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      domain: effectiveDomain
    },
    ...fencedSessionData
  };
  
  try {
    const { error: insertError } = await supabase.from('session').insert({
      sid: sessionId,
      sess: sessObject,
      expire: expire.toISOString()
    });
    
    if (insertError) {
      console.error('[Session] createSession: Database insert failed:', insertError.message);
      return null;
    }

    // Close the check/insert race with a second current-state check. Deleting
    // this freshly issued row makes a concurrent organisation block durable;
    // a later unblock can never resurrect it.
    if (fencedSessionData?.memberId) {
      const currentFence = await getMemberSessionAccessFence(fencedSessionData);
      if (!currentFence.allowed || isMemberSessionFenceRevoked(fencedSessionData, currentFence)) {
        await supabase.from('session').delete().eq('sid', sessionId);
        return null;
      }
    }
    
    if (options.loginEvidenceSource) {
      if (!await stampMemberLoginSession(supabase, {
        sessionId, sessionData: sessObject, source: options.loginEvidenceSource,
      })) {
        await supabase.from('session').delete().eq('sid', sessionId);
        return null;
      }
      await stampMemberLoginTimestamp(supabase, {
        sessionData: sessObject, source: options.loginEvidenceSource,
      });
    }

    // Do not destroy a usable masquerade/login session before its replacement
    // exists and passes the access fence. A failed return must remain retryable.
    if (replaceSessionId) {
      const { error: replaceError } = await supabase.from('session').delete().eq('sid', replaceSessionId);
      if (replaceError) {
        await supabase.from('session').delete().eq('sid', sessionId);
        throw replaceError;
      }
    }
    console.log('[Session] createSession: Session inserted into database');
    
    // Sign the cookie value like Express does
    const signedId = signSessionId(sessionId);
    const cookieOptions = {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_MAX_AGE / 1000 // maxAge in seconds for cookie
    };
    
    // Critical: Set domain for cross-subdomain cookie sharing in production
    if (effectiveDomain) {
      cookieOptions.domain = effectiveDomain;
    }
    
    const cookie = serialize(SESSION_COOKIE_NAME, signedId, cookieOptions);
    
    console.log('[Session] Created session with domain:', effectiveDomain || 'default');
    res.setHeader('Set-Cookie', cookie);
    
    return { id: sessionId, data: fencedSessionData };
  } catch (err) {
    console.error('Error creating session:', err);
    return null;
  }
}

// Bearer tokens for native/mobile clients reuse the same TTL as web sessions.
const BEARER_TOKEN_MAX_AGE = SESSION_MAX_AGE; // 7 days in milliseconds

/**
 * Issue an opaque bearer token for a native/mobile client.
 *
 * This reuses the existing `session` table (no schema change): the token IS the
 * session row's `sid`, generated unsigned so the client can send it verbatim in
 * `Authorization: Bearer <token>`. The row is tagged `authMethod: 'bearer'` so
 * getSession only accepts it on the bearer path. No cookie is set — mobile
 * clients store the returned token themselves.
 *
 * @param {object} sessionData - same session shape used by createSession
 *   (e.g. { userType, tenantId, tenantUserId/identityId } or member fields).
 * @param {object} [options]
 * @param {number} [options.maxAge] - token lifetime in ms (defaults to 7 days).
 * @returns {Promise<{ token: string, expiresAt: string } | null>}
 */
export async function createBearerSession(sessionData, options = {}) {
  if (!supabase) return null;

  const fenced = await applyMemberSessionAccessFence(sessionData);
  if (!fenced.allowed) return null;
  const { memberLoginEvidence: discardedLoginEvidence, ...fencedSessionData } = fenced.sessionData;

  const token = crypto.randomBytes(48).toString('hex');
  const maxAge = options.maxAge || BEARER_TOKEN_MAX_AGE;
  const expire = new Date(Date.now() + maxAge);

  const sessObject = {
    cookie: {
      originalMaxAge: maxAge,
      expires: expire.toISOString(),
      secure: true,
      httpOnly: true,
      path: '/',
      sameSite: 'lax'
    },
    ...fencedSessionData,
    authMethod: 'bearer'
  };

  try {
    const { error: insertError } = await supabase.from('session').insert({
      sid: token,
      sess: sessObject,
      expire: expire.toISOString()
    });

    if (insertError) {
      console.error('[Session] createBearerSession: Database insert failed:', insertError.message);
      return null;
    }

    if (fencedSessionData?.memberId) {
      const currentFence = await getMemberSessionAccessFence(fencedSessionData);
      if (!currentFence.allowed || isMemberSessionFenceRevoked(fencedSessionData, currentFence)) {
        await supabase.from('session').delete().eq('sid', token);
        return null;
      }
    }

    if (options.loginEvidenceSource) {
      if (!await stampMemberLoginSession(supabase, {
        sessionId: token, sessionData: sessObject, source: options.loginEvidenceSource,
      })) {
        await supabase.from('session').delete().eq('sid', token);
        return null;
      }
      await stampMemberLoginTimestamp(supabase, {
        sessionData: sessObject, source: options.loginEvidenceSource,
      });
    }

    console.log('[Session] createBearerSession: Bearer session issued; userType:', fencedSessionData?.userType);
    return { token, expiresAt: expire.toISOString() };
  } catch (err) {
    console.error('[Session] createBearerSession error:', err);
    return null;
  }
}

/**
 * Revoke (delete) the bearer-token session referenced by the request's
 * Authorization header. Safe to call when no token is present (returns false).
 * Only deletes rows that were actually issued as bearer sessions, so a stray
 * Authorization header can never delete a web cookie session.
 * @returns {Promise<boolean>} true when a bearer session row was deleted.
 */
export async function revokeBearerSession(req) {
  if (!supabase) return false;

  const token = getBearerToken(req);
  if (!token) return false;

  try {
    const { data: row } = await supabase
      .from('session')
      .select('sess')
      .eq('sid', token)
      .single();

    if (!row) return false;

    const sessData = typeof row.sess === 'string' ? JSON.parse(row.sess) : row.sess;
    if (sessData?.authMethod !== 'bearer') {
      console.log('[Session] revokeBearerSession: token is not a bearer session, ignoring');
      return false;
    }

    await supabase.from('session').delete().eq('sid', token);
    console.log('[Session] revokeBearerSession: Bearer session revoked');
    return true;
  } catch (err) {
    console.error('[Session] revokeBearerSession error:', err);
    return false;
  }
}

export async function updateSession(sessionId, sessionData) {
  if (!supabase || !sessionId) {
    console.log('[Session] updateSession: Missing supabase or sessionId');
    return false;
  }

  console.log('[Session] updateSession called:', {
    hasSession: Boolean(sessionId),
    userType: sessionData?.userType,
    memberId: sessionData?.memberId,
    preservedTenantUserId: sessionData?.preservedTenantUserId,
    preservedIdentityId: sessionData?.preservedIdentityId
  });
  
  try {
    const expire = new Date(Date.now() + SESSION_MAX_AGE);
    
    // Get existing session to preserve cookie metadata
    const { data: existing, error: fetchError } = await supabase
      .from('session')
      .select('sess')
      .eq('sid', sessionId)
      .single();
    
    if (fetchError) {
      console.error('[Session] updateSession: Failed to fetch existing session:', fetchError.message);
      return false;
    }
    
    const existingSess = existing?.sess ? 
      (typeof existing.sess === 'string' ? JSON.parse(existing.sess) : existing.sess) : 
      {};

    // Never restamp an existing member-derived lineage before checking its
    // persisted generations. A block followed by restore must not let an
    // in-memory promotion/update turn an old revoked row into a fresh session.
    if (existingSess?.memberId) {
      const existingFence = await getMemberSessionAccessFence(existingSess);
      if (!existingFence.allowed || isMemberSessionFenceRevoked(existingSess, existingFence)) {
        await supabase.from('session').delete().eq('sid', sessionId);
        return false;
      }
      // Preserve original member provenance even when an update promotes it
      // to tenant_user or otherwise omits member fields.
      sessionData = {
        ...sessionData,
        memberId: existingSess.memberId,
        memberLoginGeneration: existingSess.memberLoginGeneration,
        memberLifecycleGeneration: existingSess.memberLifecycleGeneration,
        organizationLoginGeneration: existingSess.organizationLoginGeneration,
        memberLoginAccessTenantId: existingSess.memberLoginAccessTenantId,
      };
    }

    const fenced = await applyMemberSessionAccessFence(sessionData);
    if (!fenced.allowed) {
      await supabase.from('session').delete().eq('sid', sessionId);
      return false;
    }
    const fencedSessionData = fenced.sessionData;
    
    const sessObject = {
      cookie: existingSess.cookie || {
        originalMaxAge: SESSION_MAX_AGE,
        expires: expire.toISOString(),
        secure: process.env.NODE_ENV === 'production',
        httpOnly: true,
        path: '/',
        sameSite: 'lax'
      },
      ...fencedSessionData
    };
    
    // Update cookie expiry
    // Login evidence belongs to the original successful issuance, never to a
    // refresh or promotion. Do not accept a replacement marker from callers.
    delete sessObject.memberLoginEvidence;
    if (existingSess.memberLoginEvidence) sessObject.memberLoginEvidence = existingSess.memberLoginEvidence;
    sessObject.cookie.expires = expire.toISOString();
    
    console.log('[Session] updateSession: Writing to DB:', {
      hasSession: Boolean(sessionId),
      newUserType: sessObject.userType,
      newMemberId: sessObject.memberId,
      newPreservedTenantUserId: sessObject.preservedTenantUserId
    });
    
    const { error: updateError, count } = await supabase
      .from('session')
      .update({
        sess: sessObject,
        expire: expire.toISOString()
      })
      .eq('sid', sessionId);
    
    if (updateError) {
      console.error('[Session] updateSession: DB update failed:', updateError.message);
      return false;
    }
    
    // Verify the update by reading back
    const { data: verification, error: verifyError } = await supabase
      .from('session')
      .select('sess')
      .eq('sid', sessionId)
      .single();
    
    if (verifyError) {
      console.error('[Session] updateSession: Verification read failed:', verifyError.message);
      return false;
    }
    
    const verifiedSess = verification?.sess ? 
      (typeof verification.sess === 'string' ? JSON.parse(verification.sess) : verification.sess) : 
      null;
    
    // Check if critical fields were persisted
    const userTypePersisted = verifiedSess?.userType === fencedSessionData?.userType;
    const preservedIdPersisted = !fencedSessionData?.preservedTenantUserId ||
      verifiedSess?.preservedTenantUserId === fencedSessionData?.preservedTenantUserId;
    const updateSuccessful = userTypePersisted && preservedIdPersisted;
    
    console.log('[Session] updateSession: Verification read:', {
      hasSession: Boolean(sessionId),
      verifiedUserType: verifiedSess?.userType,
      expectedUserType: fencedSessionData?.userType,
      verifiedPreservedTenantUserId: verifiedSess?.preservedTenantUserId,
      expectedPreservedTenantUserId: fencedSessionData?.preservedTenantUserId,
      updateSuccessful
    });
    
    if (!updateSuccessful) {
      console.error('[Session] updateSession: VERIFICATION FAILED - session did not persist correctly');
      return false;
    }

    if (fencedSessionData?.memberId) {
      const currentFence = await getMemberSessionAccessFence(fencedSessionData);
      if (!currentFence.allowed || isMemberSessionFenceRevoked(fencedSessionData, currentFence)) {
        await supabase.from('session').delete().eq('sid', sessionId);
        return false;
      }
    }
    
    return true;
  } catch (err) {
    console.error('[Session] updateSession: Exception:', err);
    return false;
  }
}

export async function destroySession(req, res, options = {}) {
  if (!supabase) return;
  
  // All of them, or signing out could leave another one signed in.
  for (const sessionId of getCookieSessionIds(req)) {
    try {
      await supabase.from('session').delete().eq('sid', sessionId);
    } catch (err) {
      console.error('Error destroying session:', err);
    }
  }
  
  // Clear the cookie - must use same domain as was used to set it for cross-subdomain cookies
  // Use host-based detection for cookie domain
  const { cookieDomain } = options;
  const host = req?.headers?.host || '';
  const isOnIconnDomain = host.endsWith('.iconn.app') || host === 'iconn.app';
  const domain = cookieDomain || (isOnIconnDomain ? PRODUCTION_COOKIE_DOMAIN : undefined);
  
  const cookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0
  };
  
  if (domain) {
    cookieOptions.domain = domain;
  }
  
  const cookie = serialize(SESSION_COOKIE_NAME, '', cookieOptions);
  
  // Also clear any host-only cookie, which the domain one does not replace.
  const { domain: _domain, ...hostOnly } = cookieOptions;
  res.setHeader('Set-Cookie', domain ? [cookie, serialize(SESSION_COOKIE_NAME, '', hostOnly)] : cookie);
}

/**
 * Try to promote a member session to tenant_user access.
 * This is called when a user logged in via portal SSO tries to access the admin dashboard.
 * If the user's identity has owner/admin membership for the tenant, we grant access.
 * 
 * @param {object} session - The current session object with id and data
 * @param {object} req - The request object (for hostname-based tenant resolution)
 * @returns {Promise<object|null>} - The tenant_user object if promotion succeeds, null otherwise
 */
async function tryPromoteMemberToTenantUser(session, req) {
  if (session?.data?.isMasquerading) return null;
  if (!supabase || !session?.data?.identityId) {
    return null;
  }
  
  const identityId = session.data.identityId;
  
  // Get the tenant context - try multiple sources in order of priority
  let targetTenantId = session.data.tenantId;
  
  // If no tenantId in session, try to get it from the request hostname
  if (!targetTenantId && req) {
    try {
      const { resolveTenantFromRequest } = await import('./tenantResolver.js');
      const tenantFromHost = await resolveTenantFromRequest(req);
      if (tenantFromHost) {
        targetTenantId = tenantFromHost.id;
      }
    } catch (err) {
      // A failed tenant lookup is not evidence that no tenant was requested.
      throw sessionUnavailable(err);
    }
  }
  
  // If still no tenantId, try to get it from the member's organization
  if (!targetTenantId && session.data.memberId) {
    const { data: member, error: memberError } = await supabase
      .from('member')
      .select('organization:organization_id(tenant_id)')
      .eq('id', session.data.memberId)
      .maybeSingle();
    if (memberError) throw sessionUnavailable(memberError);
    
    targetTenantId = member?.organization?.tenant_id;
  }
  
  if (!targetTenantId) {
    console.log('[Session] Cannot promote member session - no tenant context');
    return null;
  }
  
  try {
    // Primary approach: Look up tenant_user directly by identity_id and tenant_id
    // This is the most reliable method as it doesn't depend on tenant_membership schema
    let tenantUser = null;
    
    const { data: directTenantUser, error: directError } = await supabase
      .from('tenant_user')
      .select('*, tenant:tenant_id(*)')
      .eq('identity_id', identityId)
      .eq('tenant_id', targetTenantId)
      .maybeSingle();
    if (directError) throw sessionUnavailable(directError);
    
    if (directTenantUser) {
      // A team revocation suspends the shared membership before it disables
      // legacy tenant_user rows. Do not promote through that transient legacy
      // entitlement, even if the legacy write fails.
      const { data: suspended, error: suspendError } = await supabase
        .from('tenant_membership')
        .select('id')
        .eq('identity_id', identityId)
        .eq('tenant_id', targetTenantId)
        .eq('status', 'inactive')
        .limit(1);
      if (suspendError) throw sessionUnavailable(suspendError);
      if (suspended?.length) return null;
      tenantUser = directTenantUser;
      console.log('[Session] Found tenant_user via identity_id lookup:', tenantUser.id);
    }
    
    // Unified accounts do not need a legacy tenant_user row. Memberships link
    // to tenant_identity, NOT tenant_user_id. Resolve authority within this
    // tenant and build the same compatibility object as readSessionTenantUser.
    if (!tenantUser) {
      const { data: memberships, error: membershipError } = await supabase
        .from('tenant_membership')
        .select('*, tenant:tenant_id(*)')
        .eq('identity_id', identityId)
        .eq('tenant_id', targetTenantId);
      if (membershipError) throw sessionUnavailable(membershipError);
      if (memberships?.some(m => m.status === 'inactive')) return null;
      const membership = memberships?.find(m => m.status === 'active'
        && (m.role === 'owner' || m.role === 'admin' || m.membership_type === 'owner'));
      if (!membership) return null;
      const { data: identity, error: identityError } = await supabase
        .from('tenant_identity')
        .select('id,email,first_name,last_name')
        .eq('id', identityId)
        .maybeSingle();
      if (identityError) throw sessionUnavailable(identityError);
      if (!identity) return null;
      tenantUser = {
        ...identity,
        tenant_id: targetTenantId,
        role: membership.role || 'owner',
        status: 'active',
        tenant: membership.tenant,
        _isUnifiedIdentity: true,
      };
    }
    
    if (!tenantUser) {
      console.log('[Session] No tenant_user record found for identity promotion');
      return null;
    }
    
    if (tenantUser.status !== 'active') {
      console.log('[Session] Tenant user inactive, cannot promote:', tenantUser.id);
      return null;
    }

    // Resolve all required reads before persisting promotion. A backend outage
    // must not leave an elevated session behind on a failed request.
    if (!tenantUser.tenant) {
      const { data: tenant, error: tenantError } = await supabase
        .from('tenant')
        .select('*')
        .eq('id', targetTenantId)
        .maybeSingle();
      if (tenantError) throw sessionUnavailable(tenantError);
      if (!tenant) return null;
      tenantUser.tenant = tenant;
    }
    
    // Upgrade the session to full tenant_user access
    // Change userType so all downstream admin guards pass
    const upgradedSessionData = {
      ...session.data,
      userType: 'tenant_user', // Critical: change userType so subsequent API calls pass
      tenantUserId: tenantUser.id,
      tenantId: targetTenantId,
      // Preserve original member info for potential back-navigation
      originalUserType: session.data.userType,
      promotedFromMember: true
    };
    
    const promotionUpdated = await updateSession(session.id, upgradedSessionData);
    if (!promotionUpdated) {
      // Do not grant this request an in-memory elevation when the durable
      // member-provenance fence refused or lost the session update.
      return null;
    }
    
    console.log('[Session] Successfully promoted member session to include tenant_user access:', {
      identityId,
      tenantUserId: tenantUser.id,
      tenantId: targetTenantId
    });
    
    // Attach session metadata
    tenantUser._sessionTenantId = targetTenantId;
    tenantUser._sessionIdentityId = identityId;
    
    return tenantUser;
  } catch (err) {
    console.error('[Session] Error promoting member session:', err);
    throw sessionUnavailable(err);
  }
}

const SESSION_NOT_PROVIDED = Symbol('session-not-provided');

export async function getSessionMember(req, existingSession = SESSION_NOT_PROVIDED) {
  return boundedSessionLookup(() => readSessionMember(req, existingSession), 5000, 'member_lookup');
}

async function readSessionMember(req, existingSession) {
  // Callers that already authenticated the request can pass that exact
  // session through. This avoids repeating the session row and revocation
  // fence reads while preserving the historical one-argument API.
  const session = existingSession === SESSION_NOT_PROVIDED
    ? await getSession(req)
    : existingSession;
  
  console.log('[Session] getSessionMember called, session data:', JSON.stringify({
    hasSession: !!session,
    hasSessionId: Boolean(session?.id),
    userType: session?.data?.userType,
    memberId: session?.data?.memberId,
    preservedTenantUserId: session?.data?.preservedTenantUserId,
    preservedIdentityId: session?.data?.preservedIdentityId
  }));
  
  if (!session?.data?.memberId) {
    return null;
  }
  
  if (!supabase) throw sessionUnavailable();
  
  try {
    const { data: member, error } = await supabase
      .from('member')
      .select('*, organization:organization_id(tenant_id)')
      .eq('id', session.data.memberId)
      .maybeSingle();
    
    // If member doesn't exist at all (hard deleted), clean up the stale session
    if (error) throw sessionUnavailable(error);
    if (!member) {
      console.log('[Session] Member not found in database, cleaning up stale session:', session.data.memberId);
      await supabase.from('session').delete().eq('sid', session.id);
      return null;
    }
    
    // Security check: Reject authentication for disabled or deleted members
    // This ensures immediate logout when admin disables login or deletes member
    if (member.login_enabled === false) {
      console.log('[Session] Member login disabled, rejecting session:', member.id);
      // Delete the session to force logout
      await supabase.from('session').delete().eq('sid', session.id);
      return null;
    }

    // Membership pause (Task #3586): paused members lose access immediately,
    // mirroring the login-disabled enforcement. login_enabled itself is not
    // rewritten, so resume never overrides a separate manual disable.
    if (member.membership_paused === true
      || (member.membership_cancelled === true && (!session.data.userType || session.data.userType === 'member'))) {
      console.log('[Session] Member membership access restricted, rejecting session:', member.id);
      await supabase.from('session').delete().eq('sid', session.id);
      return null;
    }
    
    // Check if member is deleted (anonymized email pattern)
    if (member.email?.startsWith('deleted_') && member.email?.endsWith('@deleted.local')) {
      console.log('[Session] Member is deleted, rejecting session:', member.id);
      await supabase.from('session').delete().eq('sid', session.id);
      return null;
    }
    
    // Attach preserved admin context if present (for hasTenantUserLink detection)
    if (session.data.preservedTenantUserId) {
      member._sessionPreservedTenantUserId = session.data.preservedTenantUserId;
      console.log('[Session] Attaching preserved admin context to member:', {
        memberId: member.id,
        preservedTenantUserId: session.data.preservedTenantUserId
      });
    }
    if (session.data.preservedIdentityId) {
      member._sessionPreservedIdentityId = session.data.preservedIdentityId;
      console.log('[Session] Attaching preserved identity to member:', {
        memberId: member.id,
        preservedIdentityId: session.data.preservedIdentityId
      });
    }
    
    return member;
  } catch (err) {
    console.error('Error getting session member:', err);
    throw sessionUnavailable(err);
  }
}

export async function getSessionTenantUser(req, existingSession = SESSION_NOT_PROVIDED) {
  return boundedSessionLookup(() => readSessionTenantUser(req, existingSession), 5000, 'team_lookup');
}

async function readSessionTenantUser(req, existingSession) {
  const session = existingSession === SESSION_NOT_PROVIDED
    ? await getSession(req)
    : existingSession;
  // Includes previously promoted masquerade sessions: never expose team
  // authority until the explicit end-masquerade operation creates a new session.
  if (session?.data?.isMasquerading) return null;
  
  console.log('[Session] getSessionTenantUser called, session data:', JSON.stringify({
    hasSession: !!session,
    hasSessionId: Boolean(session?.id),
    userType: session?.data?.userType,
    tenantUserId: session?.data?.tenantUserId,
    preservedTenantUserId: session?.data?.preservedTenantUserId,
    memberId: session?.data?.memberId,
    identityId: session?.data?.identityId,
    tenantId: session?.data?.tenantId
  }));
  
  // Standard tenant_user session check
  // Also handle legacy sessions where userType may be undefined but tenantUserId exists
  const isTenantUserSession = session?.data?.tenantUserId && 
    (session.data.userType === 'tenant_user' || session.data.userType === undefined);
  
  if (isTenantUserSession) {
    console.log('[Session] Found tenant_user session, continuing with normal handling');
    // Continue with normal tenant_user session handling below
  } else if (session?.data?.preservedTenantUserId && session.data.userType === 'member') {
    // Session has preserved admin context from portal SSO - restore it
    console.log('[Session] Found member session with preserved admin context, restoring tenant_user access');
    
    const restoredSessionData = {
      ...session.data,
      tenantUserId: session.data.preservedTenantUserId,
      tenantUserEmail: session.data.preservedTenantUserEmail,
      identityId: session.data.preservedIdentityId,
      tenantId: session.data.preservedTenantId,
      userType: 'tenant_user',
      // Keep member context for potential return to portal
      preservedMemberId: session.data.memberId,
      preservedMemberEmail: session.data.memberEmail,
      preservedMemberType: 'member'
      // NOTE: Keep preservedTenantUserId, preservedIdentityId etc. intact
      // so user can switch between admin and portal without losing context
    };
    
    const restorationUpdated = await updateSession(session.id, restoredSessionData);
    if (!restorationUpdated) {
      // A blocked/revoked member-derived session must not regain admin access
      // from its preserved context just because persistence failed.
      return null;
    }
    console.log('[Session] Restored admin context from preserved session');
    
    // Now continue with normal tenant_user handling using the restored tenantUserId
    session.data = restoredSessionData;
  } else if (session?.data?.identityId && (session.data.userType === 'member' || session.data.userType === undefined)) {
    console.log('[Session] Found member session with identityId, attempting promotion');
    // Member session - check if this identity is also a tenant owner
    // and can be promoted to tenant_user access
    const promotedUser = await tryPromoteMemberToTenantUser(session, req);
    if (promotedUser) {
      console.log('[Session] Member session promoted successfully');
      return promotedUser;
    }
    console.log('[Session] Member session promotion failed');
    return null;
  } else if (session?.data?.memberId && session.data.userType === undefined) {
    // Legacy member session without proper userType - not a tenant_user session
    // Let getTenantContext fall through to getSessionMember instead
    console.log('[Session] Legacy member session detected (userType undefined, memberId present), deferring to member session handling');
    return null;
  } else {
    console.log('[Session] No valid session for tenant_user access, userType:', session?.data?.userType);
    return null;
  }
  
  // SECURITY: Reject sessions without tenantId to prevent tenant isolation bypass
  // This ensures pre-patch sessions that lack tenantId cannot access APIs.
  // Reject THIS request but do NOT delete the session row — destroying the
  // session here turns a recoverable validation miss into a poisoned cookie
  // that 401s ("cannot coerce") every subsequent request until cookies clear.
  if (!session.data.tenantId) {
    console.warn('[Session] SECURITY: Tenant user session missing tenantId, rejecting request without deleting session:', session.data.tenantUserId);
    return null;
  }
  
  if (!supabase) throw sessionUnavailable();
  
  try {
    // First, try unified identity system (tenant_identity + tenant_membership)
    // Check if the tenantUserId is an identity ID by looking it up in tenant_identity
    if (session.data.identityId || session.data.membershipId) {
      const identityId = session.data.identityId || session.data.tenantUserId;
      
      const { data: identity, error: identityError } = await supabase
        .from('tenant_identity')
        .select('*')
        .eq('id', identityId)
        .maybeSingle();
      if (identityError) throw sessionUnavailable(identityError);
      
      if (identity) {
        // Found in unified identity system - verify membership.
        //
        // Robustness notes (this path runs on EVERY /api/admin/* request):
        //  - Admin access is conveyed via membership.role ('owner'/'admin'),
        //    not via membership_type. Most admin rows are stored as
        //    membership_type='member' with role='owner', so filtering on
        //    membership_type='owner' alone would 401 every legitimate admin.
        //  - We fetch the FULL set of active memberships (no .single()/
        //    .maybeSingle()) because those throw/error when duplicate rows
        //    exist for the same identity+tenant, which would otherwise drop a
        //    legitimate admin session and 401 the dashboard.
        const { data: membershipRows, error: membershipError } = await supabase
          .from('tenant_membership')
          .select('*, tenant:tenant_id(*)')
          .eq('identity_id', identity.id)
          .eq('tenant_id', session.data.tenantId)
          .eq('status', 'active');

        if (membershipError) {
          // Transient lookup failure: reject THIS request but never delete the
          // session, so the next request can recover instead of forcing a full
          // re-authentication.
          console.warn('[Session] tenant_membership lookup error, not deleting session:', membershipError.message);
          throw sessionUnavailable(membershipError);
        }

        const memberships = membershipRows || [];
        const adminMembership = memberships.find(
          m => m.role === 'owner' || m.role === 'admin' || m.membership_type === 'owner'
        );

        if (adminMembership) {
          console.log('[Session] Verified via unified identity system:', identity.email);

          // Check if there's also a tenant_user record with a higher privilege role
          // This handles cases where user is both a member and tenant owner
          let effectiveRole = adminMembership.role || 'owner';

          if (session.data.tenantUserId && session.data.tenantUserId !== identity.id && effectiveRole === 'member') {
            const { data: legacyUser } = await supabase
              .from('tenant_user')
              .select('role')
              .eq('id', session.data.tenantUserId)
              .eq('tenant_id', session.data.tenantId)
              .eq('status', 'active')
              .single();

            if (legacyUser && (legacyUser.role === 'owner' || legacyUser.role === 'admin')) {
              console.log('[Session] Elevating role from tenant_user table:', legacyUser.role);
              effectiveRole = legacyUser.role;
            }
          }

          // Return a tenant user-like object for API compatibility
          const unifiedUser = {
            id: identity.id,
            email: identity.email,
            first_name: identity.first_name,
            last_name: identity.last_name,
            role: effectiveRole,
            status: 'active',
            tenant_id: session.data.tenantId,
            tenant: adminMembership.tenant,
            _sessionTenantId: session.data.tenantId,
            _sessionIdentityId: identity.id,
            _isUnifiedIdentity: true
          };

          return unifiedUser;
        }

        // Identity resolved but no admin-level membership for this tenant.
        // Do NOT fall through to the legacy tenant_user lookup below when the
        // session's tenantUserId is actually the identity.id (the case where no
        // legacy tenant_user row exists): that lookup is guaranteed to miss and
        // would DELETE a valid session, 401ing every subsequent request.
        if (!session.data.tenantUserId || session.data.tenantUserId === identity.id) {
          console.log('[Session] No admin-level membership for identity on tenant, returning null without deleting session:', session.data.tenantId);
          return null;
        }
        // Otherwise tenantUserId is a real tenant_user.id — fall through and let
        // the legacy lookup below validate it (legacy-only admins may have a
        // tenant_user row without a matching tenant_membership row).
        console.log('[Session] No unified admin membership; falling back to legacy tenant_user validation for:', session.data.tenantUserId);
      }
    }
    
    // Fallback: Verify the user in legacy tenant_user table
    const { data: tenantUser, error } = await supabase
      .from('tenant_user')
      .select('*, tenant:tenant_id(*)')
      .eq('id', session.data.tenantUserId)
      .eq('tenant_id', session.data.tenantId) // SECURITY: Verify tenant match
      .maybeSingle();
    
    if (error) throw sessionUnavailable(error);
    if (!tenantUser) {
      // Reject THIS request but never delete the session — an admin-access miss
      // (e.g. a member-only tenant selection) must not poison the cookie and
      // 401 every subsequent request. Genuine logout still deletes via destroySession.
      console.log('[Session] Tenant user not found in database or tenant mismatch, rejecting request without deleting session:', session.data.tenantUserId);
      return null;
    }
    
    if (tenantUser.status !== 'active') {
      console.log('[Session] Tenant user inactive, rejecting request without deleting session:', tenantUser.id);
      return null;
    }

    // A suspended unified membership is the fail-closed fence for a team
    // removal whose legacy tenant_user revocation is still in progress (or
    // failed). Legacy sessions may only carry tenant_user.id rather than an
    // identity ID, so resolve the tenant identity by the verified legacy email.
    const { data: legacyIdentity, error: legacyIdentityError } = await supabase
      .from('tenant_identity')
      .select('id')
      .eq('email', String(tenantUser.email || '').toLowerCase())
      .maybeSingle();
    if (legacyIdentityError) return null;
    if (legacyIdentity) {
      const { data: suspended, error: suspendedError } = await supabase
        .from('tenant_membership')
        .select('id')
        .eq('identity_id', legacyIdentity.id)
        .eq('tenant_id', session.data.tenantId)
        .eq('status', 'inactive')
        .limit(1);
      if (suspendedError || suspended?.length) return null;
    }
    
    // Attach session metadata to the tenant user for downstream use
    tenantUser._sessionTenantId = session.data.tenantId;
    tenantUser._sessionIdentityId = session.data.identityId;
    
    return tenantUser;
  } catch (err) {
    console.error('Error getting session tenant user:', err);
    throw sessionUnavailable(err);
  }
}

/**
 * Invalidate all sessions for a specific member.
 * Call this when a member is deleted or their login_enabled is set to false.
 * Uses direct JSONB query for reliability instead of fetching and filtering in JS.
 * @param {string} memberId - The member ID to invalidate sessions for
 * @returns {Promise<{success: boolean, count: number}>}
 */
export async function invalidateMemberSessions(memberId) {
  if (!supabase || !memberId) {
    console.log('[Session] invalidateMemberSessions called with invalid params:', { supabase: !!supabase, memberId });
    return { success: false, count: 0 };
  }
  
  try {
    console.log('[Session] Attempting to invalidate sessions for member:', memberId);
    
    // First, count how many sessions exist for this member using JSONB query
    // Supabase filter on JSONB: sess->memberId equals the member ID
    const { data: matchingSessions, error: countError } = await supabase
      .from('session')
      .select('sid')
      .filter('sess->>memberId', 'eq', memberId);
    
    if (countError) {
      console.error('[Session] Error counting sessions with JSONB filter:', countError);
      // Fallback: try the old method
      return await invalidateMemberSessionsFallback(memberId);
    }
    
    const count = matchingSessions?.length || 0;
    console.log(`[Session] Found ${count} session(s) for member ${memberId} using JSONB filter`);
    
    if (count === 0) {
      // Double-check by fetching all sessions and logging what's there
      const { data: allSessions } = await supabase
        .from('session')
        .select('sid, sess')
        .limit(10);
      
      console.log('[Session] Sample of all sessions in table:', 
        allSessions?.map(s => ({
          hasSessionId: Boolean(s.sid),
          memberId: (typeof s.sess === 'string' ? JSON.parse(s.sess) : s.sess)?.memberId
        }))
      );
      
      return { success: true, count: 0 };
    }
    
    // Delete sessions using the same JSONB filter
    const { error: deleteError } = await supabase
      .from('session')
      .delete()
      .filter('sess->>memberId', 'eq', memberId);
    
    if (deleteError) {
      console.error('[Session] Error deleting sessions with JSONB filter:', deleteError);
      return { success: false, count: 0 };
    }
    
    console.log(`[Session] Successfully invalidated ${count} session(s) for member:`, memberId);
    return { success: true, count };
  } catch (err) {
    console.error('[Session] Error invalidating member sessions:', err);
    return { success: false, count: 0 };
  }
}

/**
 * Revoke every member-derived session for an organisation.  Member IDs are
 * read in pages rather than through a UI/list cap; each deletion is bounded
 * and includes bearer, cookie, masquerade, and promoted sessions because all
 * retain memberId provenance in their JSON session payload.
 */
export async function invalidateOrganizationMemberSessions({ tenantId, organizationId } = {}) {
  if (!supabase || !tenantId || !organizationId) {
    return { success: false, count: 0 };
  }

  const { data: organization, error: organizationError } = await supabase
    .from('organization')
    .select('id')
    .eq('id', organizationId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (organizationError || !organization) {
    return { success: false, count: 0 };
  }

  let offset = 0;
  let count = 0;
  let success = true;
  const pageSize = 200;
  try {
    while (true) {
      const { data: members, error } = await supabase
        .from('member')
        .select('id')
        .eq('organization_id', organizationId)
        // Legacy member rows may not have tenant_id populated. Include those
        // only because their linked organisation was verified above; never
        // revoke an explicitly other-tenant member due to corrupt linkage.
        .or(`tenant_id.eq.${tenantId},tenant_id.is.null`)
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      if (!members?.length) break;

      // Keep a fixed concurrency bound even for unusually large organisations.
      for (let index = 0; index < members.length; index += 10) {
        const results = await Promise.all(
          members.slice(index, index + 10).map((member) => invalidateMemberSessions(member.id))
        );
        count += results.reduce((total, result) => total + (result.count || 0), 0);
        if (results.some((result) => !result.success)) success = false;
      }
      if (members.length < pageSize) break;
      offset += members.length;
    }
    return { success, count };
  } catch (error) {
    console.error('[Session] Failed to invalidate organisation member sessions:', error);
    return { success: false, count };
  }
}

/**
 * Reconcile a tenant after an organisation-login rule changes. This deliberately
 * does not depend on the normal session list limit: current effective access is
 * evaluated per organisation/member and only denied member-derived sessions are
 * removed. Validation in getSession remains the authoritative fail-closed path
 * if this cleanup is interrupted.
 */
export async function revokeBlockedOrganisationMemberSessionsForTenant(tenantId) {
  if (!supabase || !tenantId) return { success: false, count: 0 };
  const pageSize = 100;
  let offset = 0;
  let count = 0;
  let success = true;
  try {
    while (true) {
      const { data: organizations, error } = await supabase
        .from('organization')
        .select('id')
        .eq('tenant_id', tenantId)
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      if (!organizations?.length) break;
      for (const organization of organizations) {
        const access = await evaluateMemberOrganisationLoginAccess({
          supabase,
          tenantId,
          member: { id: '__organisation_check__', tenant_id: tenantId, organization_id: organization.id },
        });
        if (access.blocked) {
          const result = await invalidateOrganizationMemberSessions({ tenantId, organizationId: organization.id });
          count += result.count || 0;
          if (!result.success) success = false;
        }
      }
      if (organizations.length < pageSize) break;
      offset += organizations.length;
    }

    // Explicitly configured gates also apply to members with no organisation.
    offset = 0;
    while (true) {
      const { data: members, error } = await supabase
        .from('member')
        .select('id, tenant_id, organization_id')
        .eq('tenant_id', tenantId)
        .is('organization_id', null)
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      if (!members?.length) break;
      for (const member of members) {
        const access = await evaluateMemberOrganisationLoginAccess({ supabase, tenantId, member });
        if (access.blocked) {
          const result = await invalidateMemberSessions(member.id);
          count += result.count || 0;
          if (!result.success) success = false;
        }
      }
      if (members.length < pageSize) break;
      offset += members.length;
    }
    return { success, count };
  } catch (error) {
    console.error('[Session] Failed to reconcile organisation login sessions:', error);
    return { success: false, count };
  }
}

/**
 * Fallback method using JS filtering if JSONB filter doesn't work
 */
async function invalidateMemberSessionsFallback(memberId) {
  console.log('[Session] Using fallback method for session invalidation');
  
  try {
    const pageSize = 250;
    let count = 0;
    let cursor = null;
    // Cursor pagination avoids the provider's default row cap and avoids
    // offset drift while matching rows are deleted.
    while (true) {
      let query = supabase
        .from('session')
        .select('sid, sess')
        .order('sid', { ascending: true })
        .limit(pageSize);
      if (cursor) query = query.gt('sid', cursor);
      const { data: sessions, error: fetchError } = await query;
      if (fetchError) {
        console.error('[Session] Fallback: Error fetching sessions:', fetchError);
        return { success: false, count };
      }
      if (!sessions?.length) break;
      cursor = sessions[sessions.length - 1].sid;

      const sessionIds = sessions
        .filter((session) => {
          const data = typeof session.sess === 'string' ? JSON.parse(session.sess) : session.sess;
          return data?.memberId === memberId;
        })
        .map((session) => session.sid);
      if (sessionIds.length) {
        const { error: deleteError } = await supabase.from('session').delete().in('sid', sessionIds);
        if (deleteError) {
          console.error('[Session] Fallback: Error deleting sessions:', deleteError);
          return { success: false, count };
        }
        count += sessionIds.length;
      }
      if (sessions.length < pageSize) break;
    }
    return { success: true, count };
  } catch (err) {
    console.error('[Session] Fallback: Error:', err);
    return { success: false, count: 0 };
  }
}

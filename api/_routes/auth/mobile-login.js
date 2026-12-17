import bcrypt from 'bcryptjs';
import { createBearerSession as defaultCreateBearerSession } from '../../_lib/session.js';
import { supabase as defaultSupabase } from '../../_lib/database.js';
import {
  evaluateMemberPortalLoginGate as defaultEvaluateMemberPortalLoginGate,
  evaluateMemberOrganisationLoginAccess as defaultEvaluateMemberOrganisationLoginAccess,
} from '../../_lib/organisationLoginGate.js';
import { resolveMemberForTenantLogin as defaultResolveMemberForTenantLogin } from '../../_lib/memberLoginResolver.js';

/**
 * Token-based login for native/mobile clients (e.g. the Event Check-in app).
 *
 * This is an ADDITIVE sibling of the web cookie login flows
 * (tenant-identity-login.js / tenant-switch.js). It reuses the exact same
 * unified-identity authentication, per-tenant password isolation, lockout
 * logic, and session shapes — but issues an opaque bearer token instead of
 * setting a cookie, and resolves the tenant explicitly from the request
 * (there is no subdomain to infer it from on a native client).
 *
 * Request body: { email, password, tenantId? }
 * Responses:
 *  - Multiple organisations and no tenantId  -> { success, requiresTenantSelection, organisations[] }
 *  - Resolved                                -> { success, token, expiresAt, user, tenant, hasMultipleTenants }
 */
export function createMobileLoginHandler(deps = {}) {
  const db = deps.supabase ?? defaultSupabase;
  const createBearerSession = deps.createBearerSession ?? defaultCreateBearerSession;
  const evaluateMemberPortalLoginGate = deps.evaluateMemberPortalLoginGate ?? defaultEvaluateMemberPortalLoginGate;
  const evaluateMemberOrganisationLoginAccess = deps.evaluateMemberOrganisationLoginAccess ?? defaultEvaluateMemberOrganisationLoginAccess;
  const resolveMemberForTenantLogin = deps.resolveMemberForTenantLogin ?? defaultResolveMemberForTenantLogin;

  return async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      return res.status(200).end();
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    if (!db) {
      return res.status(503).json({ success: false, error: 'Database not configured' });
    }

    try {
      const { email, password, tenantId: explicitTenantId } = req.body || {};

      if (!email || !password) {
        return res.status(400).json({ success: false, error: 'Email and password are required' });
      }

      const normalizedEmail = email.toLowerCase();

      // 1. Authenticate against the unified identity system.
      const { data: identity, error: identityError } = await db
        .from('tenant_identity')
        .select('*')
        .eq('email', normalizedEmail)
        .single();

      if (identityError || !identity) {
        console.log('[Mobile Login] No identity found for:', normalizedEmail);
        return res.status(401).json({ success: false, error: 'Invalid email or password' });
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const isLocked = (cred) => Boolean(cred?.locked_until && new Date(cred.locked_until) > now);

      const recordFailedAttempt = async (table, cred) => {
        const newFailedAttempts = (cred.failed_attempts || 0) + 1;
        const updates = { failed_attempts: newFailedAttempts };
        if (newFailedAttempts >= 5) {
          updates.locked_until = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
        }
        await db.from(table).update(updates).eq('id', cred.id);
      };

      const recordSuccessfulLogin = async (table, cred) => {
        await db
          .from(table)
          .update({ failed_attempts: 0, locked_until: null, last_login: nowIso })
          .eq('id', cred.id);
      };

      // 2. Resolve active memberships for this identity.
      // Unlike the admin web login, mobile check-in also serves member-level staff
      // whose role grants the events.event-checkin feature, so we consider ALL active
      // memberships and let the endpoint's RBAC make the final decision.
      const { data: memberships, error: membershipError } = await db
        .from('tenant_membership')
        .select('*, tenant:tenant_id(*)')
        .eq('identity_id', identity.id)
        .eq('status', 'active')
        .order('is_default', { ascending: false })
        .order('last_accessed', { ascending: false, nullsFirst: false });

      let eligibleMemberships = [];

      if (explicitTenantId) {
        // Per-tenant password isolation: tenant-specific credentials take
        // precedence over the shared identity password when a tenant is specified.
        const { data: tenantCreds } = await db
          .from('tenant_membership_credentials')
          .select('*')
          .eq('identity_id', identity.id)
          .eq('tenant_id', explicitTenantId)
          .maybeSingle();

        const passwordHash = tenantCreds?.password_hash || identity.password_hash;
        const credSource = tenantCreds?.password_hash ? tenantCreds : identity;
        const credTable = tenantCreds?.password_hash ? 'tenant_membership_credentials' : 'tenant_identity';

        if (!passwordHash) {
          return res.status(401).json({ success: false, error: 'Password not set', needsPasswordSetup: true });
        }

        if (isLocked(credSource)) {
          return res.status(401).json({ success: false, error: 'Account temporarily locked. Please try again later.' });
        }

        const isValid = await bcrypt.compare(password, passwordHash);
        if (!isValid) {
          await recordFailedAttempt(credTable, credSource);
          return res.status(401).json({ success: false, error: 'Invalid email or password' });
        }

        await recordSuccessfulLogin(credTable, credSource);

        if (membershipError || !memberships || memberships.length === 0) {
          console.log('[Mobile Login] No active memberships for:', normalizedEmail);
          return res.status(403).json({ success: false, error: 'No active organisation memberships found.' });
        }

        const matchedMembership = memberships.find(m => m.tenant_id === explicitTenantId);
        if (!matchedMembership) {
          return res.status(403).json({ success: false, error: 'You do not have access to this organisation.' });
        }
        eligibleMemberships = [matchedMembership];
      } else {
        // No tenantId yet (initial mobile login without a subdomain):
        // check both per-tenant credentials and the shared identity password,
        // preserving per-tenant password isolation so a tenant's password only
        // unlocks tenants whose effective credential matches it.
        const { data: allTenantCreds } = await db
          .from('tenant_membership_credentials')
          .select('*')
          .eq('identity_id', identity.id);

        const tenantCredsByTenantId = new Map();
        for (const cred of (allTenantCreds || [])) {
          if (cred?.tenant_id && cred.password_hash) {
            tenantCredsByTenantId.set(cred.tenant_id, cred);
          }
        }

        const activeMemberships = (!membershipError && Array.isArray(memberships)) ? memberships : [];
        const hasIdentityHash = Boolean(identity.password_hash);
        const hasAnyTenantHash = tenantCredsByTenantId.size > 0;

        if (!hasIdentityHash && !hasAnyTenantHash) {
          return res.status(401).json({ success: false, error: 'Password not set', needsPasswordSetup: true });
        }

        // Gather the distinct effective credentials to verify:
        // - each active membership's tenant-specific credential (if set)
        // - the shared identity credential if any active membership lacks a tenant override
        //   (or if there are no active memberships, check all available credentials so
        //   we don't leak membership existence before verifying the password)
        const tenantCredsToCheck = [];
        const seenTenantCredIds = new Set();
        let needsIdentityCheck = false;

        if (activeMemberships.length > 0) {
          for (const m of activeMemberships) {
            const tc = tenantCredsByTenantId.get(m.tenant_id);
            if (tc) {
              if (!seenTenantCredIds.has(tc.id)) {
                seenTenantCredIds.add(tc.id);
                tenantCredsToCheck.push(tc);
              }
            } else if (hasIdentityHash) {
              needsIdentityCheck = true;
            }
          }
          if (tenantCredsToCheck.length === 0 && !needsIdentityCheck) {
            return res.status(401).json({ success: false, error: 'Password not set', needsPasswordSetup: true });
          }
        } else {
          for (const tc of tenantCredsByTenantId.values()) {
            tenantCredsToCheck.push(tc);
          }
          if (hasIdentityHash) needsIdentityCheck = true;
        }

        const unlockedTenantCreds = tenantCredsToCheck.filter(c => !isLocked(c));
        const identityUnlocked = needsIdentityCheck && !isLocked(identity);

        if (unlockedTenantCreds.length === 0 && !identityUnlocked) {
          return res.status(401).json({ success: false, error: 'Account temporarily locked. Please try again later.' });
        }

        const matchedTenantCreds = [];
        const matchedTenantIds = new Set();
        for (const tc of unlockedTenantCreds) {
          if (await bcrypt.compare(password, tc.password_hash)) {
            matchedTenantCreds.push(tc);
            matchedTenantIds.add(tc.tenant_id);
          }
        }

        let identityMatched = false;
        if (identityUnlocked) {
          identityMatched = await bcrypt.compare(password, identity.password_hash);
        }

        if (matchedTenantCreds.length === 0 && !identityMatched) {
          for (const tc of unlockedTenantCreds) {
            await recordFailedAttempt('tenant_membership_credentials', tc);
          }
          if (identityUnlocked) {
            await recordFailedAttempt('tenant_identity', identity);
          }
          return res.status(401).json({ success: false, error: 'Invalid email or password' });
        }

        if (membershipError || activeMemberships.length === 0) {
          console.log('[Mobile Login] No active memberships for:', normalizedEmail);
          return res.status(403).json({ success: false, error: 'No active organisation memberships found.' });
        }

        eligibleMemberships = activeMemberships.filter(m => {
          const tc = tenantCredsByTenantId.get(m.tenant_id);
          return tc ? matchedTenantIds.has(m.tenant_id) : identityMatched;
        });

        if (eligibleMemberships.length === 0) {
          return res.status(401).json({ success: false, error: 'Invalid email or password' });
        }

        // Only update last_login / reset failed_attempts when signing straight into
        // a single matched organisation; multi-org picker re-authenticates with explicitTenantId.
        if (eligibleMemberships.length === 1) {
          const soleOrgId = eligibleMemberships[0].tenant_id;
          const soleTc = tenantCredsByTenantId.get(soleOrgId);
          if (soleTc) {
            await recordSuccessfulLogin('tenant_membership_credentials', soleTc);
          } else {
            await recordSuccessfulLogin('tenant_identity', identity);
          }
        }
      }

      // 3. Resolve the explicit tenant or prompt the user to pick from matched organisations.
      let selectedMembership;
      if (eligibleMemberships.length === 1) {
        selectedMembership = eligibleMemberships[0];
      } else {
        return res.json({
          success: true,
          requiresTenantSelection: true,
          identity: {
            id: identity.id,
            email: identity.email,
            first_name: identity.first_name,
            last_name: identity.last_name
          },
          organisations: eligibleMemberships.map(m => ({
            id: m.tenant_id,
            name: m.tenant?.name,
            slug: m.tenant?.slug,
            logo_url: m.tenant?.logo_url,
            role: m.role,
            membership_type: m.membership_type,
            is_default: m.is_default
          }))
        });
      }

      const tenantId = selectedMembership.tenant_id;

      await db
        .from('tenant_membership')
        .update({ last_accessed: nowIso })
        .eq('id', selectedMembership.id);

    // 4. Build the session, mirroring the web's tenant_user vs member shapes so
    // all downstream RBAC (getTenantContext, hasAdminAccess, hasFeatureAccess)
    // behaves identically to a cookie session. Admin access is conveyed by an
    // owner/admin role (or legacy membership_type='owner').
    const isAdmin =
      selectedMembership.role === 'owner' ||
      selectedMembership.role === 'admin' ||
      selectedMembership.membership_type === 'owner';

    let sessionData;
    let userPayload;

    if (isAdmin) {
      // Use the actual tenant_user.id when one exists (portal SSO compatibility),
      // otherwise fall back to identity.id — the unified-identity path in
      // getSessionTenantUser resolves either form.
      const { data: tenantUserRecord } = await db
        .from('tenant_user')
        .select('id, email')
        .eq('identity_id', identity.id)
        .eq('tenant_id', tenantId)
        .single();

      const effectiveTenantUserId = tenantUserRecord?.id || identity.id;

      sessionData = {
        identityId: identity.id,
        tenantUserId: effectiveTenantUserId,
        tenantUserEmail: identity.email,
        tenantId,
        membershipId: selectedMembership.id,
        membershipRole: selectedMembership.role,
        userType: 'tenant_user'
      };

      userPayload = {
        id: effectiveTenantUserId,
        email: identity.email,
        first_name: identity.first_name,
        last_name: identity.last_name,
        role: selectedMembership.role,
        userType: 'tenant_user'
      };
    } else {
      // Member-level staff: resolve the active member record for this tenant,
      // skipping soft-deleted/anonymized rows (matches web login in api/auth/login.js).
      const resolved = await resolveMemberForTenantLogin({
        supabase: db,
        identityId: identity.id,
        email: normalizedEmail,
        tenantId,
      });
      const member = resolved?.member || null;

      if (!member) {
        return res.status(404).json({ success: false, error: 'Member record not found for this organisation.' });
      }

      if (member.login_enabled === false) {
        return res.status(403).json({ success: false, error: 'Login is disabled for this account.' });
      }

      // Membership pause (Task #3586): paused members cannot log in via mobile.
      if (member.membership_cancelled === true) {
        return res.status(403).json({
          success: false,
          error: 'This membership has been cancelled. Paying an outstanding invoice does not reactivate it.',
        });
      }
      if (member.membership_paused === true) {
        return res.status(403).json({ success: false, error: 'Your membership is currently paused. Please contact an administrator.' });
      }

      const portalGateResult = await evaluateMemberPortalLoginGate({
        supabase: db,
        tenantId,
        userType: 'member',
        member,
      });
      if (portalGateResult.blocked) {
        return res.status(403).json({
          success: false,
          error: portalGateResult.message,
          memberPortalLoginUnavailable: true,
        });
      }

      const organisationAccess = await evaluateMemberOrganisationLoginAccess({
        supabase: db,
        tenantId,
        member,
      });
      if (organisationAccess.blocked) {
        return res.status(403).json({
          success: false,
          error: organisationAccess.message,
          organisationLoginGateBlocked: true,
        });
      }

      sessionData = {
        memberId: member.id,
        memberEmail: member.email,
        organizationId: member.organization_id || null,
        tenantId,
        identityId: identity.id,
        membershipId: selectedMembership.id,
        userType: 'member'
      };

      userPayload = {
        id: member.id,
        email: member.email,
        first_name: member.first_name,
        last_name: member.last_name,
        role_id: member.role_id || null,
        userType: 'member'
      };
    }

    const created = await createBearerSession(sessionData, { loginEvidenceSource: 'mobile_password' });
    if (!created) {
      return res.status(500).json({ success: false, error: 'Failed to issue token' });
    }

    console.log('[Mobile Login] Success for:', normalizedEmail, 'tenant:', selectedMembership.tenant?.name, 'type:', sessionData.userType);

    return res.json({
      success: true,
      token: created.token,
      expiresAt: created.expiresAt,
      tokenType: 'Bearer',
      user: userPayload,
      tenant: selectedMembership.tenant
        ? {
            id: selectedMembership.tenant.id,
            name: selectedMembership.tenant.name,
            slug: selectedMembership.tenant.slug,
            logo_url: selectedMembership.tenant.logo_url
          }
        : { id: tenantId },
      hasMultipleTenants: memberships.length > 1
    });
  } catch (error) {
    console.error('[Mobile Login] Error:', error);
    return res.status(500).json({ success: false, error: 'Login failed' });
  }
  };
}

export default createMobileLoginHandler();

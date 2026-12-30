/**
 * POST /api/public/signup-verify
 *
 * Step 2 of the self-serve signup flow. Consumes the verification token,
 * provisions the tenant with plan_code='free' and onboarding_status='pending',
 * creates a tenant_user session, and returns the portal URL + admin path so
 * the client can redirect into the onboarding wizard.
 */

import { requestPlatformDomain } from '../../../shared/platformHost.js';
import { supabase } from '../../_lib/database.js';
import {
  checkSlugAvailability,
  checkExistingIdentity,
  checkLegacyAccount,
  provisionTenant,
  getBaseDomain,
} from '../../_lib/provisionTenantService.js';
import { LEVEL_CODES, writeRequest } from '../../_lib/packageRequest.js';
import { loadBillingSettings, startTrial } from '../../_lib/billing.js';
import { stripeConfigured } from '../../_lib/billingStripe.js';
import { createSession } from '../../_lib/session.js';
import { saveSignupPassword } from '../../_lib/signupPassword.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });

  const { token, email, level } = req.body || {};
  if (!token || !email) return res.status(400).json({ error: 'Token and email are required' });

  const { data: signup, error: lookupError } = await supabase
    .from('tenant_signup')
    .select('*')
    .eq('verification_token', token)
    .ilike('email', email.toLowerCase())
    .single();

  if (lookupError || !signup) {
    return res.status(400).json({ error: 'Invalid or expired verification link' });
  }

  if (signup.status === 'consumed' && signup.provisioned_tenant_id) {
    return res.status(409).json({ error: 'This signup link has already been used. Please log in.' });
  }

  if (signup.status !== 'pending' || new Date(signup.verification_expires) < new Date()) {
    return res.status(400).json({ error: 'This verification link has expired. Please sign up again.' });
  }

  // Re-check slug + existing identity at provision-time (state may have moved since signup-start)
  if (!(await checkSlugAvailability(signup.slug))) {
    await supabase.from('tenant_signup').update({ status: 'expired' }).eq('id', signup.id);
    return res.status(409).json({ error: 'That subdomain has just been taken. Please sign up again with a different one.' });
  }

  const existingIdentity = await checkExistingIdentity(signup.email, null);
  if (!existingIdentity) {
    const legacy = await checkLegacyAccount(signup.email, null);
    if (legacy.exists) {
      return res.status(409).json({ error: 'An account with this email already exists. Please log in instead.' });
    }
  }

  // With billing on, new organisations start a trial instead of the Free level.
  let billing = null;
  try {
    const settings = await loadBillingSettings(supabase);
    if (settings?.enabled && stripeConfigured()) billing = settings;
  } catch (err) {
    console.error('[signup-verify] could not read billing settings:', err.message);
    return res.status(503).json({ error: 'We could not finish your signup just now. Please try the link again.' });
  }

  try {
    const result = await provisionTenant({
      tenantName: signup.tenant_name,
      slug: signup.slug,
      adminEmail: signup.email,
      adminFirstName: signup.admin_first_name,
      adminLastName: signup.admin_last_name,
      // We pre-hashed in signup-start, but provisionTenant expects the raw
      // password so it can hash again. For password-only signups we have to
      // re-hash; signup-start stored the hash so it never lives in cleartext.
      // To avoid double-hashing, pass null here and inject the stored hash
      // directly post-creation? Simpler: write directly via DB instead.
      // For v1 we accept the small wrinkle: re-bcrypting the existing hash
      // would break logins, so we pass an internal flag via env-less channel.
      // Workaround: re-derive by storing the raw password in transit only
      // (signup row keeps the bcrypt hash), and on verify we don't have the
      // raw password — so we must DB-write the credentials directly.
      // → Implemented below: provision with no password, then patch.
      password: null,
      googleId: null,
      linkExistingAccount: !!existingIdentity,
      isPlatformProvision: false,
      generateSetupToken: false,
      existingIdentity,
      planCode: billing ? billing.trial_plan_code : 'free',
      onboardingStatus: 'pending',
    });

    if (!result?.success) {
      return res.status(500).json({ error: 'Provisioning failed. Please try again.' });
    }

    // Backfill credentials with the bcrypt hash we captured in signup-start.
    if (signup.password_hash) {
      try {
        await saveSignupPassword(supabase, {
          identityId: result.identity?.id || null,
          tenantId: result.tenant.id,
          tenantUserId: result.tenantUser?.id,
          email: signup.email,
          passwordHash: signup.password_hash,
        });
      } catch (passwordErr) {
        // The organisation exists, so carry on; "Forgot password" can set one.
        console.error('[signup-verify] could not save the signup password:', passwordErr.message);
      }
    }

    await supabase
      .from('tenant_signup')
      .update({
        status: 'consumed',
        verified_at: new Date().toISOString(),
        consumed_at: new Date().toISOString(),
        provisioned_tenant_id: result.tenant.id,
      })
      .eq('id', signup.id);

    // Without billing, the level chosen at signup waits for approval.
    if (billing) {
      try {
        await startTrial(supabase, result.tenant.id, billing);
      } catch (trialErr) {
        // Without a trial record the level would never end, so fall back to Free.
        console.error('[signup-verify] could not start the trial:', trialErr.message);
        await supabase.from('tenant').update({ plan_code: 'free' }).eq('id', result.tenant.id);
      }
    } else if (LEVEL_CODES.includes(level)) {
      try {
        await writeRequest(supabase, result.tenant.id, { plan_code: level, status: 'pending' });
      } catch (requestErr) {
        console.error('[signup-verify] could not record the chosen level:', requestErr.message);
      }
    }

    // Create a session so the user lands directly in the wizard
    try {
      // `req` lets the cookie cover the new workspace's subdomain, and the
      // user type lets the portal hand-off keep this admin context.
      await createSession(res, {
        userType: 'tenant_user',
        tenantUserId: result.tenantUser.id,
        tenantUserEmail: signup.email,
        // Projects and other per-person tools are keyed on the sign-in identity.
        identityId: result.identity?.id || result.tenantUser.identity_id || null,
        tenantId: result.tenant.id,
        email: signup.email,
      }, { req });
    } catch (sessErr) {
      console.error('[signup-verify] session create failed (non-fatal):', sessErr.message);
    }

    return res.status(200).json({
      ok: true,
      tenant: {
        id: result.tenant.id,
        slug: result.tenant.slug,
        name: result.tenant.name,
        portalUrl: `https://${result.tenant.slug}.${requestPlatformDomain(req, getBaseDomain())}`,
        adminPath: '/admin/onboarding',
      },
    });
  } catch (err) {
    console.error('[signup-verify] provision error:', err);
    return res.status(500).json({ error: err.message || 'Provisioning failed' });
  }
}

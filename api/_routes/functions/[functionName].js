import Stripe from 'stripe';
import { eventEmailBookingEligible } from '../../_lib/eventEmailAudience.js';
import { xeroRateLimitedFetch as fetch } from '../../_lib/xeroRateLimit.js';
import { optionalEventRegistrationConsent, recoverEventRegistrationConsent } from '../../_lib/eventRegistrationConsent.js';
import { redactInvoicingAddress } from '../../../shared/invoicingAddress.js';
import { replayPublicTicketBooking, compensatePublicTicketCapacity } from '../../_lib/publicTicketMemberRecovery.js';
import { assertPublicTicketPurchaser } from '../../_lib/publicTicketEmail.js';
import { publicTicketSimpleBaseTotal, validatePublicTicketSimpleCharge } from '../../_lib/publicTicketSimpleQuote.js';
import { preparePublicTicketPurchase, bindPublicTicketPayment, completePublicTicketMembers, assertPublicTicketPaymentEvidence, loadPublicTicketPurchase } from '../../_lib/publicTicketMemberPurchase.js';
import { needsPublicTicketMemberCreation, createsGuestAccounts } from '../../_lib/publicTicketMemberCreation.js';
import {hasRegistrationAssociation} from '../../_lib/eventRegistrationAssociations.js';
import { enqueueCheckoutEventInvoice, eventInvoiceContact, simpleEventInvoiceLines } from '../../_lib/eventInvoiceProducer.js';
import { prepareEventInvoiceAddressPolicy, createPolicyPaymentIntent, assertEventInvoicePaymentOwner } from '../../_lib/eventInvoiceAddressPolicy.js';
import { prepareUnifiedBookingContract, createUnifiedBookingPayment } from '../../_lib/unifiedBookingContract.js';
import { createFunnelGuardedLegacyIntent } from '../../_lib/eventFunnelLegacyIntent.js';
import { PUBLIC_INVOICE_PO, validatePublicInvoicePo, requirePublicInvoicePoBalance } from '../../_lib/publicInvoicePo.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { assertEventCodeOfConduct } from '../../_lib/eventCodeOfConduct.js';
import { resolveTicketPrice, isTicketVisibleToUser } from '../../_lib/complexEventPricing.js';
import crypto from 'crypto';
import { programRegistrationFingerprint, programRegistrationReplay } from '../../_lib/programRegistrationAttempt.js';
import { getSession, getSessionMember } from '../../_lib/session.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { getTrustedBaseUrlForTenant } from '../../_lib/publicBaseUrl.js';
import { isResourceExcluded } from '../../_lib/roleVisibility.js';
import { sendEmail, replacePlaceholders } from '../../_lib/emailService.js';
import { supabase } from '../../_lib/database.js';
import { scheduleComplexEventReminders } from '../../_lib/complexEventReminders.js';
import { scheduleTrainingEventReminderEmails } from '../../_lib/scheduleReminders.js';
import { scheduleEventFollowUps } from '../../_lib/eventFollowUps.js';
import { getZoomAccessTokenForTenant, registerZoomWebinarAttendee } from '../../_lib/zoomClient.js';
import { isWebinarsPlusWebinar } from '../../_lib/zoomWebinarsPlus.js';
import { getXeroCredentials } from '../../_lib/xeroCredentials.js';
import { getAccountingProvider, getAccountingProviderByName, buildInvoiceColumnUpdate } from '../../_lib/accountingProvider.js';
import { creditTrainingFundForPurchase } from '../../_lib/trainingFundPurchase.js';
import { trainingFundQueueEnabled, findTrainingFundOperation, acceptTrainingFundOperation, continueTrainingFundOperation } from '../../_lib/trainingFundAccountingContinuation.js';
import { getMembershipAddonSettings } from '../../_lib/membershipAddons.js';
import { getStripeCredentials, findOrCreateStripeCustomer } from '../../_lib/stripeCredentials.js';
import { sendConfirmationEmailsFromTemplate as sharedSendConfirmationEmailsFromTemplate } from '../../_lib/eventConfirmationEmail.js';
import { sanitizeOptionSelections, isAttendeeOptionsCollectionEnabled, EMPTY_OPTION_SELECTIONS } from '../../_lib/eventOptionSelections.js';
import { fetchMemberJobTitlesByEmail, resolveStoredJobTitle } from '../../_lib/attendeeJobTitleEnrichment.js';
import { enforceAttendeeJobTitles, checkBookingAttendeeJobTitles } from '../../_lib/attendeeJobTitleRequirement.js';
import { getAllowVoucherUseAfterExpiry, isVoucherUsableForEventDate } from '../../_lib/voucherExpiryPolicy.js';
import { orderVoucherIdsForRedemption } from '../../_lib/voucherOrdering.js';
import { loadBookingVouchers, calculateComplexEventCreditQuote } from '../../_lib/complexEventCreditQuote.js';
import { reserveVoucherCredit, commitVoucherCredit, releaseVoucherCredit } from '../../_lib/voucherCreditService.js';
import { quoteProgramPurchase } from '../../_lib/programVoucherPurchase.js';
import { runBookingCreditAttempt, finalizeBookingCredit, bookingCreditInvoiceInput } from '../../_lib/bookingCreditAttempt.js';
import { continueProgramVoucherAccounting } from '../../_lib/programVoucherAccounting.js';
import { loadEventPaymentPolicy, assertEventPaymentMethodsAllowed } from '../../_lib/eventPaymentPolicy.js';
import { assertSimpleTicketsReleased, normalizeSimpleTicketId } from '../../_lib/ticketReleaseAccess.js';
import { assertSimplePrivateTicketsAccessible, loadPrivateTicketViewer, isPurchasedTicketAllocation } from '../../_lib/privateTicketAccess.js';
import { isPrivateTicket } from '../../../shared/ticketAudience.js';
import { memberSelfOnlyViolation, membersCanRegisterOthers, REGISTER_OTHERS_DISABLED_MESSAGE } from '../../../shared/eventRegisterOthers.js';
import {
  buildEventCreditSnapshotMetadata,
  compensateRejectedEventCreditPayment,
  assertUnifiedBookingPaymentAuthority,
} from '../../_lib/eventPaymentPolicyCompensation.js';
import { loadMemberCommunicationCategoryEligibility } from '../../_lib/communicationCategoryEligibility.js';
import {
  resolveConfiguredJobPostingPrice,
  resolveStoredJobPostingAmount,
} from '../../_lib/jobPostingPayment.js';
import {
  ticketHasAccessRestrictions,
  isTicketAccessibleToMember,
  getMemberGroupIdsForMember,
  isActiveMemberOfGroup
} from '../../_lib/ticketAccess.js';
import {
  claimAllocationInvitation,
  hashAllocationInviteToken,
  resolveAllocationInvitation,
} from '../../_lib/allocationInvitation.js';

// Helper: Get Stripe client for a tenant
async function getStripeClient(tenantId, feature) {
  if (!tenantId) {
    console.error('[Stripe] Cannot get Stripe client: tenantId is required');
    return null;
  }
  
  const creds = await getStripeCredentials(tenantId, feature);
  
  if (!creds || !creds.secret_key) {
    console.error('[Stripe] No Stripe credentials configured for tenant:', tenantId);
    return null;
  }
  
  if (!creds.is_enabled) {
    console.error('[Stripe] Stripe integration is disabled for tenant:', tenantId);
    return null;
  }
  
  console.log('[Stripe] Got Stripe client for tenant:', tenantId, feature ? `(feature: ${feature})` : '');
  return new Stripe(creds.secret_key);
}

// Helper: Get Stripe publishable key for a tenant
async function getStripePublishableKeyForTenant(tenantId, feature) {
  if (!tenantId) {
    console.error('[Stripe] Cannot get publishable key: tenantId is required');
    return null;
  }
  
  const creds = await getStripeCredentials(tenantId, feature);
  
  if (!creds || !creds.publishable_key) {
    return null;
  }
  
  if (!creds.is_enabled) {
    return null;
  }
  
  return creds.publishable_key;
}

// Helper: Get valid Xero access token (refreshes if needed)
// REQUIRES appTenantId for multi-tenant isolation
async function getValidXeroAccessToken(appTenantId) {
  console.log('[Xero] getValidXeroAccessToken called for appTenantId:', appTenantId);
  
  if (!supabase) {
    console.error('[Xero] Supabase not configured');
    throw new Error('Supabase not configured');
  }
  
  if (!appTenantId) {
    console.error('[Xero] appTenantId is required');
    throw new Error('appTenantId is required for Xero token lookup');
  }
  
  const { data: tokens, error: tokenError } = await supabase
    .from('xero_token')
    .select('*')
    .eq('app_tenant_id', appTenantId);

  if (tokenError) {
    console.error('[Xero] Error fetching tokens from database:', tokenError.message);
  }

  if (!tokens || tokens.length === 0) {
    console.error('[Xero] No Xero token found for tenant - authentication required');
    throw new Error('No Xero token found for this workspace. Please authenticate first.');
  }

  const token = tokens[0];
  
  if (token.tenant_id === 'PENDING_SELECTION') {
    throw new Error('Xero authentication incomplete. Please select a Xero organization.');
  }
  
  const expiresAt = new Date(token.expires_at);
  const now = new Date();
  const fiveMinutesFromNow = new Date(now.getTime() + 5 * 60 * 1000);

  console.log(`[Xero] Token expires at: ${expiresAt.toISOString()}, now: ${now.toISOString()}`);

  // Token is still valid
  if (expiresAt > fiveMinutesFromNow) {
    console.log('[Xero] Token is valid, returning existing token');
    return { accessToken: token.access_token, tenantId: token.tenant_id };
  }

  // Refresh token using tenant-scoped credentials
  console.log('[Xero] Token expired or expiring soon, refreshing...');
  
  const xeroCredentials = await getXeroCredentials(appTenantId);
  
  if (!xeroCredentials || !xeroCredentials.client_id || !xeroCredentials.client_secret) {
    console.error('[Xero] Xero credentials not configured for this tenant');
    throw new Error('Xero credentials not configured for this workspace');
  }

  const tokenResponse = await fetch('https://identity.xero.com/connect/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Authorization': 'Basic ' + Buffer.from(`${xeroCredentials.client_id}:${xeroCredentials.client_secret}`).toString('base64')
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: token.refresh_token,
    }).toString(),
  });

  const tokenData = await tokenResponse.json();

  if (!tokenResponse.ok || tokenData.error) {
    console.error('[Xero] Token refresh failed:', JSON.stringify(tokenData));
    throw new Error(`Failed to refresh Xero token: ${JSON.stringify(tokenData)}`);
  }

  console.log('[Xero] Token refreshed successfully');
  const newExpiresAt = new Date(Date.now() + (tokenData.expires_in * 1000)).toISOString();

  await supabase
    .from('xero_token')
    .update({
      access_token: tokenData.access_token,
      refresh_token: tokenData.refresh_token,
      expires_at: newExpiresAt,
    })
    .eq('id', token.id);

  console.log('[Xero] Token updated in database, expires at:', newExpiresAt);
  return { accessToken: tokenData.access_token, tenantId: token.tenant_id };
}

// Helper: Find or create Xero contact
// contactInfo: { name: string, email?: string, isOrganization: boolean }
async function findOrCreateXeroContact(accessToken, tenantId, contactInfo) {
  // Support legacy string-only calls
  const info = typeof contactInfo === 'string' 
    ? { name: contactInfo, email: null, isOrganization: true }
    : contactInfo;
  
  console.log(`[Xero] Finding/creating contact: ${info.name} (${info.isOrganization ? 'organization' : 'individual'})`);
  
  // Search for existing contact by name
  const escapedName = info.name.replace(/"/g, '\\"');
  console.log(`[Xero] Searching for existing contact by name...`);
  
  const contactSearchResponse = await fetch(
    `https://api.xero.com/api.xro/2.0/Contacts?where=${encodeURIComponent(`Name=="${escapedName}"`)}`,
    {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'xero-tenant-id': tenantId,
        'Accept': 'application/json'
      }
    }
  );

  console.log(`[Xero] Contact search response status: ${contactSearchResponse.status}`);

  if (!contactSearchResponse.ok) {
    const errorText = await contactSearchResponse.text();
    console.error(`[Xero] Contact search failed with status ${contactSearchResponse.status}: ${errorText.substring(0, 300)}`);
    throw new Error(`Xero contact search failed (${contactSearchResponse.status})`);
  }

  const searchText = await contactSearchResponse.text();
  let contactData;
  try {
    contactData = JSON.parse(searchText);
  } catch (parseErr) {
    console.error(`[Xero] Contact search response not valid JSON: ${searchText.substring(0, 300)}`);
    throw new Error('Xero contact search returned non-JSON response');
  }

  if (contactData.Contacts && contactData.Contacts.length > 0) {
    console.log(`[Xero] Found existing contact: ${contactData.Contacts[0].ContactID}`);
    return contactData.Contacts[0].ContactID;
  }

  console.log(`[Xero] No existing contact found, creating new contact...`);
  const newContact = { Name: info.name };
  if (info.email) {
    newContact.EmailAddress = info.email;
  }
  
  const createContactResponse = await fetch('https://api.xero.com/api.xro/2.0/Contacts', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'xero-tenant-id': tenantId,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    body: JSON.stringify({ Contacts: [newContact] })
  });

  console.log(`[Xero] Create contact response status: ${createContactResponse.status}`);

  if (!createContactResponse.ok) {
    const errorText = await createContactResponse.text();
    console.error(`[Xero] Create contact failed with status ${createContactResponse.status}: ${errorText.substring(0, 300)}`);
    throw new Error(`Xero contact creation failed (${createContactResponse.status})`);
  }

  const createText = await createContactResponse.text();
  let newContactData;
  try {
    newContactData = JSON.parse(createText);
  } catch (parseErr) {
    console.error(`[Xero] Create contact response not valid JSON: ${createText.substring(0, 300)}`);
    throw new Error('Xero contact creation returned non-JSON response');
  }
  
  if (newContactData.Contacts && newContactData.Contacts.length > 0) {
    console.log(`[Xero] Created new contact: ${newContactData.Contacts[0].ContactID}`);
    return newContactData.Contacts[0].ContactID;
  }

  console.error(`[Xero] Failed to create contact. Response:`, JSON.stringify(newContactData).substring(0, 500));
  throw new Error('Failed to create Xero contact');
}

// Zoom OAuth token is now handled by the shared zoomClient module

// Helper: Send confirmation emails using event_email configuration
// personalizedZoomUrl: Optional attendee-specific Zoom join URL from webinar registration
async function sendConfirmationEmailsFromTemplate(eventId, booking, attendee, personalizedZoomUrl = null, pricingDetails = null, tenantId = null) {
  return sharedSendConfirmationEmailsFromTemplate(eventId, booking, attendee, personalizedZoomUrl, pricingDetails, tenantId);
}


async function scheduleBookingReminderEmails(bookingId, eventId, attendeeEmail, ticketClassId) {
  if (!supabase) return;
  const followUps = await scheduleEventFollowUps(supabase, eventId, { bookingId });
  if (followUps.error) console.error('[follow-ups]', followUps.error);
  
  try {
    const { data: reminderEmails, error: emailsError } = await supabase
      .from('event_email')
      .select('*')
      .eq('event_id', eventId)
      .eq('email_type', 'reminder')
      .eq('is_enabled', true);

    if (emailsError || !reminderEmails || reminderEmails.length === 0) {
      console.log('[scheduleBookingReminderEmails] No reminder emails configured for event');
      return;
    }
    
    console.log(`[scheduleBookingReminderEmails] Found ${reminderEmails.length} reminder emails to process`);

    const isComplex = reminderEmails[0]?.is_complex_event || false;

    if (isComplex) {
      await scheduleBookingComplexReminders(bookingId, eventId, attendeeEmail, ticketClassId, reminderEmails);
      return;
    }

    const { data: event, error: eventError } = await supabase
      .from('event')
      .select('id, start_date, title, is_training, timezone')
      .eq('id', eventId)
      .single();

    if (eventError || !event) {
      console.log('[scheduleBookingReminderEmails] No event found');
      return;
    }

    if (event.is_training) {
      const result = await scheduleTrainingEventReminderEmails(event, supabase, { bookingId });
      if (result.error || result.schedulingFailures.length) console.error('[training reminders]', result);
      return;
    }

    let eventStartMs = null;
    if (event.start_date) {
      let startDateStr = event.start_date;
      if (!startDateStr.endsWith('Z') && !startDateStr.includes('+') && !startDateStr.includes('-', 10)) {
        startDateStr = startDateStr + 'Z';
      }
      const parsedMs = new Date(startDateStr).getTime();
      if (!isNaN(parsedMs)) {
        eventStartMs = parsedMs;
        console.log(`[scheduleBookingReminderEmails] Event start: ${startDateStr}, now: ${new Date().toISOString()}`);
      } else {
        console.error('[scheduleBookingReminderEmails] Invalid event start_date:', event.start_date);
      }
    } else {
      console.log('[scheduleBookingReminderEmails] Event has no start_date; only absolute reminders will be scheduled');
    }
    const nowMs = Date.now();

    for (let i = 0; i < reminderEmails.length; i++) {
      const email = reminderEmails[i];
      if (!await eventEmailBookingEligible(supabase, email, { ticket_class_id: ticketClassId })) continue;
      console.log(`[scheduleBookingReminderEmails] Processing email ${i + 1}/${reminderEmails.length}: id=${email.id}, timing_type=${email.timing_type}`);

      const isAbsolute = isAbsoluteReminder(email);
      let scheduledTimeMs;
      if (isAbsolute) {
        scheduledTimeMs = calculateScheduledTimeMs(0, email);
      } else {
        if (eventStartMs == null) {
          console.log(`[scheduleBookingReminderEmails] Skipping relative reminder (${email.timing_type}) - event has no start_date`);
          continue;
        }
        scheduledTimeMs = calculateScheduledTimeMs(eventStartMs, email);
      }
      if (scheduledTimeMs == null) continue;
      const scheduledTimeISO = new Date(scheduledTimeMs).toISOString();

      if (scheduledTimeMs <= nowMs) {
        console.log(`[scheduleBookingReminderEmails] Skipping reminder (${email.timing_type}) - scheduled time ${scheduledTimeISO} already passed`);
        continue;
      }

      const { data: existing } = await supabase
        .from('scheduled_email')
        .select('id')
        .eq('event_email_id', email.id)
        .eq('booking_id', bookingId)
        .maybeSingle();

      if (existing) {
        console.log(`[scheduleBookingReminderEmails] Reminder already scheduled for booking ${bookingId}, email ${email.id}`);
        continue;
      }

      const { error: insertError } = await supabase
        .from('scheduled_email')
        .insert({
          event_email_id: email.id,
          booking_id: bookingId,
          attendee_email: attendeeEmail,
          scheduled_send_time: scheduledTimeISO,
          status: 'pending'
        });
      
      if (insertError) {
        console.error(`[scheduleBookingReminderEmails] Failed to insert scheduled_email for ${email.timing_type}:`, insertError.message, insertError.code);
        continue;
      }
      
      console.log(`[scheduleBookingReminderEmails] Scheduled ${email.timing_type} reminder for ${scheduledTimeISO}`);
    }

    console.log(`[scheduleBookingReminderEmails] Scheduled reminders for booking ${bookingId}`);
  } catch (err) {
    console.error('[scheduleBookingReminderEmails] Error:', err.message);
  }
}

async function scheduleBookingComplexReminders(bookingId, eventId, attendeeEmail, ticketClassId, reminderEmails) {
  await scheduleComplexEventReminders({
    supabase,
    bookingId,
    eventId,
    attendeeEmail,
    ticketClassId,
    reminderEmails,
    logPrefix: '[scheduleBookingComplexReminders]'
  });
}


function getHoursFromTimingType(timingType, customHours) {
  switch (timingType) {
    case '7_days_before': return 7 * 24;
    case '3_days_before': return 3 * 24;
    case '1_day_before': return 24;
    case '12_hours_before': return 12;
    case '6_hours_before': return 6;
    case '1_hour_before': return 1;
    case '30_minutes_before': return 0.5;
    case 'custom': return customHours || 24;
    default: return 24;
  }
}

function isAbsoluteReminder(email) {
  return (
    email &&
    email.timing_type === 'custom' &&
    email.custom_unit === 'specific_datetime' &&
    !!email.custom_send_at
  );
}

function calculateScheduledTimeMs(referenceMs, email) {
  const { timing_type, custom_hours_before, custom_unit, custom_send_at } = email;

  if (timing_type === 'custom' && custom_unit === 'specific_datetime') {
    if (custom_send_at) {
      return new Date(custom_send_at).getTime();
    }
    return null;
  }

  let hoursBeforeEvent;
  if (timing_type === 'custom') {
    const value = custom_hours_before || 24;
    switch (custom_unit) {
      case 'days': hoursBeforeEvent = value * 24; break;
      case 'minutes': hoursBeforeEvent = value / 60; break;
      case 'hours':
      default: hoursBeforeEvent = value; break;
    }
  } else {
    hoursBeforeEvent = getHoursFromTimingType(timing_type, custom_hours_before);
  }

  return referenceMs - (hoursBeforeEvent * 60 * 60 * 1000);
}

const functionHandlers = {
  async sendMagicLink(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { email } = params;
    if (!email) return { success: false, error: 'Email is required' };

    const { data: member, error: memberError } = await supabase
      .from('member')
      .select('id, email, first_name')
      .eq('email', email.toLowerCase())
      .single();

    if (memberError || !member) {
      return { success: false, error: 'No member found with this email address' };
    }

    const token = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    const { error: linkError } = await supabase
      .from('magic_link')
      .insert({
        member_id: member.id,
        token,
        email: email.toLowerCase(),
        expires_at: expiresAt.toISOString(),
        used: false
      });

    if (linkError) {
      console.error('Failed to create magic link:', linkError);
      return { success: false, error: 'Failed to create login link' };
    }

    const baseUrl = req.headers.origin || `https://${req.headers.host}`;
    console.log(`Magic link for ${email}: ${baseUrl}/auth/verify?token=${token}`);

    return { success: true };
  },

  async verifyMagicLink(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { token } = params;
    if (!token) return { success: false, error: 'Token is required' };

    const { data: magicLink, error: linkError } = await supabase
      .from('magic_link')
      .select('*, member(*)')
      .eq('token', token)
      .eq('used', false)
      .single();

    if (linkError || !magicLink) {
      return { success: false, error: 'Invalid or expired link' };
    }

    if (new Date(magicLink.expires_at) < new Date()) {
      return { success: false, error: 'Link has expired' };
    }

    await supabase
      .from('magic_link')
      .update({ used: true })
      .eq('id', magicLink.id);

    return { success: true, member: redactInvoicingAddress(magicLink.member) };
  },

  async validateMember(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { email } = params;

    console.log('[validateMember] Validating member:', email);

    if (!email) {
      return { success: false, error: 'Email is required' };
    }

    const { data: allTeamMembers } = await supabase
      .from('team_member')
      .select('*');

    const teamMember = allTeamMembers?.find(
      tm => tm.email === email && tm.is_active === true
    );

    if (teamMember) {
      console.log('[validateMember] Found active TeamMember');
      return {
        success: true,
        member: {
          email: teamMember.email,
          first_name: teamMember.first_name,
          last_name: teamMember.last_name,
          role_id: teamMember.role_id,
          is_team_member: true,
          member_excluded_features: []
        }
      };
    }

    console.log('[validateMember] Not a TeamMember, checking Member entity...');

    const { data: allMembers } = await supabase
      .from('member')
      .select('*');

    let member = allMembers?.find(m => m.email === email);

    if (!member) {
      console.log('[validateMember] Member not found in database');
      return {
        success: false,
        error: 'Email not found. Please check your email address or contact support.'
      };
    }

    console.log('[validateMember] Found Member record');

    // Auto-generate handle if member doesn't have one
    if (!member.handle && member.first_name && member.last_name) {
      console.log('[validateMember] Member has no handle, generating one...');
      
      try {
        const generateSlug = (text) => {
          return text
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        };

        const { data: allMembersForHandles } = await supabase
          .from('member')
          .select('handle');
        
        const existingHandles = new Set(
          (allMembersForHandles || [])
            .map(m => m.handle)
            .filter(h => h !== null)
        );

        let baseHandle = `${generateSlug(member.first_name)}-${generateSlug(member.last_name)}`;
        
        if (baseHandle.length < 3) baseHandle = generateSlug(member.first_name);
        if (baseHandle.length < 3) baseHandle = generateSlug(member.last_name);
        if (baseHandle.length < 3) baseHandle = 'member';
        if (baseHandle.length > 30) baseHandle = baseHandle.substring(0, 30);

        let handle = baseHandle;
        let counter = 1;

        while (existingHandles.has(handle)) {
          const suffix = `-${counter}`;
          const maxBaseLength = 30 - suffix.length;
          handle = baseHandle.substring(0, maxBaseLength) + suffix;
          counter++;
        }

        const { error: updateError } = await supabase
          .from('member')
          .update({ handle })
          .eq('id', member.id);

        if (!updateError) {
          member.handle = handle;
          console.log('[validateMember] Generated and saved handle:', handle);
        } else {
          console.error('[validateMember] Failed to save handle:', updateError);
        }
      } catch (handleError) {
        console.error('[validateMember] Error generating handle:', handleError.message);
      }
    }

    let organizationId = member.organization_id;
    let organizationName = null;
    let trainingFundBalance = 0;
    let programTicketBalances = {};

    if (organizationId) {
      const { data: allOrgs } = await supabase
        .from('organization')
        .select('*');

      const org = allOrgs?.find(o => o.id === organizationId);

      if (org) {
        organizationName = org.name;
        organizationId = org.id;
        trainingFundBalance = org.training_fund_balance || 0;
        programTicketBalances = org.program_ticket_balances || {};
      }
    }

    return {
      success: true,
      member: {
        id: member.id,
        email: member.email,
        first_name: member.first_name,
        last_name: member.last_name,
        handle: member.handle || null,
        organization_id: organizationId,
        organization_name: organizationName,
        training_fund_balance: trainingFundBalance,
        program_ticket_balances: programTicketBalances,
        role_id: member.role_id || null,
        member_excluded_features: member.member_excluded_features || [],
        is_team_member: false
      }
    };
  },

  async getStripePublishableKey(params, req) {
    const tenantContext = await getTenantContext(req);
    const tenantId = tenantContext.tenantId;
    
    if (!tenantId) {
      throw new Error('Unable to determine workspace context');
    }
    
    const feature = params?.feature || null;
    const publishableKey = await getStripePublishableKeyForTenant(tenantId, feature);
    if (!publishableKey) throw new Error('Stripe not configured for this workspace');
    return { publishableKey };
  },

  async createStripePaymentIntent(params, req) {
    if (params.booking_contract_version != null && ![1,2].includes(params.booking_contract_version)) {
      throw Object.assign(new Error('Unsupported booking contract version'), { statusCode: 400 });
    }
    const tenantContext = await getTenantContext(req);
    const tenantId = tenantContext.tenantId;
    
    if (!tenantId) {
      throw new Error('Unable to determine workspace context');
    }
    
    const {
      amount,
      currency = 'gbp',
      metadata,
      memberEmail,
      selectedVoucherIds = [],
      voucherOrderManual = false,
      trainingFundAmount = 0,
    } = params;

    const voucherRequested = Array.isArray(selectedVoucherIds) && selectedVoucherIds.length > 0;
    const trainingFundRequested = Number(trainingFundAmount) > 0;
    let resolvedTicketId;
    let publicTicketPurchase = null;
    let invoiceAddressPolicy = null;
    let unifiedContract = null;
    let verifiedTicketMember = null;
    let programQuote = null;
    if (metadata?.program_name && !metadata?.event_id) {
      const purchaser = await getSessionMember(req);
      programQuote = await quoteProgramPurchase(supabase, { tenantId, memberId: purchaser?.id,
        params: { ...params, programName: params.programName || metadata.program_name,
          quantity: params.quantity || metadata.quantity } });
      if (programQuote.remainingMinor < 30) throw new Error('Use account or full-credit payment for balances below the card minimum');
      if (!/^[a-zA-Z0-9-]{16,80}$/.test(params.purchaseRequestId || '')) throw new Error('Purchase request identifier required');
    } else if (metadata?.event_id || voucherRequested || trainingFundRequested || metadata?.ticket_class_id) {
      const eventId = metadata?.event_id;
      if (!eventId) throw new Error('event_id is required');
      let { data: event, error: eventError } = await supabase
        .from('event')
        .select('id, tenant_id, pricing_config, start_date, waiting_list_enabled')
        .eq('id', eventId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      let donationBookingTable = 'booking';
      if (!eventError && !event && metadata?.payment_type === 'donation') {
        const complexResult = await supabase.from('complex_event')
          .select('id, tenant_id, waiting_list_enabled').eq('id', eventId).eq('tenant_id', tenantId).maybeSingle();
        event = complexResult.data;
        eventError = complexResult.error;
        donationBookingTable = 'complex_event_booking';
      }
      if (eventError || !event) throw new Error('Event not found');
      if (event.waiting_list_enabled) throw new Error('This event accepts waiting list entries only. No payment is required.');
      if (metadata?.payment_type === 'donation') {
        // A client flag alone must not exempt an unpurchased ticket.
        const { data: booking, error } = await supabase.from(donationBookingTable).select('id')
          .eq('event_id', event.id).eq('tenant_id', tenantId)
          .eq('booking_reference', metadata.booking_reference || '')
          .eq('status', 'confirmed').limit(1);
        if (error) throw new Error('Unable to verify the donation booking');
        if (!booking?.length) {
          const { data: group, error: groupError } = await supabase.from(donationBookingTable).select('id')
            .eq('event_id', event.id).eq('tenant_id', tenantId)
            .eq('booking_group_reference', metadata.booking_reference || '')
            .eq('status', 'confirmed').limit(1);
          if (groupError || !group?.length) throw new Error('A confirmed booking is required for a post-booking donation');
        }
      } else {
        if (params.items != null || metadata?.ticket_class_ids) {
          throw new Error('Simple event payments require one ticket class');
        }
        await enforceAttendeeJobTitles(supabase, tenantId, params.attendees,
          metadata?.tickets_required == null ? null : Number(metadata.tickets_required));
        const [ticket] = assertSimpleTicketsReleased(event, [metadata?.ticket_class_id]);
        await assertSimplePrivateTicketsAccessible({ req, db: supabase, event, ticketIds: [metadata?.ticket_class_id] });
        resolvedTicketId = ticket?.id || null;
        if (!isPrivateTicket(ticket) && ticket?.visibility_mode === 'public_only' && ticket.create_member_records !== true) {
          await assertPublicTicketPurchaser({
            db: supabase, tenantId, purchaserEmail: memberEmail,
            authenticatedMember: await getSessionMember(req),
          });
        }
        const ticketPurchaser = await getSessionMember(req);
        if (params.booking_contract_version === 2) {
          unifiedContract = await prepareUnifiedBookingContract({ db: supabase, tenantId, source: 'booking',
            eventId: event.id, requestId: params.purchase_request_id, memberId: ticketPurchaser?.id,
            purchaser: params.purchaserInfo || params.guestInfo, selection: params.unifiedInvoiceSelection, ticketIds: [resolvedTicketId] });
        }
        if (ticketPurchaser) {
          const verified = await supabase.from('member').select('*')
            .eq('id', ticketPurchaser.id).eq('tenant_id', tenantId).maybeSingle();
          if (verified.error || !verified.data) throw new Error('Unable to verify purchasing member');
          verifiedTicketMember = verified.data;
          if (voucherRequested) {
            let creditOrganization = null;
            if (verified.data.organization_id) {
              const result = await supabase.from('organization').select('*')
                .eq('id', verified.data.organization_id).eq('tenant_id', tenantId).single();
              if (result.error) throw new Error('Unable to verify organization credit authority');
              creditOrganization = result.data;
            }
            await loadBookingVouchers(supabase, { tenantId, member: verified.data,
              organization: creditOrganization, voucherIds: selectedVoucherIds,
              eventStart: event.start_date, currency });
          }
          invoiceAddressPolicy = unifiedContract ? null : await prepareEventInvoiceAddressPolicy({
            db: supabase, tenantId, memberId: verified.data.id, eventId: event.id, source: 'simple',
            selection: params.invoiceAddressSelection, requestId: params.purchase_request_id,
            charge: { amount: Math.round(amount * 100), currency, metadata, selectedVoucherIds, voucherOrderManual, trainingFundAmount },
          });
        }
        if (!unifiedContract && !isPrivateTicket(ticket) && (needsPublicTicketMemberCreation([ticket], ticketPurchaser, tenantId)
          || (!ticketPurchaser&&hasRegistrationAssociation(params.purchaserInfo,[{attendees:params.attendees}])))) {
          await validatePublicTicketSimpleCharge({
            ticket, attendees: params.attendees, tenantId, eventId: event.id,
            discountCode: params.discountCode, amount,
          });
          publicTicketPurchase = await preparePublicTicketPurchase({
            db: supabase, tenantId, eventId: event.id, eventKind: 'simple',
            requestId: params.purchase_request_id,
            purchaser: params.purchaserInfo,
            items: [{ ticket, attendees: params.attendees }],
            authenticatedMember: ticketPurchaser,
          });
        }
      }
      if (voucherRequested || trainingFundRequested) {
        if (!verifiedTicketMember) throw new Error('Sign in to use event credit');
        const paymentPolicy = await loadEventPaymentPolicy(supabase, tenantId);
        assertEventPaymentMethodsAllowed(paymentPolicy, { voucherRequested, trainingFundRequested });
      }
    } else if (!metadata?.program_name) {
      throw new Error('event_id is required');
    }

    // Do not initialize Stripe or create/find a customer until the authoritative
    // event-credit policy gate above has passed.
    const stripe = await getStripeClient(tenantId, 'events');
    if (!stripe) throw new Error('Stripe not configured for this workspace');

    const paymentEmail = programQuote?.memberEmail || invoiceAddressPolicy?.policy.contact.email
      || publicTicketPurchase?.snapshot.purchaser.email || memberEmail;
    let stripeCustomer = null;
    if (paymentEmail) {
      let customerName = publicTicketPurchase
        ? `${publicTicketPurchase.snapshot.purchaser.first_name} ${publicTicketPurchase.snapshot.purchaser.last_name}`
        : undefined;
      if (supabase && !publicTicketPurchase) {
        const { data: memberData } = await supabase
          .from('member')
          .select('first_name, last_name, organization:organization_id(name)')
          .ilike('email', paymentEmail)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        if (memberData) {
          customerName = [memberData.first_name, memberData.last_name].filter(Boolean).join(' ') || undefined;
        }
      }
      stripeCustomer = await findOrCreateStripeCustomer(stripe, {
        email: paymentEmail,
        name: customerName,
        metadata: { tenant_id: tenantId },
      });
    }

    const paymentParameters = {
      amount: programQuote ? programQuote.remainingMinor : Math.round(amount * 100),
      currency: programQuote ? 'gbp' : currency,
      customer: stripeCustomer?.id || undefined,
      receipt_email: paymentEmail || undefined,
      metadata: {
        ...(metadata || {}),
        ...(resolvedTicketId != null
          ? { ticket_class_id: String(resolvedTicketId) }
          : resolvedTicketId === null && metadata?.ticket_class_id === 'default' ? { ticket_class_id: '' } : {}),
        tenant_id: tenantId,
        ...(programQuote ? { program_credit_binding: programQuote.binding,
          program_member_id: programQuote.memberId, program_id: programQuote.programId,
          program_purchase_key: `PROGRAM-${programQuote.memberId}-${params.purchaseRequestId}` } : {}),
        event_invoice_policy_id: invoiceAddressPolicy?.id || '',
        event_invoice_policy_version: invoiceAddressPolicy ? '1' : '',
        event_invoice_member_id: invoiceAddressPolicy ? verifiedTicketMember.id : '',
        member_email: String(paymentEmail || '').trim().toLowerCase(),
        public_ticket_purchase_id: publicTicketPurchase?.id || '',
        ...buildEventCreditSnapshotMetadata({
          voucherIds: selectedVoucherIds,
          voucherOrderManual,
          trainingFundAmount,
        }),
      }
    };
    const paymentIntent = unifiedContract
      ? await createUnifiedBookingPayment({ db: supabase, stripe, contract: unifiedContract, parameters: paymentParameters })
      : invoiceAddressPolicy
      ? await createPolicyPaymentIntent({ db: supabase, stripe, preparation: invoiceAddressPolicy, parameters: paymentParameters })
      : !publicTicketPurchase && !programQuote && metadata?.event_id && metadata?.payment_type !== 'donation'
      ? await createFunnelGuardedLegacyIntent({db:supabase,stripe,tenantId,eventKind:'simple',
        eventId:metadata.event_id,ticketIds:[resolvedTicketId || 'default'],parameters:paymentParameters})
      : await stripe.paymentIntents.create(paymentParameters,
        programQuote ? { idempotencyKey: `program-credit:${tenantId}:${programQuote.memberId}:${params.purchaseRequestId}` }
          : publicTicketPurchase ? { idempotencyKey: `public-ticket:${tenantId}:${publicTicketPurchase.id}` } : undefined);
    if (publicTicketPurchase) {
      await bindPublicTicketPayment(supabase, publicTicketPurchase.id, tenantId, paymentIntent.id);
    }

    return { success: true, clientSecret: paymentIntent.client_secret, paymentIntentId: paymentIntent.id,
      ...(invoiceAddressPolicy?.policy.mode === 'deferred' ? { invoiceDeferred: true } : {}) };
  },

  // Task #1660 — Create a Training Fund top-up purchase.
  // Creates an accounting invoice (Xero/QBO) and either:
  //  - card:    a Stripe PaymentIntent (funds released on confirm), or
  //  - invoice: tracks the amount as PENDING balance until the
  //             reconciliation cron confirms the invoice paid.
  async createTrainingFundPurchase(params, req) {
    if (!supabase) throw new Error('Supabase not configured');

    const ctx = await getTenantContext(req);
    const tenantId = ctx?.tenantId;
    if (!tenantId) throw new Error('Unable to determine workspace context');
    if (!ctx?.memberId) throw new Error('You must be signed in as an organisation member to buy funds');

    const {
      amount,
      paymentMethod,
      purchaseOrderNumber = null,
      poToFollow = false,
      requestKey = null,
    } = params || {};

    const amt = Number(amount);
    const invalidAmount = !Number.isFinite(amt) || amt <= 0 || !Number.isSafeInteger(Math.round(amt * 100))
      || Math.abs(amt * 100 - Math.round(amt * 100)) > 0.000001;

    // Resolve the buying member + their organisation + role.
    const { data: member, error: memberErr } = await supabase
      .from('member')
      .select('id, organization_id, role_id, email, first_name, last_name, tenant_id')
      .eq('id', ctx.memberId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (memberErr || !member) throw new Error('Member record not found');
    if (!member.organization_id) throw new Error('You must belong to an organisation to buy training funds');

    // RBAC gate — commerce.balances.buy-funds.
    if (member.role_id) {
      const { data: role } = await supabase
        .from('role')
        .select('excluded_features')
        .eq('id', member.role_id)
        .maybeSingle();
      const excluded = Array.isArray(role?.excluded_features) ? role.excluded_features : [];
      if (isResourceExcluded(excluded, 'commerce.balances.buy-funds')) {
        const err = new Error('You do not have permission to buy training funds');
        err.statusCode = 403;
        throw err;
      }
    }

    // Load org for invoice contact details.
    const { data: org, error: orgErr } = await supabase
      .from('organization')
      .select('id, name, invoicing_email, training_fund_pending_balance, tenant_id')
      .eq('id', member.organization_id)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (orgErr || !org) throw new Error('Organisation not found');

    const operation = await findTrainingFundOperation({ db: supabase, tenantId, memberId: member.id, requestKey });
    if (invalidAmount || !['card', 'invoice'].includes(paymentMethod)) {
      return { success: false, purchaseNotAccepted: !operation,
        error: invalidAmount ? 'Amount must be positive with at most two decimal places'
          : 'paymentMethod must be "card" or "invoice"' };
    }
    if (operation || trainingFundQueueEnabled()) {
      if (operation && (operation.organization_id !== org.id || Number(operation.amount) !== amt
        || operation.payment_method !== paymentMethod || (operation.purchase_order_number || null) !== (purchaseOrderNumber || null)
        || operation.po_to_follow !== !!poToFollow)) throw new Error('Checkout request already has different purchase details');
      const accepted = operation || await acceptTrainingFundOperation({
        db: supabase, tenantId, member, org, requestKey, amount: amt, paymentMethod,
        purchaseOrderNumber, poToFollow, provider: (await getAccountingProvider(tenantId))?.name,
        addonSettings: await getMembershipAddonSettings(tenantId),
      });
      return continueTrainingFundOperation({ db: supabase, operation: accepted,
        getStripe: id => getStripeClient(id, 'events'),
        getPublishableKey: id => getStripePublishableKeyForTenant(id, 'events') });
    }

    // Resolve accounting provider (Xero/QBO). Hard-fail if none connected.
    const provider = await getAccountingProvider(tenantId);
    if (!provider || provider.name === 'none') {
      throw new Error('No accounting package is connected. Connect Xero or QuickBooks before buying funds.');
    }

    // Create the purchase row first (pending) so we have an id to reference.
    const nowIso = new Date().toISOString();
    const { data: purchase, error: insertErr } = await supabase
      .from('training_fund_purchase')
      .insert({
        tenant_id: tenantId,
        organization_id: org.id,
        amount: amt,
        payment_method: paymentMethod,
        purchase_order_number: purchaseOrderNumber || null,
        po_to_follow: !!poToFollow,
        status: 'pending',
        created_by: member.id,
        created_date: nowIso,
      })
      .select('*')
      .single();
    if (insertErr || !purchase) {
      throw new Error(`Failed to create purchase: ${insertErr?.message || 'unknown error'}`);
    }

    // Create the accounting invoice. Nominal code + VAT come from the
    // Training Fund defaults in Membership Settings (may be empty/null, in
    // which case the provider falls back to its membership defaults).
    const addonSettings = await getMembershipAddonSettings(tenantId);
    const poSuffix = purchaseOrderNumber ? ` (PO: ${purchaseOrderNumber})` : (poToFollow ? ' (PO to follow)' : '');
    let invoice;
    try {
      invoice = await provider.createMembershipInvoice({
        appTenantId: tenantId,
        organizationName: org.name,
        invoicingEmail: org.invoicing_email || null,
        invoicingAddress: null,
        membershipYear: '',
        tierLabel: 'Training Fund',
        finalCost: amt,
        currency: 'GBP',
        reference: purchaseOrderNumber || 'Training Fund top-up',
        vatRate: addonSettings.trainingFundVatRate || null,
        nominalCode: addonSettings.trainingFundNominalCode || null,
        markAsPaid: false,
        stripePaymentIntentId: null,
        invoiceDescription: `Training Fund top-up${poSuffix}`,
      });
    } catch (err) {
      // Preserve the source: the remote outcome may be unknown or queued.
      throw new Error(`Failed to create invoice: ${err.message}`);
    }

    const invoiceColumns = buildInvoiceColumnUpdate(invoice);
    const purchaseUpdate = {
      ...invoiceColumns,
      online_invoice_url: invoice?.onlineInvoiceUrl || invoice?.online_invoice_url || null,
    };

    if (paymentMethod === 'card') {
      // Create a Stripe PaymentIntent. Funds released on confirm.
      const stripe = await getStripeClient(tenantId, 'events');
      if (!stripe) {
        throw new Error('Stripe is not configured for this workspace');
      }

      const memberName = [member.first_name, member.last_name].filter(Boolean).join(' ') || undefined;
      let stripeCustomer = null;
      if (member.email) {
        stripeCustomer = await findOrCreateStripeCustomer(stripe, {
          email: member.email,
          name: memberName,
          metadata: { tenant_id: tenantId },
        });
      }

      const paymentIntent = await stripe.paymentIntents.create({
        amount: Math.round(amt * 100),
        currency: 'gbp',
        customer: stripeCustomer?.id || undefined,
        receipt_email: member.email || undefined,
        metadata: {
          payment_type: 'training_fund_purchase',
          purchase_id: purchase.id,
          tenant_id: tenantId,
          organization_id: org.id,
        },
      });

      purchaseUpdate.stripe_payment_intent_id = paymentIntent.id;
      await supabase
        .from('training_fund_purchase')
        .update(purchaseUpdate)
        .eq('id', purchase.id);

      const publishableKey = await getStripePublishableKeyForTenant(tenantId, 'events');

      return {
        success: true,
        purchaseId: purchase.id,
        paymentMethod: 'card',
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        publishableKey,
      };
    }

    // Invoice method — track the amount as pending balance.
    await supabase
      .from('training_fund_purchase')
      .update(purchaseUpdate)
      .eq('id', purchase.id);

    const { error: pendingErr } = await supabase.rpc('increment_org_training_fund_pending', {
      p_org_id: org.id,
      p_delta: amt,
    });
    if (pendingErr) {
      throw new Error(`Failed to update pending balance: ${pendingErr.message}`);
    }

    return {
      success: true,
      purchaseId: purchase.id,
      paymentMethod: 'invoice',
      invoiceNumber: invoice?.invoiceNumber || invoice?.invoice_number || null,
      onlineInvoiceUrl: purchaseUpdate.online_invoice_url,
    };
  },

  // Task #1660 — Confirm a card Training Fund purchase after Stripe payment.
  // Verifies the PaymentIntent, applies the payment to the accounting
  // invoice, then credits the org's available balance (idempotent).
  async confirmTrainingFundPurchasePayment(params, req) {
    if (!supabase) throw new Error('Supabase not configured');

    const { purchaseId, paymentIntentId } = params || {};
    if (!purchaseId || !paymentIntentId) {
      return { success: false, error: 'Missing purchaseId or paymentIntentId' };
    }

    // Require an authenticated member in a usable tenant context — this is a
    // financial state-transition endpoint and must not be callable anonymously.
    const ctx = await getTenantContext(req);
    const tenantId = ctx?.tenantId;
    if (!tenantId) throw new Error('Unable to determine workspace context');
    if (!ctx?.memberId) throw new Error('You must be signed in to confirm this payment');

    const { data: purchase } = await supabase
      .from('training_fund_purchase')
      .select('*')
      .eq('id', purchaseId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (!purchase) return { success: false, error: 'Purchase not found' };

    // The confirming member must belong to the org that owns the purchase and
    // hold the buy-funds permission.
    const { data: member, error: memberErr } = await supabase
      .from('member')
      .select('id, organization_id, role_id')
      .eq('id', ctx.memberId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (memberErr || !member) throw new Error('Member record not found');
    if (member.organization_id !== purchase.organization_id) {
      const err = new Error('You do not have permission to confirm this payment');
      err.statusCode = 403;
      throw err;
    }
    if (member.role_id) {
      const { data: role } = await supabase
        .from('role')
        .select('excluded_features')
        .eq('id', member.role_id)
        .maybeSingle();
      const excluded = Array.isArray(role?.excluded_features) ? role.excluded_features : [];
      if (isResourceExcluded(excluded, 'commerce.balances.buy-funds')) {
        const err = new Error('You do not have permission to confirm this payment');
        err.statusCode = 403;
        throw err;
      }
    }

    const stripe = await getStripeClient(purchase.tenant_id, 'events');
    if (!stripe) throw new Error('Stripe not configured for this workspace');

    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (paymentIntent.status !== 'succeeded') {
      return { success: false, error: `Payment not confirmed. Status: ${paymentIntent.status}` };
    }

    const metadataMatch = String(paymentIntent.metadata?.purchase_id) === String(purchaseId);
    const storedMatch = purchase.stripe_payment_intent_id === paymentIntentId;
    if (purchase.payment_method !== 'card' || !metadataMatch || !storedMatch
      || paymentIntent.metadata?.tenant_id !== purchase.tenant_id
      || paymentIntent.metadata?.organization_id !== purchase.organization_id
      || paymentIntent.metadata?.payment_type !== 'training_fund_purchase'
      || paymentIntent.currency !== 'gbp' || paymentIntent.amount !== Math.round(Number(purchase.amount) * 100)
      || paymentIntent.amount_received !== Math.round(Number(purchase.amount) * 100)) {
      return { success: false, error: 'Payment verification failed - purchase mismatch' };
    }

    if (purchase.status !== 'pending') {
      return { success: true, message: 'Purchase already processed', purchaseId };
    }

    const paidAt = new Date().toISOString();

    // Existing OFF-rollout behavior: credit remains independently idempotent.
    const invoiceId = purchase.accounting_invoice_id || purchase.xero_invoice_id;
    if (invoiceId) {
      try {
        const provider = purchase.accounting_provider
          ? getAccountingProviderByName(purchase.accounting_provider)
          : await getAccountingProvider(purchase.tenant_id);
        await provider.applyStripePaymentToInvoice({
          appTenantId: purchase.tenant_id,
          xeroInvoiceId: invoiceId,
          invoiceId,
          stripePaymentIntentId: paymentIntentId,
          idempotencyKey: `training-fund-payment:${purchase.tenant_id}:${purchase.id}:${paymentIntentId}`,
        });
      } catch (err) {
        console.error(`[confirmTrainingFundPurchasePayment] Failed to apply payment to invoice for purchase ${purchaseId}: ${err.message}`);
      }
    }

    // Credit the fund (compare-and-set; idempotent).
    const result = await creditTrainingFundForPurchase({
      purchaseId,
      paidAt,
      source: 'stripe_confirm',
    });

    return {
      success: true,
      purchaseId,
      credited: result.credited,
      balanceAfter: result.balanceAfter ?? null,
    };
  },

  async refreshMemberBalance(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { email } = params;
    if (!email) return { error: 'Email required' };

    // Find member in local database
    const { data: member } = await supabase
      .from('member')
      .select('*, organization:organization_id(*)')
      .ilike('email', email)
      .single();

    if (!member) {
      return { error: 'Member not found', searchedEmail: email };
    }

    // Return balance from local organization record
    if (member.organization) {
      return {
        success: true,
        training_fund_balance: member.organization.training_fund_balance || 0,
        organization_name: member.organization.name
      };
    }

    return { success: true, training_fund_balance: 0 };
  },

  async syncMemberFromCRM() {
    return { success: true, message: 'Use validateMember instead for CRM sync' };
  },

  async generateMemberHandles(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { member_email, member_id, generate_all } = params;

    const generateHandle = (firstName, lastName) => {
      const first = (firstName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const last = (lastName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const random = Math.random().toString(36).substring(2, 6);
      return `${first}${last}${random}`;
    };

    if (generate_all) {
      const { data: members } = await supabase
        .from('member')
        .select('id, first_name, last_name, handle')
        .is('handle', null);

      if (!members || members.length === 0) {
        return { success: true, message: 'No members without handles found', updated: 0 };
      }

      let updated = 0;
      for (const member of members) {
        const handle = generateHandle(member.first_name, member.last_name);
        await supabase
          .from('member')
          .update({ handle })
          .eq('id', member.id);
        updated++;
      }

      return { success: true, message: `Generated handles for ${updated} members`, updated };
    }

    let memberId = member_id;
    if (!memberId && member_email) {
      const { data: member } = await supabase
        .from('member')
        .select('id, first_name, last_name')
        .ilike('email', member_email)
        .single();
      
      if (!member) {
        return { success: false, error: 'Member not found' };
      }
      memberId = member.id;
    }

    if (!memberId) {
      return { success: false, error: 'member_id or member_email required' };
    }

    const { data: member } = await supabase
      .from('member')
      .select('id, first_name, last_name')
      .eq('id', memberId)
      .single();

    if (!member) {
      return { success: false, error: 'Member not found' };
    }

    const handle = generateHandle(member.first_name, member.last_name);
    await supabase
      .from('member')
      .update({ handle })
      .eq('id', member.id);

    return { success: true, handle };
  },

  async validateColleague(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { email, memberEmail, organizationId } = params;

    if (!email || !organizationId) {
      return { valid: false, error: 'Missing required parameters' };
    }

    // Get the organization and tenant for dynamic messaging
    const { data: targetOrg } = await supabase
      .from('organization')
      .select('*, tenant:tenant_id(name)')
      .eq('id', organizationId)
      .single();
    
    const tenantName = targetOrg?.tenant?.name || 'We';

    // Check if colleague already exists as a member in the local database
    const { data: existingMember } = await supabase
      .from('member')
      .select('id, email, first_name, last_name, organization_id')
      .ilike('email', email)
      .maybeSingle();

    if (existingMember) {
      // Check if member belongs to the same organization
      if (existingMember.organization_id !== organizationId) {
        return {
          valid: false,
          status: 'wrong_organization',
          error: `A ticket will be sent shortly. This email address cannot be verified, ${tenantName} will be in touch.`
        };
      }

      return {
        valid: true,
        status: 'verified',
        first_name: existingMember.first_name,
        last_name: existingMember.last_name,
        member_id: existingMember.id
      };
    }

    // Check email domain against organization's allowed domains
    const emailDomain = email.split('@')[1]?.toLowerCase();
    if (!emailDomain) {
      return { valid: false, status: 'invalid_email', error: 'Invalid email format' };
    }

    if (targetOrg?.email_domains) {
      const orgDomains = targetOrg.email_domains.map(d => d.toLowerCase());
      if (orgDomains.includes(emailDomain)) {
        return {
          valid: true,
          status: 'domain_match',
          message: 'Email domain matches organization'
        };
      }
    }

    return {
      valid: true,
      status: 'external',
      message: `A ticket will be sent shortly. This email address cannot be verified, ${tenantName} will be in touch.`
    };
  },

  async createBooking(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const {
      eventId,
      memberEmail,
      attendees,
      registrationMode,
      numberOfLinks = 0,
      programTag: submittedProgramTag,
      thirdPartyConsent = null
    } = params;

    if (!eventId || !memberEmail) {
      return { success: false, error: 'Missing required parameters: eventId and memberEmail' };
    }
    const requestTenant = await resolveTenantFromRequest(req);
    if (!requestTenant) return { success: false, error: 'Event not found' };
    const purchaser = await getSessionMember(req);
    if (!purchaser?.id) throw new Error('Sign in to use programme tickets');
    await enforceAttendeeJobTitles(supabase, requestTenant.id, attendees);

    // Use case-insensitive email lookup
    const normalizedEmail = memberEmail.toLowerCase();
    console.log('[createBooking] Looking up member with email:', normalizedEmail);
    
    const { data: member, error: memberError } = await supabase
      .from('member')
      .select('*')
      .eq('id', purchaser.id)
      .eq('tenant_id', requestTenant.id)
      .maybeSingle();

    if (memberError) {
      console.error('[createBooking] Member query error:', memberError);
      return { success: false, error: 'Database error looking up member' };
    }

    if (!member) {
      console.log('[createBooking] Member not found for email:', normalizedEmail);
      return { success: false, error: 'Member not found' };
    }
    
    console.log('[createBooking] Found member:', member.id, member.email);
    const attemptId = params.registrationAttemptId;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(attemptId || '')) {
      throw new Error('A stable programme registration attempt identifier is required');
    }
    const ownerType = params.programTicketOwner || (member.organization_id ? 'organization' : 'member');
    if (!['member', 'organization'].includes(ownerType)) throw new Error('Invalid programme entitlement owner');
    const registrationFingerprint = programRegistrationFingerprint({
      tenantId: requestTenant.id, memberId: member.id, eventId, owner: ownerType, params,
    });
    const bookingReference = `PG-${attemptId}`;
    const { data: priorAttempt, error: attemptError } = await supabase.from('program_registration_attempt')
      .select('member_id,fingerprint,result').eq('tenant_id', requestTenant.id).eq('attempt_id', attemptId).maybeSingle();
    if (attemptError) throw new Error('Unable to verify programme registration attempt');
    if (priorAttempt) {
      if (priorAttempt.member_id !== member.id || priorAttempt.fingerprint !== registrationFingerprint) {
        throw new Error('Programme registration attempt changed');
      }
      for (const booking of priorAttempt.result?.bookings || []) {
        const followUps = await scheduleEventFollowUps(supabase, eventId, { bookingId: booking.id });
        if (followUps.error) console.error('[createBooking] Follow-up replay scheduling:', followUps.error);
      }
      return programRegistrationReplay(priorAttempt.result, bookingReference);
    }

    // Direct event lookup by ID
    const { data: event, error: eventError } = await supabase
      .from('event')
      .select('*')
      .eq('id', eventId)
      .eq('tenant_id', requestTenant.id)
      .maybeSingle();

    if (eventError) {
      console.error('[createBooking] Event query error:', eventError);
      return { success: false, error: 'Database error looking up event' };
    }

    if (!event) {
      console.log('[createBooking] Event not found for id:', eventId);
      return { success: false, error: 'Event not found' };
    }
    
    console.log('[createBooking] Found event:', event.id, event.title);
    if (event.waiting_list_enabled) return { success: false, error: 'This event accepts waiting list entries only. No payment is required.' };

    try {
      if (params.items != null) throw new Error('Simple event bookings require one ticket class');
      assertSimpleTicketsReleased(event, [params.ticketClassId]);
      await assertSimplePrivateTicketsAccessible({ req, db: supabase, event, ticketIds: [params.ticketClassId] });
    } catch (error) {
      return { success: false, error: error.message };
    }

    // Per-event "Members can register others" setting (programme bookings are member-only).
    // Link mode creates unnamed transferable places for others, so it is never self-only.
    if (!membersCanRegisterOthers(event) && !['self', 'colleagues'].includes(registrationMode)) {
      return { success: false, error: REGISTER_OTHERS_DISABLED_MESSAGE };
    }
    const programSelfOnlyError = memberSelfOnlyViolation(event, attendees, member.email || memberEmail);
    if (programSelfOnlyError) return { success: false, error: programSelfOnlyError };

    // Block registration for closed events (event_state or legacy status='closed' when event_state is null, or past registration deadline)
    if (event.event_state === 'closed' || (!event.event_state && event.status === 'closed')) {
      console.log('[createBooking] Blocking registration - event is closed:', eventId);
      return { success: false, error: 'Registration is closed for this event' };
    }

    // Block registration once an admin has started the safe-deletion flow
    // (status='cancelling'). This prevents racing a refund pipeline against
    // a brand-new charge. See task-700 / api/_lib/eventDeletion.js.
    if (event.status === 'cancelling') {
      console.log('[createBooking] Blocking registration - event is being cancelled:', eventId);
      return { success: false, error: 'This event is being cancelled and is no longer accepting bookings' };
    }

    if (event.registration_closes_at && new Date() > new Date(event.registration_closes_at)) {
      console.log('[createBooking] Blocking registration - past registration deadline:', eventId);
      return { success: false, error: 'Registration deadline has passed for this event' };
    }

    const programTag = event.program_tag;
    const ticketsRequired = registrationMode === 'links' ? Number(numberOfLinks)
      : ['self', 'colleagues'].includes(registrationMode) && Array.isArray(attendees) ? attendees.length : 0;
    if (!Number.isSafeInteger(ticketsRequired) || ticketsRequired < 1 || ticketsRequired > 10000) {
      throw new Error('Invalid programme booking quantity');
    }
    if (!programTag || (submittedProgramTag && submittedProgramTag !== programTag)) {
      return { success: false, error: 'This event does not have a program association' };
    }

    const createdBookings = [];
    const pendingBookings = [];
    const zoomRegistrationResults = [];

    // Helper: Check if event is a Zoom event
    const isZoomEvent = (evt) => {
      if (!evt.location) return false;
      const location = evt.location.toLowerCase();
      return location.includes('zoom.us') || 
             (location.startsWith('online') && location.includes('zoom'));
    };

    // Helper: Extract Zoom URL from location
    const extractZoomUrl = (location) => {
      if (!location) return null;
      const urlMatch = location.match(/https?:\/\/[^\s]+zoom[^\s]*/i);
      return urlMatch ? urlMatch[0] : null;
    };

    // Helper: Extract Zoom webinar ID from URL
    const extractZoomWebinarId = (url) => {
      if (!url) return null;
      // Match patterns like /j/82859217632 or /w/82859217632
      const match = url.match(/\/[jw]\/(\d+)/);
      return match ? match[1] : null;
    };

    // Helper: Find webinar by event location
    const findWebinarByLocation = async (eventLocation) => {
      console.log('[createBooking] Event location:', eventLocation);
      
      const zoomUrl = extractZoomUrl(eventLocation);
      console.log('[createBooking] Extracted Zoom URL:', zoomUrl);
      
      if (!zoomUrl) {
        console.log('[createBooking] Could not extract Zoom URL from location');
        return null;
      }
      
      // Extract Zoom webinar ID from the URL for more reliable matching
      const eventWebinarId = extractZoomWebinarId(zoomUrl);
      console.log('[createBooking] Extracted webinar ID from event:', eventWebinarId);
      
      // Fetch all webinars (scheduled and synced)
      const { data: webinars, error } = await supabase
        .from('zoom_webinar')
        .select('*');
      
      if (error || !webinars) {
        console.error('[createBooking] Error fetching webinars:', error);
        return null;
      }
      
      console.log('[createBooking] Found', webinars.length, 'webinars in database');
      
      // Log all webinars for debugging
      webinars.forEach((w, i) => {
        console.log(`[createBooking] Webinar ${i+1}: id=${w.id}, zoom_id=${w.zoom_webinar_id}, status=${w.status}, join_url=${w.join_url?.substring(0, 50)}...`);
      });
      
      // Try to match by webinar ID first (most reliable)
      if (eventWebinarId) {
        const matchByZoomId = webinars.find(w => w.zoom_webinar_id?.toString() === eventWebinarId);
        if (matchByZoomId) {
          console.log('[createBooking] Found webinar by Zoom ID match:', matchByZoomId.id, matchByZoomId.topic);
          return matchByZoomId;
        }
        
        // Also check join_url for the ID
        const matchByJoinUrlId = webinars.find(w => {
          const joinUrlId = extractZoomWebinarId(w.join_url);
          return joinUrlId === eventWebinarId;
        });
        if (matchByJoinUrlId) {
          console.log('[createBooking] Found webinar by join_url ID match:', matchByJoinUrlId.id, matchByJoinUrlId.topic);
          return matchByJoinUrlId;
        }
      }
      
      // Fallback: Try URL substring matching
      const normalizeUrl = (url) => url.replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase();
      const normalizedZoomUrl = normalizeUrl(zoomUrl);
      
      const matchingWebinar = webinars.find((w) => {
        if (!w.join_url) return false;
        const normalizedJoinUrl = normalizeUrl(w.join_url);
        return normalizedZoomUrl.includes(normalizedJoinUrl) || normalizedJoinUrl.includes(normalizedZoomUrl);
      });
      
      if (matchingWebinar) {
        console.log('[createBooking] Found matching webinar by URL:', matchingWebinar.id, matchingWebinar.topic);
      } else {
        console.log('[createBooking] No matching webinar found for URL:', zoomUrl);
        console.log('[createBooking] Event webinar ID:', eventWebinarId);
      }
      
      return matchingWebinar || null;
    };

    // Helper: Register attendee with Zoom (uses same logic as /api/zoom/webinars/[id]/registrants)
    const registerWithZoom = async (webinar, attendee) => {
      try {
        // Use the database ID (webinar.id) for logging
        console.log(`[createBooking] registerWithZoom called for webinar db_id=${webinar.id}, zoom_id=${webinar.zoom_webinar_id}`);
        
        if (!webinar.zoom_webinar_id && !webinar.zoom_events_event_id) {
          console.log(`[createBooking] Webinar not synced with Zoom (no zoom_webinar_id)`);
          return { success: false, error: 'Webinar not synced with Zoom' };
        }
        
        if (!isWebinarsPlusWebinar(webinar) && !webinar.registration_required) {
          console.log(`[createBooking] Registration not required for webinar ${webinar.zoom_webinar_id} - skipping`);
          return { success: true, skipped: true, reason: 'Registration not required' };
        }
        
        if (webinar.status !== 'scheduled') {
          console.log(`[createBooking] Webinar status is '${webinar.status}', not 'scheduled'`);
          return { success: false, error: `Webinar status is ${webinar.status}` };
        }
        
        if (new Date(webinar.start_time) <= new Date()) {
          console.log(`[createBooking] Webinar has already started (${webinar.start_time})`);
          return { success: false, error: 'Webinar has already started' };
        }

        if (isWebinarsPlusWebinar(webinar)) {
          const reg = await registerZoomWebinarAttendee(webinar.tenant_id, webinar, attendee);
          if (!reg.success) {
            return { success: false, error: reg.error || 'Zoom Webinars Plus registration failed' };
          }
          return {
            success: true,
            already_registered: Boolean(reg.already_registered),
            registrant_id: reg.ticket_id || reg.registrant_id || null,
            join_url: reg.join_url || null,
          };
        }
        
        console.log(`[createBooking] Getting Zoom access token for tenant ${webinar.tenant_id}...`);
        const token = await getZoomAccessTokenForTenant(webinar.tenant_id);
        console.log(`[createBooking] Got token, registering ${attendee.email} for webinar ${webinar.zoom_webinar_id}`);
        
        const zoomResponse = await fetch(
          `https://api.zoom.us/v2/webinars/${webinar.zoom_webinar_id}/registrants`,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              first_name: attendee.first_name,
              last_name: attendee.last_name,
              email: attendee.email,
              auto_approve: true
            })
          }
        );
        
        console.log(`[createBooking] Zoom API response status: ${zoomResponse.status}`);
        
        if (!zoomResponse.ok) {
          const errorData = await zoomResponse.json().catch(() => ({}));
          console.error(`[createBooking] Zoom registration error for ${attendee.email}:`, JSON.stringify(errorData));
          
          if (errorData.code === 3027) {
            console.log(`[createBooking] ${attendee.email} already registered`);
            return { success: true, already_registered: true };
          }
          
          return { success: false, error: errorData.message || 'Zoom registration failed', code: errorData.code };
        }
        
        const zoomData = await zoomResponse.json();
        console.log(`[createBooking] ✓ Registered ${attendee.email}, registrant_id: ${zoomData.registrant_id}, join_url: ${zoomData.join_url}`);
        
        return { success: true, registrant_id: zoomData.registrant_id, join_url: zoomData.join_url };
      } catch (err) {
        console.error(`[createBooking] Zoom registration exception for ${attendee.email}:`, err.message);
        return { success: false, error: err.message };
      }
    };

    // Determine event type and handle accordingly
    // Priority: 1) Direct zoom_webinar_id link, 2) URL matching fallback, 3) Backstage event
    const eventIsBackstage = !!event.backstage_event_id;
    let eventIsZoom = false;
    let matchingWebinar = null;

    // First, check for direct zoom_webinar_id link (preferred method)
    if (event.zoom_webinar_id && !eventIsBackstage) {
      console.log('[createBooking] Event has direct zoom_webinar_id:', event.zoom_webinar_id);
      
      const { data: webinarById, error: webinarError } = await supabase
        .from('zoom_webinar')
        .select('*')
        .eq('id', event.zoom_webinar_id)
        .single();
      
      if (webinarById && !webinarError) {
        matchingWebinar = webinarById;
        eventIsZoom = true;
        console.log('[createBooking] Found linked webinar:', matchingWebinar.topic, 'zoom_id:', matchingWebinar.zoom_webinar_id);
      } else {
        console.log('[createBooking] Failed to fetch linked webinar:', webinarError?.message);
      }
    }
    // Fallback: Try URL matching if no direct link and location contains zoom.us
    else if (!eventIsBackstage && isZoomEvent(event)) {
      console.log('[createBooking] No direct link, trying URL matching from location:', event.location);
      matchingWebinar = await findWebinarByLocation(event.location);
      eventIsZoom = !!matchingWebinar;
    }

    // Determine booking status based on event type
    let bookingStatus = 'confirmed';
    if (eventIsBackstage) {
      bookingStatus = 'pending_backstage_sync';
    } else if (eventIsZoom && matchingWebinar) {
      bookingStatus = 'confirmed';
    }

    if (registrationMode === 'self' || registrationMode === 'colleagues') {
      const attendeeList = attendees || [];
      // Tenant toggle: when dietary/accessibility collection is disabled,
      // never persist submitted selections (defense in depth).
      const collectOptionsEnabled = await isAttendeeOptionsCollectionEnabled(supabase, event.tenant_id);
      for (let i = 0; i < attendeeList.length; i++) {
        const attendee = attendeeList[i];
        // Find corresponding Zoom registration result
        const zoomResult = zoomRegistrationResults.find(r => r.email === attendee.email);
        
        // Generate unique booking reference for each attendee
        const attendeeBookingRef = attendeeList.length > 1 
          ? `${bookingReference}-${i + 1}` 
          : bookingReference;
        
        const bookingData = {
          event_id: eventId,
          member_id: member.id,
          attendee_email: attendee.email,
          attendee_first_name: attendee.first_name,
          attendee_last_name: attendee.last_name,
          attendee_job_title: attendee.job_title?.trim() || null,
          ticket_price: event.ticket_price || 0,
          booking_reference: attendeeBookingRef,
          booking_group_reference: bookingReference, // Base reference to group all attendees
          status: bookingStatus,
          payment_method: 'program_ticket',
          third_party_consent: (event.pricing_config?.collectThirdPartyConsent === true && typeof thirdPartyConsent === 'boolean') ? thirdPartyConsent : null,
          ...(collectOptionsEnabled ? sanitizeOptionSelections(attendee, event) : EMPTY_OPTION_SELECTIONS),
          created_at: new Date().toISOString()
        };

        // Add Zoom registrant ID if available
        if (zoomResult?.registrant_id) {
          bookingData.zoom_registrant_id = zoomResult.registrant_id;
        }

        pendingBookings.push(bookingData);
      }
    } else if (registrationMode === 'links') {
      for (let i = 0; i < numberOfLinks; i++) {
        const confirmationToken = crypto.randomUUID();
        
        // Generate unique booking reference for each link
        const linkBookingRef = numberOfLinks > 1 
          ? `${bookingReference}-${i + 1}` 
          : bookingReference;

        pendingBookings.push({
            event_id: eventId,
            member_id: member.id,
            attendee_email: '',
            attendee_first_name: '',
            attendee_last_name: '',
            ticket_price: event.ticket_price || 0,
            booking_reference: linkBookingRef,
            booking_group_reference: bookingReference, // Base reference to group all links
            status: 'pending',
            payment_method: 'program_ticket',
            confirmation_token: confirmationToken,
            created_at: new Date().toISOString()
          });
      }
    }

    const { data: consumed, error: consumeError } = await supabase.rpc('consume_program_entitlement', {
      p_tenant_id: requestTenant.id, p_member_id: member.id, p_event_id: event.id,
      p_reference: bookingReference, p_bookings: pendingBookings,
      p_attempt_id: attemptId, p_fingerprint: registrationFingerprint, p_owner_type: ownerType,
    });
    if (consumeError) throw new Error(consumeError.message);
    // The entitlement RPC has committed. Queue future follow-ups independently
    // of confirmation/Zoom side effects; retries preserve claimed/sent history.
    for (const booking of consumed.bookings || []) {
      const followUps = await scheduleEventFollowUps(supabase, eventId, { bookingId: booking.id });
      if (followUps.error) console.error('[createBooking] Follow-up scheduling:', followUps.error);
    }
    // A concurrent retry can have reached the RPC before the first commit.
    // Only the transaction winner performs external registration/email effects.
    if (consumed.replayed) return programRegistrationReplay(consumed, bookingReference);
    createdBookings.push(...consumed.bookings);
    const newBalance = consumed.new_balance;

    // Never register a Zoom attendee before the entitlement transaction commits.
    // Existing Zoom 3027 ("already registered") handling remains in place.
    if (event.zoom_meeting_id && (registrationMode === 'self' || registrationMode === 'colleagues')) {
      const { registerBookingZoomMeeting } = await import('../../_lib/bookingZoomMeeting.js');
      zoomRegistrationResults.push(...await registerBookingZoomMeeting(
        supabase, event, createdBookings, getZoomAccessTokenForTenant));
    }
    // Training agenda-item meetings/webinars with registration on (Zoom setting).
    if (registrationMode === 'self' || registrationMode === 'colleagues') {
      const { registerBookingAgendaZoom } = await import('../../_lib/bookingAgendaZoom.js');
      const agendaZoom = await registerBookingAgendaZoom(supabase, event, createdBookings, getZoomAccessTokenForTenant);
      if (agendaZoom.some(result => !result.success)) console.error('[createBooking] Agenda Zoom registration needs reconciliation');
    }
    if (!event.zoom_meeting_id && eventIsZoom && matchingWebinar && (registrationMode === 'self' || registrationMode === 'colleagues')) {
      for (const attendee of (attendees || [])) {
        const result = await registerWithZoom(matchingWebinar, {
          email: attendee.email, first_name: attendee.first_name || 'Guest', last_name: attendee.last_name || 'Attendee',
        });
        zoomRegistrationResults.push({ email: attendee.email, ...result });
        const booking = createdBookings.find(row => row.attendee_email === attendee.email);
        if (booking && result.registrant_id) {
          const saved = await supabase.from('booking').update({ zoom_registrant_id: result.registrant_id })
            .eq('tenant_id', requestTenant.id).eq('id', booking.id);
          if (saved.error) console.error('[createBooking] Unable to persist Zoom registrant:', saved.error.message);
          else booking.zoom_registrant_id = result.registrant_id;
        }
      }
    }

    // Send confirmation emails using event_email configuration
    const emailResults = [];
    console.log('[createBooking] Sending confirmation emails to attendees...');
    
    for (const booking of createdBookings) {
      const attendee = (attendees || []).find(a => a.email === booking.attendee_email);
      // Get personalized Zoom join URL from registration results if available
      const zoomResult = zoomRegistrationResults.find(r => r.email === booking.attendee_email);
      const personalizedZoomUrl = zoomResult?.join_url || null;
      const results = await sendConfirmationEmailsFromTemplate(eventId, booking, attendee, personalizedZoomUrl);
      emailResults.push(...results);
    }
    
    if (emailResults.length > 0) {
      console.log(`[createBooking] Sent ${emailResults.filter(r => r.success).length}/${emailResults.length} confirmation emails`);
    }

    // Build response based on event type
    const response = {
      success: true,
      booking_reference: bookingReference,
      bookings: createdBookings,
      tickets_used: ticketsRequired,
      remaining_balance: newBalance,
      event_type: eventIsZoom ? 'zoom' : eventIsBackstage ? 'backstage' : 'regular'
    };

    // Add confirmation email results
    if (emailResults.length > 0) {
      response.confirmation_emails = {
        results: emailResults,
        sent: emailResults.filter(r => r.success).length,
        failed: emailResults.filter(r => !r.success).length
      };
    }

    if (eventIsZoom || event.zoom_webinar_id) {
      // Extract webinar ID from location for diagnostics (fallback method)
      const extractedWebinarId = extractZoomWebinarId(event.location);
      
      response.zoom_registration = {
        webinar_found: !!matchingWebinar,
        registrations: zoomRegistrationResults,
        debug: {
          event_zoom_webinar_id: event.zoom_webinar_id || null,
          event_location: event.location,
          extracted_webinar_id: extractedWebinarId,
          webinar_matched_id: matchingWebinar?.zoom_webinar_id || null,
          match_method: event.zoom_webinar_id ? 'direct_link' : (matchingWebinar ? 'url_matching' : 'none')
        }
      };
      if (!matchingWebinar && event.zoom_webinar_id) {
        response.warning = `Zoom webinar not found - event has zoom_webinar_id "${event.zoom_webinar_id}" but fetch failed`;
      } else if (!matchingWebinar) {
        response.warning = `Zoom webinar not found - extracted ID "${extractedWebinarId}" from location "${event.location}"`;
      }
    } else if (eventIsBackstage) {
      response.warning = 'Backstage sync not performed in serverless mode - admin may need to sync manually';
    }

    console.log('[createBooking] Booking complete:', response);
    response.communication_offer = await optionalEventRegistrationConsent(supabase, {
      tenantId: requestTenant.id, eventKind: 'simple', eventId,
      purchaseReference: bookingReference, purchaser: member,
      recoveryNonce: params.communication_nonce,
    });
    return response;
  },

  async checkDuplicateRegistrations(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { eventId, attendeeEmails } = params;
    
    if (!eventId || !attendeeEmails || !Array.isArray(attendeeEmails) || attendeeEmails.length === 0) {
      return { success: true, duplicates: [] };
    }
    
    // Normalize emails to lowercase for comparison
    const normalizedEmails = attendeeEmails.map(email => email.toLowerCase().trim());
    
    // Check for existing confirmed bookings for this event with these attendee emails
    const { data: existingBookings, error } = await supabase
      .from('booking')
      .select('attendee_email, attendee_first_name, attendee_last_name, status')
      .eq('event_id', eventId)
      .in('status', ['confirmed', 'pending'])
      .in('attendee_email', normalizedEmails);
    
    if (error) {
      console.error('[checkDuplicateRegistrations] Error:', error);
      return { success: false, error: error.message };
    }
    
    // Build list of duplicates with attendee info
    const duplicates = existingBookings.map(booking => ({
      email: booking.attendee_email,
      name: `${booking.attendee_first_name || ''} ${booking.attendee_last_name || ''}`.trim() || booking.attendee_email,
      status: booking.status
    }));
    
    return {
      success: true,
      hasDuplicates: duplicates.length > 0,
      duplicates
    };
  },

  async createOneOffEventBooking(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const {
      eventId: requestedEventId,
      memberEmail,
      attendees,
      registrationMode,
      ticketsRequired: requestedTicketsRequired,
      totalCost: requestedTotalCost,
      pricingDetails,
      selectedVoucherIds = [],
      voucherOrderManual = false,
      trainingFundAmount = 0,
      accountAmount = 0,
      purchaseOrderNumber = params.purchase_order_number ?? null,
      poToFollow = false,
      paymentMethod: requestedPaymentMethod = 'account',
      stripePaymentIntentId = null,
      ticketClassId: requestedTicketClassId = params.selectedTicketClassId ?? null,
      ticketClassName = null,
      ticketClassPrice = null,
      isGuestBooking = false,
      guestInfo = null,
      purchaser_info: purchaserInfo = null,
      discountCodeId = null,
      discountCodeAmount = 0,
      donationData = null,
      thirdPartyConsent = null,
      _testMode = false,
      allocationInvitationToken = null
    } = params;
    let eventId = requestedEventId;
    let ticketsRequired = requestedTicketsRequired;
    let totalCost = requestedTotalCost;
    let paymentMethod = requestedPaymentMethod;
    let ticketClassId = requestedTicketClassId;
    let allocationContext = null;
    if (allocationInvitationToken) {
      allocationContext = await resolveAllocationInvitation(supabase, allocationInvitationToken);
      if (allocationContext.eventKind !== 'simple') {
        return { success: false, error: 'Invalid allocation invitation' };
      }
      if (requestedEventId && requestedEventId !== allocationContext.eventId) {
        return { success: false, error: 'Event is fixed by the allocation invitation' };
      }
      if (requestedTicketClassId && String(requestedTicketClassId) !== String(allocationContext.ticketTypeId)) {
        return { success: false, error: 'Ticket type is fixed by the allocation invitation' };
      }
      eventId = allocationContext.eventId;
      ticketClassId = allocationContext.ticketTypeId;
      ticketsRequired = 1;
      totalCost = 0;
      paymentMethod = 'free';
    }

    console.log('[createOneOffEventBooking] Starting booking:', {
      eventId,
      memberEmail,
      ticketsRequired,
      totalCost,
      paymentMethod,
      ticketClassId,
      ticketClassName,
      attendeesReceived: attendees?.length || 0,
      attendeesData: JSON.stringify(attendees),
      isGuestBooking,
      guestInfo: guestInfo ? { email: guestInfo.email, first_name: guestInfo.first_name } : null,
      discountCodeId,
      discountCodeAmount
    });

    // Validate required fields - for guest bookings, require guestInfo instead of memberEmail
    if (!eventId || !ticketsRequired) {
      console.log('[createOneOffEventBooking] VALIDATION FAILED - Missing eventId or ticketsRequired:', { eventId, ticketsRequired });
      return { success: false, error: `Missing required parameters: eventId=${eventId}, ticketsRequired=${ticketsRequired}` };
    }
    
    if (!isGuestBooking && !memberEmail) {
      console.log('[createOneOffEventBooking] VALIDATION FAILED - Member booking without memberEmail');
      return { success: false, error: 'Missing required parameter: memberEmail (for member bookings)' };
    }
    
    if (isGuestBooking && (!guestInfo || !guestInfo.email || !guestInfo.first_name || !guestInfo.last_name)) {
      console.log('[createOneOffEventBooking] VALIDATION FAILED - Guest booking missing guestInfo:', {
        hasGuestInfo: !!guestInfo,
        email: guestInfo?.email,
        first_name: guestInfo?.first_name,
        last_name: guestInfo?.last_name
      });
      return { success: false, error: `Missing required guest information: email=${guestInfo?.email}, first_name=${guestInfo?.first_name}, last_name=${guestInfo?.last_name}` };
    }
    
    // For guest bookings, create attendee from guestInfo if no attendees provided
    let bookingAttendees = attendees;
    if (isGuestBooking && (!attendees || attendees.length === 0)) {
      bookingAttendees = [{
        email: guestInfo.email,
        first_name: guestInfo.first_name,
        last_name: guestInfo.last_name,
        organization: guestInfo.organization,
        registration_association:guestInfo.registration_association,
        phone: guestInfo.phone,
        job_title: guestInfo.job_title,
        dietary_selections: guestInfo.dietary_selections,
        allergy_selections: guestInfo.allergy_selections,
        accessibility_selections: guestInfo.accessibility_selections,
        isGuest: true
      }];
    }
    
    // Validate attendees array
    if (!bookingAttendees || !Array.isArray(bookingAttendees) || bookingAttendees.length === 0) {
      console.error('[createOneOffEventBooking] No attendees provided:', { attendees: bookingAttendees });
      return { success: false, error: 'No attendees provided' };
    }
    if (allocationContext) {
      const attendeeEmail = String(bookingAttendees[0]?.email || '').trim().toLowerCase();
      if (bookingAttendees.length !== 1 || attendeeEmail !== allocationContext.delegateEmail) {
        return { success: false, error: 'Delegate identity is fixed by the allocation invitation' };
      }
    }

    // Get event details first (needed for tenant scoping)
    const requestTenant = await resolveTenantFromRequest(req);
    if (!requestTenant) {
      return { success: false, error: 'Event not found' };
    }
    const { data: event, error: eventError } = await supabase
      .from('event')
      .select('*')
      .eq('id', eventId)
      .eq('tenant_id', requestTenant.id)
      .single();

    if (eventError || !event) {
      console.error('[createOneOffEventBooking] Event query error:', eventError);
      return { success: false, error: 'Event not found' };
    }

    // Completed payments stay idempotent even if a ticket is rescheduled later.
    if (event.waiting_list_enabled) return { success: false, error: 'This event accepts waiting list entries only. No payment is required.' };
    const provisioningTicket = (event.pricing_config?.ticket_classes || []).find(ticket => String(ticket.id) === String(ticketClassId));
    let privateTicketError = null;
    try {
      await assertSimplePrivateTicketsAccessible({ req, db: supabase, event, ticketIds: [ticketClassId], allocationContext });
    } catch (error) {
      privateTicketError = error;
      if (paymentMethod !== 'card' || !stripePaymentIntentId || _testMode) {
        return { success: false, error: error.message };
      }
    }
    // A submitted email is not authentication, even when the event is public.
    // Only genuine guest purchases may proceed without a matching session.
    let bookingSessionMember = null;
    try {
      bookingSessionMember = req ? await getSessionMember(req) : null;
    } catch {
      return { success: false, error: 'Unable to verify booking session' };
    }
    if (!privateTicketError && !isGuestBooking && (!bookingSessionMember
        || (bookingSessionMember.organization?.tenant_id || bookingSessionMember.tenant_id) !== event.tenant_id
        || String(bookingSessionMember.email || '').trim().toLowerCase() !== String(memberEmail || '').trim().toLowerCase())) {
      return { success: false, error: 'You must be logged in as the booking member to register for this event or group' };
    }
    if (provisioningTicket && !isPrivateTicket(provisioningTicket) && !isTicketVisibleToUser({
      ...provisioningTicket,
      // Preserve the simple-event legacy public-ticket representation.
      visibility_mode: provisioningTicket.visibility_mode || (provisioningTicket.is_public === true ? 'members_and_public' : 'members_only'),
    }, !isGuestBooking && !!bookingSessionMember)) {
      return { success: false, error: 'You do not have access to this ticket class' };
    }
    const previousPublicPurchase = params.purchase_request_id && paymentMethod !== PUBLIC_INVOICE_PO
      ? await loadPublicTicketPurchase(supabase, {
        tenantId: event.tenant_id, eventId: event.id, eventKind: 'simple',
        requestId: params.purchase_request_id, allowMissingSchema: !provisioningTicket?.create_member_records,
      }) : null;
    if (stripePaymentIntentId && paymentMethod !== 'card') {
      return { success: false, error: 'A card payment must use its original card checkout; do not pay again.' };
    }
    if (!privateTicketError && !isPrivateTicket(provisioningTicket) && provisioningTicket?.visibility_mode === 'public_only'
        && provisioningTicket.create_member_records !== true && !previousPublicPurchase && paymentMethod !== PUBLIC_INVOICE_PO) {
      await assertPublicTicketPurchaser({
        db: supabase, tenantId: event.tenant_id, purchaserEmail: guestInfo?.email || memberEmail,
        authenticatedMember: await getSessionMember(req),
      });
    }
    let publicTicketPurchase = null;
    const ticketPurchaser = await getSessionMember(req);
    const selectedRegistrationAssociation=!ticketPurchaser&&(hasRegistrationAssociation(params.purchaserInfo||purchaserInfo,[{attendees:bookingAttendees}]) || createsGuestAccounts(provisioningTicket));
    const needsPublicContactCreation = !req.bookingCreditAttempt?.contract && (needsPublicTicketMemberCreation([provisioningTicket], ticketPurchaser, event.tenant_id)||selectedRegistrationAssociation);
    // Completed public purchases replay their immutable original booking.
    if (!privateTicketError && !previousPublicPurchase?.booking_ids?.length) {
      const titleRejection = await checkBookingAttendeeJobTitles({
        db: supabase, tenantId: event.tenant_id, eventId: event.id, attendees: bookingAttendees,
        bookingTable: 'booking',
        paymentIntentId: paymentMethod === 'card' && !_testMode ? stripePaymentIntentId : null,
        purchaserEmail: bookingSessionMember?.email || guestInfo?.email || memberEmail,
        allocationContext,
        paymentService: () => getStripeClient(event.tenant_id, 'events'),
      });
      if (titleRejection) return titleRejection;
    }
    if (!req.bookingCreditAttempt?.contract && !privateTicketError && !isPrivateTicket(provisioningTicket) && (needsPublicContactCreation || previousPublicPurchase)
      && (paymentMethod !== PUBLIC_INVOICE_PO||selectedRegistrationAssociation)) {
      if (!isGuestBooking || selectedVoucherIds.length || Number(trainingFundAmount) || Number(accountAmount)
          || allocationContext || !['card', 'free',...(selectedRegistrationAssociation?[PUBLIC_INVOICE_PO]:[])].includes(paymentMethod) || _testMode) {
        return { success: false, error: 'Public ticket member creation requires a guest card or free checkout without account credits.' };
      }
      publicTicketPurchase = await preparePublicTicketPurchase({
        db: supabase, tenantId: event.tenant_id, eventId: event.id, eventKind: 'simple',
        requestId: params.purchase_request_id, purchaser: params.purchaserInfo || purchaserInfo,
        items: [{ ticket: provisioningTicket || { id: ticketClassId }, attendees: bookingAttendees }],
        authenticatedMember: await getSessionMember(req), resumeExisting: true, registrationMethod:paymentMethod,
      });
      if ((paymentMethod === 'card' && !stripePaymentIntentId)
          || (paymentMethod === 'free' && publicTicketPurchase.stripe_payment_intent_id)) {
        return { success: false, error: 'This checkout requires its original verified payment. Do not pay again.' };
      }
      const replay = await replayPublicTicketBooking(supabase, publicTicketPurchase);
      if (replay) return replay;
      ticketsRequired = bookingAttendees.length;
      if(provisioningTicket)totalCost = publicTicketSimpleBaseTotal(provisioningTicket, ticketsRequired);
    }
    if (paymentMethod === 'card' && stripePaymentIntentId && !_testMode && !publicTicketPurchase) {
      const { data: existingBookings, error } = await supabase.from('booking')
        .select('id, booking_reference, booking_group_reference, attendee_email, status, purchaser_context')
        .eq('tenant_id', event.tenant_id).eq('event_id', event.id)
        .eq('stripe_payment_intent_id', stripePaymentIntentId);
      if (error) return { success: false, error: 'Unable to verify existing payment bookings' };
      if (existingBookings?.length) {
        if (existingBookings.some(booking => booking.purchaser_context?.booking_contract_version === 2)) {
          return { success: false, error: 'This payment requires its original authorised booking contract; do not pay again.' };
        }
        return {
          success: true,
          booking_reference: existingBookings[0].booking_group_reference || existingBookings[0].booking_reference,
          bookings: existingBookings,
          already_processed: true,
          message: 'This payment has already been processed and your booking is confirmed.',
        };
      }
    }
    let ticketReleaseError = null;
    try {
      if (privateTicketError) throw privateTicketError;
      if (params.items != null) throw new Error('Simple event bookings require one ticket class');
      assertSimpleTicketsReleased(event, [ticketClassId], allocationContext);
      await assertSimplePrivateTicketsAccessible({ req, db: supabase, event, ticketIds: [ticketClassId], allocationContext });
      ticketClassId = normalizeSimpleTicketId(event, ticketClassId);
    } catch (error) {
      ticketReleaseError = error;
      if (paymentMethod !== 'card' || !stripePaymentIntentId || _testMode) {
        return { success: false, error: error.message };
      }
    }

    let purchaserContext = null;
    if (paymentMethod === PUBLIC_INVOICE_PO) {
      try {
        const tenant = await resolveTenantFromRequest(req);
        if (!tenant || tenant.id !== event.tenant_id) throw new Error('Event not found');
        if (event.event_state === 'draft' || !['published', 'tbc', 'immediate'].includes(event.status)) {
          throw new Error('Event is not available for public registration');
        }
        if (!isGuestBooking || registrationMode === 'links') throw new Error('Invoice / PO requires public attendee registration');
        purchaserContext = await validatePublicInvoicePo({
          client: supabase, event, authenticatedMember: await getSessionMember(req),
          unifiedContract: req.bookingCreditAttempt?.contract,
          purchaserInfo, stripePaymentIntentId, voucherIds: selectedVoucherIds,
          trainingFundAmount, accountAmount, allocationContext, purchaseOrderNumber,
        });
        if (donationData) throw new Error('Invoice / PO cannot include a payment donation');
        // Never let client prices turn a free ticket into an unpaid receivable.
        const ticket = (event.pricing_config?.ticket_classes || []).find(t => String(t.id) === String(ticketClassId));
        const resolvedPrice = resolveTicketPrice(event.pricing_config, ticketClassId);
        if (!ticket || !resolvedPrice.found) throw new Error('A valid paid ticket class is required');
        const visibility = ticket.visibility_mode || (ticket.is_public === true ? 'members_and_public' : 'members_only');
        if (!['members_and_public', 'public_only'].includes(visibility)) throw new Error('This ticket is not available to public purchasers');
        requirePublicInvoicePoBalance(resolvedPrice.price);
        ticketsRequired = bookingAttendees.length;
        let payableTickets = ticketsRequired;
        const buy = Number(ticket.bogo_buy_quantity);
        const free = Number(ticket.bogo_get_free_quantity);
        if (ticket.offer_type === 'bogo' && buy > 0 && free > 0) {
          const remainder = ticketsRequired % (buy + free);
          payableTickets = Math.floor(ticketsRequired / (buy + free)) * buy
            + (ticket.bogo_logic_type === 'enter_total_pay_less' ? remainder : Math.min(remainder, buy));
        }
        totalCost = resolvedPrice.price * payableTickets;
        if (ticket.offer_type === 'bulk_discount' && Number(ticket.bulk_discount_threshold) > 0
            && ticketsRequired >= Number(ticket.bulk_discount_threshold)) {
          totalCost *= 1 - Math.min(100, Math.max(0, Number(ticket.bulk_discount_percentage) || 0)) / 100;
        }
        totalCost = Math.round(totalCost * 100) / 100;
      } catch (error) {
        return { success: false, error: error.message };
      }
    }

    // Block registration for closed events (event_state or legacy status='closed' when event_state is null, or past registration deadline)
    if (!privateTicketError && (event.event_state === 'closed' || (!event.event_state && event.status === 'closed'))) {
      console.log('[createOneOffEventBooking] Blocking registration - event is closed:', eventId);
      return { success: false, error: 'Registration is closed for this event' };
    }

    // Block registration once an admin has started the safe-deletion flow
    // (status='cancelling'). See task-700 / api/_lib/eventDeletion.js.
    if (!privateTicketError && event.status === 'cancelling') {
      console.log('[createOneOffEventBooking] Blocking registration - event is being cancelled:', eventId);
      return { success: false, error: 'This event is being cancelled and is no longer accepting bookings' };
    }

    if (!privateTicketError && event.registration_closes_at && new Date() > new Date(event.registration_closes_at)) {
      console.log('[createOneOffEventBooking] Blocking registration - past registration deadline:', eventId);
      return { success: false, error: 'Registration deadline has passed for this event' };
    }

    // Get member details (skip for guest bookings)
    let member = null;
    let org = null;
    
    if (!privateTicketError && !isGuestBooking) {
      let memberQuery = supabase
        .from('member')
        .select('*')
        .ilike('email', memberEmail.toLowerCase());
      
      if (event.tenant_id) {
        memberQuery = memberQuery.eq('tenant_id', event.tenant_id);
      }
      
      const { data: memberData, error: memberError } = await memberQuery.maybeSingle();
      
      if (memberError || !memberData) {
        console.error('[createOneOffEventBooking] Member query error:', memberError);
        return { success: false, error: 'Member not found' };
      }
      
      member = memberData;
      if (bookingSessionMember?.id !== member.id) {
        return { success: false, error: 'You must be logged in as the booking member to register' };
      }
      console.log('[createOneOffEventBooking] Member found:', member.id, member.email);
      
      // Get organization if member has one (optional - some members like Alumni may not have an org)
      if (member.organization_id) {
        const { data: orgData, error: orgError } = await supabase
          .from('organization')
          .select('*')
          .eq('id', member.organization_id)
          .single();

        if (!orgError && orgData) {
          org = orgData;
          console.log('[createOneOffEventBooking] Organization found:', org.name);
        } else {
          console.log('[createOneOffEventBooking] Organization lookup failed, proceeding without org:', orgError?.message);
        }
      } else {
        console.log('[createOneOffEventBooking] Member has no organization_id, proceeding without org');
      }
    } else {
      console.log('[createOneOffEventBooking] Guest booking - no member lookup needed');
    }
    if (allocationContext) {
      const { data: allocationOrg, error: allocationOrgError } = await supabase
        .from('organization')
        .select('*')
        .eq('tenant_id', event.tenant_id)
        .eq('id', allocationContext.organizationId)
        .maybeSingle();
      if (allocationOrgError || !allocationOrg) {
        return { success: false, error: 'Allocation organisation not found' };
      }
      if (member?.organization_id && member.organization_id !== allocationOrg.id) {
        return { success: false, error: 'Delegate does not belong to the allocation organisation' };
      }
      org = allocationOrg;
    }

    // Per-event "Members can register others" setting. Member bookings may
    // only include the booking member when it is switched off. Allocation
    // invitations fix their own delegate identity and are not member choices.
    // Raised through the policy block below so a taken card payment is reversed.
    // Enforced from the verified session, never the client-submitted guest flag:
    // a signed-in tenant member is a member booker even when posting as a guest.
    const registerOthersSessionMember = bookingSessionMember
      && (bookingSessionMember.organization?.tenant_id || bookingSessionMember.tenant_id) === event.tenant_id
      ? bookingSessionMember : null;
    const registerOthersMessage = !allocationContext && (registerOthersSessionMember || (!isGuestBooking && member))
      ? memberSelfOnlyViolation(event, bookingAttendees, registerOthersSessionMember?.email || member?.email || memberEmail)
      : null;
    const registerOthersError = registerOthersMessage ? new Error(registerOthersMessage) : null;
    if (registerOthersError) {
      console.log('[createOneOffEventBooking] Blocking registration of others - disabled for event:', eventId);
    }

    const voucherPaymentRequested = paymentMethod === 'voucher'
      || (Array.isArray(selectedVoucherIds) && selectedVoucherIds.length > 0);
    const trainingFundPaymentRequested = paymentMethod === 'training_fund'
      || Number(trainingFundAmount) > 0;
    if (ticketReleaseError || registerOthersError || voucherPaymentRequested || trainingFundPaymentRequested) {
      try {
        if (ticketReleaseError) throw ticketReleaseError;
        if (registerOthersError) throw registerOthersError;
        const paymentPolicy = await loadEventPaymentPolicy(supabase, event.tenant_id);
        assertEventPaymentMethodsAllowed(paymentPolicy, {
          voucherRequested: voucherPaymentRequested,
          trainingFundRequested: trainingFundPaymentRequested,
        });
      } catch (policyError) {
        if (paymentMethod === 'card' && stripePaymentIntentId && !_testMode) {
          const { data: existingPaidBooking } = await supabase
            .from('booking')
            .select('id')
            .eq('tenant_id', event.tenant_id)
            .eq('stripe_payment_intent_id', stripePaymentIntentId)
            .limit(1);
          if (!existingPaidBooking?.length) {
            try {
              const stripe = await getStripeClient(event.tenant_id, 'events');
              if (!stripe) throw new Error('Stripe is not configured for this workspace');
              const paymentIntent = await stripe.paymentIntents.retrieve(stripePaymentIntentId);
              const compensation = await compensateRejectedEventCreditPayment({
                unifiedAuthority: { attempt: req.bookingCreditAttempt, requestedVersion: params.booking_contract_version,
                  source: 'booking', memberId: bookingSessionMember?.id },
                paymentIntent,
                expectedIntentId: stripePaymentIntentId,
                tenantId: event.tenant_id,
                eventId,
                purchaserEmail: member?.email || guestInfo?.email || memberEmail,
                allocationContext,
                expectedCreditSnapshot: (ticketReleaseError || registerOthersError) ? null : {
                  voucherIds: selectedVoucherIds,
                  voucherOrderManual,
                  trainingFundAmount,
                },
                refundSucceeded: () => stripe.refunds.create(
                  { payment_intent: stripePaymentIntentId, reason: 'requested_by_customer' },
                  { idempotencyKey: `event-credit-policy:${event.tenant_id}:${stripePaymentIntentId}` },
                ),
                cancelAuthorization: () => stripe.paymentIntents.cancel(
                  stripePaymentIntentId,
                  {},
                  { idempotencyKey: `event-credit-policy-cancel:${event.tenant_id}:${stripePaymentIntentId}` },
                ),
              });
              if (!compensation.ok) {
                return {
                  success: false,
                  error: `${policyError.message}. The card payment could not be automatically reversed. Please contact support with reference: ${stripePaymentIntentId}`,
                  refund_failed: true,
                  stripe_payment_intent_id: stripePaymentIntentId,
                };
              }
              if (!compensation.compensated) {
                return { success: false, error: policyError.message };
              }
              return {
                success: false,
                error: `${policyError.message}. Your card payment has been automatically ${compensation.action === 'cancelled' ? 'cancelled' : 'refunded'}.`,
                refunded: compensation.action === 'refunded',
                payment_cancelled: compensation.action === 'cancelled',
              };
            } catch (compensationError) {
              return {
                success: false,
                error: `${policyError.message}. The card payment could not be automatically reversed. Please contact support with reference: ${stripePaymentIntentId}`,
                refund_failed: true,
                stripe_payment_intent_id: stripePaymentIntentId,
              };
            }
          }
        }
        return { success: false, error: policyError.message };
      }
    }

    // Task #1519: Group events (member_group_id set) are SELF-ONLY. A caller may
    // only register themselves — no colleagues, external attendees, or buy-N.
    // Reject any booking that attempts to add extra/other attendees.
    if (event.member_group_id) {
      // Only group-only events require active group membership. Public group
      // events retain self-registration and independent ticket eligibility.
      if (event.group_event_public !== true && (isGuestBooking || !member)) {
        console.log('[createOneOffEventBooking] Blocking non-member booking on group event:', eventId);
        return { success: false, error: 'You must be logged in as a member of this event\'s group to book' };
      }
      // SECURITY: `member` above is resolved from the client-supplied
      // memberEmail. For group events the AUTHENTICATED SESSION must be the
      // booker — otherwise anyone could book by submitting a group member's
      // email. Verify the session identity matches the booking member.
      let sessionMemberForGroup = null;
      try {
        sessionMemberForGroup = req ? await getSessionMember(req) : null;
      } catch (e) {
        sessionMemberForGroup = null;
      }
      if (!isGuestBooking && (!sessionMemberForGroup || sessionMemberForGroup.id !== member?.id)) {
        console.log('[createOneOffEventBooking] Blocking group-event booking - session does not match booking member:', {
          eventId,
          sessionMemberId: sessionMemberForGroup?.id || null,
          bookingMemberId: member.id
        });
        return { success: false, error: 'You must be logged in as a member of this event\'s group to book' };
      }
      const isGroupMember = event.group_event_public === true ||
        await isActiveMemberOfGroup(supabase, member.id, event.member_group_id);
      if (!isGroupMember) {
        console.log('[createOneOffEventBooking] Blocking non-group-member booking on group event:', {
          eventId,
          memberId: member.id,
          groupId: event.member_group_id
        });
        return { success: false, error: 'Only members of this event\'s group can book this event. Join the group to attend.' };
      }

      const callerEmail = String(
        (isGuestBooking ? guestInfo?.email : (member?.email || memberEmail)) || ''
      ).trim().toLowerCase();

      if (bookingAttendees.length > 1) {
        console.log('[createOneOffEventBooking] Blocking multi-attendee booking on group event:', eventId);
        return { success: false, error: 'Group events only allow self-registration' };
      }

      const attendeeEmail = String(bookingAttendees[0]?.email || '').trim().toLowerCase();
      if (!callerEmail || attendeeEmail !== callerEmail
          || (isGuestBooking && purchaserInfo?.email && String(purchaserInfo.email).trim().toLowerCase() !== attendeeEmail)) {
        console.log('[createOneOffEventBooking] Blocking registration of another attendee on group event:', {
          eventId,
          callerEmail,
          attendeeEmail
        });
        return { success: false, error: 'Group events only allow self-registration' };
      }
    }

    // Enforce role/member-group ticket access restrictions for one-off events.
    // Mirrors the complex-event booking guard so a ticket marked role_match_only
    // is only purchasable by members whose role OR member group matches.
    if (ticketClassId && event.pricing_config?.ticket_classes) {
      const selectedTicketClass = event.pricing_config.ticket_classes.find(tc => tc.id === ticketClassId);
      if (selectedTicketClass && !isPrivateTicket(selectedTicketClass) && ticketHasAccessRestrictions(selectedTicketClass)
        && !isPurchasedTicketAllocation(allocationContext, event, selectedTicketClass)) {
        const memberGroupIds = bookingSessionMember
          ? await getMemberGroupIdsForMember(supabase, bookingSessionMember.id) : [];
        const allowed = isTicketAccessibleToMember({
          ticketClass: selectedTicketClass,
          isAuthenticated: !!bookingSessionMember,
          organizationTypeViewer: selectedTicketClass.organization_type_enabled
            ? await loadPrivateTicketViewer(req, event.tenant_id, supabase) : null,
          tenantId: event.tenant_id,
          memberRoleId: bookingSessionMember?.role_id,
          memberGroupIds
        });
        if (!allowed) {
          console.log('[createOneOffEventBooking] Member does not match ticket roles/groups:', {
            memberId: bookingSessionMember?.id,
            ticketClassId,
            memberRoleId: bookingSessionMember?.role_id,
            ticketRoleIds: selectedTicketClass.role_ids || [],
            ticketGroupIds: selectedTicketClass.member_group_ids || []
          });
          return { success: false, error: 'You do not have access to this ticket class' };
        }
      }
    }

    // Verify Stripe payment if card payment was used
    let verifiedStripeClient = null;
    let invoicePaymentEvidence = null;
    if (_testMode && paymentMethod === 'card') {
      console.log('[createOneOffEventBooking] TEST MODE - Skipping Stripe payment verification');
    } else if (paymentMethod === 'card' && stripePaymentIntentId) {
      console.log('[createOneOffEventBooking] Verifying Stripe payment:', stripePaymentIntentId);
      
      // Get tenant-scoped Stripe client from event's tenant
      const stripe = await getStripeClient(event.tenant_id, 'events');
      if (!stripe) {
        return { success: false, error: 'Stripe is not configured for this workspace' };
      }
      verifiedStripeClient = stripe;

      try {
        const paymentIntent = await stripe.paymentIntents.retrieve(stripePaymentIntentId, { expand: ['latest_charge'] });
        if (paymentIntent.metadata?.unified_booking_contract_id !== undefined
          || paymentIntent.metadata?.unified_booking_version !== undefined || req.bookingCreditAttempt?.contract) {
          assertUnifiedBookingPaymentAuthority({ paymentIntent, attempt: req.bookingCreditAttempt,
            requestedVersion: params.booking_contract_version, tenantId: event.tenant_id, eventId,
            source: 'booking', memberId: bookingSessionMember?.id });
        }
        
        // Verify payment was successful
        if (paymentIntent.status !== 'succeeded' && paymentIntent.status !== 'requires_capture') {
          console.error('[createOneOffEventBooking] Payment not successful:', paymentIntent.status);
          return { success: false, error: 'Payment has not been completed. Please try again.' };
        }
        if (req.bookingCreditAttempt && (paymentIntent.latest_charge?.refunded
          || Number(paymentIntent.latest_charge?.amount_refunded || 0) > 0)) {
          return { success: false, error: 'This payment has already been refunded; start a new purchase' };
        }
        if (req.bookingCreditAttempt && paymentIntent.status !== 'succeeded') {
          return { success: false, error: 'Payment capture is still pending; retry without making another payment' };
        }

        // Verify payment amount: the frontend charges (remainingBalance + donation) and converts to pence via amount*100.
        // The PaymentIntent was created by our own createStripePaymentIntent endpoint with the correct amount.
        // We verify the PaymentIntent metadata matches this event to prevent cross-event payment reuse.
        // The amount was already validated when the PaymentIntent was created, so we do a loose sanity check
        // rather than a strict recalculation (which is fragile due to voucher/discount server-side revalidation).
        const piMetadata = paymentIntent.metadata || {};
        if (piMetadata.event_invoice_policy_id || piMetadata.event_invoice_member_id) {
          const payingMember = await getSessionMember(req);
          if (!payingMember || payingMember.id !== piMetadata.event_invoice_member_id
            || payingMember.id !== member?.id || isGuestBooking
            || piMetadata.tenant_id !== event.tenant_id || piMetadata.event_id !== eventId) {
            return { success: false, error: 'Payment does not belong to this authenticated purchaser' };
          }
          await assertEventInvoicePaymentOwner({ db: supabase, paymentIntent, tenantId: event.tenant_id,
            eventId, source: 'simple', memberId: payingMember.id });
        }
        if (piMetadata.payment_type === 'donation'
            || (piMetadata.ticket_class_id
              && String(normalizeSimpleTicketId(event, piMetadata.ticket_class_id)) !== String(ticketClassId))) {
          return { success: false, error: 'Payment was created for a different ticket or purpose' };
        }
        if (piMetadata.event_id && piMetadata.event_id !== eventId) {
          console.error('[createOneOffEventBooking] PaymentIntent event_id mismatch:', {
            expected: eventId,
            received: piMetadata.event_id
          });
          return { success: false, error: 'Payment was created for a different event' };
        }
        
        // Sanity check: payment amount should not exceed total cost + donation (converted to pence)
        const donationAmountValue = donationData?.amount || 0;
        const maxReasonableAmount = Math.round((totalCost + donationAmountValue) * 100) + 100;
        
        console.log('[createOneOffEventBooking] Payment amount verification:', {
          totalCost,
          donationAmount: donationAmountValue,
          maxReasonableAmountPence: maxReasonableAmount,
          actualAmountPence: paymentIntent.amount,
          paymentIntentEventId: piMetadata.event_id
        });
        
        if (paymentIntent.amount > maxReasonableAmount) {
          console.error('[createOneOffEventBooking] Payment amount exceeds expected maximum:', {
            maxReasonable: maxReasonableAmount,
            received: paymentIntent.amount
          });
          return { success: false, error: 'Payment amount exceeds expected total' };
        }

        console.log('[createOneOffEventBooking] Stripe payment verified:', paymentIntent.status);
        if (publicTicketPurchase) {
          assertPublicTicketPaymentEvidence(paymentIntent, publicTicketPurchase, event.tenant_id, event.id);
          await bindPublicTicketPayment(supabase, publicTicketPurchase.id, event.tenant_id, paymentIntent.id);
        }
        invoicePaymentEvidence = paymentIntent;
      } catch (stripeError) {
        console.error('[createOneOffEventBooking] Stripe verification error:', stripeError);
        return { success: false, error: 'Failed to verify payment: ' + (stripeError.message || 'Unknown error') };
      }
    }

    // Count-based ticket capacity PRE-CHECK (Task #1758). available_count is a
    // fixed maximum that is never mutated; availability is derived from the count
    // of status='confirmed' bookings per ticket_class_id. This atomically checks
    // there is room for the requested tickets before we take any further action.
    // Unlimited / legacy single-price tickets (no ticketClassId) return ok=true.
    if (ticketClassId && !publicTicketPurchase && !(event.capacity_mode === 'total' && allocationContext)) {
      try {
        const { data: capCheck, error: capError } = await supabase.rpc('check_oneoff_ticket_capacity', {
          p_event_id: eventId,
          p_ticket_class_id: ticketClassId,
          p_requested: bookingAttendees.length,
          p_booking_ids: null
        });
        if (capError) {
          // Best-effort: proceed; the post-verify guard is authoritative.
          console.error('[createOneOffEventBooking] Capacity pre-check RPC error:', capError.message);
        } else if (capCheck && capCheck.ok === false) {
          console.warn('[createOneOffEventBooking] Ticket class sold out at pre-check:', { ticketClassId, capCheck });
          // Refund any Stripe payment already taken, since we are not booking.
          if (stripePaymentIntentId && verifiedStripeClient) {
            try {
              await verifiedStripeClient.refunds.create({
                payment_intent: stripePaymentIntentId,
                reason: 'requested_by_customer'
              });
              return {
                success: false,
                error: 'Sorry, these tickets have just sold out. Your payment has been automatically refunded.',
                sold_out: true,
                refunded: true
              };
            } catch (refundError) {
              console.error('[createOneOffEventBooking] Failed to auto-refund after sold-out pre-check:', refundError.message);
              return {
                success: false,
                error: `These tickets have just sold out and we could not process an automatic refund. Please contact support with reference: ${stripePaymentIntentId}`,
                sold_out: true,
                refund_failed: true,
                stripe_payment_intent_id: stripePaymentIntentId
              };
            }
          }
          return {
            success: false,
            error: 'Sorry, these tickets have just sold out.',
            sold_out: true
          };
        }
      } catch (capErr) {
        console.error('[createOneOffEventBooking] Capacity pre-check exception:', capErr.message);
      }
    }

    // Generate booking reference
    let bookingReference = req.bookingCreditAttempt?.key || (selectedVoucherIds?.length && stripePaymentIntentId
      ? `OOE-${stripePaymentIntentId}`
      : `OOE-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`);
    
    // For guest bookings, skip vouchers and training fund - use full card payment
    let validatedTrainingFundAmount = 0;
    let voucherAmountApplied = 0;
    const voucherDeductions = [];
    let voucherFunding = [];
    let pendingTrainingFundTxId = null;

    // Validate and recompute discount code amount on server side (never trust client amount).
    // IMPORTANT: discount code is applied BEFORE vouchers and training fund so that a
    // percentage discount is calculated against the full ticket price (matching the
    // complex-event booking flow in api/public/complex-event-booking.js).
    let validatedDiscountAmount = 0;
    let validatedDiscountCodeId = null;
    // Captured for deferred usage-tracking writes (only persisted after all
    // downstream validations — role checks, voucher/TF tenant resolution —
    // succeed, so a failed booking does not consume discount usage).
    let validatedDiscountCodeRecord = null;
    let validatedDiscountIsMemberTargeted = false;

    if (discountCodeId) {
      console.log(`[createOneOffEventBooking] Validating discount code ID: ${discountCodeId} for tenant: ${event.tenant_id}`);

      // Validate discount code with tenant scoping for multi-tenant security
      const { data: discountCode, error: discountCodeError } = await supabase
        .from('discount_code')
        .select('*')
        .eq('id', discountCodeId)
        .eq('is_active', true)
        .eq('tenant_id', event.tenant_id) // Ensure code belongs to this tenant
        .maybeSingle();

      if (discountCodeError || !discountCode) {
        console.warn(`[createOneOffEventBooking] Discount code validation failed: ${discountCodeError?.message || 'Not found or inactive'}`);
      } else {
        const isMemberTargetedCode = discountCode.member_id || discountCode.role_id || discountCode.member_group_id;
        let targetEligible = true;

        // SECURITY: For member-targeted codes, verify session identity matches the booking member
        if (isMemberTargetedCode && member?.id && req) {
          try {
            const sessionMember = await getSessionMember(req);
            if (!sessionMember || sessionMember.id !== member.id) {
              console.warn(`[createOneOffEventBooking] Session member ${sessionMember?.id} does not match booking member ${member.id} for member-targeted discount`);
              targetEligible = false;
            }
          } catch (e) {
            console.warn(`[createOneOffEventBooking] Could not verify session for member-targeted discount: ${e.message}`);
            targetEligible = false;
          }
        }

        // Validate organization-targeted restriction at booking time
        if (discountCode.organization_id && targetEligible) {
          if (!org?.id || discountCode.organization_id !== org.id) {
            console.warn(`[createOneOffEventBooking] Discount code targeted to org ${discountCode.organization_id}, but booking org is ${org?.id}`);
            targetEligible = false;
          }
        }

        // Validate event-targeted restriction at booking time
        if (discountCode.event_id && targetEligible) {
          if (!eventId || discountCode.event_id !== eventId) {
            console.warn(`[createOneOffEventBooking] Discount code targeted to event ${discountCode.event_id}, but booking event is ${eventId}`);
            targetEligible = false;
          }
        }

        // Validate member-targeted restrictions at booking time
        if (discountCode.member_id && targetEligible) {
          if (!member?.id || discountCode.member_id !== member.id) {
            console.warn(`[createOneOffEventBooking] Discount code targeted to member ${discountCode.member_id}, but booking member is ${member?.id}`);
            targetEligible = false;
          }
        }
        if (discountCode.role_id && targetEligible) {
          if (!member?.role_id || member.role_id !== discountCode.role_id) {
            console.warn(`[createOneOffEventBooking] Discount code targeted to role ${discountCode.role_id}, but member role is ${member?.role_id}`);
            targetEligible = false;
          }
        }
        if (discountCode.member_group_id && targetEligible) {
          if (!member?.id) {
            targetEligible = false;
          } else {
            const { data: grpAssignment } = await supabase
              .from('member_group_assignment')
              .select('id')
              .eq('member_id', member.id)
              .eq('group_id', discountCode.member_group_id)
              .maybeSingle();
            if (!grpAssignment) {
              console.warn(`[createOneOffEventBooking] Member ${member.id} not in group ${discountCode.member_group_id}`);
              targetEligible = false;
            }
          }
        }

        // For member-targeted codes, check per-member max usage
        if (isMemberTargetedCode && targetEligible && member?.id && discountCode.max_usage_count) {
          const { data: perMemberUsage } = await supabase
            .from('discount_code_usage')
            .select('usage_count')
            .eq('discount_code_id', discountCode.id)
            .eq('member_id', member.id)
            .maybeSingle();
          if (perMemberUsage && perMemberUsage.usage_count >= discountCode.max_usage_count) {
            console.warn(`[createOneOffEventBooking] Member ${member.id} has reached max uses for discount code`);
            targetEligible = false;
          }
        }

        // Check if discount code has expired (use correct column name: expires_at)
        if (!targetEligible) {
          console.warn(`[createOneOffEventBooking] Discount code target eligibility check failed`);
        } else if (discountCode.expires_at && new Date(discountCode.expires_at) < new Date()) {
          console.warn(`[createOneOffEventBooking] Discount code has expired`);
        } else if (!isMemberTargetedCode && discountCode.max_usage_count && discountCode.current_usage_count >= discountCode.max_usage_count) {
          console.warn(`[createOneOffEventBooking] Discount code has reached maximum uses`);
        } else {
          // Compute discount amount server-side against the FULL totalCost (before
          // vouchers and training fund), matching the complex-event flow.
          if (discountCode.type === 'percentage') {
            validatedDiscountAmount = Math.min(
              (totalCost * discountCode.value) / 100,
              totalCost
            );
          } else {
            validatedDiscountAmount = Math.min(discountCode.value, totalCost);
          }

          validatedDiscountCodeId = discountCode.id;
          // Capture for deferred usage-tracking writes (see below, after
          // voucher/TF validations have all passed).
          validatedDiscountCodeRecord = discountCode;
          validatedDiscountIsMemberTargeted = !!isMemberTargetedCode;
          console.log(`[createOneOffEventBooking] Discount code validated: ${discountCode.code}, type=${discountCode.type}, value=${discountCode.value}, computed amount=${validatedDiscountAmount}`);
        }
      }
    }

    // Ceiling for vouchers + training fund is the cost AFTER the discount code is applied.
    const costAfterDiscount = Math.max(0, totalCost - validatedDiscountAmount);
    const missingCardPayment = () => !_testMode && paymentMethod === 'card' && !stripePaymentIntentId
      && Math.round((costAfterDiscount - voucherAmountApplied - validatedTrainingFundAmount) * 100) > 0;
    if (paymentMethod === PUBLIC_INVOICE_PO) {
      try { requirePublicInvoicePoBalance(costAfterDiscount); }
      catch (error) { return { success: false, error: error.message }; }
    }

    if (!isGuestBooking && member) {
      // Server-side role restriction validation for training fund
      const trainingFundAllowedRoles = org?.training_fund_allowed_role_ids || [];
      if (trainingFundAmount > 0 && !org) return { success: false, error: 'Organization required for training fund' };
      if (trainingFundAmount > 0 && trainingFundAllowedRoles.length > 0) {
        if (!member?.role_id || !trainingFundAllowedRoles.includes(member.role_id)) {
          console.warn('[createOneOffEventBooking] Training fund rejected - member role not in allowed list:', {
            memberRoleId: member?.role_id,
            allowedRoles: trainingFundAllowedRoles
          });
          return { success: false, error: 'Your role does not have permission to use the training fund' };
        }
      }

      // Server-side validation: Clamp training fund amount to available balance.
      // Ceiling is the cost AFTER the discount code is applied (matching the new
      // discount-first order). See comment above the discount block.
      validatedTrainingFundAmount = Math.min(
        Math.max(0, trainingFundAmount || 0),
        org?.training_fund_balance || 0,
        costAfterDiscount
      );
      
      // Process voucher deductions if any - with ownership validation
      if (selectedVoucherIds && selectedVoucherIds.length > 0) {
        const eligibleVouchers = await loadBookingVouchers(supabase, {
          tenantId: event.tenant_id, member, organization: org,
          voucherIds: selectedVoucherIds, eventStart: event.start_date,
        });

        // First-expiry-first-used: by default, apply vouchers in earliest-
        // expiry order (then earliest allocation date). If the caller
        // explicitly requested a manual order (voucherOrderManual), preserve
        // the client-sent order and record the override in the transaction
        // notes/audit trail. Shared logic: api/_lib/voucherOrdering.js.
        const quote = calculateComplexEventCreditQuote({
          totalMinor: Math.round(costAfterDiscount * 100),
          requestedTrainingFundAmount: validatedTrainingFundAmount,
          trainingFundBalance: org?.training_fund_balance || 0,
          requestedVoucherIds: selectedVoucherIds, vouchers: eligibleVouchers,
          voucherOrderManual,
        });
        voucherAmountApplied = quote.voucherMinor / 100;
        voucherDeductions.push(...quote.voucherDeductions.map(a => ({
          voucherId: a.voucherId, amount: a.amountMinor / 100,
        })));
      }

      if (missingCardPayment()) return { success: false, error: 'A completed card payment is required before confirming this booking.' };
      // Process training fund deduction if any (use validated amount)
      if (validatedTrainingFundAmount > 0 && !req.bookingCreditAttempt) {
        const newTrainingFundBalance = org.training_fund_balance - validatedTrainingFundAmount;

        // Resolve a non-null tenant_id BEFORE mutating any balances. Writing a
        // training_fund_transaction with tenant_id = NULL would silently exclude
        // it from /TrainingFundManagement reconciliation while still deducting
        // the org balance. Fail loudly instead.
        const tfTenantId = event.tenant_id || org.tenant_id || null;
        if (!tfTenantId) {
          console.error('[createOneOffEventBooking] Refusing to write training_fund_transaction with NULL tenant_id', {
            eventId: event.id,
            orgId: org.id,
            bookingReference,
          });
          return res.status(500).json({ error: 'Could not resolve workspace context for training fund transaction' });
        }

        await supabase
          .from('organization')
          .update({
            training_fund_balance: newTrainingFundBalance
          })
          .eq('id', org.id);
        
        // Create training fund transaction record in the correct table.
        // booking_id is left null here and updated after bookings are inserted (below).
        const { data: tfTxRow, error: tfTxError } = await supabase
          .from('training_fund_transaction')
          .insert({
            organization_id: org.id,
            type: 'booking_usage',
            amount: validatedTrainingFundAmount,
            balance_before: org.training_fund_balance,
            balance_after: newTrainingFundBalance,
            reason: `Event booking: ${event.title || 'One-off Event'} (${bookingReference})`,
            created_by: member?.id || null,
            created_date: new Date().toISOString(),
            tenant_id: tfTenantId
          })
          .select('id')
          .single();
        
        if (tfTxError) {
          console.error('[createOneOffEventBooking] Failed to create training fund transaction:', tfTxError.message);
        } else {
          console.log('[createOneOffEventBooking] Training fund transaction created successfully');
          pendingTrainingFundTxId = tfTxRow?.id || null;
        }
      }
    }

    // Deferred discount-code usage tracking. We only persist usage increments
    // AFTER voucher/training-fund role checks and tenant-resolution guards
    // above have passed, so a request that aborts on those checks does not
    // consume discount usage (matches pre-task-899 tracking semantics).
    if (validatedDiscountCodeId && validatedDiscountCodeRecord && !req.bookingCreditAttempt) {
      const discountCode = validatedDiscountCodeRecord;
      const isMemberTargetedCode = validatedDiscountIsMemberTargeted;

      // Increment current_usage_count for non-member-targeted codes
      // (member-targeted codes use per-member tracking in discount_code_usage).
      if (!isMemberTargetedCode) {
        await supabase
          .from('discount_code')
          .update({ current_usage_count: (discountCode.current_usage_count || 0) + 1 })
          .eq('id', discountCode.id)
          .eq('tenant_id', event.tenant_id);
      }

      // Track usage in discount_code_usage table for reporting (requires organization)
      if (org?.id) {
        const { data: existingUsage } = await supabase
          .from('discount_code_usage')
          .select('id, usage_count')
          .eq('discount_code_id', discountCode.id)
          .eq('organization_id', org.id)
          .is('member_id', null)
          .maybeSingle();

        if (existingUsage) {
          await supabase
            .from('discount_code_usage')
            .update({ usage_count: (existingUsage.usage_count || 0) + 1 })
            .eq('id', existingUsage.id);
          console.log(`[createOneOffEventBooking] Updated discount_code_usage for org ${org.id}: count=${(existingUsage.usage_count || 0) + 1}`);
        } else {
          const { error: usageError } = await supabase
            .from('discount_code_usage')
            .insert({
              discount_code_id: discountCode.id,
              organization_id: org.id,
              usage_count: 1,
              tenant_id: event.tenant_id
            });
          if (usageError) {
            console.error('[createOneOffEventBooking] Failed to create discount_code_usage:', usageError.message);
          } else {
            console.log(`[createOneOffEventBooking] Created discount_code_usage for org ${org.id}`);
          }
        }
      } else {
        console.log(`[createOneOffEventBooking] Skipping discount_code_usage tracking - no organization (guest booking)`);
      }

      // Track per-member usage for member/role/group-targeted codes
      if (isMemberTargetedCode && member?.id) {
        const { data: existingMemberUsage } = await supabase
          .from('discount_code_usage')
          .select('id, usage_count')
          .eq('discount_code_id', discountCode.id)
          .eq('member_id', member.id)
          .maybeSingle();

        if (existingMemberUsage) {
          await supabase
            .from('discount_code_usage')
            .update({ usage_count: (existingMemberUsage.usage_count || 0) + 1 })
            .eq('id', existingMemberUsage.id);
          console.log(`[createOneOffEventBooking] Updated per-member discount_code_usage for member ${member.id}: count=${(existingMemberUsage.usage_count || 0) + 1}`);
        } else {
          const { error: memberUsageError } = await supabase
            .from('discount_code_usage')
            .insert({
              discount_code_id: discountCode.id,
              member_id: member.id,
              organization_id: org?.id || null,
              usage_count: 1,
              tenant_id: event.tenant_id
            });
          if (memberUsageError) {
            console.error('[createOneOffEventBooking] Failed to create per-member discount_code_usage:', memberUsageError.message);
          } else {
            console.log(`[createOneOffEventBooking] Created per-member discount_code_usage for member ${member.id}`);
          }
        }
      }
    }

    // Calculate validated remaining balance after vouchers, training fund, and discount code
    const validatedRemainingBalance = Math.max(0, totalCost - voucherAmountApplied - validatedTrainingFundAmount - validatedDiscountAmount);
    if (req.bookingCreditAttempt && validatedRemainingBalance > 0
      && !['card', 'account', 'invoice', PUBLIC_INVOICE_PO].includes(paymentMethod)) {
      return { success: false, error: 'Selected internal funding does not cover the full booking cost' };
    }
    if (selectedVoucherIds?.length && paymentMethod === 'card' && validatedRemainingBalance > 0
      && (!_testMode && (!invoicePaymentEvidence
        || invoicePaymentEvidence.amount < Math.round((validatedRemainingBalance + donationAmountValue) * 100)))) {
      return { success: false, error: 'Payment does not cover the remaining balance; do not pay again, contact support' };
    }
    if (publicTicketPurchase && (
      (paymentMethod === 'free' && validatedRemainingBalance > 0)
      || (paymentMethod === 'card' && Number(invoicePaymentEvidence?.amount || 0) < Math.round(validatedRemainingBalance * 100))
    )) {
      return { success: false, error: 'Payment does not cover the selected tickets. Do not pay again; contact the event administrator with your purchase reference.', purchase_reference: publicTicketPurchase.id };
    }
    console.log(`[createOneOffEventBooking] Payment breakdown: totalCost=${totalCost}, vouchers=${voucherAmountApplied}, trainingFund=${validatedTrainingFundAmount}, discountCode=${validatedDiscountAmount}, remaining=${validatedRemainingBalance}`);
    if (missingCardPayment()) return { success: false, error: 'A completed card payment is required before confirming this booking.' };
    
    // Create booking records for each attendee
    const createdBookings = [];
    const publicTicketBookingRows = [];
    console.log('[createOneOffEventBooking] About to create bookings for', bookingAttendees.length, 'attendees (isGuestBooking:', isGuestBooking, ')');
    // Tenant toggle: when dietary/accessibility collection is disabled,
    // never persist submitted selections (defense in depth).
    const collectOptionsEnabled = await isAttendeeOptionsCollectionEnabled(supabase, event.tenant_id);

    // Task #3310: attendees who are members in their own right but did not
    // enter a job title get their own member-profile title stored at booking
    // time. Explicitly entered titles always win; non-members stay blank.
    const memberJobTitlesByEmail = await fetchMemberJobTitlesByEmail(
      supabase,
      event.tenant_id,
      bookingAttendees.filter((a) => !(a.job_title || '').trim()).map((a) => a.email)
    );

    for (let i = 0; i < bookingAttendees.length; i++) {
      const attendee = bookingAttendees[i];
      console.log(`[createOneOffEventBooking] Processing attendee ${i + 1}/${bookingAttendees.length}:`, attendee.email);
      // Calculate ticket price - use ticket class price if provided, otherwise from pricing config or total cost
      const ticketPriceValue = allocationContext
        ? 0
        : (paymentMethod === PUBLIC_INVOICE_PO ? totalCost / ticketsRequired
          : (ticketClassPrice || event.pricing_config?.ticketPrice || (totalCost / ticketsRequired)));
      
      // Generate unique booking reference for each attendee (append index if multiple attendees)
      // Keep the base reference in booking_group_reference for grouping all attendees together
      const attendeeBookingRef = bookingAttendees.length > 1 
        ? `${bookingReference}-${i + 1}` 
        : bookingReference;
      
      const bookingData = {
        event_id: event.id,
        member_id: isGuestBooking ? null : member?.id,
        organization_id: allocationContext?.organizationId || (isGuestBooking ? null : org?.id),
        booking_reference: attendeeBookingRef,
        booking_group_reference: bookingReference, // Base reference to group all attendees from same booking session
        attendee_email: attendee.email,
        attendee_first_name: attendee.first_name || attendee.firstName,
        attendee_last_name: attendee.last_name || attendee.lastName,
        status: 'confirmed',
        payment_method: paymentMethod,
        ...(purchaserContext ? { purchaser_context: purchaserContext } : {}),
        ticket_price: ticketPriceValue,
        total_cost: totalCost / ticketsRequired,
        voucher_amount: voucherAmountApplied / ticketsRequired,
        training_fund_amount: validatedTrainingFundAmount / ticketsRequired,
        account_amount: (paymentMethod === 'account' ? validatedRemainingBalance : 0) / ticketsRequired,
        purchase_order_number: purchaseOrderNumber,
        po_to_follow: paymentMethod === 'account' ? poToFollow : false,
        stripe_payment_intent_id: stripePaymentIntentId,
        is_one_off_event: true,
        ticket_class_id: ticketClassId,
        ticket_class_name: paymentMethod === PUBLIC_INVOICE_PO
          ? event.pricing_config.ticket_classes.find(t => String(t.id) === String(ticketClassId))?.name
          : ticketClassName,
        is_guest_booking: isGuestBooking,
        guest_organisation_name: attendee.organization || null,
        attendee_phone: attendee.phone || null,
        attendee_job_title: resolveStoredJobTitle(attendee.job_title, attendee.email, memberJobTitlesByEmail),
        discount_code_id: validatedDiscountCodeId || null,
        discount_code_amount: validatedDiscountAmount > 0 ? validatedDiscountAmount / ticketsRequired : 0,
        third_party_consent: (event.pricing_config?.collectThirdPartyConsent === true && typeof thirdPartyConsent === 'boolean') ? thirdPartyConsent : null,
        ...(collectOptionsEnabled ? sanitizeOptionSelections(attendee, event) : EMPTY_OPTION_SELECTIONS),
        created_at: new Date().toISOString(),
        tenant_id: event.tenant_id
      };

      console.log('[createOneOffEventBooking] Inserting booking:', JSON.stringify(bookingData));
      if (publicTicketPurchase || req.bookingCreditAttempt || event.capacity_mode === 'total') {
        publicTicketBookingRows.push(bookingData);
        continue;
      }
      
      const { data: booking, error: bookingError } = await supabase
        .from('booking')
        .insert(bookingData)
        .select()
        .single();

      if (bookingError) {
        console.error('[createOneOffEventBooking] Booking insert failed:', bookingError);
        
        // If Stripe payment was taken, automatically refund since booking creation failed
        if (stripePaymentIntentId && verifiedStripeClient) {
          try {
            console.log('[createOneOffEventBooking] Auto-refunding Stripe payment due to booking failure:', stripePaymentIntentId);
            await verifiedStripeClient.refunds.create({
              payment_intent: stripePaymentIntentId,
              reason: 'requested_by_customer'
            });
            console.log('[createOneOffEventBooking] Stripe refund issued successfully');
            return { 
              success: false, 
              error: 'We could not complete your booking due to a system error. Your payment has been automatically refunded. Please try again.',
              refunded: true
            };
          } catch (refundError) {
            console.error('[createOneOffEventBooking] Failed to auto-refund:', refundError.message);
            return { 
              success: false, 
              error: `Booking failed and we could not process an automatic refund. Please contact support with reference: ${stripePaymentIntentId}`,
              refund_failed: true,
              stripe_payment_intent_id: stripePaymentIntentId
            };
          }
        }
        
        return { 
          success: false, 
          error: `Failed to create booking: ${bookingError.message || 'Unknown database error'}`,
          details: bookingError
        };
      }
      if (booking) {
        console.log('[createOneOffEventBooking] Booking created:', booking.id);
        createdBookings.push(booking);
      }
    }

    if (event.capacity_mode === 'total' && !publicTicketPurchase && !req.bookingCreditAttempt) {
      const { data: batch, error: batchError } = await supabase.rpc('insert_simple_total_booking_batch', {
        p_event_id: eventId, p_rows: publicTicketBookingRows,
        p_allocation_token_hash: allocationContext ? hashAllocationInviteToken(allocationInvitationToken) : null,
      });
      if (!batchError && Array.isArray(batch)) createdBookings.push(...batch);
      else console.error('[createOneOffEventBooking] Atomic total-capacity batch failed:', batchError?.message);
    }
    if (publicTicketPurchase && !req.bookingCreditAttempt?.contract) {
      const { data: batch, error: batchError } = await supabase.rpc('insert_public_ticket_booking_batch', {
        p_purchase_id: publicTicketPurchase.id, p_rows: publicTicketBookingRows,
      });
      if (batchError || !Array.isArray(batch) || batch.length !== bookingAttendees.length) {
        if (batch?.error === 'capacity_unavailable' || publicTicketPurchase.last_error_code === 'capacity_refund_pending') {
          const compensation = await compensatePublicTicketCapacity(supabase, {
            ...publicTicketPurchase, tenant_id: event.tenant_id, event_id: event.id,
            stripe_payment_intent_id: stripePaymentIntentId,
          }, verifiedStripeClient);
          return { success: false, ...compensation, error: compensation.refunded
            ? 'These tickets are no longer available. Your payment has been refunded.'
            : 'These tickets are no longer available. Any captured payment is queued for automatic refund. Do not pay again.',
          purchase_reference: publicTicketPurchase.id };
        }
        return { success: false, error: 'Unable to complete this booking batch. Retry this checkout without making another payment.', purchase_reference: publicTicketPurchase.id };
      }
      createdBookings.push(...batch);
      bookingReference = batch[0].booking_group_reference || batch[0].booking_reference;
    }
    if (req.bookingCreditAttempt) {
      try {
      const finalized = await finalizeBookingCredit(supabase, req.bookingCreditAttempt, {
        eventId, rows: publicTicketBookingRows, funding: {
          payableMinor: Math.round((costAfterDiscount - validatedTrainingFundAmount) * 100),
          voucherMinor: Math.round(voucherAmountApplied * 100), voucherIds: selectedVoucherIds,
          trainingFundMinor: Math.round(validatedTrainingFundAmount * 100),
          expectedOrganizationId: org?.id || null,
          discountIds: validatedDiscountCodeId ? [validatedDiscountCodeId] : [],
          currency: 'GBP', manualOrder: voucherOrderManual, eventTitle: event.title,
          paymentIntentId: stripePaymentIntentId || null,
          allocationTokenHash: allocationContext ? hashAllocationInviteToken(allocationInvitationToken) : null,
          allocationTicketId: allocationContext ? String(ticketClassId) : null,
          invoiceInput: bookingCreditInvoiceInput({
            event, amount: validatedRemainingBalance,
            currency: event.pricing_config?.ticket_classes?.find(tc => tc.id === ticketClassId)?.currency || 'GBP',
            paymentMethod, paymentIntentId: stripePaymentIntentId, paymentIntent: invoicePaymentEvidence,
            contact: eventInvoiceContact({ source: 'booking', org, member, isGuestBooking, guestInfo, paymentMethod }),
            booker: bookingSessionMember, purchaseOrderNumber, poToFollow,
            lineInput: { event, bookingAttendees, ticketsRequired, ticketClassName, ticketClassPrice,
              ticketClassId, totalCost, voucherAmountApplied, validatedTrainingFundAmount,
              pricingDetails, validatedRemainingBalance },
          }),
        },
      });
      createdBookings.push(...finalized.bookings);
      voucherFunding = finalized.credit.allocations;
      } catch (error) {
        if (error.definitiveRollback && stripePaymentIntentId && verifiedStripeClient) {
          await verifiedStripeClient.refunds.create({ payment_intent: stripePaymentIntentId },
            { idempotencyKey: `booking-credit-failure:${req.bookingCreditAttempt.key}` });
          return { success: false, error: error.message, refunded: true };
        }
        throw error;
      }
    }
    // Check if any bookings were created
    if (createdBookings.length === 0) {
      console.error('[createOneOffEventBooking] No bookings were created');
      
      // If Stripe payment was taken but no bookings created, auto-refund
      if (stripePaymentIntentId && verifiedStripeClient) {
        try {
          console.log('[createOneOffEventBooking] Auto-refunding Stripe payment - no bookings created:', stripePaymentIntentId);
          await verifiedStripeClient.refunds.create({
            payment_intent: stripePaymentIntentId,
            reason: 'requested_by_customer'
          });
          console.log('[createOneOffEventBooking] Stripe refund issued successfully');
          return { 
            success: false, 
            error: 'We could not complete your booking due to a system error. Your payment has been automatically refunded. Please try again.',
            refunded: true
          };
        } catch (refundError) {
          console.error('[createOneOffEventBooking] Failed to auto-refund:', refundError.message);
          return { 
            success: false, 
            error: `Booking failed and we could not process an automatic refund. Please contact support with reference: ${stripePaymentIntentId}`,
            refund_failed: true,
            stripe_payment_intent_id: stripePaymentIntentId
          };
        }
      }
      
      return { success: false, error: 'No bookings were created' };
    }

    // Count-based ticket capacity POST-VERIFY (Task #1758). The pre-check is not
    // sufficient under concurrency: two checkouts can both pass it and then both
    // insert their rows. This atomically confirms our just-inserted rows fit
    // within the fixed maximum (under the same advisory lock); if they do not,
    // the guard DELETES our booking rows (this booking lost the race) and we
    // refund any payment taken (mirrors the no-bookings auto-refund above).
    if (ticketClassId && createdBookings.length > 0 && !publicTicketPurchase && !req.bookingCreditAttempt) {
      let capacityExceeded = false;
      try {
        const { data: capVerify, error: capVerifyError } = await supabase.rpc('check_oneoff_ticket_capacity', {
          p_event_id: eventId,
          p_ticket_class_id: ticketClassId,
          p_requested: createdBookings.length,
          p_booking_ids: createdBookings.map(b => b.id)
        });
        if (capVerifyError) {
          console.error('[createOneOffEventBooking] Capacity post-verify RPC error:', capVerifyError.message);
        } else if (capVerify && capVerify.ok === false) {
          capacityExceeded = true;
          console.warn('[createOneOffEventBooking] Capacity exceeded at post-verify; rows removed by guard:', { ticketClassId, capVerify });
        }
      } catch (capErr) {
        console.error('[createOneOffEventBooking] Capacity post-verify exception:', capErr.message);
      }

      if (capacityExceeded) {
        // The guard already deleted our booking rows under its advisory lock.
        // Best-effort: cancel any reminder emails scheduled for those rows.
        try {
          await supabase
            .from('scheduled_email')
            .delete()
            .in('booking_id', createdBookings.map(b => b.id));
        } catch (cleanupErr) {
          console.error('[createOneOffEventBooking] Failed to clean up scheduled emails after capacity post-verify:', cleanupErr.message);
        }

        if (stripePaymentIntentId && verifiedStripeClient) {
          try {
            await verifiedStripeClient.refunds.create({
              payment_intent: stripePaymentIntentId,
              reason: 'requested_by_customer'
            });
            return {
              success: false,
              error: 'Sorry, these tickets have just sold out. Your payment has been automatically refunded.',
              sold_out: true,
              refunded: true
            };
          } catch (refundError) {
            console.error('[createOneOffEventBooking] Failed to auto-refund after capacity post-verify:', refundError.message);
            return {
              success: false,
              error: `These tickets have just sold out and we could not process an automatic refund. Please contact support with reference: ${stripePaymentIntentId}`,
              sold_out: true,
              refund_failed: true,
              stripe_payment_intent_id: stripePaymentIntentId
            };
          }
        }
        return {
          success: false,
          error: 'Sorry, these tickets have just sold out.',
          sold_out: true
        };
      }
    }

    // Claim only after the post-insert capacity guard. A losing capacity row
    // is deleted by that guard, so claiming earlier would strand its invite.
    if (allocationContext && !req.bookingCreditAttempt && event.capacity_mode !== 'total') {
      const coveredBooking = createdBookings.find((booking) => String(booking.ticket_class_id) === String(ticketClassId));
      if (!coveredBooking) return { success: false, error: 'Booking was not returned for allocation claim' };
      try {
        await claimAllocationInvitation(supabase, allocationInvitationToken, 'simple', coveredBooking.id);
      } catch (claimError) {
        // The booking is ordinary data until the claim succeeds. Delete it on
        // failure; no invitation movement has been consumed yet.
        const { error: deleteError } = await supabase.from('booking').delete().eq('id', coveredBooking.id);
        if (deleteError) throw new Error(`Allocation claim failed and booking rollback failed: ${deleteError.message}`);
        return { success: false, error: claimError.message };
      }
    }
    if (voucherDeductions.length && !req.bookingCreditAttempt) {
      let reservation = null;
      try {
        reservation = await reserveVoucherCredit(supabase, {
          tenantId: event.tenant_id, purchaseKey: bookingReference,
          memberId: member.id, authenticatedMemberId: bookingSessionMember.id,
          voucherIds: selectedVoucherIds,
          payableMinor: Math.round((costAfterDiscount - validatedTrainingFundAmount) * 100),
          manualOrder: voucherOrderManual,
        });
        if (Number(reservation.voucherMinor) !== Math.round(voucherAmountApplied * 100)) {
          throw new Error('Credit balance changed; please review payment');
        }
        await commitVoucherCredit(supabase, { tenantId: event.tenant_id, purchaseKey: bookingReference });
        voucherFunding = reservation.allocations;
      } catch (creditError) {
        // Delete only this attempt's booking rows; never overwrite a voucher
        // balance with an earlier snapshot.
        const { error: rollbackError } = await supabase.from('booking').delete()
          .eq('tenant_id', event.tenant_id).in('id', createdBookings.map(b => b.id));
        if (rollbackError) throw new Error(`Credit failed; booking rollback requires reconciliation: ${rollbackError.message}`);
        let outcome = 'not_started';
        if (stripePaymentIntentId) {
          if (!verifiedStripeClient) throw new Error('Payment outcome requires reconciliation; credit remains reserved');
          await verifiedStripeClient.refunds.create({ payment_intent: stripePaymentIntentId },
            { idempotencyKey: `voucher-failure:${event.tenant_id}:${stripePaymentIntentId}` });
          outcome = 'refunded';
        }
        if (reservation) await releaseVoucherCredit(supabase, {
          tenantId: event.tenant_id, purchaseKey: bookingReference, providerOutcome: outcome,
        });
        return { success: false, error: creditError.message, refunded: outcome === 'refunded' };
      }
    }
    for (const booking of createdBookings) {
      try {
        await scheduleBookingReminderEmails(booking.id, eventId, booking.attendee_email, ticketClassId);
      } catch (err) {
        console.error('[createOneOffEventBooking] Failed to schedule reminders:', err.message);
      }
    }

    // Backfill the booking_id on the training fund transaction now that we
    // have a real booking row to link to (so the report export can resolve
    // the event's internal_reference).
    if (pendingTrainingFundTxId && createdBookings.length > 0) {
      const { error: tfLinkErr } = await supabase
        .from('training_fund_transaction')
        .update({ booking_id: createdBookings[0].id })
        .eq('id', pendingTrainingFundTxId);
      if (tfLinkErr) {
        console.error('[createOneOffEventBooking] Failed to link training fund transaction to booking:', tfLinkErr.message);
      }
    }

    // Meetings and webinars are distinct Zoom resources.
    let zoomRegistrationResults = [];
    if (event.zoom_meeting_id) {
      const { registerBookingZoomMeeting } = await import('../../_lib/bookingZoomMeeting.js');
      zoomRegistrationResults = await registerBookingZoomMeeting(
        supabase, event, createdBookings, getZoomAccessTokenForTenant);
    }
    // Training agenda-item meetings/webinars with registration on (Zoom setting).
    // Kept separate from zoomRegistrationResults: those carry the whole-event join URL.
    {
      const { registerBookingAgendaZoom } = await import('../../_lib/bookingAgendaZoom.js');
      const agendaZoom = await registerBookingAgendaZoom(supabase, event, createdBookings, getZoomAccessTokenForTenant);
      if (agendaZoom.some(result => !result.success)) console.error('[createOneOffEventBooking] Agenda Zoom registration needs reconciliation');
    }
    if (event.zoom_webinar_id && !event.zoom_meeting_id) {
      console.log('[createOneOffEventBooking] Event has zoom_webinar_id:', event.zoom_webinar_id);
      
      // Fetch the webinar details
      const { data: webinar, error: webinarError } = await supabase
        .from('zoom_webinar')
        .select('*')
        .eq('id', event.zoom_webinar_id)
        .single();
      
      if (webinar && !webinarError) {
        console.log('[createOneOffEventBooking] Found webinar:', webinar.topic, 'zoom_id:', webinar.zoom_webinar_id);
        
        // Check if registration is required and webinar is valid for registration
        const isWpWebinar = isWebinarsPlusWebinar(webinar);
        if ((webinar.zoom_webinar_id || webinar.zoom_events_event_id) && (isWpWebinar || webinar.registration_required) && webinar.status === 'scheduled') {
          const webinarStartTime = new Date(webinar.start_time);
          if (webinarStartTime > new Date()) {
            console.log('[createOneOffEventBooking] Registering', bookingAttendees.length, 'attendees with Zoom');
            
            try {
              const zoomToken = isWpWebinar ? null : await getZoomAccessTokenForTenant(event.tenant_id);
              
              // Register each attendee with Zoom
              for (let i = 0; i < bookingAttendees.length; i++) {
                const attendee = bookingAttendees[i];
                console.log(`[createOneOffEventBooking] Registering attendee ${i + 1}/${bookingAttendees.length}: ${attendee.email}`);
                
                try {
                  if (isWpWebinar) {
                    const reg = await registerZoomWebinarAttendee(event.tenant_id, webinar, {
                      first_name: attendee.first_name || attendee.firstName || 'Guest',
                      last_name: attendee.last_name || attendee.lastName || 'Attendee',
                      email: attendee.email,
                    });
                    if (!reg.success) {
                      zoomRegistrationResults.push({
                        email: attendee.email,
                        success: false,
                        error: reg.error || 'Zoom Webinars Plus registration failed',
                      });
                    } else {
                      const registrantId = reg.ticket_id || reg.registrant_id || null;
                      zoomRegistrationResults.push({
                        email: attendee.email,
                        success: true,
                        already_registered: Boolean(reg.already_registered),
                        registrant_id: registrantId,
                        join_url: reg.join_url || null,
                      });
                      if (registrantId) {
                        const attendeeBookingRef = bookingAttendees.length > 1
                          ? `${bookingReference}-${i + 1}`
                          : bookingReference;
                        await supabase
                          .from('booking')
                          .update({ zoom_registrant_id: registrantId })
                          .eq('booking_reference', attendeeBookingRef);
                      }
                    }
                    continue;
                  }
                  const zoomResponse = await fetch(
                    `https://api.zoom.us/v2/webinars/${webinar.zoom_webinar_id}/registrants`,
                    {
                      method: 'POST',
                      headers: {
                        'Authorization': `Bearer ${zoomToken}`,
                        'Content-Type': 'application/json'
                      },
                      body: JSON.stringify({
                        first_name: attendee.first_name || attendee.firstName || 'Guest',
                        last_name: attendee.last_name || attendee.lastName || 'Attendee',
                        email: attendee.email,
                        auto_approve: true
                      })
                    }
                  );
                  
                  console.log(`[createOneOffEventBooking] Zoom API response status: ${zoomResponse.status}`);
                  
                  if (!zoomResponse.ok) {
                    const errorData = await zoomResponse.json().catch(() => ({}));
                    console.error(`[createOneOffEventBooking] Zoom registration error for ${attendee.email}:`, JSON.stringify(errorData));
                    
                    if (errorData.code === 3027) {
                      // Already registered - not an error
                      console.log(`[createOneOffEventBooking] ${attendee.email} already registered`);
                      zoomRegistrationResults.push({ email: attendee.email, success: true, already_registered: true });
                    } else {
                      zoomRegistrationResults.push({ 
                        email: attendee.email, 
                        success: false, 
                        error: errorData.message || 'Zoom registration failed',
                        code: errorData.code 
                      });
                    }
                  } else {
                    const zoomData = await zoomResponse.json();
                    console.log(`[createOneOffEventBooking] ✓ Registered ${attendee.email}, registrant_id: ${zoomData.registrant_id}, join_url: ${zoomData.join_url}`);
                    
                    zoomRegistrationResults.push({ 
                      email: attendee.email, 
                      success: true, 
                      registrant_id: zoomData.registrant_id,
                      join_url: zoomData.join_url 
                    });
                    
                    // Update the booking record with the Zoom registrant ID
                    const attendeeBookingRef = bookingAttendees.length > 1 
                      ? `${bookingReference}-${i + 1}` 
                      : bookingReference;
                    
                    await supabase
                      .from('booking')
                      .update({ zoom_registrant_id: zoomData.registrant_id })
                      .eq('booking_reference', attendeeBookingRef);
                  }
                } catch (zoomErr) {
                  console.error(`[createOneOffEventBooking] Zoom registration exception for ${attendee.email}:`, zoomErr.message);
                  zoomRegistrationResults.push({ email: attendee.email, success: false, error: zoomErr.message });
                }
              }
            } catch (tokenErr) {
              console.error('[createOneOffEventBooking] Failed to get Zoom access token:', tokenErr.message);
              zoomRegistrationResults.push({ error: 'Failed to get Zoom access token', details: tokenErr.message });
            }
          } else {
            console.log('[createOneOffEventBooking] Webinar has already started, skipping registration');
          }
        } else {
          console.log('[createOneOffEventBooking] Webinar registration not required or not scheduled:', {
            zoom_webinar_id: webinar.zoom_webinar_id,
            registration_required: webinar.registration_required,
            status: webinar.status
          });
        }
      } else {
        console.log('[createOneOffEventBooking] Failed to fetch webinar:', webinarError?.message);
      }
    }

    // Register attendees for virtual sessions in complex events (per-session Zoom webinar registration)
    let sessionZoomRegistrationResults = [];
    if (event.is_complex) {
      try {
        let sessionQuery = supabase
          .from('complex_event_session')
          .select('*')
          .eq('event_id', eventId)
          .eq('status', 'scheduled')
          .in('delivery_mode', ['virtual', 'hybrid'])
          .not('zoom_webinar_id', 'is', null);

        if (event.tenant_id) {
          sessionQuery = sessionQuery.eq('tenant_id', event.tenant_id);
        }

        const { data: virtualSessions } = await sessionQuery;

        if (virtualSessions && virtualSessions.length > 0) {
          console.log(`[createOneOffEventBooking] Found ${virtualSessions.length} virtual sessions with Zoom webinars`);

          const bookedTrack = (ticketClassName || '').trim().toLowerCase();

          for (const session of virtualSessions) {
            if (!session.zoom_registration_required) {
              console.log(`[createOneOffEventBooking] Session "${session.title}" does not require registration, skipping`);
              continue;
            }

            if (session.start_time && new Date(session.start_time) <= new Date()) {
              console.log(`[createOneOffEventBooking] Session "${session.title}" has already started, skipping`);
              continue;
            }

            const sessionTrack = (session.track_name || '').trim().toLowerCase();
            if (sessionTrack) {
              if (!bookedTrack || sessionTrack !== bookedTrack) {
                console.log(`[createOneOffEventBooking] Session "${session.title}" track "${session.track_name}" does not match booking track "${ticketClassName || '(none)'}", skipping`);
                continue;
              }
            }

            try {
              const zoomToken = await getZoomAccessTokenForTenant(event.tenant_id);

              for (const attendee of bookingAttendees) {
                try {
                  const zoomResponse = await fetch(
                    `https://api.zoom.us/v2/webinars/${session.zoom_webinar_id}/registrants`,
                    {
                      method: 'POST',
                      headers: {
                        'Authorization': `Bearer ${zoomToken}`,
                        'Content-Type': 'application/json'
                      },
                      body: JSON.stringify({
                        first_name: attendee.first_name || attendee.firstName || 'Guest',
                        last_name: attendee.last_name || attendee.lastName || 'Attendee',
                        email: attendee.email,
                        auto_approve: true
                      })
                    }
                  );

                  if (zoomResponse.ok) {
                    const zoomData = await zoomResponse.json();
                    console.log(`[createOneOffEventBooking] ✓ Registered ${attendee.email} for session "${session.title}", registrant_id: ${zoomData.registrant_id}`);
                    sessionZoomRegistrationResults.push({
                      session_id: session.id,
                      session_title: session.title,
                      email: attendee.email,
                      success: true,
                      registrant_id: zoomData.registrant_id,
                      join_url: zoomData.join_url
                    });
                  } else {
                    const errorData = await zoomResponse.json().catch(() => ({}));
                    if (errorData.code === 3027) {
                      console.log(`[createOneOffEventBooking] ${attendee.email} already registered for session "${session.title}"`);
                      sessionZoomRegistrationResults.push({ session_id: session.id, email: attendee.email, success: true, already_registered: true });
                    } else {
                      console.error(`[createOneOffEventBooking] Session zoom registration error for ${attendee.email}:`, errorData);
                      sessionZoomRegistrationResults.push({ session_id: session.id, email: attendee.email, success: false, error: errorData.message });
                    }
                  }
                } catch (regErr) {
                  console.error(`[createOneOffEventBooking] Session zoom exception for ${attendee.email}:`, regErr.message);
                  sessionZoomRegistrationResults.push({ session_id: session.id, email: attendee.email, success: false, error: regErr.message });
                }
              }
            } catch (tokenErr) {
              console.error('[createOneOffEventBooking] Failed to get token for session registration:', tokenErr.message);
            }
          }
        }
      } catch (sessionErr) {
        console.error('[createOneOffEventBooking] Error fetching complex event sessions:', sessionErr.message);
      }
    }

    // If paying to account, create an account charge record
    // Account charges only apply to account/PO payments (not Stripe)
    if (!isGuestBooking && validatedRemainingBalance > 0 && paymentMethod === 'account' && org) {
      console.log(`[Xero] Creating account charge record for £${validatedRemainingBalance.toFixed(2)}`);
      // NOTE: the table has no `value` column — the amount lives in
      // total_cost_before_discount (a previous version used `value`, which
      // made every insert fail silently because the result was not checked).
      const { error: accountChargeError } = await supabase
        .from('program_ticket_transaction')
        .insert({
          organization_id: org.id,
          tenant_id: event.tenant_id || member?.tenant_id || null,
          transaction_type: 'account_charge',
          program_name: event.title || 'One-off Event', // NOT NULL column
          quantity: ticketsRequired || 1,
          total_cost_before_discount: validatedRemainingBalance,
          booking_reference: bookingReference,
          event_name: event.title || 'One-off Event',
          member_email: memberEmail,
          purchase_order_number: purchaseOrderNumber,
          po_to_follow: poToFollow,
          notes: `Account charge: £${validatedRemainingBalance.toFixed(2)} for ${event.title || 'event'} (PO: ${poToFollow ? 'To follow' : (purchaseOrderNumber || 'N/A')})`
        });
      if (accountChargeError) {
        console.error(`[Xero] Failed to create account charge record: ${accountChargeError.message}`);
      }
    }

    // Decrement available seats for the event (if not unlimited)
    if (!allocationContext && !publicTicketPurchase && !req.bookingCreditAttempt && event.available_seats !== null && event.available_seats !== undefined && !event.is_unlimited_registration) {
      const seatsToDecrement = bookingAttendees.length;
      console.log(`[createOneOffEventBooking] Decrementing ${seatsToDecrement} seats for event ${eventId}`);
      
      try {
        // Try atomic RPC first
        const { data: newSeatCount, error: rpcError } = await supabase
          .rpc('adjust_event_seats', { p_event_id: eventId, p_delta: -seatsToDecrement });
        
        if (rpcError) {
          console.error(`[createOneOffEventBooking] RPC seat decrement failed:`, rpcError.message);
          // Fallback to direct update
          const { data: currentEvent } = await supabase
            .from('event')
            .select('available_seats')
            .eq('id', eventId)
            .single();
          
          if (currentEvent && currentEvent.available_seats !== null) {
            const newSeatCount = Math.max(0, currentEvent.available_seats - seatsToDecrement);
            await supabase.from('event').update({ available_seats: newSeatCount }).eq('id', eventId);
            console.log(`[createOneOffEventBooking] Fallback: Decremented seats to ${newSeatCount}`);
          }
        } else {
          console.log(`[createOneOffEventBooking] Atomically decremented seats, new count: ${newSeatCount}`);
        }
      } catch (rpcErr) {
        console.error(`[createOneOffEventBooking] Seat decrement exception:`, rpcErr.message);
        // Fallback to direct update
        const { data: currentEvent } = await supabase
          .from('event')
          .select('available_seats')
          .eq('id', eventId)
          .single();
        
        if (currentEvent && currentEvent.available_seats !== null) {
          const newSeatCount = Math.max(0, currentEvent.available_seats - seatsToDecrement);
          await supabase.from('event').update({ available_seats: newSeatCount }).eq('id', eventId);
          console.log(`[createOneOffEventBooking] Fallback: Decremented seats to ${newSeatCount}`);
        }
      }
    }

    // NOTE (Task #1758): ticket-class availability is COUNT-BASED. available_count
    // is a fixed maximum (capacity) and is never mutated by bookings — derived
    // availability comes from counting status='confirmed' bookings per
    // ticket_class_id. Capacity is enforced atomically via the
    // check_oneoff_ticket_capacity pre-check / post-verify guard above, so there
    // is no decrement step here.

    // Booking, capacity, allocation and required financial side effects have
    // succeeded. Persist immutable invoice intent before optional notifications.
    // The recovery worker is the sole writer, including its Stripe settlement.
    const memberCreation = publicTicketPurchase ? await completePublicTicketMembers({
      db: supabase, purchase: publicTicketPurchase, tenantId: event.tenant_id,
      bookingIds: createdBookings.map(booking => booking.id),
      paymentStatus: paymentMethod === 'card' ? 'paid' : validatedRemainingBalance === 0 ? 'free' : 'unpaid',
      paymentIntentId: stripePaymentIntentId,
      purchaserInvoicingDetails: paymentMethod === PUBLIC_INVOICE_PO ? purchaserContext?.details || null : null,
    }) : { state: 'not_applicable' };
    const invoiceRecovery = req.bookingCreditAttempt?.contract ? req.bookingCreditAttempt.invoiceRecovery || { status: 'needs_review', queued: false }
      : paymentMethod !== PUBLIC_INVOICE_PO && validatedRemainingBalance > 0
      ? await enqueueCheckoutEventInvoice({
      db: supabase, tenantId: event.tenant_id, source: 'booking',
      bookingGroupReference: bookingReference, event, amount: validatedRemainingBalance,
      currency: event.pricing_config?.ticket_classes?.find(tc => tc.id === ticketClassId)?.currency || 'GBP',
      paymentMethod, paymentIntentId: stripePaymentIntentId, paymentIntent: invoicePaymentEvidence,
      contact: eventInvoiceContact({ source: 'booking', org, member, isGuestBooking, guestInfo, paymentMethod }),
      booker: isGuestBooking ? guestInfo : bookingSessionMember,
      purchaseOrderNumber, poToFollow,
      buildLines: accountCode => simpleEventInvoiceLines({
        event, bookingAttendees, ticketsRequired, ticketClassName, ticketClassPrice,
        ticketClassId, totalCost, voucherAmountApplied, voucherFunding, validatedTrainingFundAmount,
        pricingDetails, validatedRemainingBalance,
      }, accountCode),
      }) : { status: 'not_applicable' };

    // Send confirmation emails using event_email configuration
    const emailResults = [];
    console.log('[createOneOffEventBooking] Sending confirmation emails to attendees...');
    
    for (const booking of createdBookings) {
      const attendee = bookingAttendees.find(a => a.email === booking.attendee_email);
      const zoomResult = zoomRegistrationResults.find(r => r.email === booking.attendee_email);
      const personalizedZoomUrl = zoomResult?.join_url || null;
      const results = await sendConfirmationEmailsFromTemplate(eventId, booking, attendee, personalizedZoomUrl, pricingDetails);
      emailResults.push(...results);
    }
    
    if (emailResults.length > 0) {
      console.log(`[createOneOffEventBooking] Sent ${emailResults.filter(r => r.success).length}/${emailResults.length} confirmation emails`);
    }

    // Subscribe donor to email communication list if donation_config has email_list_key and registrant is a member
    // Trigger on: event has donate mode enabled with a list configured, AND either a donation was made or event is in donate mode
    const hasDonationListConfig = event.donation_config?.enabled && event.donation_config?.email_list_key;
    if (hasDonationListConfig && member?.id) {
      const emailListCategoryId = event.donation_config.email_list_key;
      console.log(`[createOneOffEventBooking] Checking donation email list subscription for member ${member.id}, category: ${emailListCategoryId}`);
      
      try {
        // Validate that the communication category belongs to this event's tenant
        const { data: category, error: catError } = await supabase
          .from('communication_category')
          .select('id')
          .eq('id', emailListCategoryId)
          .eq('tenant_id', event.tenant_id)
          .maybeSingle();

        if (!category || catError) {
          console.warn(`[createOneOffEventBooking] Communication category ${emailListCategoryId} not found for tenant ${event.tenant_id} - skipping subscription`);
        } else {
          const communicationEligibility = await loadMemberCommunicationCategoryEligibility(supabase, {
            tenantId: event.tenant_id,
            memberId: member.id,
          });
          if (!communicationEligibility.eligibleCategoryIds.has(emailListCategoryId)) {
            console.warn(`[createOneOffEventBooking] Member ${member.id} is not eligible for communication category ${emailListCategoryId} - skipping subscription`);
          } else {
            // Check if preference already exists
            const { data: existingPref } = await supabase
                .from('member_communication_preference')
                .select('id, is_subscribed')
                .eq('member_id', member.id)
                .eq('category_id', emailListCategoryId)
                .maybeSingle();

            if (existingPref) {
              if (!existingPref.is_subscribed) {
                await supabase
                  .from('member_communication_preference')
                  .update({ is_subscribed: true })
                  .eq('id', existingPref.id);
                console.log(`[createOneOffEventBooking] Updated existing preference to subscribed for member ${member.id}`);
              } else {
                console.log(`[createOneOffEventBooking] Member ${member.id} already subscribed to list ${emailListCategoryId}`);
              }
            } else {
              await supabase
                .from('member_communication_preference')
                .insert({
                  member_id: member.id,
                  category_id: emailListCategoryId,
                  is_subscribed: true
                });
              console.log(`[createOneOffEventBooking] Created new subscription for member ${member.id} to list ${emailListCategoryId}`);
            }
          }
        }
      } catch (commPrefError) {
        console.error(`[createOneOffEventBooking] Failed to subscribe member to donation email list:`, commPrefError.message);
        // Don't fail the booking, just log the error
      }
    } else if (hasDonationListConfig && !member?.id) {
      const emailListCategoryId = event.donation_config.email_list_key;
      const guestEmail = guestInfo?.email || bookingAttendees?.[0]?.email;
      const guestFirstName = guestInfo?.first_name || bookingAttendees?.[0]?.first_name || null;
      const guestLastName = guestInfo?.last_name || bookingAttendees?.[0]?.last_name || null;

      if (guestEmail) {
        console.log(`[createOneOffEventBooking] Guest booking - subscribing ${guestEmail} to donation email list via email_subscriber`);
        try {
          const { data: category } = await supabase
            .from('communication_category')
            .select('id')
            .eq('id', emailListCategoryId)
            .eq('tenant_id', event.tenant_id)
            .eq('is_active', true)
            .eq('is_public', true)
            .maybeSingle();

          if (category) {
            await supabase
              .from('email_subscriber')
              .upsert({
                tenant_id: event.tenant_id,
                email: guestEmail.toLowerCase(),
                first_name: guestFirstName,
                last_name: guestLastName,
                communication_category_id: emailListCategoryId,
                opted_out: false,
                subscribed_at: new Date().toISOString(),
                updated_at: new Date().toISOString()
              }, {
                onConflict: 'tenant_id,email,communication_category_id'
              });
            console.log(`[createOneOffEventBooking] Guest ${guestEmail} subscribed to donation email list ${emailListCategoryId}`);
          } else {
            console.warn(`[createOneOffEventBooking] Communication category ${emailListCategoryId} not found for tenant ${event.tenant_id} - skipping guest subscription`);
          }
        } catch (guestSubError) {
          console.error(`[createOneOffEventBooking] Failed to subscribe guest to donation email list:`, guestSubError.message);
        }
      } else {
        console.log(`[createOneOffEventBooking] Guest booking but no email available - skipping email list subscription`);
      }
    }

    // If this is a group ticket, create the group booking record with a secure token
    let groupBookingResult = null;
    const selectedTicketClass = event.pricing_config?.ticket_classes?.find(tc => tc.id === ticketClassId);
    if (selectedTicketClass?.is_group_ticket && selectedTicketClass.group_size) {
      try {
        const groupToken = crypto.randomBytes(32).toString('hex');
        const bookerEmail = isGuestBooking ? guestInfo?.email : memberEmail;
        const bookerFirstName = isGuestBooking ? guestInfo?.first_name : (member?.first_name || null);
        const bookerLastName = isGuestBooking ? guestInfo?.last_name : (member?.last_name || null);

        const { data: groupBooking, error: groupError } = await supabase
          .from('event_group_booking')
          .insert({
            tenant_id: event.tenant_id,
            event_id: event.id,
            ticket_class_id: ticketClassId,
            booker_email: bookerEmail?.toLowerCase(),
            booker_first_name: bookerFirstName,
            booker_last_name: bookerLastName,
            token: groupToken,
            status: 'active',
            group_size: selectedTicketClass.group_size,
            stripe_payment_intent_id: stripePaymentIntentId,
            booking_reference: bookingReference,
            payment_method: paymentMethod,
            total_cost: totalCost
          })
          .select()
          .single();

        if (groupError) {
          console.error('[createOneOffEventBooking] Failed to create group booking:', groupError.message);
        } else {
          console.log('[createOneOffEventBooking] Group booking created:', groupBooking.id, 'token:', groupToken.substring(0, 8) + '...');

          // Build the group management URL
          let tenantSlug = null;
          const { data: tenantData } = await supabase
            .from('tenant')
            .select('slug')
            .eq('id', event.tenant_id)
            .single();
          tenantSlug = tenantData?.slug;

          const APP_DOMAIN = process.env.APP_DOMAIN || 'iconn.app';
          let groupUrl;
          if (tenantSlug) {
            groupUrl = `https://${tenantSlug}.${APP_DOMAIN}/group-booking/${groupToken}`;
          } else {
            groupUrl = `${process.env.APP_URL || 'http://localhost:5000'}/group-booking/${groupToken}`;
          }

          groupBookingResult = {
            group_booking_id: groupBooking.id,
            token: groupToken,
            group_url: groupUrl,
            group_size: selectedTicketClass.group_size,
            cutoff_date: selectedTicketClass.group_cutoff_date || null
          };

          // Send group booking management email to the booker
          try {
            const cutoffText = selectedTicketClass.group_cutoff_date
              ? `\n\nPlease note: You must add all participants before ${new Date(selectedTicketClass.group_cutoff_date).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}. After this time, no further changes can be made.`
              : '';

            await sendEmail({
              to: bookerEmail,
              subject: `Your Group Booking for ${event.title} - Add Your Participants`,
              html: `
                <p>Hi ${bookerFirstName || 'there'},</p>
                <p>Thank you for your group booking for <strong>${event.title}</strong>.</p>
                <p>Your booking reference is: <strong>${bookingReference}</strong></p>
                <p>You have <strong>${selectedTicketClass.group_size} places</strong> available in your group. To add your participants, please use the link below:</p>
                <p><a href="${groupUrl}" style="display:inline-block;padding:12px 24px;background-color:#2563eb;color:white;text-decoration:none;border-radius:6px;font-weight:bold;">Manage Your Group</a></p>
                <p>You can return to this link at any time to add or remove people from your group.${cutoffText}</p>
                <p>If you have any questions, please don't hesitate to contact us.</p>
              `,
              tenantId: event.tenant_id
            });
            console.log('[createOneOffEventBooking] Group booking email sent to:', bookerEmail);
          } catch (emailErr) {
            console.error('[createOneOffEventBooking] Failed to send group booking email:', emailErr.message);
          }
        }
      } catch (groupErr) {
        console.error('[createOneOffEventBooking] Group booking creation error:', groupErr.message);
      }
    }

    const response = {
      success: true,
      booking_reference: bookingReference,
      booking_group_reference: bookingReference,
      bookings: createdBookings,
      member_creation: memberCreation,
      payment_details: {
        total_cost: totalCost,
        voucher_amount: voucherAmountApplied,
        training_fund_amount: validatedTrainingFundAmount,
        discount_code_amount: validatedDiscountAmount,
        account_amount: paymentMethod === 'account' ? validatedRemainingBalance : 0,
        card_amount: paymentMethod === 'card' ? validatedRemainingBalance : 0
      },
      xero_invoice: null, // Retain the legacy response field; the durable worker owns creation.
      invoice_recovery: invoiceRecovery,
      group_booking: groupBookingResult
    };

    // Add confirmation email results
    if (emailResults.length > 0) {
      response.confirmation_emails = {
        results: emailResults,
        sent: emailResults.filter(r => r.success).length,
        failed: emailResults.filter(r => !r.success).length
      };
    }

    // Add Zoom registration results if applicable
    if ((event.zoom_webinar_id || event.zoom_meeting_id) && zoomRegistrationResults.length > 0) {
      response.zoom_registration = {
        webinar_id: event.zoom_webinar_id,
        registrations: zoomRegistrationResults,
        all_successful: zoomRegistrationResults.every(r => r.success !== false)
      };
    }

    if (sessionZoomRegistrationResults.length > 0) {
      response.session_zoom_registration = {
        registrations: sessionZoomRegistrationResults,
        all_successful: sessionZoomRegistrationResults.every(r => r.success !== false)
      };
    }

    response.communication_offer = paymentMethod === 'card' && !stripePaymentIntentId ? null : await optionalEventRegistrationConsent(supabase, {
      tenantId: event.tenant_id, eventKind: 'simple', eventId: event.id,
      purchaseReference: bookingReference, purchaser: bookingSessionMember,
      guestIdentity: purchaserInfo?.email ? purchaserInfo : params.purchaserInfo?.email ? params.purchaserInfo : guestInfo,
      allocation: allocationContext,
      recoveryNonce: params.communication_nonce,
    });
    return response;
  },

  async getProgramEntitlements(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    const { tenantId } = await getTenantContext(req);
    const session = await getSessionMember(req);
    if (!tenantId || !session?.id) throw new Error('Sign in to view programme tickets');
    const { data: member, error: memberError } = await supabase.from('member').select('id,organization_id')
      .eq('tenant_id', tenantId).eq('id', session.id).single();
    if (memberError) throw new Error('Member unavailable');
    const { data: personal, error } = await supabase.from('program_member_entitlement').select('program_tag,balance')
      .eq('tenant_id', tenantId).eq('member_id', member.id);
    if (error) throw new Error('Unable to load personal programme entitlements');
    return { personal_balances: Object.fromEntries(personal.map(row => [row.program_tag, Number(row.balance)])) };
  },

  async processProgramTicketPurchase(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    const { tenantId } = await getTenantContext(req);
    const member = await getSessionMember(req);
    if (!tenantId || !member?.id) throw new Error('Sign in to purchase programme tickets');
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(params.purchaseRequestId || '')) throw new Error('Purchase request identifier required');
    const purchaseKey = `PROGRAM-${member.id}-${params.purchaseRequestId}`;
    const existing = await supabase.from('program_credit_purchase').select('result')
      .eq('tenant_id', tenantId).eq('purchase_key', purchaseKey).maybeSingle();
    if (existing.error) throw new Error('Programme credit migration is required');
    if (existing.data) return { ...existing.data.result,
      accounting: await continueProgramVoucherAccounting(supabase, tenantId, purchaseKey) };
    if (params.accountingOnly === true) throw new Error('Completed programme purchase not found; accounting retry cannot create a purchase');
    if (!['card', 'account'].includes(params.paymentMethod)) throw new Error('Unsupported payment method');
    let stripe = null;
    let intent = null;
    if (params.paymentMethod === 'card' && params.stripePaymentIntentId) {
      stripe = await getStripeClient(tenantId, 'events');
      if (!stripe) throw new Error('Verified payment required');
      intent = await stripe.paymentIntents.retrieve(params.stripePaymentIntentId, { expand: ['latest_charge'] });
      if (intent.status !== 'succeeded' || intent.currency !== 'gbp'
        || !intent.latest_charge || typeof intent.latest_charge !== 'object'
        || intent.latest_charge.refunded || Number(intent.latest_charge.amount_refunded || 0) > 0
        || intent.metadata?.tenant_id !== tenantId
        || intent.metadata?.program_purchase_key !== purchaseKey
        || intent.metadata?.program_member_id !== member.id) throw new Error('Payment does not match this programme purchase');
    }
    const refundVerifiedProgramPayment = async () => {
      if (!intent) return;
      await stripe.refunds.create({ payment_intent: intent.id },
        { idempotencyKey: `program-credit-refund:${tenantId}:${intent.id}` });
    };
    let quote;
    try {
      quote = await quoteProgramPurchase(supabase, { tenantId, memberId: member.id, params });
      if (params.paymentMethod === 'card' && quote.remainingMinor > 0 && !intent) throw new Error('Verified payment required');
      if (intent && (intent.amount !== quote.remainingMinor
        || intent.metadata?.program_credit_binding !== quote.binding)) throw new Error('Programme credit or price changed');
    } catch (error) {
      await refundVerifiedProgramPayment();
      return { success: false, error: error.message, refunded: !!intent };
    }
    const { data, error } = await supabase.rpc('complete_program_credit_purchase', {
      p_tenant_id: tenantId, p_purchase_key: purchaseKey, p_quote: quote,
      p_payment_method: params.paymentMethod,
      p_payment_intent_id: stripe ? params.stripePaymentIntentId : null,
      p_purchase_order: params.purchaseOrderNumber || null,
    });
    if (error) {
      // Transaction failure rolls back the reservation, ledger and entitlement.
      // Do not release any uncertain payment/reservation separately.
      if (error.code === 'P0001') {
        await refundVerifiedProgramPayment();
        return { success: false, error: error.message, refunded: !!intent };
      }
      throw new Error(`Programme purchase could not complete; retry the same purchase without paying again: ${error.message}`);
    }
    return { ...data, accounting: await continueProgramVoucherAccounting(supabase, tenantId, purchaseKey) };
  },

  async syncBackstageEventsDeprecated() {
    return { 
      success: false, 
      error: 'Event sync should be triggered from admin panel in development environment' 
    };
  },

  async updateExpiredVouchers() {
    if (!supabase) throw new Error('Supabase not configured');
    
    const now = new Date().toISOString();
    
    const { data: expiredVouchers, error } = await supabase
      .from('voucher')
      .update({ status: 'expired' })
      .lt('expiry_date', now)
      .eq('status', 'active')
      .select();

    if (error) {
      return { success: false, error: error.message };
    }

    return { 
      success: true, 
      expired_count: expiredVouchers?.length || 0 
    };
  },

  async applyDiscountCode(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { code, memberEmail, eventId, amount, ticketClassId } = params;

    if (!code) {
      return { valid: false, error: 'Discount code is required' };
    }

    // Get tenant context for multi-tenant scoping
    let tenantId = null;
    
    // First try to get tenant from the event
    if (eventId) {
      const { data: event } = await supabase
        .from('event')
        .select('tenant_id')
        .eq('id', eventId)
        .maybeSingle();
      tenantId = event?.tenant_id;
    }
    
    // Fallback to request context if no event tenant found
    if (!tenantId && req) {
      try {
        const tenantContext = await getTenantContext(req);
        tenantId = tenantContext?.tenantId;
      } catch (e) {
        console.warn('[applyDiscountCode] Could not get tenant context:', e.message);
      }
    }

    // Require tenant context for security - fail closed if not available
    if (!tenantId) {
      console.error('[applyDiscountCode] No tenant context - rejecting discount code validation for security');
      return { valid: false, error: 'Unable to validate discount code - please try again' };
    }

    // SECURITY: Derive memberId from authenticated session, never trust client-supplied value
    let authenticatedMemberId = null;
    if (req) {
      try {
        const sessionMember = await getSessionMember(req);
        authenticatedMemberId = sessionMember?.id || null;
      } catch (e) {
        console.warn('[applyDiscountCode] Could not get session member:', e.message);
      }
    }

    // Query discount codes with required tenant filter for multi-tenant security
    const { data: discountCodes } = await supabase
      .from('discount_code')
      .select('*')
      .eq('code', code.toUpperCase())
      .eq('is_active', true)
      .eq('tenant_id', tenantId);

    if (!discountCodes || discountCodes.length === 0) {
      return { valid: false, error: 'Invalid discount code' };
    }

    const discountCode = discountCodes[0];
    const isMemberTargeted = discountCode.member_id || discountCode.role_id || discountCode.member_group_id;

    // Use correct column names from database: expires_at, max_usage_count, current_usage_count, type, value
    if (discountCode.expires_at && new Date(discountCode.expires_at) < new Date()) {
      return { valid: false, error: 'Discount code has expired' };
    }

    // For non-member-targeted codes, check global usage count
    if (!isMemberTargeted) {
      if (discountCode.max_usage_count && discountCode.current_usage_count >= discountCode.max_usage_count) {
        return { valid: false, error: 'Discount code has reached maximum uses' };
      }
    }

    // Validate organization-targeted restriction
    // Supports both authenticated members and guests (lookup by email)
    if (discountCode.organization_id) {
      let memberOrgId = null;
      if (authenticatedMemberId) {
        const { data: memberForOrg } = await supabase
          .from('member')
          .select('organization_id')
          .eq('id', authenticatedMemberId)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        memberOrgId = memberForOrg?.organization_id;
      } else if (memberEmail) {
        const { data: memberByEmail } = await supabase
          .from('member')
          .select('organization_id')
          .ilike('email', memberEmail)
          .eq('tenant_id', tenantId)
          .maybeSingle();
        memberOrgId = memberByEmail?.organization_id;
      }
      if (!memberOrgId || memberOrgId !== discountCode.organization_id) {
        console.log('[applyDiscountCode] Member org', memberOrgId, 'does not match code org', discountCode.organization_id);
        return { valid: false, error: 'This discount code is not available for your organisation' };
      }
    }

    // Validate member-targeted restrictions using server-derived memberId
    if (discountCode.member_id) {
      if (!authenticatedMemberId) {
        console.log('[applyDiscountCode] Code is member-targeted but no authenticated member session');
        return { valid: false, error: 'This discount code is not available to you' };
      }
      if (discountCode.member_id !== authenticatedMemberId) {
        console.log('[applyDiscountCode] Code is targeted to member', discountCode.member_id, 'but requester is', authenticatedMemberId);
        return { valid: false, error: 'This discount code is not available to you' };
      }
    }

    if (discountCode.role_id) {
      if (!authenticatedMemberId) {
        console.log('[applyDiscountCode] Code is role-targeted but no authenticated member session');
        return { valid: false, error: 'This discount code is not available to you' };
      }
      const { data: memberRecord } = await supabase
        .from('member')
        .select('role_id')
        .eq('id', authenticatedMemberId)
        .eq('tenant_id', tenantId)
        .maybeSingle();
      if (!memberRecord || memberRecord.role_id !== discountCode.role_id) {
        console.log('[applyDiscountCode] Member role', memberRecord?.role_id, 'does not match code role', discountCode.role_id);
        return { valid: false, error: 'This discount code is not available for your role' };
      }
    }

    if (discountCode.member_group_id) {
      if (!authenticatedMemberId) {
        console.log('[applyDiscountCode] Code is group-targeted but no authenticated member session');
        return { valid: false, error: 'This discount code is not available to you' };
      }
      const { data: groupAssignment } = await supabase
        .from('member_group_assignment')
        .select('id')
        .eq('member_id', authenticatedMemberId)
        .eq('group_id', discountCode.member_group_id)
        .maybeSingle();
      if (!groupAssignment) {
        console.log('[applyDiscountCode] Member', authenticatedMemberId, 'is not in group', discountCode.member_group_id);
        return { valid: false, error: 'This discount code is not available for your group' };
      }
    }

    // Validate event-targeted restriction
    if (discountCode.event_id) {
      if (!eventId || discountCode.event_id !== eventId) {
        console.log('[applyDiscountCode] Code is event-targeted to', discountCode.event_id, 'but applied to event', eventId);
        return { valid: false, error: 'This discount code is not valid for this event' };
      }
    }

    if (discountCode.ticket_class_id) {
      if (!ticketClassId || discountCode.ticket_class_id !== ticketClassId) {
        console.log('[applyDiscountCode] Code is ticket-class-targeted to', discountCode.ticket_class_id, 'but applied to ticket class', ticketClassId);
        return { valid: false, error: 'This discount code is not valid for your selected ticket' };
      }
    }

    // For member/role/group-targeted codes, check per-member usage against max_usage_count
    if (authenticatedMemberId && isMemberTargeted && discountCode.max_usage_count) {
      const { data: memberUsage } = await supabase
        .from('discount_code_usage')
        .select('usage_count')
        .eq('discount_code_id', discountCode.id)
        .eq('member_id', authenticatedMemberId)
        .maybeSingle();
      if (memberUsage && memberUsage.usage_count >= discountCode.max_usage_count) {
        return { valid: false, error: 'You have reached the maximum uses for this discount code' };
      }
    }

    let discountAmount = 0;
    if (discountCode.type === 'percentage') {
      discountAmount = (amount * discountCode.value) / 100;
    } else {
      discountAmount = discountCode.value;
    }

    return {
      valid: true,
      discount_code_id: discountCode.id,
      discount_type: discountCode.type,
      discount_value: discountCode.value,
      discount_amount: Math.min(discountAmount, amount),
      final_amount: Math.max(0, amount - discountAmount)
    };
  },

  async createJobPostingPaymentIntent(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const tenantContext = await getTenantContext(req);
    const tenantId = tenantContext?.tenantId;
    
    if (!tenantId) {
      throw new Error('Unable to determine workspace context');
    }
    
    const stripe = await getStripeClient(tenantId, 'jobs');
    if (!stripe) throw new Error('Stripe not configured for this workspace');
    
    // The browser may identify the posting, but it cannot choose the amount,
    // currency, customer, or metadata used for this payment.
    const { metadata = {} } = params;
    const jobPostingId = metadata.job_posting_id;
    if (!jobPostingId) {
      return { success: false, error: 'Job posting ID is required' };
    }

    const { data: jobPosting, error: jobPostingError } = await supabase
      .from('job_posting')
      .select('id, tenant_id, amount_paid, status, is_member_post, contact_email, company_name, title, stripe_payment_intent_id')
      .eq('id', jobPostingId)
      .eq('tenant_id', tenantId)
      .eq('status', 'pending_payment')
      .eq('is_member_post', false)
      .maybeSingle();

    if (jobPostingError) {
      console.error('[createJobPostingPaymentIntent] Job lookup error:', jobPostingError);
      throw new Error('Failed to load pending job posting');
    }
    if (!jobPosting) {
      return { success: false, error: 'Pending job posting not found' };
    }

    const amount = resolveStoredJobPostingAmount(jobPosting);
    const amountInPence = Math.round(amount * 100);

    // Reuse the posting's existing intent when the browser retries or reopens
    // the modal. Stripe's idempotency key below also collapses concurrent first
    // requests before either one has persisted the association.
    if (jobPosting.stripe_payment_intent_id) {
      const existingIntent = await stripe.paymentIntents.retrieve(jobPosting.stripe_payment_intent_id);
      if (
        existingIntent.amount !== amountInPence ||
        existingIntent.currency !== 'gbp' ||
        String(existingIntent.metadata?.job_posting_id || '') !== String(jobPosting.id)
      ) {
        throw new Error('Existing payment does not match this job posting');
      }
      return {
        success: true,
        clientSecret: existingIntent.client_secret,
        paymentIntentId: existingIntent.id,
        amount,
        currency: 'gbp',
      };
    }

    let stripeCustomer = null;
    if (jobPosting.contact_email) {
      stripeCustomer = await findOrCreateStripeCustomer(stripe, {
        email: jobPosting.contact_email,
        name: jobPosting.company_name || undefined,
        metadata: { tenant_id: tenantId, type: 'job_posting' },
      });
    }

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountInPence,
      currency: 'gbp',
      customer: stripeCustomer?.id || undefined,
      receipt_email: jobPosting.contact_email || undefined,
      metadata: {
        type: 'job_posting',
        job_posting_id: String(jobPosting.id),
        job_title: jobPosting.title || '',
        company_name: jobPosting.company_name || '',
        contact_email: jobPosting.contact_email || ''
      }
    }, {
      idempotencyKey: `job-posting:${tenantId}:${jobPosting.id}:${amountInPence}`
    });

    // Store PaymentIntent ID on job record for confirmation lookup
    const { error: paymentAssociationError } = await supabase
      .from('job_posting')
      .update({ stripe_payment_intent_id: paymentIntent.id })
      .eq('id', jobPosting.id)
      .eq('tenant_id', tenantId)
      .eq('status', 'pending_payment')
      .select('id, stripe_payment_intent_id')
      .single();

    if (paymentAssociationError) {
      console.error('[createJobPostingPaymentIntent] Failed to associate PaymentIntent:', paymentAssociationError);
      throw new Error('Failed to associate payment with job posting');
    }

    return { 
      success: true,
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      amount,
      currency: 'gbp'
    };
  },

  async setPublicHomePage(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { slug } = params;
    const settingKey = 'public_home_page_slug';
    
    // Get tenant context for proper multi-tenant isolation
    const { getTenantContext } = await import('../../_lib/tenantContext.js');
    const tenantContext = await getTenantContext(req);
    const tenantId = tenantContext.tenantId;
    
    if (!tenantId) {
      console.error('[setPublicHomePage] No tenant context found');
      throw new Error('Unable to determine workspace context. Please ensure you are logged in.');
    }
    
    console.log(`[setPublicHomePage] Setting home page to: ${slug || '(none)'} for tenant: ${tenantId}`);

    // First try to find existing setting for this tenant
    const { data: tenantSettings, error: tenantFetchError } = await supabase
      .from('system_settings')
      .select('*')
      .eq('setting_key', settingKey)
      .eq('tenant_id', tenantId);

    if (tenantFetchError) {
      console.error('[setPublicHomePage] Error fetching tenant settings:', tenantFetchError);
      throw new Error(tenantFetchError.message);
    }

    // If we have a setting for this tenant, update it
    if (tenantSettings && tenantSettings.length > 0) {
      const existingSetting = tenantSettings[0];
      const { data, error } = await supabase
        .from('system_settings')
        .update({ setting_value: slug || '' })
        .eq('id', existingSetting.id)
        .select()
        .single();

      if (error) {
        console.error('[setPublicHomePage] Error updating setting:', error);
        throw new Error(error.message);
      }

      console.log('[setPublicHomePage] Updated existing tenant setting:', data);
      return { success: true, data };
    }

    // Check if there's an existing setting without tenant_id (legacy data)
    const { data: legacySettings, error: legacyFetchError } = await supabase
      .from('system_settings')
      .select('*')
      .eq('setting_key', settingKey)
      .is('tenant_id', null);

    if (legacyFetchError) {
      console.error('[setPublicHomePage] Error fetching legacy settings:', legacyFetchError);
    }

    // If there's a legacy setting without tenant_id, update it with tenant_id
    if (legacySettings && legacySettings.length > 0) {
      const legacySetting = legacySettings[0];
      const { data, error } = await supabase
        .from('system_settings')
        .update({ 
          setting_value: slug || '',
          tenant_id: tenantId
        })
        .eq('id', legacySetting.id)
        .select()
        .single();

      if (error) {
        console.error('[setPublicHomePage] Error updating legacy setting:', error);
        throw new Error(error.message);
      }

      console.log('[setPublicHomePage] Updated legacy setting with tenant_id:', data);
      return { success: true, data };
    }

    // No existing setting found, try to create new one
    // Use upsert to handle race conditions and constraint violations
    const { data, error } = await supabase
      .from('system_settings')
      .upsert({
        setting_key: settingKey,
        setting_value: slug || '',
        tenant_id: tenantId
      }, {
        onConflict: 'tenant_id,setting_key',
        ignoreDuplicates: false
      })
      .select()
      .single();

    if (error) {
      console.error('[setPublicHomePage] Error upserting setting:', error);
      throw new Error(error.message);
    }

    console.log('[setPublicHomePage] Upserted setting:', data);
    return { success: true, data };
  },

  async createJobPostingMember(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const {
      title,
      description,
      company_name,
      company_logo_url,
      location,
      salary_range,
      job_type,
      hours,
      closing_date,
      application_method,
      application_value,
      contact_email,
      contact_name,
      memberEmail,
      attachment_urls = [],
      attachment_names = []
    } = params;

    console.log('[createJobPostingMember] Creating job posting');
    console.log('[createJobPostingMember] Provided email:', memberEmail);

    let member = null;

    // Get tenant context ONCE and reuse it for all lookups
    const tenantContext = req ? await getTenantContext(req) : null;
    console.log('[createJobPostingMember] Tenant context:', JSON.stringify({
      tenantId: tenantContext?.tenantId,
      memberId: tenantContext?.memberId,
      tenantUserId: tenantContext?.tenantUserId,
      isAuthenticated: tenantContext?.isAuthenticated
    }));

    // PRIMARY: Use memberId from getTenantContext if available
    if (tenantContext?.memberId) {
      const { data: contextMember, error: contextError } = await supabase
        .from('member')
        .select('*')
        .eq('id', tenantContext.memberId)
        .single();
      
      if (contextMember && !contextError) {
        member = contextMember;
        console.log('[createJobPostingMember] Found member via tenant context:', member.id, member.email);
      } else {
        console.warn('[createJobPostingMember] Failed to fetch member from context memberId:', contextError?.message);
      }
    }

    // FALLBACK 1: Try email lookup with tenant scoping for security
    // CRITICAL: Filter by tenant_id to prevent cross-tenant member lookup
    if (!member && memberEmail && tenantContext?.tenantId) {
      const normalizedEmail = memberEmail.toLowerCase().trim();
      console.log('[createJobPostingMember] Fallback 1: Tenant-scoped email lookup:', normalizedEmail, 'tenant:', tenantContext.tenantId);
      
      // Join with organization to get tenant-scoped members
      const { data: emailMembers, error: emailError } = await supabase
        .from('member')
        .select('*, organization!inner(tenant_id)')
        .ilike('email', normalizedEmail)
        .eq('organization.tenant_id', tenantContext.tenantId);
      
      if (emailMembers && emailMembers.length > 0 && !emailError) {
        member = emailMembers[0];
        console.log('[createJobPostingMember] Found member via tenant-scoped email:', member.id, member.email);
      } else {
        // Also check members without organization but with matching tenant context
        console.log('[createJobPostingMember] Org-scoped email lookup failed, trying direct member lookup');
        const { data: directMembers, error: directError } = await supabase
          .from('member')
          .select('*')
          .ilike('email', normalizedEmail);
        
        if (directMembers && directMembers.length > 0 && !directError) {
          // Filter to match tenant - check if member's org belongs to this tenant
          for (const m of directMembers) {
            if (m.organization_id) {
              const { data: org } = await supabase
                .from('organization')
                .select('tenant_id')
                .eq('id', m.organization_id)
                .single();
              if (org?.tenant_id === tenantContext.tenantId) {
                member = m;
                console.log('[createJobPostingMember] Found member via direct lookup with tenant check:', member.id);
                break;
              }
            }
          }
        }
        if (!member) {
          console.warn('[createJobPostingMember] Tenant-scoped email lookup failed:', emailError?.message || 'no results');
        }
      }
    }

    // FALLBACK 2: Try tenant_user_member_link table if we have tenantUserId
    if (!member && tenantContext?.tenantUserId) {
      console.log('[createJobPostingMember] Fallback 2: Checking tenant_user_member_link for tenantUserId:', tenantContext.tenantUserId);
      
      try {
        const { data: link, error: linkError } = await supabase
          .from('tenant_user_member_link')
          .select('member_id')
          .eq('tenant_user_id', tenantContext.tenantUserId)
          .single();
        
        if (link && !linkError) {
          const { data: linkedMember, error: linkedError } = await supabase
            .from('member')
            .select('*')
            .eq('id', link.member_id)
            .single();
          
          if (linkedMember && !linkedError) {
            member = linkedMember;
            console.log('[createJobPostingMember] Found member via tenant_user_member_link:', member.id, member.email);
          }
        } else {
          console.log('[createJobPostingMember] No tenant_user_member_link found:', linkError?.message || 'no link');
        }
      } catch (err) {
        // Handle case where tenant_user_member_link table doesn't exist
        console.log('[createJobPostingMember] tenant_user_member_link lookup failed (table may not exist):', err.message);
      }
    }

    if (!member) {
      console.error('[createJobPostingMember] Member not found via tenant context, email, or tenant_user link');
      return { success: false, error: 'Member not found. Please log in again.' };
    }

    // Get organization name if member has an organization
    let organizationName = null;
    if (member.organization_id) {
      const { data: allOrgs } = await supabase.from('organization').select('*');
      const org = allOrgs?.find(o => o.id === member.organization_id);
      if (org) {
        organizationName = org.name;
      }
    }

    // Get tenant_id from tenantContext or from member's organization
    let tenantId = tenantContext?.tenantId;
    if (!tenantId && member.organization_id) {
      const { data: org } = await supabase
        .from('organization')
        .select('tenant_id')
        .eq('id', member.organization_id)
        .single();
      tenantId = org?.tenant_id;
    }
    
    // CRITICAL: tenant_id is required for the job to appear in queries
    if (!tenantId) {
      console.error('[createJobPostingMember] FAILED: Could not determine tenant_id');
      return { success: false, error: 'Could not determine workspace context. Please log in again.' };
    }
    console.log('[createJobPostingMember] Using tenant_id:', tenantId);

    const { data: jobPosting, error } = await supabase
      .from('job_posting')
      .insert({
        tenant_id: tenantId,
        title,
        description,
        company_name,
        company_logo_url: company_logo_url || null,
        location,
        salary_range: salary_range || null,
        job_type: job_type || null,
        hours: hours || null,
        closing_date,
        application_method,
        application_value,
        contact_email: memberEmail,
        contact_name,
        posted_by_member_id: member.id,
        posted_by_organization_id: member.organization_id || null,
        posted_by_organization_name: organizationName,
        is_member_post: true,
        status: 'pending_approval',
        payment_status: 'N/A',
        attachment_urls,
        attachment_names,
        created_date: new Date().toISOString()
      })
      .select()
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true, job_id: jobPosting.id, job_posting: jobPosting };
  },

  async createJobPostingNonMember(params, req) {
    if (!supabase) throw new Error('Supabase not configured');

    // Task #3003: stamp tenant_id at creation. Historically these rows were
    // inserted with tenant_id NULL, which made payment attribution require
    // probing every tenant's Stripe account and broke per-tenant admin
    // queues/emails. The poster is on a specific tenant's site, so the
    // tenant context is always resolvable here — hard-fail if it isn't.
    const tenantContext = await getTenantContext(req);
    const tenantId = tenantContext?.tenantId;
    if (!tenantId) {
      return { success: false, error: 'Unable to determine workspace context' };
    }

    const {
      title,
      description,
      company_name,
      company_logo_url,
      location,
      salary_range,
      job_type,
      hours,
      closing_date,
      application_method,
      application_value,
      contact_email,
      contact_name,
      attachment_urls = [],
      attachment_names = []
    } = params;

    // Get the tenant price. An absent row intentionally uses the same public
    // default as PostJob; a failed query is not treated as an absent setting.
    let price = 50; // Default price in GBP
    const { data: settings, error: settingsError } = await supabase
      .from('system_settings')
      .select('tenant_id, setting_value')
      .eq('setting_key', 'job_posting_price')
      .eq('tenant_id', tenantId);

    if (settingsError) {
      console.error('[createJobPostingNonMember] Failed to load job posting price:', settingsError);
      return { success: false, error: 'Unable to load job posting price' };
    }

    if (settings && settings.length > 0) {
      price = resolveConfiguredJobPostingPrice(settings[0]?.setting_value, price);
    }

    // Calculate expiry date (90 days from now)
    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + 90);

    const { data: jobPosting, error } = await supabase
      .from('job_posting')
      .insert({
        tenant_id: tenantId,
        title,
        description,
        company_name,
        company_logo_url: company_logo_url || '',
        location,
        salary_range: salary_range || '',
        job_type,
        hours: hours || null,
        closing_date,
        application_method,
        application_value,
        contact_email,
        contact_name,
        is_member_post: false,
        status: 'pending_payment',
        payment_status: 'pending',
        expiry_date: expiryDate.toISOString(),
        amount_paid: price,
        attachment_urls,
        attachment_names,
        created_date: new Date().toISOString()
      })
      .select()
      .single();

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true, job_id: jobPosting.id, job_posting: jobPosting };
  },

  async confirmJobPostingPayment(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { jobPostingId, paymentIntentId } = params;
    const tenantContext = await getTenantContext(req);
    const tenantId = tenantContext?.tenantId;
    
    console.log('[confirmJobPostingPayment] Confirming payment for job:', jobPostingId, 'paymentIntent:', paymentIntentId);
    
    if (!tenantId || !jobPostingId || !paymentIntentId) {
      return { success: false, error: 'Missing jobPostingId or paymentIntentId' };
    }
    
    // First, try to find the job by ID to get the tenant
    const { data: jobPosting } = await supabase
      .from('job_posting')
      .select('*')
      .eq('id', jobPostingId)
      .eq('tenant_id', tenantId)
      .single();
    
    if (!jobPosting) {
      return { success: false, error: 'Job posting not found' };
    }
    
    // Get tenant-scoped Stripe client from job posting's tenant
    const stripe = await getStripeClient(jobPosting.tenant_id, 'jobs');
    if (!stripe) throw new Error('Stripe not configured for this workspace');
    
    // Verify payment was successful with Stripe
    try {
      const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
      
      console.log('[confirmJobPostingPayment] PaymentIntent status:', paymentIntent.status);
      
      if (paymentIntent.status !== 'succeeded') {
        return { success: false, error: `Payment not confirmed. Status: ${paymentIntent.status}` };
      }

      const expectedAmount = resolveStoredJobPostingAmount(jobPosting);
      if (
        paymentIntent.currency !== 'gbp' ||
        paymentIntent.amount !== Math.round(expectedAmount * 100)
      ) {
        console.error('[confirmJobPostingPayment] Payment amount or currency mismatch:', {
          paymentIntentCurrency: paymentIntent.currency,
          paymentIntentAmount: paymentIntent.amount,
          expectedAmount,
        });
        return { success: false, error: 'Payment verification failed - amount mismatch' };
      }
      
      // Confirmation must match both the server-persisted association and the
      // Stripe metadata. Metadata alone is browser-influenced and is not an
      // authorization boundary.
      const metadataMatch = String(paymentIntent.metadata.job_posting_id) === String(jobPostingId);
      const storedMatch = jobPosting.stripe_payment_intent_id === paymentIntentId;
      
      if (!metadataMatch || !storedMatch) {
        console.error('[confirmJobPostingPayment] Payment verification failed:', {
          metadataJobId: paymentIntent.metadata.job_posting_id,
          providedJobId: jobPostingId,
          storedPaymentIntentId: jobPosting.stripe_payment_intent_id,
          providedPaymentIntentId: paymentIntentId
        });
        return { success: false, error: 'Payment verification failed - job posting mismatch' };
      }
      
      // Check if already processed
      if (jobPosting.status !== 'pending_payment') {
        console.log('[confirmJobPostingPayment] Job already processed, status:', jobPosting.status);
        return { success: true, job_posting: jobPosting, message: 'Job already processed' };
      }
      
      // Update job posting status to pending_approval
      const { data: updatedJob, error: updateError } = await supabase
        .from('job_posting')
        .update({
          status: 'pending_approval',
          payment_status: 'paid',
          stripe_payment_intent_id: paymentIntentId,
          payment_date: new Date().toISOString()
        })
        .eq('id', jobPostingId)
        .eq('tenant_id', tenantId)
        .eq('status', 'pending_payment')
        .eq('stripe_payment_intent_id', paymentIntentId)
        .select()
        .maybeSingle();
      
      if (updateError) {
        console.error('[confirmJobPostingPayment] Update error:', updateError);
        return { success: false, error: updateError.message };
      }
      if (!updatedJob) {
        const { data: alreadyProcessed } = await supabase
          .from('job_posting')
          .select('*')
          .eq('id', jobPostingId)
          .eq('tenant_id', tenantId)
          .eq('stripe_payment_intent_id', paymentIntentId)
          .maybeSingle();
        if (alreadyProcessed?.status === 'pending_approval' && alreadyProcessed.payment_status === 'paid') {
          return { success: true, job_posting: alreadyProcessed, message: 'Job already processed' };
        }
        return { success: false, error: 'Job posting payment state changed before confirmation' };
      }
      
      console.log('[confirmJobPostingPayment] Successfully updated job to pending_approval');
      return { success: true, job_posting: updatedJob };
      
    } catch (error) {
      console.error('[confirmJobPostingPayment] Error:', error);
      return { success: false, error: error.message };
    }
  },

  async cancelProgramTicketTransaction(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    const { tenantId } = await getTenantContext(req);
    const member = await getSessionMember(req);
    if (!tenantId || !member?.id) throw new Error('Sign in to cancel programme usage');
    const { data, error } = await supabase.rpc('cancel_program_entitlement_usage', {
      p_tenant_id: tenantId, p_member_id: member.id,
      p_transaction_id: params.transactionId, p_reason: params.reason || null,
    });
    if (error) throw new Error(error.message);
    return data;
  },

  async reinstateProgramTicketTransaction(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { transactionId, memberEmail } = params;

    const { data: transaction } = await supabase
      .from('program_ticket_transaction')
      .select('*')
      .eq('id', transactionId)
      .single();

    if (!transaction) {
      return { success: false, error: 'Transaction not found' };
    }

    if (!transaction.cancelled_at) {
      return { success: false, error: 'Transaction is not cancelled' };
    }

    const { data: org } = await supabase
      .from('organization')
      .select('*')
      .eq('id', transaction.organization_id)
      .single();

    if (!org) {
      return { success: false, error: 'Organization not found' };
    }

    const currentBalances = org.program_ticket_balances || {};
    const currentBalance = currentBalances[transaction.program_name] || 0;
    const newBalance = currentBalance - transaction.quantity;

    if (newBalance < 0) {
      return { success: false, error: 'Insufficient balance to reinstate transaction' };
    }

    await supabase
      .from('organization')
      .update({
        program_ticket_balances: { ...currentBalances, [transaction.program_name]: newBalance }
      })
      .eq('id', org.id);

    await supabase
      .from('program_ticket_transaction')
      .update({
        cancelled_at: null,
        cancelled_by_member_email: null,
        cancellation_reason: null,
        notes: transaction.notes + ` | Reinstated by ${memberEmail} on ${new Date().toISOString()}`
      })
      .eq('id', transactionId);

    return {
      success: true,
      reinstated_quantity: transaction.quantity,
      new_balance: newBalance
    };
  },

  async syncBackstageEvents(params) {
    // Zoho Backstage integration deprecated - events are now managed directly in the application
    return { 
      success: false, 
      error: 'Zoho Backstage integration has been deprecated. Events are now managed directly in the application.' 
    };
  },

  async syncEventsFromBackstage(params) {
    return this.syncBackstageEvents(params);
  },

  async cancelTicketViaFlow(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { orderId, cancelReason = "Cancelled by member via iConnect", memberId } = params;

    if (!orderId || !memberId) {
      return { success: false, error: 'Missing required parameters: orderId and memberId' };
    }

    const { data: allBookings } = await supabase.from('booking').select('*');
    const booking = allBookings?.find(b => b.backstage_order_id === orderId);

    if (!booking) {
      return { success: false, error: 'Booking not found with this order ID' };
    }

    if (booking.member_id !== memberId) {
      return { success: false, error: 'Unauthorized: You can only cancel your own bookings' };
    }

    if (booking.status === 'cancelled') {
      return { success: true, message: 'Ticket already cancelled' };
    }

    const { data: allEvents } = await supabase.from('event').select('*');
    const event = allEvents?.find(e => e.id === booking.event_id);

    const { data: allMembers } = await supabase.from('member').select('*');
    const member = allMembers?.find(m => m.id === booking.member_id);

    let organizationId = member?.organization_id;

    if (organizationId && event?.program_tag) {
      const { data: org } = await supabase
        .from('organization')
        .select('*')
        .eq('id', organizationId)
        .single();

      if (org) {
        const currentBalances = org.program_ticket_balances || {};
        const currentBalance = currentBalances[event.program_tag] || 0;
        const newBalance = currentBalance + 1;

        await supabase.from('organization').update({
          program_ticket_balances: { ...currentBalances, [event.program_tag]: newBalance },
          last_synced: new Date().toISOString()
        }).eq('id', org.id);

        await supabase.from('program_ticket_transaction').insert({
          organization_id: org.id,
          program_name: event.program_tag,
          transaction_type: 'refund',
          quantity: 1,
          booking_reference: booking.booking_reference || orderId,
          event_name: event.title || 'Unknown Event',
          member_email: member?.email || booking.attendee_email || 'unknown',
          notes: `Ticket refunded due to cancellation: ${cancelReason}`
        });
      }
    }

    await supabase.from('booking').update({ status: 'cancelled' }).eq('id', booking.id);

    return { success: true, message: 'Ticket cancelled successfully' };
  },

  async cancelBackstageOrder(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { orderId, cancelReason = "Cancelled by member" } = params;

    if (!orderId) {
      return { success: false, error: 'Missing required parameter: orderId' };
    }

    // Find booking by backstage order ID or regular booking ID
    const { data: booking } = await supabase
      .from('booking')
      .select('*')
      .or(`backstage_order_id.eq.${orderId},id.eq.${orderId}`)
      .single();

    if (!booking) {
      return { success: false, error: 'No booking found with this order ID' };
    }

    if (booking.status === 'cancelled') {
      return { success: true, message: 'Booking already cancelled' };
    }

    // Cancel the booking locally
    await supabase.from('booking').update({ status: 'cancelled' }).eq('id', booking.id);

    return { success: true, message: 'Booking cancelled successfully' };
  },

  async processBackstageCancellation(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const webhookData = params;
    const action = webhookData.action;
    const resourceType = webhookData.resource;
    const backstageOrderId = webhookData.resource_id;

    if (action === 'cancel' && resourceType === 'eventorder') {
      if (!backstageOrderId) {
        return { success: false, error: 'Missing order ID in payload' };
      }

      const { data: allBookings } = await supabase.from('booking').select('*');
      const bookingToCancel = allBookings?.find(b => b.backstage_order_id === backstageOrderId && b.status !== 'cancelled');

      if (bookingToCancel) {
        await supabase.from('booking').update({ status: 'cancelled' }).eq('id', bookingToCancel.id);
        return { success: true, message: `Cancelled booking for Backstage Order ID: ${backstageOrderId}`, booking_id: bookingToCancel.id };
      }

      return { success: true, message: `No active booking found for Backstage Order ID: ${backstageOrderId}` };
    }

    return { success: true, message: 'Webhook received but not an expected order cancellation event' };
  },

  async checkMemberStatusByEmail(params) {
    if (!supabase) {
      return { 
        is_member: false, 
        has_job_posting_access: false,
        debug: { error: 'Supabase not configured' }
      };
    }
    
    const { email } = params;

    if (!email) {
      return { is_member: false, has_job_posting_access: false, debug: { error: 'Email is required' } };
    }

    const searchEmail = email.toLowerCase().trim();
    console.log('[checkMemberStatusByEmail] Checking email:', searchEmail);
    
    try {
      // Query directly by email using case-insensitive match
      const { data: members, error: memberError } = await supabase
        .from('member')
        .select('*')
        .ilike('email', searchEmail);
      
      console.log('[checkMemberStatusByEmail] Query result - found:', members?.length || 0);
      
      if (memberError) {
        console.error('[checkMemberStatusByEmail] Database error:', memberError);
        return { 
          is_member: false, 
          has_job_posting_access: false, 
          debug: { 
            error: memberError.message,
            code: memberError.code,
            searchedEmail: searchEmail
          }
        };
      }

      if (members && members.length > 0) {
        const member = members[0];
        
        // Check if member has job posting access based on their role
        let has_job_posting_access = true; // Default to true if no role restrictions
        
        if (member.role_id) {
          const { data: role } = await supabase
            .from('role')
            .select('*')
            .eq('id', member.role_id)
            .single();
          
          if (role && role.excluded_features) {
            const excludedFeatures = Array.isArray(role.excluded_features) 
              ? role.excluded_features 
              : [];
            // Check if the member's role has access to jobs.post-job (not excluded)
            has_job_posting_access = !isResourceExcluded(excludedFeatures, 'jobs.post-job');
          }
        }

        return {
          is_member: true,
          has_job_posting_access,
          member_id: member.id,
          organization_id: member.organization_id,
          first_name: member.first_name,
          last_name: member.last_name,
          debug: { searchedEmail: searchEmail, foundEmail: member.email }
        };
      }

      return { 
        is_member: false, 
        has_job_posting_access: false, 
        debug: { searchedEmail: searchEmail, message: 'No member found with this email' }
      };
    } catch (err) {
      return { 
        is_member: false, 
        has_job_posting_access: false, 
        debug: { error: err.message, searchedEmail: searchEmail }
      };
    }
  },

  async validateUser(params) {
    return this.validateMember(params);
  },

  // Zoho CRM sync functions removed - integration deprecated (syncAllOrganizationsFromZoho, syncAllMembersFromZoho)

  async exportAllData() {
    return { success: false, error: 'Data export should be triggered from admin panel in development environment' };
  },

  async sendTeamMemberInvite(params, req) {
    if (!supabase) throw new Error('Supabase not configured');

    const { email, inviterName, emailSubject, emailBody, targetOrganizationId } = params;

    if (!email) {
      return { success: false, error: 'Email is required' };
    }

    // -----------------------------------------------------------------------
    // Step 1: Resolve tenant context and REQUIRE authentication.
    // The generic /api/functions endpoint has no auth middleware, so we
    // enforce it here. Unauthenticated callers cannot create invitations.
    // -----------------------------------------------------------------------
    let resolvedTenantId = null;
    let tenantContext = null;
    try {
      tenantContext = await getTenantContext(req);
      resolvedTenantId = tenantContext?.tenantId || null;
    } catch (e) {
      console.warn('[sendTeamMemberInvite] Could not resolve tenant context:', e.message);
    }

    if (!tenantContext?.isAuthenticated) {
      console.warn('[sendTeamMemberInvite] Unauthenticated invite attempt rejected');
      return { success: false, error: 'Authentication required to send invitations' };
    }
    if (!resolvedTenantId) {
      return { success: false, error: 'Could not determine workspace context for this invitation' };
    }

    // Get base URL for signup link — request origin/host first so the link
    // uses the domain the inviter is actually on; NEVER the raw VERCEL_URL
    // deployment domain (Task #3384). Cross-checked against the tenant's
    // real slug so a typo'd wildcard subdomain (fgi.dev.iconn.app for the
    // gfi tenant) can't leak into the emailed link (Task #3387).
    const baseUrl = await getTrustedBaseUrlForTenant(req, supabase, resolvedTenantId);
    if (!baseUrl) {
      console.error('[sendTeamMemberInvite] Base URL could not be determined');
      return { success: false, error: 'Server configuration error: site URL not set' };
    }

    // -----------------------------------------------------------------------
    // Step 2: Derive the inviter exclusively from the authenticated session.
    // tenantContext.memberId is set by the auth layer from the session cookie
    // and cannot be spoofed by request parameters. Caller-supplied inviterEmail
    // and inviterName are NEVER used for authorization; inviterName is used only
    // as a display-name fallback for tenant admin users without a member record.
    // -----------------------------------------------------------------------
    let inviter = null;
    const sessionMemberId = tenantContext?.memberId || null;
    if (sessionMemberId) {
      const { data: sessionInviter } = await supabase
        .from('member')
        .select('id, first_name, last_name, organization_id, tenant_id, email')
        .eq('id', sessionMemberId)
        .eq('tenant_id', resolvedTenantId)
        .maybeSingle();
      inviter = sessionInviter || null;
    }
    // Tenant admin users (tenantContext.tenantUserId, no associated member row)
    // are authenticated and may send invites. Their display name comes from the
    // caller-supplied inviterName parameter (used only in the email body, not
    // for authorization). Organization must be supplied via targetOrganizationId.

    const inviterFullName = inviter
      ? `${inviter.first_name || ''} ${inviter.last_name || ''}`.trim()
      : inviterName || 'An administrator';
    const inviterEmailForContext = inviter?.email || '';

    // -----------------------------------------------------------------------
    // Step 3: Resolve and authorize the target organisation.
    // All org lookups are tenant-scoped. Cross-org invites additionally require
    // admin access. When no inviter member exists (pure tenant admin), any
    // targetOrganizationId is treated as cross-org and requires admin access.
    // -----------------------------------------------------------------------
    let organizationId = null;
    const isCrossOrg = targetOrganizationId && targetOrganizationId !== inviter?.organization_id;
    const needsAdminCheck = isCrossOrg || (!inviter && targetOrganizationId);

    if (needsAdminCheck) {
      const isAdmin = await hasAdminAccess(tenantContext);
      if (!isAdmin) {
        console.warn(`[sendTeamMemberInvite] Non-admin attempted cross-org invite to org ${targetOrganizationId}`);
        return { success: false, error: 'Admin access is required to invite members into another organisation' };
      }
      // Verify the target org belongs to the authenticated tenant.
      const { data: targetOrg } = await supabase
        .from('organization')
        .select('id, name')
        .eq('id', targetOrganizationId)
        .eq('tenant_id', resolvedTenantId)
        .maybeSingle();
      if (!targetOrg) {
        console.warn(`[sendTeamMemberInvite] Target org ${targetOrganizationId} not found in tenant ${resolvedTenantId}`);
        return { success: false, error: 'The specified organisation does not exist in this workspace' };
      }
      organizationId = targetOrganizationId;
      console.log(`[sendTeamMemberInvite] Admin cross-org invite: target org ${organizationId} verified in tenant ${resolvedTenantId}`);
    } else if (targetOrganizationId && targetOrganizationId === inviter?.organization_id) {
      // Same-org invite via explicit targetOrganizationId — still tenant-verify.
      const { data: sameOrg } = await supabase
        .from('organization')
        .select('id')
        .eq('id', targetOrganizationId)
        .eq('tenant_id', resolvedTenantId)
        .maybeSingle();
      organizationId = sameOrg ? targetOrganizationId : inviter.organization_id;
    } else if (inviter?.organization_id) {
      // Default: inviter's own org from the session (already tenant-scoped).
      organizationId = inviter.organization_id;
    }
    // organizationId may remain null for member invites without an org context.

    // -----------------------------------------------------------------------
    // Step 4: Check if the invitee already has a member record (tenant-scoped).
    // -----------------------------------------------------------------------
    const { data: existingMember } = await supabase
      .from('member')
      .select('id, organization_id, email')
      .eq('email', email.toLowerCase())
      .eq('tenant_id', resolvedTenantId)
      .maybeSingle();

    if (existingMember) {
      if (existingMember.organization_id && organizationId && existingMember.organization_id === organizationId) {
        console.log(`[sendTeamMemberInvite] Invitee ${email} is already a member of org ${organizationId}`);
        return { success: false, error: 'This person is already a member of this organisation' };
      }
      if (existingMember.organization_id && organizationId && existingMember.organization_id !== organizationId) {
        console.log(`[sendTeamMemberInvite] Invitee ${email} already belongs to a different organization`);
        return { success: false, error: 'This person is already a member of another organization' };
      }
      console.log(`[sendTeamMemberInvite] Invitee ${email} already exists (no org conflict), sending invite anyway`);
    }

    // -----------------------------------------------------------------------
    // Step 5: Fetch org details and enforce server-side verified-domain check.
    // The client dialog also enforces this, but we enforce it here so direct
    // API callers cannot bypass the domain restriction.
    // -----------------------------------------------------------------------
    let organizationName = '';
    let organizationInvoicingEmail = '';
    let organizationPhone = '';
    if (organizationId) {
      const { data: org } = await supabase
        .from('organization')
        .select('id, name, invoicing_email, phone, guest_access_enabled')
        .eq('id', organizationId)
        .eq('tenant_id', resolvedTenantId)
        .maybeSingle();
      if (org) {
        organizationName = org.name || '';
        organizationInvoicingEmail = org.invoicing_email || '';
        organizationPhone = org.phone || '';

        // Server-side domain validation: fetch the org's verified_domains
        // preference field value and check the invitee's email domain.
        if (!org.guest_access_enabled) {
          const inviteeDomain = email.split('@')[1]?.toLowerCase();
          if (inviteeDomain) {
            const { data: domainFieldDef } = await supabase
              .from('preference_field')
              .select('id')
              .eq('name', 'verified_domains')
              .eq('entity_scope', 'organization')
              .eq('is_active', true)
              .eq('tenant_id', resolvedTenantId)
              .maybeSingle();

            if (domainFieldDef) {
              const { data: domainFieldValue } = await supabase
                .from('organization_preference_value')
                .select('value')
                .eq('organization_id', organizationId)
                .eq('field_id', domainFieldDef.id)
                .maybeSingle();

              if (domainFieldValue?.value) {
                let verifiedDomains = [];
                const val = domainFieldValue.value;
                if (Array.isArray(val)) {
                  verifiedDomains = val.filter(Boolean).map(d => d.toLowerCase());
                } else if (typeof val === 'string') {
                  try {
                    const parsed = JSON.parse(val);
                    verifiedDomains = (Array.isArray(parsed) ? parsed : [parsed]).filter(Boolean).map(d => d.toLowerCase());
                  } catch {
                    verifiedDomains = val.split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
                  }
                }
                if (verifiedDomains.length > 0 && !verifiedDomains.includes(inviteeDomain)) {
                  console.warn(`[sendTeamMemberInvite] Domain @${inviteeDomain} not in verified domains for org ${organizationId}`);
                  return {
                    success: false,
                    error: `The email domain @${inviteeDomain} is not in this organisation's verified domains. Allowed: ${verifiedDomains.map(d => `@${d}`).join(', ')}`,
                  };
                }
              }
            }
          }
        }
      }
    }
    
    // -----------------------------------------------------------------------
    // Step 6: Build a tokenised public signup link (Task #3392). A single-use,
    // expiring invite row backs the /team-invite/<token> page so the invitee
    // can create their account without logging in first. Resending supersedes
    // any prior pending token for the same invitee. The member record is NOT
    // created here — it is created when the invitee completes the signup form,
    // which prevents zombie members from unanswered invites.
    // resolvedTenantId is guaranteed non-null at this point (checked above).
    // -----------------------------------------------------------------------
    const inviteToken = crypto.randomBytes(32).toString('hex');
    const inviteExpiry = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

    // Supersede prior pending invites for this invitee in this tenant.
    const { error: supersedeErr } = await supabase
      .from('team_member_invitation')
      .update({ status: 'superseded' })
      .eq('tenant_id', resolvedTenantId)
      .eq('email', email.toLowerCase())
      .eq('status', 'pending');
    if (supersedeErr) {
      console.error('[sendTeamMemberInvite] Failed to supersede prior invites:', supersedeErr.message);
    }

    const { error: inviteInsertErr } = await supabase
      .from('team_member_invitation')
      .insert({
        token: inviteToken,
        tenant_id: resolvedTenantId,
        email: email.toLowerCase(),
        organization_id: organizationId || null,
        invited_by_member_id: inviter?.id || null,
        inviter_name: inviterFullName || null,
        status: 'pending',
        expires_at: inviteExpiry,
      });
    if (inviteInsertErr) {
      console.error('[sendTeamMemberInvite] Failed to store invite token:', inviteInsertErr.message);
      return { success: false, error: 'Could not create the invitation. Please try again.' };
    }

    const signupLink = `${baseUrl}/team-invite/${inviteToken}`;

    // Build the email content
    let finalSubject = emailSubject || `You're invited to join our team`;
    let finalBody = emailBody || `
      <p>Hi,</p>
      <p>${inviterFullName} has invited you to join the team.</p>
      <p>Click the link below to sign up and set up your account:</p>
      <p><a href="{{invite_link}}" style="background-color: #2563eb; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">Accept Invitation</a></p>
    `;

    // Replace {{placeholder}} syntax
    finalBody = finalBody.replace(/\{\{invite_link\}\}/gi, signupLink);
    finalBody = finalBody.replace(/\{\{inviter_name\}\}/gi, inviterFullName);
    finalBody = finalBody.replace(/\{\{invitee_email\}\}/gi, email);
    finalBody = finalBody.replace(/\{\{organization_name\}\}/gi, organizationName);
    finalBody = finalBody.replace(/\{\{organization_id\}\}/gi, organizationId || '');

    // Run subject + body through the generic placeholder helper so every
    // [[member.*]] / [[organization.*]] token in the catalog stays in sync
    // without each new field requiring a hand-rolled .replace pair here.
    // The helper supports both `{{member.field}}` and `[[member.field]]`.
    finalSubject = finalSubject.replace(/\{\{inviter_name\}\}/gi, inviterFullName);
    finalSubject = finalSubject.replace(/\{\{organization_name\}\}/gi, organizationName);

    // Underscore aliases (member_first_name, organization_name, ...) are
    // included so prefix-less tokens like [[member_first_name]] continue to
    // resolve via the helper's direct-lookup fallback path.
    const inviterMemberContext = {
      id: inviter?.id || '',
      first_name: inviter?.first_name || '',
      last_name: inviter?.last_name || '',
      full_name: inviterFullName,
      email: inviterEmailForContext,
      member_id: inviter?.id || '',
      member_first_name: inviter?.first_name || '',
      member_last_name: inviter?.last_name || '',
      member_full_name: inviterFullName,
      member_email: inviterEmailForContext,
      organization_id: organizationId || '',
      organization_name: organizationName,
      organization_invoicing_email: organizationInvoicingEmail,
      organization_phone: organizationPhone,
    };
    const placeholderContext = {
      tenantId: resolvedTenantId,
      memberId: inviter?.id || null,
    };
    finalBody = replacePlaceholders(finalBody, 'member', inviterMemberContext, placeholderContext);
    finalSubject = replacePlaceholders(finalSubject, 'member', inviterMemberContext, placeholderContext);

    // Send email via Mailgun with tenant context for proper email domain
    const emailResult = await sendEmail({
      to: email,
      subject: finalSubject,
      html: finalBody,
      tenantId: resolvedTenantId,
    });
    
    if (!emailResult.success) {
      console.error('[sendTeamMemberInvite] Email send failed:', emailResult.error);
      return { success: false, error: 'Failed to send invitation email: ' + emailResult.error };
    }
    
    console.log(`[sendTeamMemberInvite] Invitation sent to ${email} by ${inviterFullName} (org: ${organizationId})`);
    
    return { success: true, message: 'Invitation sent successfully' };
  },

  async renameResourceSubcategory(params, req) {
    if (!supabase) throw new Error('Supabase not configured');

    const { oldSubcategoryName, newSubcategoryName, categoryId } = params;

    if (!oldSubcategoryName || !newSubcategoryName) {
      return { success: false, error: 'Both oldSubcategoryName and newSubcategoryName are required' };
    }

    if (!categoryId) {
      return { success: false, error: 'categoryId is required' };
    }

    const tenantContext = await getTenantContext(req);
    const tenantId = tenantContext?.tenantId;
    if (!tenantId) {
      return { success: false, error: 'Unable to determine workspace context' };
    }

    // Step 1: Rename in the canonical subcategories array on the parent category.
    const { data: category, error: catError } = await supabase
      .from('resource_category')
      .select('id, subcategories')
      .eq('id', categoryId)
      .eq('tenant_id', tenantId)
      .single();

    if (catError || !category) {
      return { success: false, error: 'Resource category not found' };
    }

    const currentSubs = Array.isArray(category.subcategories) ? category.subcategories : [];
    if (!currentSubs.includes(oldSubcategoryName)) {
      return { success: false, error: 'Subcategory not found in category' };
    }

    const updatedSubs = currentSubs.map((s) => (s === oldSubcategoryName ? newSubcategoryName : s));
    const { error: catUpdateError } = await supabase
      .from('resource_category')
      .update({ subcategories: updatedSubs })
      .eq('id', categoryId)
      .eq('tenant_id', tenantId);

    if (catUpdateError) {
      return { success: false, error: 'Failed to update category subcategories: ' + catUpdateError.message };
    }

    // Step 1b (Task #3320): carry per-role subcategory exclusions over to the
    // new name so role access settings follow a rename instead of orphaning.
    // If the new name already has an entry (rename-onto-merge), union the role
    // ids. Best-effort with 42703 tolerance (column absent in stale envs).
    try {
      const { data: exclRow, error: exclErr } = await supabase
        .from('resource_category')
        .select('subcategory_excluded_role_ids')
        .eq('id', categoryId)
        .eq('tenant_id', tenantId)
        .single();
      if (!exclErr && exclRow) {
        const map = (exclRow.subcategory_excluded_role_ids && typeof exclRow.subcategory_excluded_role_ids === 'object' && !Array.isArray(exclRow.subcategory_excluded_role_ids))
          ? { ...exclRow.subcategory_excluded_role_ids }
          : {};
        if (Object.prototype.hasOwnProperty.call(map, oldSubcategoryName)) {
          const oldIds = Array.isArray(map[oldSubcategoryName]) ? map[oldSubcategoryName] : [];
          const existingIds = Array.isArray(map[newSubcategoryName]) ? map[newSubcategoryName] : [];
          delete map[oldSubcategoryName];
          const merged = [...new Set([...existingIds, ...oldIds])];
          if (merged.length > 0) map[newSubcategoryName] = merged;
          const { error: exclUpdateError } = await supabase
            .from('resource_category')
            .update({ subcategory_excluded_role_ids: map })
            .eq('id', categoryId)
            .eq('tenant_id', tenantId);
          if (exclUpdateError) {
            console.warn(`[renameResourceSubcategory] Failed to carry subcategory role exclusions from "${oldSubcategoryName}" to "${newSubcategoryName}": ${exclUpdateError.message}`);
          }
        }
      } else if (exclErr && exclErr.code !== '42703') {
        console.warn(`[renameResourceSubcategory] Could not read subcategory role exclusions: ${exclErr.message}`);
      }
    } catch (exclCatchErr) {
      console.warn(`[renameResourceSubcategory] Subcategory role exclusion carry-over skipped: ${exclCatchErr?.message}`);
    }

    // Step 2: Migrate resource rows whose subcategories array contains the old name.
    const { data: resources, error: resourceFetchError } = await supabase
      .from('resource')
      .select('id, subcategories')
      .contains('subcategories', [oldSubcategoryName])
      .eq('tenant_id', tenantId);

    if (resourceFetchError) {
      return { success: false, error: 'Failed to fetch resources for migration: ' + resourceFetchError.message };
    }

    const resourceCount = resources?.length || 0;
    if (resourceCount > 0) {
      for (const resource of resources) {
        const currentSubs = Array.isArray(resource.subcategories) ? resource.subcategories : [];
        // Replace old name with new name, dedupe in case new name was already present
        const newSubs = [...new Set(currentSubs.map((s) => (s === oldSubcategoryName ? newSubcategoryName : s)))];
        const { error: resourceUpdateError } = await supabase
          .from('resource')
          .update({ subcategories: newSubs })
          .eq('id', resource.id)
          .eq('tenant_id', tenantId);
        if (resourceUpdateError) {
          return { success: false, error: `Failed to update resource ${resource.id}: ` + resourceUpdateError.message };
        }
      }
    }

    // Step 3: Update member_group.resource_subcategories arrays that reference the old name.
    let groupsUpdated = 0;
    const groupUpdateFailures = [];
    const { data: groups, error: groupFetchError } = await supabase
      .from('member_group')
      .select('id, resource_subcategories')
      .eq('tenant_id', tenantId);

    if (groupFetchError) {
      console.warn(`[renameResourceSubcategory] Failed to fetch member groups for tenant ${tenantId}: ${groupFetchError.message}. Group-scoped resource links may still reference the old name "${oldSubcategoryName}".`);
      groupUpdateFailures.push({ groupId: null, error: groupFetchError.message });
    } else if (Array.isArray(groups)) {
      for (const group of groups) {
        const linked = Array.isArray(group.resource_subcategories) ? group.resource_subcategories : [];
        if (linked.includes(oldSubcategoryName)) {
          const updatedLinked = linked.map((s) => (s === oldSubcategoryName ? newSubcategoryName : s));
          const { error: groupUpdateError } = await supabase
            .from('member_group')
            .update({ resource_subcategories: updatedLinked })
            .eq('id', group.id)
            .eq('tenant_id', tenantId);
          if (groupUpdateError) {
            console.warn(`[renameResourceSubcategory] Failed to update member_group ${group.id} resource_subcategories from "${oldSubcategoryName}" to "${newSubcategoryName}": ${groupUpdateError.message}`);
            groupUpdateFailures.push({ groupId: group.id, error: groupUpdateError.message });
          } else {
            groupsUpdated++;
          }
        }
      }
    }

    // Step 4: Update members' saved filter preferences in member_resource_category.
    // These store subcategory selections as plain strings; without this, a renamed
    // subcategory silently stops matching and the member's saved filter shows nothing.
    // Scoped by resource_category_id (already tenant-verified above) so no tenant_id column is needed.
    const { error: memberPrefUpdateError } = await supabase
      .from('member_resource_category')
      .update({ subcategory_name: newSubcategoryName })
      .eq('resource_category_id', categoryId)
      .eq('subcategory_name', oldSubcategoryName);

    if (memberPrefUpdateError) {
      return { success: false, error: 'Failed to update member category preferences: ' + memberPrefUpdateError.message };
    }

    const partialFailure = groupUpdateFailures.length > 0;

    let message = resourceCount > 0
      ? `Subcategory renamed successfully (${resourceCount} resource${resourceCount !== 1 ? 's' : ''} updated)`
      : 'Subcategory renamed successfully';
    if (partialFailure) {
      message += `. Warning: ${groupUpdateFailures.length} member group link${groupUpdateFailures.length !== 1 ? 's' : ''} could not be updated and may still reference the old name — run scripts/resync-resource-subcategories.mjs --fix-groups to repair.`;
    }

    return {
      success: true,
      updated: resourceCount,
      groupsUpdated,
      partialFailure,
      groupUpdateFailures,
      message,
    };
  },

  async handleJobPostingPaymentWebhook(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { paymentIntentId, jobPostingId, status } = params;

    // Can be called with either paymentIntentId (legacy) or jobPostingId (from payment_intent.succeeded metadata)
    if (!paymentIntentId && !jobPostingId) {
      return { success: false, error: 'Missing payment intent ID or job posting ID' };
    }

    if (status === 'succeeded') {
      let jobPosting = null;
      
      // First try to find by job_posting_id (preferred, from payment intent metadata)
      if (jobPostingId) {
        const { data } = await supabase.from('job_posting').select('*').eq('id', jobPostingId).single();
        jobPosting = data;
      }
      
      // Fallback to finding by stripe_payment_intent_id (legacy)
      if (!jobPosting && paymentIntentId) {
        const { data: jobPostings } = await supabase.from('job_posting').select('*').eq('stripe_payment_intent_id', paymentIntentId);
        jobPosting = jobPostings?.[0];
      }

      // Get the tenant name for email branding
      let tenantName = 'The Team';
      if (jobPosting?.tenant_id) {
        const { data: tenantData } = await supabase
          .from('tenant')
          .select('name')
          .eq('id', jobPosting.tenant_id)
          .single();
        if (tenantData?.name) {
          tenantName = `${tenantData.name} Team`;
        }
      }

      if (jobPosting) {
        // Update job posting status to pending_approval (not active - needs admin review)
        await supabase.from('job_posting').update({ 
          payment_status: 'paid', 
          status: 'pending_approval',
          stripe_payment_intent_id: paymentIntentId || jobPosting.stripe_payment_intent_id
        }).eq('id', jobPosting.id);
        
        // Send email notifications via the shared email service so the
        // per-tenant sending domain / From identity is resolved correctly
        // (mirrors api/_lib/jobPostingPaymentReconciliation.js).
        {
          try {
            // Send confirmation to poster
            if (jobPosting.contact_email) {
              const posterResult = await sendEmail({
                to: jobPosting.contact_email,
                subject: 'Job Posting Payment Confirmed - Pending Approval',
                tenantId: jobPosting.tenant_id,
                html: `
                <h2>Payment Confirmed!</h2>
                <p>Dear ${jobPosting.contact_name || 'there'},</p>
                <p>Your payment of £${jobPosting.amount_paid} for the job posting <strong>${jobPosting.title}</strong> at <strong>${jobPosting.company_name}</strong> has been received successfully.</p>
                <p>Your job posting is now pending approval from our team. You'll receive another email once it's approved and live on the job board.</p>
                <p><strong>Job Details:</strong></p>
                <ul>
                  <li>Title: ${jobPosting.title}</li>
                  <li>Company: ${jobPosting.company_name}</li>
                  <li>Location: ${jobPosting.location}</li>
                  <li>Type: ${jobPosting.job_type}</li>
                </ul>
                <p>Best regards,<br>${tenantName}</p>
              `
              });
              if (!posterResult?.success) {
                console.error(`[handleJobPostingPaymentWebhook] poster confirmation email failed for posting ${jobPosting.id}: ${posterResult?.error || 'unknown'}`);
              }
            }
            
            // Notify ADMIN-capable users with job posting management access.
            // Must mirror api/_lib/jobPostingPaymentReconciliation.js: roles
            // flagged is_admin/is_tenant_admin (not merely "doesn't exclude
            // admin.job-postings" — that matches ordinary member roles and
            // would mass-email the whole tenant), tenant-scoped, hard-capped.
            const MAX_ADMIN_NOTIFICATIONS = 25;
            const { data: allRoles } = await supabase
              .from('role')
              .select('id, is_admin, is_tenant_admin, excluded_features')
              .eq('tenant_id', jobPosting.tenant_id);

            const jobManagementRoles = (allRoles || []).filter(r =>
              (r.is_admin === true || r.is_tenant_admin === true) &&
              !(r.excluded_features || []).includes('admin.job-postings')
            );

            if (jobPosting.tenant_id && jobManagementRoles.length > 0) {
              const roleIds = jobManagementRoles.map(r => r.id);
              const { data: notifyMembersRaw } = await supabase
                .from('member')
                .select('id, email')
                .eq('tenant_id', jobPosting.tenant_id)
                .in('role_id', roleIds)
                .limit(MAX_ADMIN_NOTIFICATIONS + 1);

              const notifyMembers = notifyMembersRaw || [];
              if (notifyMembers.length > MAX_ADMIN_NOTIFICATIONS) {
                console.warn(`[handleJobPostingPaymentWebhook] admin notification recipient list exceeds ${MAX_ADMIN_NOTIFICATIONS} for tenant ${jobPosting.tenant_id}; capping`);
                notifyMembers.length = MAX_ADMIN_NOTIFICATIONS;
              }

              for (const member of notifyMembers) {
                if (!member.email || member.email.endsWith('@deleted.local')) continue;
                const adminResult = await sendEmail({
                  to: member.email,
                  subject: 'New Paid Job Posting Awaiting Approval',
                  tenantId: jobPosting.tenant_id,
                  html: `
                    <h2>New Paid Job Posting Submitted</h2>
                    <p>A non-member has paid and submitted a new job posting that requires approval:</p>
                    <p><strong>Job Details:</strong></p>
                    <ul>
                      <li>Title: ${jobPosting.title}</li>
                      <li>Company: ${jobPosting.company_name}</li>
                      <li>Location: ${jobPosting.location}</li>
                      <li>Posted by: ${jobPosting.contact_name} (${jobPosting.contact_email})</li>
                      <li>Amount Paid: £${jobPosting.amount_paid}</li>
                    </ul>
                    <p>Please log in to the admin portal to review and approve this posting.</p>
                  `
                });
                if (!adminResult?.success) {
                  console.error(`[handleJobPostingPaymentWebhook] admin notification email failed (to ${member.email}) for posting ${jobPosting.id}: ${adminResult?.error || 'unknown'}`);
                }
              }
            }
          } catch (emailError) {
            console.error('[handleJobPostingPaymentWebhook] Email error:', emailError);
          }
        }
        
        return { success: true, job_posting_id: jobPosting.id };
      }
    }

    return { success: true, message: 'Webhook processed' };
  },

  async clearProgramTicketTransactions(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { organizationId, programName, confirmClear } = params;

    if (!confirmClear) {
      return { success: false, error: 'Confirmation required to clear transactions' };
    }

    let query = supabase.from('program_ticket_transaction').delete();

    if (organizationId) {
      query = query.eq('organization_id', organizationId);
    }

    if (programName) {
      query = query.eq('program_name', programName);
    }

    const { error } = await query;

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true, message: 'Transactions cleared' };
  },

  async clearBookings(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { eventId, confirmClear } = params;

    if (!confirmClear) {
      return { success: false, error: 'Confirmation required to clear bookings' };
    }

    let query = supabase.from('booking').delete();

    if (eventId) {
      query = query.eq('event_id', eventId);
    }

    const { error } = await query;

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true, message: 'Bookings cleared' };
  },

  async updateProgramDetails(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { programId, ...updateData } = params;

    if (!programId) {
      return { success: false, error: 'Program ID is required' };
    }

    const { data, error } = await supabase.from('program').update(updateData).eq('id', programId).select().single();

    if (error) {
      return { success: false, error: error.message };
    }

    return { success: true, program: data };
  },

  async updateEventImage(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { eventId, imageUrl, thumbnailUrl } = params;

    if (!eventId) {
      return { success: false, error: 'Event ID is required' };
    }

    const updatePayload = {};
    if (imageUrl !== undefined) updatePayload.image_url = imageUrl;
    if (thumbnailUrl !== undefined) updatePayload.thumbnail_url = thumbnailUrl;

    if (Object.keys(updatePayload).length === 0) {
      return { success: false, error: 'No update data provided' };
    }

    await supabase.from('event').update(updatePayload).eq('id', eventId);

    return { success: true, ...updatePayload };
  },

  // getZohoAuthUrl removed - Zoho CRM integration deprecated

  async registerAttendeeToZoom(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { eventId, bookingId, attendeeEmail, attendeeFirstName, attendeeLastName } = params;

    if (!eventId || !attendeeEmail) {
      return { success: false, error: 'Missing required parameters: eventId and attendeeEmail' };
    }

    // Get the event
    const { data: event, error: eventError } = await supabase
      .from('event')
      .select('*')
      .eq('id', eventId)
      .single();

    if (eventError || !event) {
      return { success: false, error: 'Event not found' };
    }

    // Check if event has a Zoom webinar
    if (!event.zoom_webinar_id) {
      return { success: false, error: 'Event does not have an associated Zoom webinar' };
    }

    // Get the webinar details
    const { data: webinar, error: webinarError } = await supabase
      .from('zoom_webinar')
      .select('*')
      .eq('id', event.zoom_webinar_id)
      .single();

    if (webinarError || !webinar) {
      return { success: false, error: 'Zoom webinar not found' };
    }

    if (!isWebinarsPlusWebinar(webinar) && !webinar.registration_required) {
      return { success: false, error: 'Webinar does not require registration' };
    }

    if (!webinar.zoom_webinar_id && !webinar.zoom_events_event_id) {
      return { success: false, error: 'Webinar not synced with Zoom' };
    }

    if (isWebinarsPlusWebinar(webinar)) {
      const reg = await registerZoomWebinarAttendee(event.tenant_id, webinar, {
        first_name: attendeeFirstName || 'Guest',
        last_name: attendeeLastName || 'Attendee',
        email: attendeeEmail,
      });
      if (!reg.success) {
        return { success: false, error: reg.error || 'Failed to register with Zoom Webinars Plus' };
      }
      const registrantId = reg.ticket_id || reg.registrant_id || null;
      if (bookingId && registrantId) {
        await supabase
          .from('booking')
          .update({ zoom_registrant_id: registrantId })
          .eq('id', bookingId);
      }
      return {
        success: true,
        registrant_id: registrantId,
        join_url: reg.join_url || null,
        already_registered: Boolean(reg.already_registered),
      };
    }

    // Register the attendee to Zoom
    try {
      const token = await getZoomAccessTokenForTenant(event.tenant_id);
      
      console.log(`[Zoom] Registering ${attendeeEmail} for webinar ${webinar.zoom_webinar_id}`);
      
      const zoomResponse = await fetch(
        `https://api.zoom.us/v2/webinars/${webinar.zoom_webinar_id}/registrants`,
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            first_name: attendeeFirstName || 'Guest',
            last_name: attendeeLastName || 'Attendee',
            email: attendeeEmail,
            auto_approve: true
          })
        }
      );

      if (!zoomResponse.ok) {
        const errorData = await zoomResponse.json().catch(() => ({}));
        console.error('[Zoom] Registration error:', errorData);
        
        if (errorData.code === 3027) {
          return { success: true, message: 'Already registered for this webinar' };
        }
        
        return { 
          success: false, 
          error: errorData.message || 'Failed to register with Zoom'
        };
      }

      const zoomData = await zoomResponse.json();
      
      // Update booking with Zoom registrant ID if bookingId provided
      if (bookingId && zoomData.registrant_id) {
        await supabase
          .from('booking')
          .update({ zoom_registrant_id: zoomData.registrant_id })
          .eq('id', bookingId);
      }

      return {
        success: true,
        registrant_id: zoomData.registrant_id,
        join_url: zoomData.join_url
      };
    } catch (error) {
      console.error('[Zoom] Registration error:', error);
      return { success: false, error: error.message || 'Failed to register with Zoom' };
    }
  },

  async registerBookingAttendeesToZoom(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { bookingReference } = params;

    if (!bookingReference) {
      return { success: false, error: 'Booking reference is required' };
    }

    // Get all bookings with this reference
    const { data: bookings, error: bookingsError } = await supabase
      .from('booking')
      .select('*')
      .eq('booking_reference', bookingReference);

    if (bookingsError || !bookings || bookings.length === 0) {
      return { success: false, error: 'Bookings not found' };
    }

    const eventId = bookings[0].event_id;

    // Get the event
    const { data: event, error: eventError } = await supabase
      .from('event')
      .select('*')
      .eq('id', eventId)
      .single();

    if (!eventError && event?.zoom_meeting_id) {
      const { registerBookingZoomMeeting } = await import('../../_lib/bookingZoomMeeting.js');
      const results = await registerBookingZoomMeeting(supabase, event, bookings, getZoomAccessTokenForTenant);
      return { success: results.every(result => result.success), results,
        registered: results.filter(result => result.success).length };
    }
    if (eventError || !event || !event.zoom_webinar_id) {
      return { success: true, message: 'Event has no Zoom webinar', registered: 0 };
    }

    // Get the webinar
    const { data: webinar, error: webinarError } = await supabase
      .from('zoom_webinar')
      .select('*')
      .eq('id', event.zoom_webinar_id)
      .single();

    const isWpBulk = isWebinarsPlusWebinar(webinar);
    if (webinarError || !webinar || (!isWpBulk && !webinar.registration_required) || (!webinar.zoom_webinar_id && !webinar.zoom_events_event_id)) {
      return { success: true, message: 'Webinar does not require registration', registered: 0 };
    }

    const token = isWpBulk ? null : await getZoomAccessTokenForTenant(event.tenant_id);
    const results = [];

    for (const booking of bookings) {
      if (!booking.attendee_email || booking.zoom_registrant_id) {
        continue;
      }

      try {
        if (isWpBulk) {
          const reg = await registerZoomWebinarAttendee(event.tenant_id, webinar, {
            first_name: booking.attendee_first_name || 'Guest',
            last_name: booking.attendee_last_name || 'Attendee',
            email: booking.attendee_email,
          });
          if (reg.success) {
            const registrantId = reg.ticket_id || reg.registrant_id || null;
            if (registrantId) {
              await supabase
                .from('booking')
                .update({ zoom_registrant_id: registrantId })
                .eq('id', booking.id);
            }
            results.push({ email: booking.attendee_email, success: true, registrant_id: registrantId, join_url: reg.join_url || null });
          } else {
            results.push({ email: booking.attendee_email, success: false, error: reg.error || 'Registration failed' });
          }
          continue;
        }
        const zoomResponse = await fetch(
          `https://api.zoom.us/v2/webinars/${webinar.zoom_webinar_id}/registrants`,
          {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              first_name: booking.attendee_first_name || 'Guest',
              last_name: booking.attendee_last_name || 'Attendee',
              email: booking.attendee_email,
              auto_approve: true
            })
          }
        );

        if (zoomResponse.ok) {
          const zoomData = await zoomResponse.json();
          
          await supabase
            .from('booking')
            .update({ zoom_registrant_id: zoomData.registrant_id })
            .eq('id', booking.id);
          
          results.push({ email: booking.attendee_email, success: true, registrant_id: zoomData.registrant_id });
        } else {
          const errorData = await zoomResponse.json().catch(() => ({}));
          results.push({ email: booking.attendee_email, success: false, error: errorData.message || 'Registration failed' });
        }
      } catch (error) {
        results.push({ email: booking.attendee_email, success: false, error: error.message });
      }
    }

    return {
      success: true,
      registered: results.filter(r => r.success).length,
      failed: results.filter(r => !r.success).length,
      results
    };
  },

  // ============ Xero Integration Functions ============
  // NOTE: These legacy functions are deprecated - use /api/xero/* endpoints instead
  // They are kept for backwards compatibility but now use tenant-scoped credentials

  async getXeroAuthUrl(params, req) {
    // This is a legacy function - the new flow uses /api/xero/auth-url
    const tenantContext = await getTenantContext(req, supabase);
    if (!tenantContext?.tenant?.id) {
      throw new Error('Workspace context required for Xero auth');
    }
    
    const xeroCredentials = await getXeroCredentials(tenantContext.tenant.id);
    
    if (!xeroCredentials || !xeroCredentials.client_id) {
      throw new Error('Xero not configured. Please add your Xero credentials in Admin > Integrations.');
    }

    const host = req.headers.host || 'localhost';
    const protocol = req.headers['x-forwarded-proto'] || 'https';
    const redirectUri = `${protocol}://${host}/api/xero/callback`;

    const authUrl = `https://login.xero.com/identity/connect/authorize?` + new URLSearchParams({
      response_type: 'code',
      client_id: xeroCredentials.client_id,
      redirect_uri: redirectUri,
      // Granular scopes (see /api/xero/auth-url.js) — broad accounting.transactions
      // fails with invalid_scope on Xero apps created on/after 2 March 2026.
      scope: 'offline_access accounting.invoices accounting.payments accounting.contacts accounting.settings.read openid profile email',
      state: Buffer.from(JSON.stringify({ tenantId: tenantContext.tenant.id })).toString('base64')
    }).toString();

    return { authUrl };
  },

  async xeroOAuthCallback(params, req) {
    // This is a legacy function - the new flow uses /api/xero/callback
    throw new Error('This function is deprecated. Use /api/xero/callback endpoint instead.');
  },

  async refreshXeroToken(params, req) {
    // This function now requires tenant context
    if (!supabase) throw new Error('Supabase not configured');

    const tenantContext = await getTenantContext(req, supabase);
    if (!tenantContext?.tenant?.id) {
      throw new Error('Workspace context required for Xero token refresh');
    }

    const xeroCredentials = await getXeroCredentials(tenantContext.tenant.id);
    
    if (!xeroCredentials || !xeroCredentials.client_id || !xeroCredentials.client_secret) {
      throw new Error('Xero credentials not configured for this workspace');
    }

    const { data: tokens } = await supabase
      .from('xero_token')
      .select('*')
      .eq('app_tenant_id', tenantContext.tenant.id);

    if (!tokens || tokens.length === 0) {
      throw new Error('No Xero token found. Please authenticate first.');
    }

    const currentToken = tokens[0];

    // Check if token needs refresh
    const expiresAt = new Date(currentToken.expires_at);
    const fiveMinutesFromNow = new Date(Date.now() + 5 * 60 * 1000);

    if (expiresAt > fiveMinutesFromNow) {
      return {
        message: 'Token is still valid',
        expires_at: currentToken.expires_at
      };
    }

    // Refresh the token
    const tokenResponse = await fetch('https://identity.xero.com/connect/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': 'Basic ' + Buffer.from(`${xeroCredentials.client_id}:${xeroCredentials.client_secret}`).toString('base64')
      },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: currentToken.refresh_token,
      }).toString(),
    });

    const tokenData = await tokenResponse.json();

    if (!tokenResponse.ok || tokenData.error) {
      throw new Error(`Failed to refresh token: ${JSON.stringify(tokenData)}`);
    }

    const newExpiresAt = new Date(Date.now() + (tokenData.expires_in * 1000)).toISOString();

    await supabase
      .from('xero_token')
      .update({
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        expires_at: newExpiresAt,
      })
      .eq('id', currentToken.id);

    return {
      success: true,
      message: 'Token refreshed successfully',
      expires_at: newExpiresAt
    };
  },

  async createXeroInvoice(params, req) {
    if (!supabase) throw new Error('Supabase not configured');
    const context = await getTenantContext(req);
    if (!context?.isAuthenticated || !context.tenantId || context.tenantMismatch
        || !(await hasAdminAccess(context))) {
      const error = new Error('Workspace administrator authority is required');
      error.statusCode = 403;
      throw error;
    }
    if (params?.appTenantId && params.appTenantId !== context.tenantId) {
      const error = new Error('Invoice workspace does not match authenticated workspace');
      error.statusCode = 403;
      throw error;
    }

    const {
      organizationName,
      purchaseOrderNumber,
      programName,
      baseTicketPrice,
      totalCost,
      totalTickets,
      offerDetails,
      discountCode,
      discountType,
      discountValue,
      stripePaymentIntentId,
      internalReference,
      appTenantId: providedTenantId,
      eventXeroAccountCode,
      eventId
    } = params;

    if (!organizationName || !programName || totalCost === undefined || !totalTickets) {
      throw new Error('Missing required parameters: organizationName, programName, totalCost, totalTickets');
    }
    
    // Only authenticated tenant authority may select the accounting company.
    const appTenantId = context.tenantId;
    
    if (!appTenantId) {
      throw new Error('A workspace is required for Xero (sign in again, or supply the workspace ID)');
    }

    // Get valid Xero token
    const { accessToken, tenantId } = await getValidXeroAccessToken(appTenantId);

    // Find or create contact
    const contactId = await findOrCreateXeroContact(accessToken, tenantId, organizationName);
    
    // Get Xero settings from system settings - tenant-scoped
    const { data: accountCodeSetting } = await supabase
      .from('system_settings')
      .select('setting_value')
      .eq('setting_key', 'xero_sales_account_code')
      .eq('tenant_id', appTenantId)
      .maybeSingle();
    
    const systemDefaultAccountCode = accountCodeSetting?.setting_value || '200';
    
    let resolvedEventCode = (eventXeroAccountCode || '').trim();
    if (!resolvedEventCode && eventId) {
      const { data: eventRecord } = await supabase
        .from('event')
        .select('xero_account_code')
        .eq('id', eventId)
        .eq('tenant_id', appTenantId)
        .maybeSingle();
      resolvedEventCode = (eventRecord?.xero_account_code || '').trim();
    }
    const xeroAccountCode = resolvedEventCode || systemDefaultAccountCode;
    
    const { data: invoiceStatusSetting } = await supabase
      .from('system_settings')
      .select('setting_value')
      .eq('setting_key', 'xero_invoice_status')
      .eq('tenant_id', appTenantId)
      .maybeSingle();
    
    const xeroInvoiceStatus = invoiceStatusSetting?.setting_value || 'DRAFT';

    // Calculate unit price
    const unitPrice = (totalCost / totalTickets).toFixed(2);

    // Build line description
    let description = `${programName} tickets.\nPrice: £${baseTicketPrice}`;
    if (offerDetails) {
      description += `\nOffer: ${offerDetails}`;
    }
    if (internalReference) {
      description += `\nRef: ${internalReference}`;
    }
    if (discountCode) {
      const discountDisplay = discountType === 'percentage'
        ? `${discountValue}%`
        : `£${(discountValue || 0).toFixed(2)}`;
      description += `\nDiscount Code: ${discountCode} (${discountDisplay} off)`;
    }
    if (stripePaymentIntentId) {
      description += `\nStripe Payment ID: ${stripePaymentIntentId}`;
    }

    // Create invoice
    const invoicePayload = {
      Invoices: [{
        Type: 'ACCREC',
        Contact: { ContactID: contactId },
        Reference: purchaseOrderNumber || '',
        Status: xeroInvoiceStatus,
        DueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        LineItems: [{
          Description: description,
          Quantity: totalTickets,
          UnitAmount: unitPrice,
          AccountCode: xeroAccountCode
        }]
      }]
    };

    const invoiceResponse = await fetch('https://api.xero.com/api.xro/2.0/Invoices', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'xero-tenant-id': tenantId,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(invoicePayload)
    });

    const invoiceData = await invoiceResponse.json();

    if (!invoiceResponse.ok || !invoiceData.Invoices || invoiceData.Invoices.length === 0) {
      throw new Error(`Failed to create invoice: ${JSON.stringify(invoiceData)}`);
    }

    const invoice = invoiceData.Invoices[0];

    return {
      success: true,
      invoice_id: invoice.InvoiceID,
      invoice_number: invoice.InvoiceNumber,
      total: invoice.Total,
      status: invoice.Status
    };
  },

  async updateXeroInvoicePO(params, req) {
    if (!supabase) throw new Error('Supabase not configured');

    // Verify authentication
    const session = await getSession(req);
    if (!session?.data?.memberId) {
      throw new Error('Authentication required - please refresh the page and try again');
    }
    const memberId = session.data.memberId;

    const { bookingGroupReference, purchaseOrderNumber } = params;

    if (!bookingGroupReference) {
      throw new Error('Missing required parameter: bookingGroupReference');
    }

    if (!purchaseOrderNumber || !String(purchaseOrderNumber).trim()) {
      throw new Error('Missing required parameter: purchaseOrderNumber');
    }

    const trimmedPo = String(purchaseOrderNumber).trim();

    // Verify the caller owns a row in this group; that row's tenant is then
    // used to scope every subsequent read/write.
    const { data: ownerRow, error: ownerError } = await supabase
      .from('booking')
      .select('id, member_id, tenant_id')
      .eq('booking_group_reference', bookingGroupReference)
      .eq('member_id', memberId)
      .limit(1)
      .maybeSingle();

    if (ownerError) {
      throw new Error(`Failed to fetch booking: ${ownerError.message}`);
    }

    if (!ownerRow) {
      throw new Error('Not authorized to update this booking');
    }

    // Scope the invoice lookup by the verified owner row's tenant so the
    // group reference can never resolve to another tenant's invoice.
    let invoiceLookup = supabase
      .from('booking')
      .select('xero_invoice_id, xero_invoice_number, tenant_id')
      .eq('booking_group_reference', bookingGroupReference)
      .not('xero_invoice_id', 'is', null);

    if (ownerRow.tenant_id) {
      invoiceLookup = invoiceLookup.eq('tenant_id', ownerRow.tenant_id);
    }

    const { data: invoiceRow } = await invoiceLookup.limit(1).maybeSingle();

    // Save locally first so the user's edit survives a Xero outage.
    let updateQuery = supabase
      .from('booking')
      .update({
        purchase_order_number: trimmedPo,
        po_to_follow: false
      })
      .eq('booking_group_reference', bookingGroupReference);

    if (ownerRow.tenant_id) {
      updateQuery = updateQuery.eq('tenant_id', ownerRow.tenant_id);
    }

    const { error: updateError } = await updateQuery;

    if (updateError) {
      throw new Error(`Failed to update booking PO number: ${updateError.message}`);
    }

    console.log(`[updateXeroInvoicePO] Booking PO number saved locally for group ${bookingGroupReference}`);

    // Legacy rows may pre-date the tenant_id backfill; fall back to the member's tenant.
    let appTenantId = invoiceRow?.tenant_id || ownerRow.tenant_id || null;
    if (!appTenantId) {
      const { data: memberData } = await supabase
        .from('member')
        .select('tenant_id')
        .eq('id', memberId)
        .single();
      appTenantId = memberData?.tenant_id || null;
    }

    let xeroUpdated = false;
    let xeroError = null;
    try {
      const _provider = await getAccountingProvider(appTenantId);
      const _r = await _provider.pushPurchaseOrder({
        appTenantId,
        xeroInvoiceId: invoiceRow?.xero_invoice_id || null,
        purchaseOrderNumber: trimmedPo,
        contextLabel: `updateXeroInvoicePO group ${bookingGroupReference}`
      });
      xeroUpdated = _r.xeroUpdated;
      xeroError = _r.xeroError;
    } catch (_provErr) {
      xeroError = _provErr.message;
    }

    try {
      const { sendPoSubmissionNotification } = await import('../../_lib/poNotificationEmail.js');
      const { data: notifyBooking } = await supabase
        .from('booking')
        .select('booking_reference, event_id, attendee_first_name, attendee_last_name, attendee_email')
        .eq('booking_group_reference', bookingGroupReference)
        .eq('tenant_id', appTenantId || ownerRow.tenant_id)
        .limit(1)
        .maybeSingle();

      let eventName = '';
      if (notifyBooking?.event_id) {
        const { data: ev } = await supabase
          .from('event')
          .select('title')
          .eq('id', notifyBooking.event_id)
          .maybeSingle();
        eventName = ev?.title || '';
      }

      let submitterName = [notifyBooking?.attendee_first_name, notifyBooking?.attendee_last_name]
        .filter(Boolean).join(' ').trim();
      let submitterEmail = notifyBooking?.attendee_email || '';
      if (!submitterName || !submitterEmail) {
        const { data: memberRow } = await supabase
          .from('member')
          .select('first_name, last_name, email')
          .eq('id', memberId)
          .maybeSingle();
        if (memberRow) {
          if (!submitterName) {
            submitterName = [memberRow.first_name, memberRow.last_name].filter(Boolean).join(' ').trim();
          }
          if (!submitterEmail) submitterEmail = memberRow.email || '';
        }
      }

      await sendPoSubmissionNotification({
        tenantId: appTenantId || ownerRow.tenant_id,
        bookingReference: notifyBooking?.booking_reference || bookingGroupReference,
        eventName,
        purchaseOrderNumber: trimmedPo,
        submitterName,
        submitterEmail,
        bookingType: 'event',
      });
    } catch (notifyErr) {
      console.error('[updateXeroInvoicePO] PO notification email failed:', notifyErr.message);
    }

    return {
      success: true,
      invoice_id: invoiceRow?.xero_invoice_id || null,
      invoice_number: invoiceRow?.xero_invoice_number || null,
      reference: trimmedPo,
      xeroUpdated,
      xeroError
    };
  },

  async getXeroConnectionStatus(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { appTenantId } = params || {};
    
    // Build query with optional tenant filter
    let query = supabase
      .from('xero_token')
      .select('expires_at, tenant_id, app_tenant_id');
    
    if (appTenantId) {
      query = query.eq('app_tenant_id', appTenantId);
    }
    
    const { data: tokens } = await query;

    if (!tokens || tokens.length === 0) {
      return {
        connected: false,
        message: appTenantId 
          ? 'Xero not connected for this workspace. Please authenticate.'
          : 'Xero not connected. Please authenticate.'
      };
    }

    const token = tokens[0];
    const expiresAt = new Date(token.expires_at);
    const now = new Date();

    return {
      connected: true,
      tenant_id: token.tenant_id,
      app_tenant_id: token.app_tenant_id,
      expires_at: token.expires_at,
      is_expired: expiresAt <= now
    };
  },

  // Test handler to simulate Stripe payment recording in Xero without actual Stripe transactions
  async testXeroPaymentRecording(params, req) {
    if (!supabase) throw new Error('Supabase not configured');

    const { invoiceId, amount, testReference, appTenantId: providedTenantId } = params;
    const debug = {};

    // Validate inputs
    if (!invoiceId) {
      return { success: false, error: 'Invoice ID is required (Xero InvoiceID or Invoice Number)' };
    }
    if (!amount || amount <= 0) {
      return { success: false, error: 'Amount must be a positive number' };
    }
    
    // Derive appTenantId from session if not provided (backward compatibility)
    let appTenantId = providedTenantId;
    if (!appTenantId && req) {
      const sessionMember = await getSessionMember(req);
      if (sessionMember?.tenant_id) {
        appTenantId = sessionMember.tenant_id;
        console.log('[testXeroPaymentRecording] Derived appTenantId from session:', appTenantId);
      }
    }
    
    if (!appTenantId) {
      return { success: false, error: 'A workspace is required for Xero (sign in again, or supply the workspace ID)' };
    }

    try {
      // Get valid Xero token
      const { accessToken, tenantId } = await getValidXeroAccessToken(appTenantId);
      debug.tokenObtained = true;

      // Get Stripe bank account code from system settings - tenant-scoped
      const { data: stripeBankCodeSetting } = await supabase
        .from('system_settings')
        .select('setting_value')
        .eq('setting_key', 'xero_stripe_bank_account_code')
        .eq('tenant_id', appTenantId)
        .maybeSingle();

      const stripeBankAccountCode = stripeBankCodeSetting?.setting_value;
      debug.stripeBankAccountCode = stripeBankAccountCode || 'NOT CONFIGURED';

      if (!stripeBankAccountCode) {
        return {
          success: false,
          error: 'Stripe bank account code not configured in Event Settings',
          debug
        };
      }

      // First, fetch the invoice to verify it exists and get its status
      let invoiceUrl;
      // If it looks like an invoice number (starts with letters like INV, SI, etc.), search by number using where clause
      if (invoiceId.match(/^[A-Z]{2,}/i)) {
        // Xero requires the where clause format for filtering by InvoiceNumber
        invoiceUrl = `https://api.xero.com/api.xro/2.0/Invoices?where=InvoiceNumber=="${encodeURIComponent(invoiceId)}"`;
      } else {
        // Assume it's a UUID/InvoiceID
        invoiceUrl = `https://api.xero.com/api.xro/2.0/Invoices/${invoiceId}`;
      }
      debug.requestedInvoiceId = invoiceId;
      debug.invoiceUrl = invoiceUrl;

      console.log(`[TestXeroPayment] Fetching invoice: ${invoiceUrl}`);
      const invoiceResponse = await fetch(invoiceUrl, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'xero-tenant-id': tenantId,
          'Accept': 'application/json'
        }
      });

      const invoiceData = await invoiceResponse.json();
      const invoice = invoiceData?.Invoices?.[0];

      if (!invoice) {
        return {
          success: false,
          error: `Invoice not found: ${invoiceId}`,
          debug: { ...debug, invoiceResponse: JSON.stringify(invoiceData).substring(0, 500) }
        };
      }

      debug.invoiceFound = true;
      debug.invoiceNumber = invoice.InvoiceNumber;
      debug.invoiceStatus = invoice.Status;
      debug.invoiceTotal = invoice.Total;
      debug.invoiceAmountDue = invoice.AmountDue;

      // Check if invoice is AUTHORISED
      if (invoice.Status !== 'AUTHORISED') {
        return {
          success: false,
          error: `Invoice is ${invoice.Status} - must be AUTHORISED for payment recording. Change Invoice Status to "Live" in Event Settings.`,
          debug
        };
      }

      // Get bank account ID from account code
      console.log(`[TestXeroPayment] Looking up bank account: ${stripeBankAccountCode}`);
      const accountsResponse = await fetch(`https://api.xero.com/api.xro/2.0/Accounts?where=Code=="${stripeBankAccountCode}"`, {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'xero-tenant-id': tenantId,
          'Accept': 'application/json'
        }
      });

      const accountsData = await accountsResponse.json();
      const bankAccount = accountsData?.Accounts?.[0];

      if (!bankAccount?.AccountID) {
        return {
          success: false,
          error: `Bank account not found for code: ${stripeBankAccountCode}. Check your Stripe Bank Account Code in Event Settings.`,
          debug: { ...debug, accountsResponse: JSON.stringify(accountsData).substring(0, 500) }
        };
      }

      debug.bankAccountFound = true;
      debug.bankAccountName = bankAccount.Name;
      debug.bankAccountId = bankAccount.AccountID;

      // Create payment
      const paymentPayload = {
        Invoice: { InvoiceID: invoice.InvoiceID },
        Account: { AccountID: bankAccount.AccountID },
        Date: new Date().toISOString().split('T')[0],
        Amount: parseFloat(amount),
        Reference: testReference || `TEST-${Date.now()}`
      };

      console.log(`[TestXeroPayment] Creating payment: ${JSON.stringify(paymentPayload)}`);

      const paymentResponse = await fetch('https://api.xero.com/api.xro/2.0/Payments', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'xero-tenant-id': tenantId,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        },
        body: JSON.stringify({ Payments: [paymentPayload] })
      });

      const paymentData = await paymentResponse.json();

      if (paymentData?.Payments?.[0]?.PaymentID) {
        console.log(`[TestXeroPayment] Payment recorded successfully: ${paymentData.Payments[0].PaymentID}`);
        return {
          success: true,
          message: 'Payment recorded successfully in Xero',
          paymentId: paymentData.Payments[0].PaymentID,
          invoiceNumber: invoice.InvoiceNumber,
          amount: parseFloat(amount),
          reference: paymentPayload.Reference,
          bankAccount: bankAccount.Name,
          debug
        };
      } else {
        console.error(`[TestXeroPayment] Payment failed: ${JSON.stringify(paymentData)}`);
        return {
          success: false,
          error: 'Failed to create payment in Xero',
          xeroError: paymentData?.ErrorMessage || JSON.stringify(paymentData).substring(0, 500),
          debug
        };
      }

    } catch (error) {
      console.error(`[TestXeroPayment] Error: ${error.message}`);
      return {
        success: false,
        error: error.message,
        debug
      };
    }
  },

  async backfillJobPostingCreatedDates(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    // Find all job postings where created_date is null but created_at exists
    const { data: jobsToFix, error: fetchError } = await supabase
      .from('job_posting')
      .select('id, created_at, created_date')
      .is('created_date', null);
    
    if (fetchError) {
      return { success: false, error: fetchError.message };
    }
    
    if (!jobsToFix || jobsToFix.length === 0) {
      return { success: true, message: 'No job postings need updating', updated: 0 };
    }
    
    let updatedCount = 0;
    const errors = [];
    
    for (const job of jobsToFix) {
      const dateToUse = job.created_at || new Date().toISOString();
      
      const { error: updateError } = await supabase
        .from('job_posting')
        .update({ created_date: dateToUse })
        .eq('id', job.id);
      
      if (updateError) {
        errors.push({ id: job.id, error: updateError.message });
      } else {
        updatedCount++;
      }
    }
    
    return {
      success: errors.length === 0,
      message: `Updated ${updatedCount} of ${jobsToFix.length} job postings`,
      updated: updatedCount,
      total: jobsToFix.length,
      errors: errors.length > 0 ? errors : undefined
    };
  },

  // ============ Organization Notes CRUD ============
  
  async getOrganizationNotes(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { organization_id } = params;
    
    if (!organization_id) {
      return { success: false, error: 'Organization ID is required' };
    }

    // Fetch notes
    const { data: notes, error: fetchError } = await supabase
      .from('organization_note')
      .select('*')
      .eq('organization_id', organization_id)
      .order('created_at', { ascending: false });

    if (fetchError) {
      return { success: false, error: fetchError.message };
    }

    // Get member names for the notes
    const memberIds = [...new Set((notes || []).map(n => n.member_id))];
    let membersMap = {};
    
    if (memberIds.length > 0) {
      const { data: members } = await supabase
        .from('member')
        .select('id, first_name, last_name, email')
        .in('id', memberIds);
      
      if (members) {
        membersMap = members.reduce((acc, m) => {
          acc[m.id] = m;
          return acc;
        }, {});
      }
    }

    // Enrich notes with member info
    const enrichedNotes = (notes || []).map(note => ({
      ...note,
      member_name: membersMap[note.member_id] 
        ? `${membersMap[note.member_id].first_name || ''} ${membersMap[note.member_id].last_name || ''}`.trim() || membersMap[note.member_id].email
        : 'Unknown',
      member_email: membersMap[note.member_id]?.email || null
    }));

    return { success: true, notes: enrichedNotes };
  },

  async createOrganizationNote(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { organization_id, member_id, content } = params;
    
    if (!organization_id || !member_id || !content) {
      return { success: false, error: 'Organization ID, member ID, and content are required' };
    }

    const { data: note, error: insertError } = await supabase
      .from('organization_note')
      .insert({
        organization_id,
        member_id,
        content: content.trim(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .select()
      .single();

    if (insertError) {
      return { success: false, error: insertError.message };
    }

    // Get member info for the response
    const { data: member } = await supabase
      .from('member')
      .select('id, first_name, last_name, email')
      .eq('id', member_id)
      .single();

    return {
      success: true,
      note: {
        ...note,
        member_name: member 
          ? `${member.first_name || ''} ${member.last_name || ''}`.trim() || member.email
          : 'Unknown',
        member_email: member?.email || null
      }
    };
  },

  async updateOrganizationNote(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { note_id, content } = params;
    
    if (!note_id || !content) {
      return { success: false, error: 'Note ID and content are required' };
    }

    // Check if note exists
    const { data: existingNote, error: fetchError } = await supabase
      .from('organization_note')
      .select('*')
      .eq('id', note_id)
      .single();

    if (fetchError || !existingNote) {
      return { success: false, error: 'Note not found' };
    }

    const { data: updatedNote, error: updateError } = await supabase
      .from('organization_note')
      .update({
        content: content.trim(),
        updated_at: new Date().toISOString()
      })
      .eq('id', note_id)
      .select()
      .single();

    if (updateError) {
      return { success: false, error: updateError.message };
    }

    return { success: true, note: updatedNote };
  },

  async deleteOrganizationNote(params) {
    if (!supabase) throw new Error('Supabase not configured');
    
    const { note_id } = params;
    
    if (!note_id) {
      return { success: false, error: 'Note ID is required' };
    }

    // Check if note exists
    const { data: existingNote, error: fetchError } = await supabase
      .from('organization_note')
      .select('id')
      .eq('id', note_id)
      .single();

    if (fetchError || !existingNote) {
      return { success: false, error: 'Note not found' };
    }

    const { error: deleteError } = await supabase
      .from('organization_note')
      .delete()
      .eq('id', note_id);

    if (deleteError) {
      return { success: false, error: deleteError.message };
    }

    return { success: true };
  }
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const { functionName, ...queryParams } = req.query;

  // Handle OAuth callbacks that come as GET requests
  const oauthCallbackFunctions = ['xeroOAuthCallback'];
  
  if (req.method === 'GET' && oauthCallbackFunctions.includes(functionName)) {
    try {
      const handlerFn = functionHandlers[functionName];
      if (!handlerFn) {
        return res.status(404).send('Callback handler not found');
      }
      
      // Pass query params (code, state, error) as the params
      const result = await handlerFn(queryParams, req);
      
      // Return an HTML page that closes the popup
      const html = `
        <!DOCTYPE html>
        <html>
          <head><title>Authentication Complete</title></head>
          <body>
            <h2>${result.success ? '✓ Authentication Successful' : '✗ Authentication Failed'}</h2>
            <p>${result.message || (result.success ? 'You can close this window.' : 'Please try again.')}</p>
            <script>
              setTimeout(function() { window.close(); }, 2000);
            </script>
          </body>
        </html>
      `;
      res.setHeader('Content-Type', 'text/html');
      return res.status(200).send(html);
    } catch (error) {
      console.error(`OAuth callback ${functionName} error:`, error);
      const html = `
        <!DOCTYPE html>
        <html>
          <head><title>Authentication Error</title></head>
          <body>
            <h2>✗ Authentication Failed</h2>
            <p>${error.message || 'An error occurred during authentication.'}</p>
            <script>
              setTimeout(function() { window.close(); }, 3000);
            </script>
          </body>
        </html>
      `;
      res.setHeader('Content-Type', 'text/html');
      return res.status(200).send(html);
    }
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  
  try {
    const handlerFn = functionHandlers[functionName];
    
    if (!handlerFn) {
      console.log(`Function called: ${functionName}`, req.body);
      return res.json({ 
        success: false, 
        error: `Function '${functionName}' is not yet implemented in serverless`
      });
    }

    if (['createBooking', 'createOneOffEventBooking'].includes(functionName)
      || (functionName === 'createStripePaymentIntent' && req.body?.metadata?.event_id
        && req.body?.metadata?.payment_type !== 'donation')) {
      const tenant = await resolveTenantFromRequest(req);
      await assertEventCodeOfConduct(supabase, tenant?.id, req.body);
    }
    const result = functionName === 'createOneOffEventBooking'
      ? await runBookingCreditAttempt({ db: supabase, req, body: req.body, source: 'booking',
        work: () => handlerFn(req.body, req) })
      : await handlerFn(req.body, req);
    if (['createBooking', 'createOneOffEventBooking'].includes(functionName)
        && result?.success && !result.communication_offer) {
      try {
        const tenant = await resolveTenantFromRequest(req);
        result.communication_offer = await recoverEventRegistrationConsent(supabase, {
          tenantId: tenant?.id, eventKind: 'simple', eventId: req.body.eventId,
          purchaseReference: result.booking_group_reference || result.booking_reference,
          purchaser: await getSessionMember(req), recoveryNonce: req.body.communication_nonce,
          allocation: req.body.allocation_invitation_token,
        });
      } catch { /* Optional recovery never changes booking success. */ }
    }
    return res.json(result);
  } catch (error) {
    console.error(`Function ${functionName} error:`, error);
    return res.status(error.statusCode || 500).json({ error: error.message || 'Function execution failed',
      ...(error.code ? { code: error.code } : {}) });
  }
}

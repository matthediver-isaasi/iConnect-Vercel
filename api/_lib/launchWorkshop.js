/** Workshop requests: public availability and submission, platform management and email. */
import { createHash } from 'node:crypto';
import {
  BOOKED_STATUSES, dateRange, durationLabel, LOCATIONS, longDateTime, OPEN_STATUSES, pounds, readRequest, renderTerms,
  cancellationNotice, settingsFromRow, STATUSES, validateSettings,
} from '../../shared/launchWorkshop.js';
import { loadPublicPartnership } from './launchPartnership.js';

const NOT_INSTALLED = new Set(['42P01', 'PGRST202', 'PGRST205', '42883']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

export class WorkshopError extends Error {
  constructor(message, status = 400, code) { super(message); this.status = status; this.code = code; }
}

function check({ data, error }) {
  if (!error) return data;
  if (NOT_INSTALLED.has(error.code)) throw new WorkshopError('Workshop booking has not been installed yet.', 503, 'NOT_INSTALLED');
  if (/^PT\d{3}$/.test(error.code || '')) throw new WorkshopError(error.message, Number(error.code.slice(2)));
  throw error;
}

const readSettings = async (db) => {
  const row = check(await db.from('launch_workshop_settings').select('*').eq('id', true).maybeSingle());
  if (!row) throw new WorkshopError('Workshop booking has not been installed yet.', 503, 'NOT_INSTALLED');
  return settingsFromRow(row);
};

const hash = (text) => createHash('sha256').update(text).digest('hex');
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const paragraphs = (...lines) => lines.filter(Boolean).map((line) => `<p>${escape(line)}</p>`).join('');

/** The published plans a request can name, each with its own terms or the general ones. */
async function loadPlanTerms(db, settings) {
  const partnership = await loadPublicPartnership(db);
  if (!partnership) return [];
  // Not loadPublicPartnership's output: the pricing feed has no need of the terms.
  const { data, error } = await db.from('launch_partnership_package').select('*');
  if (error) throw error;
  const own = new Map((data || []).map((row) => [row.plan_code, String(row.workshop_terms || '').trim()]));
  return partnership.packages.map((pkg) => {
    const terms = renderTerms(own.get(pkg.planCode) || settings.terms, settings);
    return { code: pkg.planCode, name: pkg.planName, workshopDays: pkg.workshop.durationDays, terms, termsVersion: hash(terms) };
  });
}

/** What anyone may see: wording, policy figures and open dates. Nothing about other requests. */
export async function loadPublicWorkshop(db) {
  const settings = await readSettings(db);
  const openDates = async (name, args) => (check(await db.rpc(name, args)) || [])
    .map((slot) => ({ start: slot.day.slice(0, 10), end: slot.end_day.slice(0, 10) }));
  const plans = await Promise.all((await loadPlanTerms(db, settings)).map(async (plan) => (
    { ...plan, slots: await openDates('launch_workshop_plan_slots', { p_plan: plan.code }) })));
  const terms = renderTerms(settings.terms, settings);
  return {
    title: settings.title,
    description: settings.description,
    // The shared terms and dates apply only while no plan is published.
    terms,
    termsVersion: hash(terms),
    slots: plans.length ? [] : await openDates('launch_workshop_open_slots'),
    plans,
    defaultPlan: (plans.find((plan) => plan.code === settings.defaultPlan) || plans[0])?.code || '',
    venueShare: settings.venueShare,
    noticeDays: settings.noticeDays,
    feeMinor: settings.feeMinor,
    privacyUrl: settings.privacyUrl,
    contactEmail: settings.contactEmail,
  };
}

// System mail: from the platform's own address, never a tenant's.
const send = async (email, message) => {
  try {
    const result = await email({ ...message, systemEmail: true, skipFooter: true, disableTracking: true, resolveTransactionalPreferences: false });
    return result?.success === true;
  } catch (error) {
    console.error('[launch-workshop] email failed:', error.message);
    return false;
  }
};

/**
 * A workspace's workshop. A request made before its trial began carries no
 * workspace, so it is recognised by the email address of anyone on the team.
 */
export async function loadWorkspaceWorkshop(db, { tenantId, tenantUserId, memberId }) {
  const read = ({ data, error }) => { if (error) throw error; return data; };
  const [tenant, users, member] = await Promise.all([
    db.from('tenant').select('name, onboarding_data').eq('id', tenantId).maybeSingle().then(read),
    db.from('tenant_user').select('id, identity_id, email, first_name, last_name').eq('tenant_id', tenantId).then(read),
    !tenantUserId && memberId
      ? db.from('member').select('email, first_name, last_name').eq('tenant_id', tenantId).eq('id', memberId).maybeSingle().then(read) : null,
  ]);
  // A sign-in usually names the person by their identity, not their team row.
  let me = tenantUserId
    ? (users || []).find((user) => user.id === tenantUserId || user.identity_id === tenantUserId)
    : member;
  if (!me && tenantUserId) {
    me = await db.from('tenant_identity').select('email, first_name, last_name').eq('id', tenantUserId).maybeSingle().then(read);
  }
  const lower = (value) => String(value || '').trim().toLowerCase();
  const account = {
    email: lower(me?.email),
    fullName: [me?.first_name, me?.last_name].filter(Boolean).join(' '),
    organisationName: tenant?.name || '',
  };
  const teamEmails = [...new Set([account.email, ...(users || []).map((user) => lower(user.email))].filter(Boolean))];
  const hidden = { eligible: false, booking: null, account, teamEmails };
  let rows;
  try {
    rows = teamEmails.length ? check(await db.from('launch_workshop_request')
      .select('reference, status, preferred_date, preferred_end_date, starts_at, created_at')
      .in('email', teamEmails).in('status', BOOKED_STATUSES).order('created_at', { ascending: false }).limit(1)) : [];
  } catch (error) {
    if (error.code === 'NOT_INSTALLED') return hidden;
    throw error;
  }
  const found = rows?.[0];
  return {
    // Offered to organisations that signed themselves up, not established ones.
    eligible: Boolean(tenant?.onboarding_data?.getting_started),
    booking: found ? {
      reference: found.reference, status: found.status, preferredDate: found.preferred_date, preferredEndDate: found.preferred_end_date,
      startsAt: found.starts_at, requestedAt: found.created_at,
    } : null,
    account,
    teamEmails,
  };
}

export async function submitWorkshopRequest(db, body, { ip, adminBaseUrl, email, salt = '', bookedEmails }) {
  // A hidden field that people never see; only scripts fill it in.
  if (body.company_url) throw new WorkshopError('Your request could not be sent.');
  const { values, errors } = readRequest(body);
  if (errors) throw Object.assign(new WorkshopError(Object.values(errors)[0]), { errors });
  if (!UUID.test(body.submissionKey || '')) throw new WorkshopError('Reload the page and try again.');
  const settings = await readSettings(db);
  // An unknown or withdrawn plan gets the general terms, and the version check catches any difference.
  const plan = body.planCode ? (await loadPlanTerms(db, settings)).find((p) => p.code === body.planCode) : null;
  const terms = plan?.terms ?? renderTerms(settings.terms, settings);
  if (body.termsVersion !== hash(terms)) {
    throw new WorkshopError('The terms have been updated. Please read them again before sending your request.', 409, 'TERMS_CHANGED');
  }

  // A retry of the same submission is not a second booking.
  const existing = check(await db.from('launch_workshop_request').select('id')
    .in('email', [...new Set([values.email, ...(bookedEmails || [])])]).in('status', BOOKED_STATUSES)
    .neq('submission_key', body.submissionKey).limit(1));
  if (existing?.length) {
    throw new WorkshopError(bookedEmails
      ? 'Your organisation already has a workshop request. See Plan & billing.'
      : 'We already have a workshop request from this email address. Our team will be in touch.', 409, 'DUPLICATE');
  }

  let result;
  try {
    result = check(await db.rpc('launch_workshop_submit', {
      p_request: { ...values, terms_text: terms, plan_code: plan?.code || '' },
      p_submission_key: body.submissionKey,
      p_ip_hash: ip ? hash(`${salt}:${ip}`) : null,
    }));
  } catch (error) {
    if (error.message === 'date_unavailable') {
      throw new WorkshopError('That date has just become unavailable. Please choose another.', 409, 'DATE_UNAVAILABLE');
    }
    if (error.message === 'duplicate_request') {
      throw new WorkshopError('We already have a request from this email address for that date. Our team will be in touch.', 409, 'DUPLICATE');
    }
    if (error.status === 429) throw new WorkshopError('Too many requests. Please try again later.', 429);
    throw error;
  }
  if (result.replayed) return { reference: result.reference };

  // The finish comes from the published event, not from the browser.
  const date = values.preferred_date ? dateRange(values.preferred_date, result.end_date) : 'No date chosen';
  const acknowledged = await send(email, {
    to: values.email,
    replyTo: settings.contactEmail,
    subject: "We've received your iConnect workshop request",
    html: paragraphs(
      'Thank you for requesting an iConnect Launch Discovery Workshop.',
      "We're looking forward to learning more about your organisation and exploring how we can help you achieve your goals.",
      'Our team will be in touch to discuss your requirements and confirm your workshop arrangements.',
      'Please note that your preferred date is provisional until confirmed by our team.',
      `Your reference: ${result.reference}`,
    ),
  });
  if (acknowledged) {
    const { error } = await db.from('launch_workshop_request').update({ acknowledgement_sent_at: new Date().toISOString() }).eq('id', result.id);
    if (error) console.error('[launch-workshop] could not record acknowledgement:', error.message);
  }
  const link = `${adminBaseUrl}/platform/admin?workshop=${result.id}`;
  for (const to of settings.notificationEmails) {
    await send(email, {
      to,
      replyTo: values.email,
      subject: `New workshop request: ${values.organisation_name}`.replace(/[\r\n]+/g, ' '),
      html: `${paragraphs(`Organisation: ${values.organisation_name}`, `Proposed date: ${date}`, `Reference: ${result.reference}`)}<p><a href="${escape(link)}">Open the request in platform administration</a></p>`,
    });
  }
  return { reference: result.reference };
}

function confirmationHtml(row, settings) {
  const location = LOCATIONS.find((l) => l.key === row.location)?.admin;
  return paragraphs(
    `Dear ${row.full_name},`,
    `Your iConnect Launch Discovery Workshop for ${row.organisation_name} is confirmed.`,
    `Starts: ${longDateTime(row.starts_at)} (UK time)`,
    `Finishes: ${longDateTime(row.ends_at)} (UK time)`,
    `Duration: ${durationLabel(row.duration_half_days)}`,
    `Location: ${row.agreed_location ? `${location}, ${row.agreed_location}` : location}`,
    row.location === 'venue' && row.venue_contribution_minor !== null
      && `Your contribution to the meeting space: ${pounds(Number(row.venue_contribution_minor))}${row.venue_cost_minor !== null ? ` of ${pounds(Number(row.venue_cost_minor))}` : ''}`,
    cancellationNotice(row.cancellation_notice_days, Number(row.cancellation_fee_minor)),
    `Questions or changes: ${settings.contactEmail} (reference ${row.reference}).`,
  );
}

const readOne = async (db, id) => {
  if (!UUID.test(id || '')) throw new WorkshopError('Request not found', 404);
  const row = check(await db.from('launch_workshop_request').select('*').eq('id', id).maybeSingle());
  if (!row) throw new WorkshopError('Request not found', 404);
  return row;
};

async function sendConfirmation(db, id, email) {
  const [row, settings] = await Promise.all([readOne(db, id), readSettings(db)]);
  if (row.status !== 'confirmed') throw new WorkshopError('Only a confirmed workshop can be emailed', 409);
  const sent = await send(email, {
    to: row.email,
    replyTo: settings.contactEmail,
    subject: 'Your iConnect workshop is confirmed',
    html: confirmationHtml(row, settings),
  });
  if (sent) check(await db.from('launch_workshop_request').update({ confirmation_sent_at: new Date().toISOString() }).eq('id', id));
  return sent;
}

/** Everything the platform screens show. */
export async function loadWorkshopAdmin(db) {
  try {
    const settings = await readSettings(db);
    const [dates, requests, owners, packages] = await Promise.all([
      db.from('launch_workshop_date').select('*').order('day').limit(1000),
      db.from('launch_workshop_request').select('*').order('created_at', { ascending: false }).limit(500),
      db.from('platform_owner').select('email'),
      db.from('launch_partnership_package').select('plan_code, workshop_half_days, enabled, published'),
    ]);
    const rows = check(requests).map(({ ip_hash, submission_key, ...row }) => row);
    // A trial workspace is linked when the requester's address is one of its users.
    const emails = [...new Set(rows.map((r) => r.email))];
    const workspaces = new Map();
    for (let i = 0; i < emails.length; i += 100) {
      const { data, error } = await db.from('tenant_user').select('email, tenant:tenant_id(name, slug)').in('email', emails.slice(i, i + 100));
      if (error) { console.error('[launch-workshop] workspaces could not be read:', error.message); break; }
      for (const user of data || []) {
        if (user.tenant) workspaces.set(user.email.toLowerCase(), [...(workspaces.get(user.email.toLowerCase()) || []), user.tenant]);
      }
    }
    return {
      installed: true,
      settings,
      dates: check(dates),
      requests: rows.map((row) => ({ ...row, workspaces: workspaces.get(row.email) || [] })),
      team: (owners.data || []).map((o) => o.email),
      durations: Object.fromEntries((packages.data || []).map((p) => [p.plan_code, p.workshop_half_days])),
      publishedPlans: (packages.data || []).filter((p) => p.enabled && p.published).map((p) => p.plan_code),
    };
  } catch (error) {
    if (error.code === 'NOT_INSTALLED') return { installed: false };
    throw error;
  }
}

const money = (value) => (value === null || value === undefined || value === '' ? null
  : Number.isInteger(value) && value >= 0 && value <= 100_000_000 ? value
    : (() => { throw new WorkshopError('Enter a venue amount of zero or more'); })());

async function change(db, row, revision, values, by) {
  const data = check(await db.from('launch_workshop_request')
    .update({ ...values, revision: row.revision + 1, updated_by_email: by, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('revision', revision).select('id'));
  if (!data?.length) throw new WorkshopError('This request has changed. Reload and try again.', 409);
}

export async function manageWorkshop(db, body, { by, email, now = () => new Date() }) {
  const { action } = body;
  if (action === 'save_settings') {
    const s = body.settings || {};
    const problem = validateSettings(s);
    if (problem) throw new WorkshopError(problem);
    const saved = check(await db.from('launch_workshop_settings').update({
      title: s.title.trim(), description: s.description.trim(), terms: s.terms.trim(),
      cancellation_notice_days: s.noticeDays, cancellation_fee_minor: s.feeMinor, venue_share_percent: s.venueShare,
      notification_emails: s.notificationEmails, contact_email: s.contactEmail.trim(), privacy_url: s.privacyUrl.trim(),
      hold_days: s.holdDays, min_notice_days: s.minNoticeDays, capacity: s.capacity, default_plan_code: s.defaultPlan || '',
      revision: s.revision + 1, updated_by_email: by, updated_at: now().toISOString(),
    }).eq('id', true).eq('revision', s.revision).select('id'));
    if (!saved?.length) throw new WorkshopError('Someone else changed the settings. Reload and try again.', 409);
    return {};
  }
  // One event from a start to a finish, or several separate one-day dates.
  if (action === 'set_dates') {
    const events = body.startDate
      ? [[body.startDate, body.endDate || body.startDate]]
      : [...new Set(body.days || [])].map((day) => [day, day]);
    if (!events.length || events.length > 200 || events.some((event) => !event.every((d) => DAY.test(d)))) {
      throw new WorkshopError('Choose between 1 and 200 dates');
    }
    if (events.some(([day, end]) => end < day || Date.parse(end) - Date.parse(day) >= 60 * 86_400_000)) {
      throw new WorkshopError('The finish date must be on or after the start date, and within 60 days');
    }
    if (!['available', 'blocked', 'removed'].includes(body.state)) throw new WorkshopError('Choose what to do with the dates');
    const { startTime = '09:30', endTime = '16:30' } = body;
    if (!TIME.test(startTime) || !TIME.test(endTime) || events.some(([day, end]) => day === end && endTime <= startTime)) {
      throw new WorkshopError('The finish time must be after the start time');
    }
    const plan = body.planCode || '';
    if (!['', 'starter', 'growth', 'enterprise'].includes(plan)) throw new WorkshopError('Choose a plan');
    for (const [day, end] of events) {
      check(await db.rpc('launch_workshop_set_plan_slot', {
        p_plan: plan,
        p_day: day, p_end: end, p_blocked: body.state === 'removed' ? null : body.state === 'blocked',
        p_start_time: startTime, p_end_time: endTime,
      }));
    }
    return {};
  }

  const row = await readOne(db, body.id);
  if (action === 'resend_confirmation') return { emailSent: await sendConfirmation(db, row.id, email) };
  const { revision } = body;
  if (revision !== row.revision) throw new WorkshopError('This request has changed. Reload and try again.', 409);

  if (action === 'save_request') {
    const values = {
      assigned_to: String(body.assignedTo || '').trim().slice(0, 200),
      internal_notes: String(body.internalNotes || '').slice(0, 10000),
    };
    // A confirmed workshop moves only by rescheduling, which checks capacity.
    if (['pending_review', 'awaiting_customer'].includes(row.status)) {
      if (!LOCATIONS.some((l) => l.key === body.location)) throw new WorkshopError('Choose a location');
      if (body.preferredDate && !DAY.test(body.preferredDate)) throw new WorkshopError('Choose a valid date');
      values.location = body.location;
      values.preferred_date = body.preferredDate || null;
      const end = body.preferredEndDate || body.preferredDate || null;
      if (end && (!DAY.test(end) || end < values.preferred_date)) throw new WorkshopError('The finish date must be on or after the start date');
      values.preferred_end_date = values.preferred_date ? end : null;
      if (values.preferred_date !== row.preferred_date || values.preferred_end_date !== (row.preferred_end_date || row.preferred_date)) {
        const settings = await readSettings(db);
        values.hold_expires_at = values.preferred_date && settings.holdDays
          ? new Date(now().getTime() + settings.holdDays * 86_400_000).toISOString() : null;
      }
    }
    await change(db, row, revision, values, by);
    return {};
  }
  if (action === 'confirm') {
    if (!LOCATIONS.some((l) => l.key === body.location)) throw new WorkshopError('Choose a location');
    if (![body.startDate, body.endDate].every((d) => DAY.test(d || '')) || ![body.startTime, body.endTime].every((t) => TIME.test(t || ''))) {
      throw new WorkshopError('Choose the start and finish');
    }
    if (!Number.isInteger(body.durationHalfDays) || body.durationHalfDays < 1 || body.durationHalfDays > 60) {
      throw new WorkshopError('Agree a duration in half days');
    }
    const venue = body.location === 'venue';
    check(await db.rpc('launch_workshop_confirm', {
      p_id: row.id,
      p_revision: revision,
      p_by: by,
      p_details: {
        starts_at: `${body.startDate}T${body.startTime}:00`,
        ends_at: `${body.endDate}T${body.endTime}:00`,
        plan_code: body.planCode || '',
        duration_half_days: body.durationHalfDays,
        location: body.location,
        agreed_location: String(body.agreedLocation || '').trim().slice(0, 500),
        venue_cost_minor: venue ? money(body.venueCostMinor) : null,
        venue_contribution_minor: venue ? money(body.venueContributionMinor) : null,
      },
    }));
    return { emailSent: await sendConfirmation(db, row.id, email) };
  }
  if (action === 'set_status') {
    const allowed = {
      pending_review: ['awaiting_customer', 'declined', 'cancelled'],
      awaiting_customer: ['pending_review', 'declined', 'cancelled'],
      confirmed: ['completed', 'cancelled'],
      declined: ['pending_review'],
      cancelled: ['pending_review'],
      completed: [],
    };
    const { status } = body;
    if (!allowed[row.status]?.includes(status)) throw new WorkshopError(`A ${STATUSES[row.status].toLowerCase()} request cannot be changed to that`, 409);
    const values = { status };
    if (!OPEN_STATUSES.includes(status) || status === 'pending_review') values.hold_expires_at = null;
    if (status === 'pending_review') {
      Object.assign(values, { starts_at: null, ends_at: null, late_cancellation: false, cancellation_received_at: null, cancellation_reviewed_at: null });
    }
    if (status === 'cancelled') {
      const received = body.receivedAt ? new Date(body.receivedAt) : now();
      if (Number.isNaN(received.getTime()) || received > new Date(now().getTime() + 60_000)) throw new WorkshopError('Enter when the cancellation was received');
      values.cancellation_received_at = received.toISOString();
      // Compared as UK wall-clock time. A charge is only ever a person's decision.
      const uk = received.toLocaleString('sv-SE', { timeZone: 'Europe/London' }).replace(' ', 'T');
      values.late_cancellation = row.status === 'confirmed' && body.byCustomer === true
        && Date.parse(`${row.starts_at.slice(0, 19)}Z`) - Date.parse(`${uk}Z`) < row.cancellation_notice_days * 86_400_000;
    }
    await change(db, row, revision, values, by);
    return { lateCancellation: values.late_cancellation === true };
  }
  if (action === 'mark_reviewed') {
    await change(db, row, revision, { cancellation_reviewed_at: now().toISOString() }, by);
    return {};
  }
  throw new WorkshopError('Unknown action');
}

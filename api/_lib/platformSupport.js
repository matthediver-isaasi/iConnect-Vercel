/**
 * Support requests from workspace administrators to the isaasi team. Kept apart
 * from member support: its own tables, reachable only through these handlers.
 * Internal notes are never sent to a workspace.
 */
import { randomUUID } from 'node:crypto';
import { supabase } from './database.js';
import { getTenantContext } from './tenantContext.js';
import { getSessionTenantUser } from './session.js';
import { getSessionPlatformOwner } from './platformSession.js';
import { sendSystemEmail } from './emailService.js';
import { sendSessionUnavailable } from './sessionAvailability.js';
import { requestPlatformDomain } from '../../shared/platformHost.js';
import { LIMITS, PAGE_SIZE, PRIORITIES, STATUSES, TICKET_TYPES, labelOf, ticketReference } from '../../shared/platformSupport.js';

const BUCKET = 'platform-support';
const TICKETS = 'platform_support_ticket';
const REPLIES = 'platform_support_reply';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNAVAILABLE = 'Support is not available right now. Please try again.';

class Refusal extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const refuse = (status, message, code) => { throw new Refusal(status, message, code); };

const check = ({ data, error, count }) => {
  if (error) throw error;
  return { data, count };
};

const has = (list, value) => list.some((item) => item.value === value);

function text(value, label, max) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) refuse(400, `Enter ${label}.`);
  if (clean.length > max) refuse(400, `${label[0].toUpperCase()}${label.slice(1)} is too long.`);
  return clean;
}

const safeName = (name) => String(name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(-120);

/** Only files uploaded into `folder` can be attached, and they must exist. */
async function attachmentsIn(db, folder, input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input) || input.length > LIMITS.files) refuse(400, `Attach up to ${LIMITS.files} files.`);
  const files = [];
  for (const item of input) {
    const path = String(item?.path || '');
    const file = path.startsWith(folder) ? path.slice(folder.length) : '';
    if (!/^[0-9a-f-]{36}-[a-zA-Z0-9._-]+$/.test(file)) refuse(400, 'An attachment could not be used. Please upload it again.');
    const { error } = await db.storage.from(BUCKET).createSignedUrl(path, 60);
    if (error) refuse(400, 'An attachment could not be used. Please upload it again.');
    files.push({ path, name: String(item?.name || file.slice(37)).slice(0, 200) });
  }
  return files;
}

async function signedUpload(db, folder, body) {
  const size = Number(body?.size);
  if (!Number.isFinite(size) || size <= 0) refuse(400, 'Choose a file to upload.');
  if (size > LIMITS.fileBytes) refuse(400, 'Each file must be 10 MB or smaller.');
  const path = `${folder}${randomUUID()}-${safeName(body?.fileName)}`;
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error) throw error;
  return { path, signedUrl: data.signedUrl };
}

/** Where attachments go: paths never leave the server's download check. */
const publicFiles = (files) => (files || []).map(({ name, path }) => ({ name, path }));

async function download(db, res, files, index) {
  const file = (files || [])[Number(index)];
  if (!file) refuse(404, 'File not found.');
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(file.path, 60, { download: file.name });
  if (error) throw error;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', data.signedUrl);
  return res.status(302).end();
}

const pageOf = (query) => Math.max(1, Math.min(10000, parseInt(query?.page, 10) || 1));
const paged = (request, page) => request.range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);

// ---- Email -------------------------------------------------------------

const escapeHtml = (value) => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function emailHtml({ intro, ticket, message, url, button }) {
  const excerpt = String(message || '').slice(0, 1000);
  return `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;color:#334155;font-size:15px;line-height:1.6">
<p>${intro}</p>
<p><strong>${ticketReference(ticket)}: ${escapeHtml(ticket.subject)}</strong><br>
${escapeHtml(labelOf(TICKET_TYPES, ticket.type))} · ${escapeHtml(labelOf(PRIORITIES, ticket.priority))} priority</p>
${excerpt ? `<blockquote style="border-left:3px solid #e2e8f0;margin:16px 0;padding-left:12px;white-space:pre-wrap">${escapeHtml(excerpt)}</blockquote>` : ''}
<p><a href="${url}" style="background:#2563eb;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none">${button}</a></p>
</div>`;
}

/** Sent from the platform's own address. Never fails the ticket action. */
async function deliver(send, recipients, subject, html) {
  await Promise.all(recipients.map(async (to) => {
    try {
      const result = await send({
        to, subject, html, skipFooter: true, disableTracking: true, resolveTransactionalPreferences: false,
      });
      if (!result?.success) console.error('[PlatformSupport] email not sent:', result?.error);
    } catch (error) {
      console.error('[PlatformSupport] email not sent:', error.message);
    }
  }));
}

async function notifyTeam({ db, send }, req, ticket, { message, isNew }) {
  try {
    const owners = check(await db.from('platform_owner').select('email').eq('is_active', true)).data || [];
    const tenant = check(await db.from('tenant').select('name').eq('id', ticket.tenant_id).maybeSingle()).data;
    const from = `${escapeHtml(ticket.requester_name || ticket.requester_email)} at ${escapeHtml(tenant?.name || 'an organisation')}`;
    await deliver(send, [...new Set(owners.map((o) => o.email).filter(Boolean))],
      `${isNew ? 'New support request' : 'Reply on support request'} ${ticketReference(ticket)}: ${ticket.subject}`,
      emailHtml({
        intro: isNew ? `${from} raised a support request.` : `${from} replied to a support request.`,
        ticket, message, button: 'Open in Platform Admin',
        url: `https://${requestPlatformDomain(req)}/platform/admin?ticket=${ticket.id}`,
      }));
  } catch (error) {
    console.error('[PlatformSupport] team notification failed:', error.message);
  }
}

async function notifyRequester({ send }, ticket, { message, resolved }) {
  await deliver(send, [ticket.requester_email],
    `${resolved ? 'Resolved' : 'New reply'}: ${ticketReference(ticket)} ${ticket.subject}`,
    emailHtml({
      intro: resolved ? 'The isaasi team marked your support request as resolved. Reply if you still need help.'
        : 'The isaasi team replied to your support request.',
      ticket, message, button: 'View your request',
      url: `https://${ticket.origin_domain}/admin/support/${ticket.id}?org=${ticket.tenant_id}`,
    }));
}

// ---- Handlers ----------------------------------------------------------

export function createPlatformSupport({
  db, getContext = getTenantContext, getTenantUser = getSessionTenantUser,
  getOwner = getSessionPlatformOwner, send = sendSystemEmail,
}) {
  const deps = { db, send };

  const handle = (methods, run) => async (req, res) => {
    if (!db) return res.status(503).json({ error: UNAVAILABLE });
    try {
      if (!methods.includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
      return await run(req, res);
    } catch (error) {
      if (error instanceof Refusal) return res.status(error.status).json({ error: error.message, code: error.code });
      if (sendSessionUnavailable(res, error)) return undefined;
      console.error('[PlatformSupport] request failed:', error.message);
      return res.status(500).json({ error: UNAVAILABLE });
    }
  };

  // A signed-in /admin user. Portal members, whatever their role, use /support.
  async function administrator(req) {
    const context = await getContext(req);
    if (context?.tenantMismatch) refuse(409, 'Reload this tab after switching organisation.', 'TENANT_CONTEXT_CHANGED');
    if (!context?.isAuthenticated) refuse(401, 'Authentication required');
    if (!context.tenantUserId || !context.tenantId) refuse(403, 'Administrator access required');
    const user = await getTenantUser(req);
    if (!user?.email) refuse(403, 'Administrator access required');
    const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
    return { tenantId: context.tenantId, id: String(user.id), email: user.email, name: name || user.email };
  }

  async function platformOwner(req) {
    const owner = await getOwner(req);
    if (!owner) refuse(403, 'Platform owner access required');
    return owner;
  }

  /** One ticket; a workspace only ever finds its own. */
  async function findTicket(id, tenantId) {
    if (!UUID.test(String(id || ''))) refuse(404, 'Request not found.');
    let request = db.from(TICKETS).select('*').eq('id', id);
    if (tenantId) request = request.eq('tenant_id', tenantId);
    const ticket = check(await request.maybeSingle()).data;
    if (!ticket) refuse(404, 'Request not found.');
    return ticket;
  }

  async function findReplies(ticket, { internal }) {
    let request = db.from(REPLIES).select('*').eq('ticket_id', ticket.id).eq('tenant_id', ticket.tenant_id);
    if (!internal) request = request.eq('is_internal', false);
    // Newest first so a very long thread keeps its latest messages.
    const rows = check(await request.order('created_at', { ascending: false }).limit(1000)).data || [];
    return rows.reverse();
  }

  async function findFiles(req, ticket, { internal }) {
    const { replyId } = req.query;
    if (!replyId) return ticket.attachments;
    const reply = (await findReplies(ticket, { internal })).find((row) => row.id === replyId);
    if (!reply) refuse(404, 'File not found.');
    return reply.attachments;
  }

  const forTenant = (ticket) => ({
    id: ticket.id, ticket_number: ticket.ticket_number, type: ticket.type, priority: ticket.priority,
    status: ticket.status, subject: ticket.subject, description: ticket.description,
    attachments: publicFiles(ticket.attachments), requester_name: ticket.requester_name,
    requester_email: ticket.requester_email, awaiting_team: ticket.awaiting_team,
    created_at: ticket.created_at, updated_at: ticket.updated_at,
  });
  const replyView = (reply, internal) => ({
    id: reply.id, author_type: reply.author_type, message: reply.message, created_at: reply.created_at,
    attachments: publicFiles(reply.attachments),
    // A workspace sees the team as one voice.
    author_name: !internal && reply.author_type === 'team' ? 'isaasi support' : reply.author_name,
    ...(internal ? { is_internal: reply.is_internal } : {}),
  });

  const tenantList = handle(['GET', 'POST'], async (req, res) => {
    const me = await administrator(req);
    if (req.method === 'GET') {
      const page = pageOf(req.query);
      const { data, count } = check(await paged(db.from(TICKETS).select('*', { count: 'exact' })
        .eq('tenant_id', me.tenantId).order('updated_at', { ascending: false }).order('id'), page));
      return res.status(200).json({ tickets: (data || []).map(forTenant), total: count || 0 });
    }
    const body = req.body || {};
    if (!has(TICKET_TYPES, body.type)) refuse(400, 'Choose a type.');
    if (!has(PRIORITIES, body.priority)) refuse(400, 'Choose a priority.');
    const row = {
      tenant_id: me.tenantId, type: body.type, priority: body.priority,
      subject: text(body.subject, 'a subject', LIMITS.subject),
      description: text(body.description, 'a description', LIMITS.text),
      attachments: await attachmentsIn(db, `tenant/${me.tenantId}/`, body.attachments),
      requester_id: me.id, requester_name: me.name, requester_email: me.email,
      origin_domain: requestPlatformDomain(req),
    };
    const ticket = check(await db.from(TICKETS).insert(row).select('*').single()).data;
    await notifyTeam(deps, req, ticket, { message: ticket.description, isNew: true });
    return res.status(201).json({ ticket: forTenant(ticket) });
  });

  const tenantTicket = handle(['GET', 'POST'], async (req, res) => {
    const me = await administrator(req);
    const ticket = await findTicket(req.query.ticketId, me.tenantId);
    if (req.method === 'GET') {
      const replies = await findReplies(ticket, { internal: false });
      return res.status(200).json({ ticket: forTenant(ticket), replies: replies.map((r) => replyView(r, false)) });
    }
    const message = text(req.body?.message, 'a message', LIMITS.text);
    const attachments = await attachmentsIn(db, `tenant/${me.tenantId}/`, req.body?.attachments);
    const reply = check(await db.from(REPLIES).insert({
      ticket_id: ticket.id, tenant_id: me.tenantId, author_type: 'tenant',
      author_name: me.name, author_email: me.email, message, attachments, is_internal: false,
    }).select('*').single()).data;
    await notifyTeam(deps, req, ticket, { message, isNew: false });
    return res.status(201).json({ reply: replyView(reply, false) });
  });

  const tenantUpload = handle(['POST'], async (req, res) => {
    const me = await administrator(req);
    return res.status(200).json(await signedUpload(db, `tenant/${me.tenantId}/`, req.body));
  });

  const tenantAttachment = handle(['GET'], async (req, res) => {
    const me = await administrator(req);
    const ticket = await findTicket(req.query.ticketId, me.tenantId);
    return download(db, res, await findFiles(req, ticket, { internal: false }), req.query.index);
  });

  const platformList = handle(['GET'], async (req, res) => {
    await platformOwner(req);
    const awaiting = check(await db.from(TICKETS).select('id', { count: 'exact', head: true })
      .eq('awaiting_team', true).in('status', ['open', 'in_progress'])).count || 0;
    if (req.query.countOnly) return res.status(200).json({ awaiting });

    const page = pageOf(req.query);
    let request = db.from(TICKETS).select('*', { count: 'exact' });
    if (has(STATUSES, req.query.status)) request = request.eq('status', req.query.status);
    if (UUID.test(String(req.query.tenantId || ''))) request = request.eq('tenant_id', req.query.tenantId);
    const { data, count } = check(await paged(request.order('updated_at', { ascending: false }).order('id'), page));
    const tenants = check(await db.from('tenant').select('id, name').order('name').limit(1000)).data || [];
    const names = new Map(tenants.map((t) => [t.id, t.name]));
    return res.status(200).json({
      tickets: (data || []).map((t) => ({ ...forTenant(t), tenant_id: t.tenant_id, tenant_name: names.get(t.tenant_id) || 'Unknown' })),
      total: count || 0, awaiting, tenants,
    });
  });

  const platformView = async (ticket) => {
    const tenant = check(await db.from('tenant').select('name').eq('id', ticket.tenant_id).maybeSingle()).data;
    const replies = await findReplies(ticket, { internal: true });
    return {
      ticket: { ...forTenant(ticket), tenant_id: ticket.tenant_id, tenant_name: tenant?.name || 'Unknown' },
      replies: replies.map((r) => replyView(r, true)),
    };
  };

  /** Returns true only when this call is what moved the ticket to `status`. */
  async function setStatus(ticket, status) {
    const changes = { status, updated_at: new Date().toISOString() };
    if (status === 'resolved' || status === 'closed') changes.awaiting_team = false;
    const rows = check(await db.from(TICKETS).update(changes).eq('id', ticket.id).neq('status', status).select('id')).data;
    return Boolean(rows?.length);
  }

  const platformTicket = handle(['GET', 'POST', 'PATCH'], async (req, res) => {
    const owner = await platformOwner(req);
    const ticket = await findTicket(req.query.ticketId);
    if (req.method === 'GET') return res.status(200).json(await platformView(ticket));

    const status = req.body?.status;
    if (status !== undefined && !has(STATUSES, status)) refuse(400, 'Choose a valid status.');

    if (req.method === 'PATCH') {
      if (!status) refuse(400, 'Choose a status.');
      if (await setStatus(ticket, status) && status === 'resolved') {
        await notifyRequester(deps, ticket, { resolved: true });
      }
      return res.status(200).json(await platformView(await findTicket(ticket.id)));
    }

    const internal = req.body?.internal === true;
    const message = text(req.body?.message, 'a message', LIMITS.text);
    const attachments = await attachmentsIn(db, `team/${ticket.id}/`, req.body?.attachments);
    check(await db.from(REPLIES).insert({
      ticket_id: ticket.id, tenant_id: ticket.tenant_id, author_type: 'team',
      author_name: owner.name || owner.email, author_email: owner.email, message, attachments, is_internal: internal,
    }).select('id').single());
    const changed = status ? await setStatus(ticket, status) : false;
    // An internal note never reaches the workspace, but a resolution still does.
    const resolved = changed && status === 'resolved';
    if (!internal || resolved) {
      await notifyRequester(deps, ticket, { message: internal ? '' : message, resolved });
    }
    return res.status(201).json(await platformView(await findTicket(ticket.id)));
  });

  const platformUpload = handle(['POST'], async (req, res) => {
    await platformOwner(req);
    const ticket = await findTicket(req.body?.ticketId);
    return res.status(200).json(await signedUpload(db, `team/${ticket.id}/`, req.body));
  });

  const platformAttachment = handle(['GET'], async (req, res) => {
    await platformOwner(req);
    const ticket = await findTicket(req.query.ticketId);
    return download(db, res, await findFiles(req, ticket, { internal: true }), req.query.index);
  });

  return {
    tenantList, tenantTicket, tenantUpload, tenantAttachment,
    platformList, platformTicket, platformUpload, platformAttachment,
  };
}

export const platformSupport = createPlatformSupport({ db: supabase });

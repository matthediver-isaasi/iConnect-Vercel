import { messagingIdentity, messagingEvent } from './eventMessagingAuth.js';
import {
  messagingError, messagingUnavailable, messagingRpc, messagingReady, messagingScope,
  messageSequence, messageThreadId, decodeMessagingCursor, encodeMessagingCursor,
  listMessagingEvents, MESSAGE_UUID,
} from './eventMessagingStore.js';
import { realtimeConfig, signHs256Jwt } from './printHubProtocol.js';
import { eventMessagingAnswers } from './eventMessagingAnswers.js';
import { enrichMessagingAvatars } from './eventMessagingAvatars.js';
import { readReport, sendContentReport } from './contentReports.js';
import { CONTENT_BLOCKED_MESSAGE, isOffensive } from './contentModeration.js';

const GET_ACTIONS = new Set(['capabilities', 'events', 'summary', 'threads', 'own-thread', 'messages', 'realtime-token', 'saved-answers']);
export function createEventMessagingHandler(defaults) {
  return async function handler(req, res, injected = {}) {
    const deps = { ...defaults, ...injected };
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.setHeader('Vary', 'Cookie, Authorization, Host');
    try {
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        throw messagingError(405, 'Method not allowed');
      }
      if (req.method === 'POST' && (!req.headers?.['content-type']?.toLowerCase().startsWith('application/json') ||
          !req.body || typeof req.body !== 'object' || Array.isArray(req.body))) {
        throw messagingError(415, 'Send messages using application/json');
      }
      const input = req.method === 'GET' ? req.query || {} : req.body;
      const action = input.action;
      if (typeof action !== 'string' || (req.method === 'GET' ? !GET_ACTIONS.has(action) : !['send', 'read', 'save-answer', 'end-chat', 'report'].includes(action))) {
        throw messagingError(400, 'Unknown messaging action');
      }
      const identity = await messagingIdentity(req, deps);
      const ready = await messagingReady(deps.db);
      if (action === 'capabilities') {
        return res.status(200).json({ data: {
          eventMessagingV1: ready.ready, canStaff: identity.canStaff, canDelegate: identity.canDelegate,
          endChatV1: ready.endChat === true, reportingV1: true,
        } });
      }
      if (!ready.ready) throw messagingError(503, 'Event messaging is not installed yet', 'EVENT_MESSAGING_NOT_READY');
      const view = input.view;
      if (!['staff', 'delegate'].includes(view)) throw messagingError(400, 'view must be staff or delegate');
      if ((view === 'staff' && (!identity.canStaff || !identity.staffKey)) || (view === 'delegate' && !identity.canDelegate)) {
        throw messagingError(403, 'Messaging access denied', 'EVENT_MESSAGING_FORBIDDEN');
      }
      if (action === 'events') {
        if (view !== 'staff') throw messagingError(403, 'Staff access required');
        return res.status(200).json({ data: await listMessagingEvents(deps.db, identity.tenantId) });
      }
      const scope = messagingScope(input);
      if (['saved-answers', 'save-answer', 'end-chat'].includes(action) && view !== 'staff') {
        throw messagingError(403, 'Staff access required', 'EVENT_MESSAGING_FORBIDDEN');
      }
      await messagingEvent(deps.db, identity, scope, view, deps);
      if (['saved-answers', 'save-answer'].includes(action)) {
        return res.status(200).json({ data: await eventMessagingAnswers(deps.db, identity, scope, input) });
      }
      if ((['summary', 'threads'].includes(action) && view !== 'staff') || (action === 'own-thread' && view !== 'delegate')) {
        throw messagingError(403, 'This messaging action is not permitted', 'EVENT_MESSAGING_FORBIDDEN');
      }
      const actor = view === 'staff' ? identity.staffKey : `member:${identity.memberId}`;
      const member = view === 'delegate' ? identity.memberId : null;
      const base = { p_tenant: identity.tenantId, p_event_type: scope.eventType, p_event: scope.eventId, p_actor: actor };
      if (action === 'realtime-token') {
        const config = realtimeConfig(deps.env || process.env);
        if (!config || !ready.realtime) throw messagingError(503, 'Live messaging is not configured', 'REALTIME_UNAVAILABLE');
        const iat = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
        const exp = iat + 300;
        return res.status(200).json({ data: {
          supabaseUrl: config.url, apiKey: config.apiKey,
          accessToken: signHs256Jwt({
            iss: 'iconnect-event-messaging', sub: actor, role: 'event_messaging_live', aud: 'event_messaging_live',
            tenant_id: identity.tenantId, event_id: scope.eventId, event_type: scope.eventType,
            scope: view, ...(member ? { member_id: member } : {}), iat, exp,
          }, config.secret),
          expiresAt: new Date(exp * 1000).toISOString(), refreshAfterSeconds: 210,
          subscription: { schema: 'public', table: 'event_messaging_signal', event: 'INSERT', filter: `event_id=eq.${scope.eventId}` },
        } });
      }
      const threadId = messageThreadId(input.threadId, ['messages', 'read', 'end-chat', 'report'].includes(action) || (action === 'send' && view === 'staff'));
      let data;
      if (action === 'send') {
        if (typeof input.text !== 'string' || !input.text.trim() || input.text.trim().length > 4000 ||
            typeof input.clientMessageId !== 'string' || !MESSAGE_UUID.test(input.clientMessageId)) {
          throw messagingError(400, 'A message of 1–4,000 characters and a UUID clientMessageId are required');
        }
        if (await isOffensive({ text: input.text.trim() }, deps.moderation)) {
          throw messagingError(400, CONTENT_BLOCKED_MESSAGE, 'EVENT_MESSAGING_CONTENT_BLOCKED');
        }
        data = await messagingRpc(deps.db, 'event_messaging_send', {
          ...base, p_member: member, p_thread: threadId, p_sender_role: view,
          p_sender_name: view === 'staff' ? identity.staffName : identity.memberName,
          p_member_name: identity.memberName, p_text: input.text.trim(), p_client_message_id: input.clientMessageId,
        });
      } else if (action === 'report') {
        const report = readReport(input, 'EVENT_MESSAGING');
        const sequence = messageSequence(input.sequence);
        if (sequence === null || sequence < 1) throw messagingError(400, 'The message sequence is required', 'EVENT_MESSAGING_INVALID_REQUEST');
        // The same ownership-checked read as the chat itself, starting at the reported message.
        const page = await messagingRpc(deps.db, 'event_messaging_fetch', {
          ...base, p_action: 'messages', p_member: member, p_thread: threadId, p_cursor: null, p_search: '', p_after: sequence - 1,
        });
        const message = (page.messages || []).find((item) => item.sequence === sequence && item.id === input.messageId);
        // Only the other side's messages can be reported.
        if (!message || message.sender?.role === view) throw messagingError(404, 'Message not found', 'EVENT_MESSAGING_NOT_FOUND');
        const data = await sendContentReport(deps.db, {
          ...report, codePrefix: 'EVENT_MESSAGING', kind: 'Event chat message', tenantId: identity.tenantId,
          reporter: { id: actor, name: view === 'staff' ? identity.staffName : identity.memberName },
          author: { id: message.sender?.id, name: message.sender?.name },
          context: [['Event', `${scope.eventType} ${scope.eventId}`], ['Conversation', threadId], ['Message', `${message.id}, ${message.createdAt}`]],
          content: message.text,
        }, deps);
        return res.status(200).json({ data });
      } else if (action === 'end-chat') {
        if (!ready.endChat) throw messagingError(503, 'End chat is not installed yet', 'EVENT_MESSAGING_END_CHAT_NOT_READY');
        const through = messageSequence(input.throughSequence);
        if (through === null || through < 1) throw messagingError(400, 'A positive throughSequence is required');
        try {
          data = await messagingRpc(deps.db, 'event_messaging_end_chat', {
            ...base, p_thread: threadId, p_name: identity.staffName, p_through: through,
          });
        } catch (error) {
          if (error.code === 'EVENT_MESSAGING_MESSAGE_CONFLICT') {
            throw messagingError(409, 'New messages have arrived. Review the latest messages before ending this chat.', 'EVENT_MESSAGING_CHAT_CHANGED');
          }
          throw error;
        }
      } else if (action === 'read') {
        const through = messageSequence(input.throughSequence);
        if (through === null) throw messagingError(400, 'throughSequence is required');
        data = await messagingRpc(deps.db, 'event_messaging_mark_read', {
          ...base, p_member: member, p_thread: threadId, p_through: through,
        });
      } else {
        if (input.search !== undefined && (typeof input.search !== 'string' || input.search.length > 200)) {
          throw messagingError(400, 'Search is limited to 200 characters');
        }
        const cursor = decodeMessagingCursor(input.cursor, action, scope, threadId);
        const after = messageSequence(input.afterSequence);
        if (after !== null && (action !== 'messages' || cursor)) throw messagingError(400, 'Use either cursor or afterSequence');
        data = await messagingRpc(deps.db, 'event_messaging_fetch', {
          ...base, p_action: action, p_member: member, p_thread: threadId, p_cursor: cursor,
          p_search: input.search || '', p_after: after,
        });
        data = encodeMessagingCursor(data, action, scope, threadId);
      }
      data = await enrichMessagingAvatars(deps.db, identity.tenantId, data, { log: deps.log || console.error });
      return res.status(200).json({ data });
    } catch (error) {
      const status = [400, 401, 403, 404, 405, 409, 415, 429].includes(error.status) ? error.status : 503;
      // Never log request bodies, bearer/session tokens, names, contact details
      // or provider messages. Correlated frontend retries preserve the draft.
      if (status === 503) (deps.log || console.error)('[EventMessaging] unavailable');
      return res.status(status).json({
        error: status === 503 && !['EVENT_MESSAGING_NOT_READY', 'REALTIME_UNAVAILABLE', 'EVENT_MESSAGING_ANSWERS_NOT_READY', 'EVENT_MESSAGING_END_CHAT_NOT_READY'].includes(error.code)
          ? messagingUnavailable().message : error.message,
        code: typeof error.code === 'string' && /^(?:EVENT_MESSAGING_[A-Z_]+|REALTIME_UNAVAILABLE|AUTHENTICATION_REQUIRED)$/.test(error.code)
          ? error.code : 'EVENT_MESSAGING_ERROR',
      });
    }
  };
}

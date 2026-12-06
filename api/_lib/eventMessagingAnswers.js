import { messagingError, messagingUnavailable, MESSAGE_UUID } from './eventMessagingStore.js';

/** Saved answers never supply the sender of an actual message. */
export async function eventMessagingAnswers(db, identity, scope, input) {
  const create = input.action === 'save-answer';
  if (create && (typeof input.text !== 'string' || !input.text.trim() ||
      [...input.text.trim()].length > 4000 || typeof input.clientAnswerId !== 'string' ||
      !MESSAGE_UUID.test(input.clientAnswerId))) {
    throw messagingError(400, 'An answer of 1–4,000 characters and a UUID clientAnswerId are required');
  }
  const { data, error } = await db.rpc('event_messaging_saved_answers', {
    p_tenant: identity.tenantId, p_event_type: scope.eventType, p_event: scope.eventId,
    p_action: create ? 'create' : 'list', p_actor: identity.staffKey, p_name: identity.staffName,
    p_text: create ? input.text.trim() : null, p_id: create ? input.clientAnswerId : null,
  });
  if (error) {
    if (['42883', 'PGRST202'].includes(error.code)) {
      throw messagingError(503, 'Saved answers are not installed yet. You can still write and send replies.',
        'EVENT_MESSAGING_ANSWERS_NOT_READY');
    }
    if (error.code === 'P0002') throw messagingError(404, 'Event not found');
    if (error.code === '42501') throw messagingError(403, 'Staff access required');
    if (error.code === '22023') throw messagingError(400, 'Invalid saved answer');
    if (error.code === 'PT409') throw messagingError(409, 'This saved-answer identifier was already used for different content.');
    if (error.code === 'PT429') throw messagingError(429, 'This event has reached its limit of 200 saved answers.');
    throw messagingUnavailable();
  }
  if (!data || (create ? !data.answer?.id || typeof data.answer.text !== 'string' : !Array.isArray(data.answers))) {
    throw messagingUnavailable();
  }
  return data;
}

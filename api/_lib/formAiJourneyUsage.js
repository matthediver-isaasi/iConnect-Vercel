/**
 * Durable, database-atomic usage reservation for Form-Graph AI Journey turns.
 *
 * Uses `claim_form_ai_journey_usage` (backed by `form_ai_journey_usage_event`)
 * so serverless instances and concurrent tabs enforce the same per-actor
 * hourly, per-tenant monthly, and concurrency limits. Never uses in-memory
 * counters.
 */

import crypto from 'node:crypto';
import {
  memberAiIpHash,
  memberAiRequestHash,
  reserveMemberAiUsage,
  reserveAdminMemberAiUsage,
  finishMemberAiUsage,
} from './memberAiUsage.js';

export function formAiJourneyActorHash({ memberId = null, adminActorId = null, clientIp = null }) {
  const salt = process.env.FORM_AI_JOURNEY_HASH_SALT
    || process.env.MEMBER_AI_IP_HASH_SALT
    || process.env.SESSION_SECRET
    || 'form-ai-journey';
  if (memberId) {
    return crypto.createHash('sha256')
      .update(`${salt}:member:${String(memberId)}`)
      .digest('hex')
      .slice(0, 48);
  }
  if (adminActorId) {
    return crypto.createHash('sha256')
      .update(`${salt}:admin:${String(adminActorId)}`)
      .digest('hex')
      .slice(0, 48);
  }
  return memberAiIpHash(clientIp || 'unknown');
}

export async function reserveFormAiJourneyUsage({
  supabase,
  tenantId,
  formId,
  memberId = null,
  adminActorId = null,
  clientIp = null,
  message = '',
}) {
  const isAuthenticated = Boolean(memberId || adminActorId);
  const actorHash = formAiJourneyActorHash({ memberId, adminActorId, clientIp });
  const requestHash = memberAiRequestHash(message);

  const { data, error } = await supabase.rpc('claim_form_ai_journey_usage', {
    p_tenant_id: tenantId,
    p_form_id: formId,
    p_actor_hash: actorHash,
    p_is_authenticated: isAuthenticated,
    p_request_hash: requestHash,
  });

  if (error) {
    // During a staged rollout before the new migration is installed, fall back
    // to the existing durable member/admin AI usage RPCs rather than silently
    // bypassing rate limits.
    if (error.code === '42883' || error.code === 'PGRST202') {
      if (memberId) {
        const fallback = await reserveMemberAiUsage({
          supabase,
          tenantId,
          memberId,
          question: message,
        });
        return { ...fallback, usageTable: 'member_ai' };
      }
      const fallback = await reserveAdminMemberAiUsage({
        supabase,
        tenantId,
        actorId: actorHash,
        question: message,
      });
      return { ...fallback, usageTable: 'member_ai' };
    }
    throw error;
  }

  const decision = Array.isArray(data) ? data[0] : data;
  if (!decision?.allowed) {
    const isDisabled = String(decision?.code || '').includes('DISABLED');
    return {
      allowed: false,
      status: isDisabled ? 403 : 429,
      code: decision?.code || 'FORM_AI_JOURNEY_LIMITED',
      error: decision?.message || 'The AI assistant is temporarily unavailable. You can switch to the standard form.',
    };
  }

  return {
    allowed: true,
    reservationId: decision.usage_id,
    usageTable: 'form_ai_journey',
    usageKind: 'form_ai_journey',
  };
}

export async function finishFormAiJourneyUsage({
  supabase,
  reservationId,
  usageTable = 'form_ai_journey',
  usageKind = 'member',
  status,
  inputTokens = 0,
  outputTokens = 0,
  providerRequestId = null,
}) {
  if (!reservationId) return;
  if (usageTable === 'member_ai') {
    return finishMemberAiUsage({
      supabase,
      reservationId,
      usageKind,
      status,
      inputTokens,
      outputTokens,
      providerRequestId,
    });
  }

  const { error } = await supabase
    .from('form_ai_journey_usage_event')
    .update({
      status,
      completed_at: new Date().toISOString(),
      ...(status === 'succeeded' && {
        input_tokens: Math.max(0, Math.trunc(inputTokens)),
        output_tokens: Math.max(0, Math.trunc(outputTokens)),
        provider_request_id: providerRequestId ? String(providerRequestId).slice(0, 200) : null,
      }),
    })
    .eq('id', reservationId)
    .eq('status', 'reserved');
  if (error) throw error;
}

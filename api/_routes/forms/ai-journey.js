/**
 * POST /api/forms/ai-journey
 *
 * Tenant-scoped conversational endpoint for Form-Graph AI Membership Journeys.
 * Supports both public unauthenticated root forms and authenticated member
 * root forms, strictly enforcing the root form's `require_authentication` flag,
 * `access_policy`, tenant boundaries, and durable database-backed rate limits.
 *
 * Actions:
 *  - `init`     : Load graph, evaluate initial/prefilled answers, return welcome + state + quote (no LLM turn).
 *  - `evaluate` : Deterministically re-evaluate after an inline widget or quick-reply update (no LLM turn).
 *  - `turn`     : Reserve durable AI usage, call structured LLM to extract answers & answer clarifying questions,
 *                 deterministically validate & re-evaluate the graph + live quote.
 */

import OpenAI from 'openai';
import { supabase as defaultSupabase } from '../../_lib/database.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { getTenantContext } from '../../_lib/tenantContext.js';
import { getSessionMember, getSessionTenantUser } from '../../_lib/session.js';
import { resolveFormAccess, sendFormAccessDenied } from '../../_lib/formAccessPolicy.js';
import {
  buildGraphRateCatalog,
  describeFieldForJourney,
  evaluateFormGraphState,
  loadFormJourneyGraph,
  resolveJourneyLiveQuote,
  validateExtractedAnswers,
} from '../../_lib/formAiJourneyGraph.js';
import {
  buildDeterministicNextPrompt,
  buildJourneyLlmMessages,
  buildJourneyWelcomeMessage,
} from '../../_lib/formAiJourneyPrompt.js';
import {
  finishFormAiJourneyUsage,
  formAiJourneyActorHash,
  reserveFormAiJourneyUsage,
} from '../../_lib/formAiJourneyUsage.js';
import { isInlineStructuredField } from '../../../shared/formAiJourney.js';

const DEFAULT_MODEL = process.env.FORM_AI_JOURNEY_MODEL
  || (process.env.AI_INTEGRATIONS_OPENAI_BASE_URL ? 'gpt-6.1-sol' : 'gpt-4o-mini');
const MAX_MESSAGE_LEN = 1500;
const MAX_ANSWERS_BYTES = 128 * 1024;
const REQUEST_TIMEOUT_MS = 25_000;

let cachedOpenAiClient = null;
function getDefaultOpenAiClient() {
  if (cachedOpenAiClient) return cachedOpenAiClient;
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY || process.env.OPENAI_API_KEY;
  const baseURL = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!apiKey) return null;
  cachedOpenAiClient = new OpenAI({
    apiKey,
    ...(baseURL && { baseURL }),
    timeout: REQUEST_TIMEOUT_MS,
    maxRetries: 1,
  });
  return cachedOpenAiClient;
}

function getClientIp(req) {
  const forwarded = req.headers?.['x-forwarded-for'];
  const first = Array.isArray(forwarded)
    ? forwarded[0]
    : String(forwarded || '').split(',')[0].trim();
  return first || req.socket?.remoteAddress || req.connection?.remoteAddress || 'unknown';
}

function buildStateResponse({ graph, state, quoteResult, reply, acceptedAnswers = {}, rejectedAnswers = [] }) {
  const activeForm = state.activeForm;
  const describedNext = state.nextField
    ? describeFieldForJourney(state.nextField, state.activeValues[state.nextField.id])
    : null;

  const totalRequired = state.collectibleFields.filter((f) => f.required === true).length;
  const completedRequired = totalRequired - state.missingRequiredFields.length;

  return {
    reply,
    root_form_id: graph.rootFormId,
    root_form_slug: graph.rootForm.slug,
    active_form: {
      id: activeForm.id,
      slug: activeForm.slug,
      name: activeForm.name,
      description: activeForm.description || '',
      is_destination: state.transitioned || !state.isRoutingForm,
      is_routing_form: state.isRoutingForm,
    },
    transitioned: state.transitioned,
    traversal_path: state.traversalPath,
    auth_required_for_destination: state.authRequiredForDestination,
    active_values: state.activeValues,
    accepted_answers: acceptedAnswers,
    rejected_answers: rejectedAnswers,
    hidden_field_ids: [...state.hiddenFieldIds],
    visible_fields: state.collectibleFields.map((f) =>
      describeFieldForJourney(f, state.activeValues[f.id]),
    ),
    missing_required_field_ids: state.missingRequiredFields.map((f) => f.id),
    next_field: describedNext,
    next_field_requires_inline_widget: state.nextField ? isInlineStructuredField(state.nextField) : false,
    progress: {
      completed_required: Math.max(0, completedRequired),
      total_required: totalRequired,
    },
    payment_field_id: state.paymentField?.id || null,
    payment_field_type: state.paymentField?.type || null,
    ready_for_payment: state.readyForPayment,
    submit_control: state.submitControl,
    quote: quoteResult?.quote || null,
    quote_matched: quoteResult?.matched === true,
    quote_error: quoteResult?.error || null,
    ai_journey_settings: graph.aiJourneySettings,
  };
}

export function createFormAiJourneyHandler(dependencies = {}) {
  const db = dependencies.db === undefined ? defaultSupabase : dependencies.db;
  const resolveTenant = dependencies.resolveTenantFromRequest || resolveTenantFromRequest;
  const getContext = dependencies.getTenantContext || getTenantContext;
  const getMember = dependencies.getSessionMember || getSessionMember;
  const getTenantUser = dependencies.getSessionTenantUser || getSessionTenantUser;
  const checkAccess = dependencies.resolveFormAccess || resolveFormAccess;
  const reserveUsage = dependencies.reserveFormAiJourneyUsage || reserveFormAiJourneyUsage;
  const finishUsage = dependencies.finishFormAiJourneyUsage || finishFormAiJourneyUsage;
  const getOpenAi = dependencies.getOpenAiClient || getDefaultOpenAiClient;
  const loadGraph = dependencies.loadFormJourneyGraph || loadFormJourneyGraph;
  const resolveQuote = dependencies.resolveJourneyLiveQuote || resolveJourneyLiveQuote;
  const buildCatalog = dependencies.buildGraphRateCatalog || buildGraphRateCatalog;
  const now = dependencies.now || (() => new Date());

  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    if (!db) {
      return res.status(503).json({ error: 'Database not configured' });
    }

    let reservation = null;
    const tokenUsage = { inputTokens: 0, outputTokens: 0, providerRequestId: null };

    const finalizeUsage = async (status) => {
      if (!reservation?.reservationId) return;
      try {
        await finishUsage({
          supabase: db,
          reservationId: reservation.reservationId,
          usageTable: reservation.usageTable,
          usageKind: reservation.usageKind,
          status,
          ...(status === 'succeeded' ? tokenUsage : {}),
        });
      } catch (err) {
        console.warn('[Form AI Journey] Usage finalization warning:', err?.message || err);
      }
      reservation = null;
    };

    try {
      const body = req.body || {};
      const action = ['init', 'evaluate', 'turn'].includes(body.action) ? body.action : 'turn';
      const rootFormId = typeof body.root_form_id === 'string' ? body.root_form_id.trim() : '';
      const rootAnswers = body.root_answers && typeof body.root_answers === 'object' && !Array.isArray(body.root_answers)
        ? body.root_answers : {};
      const destinationAnswers = body.destination_answers && typeof body.destination_answers === 'object' && !Array.isArray(body.destination_answers)
        ? body.destination_answers : {};
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      const history = Array.isArray(body.history) ? body.history : [];

      if (!rootFormId) {
        return res.status(400).json({ error: 'root_form_id is required' });
      }
      if (Buffer.byteLength(JSON.stringify({ rootAnswers, destinationAnswers }), 'utf8') > MAX_ANSWERS_BYTES) {
        return res.status(413).json({ error: 'Form answers payload is too large' });
      }
      if (action === 'turn') {
        if (!message) return res.status(400).json({ error: 'Please enter a message.' });
        if (message.length > MAX_MESSAGE_LEN) {
          return res.status(400).json({ error: 'Message is too long.' });
        }
      }

      const tenant = await resolveTenant(req);
      if (!tenant?.id) {
        return res.status(404).json({ error: 'Workspace not found' });
      }

      const authContext = await getContext(req);
      if (authContext?.tenantMismatch) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const isAuthenticated = authContext?.isAuthenticated === true
        && String(authContext.tenantId || '') === String(tenant.id);

      const graphResult = await loadGraph({
        db,
        tenantId: tenant.id,
        rootFormId,
        isAuthenticated,
        checkFormAccess: (targetForm) => checkAccess({
          supabase: db,
          req,
          tenantId: tenant.id,
          policy: targetForm.access_policy,
        }),
        now: now(),
      });
      if (!graphResult.ok) {
        return res.status(graphResult.status || 400).json({ error: graphResult.error });
      }
      const { graph } = graphResult;

      const access = await checkAccess({
        supabase: db,
        req,
        tenantId: tenant.id,
        policy: graph.rootForm.access_policy,
      });
      if (!access.allowed) {
        return sendFormAccessDenied(res, access);
      }

      // Deterministic evaluation of current answers before any LLM turn
      const initialState = evaluateFormGraphState({
        graph,
        rootAnswers,
        destinationAnswers,
      });
      if (initialState.accessDeniedForDestination) {
        return sendFormAccessDenied(res, initialState.accessDeniedForDestination);
      }

      if (action === 'init' || action === 'evaluate') {
        const quoteResult = await resolveQuote({
          tenantId: tenant.id,
          form: initialState.activeForm,
          formValues: initialState.activeValues,
          lmicCodes: graph.lmicCodes,
          activeConfigs: graph.activeConfigs,
          now: now(),
        });
        const reply = action === 'init'
          ? buildJourneyWelcomeMessage({
              rootForm: graph.rootForm,
              aiJourneySettings: graph.aiJourneySettings,
              state: initialState,
              quote: quoteResult.quote,
            })
          : buildDeterministicNextPrompt({
              state: initialState,
              quote: quoteResult.quote,
              justTransitioned: body.previous_form_id
                && String(body.previous_form_id) !== String(initialState.activeFormId),
            });

        return res.status(200).json(buildStateResponse({
          graph,
          state: initialState,
          quoteResult,
          reply,
        }));
      }

      // Conversational LLM turn
      if (process.env.MEMBER_AI_EMERGENCY_DISABLED === 'true') {
        return res.status(503).json({
          error: 'The AI assistant is temporarily unavailable. You can switch to the standard form.',
          code: 'FORM_AI_JOURNEY_EMERGENCY_DISABLED',
        });
      }

      const openai = getOpenAi();
      if (!openai) {
        return res.status(503).json({
          error: 'The AI assistant is not configured right now. Please switch to the standard form.',
        });
      }

      const member = isAuthenticated ? await getMember(req) : null;
      const tenantUser = isAuthenticated && !member ? await getTenantUser(req) : null;
      const adminActorId = tenantUser?.id || tenantUser?.user_id || tenantUser?.email || null;
      const clientIp = getClientIp(req);
      const actorHash = formAiJourneyActorHash({
        memberId: member?.id || null,
        adminActorId,
        clientIp,
      });
      const allowance = await reserveUsage({
        supabase: db,
        tenantId: tenant.id,
        formId: graph.rootForm.id,
        memberId: member?.id || null,
        adminActorId,
        clientIp,
        message,
      });
      if (!allowance.allowed) {
        return res.status(allowance.status || 429).json({
          error: allowance.error,
          code: allowance.code,
        });
      }
      reservation = allowance;

      const [initialQuote, rateCatalog] = await Promise.all([
        resolveQuote({
          tenantId: tenant.id,
          form: initialState.activeForm,
          formValues: initialState.activeValues,
          lmicCodes: graph.lmicCodes,
          activeConfigs: graph.activeConfigs,
          now: now(),
        }),
        buildCatalog({ graph, now: now() }),
      ]);

      const messages = buildJourneyLlmMessages({
        graph,
        state: initialState,
        quote: initialQuote.quote,
        rateCatalog,
        history,
        userMessage: message,
      });

      const completion = await openai.chat.completions.create({
        model: DEFAULT_MODEL,
        temperature: 0.2,
        max_tokens: 500,
        response_format: { type: 'json_object' },
        user: actorHash,
        messages,
      });

      const usage = completion?.usage || {};
      tokenUsage.inputTokens = Number(usage.prompt_tokens ?? usage.input_tokens) || 0;
      tokenUsage.outputTokens = Number(usage.completion_tokens ?? usage.output_tokens) || 0;
      tokenUsage.providerRequestId = completion?._request_id || null;

      let parsed = {};
      try {
        parsed = JSON.parse(completion?.choices?.[0]?.message?.content || '{}');
      } catch {
        parsed = {};
      }

      const { accepted, rejected } = validateExtractedAnswers({
        form: initialState.activeForm,
        hiddenFieldIds: initialState.hiddenFieldIds,
        extracted: parsed.extracted_answers,
      });

      // Merge accepted extracted answers into the appropriate answers bag
      const nextRootAnswers = initialState.transitioned
        ? { ...rootAnswers }
        : { ...rootAnswers, ...accepted };
      const nextDestinationAnswers = initialState.transitioned
        ? { ...destinationAnswers, ...accepted }
        : { ...destinationAnswers };

      const updatedState = evaluateFormGraphState({
        graph,
        rootAnswers: nextRootAnswers,
        destinationAnswers: nextDestinationAnswers,
      });
      if (updatedState.accessDeniedForDestination) {
        await finalizeUsage('succeeded');
        return sendFormAccessDenied(res, updatedState.accessDeniedForDestination);
      }

      const updatedQuote = await resolveQuote({
        tenantId: tenant.id,
        form: updatedState.activeForm,
        formValues: updatedState.activeValues,
        lmicCodes: graph.lmicCodes,
        activeConfigs: graph.activeConfigs,
        now: now(),
      });

      const justTransitioned = String(initialState.activeFormId) !== String(updatedState.activeFormId);
      const llmReply = typeof parsed.reply === 'string' && parsed.reply.trim()
        ? parsed.reply.trim()
        : '';

      // If the form just transitioned or became ready for payment, ensure the
      // reply reflects the newly resolved destination/next step deterministically.
      const reply = justTransitioned || updatedState.authRequiredForDestination
        ? [llmReply, buildDeterministicNextPrompt({ state: updatedState, quote: updatedQuote.quote, justTransitioned })]
            .filter(Boolean)
            .join('\n\n')
        : llmReply || buildDeterministicNextPrompt({ state: updatedState, quote: updatedQuote.quote });

      await finalizeUsage('succeeded');

      return res.status(200).json(buildStateResponse({
        graph,
        state: updatedState,
        quoteResult: updatedQuote,
        reply,
        acceptedAnswers: accepted,
        rejectedAnswers: rejected,
      }));
    } catch (error) {
      await finalizeUsage('failed');
      console.error('[Form AI Journey] Error:', error);
      return res.status(500).json({
        error: 'The AI assistant could not process your message. Please try again or switch to the standard form.',
      });
    }
  };
}

export default createFormAiJourneyHandler();

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Sparkles,
  Send,
  Loader2,
  FileText,
  CheckCircle2,
  AlertCircle,
  CreditCard,
  Landmark,
  ArrowRight,
  LogIn,
} from 'lucide-react';
import {
  HYBRID_PICKER_FIELD_TYPES,
  QUICK_REPLY_FIELD_TYPES,
  isFormFieldAnswered,
  isInlineStructuredField,
  normalizeFormAiJourneySettings,
} from '../../../../shared/formAiJourney.js';

const CURRENCY_SYMBOLS = { GBP: '£', USD: '$', EUR: '€', AUD: 'A$', NZD: 'NZ$' };

function formatMoney(amount, currency = 'GBP') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '';
  const sym = CURRENCY_SYMBOLS[String(currency || 'GBP').toUpperCase()] || `${currency} `;
  return `${sym}${num.toFixed(2)}`;
}

function journeyStorageKey(rootSlug) {
  return `form_ai_journey:${rootSlug || 'default'}`;
}

function loadSavedJourneyState(rootSlug) {
  try {
    const raw = window.sessionStorage.getItem(journeyStorageKey(rootSlug));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveJourneyState(rootSlug, payload) {
  try {
    window.sessionStorage.setItem(journeyStorageKey(rootSlug), JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function clearSavedAiJourneyState(rootSlug) {
  try {
    window.sessionStorage.removeItem(journeyStorageKey(rootSlug));
  } catch {
    // Ignore
  }
}

function LiveRateCard({ quote }) {
  if (!quote) return null;
  const title = quote.tier_label && quote.tier_label !== 'Flat Rate'
    ? quote.tier_label
    : quote.config_name || 'Matched Membership';

  return (
    <div
      className="rounded-lg border border-blue-200 bg-blue-50/70 p-4 space-y-2.5"
      data-testid="ai-journey-quote-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">
            Live Membership Rate
          </p>
          <h4 className="text-base font-semibold text-slate-900">{title}</h4>
          {quote.config_name && quote.config_name !== title && (
            <p className="text-xs text-slate-600">{quote.config_name}</p>
          )}
        </div>
        {quote.membership_year && (
          <Badge variant="secondary" className="bg-white text-slate-700 border border-blue-200">
            {quote.membership_year}
          </Badge>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
        <div className="rounded-md bg-white border border-blue-100 p-2.5">
          <p className="text-xs text-slate-500">
            {quote.is_free ? 'Membership Fee' : 'Annual / Upfront'}
          </p>
          <p className="text-lg font-bold text-slate-900" data-testid="ai-journey-quote-annual">
            {quote.is_free ? 'Free' : formatMoney(quote.total_with_vat, quote.currency)}
          </p>
          {!quote.is_free && quote.vat_amount > 0 && (
            <p className="text-[11px] text-slate-500">
              Includes {formatMoney(quote.vat_amount, quote.currency)} VAT
            </p>
          )}
        </div>

        {quote.direct_debit_allowed && quote.direct_debit_offer && (
          <div className="rounded-md bg-white border border-blue-100 p-2.5">
            <p className="text-xs text-slate-500 flex items-center gap-1">
              <Landmark className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Monthly Direct Debit
            </p>
            <p className="text-lg font-bold text-slate-900" data-testid="ai-journey-quote-dd">
              {formatMoney(quote.direct_debit_offer.monthly_amount, quote.direct_debit_offer.currency)}
              <span className="text-xs font-normal text-slate-500">/mo</span>
            </p>
          </div>
        )}

        {quote.monthly_card_offer && (
          <div className="rounded-md bg-white border border-blue-100 p-2.5">
            <p className="text-xs text-slate-500 flex items-center gap-1">
              <CreditCard className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Monthly Card
            </p>
            <p className="text-lg font-bold text-slate-900" data-testid="ai-journey-quote-card-monthly">
              {formatMoney(quote.monthly_card_offer.monthly_amount, quote.monthly_card_offer.currency)}
              <span className="text-xs font-normal text-slate-500">/mo</span>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function FormAiJourneyView({
  rootForm,
  activeForm,
  formValues,
  fieldValidity = {},
  onApplyAnswers,
  onSwitchToStandardForm,
  renderField,
  renderPaymentSection,
  visiblePaymentField,
  submitControl = { disabled: false, message: null },
  isTransitioning = false,
  transitionError = null,
  submissionError = null,
  membershipFeeQuote = null,
}) {
  const settings = useMemo(
    () => normalizeFormAiJourneySettings(rootForm?.ai_journey_settings),
    [rootForm?.ai_journey_settings],
  );
  const assistantName = settings.assistant_name || 'Membership Assistant';
  const rootSlug = rootForm?.slug || activeForm?.slug || '';
  const isOnDestination = Boolean(
    rootForm?.id && activeForm?.id && String(rootForm.id) !== String(activeForm.id),
  );

  const saved = useMemo(() => loadSavedJourneyState(rootSlug), [rootSlug]);

  const [messages, setMessages] = useState(() => (
    Array.isArray(saved?.messages) && saved.messages.length > 0 ? saved.messages : []
  ));
  const [journeyState, setJourneyState] = useState(() => saved?.journeyState || null);
  const [rootAnswers, setRootAnswers] = useState(() => saved?.rootAnswers || {});
  const [inputValue, setInputValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [checkboxSelection, setCheckboxSelection] = useState([]);
  const [showHybridPicker, setShowHybridPicker] = useState(false);

  const messagesEndRef = useRef(null);
  const initializedRef = useRef(false);
  const previousFormIdRef = useRef(activeForm?.id || null);

  // Keep rootAnswers synchronized while on the root form
  useEffect(() => {
    if (!isOnDestination && formValues && Object.keys(formValues).length > 0) {
      setRootAnswers((prev) => ({ ...prev, ...formValues }));
    }
  }, [isOnDestination, formValues]);

  // Persist chat state across GoCardless / Stripe payment redirects
  useEffect(() => {
    if (!rootSlug) return;
    saveJourneyState(rootSlug, {
      messages: messages.slice(-40),
      journeyState,
      rootAnswers,
      savedAt: Date.now(),
    });
  }, [rootSlug, messages, journeyState, rootAnswers]);

  // Auto-scroll message feed
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages, journeyState?.next_field?.id, journeyState?.ready_for_payment, loading]);

  const callAiJourney = useCallback(async (payload) => {
    const response = await fetch('/api/forms/ai-journey', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'The AI assistant could not respond right now.');
    }
    return data;
  }, []);

  // Initialize conversation on mount (unless restored from sessionStorage)
  useEffect(() => {
    if (!rootForm?.id || initializedRef.current) return;
    initializedRef.current = true;
    if (messages.length > 0 && journeyState) return;

    let cancelled = false;
    setLoading(true);
    setErrorMessage(null);
    callAiJourney({
      action: 'init',
      root_form_id: rootForm.id,
      root_answers: isOnDestination ? rootAnswers : (formValues || {}),
      destination_answers: isOnDestination ? (formValues || {}) : {},
    })
      .then((data) => {
        if (cancelled) return;
        setJourneyState(data);
        if (data.reply) {
          setMessages([{ id: `init-${Date.now()}`, role: 'assistant', content: data.reply }]);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMessage(err.message || 'Could not start the AI assistant.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [rootForm?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-evaluate deterministically when FormView transitions to the destination form
  useEffect(() => {
    if (!rootForm?.id || !activeForm?.id) return;
    const prevId = previousFormIdRef.current;
    if (prevId && String(prevId) !== String(activeForm.id)) {
      previousFormIdRef.current = activeForm.id;
      setShowHybridPicker(false);
      setCheckboxSelection([]);
      callAiJourney({
        action: 'evaluate',
        root_form_id: rootForm.id,
        root_answers: rootAnswers,
        destination_answers: formValues || {},
        previous_form_id: prevId,
      })
        .then((data) => {
          setJourneyState(data);
        })
        .catch(() => {});
    } else {
      previousFormIdRef.current = activeForm.id;
    }
  }, [activeForm?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSendMessage = useCallback(async (textToSend) => {
    const trimmed = String(textToSend ?? inputValue).trim();
    if (!trimmed || loading || !rootForm?.id) return;

    const userMsg = { id: `u-${Date.now()}`, role: 'user', content: trimmed };
    const nextHistory = [...messages, userMsg].slice(-12).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    setMessages((prev) => [...prev, userMsg]);
    setInputValue('');
    setLoading(true);
    setErrorMessage(null);
    setShowHybridPicker(false);

    try {
      const currentRootAnswers = isOnDestination ? rootAnswers : { ...rootAnswers, ...(formValues || {}) };
      const data = await callAiJourney({
        action: 'turn',
        root_form_id: rootForm.id,
        root_answers: currentRootAnswers,
        destination_answers: isOnDestination ? (formValues || {}) : {},
        message: trimmed,
        history: nextHistory,
      });

      if (data.accepted_answers && Object.keys(data.accepted_answers).length > 0) {
        if (!isOnDestination) {
          setRootAnswers((prev) => ({ ...prev, ...data.accepted_answers }));
        }
        onApplyAnswers?.(data.accepted_answers);
      }

      setJourneyState(data);
      if (data.reply) {
        setMessages((prev) => [
          ...prev,
          { id: `a-${Date.now()}`, role: 'assistant', content: data.reply },
        ]);
      }
    } catch (err) {
      setErrorMessage(err.message || 'Could not send your message. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [inputValue, loading, rootForm?.id, messages, isOnDestination, rootAnswers, formValues, callAiJourney, onApplyAnswers]);

  const handleQuickReply = useCallback(async (field, optionValue, optionLabel) => {
    if (loading || !rootForm?.id || !field?.id) return;
    const updatedAnswers = { [field.id]: optionValue };
    onApplyAnswers?.(updatedAnswers);

    const nextRoot = isOnDestination ? rootAnswers : { ...rootAnswers, ...(formValues || {}), ...updatedAnswers };
    const nextDest = isOnDestination ? { ...(formValues || {}), ...updatedAnswers } : {};
    if (!isOnDestination) setRootAnswers(nextRoot);

    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', content: optionLabel || String(optionValue) },
    ]);
    setLoading(true);
    setErrorMessage(null);
    setCheckboxSelection([]);
    setShowHybridPicker(false);

    try {
      const data = await callAiJourney({
        action: 'evaluate',
        root_form_id: rootForm.id,
        root_answers: nextRoot,
        destination_answers: nextDest,
        previous_form_id: activeForm?.id,
      });
      setJourneyState(data);
      if (data.reply) {
        setMessages((prev) => [
          ...prev,
          { id: `a-${Date.now()}`, role: 'assistant', content: data.reply },
        ]);
      }
    } catch (err) {
      setErrorMessage(err.message || 'Could not update your answer.');
    } finally {
      setLoading(false);
    }
  }, [loading, rootForm?.id, activeForm?.id, isOnDestination, rootAnswers, formValues, onApplyAnswers, callAiJourney]);

  // Resolve the actual FormRenderer field object for the current next_field
  const activeNextFieldObj = useMemo(() => {
    const nextId = journeyState?.next_field?.id;
    if (!nextId || !activeForm?.fields) return null;
    return activeForm.fields.find((f) => String(f?.id) === String(nextId)) || null;
  }, [journeyState?.next_field?.id, activeForm?.fields]);

  const requiresInlineWidget = Boolean(
    activeNextFieldObj && (
      isInlineStructuredField(activeNextFieldObj)
      || (showHybridPicker && HYBRID_PICKER_FIELD_TYPES.has(activeNextFieldObj.type))
    ),
  );

  const inlineFieldAnswered = Boolean(
    activeNextFieldObj && isFormFieldAnswered(activeNextFieldObj, formValues?.[activeNextFieldObj.id]),
  );
  const inlineFieldFormatValid = activeNextFieldObj
    ? fieldValidity[activeNextFieldObj.id] !== false
    : true;
  const canContinueInlineField = Boolean(
    activeNextFieldObj
    && (!activeNextFieldObj.required || inlineFieldAnswered)
    && inlineFieldFormatValid,
  );

  const handleConfirmInlineField = useCallback(async () => {
    if (!activeNextFieldObj || !canContinueInlineField || loading || !rootForm?.id) return;
    const nextRoot = isOnDestination ? rootAnswers : { ...rootAnswers, ...(formValues || {}) };
    const nextDest = isOnDestination ? (formValues || {}) : {};
    if (!isOnDestination) setRootAnswers(nextRoot);

    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: 'user', content: `Completed: ${activeNextFieldObj.label || activeNextFieldObj.name}` },
    ]);
    setLoading(true);
    setErrorMessage(null);
    setShowHybridPicker(false);

    try {
      const data = await callAiJourney({
        action: 'evaluate',
        root_form_id: rootForm.id,
        root_answers: nextRoot,
        destination_answers: nextDest,
        previous_form_id: activeForm?.id,
      });
      setJourneyState(data);
      if (data.reply) {
        setMessages((prev) => [
          ...prev,
          { id: `a-${Date.now()}`, role: 'assistant', content: data.reply },
        ]);
      }
    } catch (err) {
      setErrorMessage(err.message || 'Could not save this step.');
    } finally {
      setLoading(false);
    }
  }, [activeNextFieldObj, canContinueInlineField, loading, rootForm?.id, activeForm?.id, isOnDestination, rootAnswers, formValues, callAiJourney]);

  // Prefer the authoritative quote from the journey endpoint, or fall back to
  // FormView's live useMembershipFeeQuote when on the destination form.
  const displayQuote = useMemo(() => {
    if (journeyState?.quote) return journeyState.quote;
    if (membershipFeeQuote?.matched && membershipFeeQuote?.quote?.membership) {
      const m = membershipFeeQuote.quote.membership;
      return {
        config_name: m.config_name || null,
        tier_label: m.tier_label || null,
        currency: m.currency || 'GBP',
        total_with_vat: Number(m.total_with_vat ?? m.final_cost ?? 0),
        vat_amount: Number(m.vat_amount ?? 0),
        membership_year: m.membership_year || null,
        is_free: Number(m.total_with_vat ?? m.final_cost ?? 0) <= 0,
        direct_debit_allowed: Boolean(m.direct_debit_allowed || m.direct_debit || m.direct_debit_offer),
        direct_debit_offer: m.direct_debit || m.direct_debit_offer || null,
        monthly_card_offer: m.monthly_card_offer || null,
      };
    }
    return null;
  }, [journeyState?.quote, membershipFeeQuote]);

  const progress = journeyState?.progress || { completed_required: 0, total_required: 0 };
  const readyForPayment = Boolean(journeyState?.ready_for_payment && !isTransitioning);
  const stageLabel = readyForPayment
    ? 'Step 3: Review & payment'
    : journeyState?.active_form?.is_routing_form
      ? 'Step 1: Finding your membership'
      : `Step 2: Your details (${progress.completed_required}/${progress.total_required})`;

  const quickReplyOptions = useMemo(() => {
    if (!activeNextFieldObj || requiresInlineWidget || readyForPayment) return [];
    if (!QUICK_REPLY_FIELD_TYPES.has(activeNextFieldObj.type)) return [];
    if (activeNextFieldObj.type === 'boolean') {
      return [
        { value: true, label: 'Yes' },
        { value: false, label: 'No' },
      ];
    }
    return (Array.isArray(activeNextFieldObj.options) ? activeNextFieldObj.options : [])
      .map((opt) => (
        typeof opt === 'string'
          ? { value: opt, label: opt }
          : opt && typeof opt === 'object'
            ? { value: String(opt.value ?? opt.label ?? ''), label: String(opt.label ?? opt.value ?? '') }
            : null
      ))
      .filter((o) => o && o.value !== '');
  }, [activeNextFieldObj, requiresInlineWidget, readyForPayment]);

  const authRequiredDest = journeyState?.auth_required_for_destination || null;
  const effectiveSubmitControl = submitControl?.disabled ? submitControl : journeyState?.submit_control;

  return (
    <div
      className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 p-4 md:p-8 flex items-start justify-center"
      data-testid="form-ai-journey-view"
    >
      <Card className="w-full max-w-3xl border-slate-200 shadow-sm overflow-hidden">
        <CardHeader className="border-b bg-white/90 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-blue-100 text-blue-700 shrink-0">
                  <Sparkles className="w-4 h-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <CardTitle className="text-lg sm:text-xl text-slate-900 truncate">
                    {activeForm?.name || rootForm?.name || assistantName}
                  </CardTitle>
                  <CardDescription className="text-xs sm:text-sm">
                    {assistantName} · {stageLabel}
                  </CardDescription>
                </div>
              </div>
            </div>

            {settings.allow_standard_fallback && onSwitchToStandardForm && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onSwitchToStandardForm}
                data-testid="button-switch-to-standard-form"
                className="shrink-0"
              >
                <FileText className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
                Switch to standard form
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-6 space-y-4">
          {/* Conversation transcript */}
          <div
            className="space-y-3 max-h-[420px] overflow-y-auto pr-1"
            role="log"
            aria-live="polite"
            data-testid="ai-journey-messages"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-line ${
                    msg.role === 'user'
                      ? 'bg-blue-600 text-white rounded-br-sm'
                      : 'bg-slate-100 text-slate-800 rounded-bl-sm border border-slate-200'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            ))}

            {(loading || isTransitioning) && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm bg-slate-100 border border-slate-200 px-4 py-2.5 text-sm text-slate-600">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" aria-hidden="true" />
                  <span>{isTransitioning ? 'Loading your matched membership form…' : 'Thinking…'}</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Authoritative live membership rate card */}
          {displayQuote && <LiveRateCard quote={displayQuote} />}

          {/* Auth required for destination form */}
          {authRequiredDest && (
            <div
              className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              data-testid="ai-journey-auth-required"
            >
              <div className="text-sm text-amber-900">
                <p className="font-medium">Sign in required to continue</p>
                <p className="text-amber-800">
                  Your matched form ({authRequiredDest.name || 'Membership Form'}) requires a member account.
                </p>
              </div>
              <Button
                type="button"
                onClick={() => {
                  const returnTo = `${window.location.pathname}${window.location.search}`;
                  window.location.assign(`/login?returnTo=${encodeURIComponent(returnTo)}`);
                }}
              >
                <LogIn className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Sign in
              </Button>
            </div>
          )}

          {/* Submit control disabled notice (hide default no-message disable on unanswered routing forms) */}
          {effectiveSubmitControl?.disabled && (
            !journeyState?.active_form?.is_routing_form
            || journeyState?.transitioned
            || Boolean(effectiveSubmitControl.message)
          ) && (
            <div
              className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-start gap-2 text-sm text-amber-900"
              role="alert"
              data-testid="ai-journey-submit-disabled"
            >
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{effectiveSubmitControl.message || 'Submission is currently disabled based on your answers.'}</span>
            </div>
          )}

          {/* Inline structured form widget card */}
          {requiresInlineWidget && activeNextFieldObj && !readyForPayment && !authRequiredDest && (
            <div
              className="rounded-lg border border-slate-200 bg-white p-4 space-y-3 shadow-xs"
              data-testid="ai-journey-inline-widget"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Complete below to continue
                </span>
                {activeNextFieldObj.required && (
                  <Badge variant="outline" className="text-xs">Required</Badge>
                )}
              </div>
              <div>{renderField(activeNextFieldObj)}</div>
              <div className="flex justify-end pt-1">
                <Button
                  type="button"
                  onClick={handleConfirmInlineField}
                  disabled={!canContinueInlineField || loading}
                  data-testid="ai-journey-inline-continue"
                >
                  Continue
                  <ArrowRight className="w-4 h-4 ml-1.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* Quick-reply chips for radio / select / boolean / checkbox fields */}
          {quickReplyOptions.length > 0 && !loading && !authRequiredDest && (
            <div className="space-y-2" data-testid="ai-journey-quick-replies">
              <p className="text-xs font-medium text-slate-500">
                Quick choices for: {activeNextFieldObj?.label}
              </p>
              {activeNextFieldObj?.type === 'checkbox' ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    {quickReplyOptions.map((opt) => {
                      const selected = checkboxSelection.includes(opt.value);
                      return (
                        <Button
                          key={opt.value}
                          type="button"
                          size="sm"
                          variant={selected ? 'default' : 'outline'}
                          onClick={() => {
                            setCheckboxSelection((prev) => (
                              prev.includes(opt.value)
                                ? prev.filter((v) => v !== opt.value)
                                : [...prev, opt.value]
                            ));
                          }}
                        >
                          {opt.label}
                        </Button>
                      );
                    })}
                  </div>
                  {checkboxSelection.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleQuickReply(
                        activeNextFieldObj,
                        checkboxSelection,
                        checkboxSelection.join(', '),
                      )}
                    >
                      Confirm selection
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {quickReplyOptions.map((opt) => (
                    <Button
                      key={String(opt.value)}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="bg-white hover:bg-blue-50 hover:border-blue-300"
                      onClick={() => handleQuickReply(activeNextFieldObj, opt.value, opt.label)}
                      data-testid={`ai-journey-chip-${String(opt.value)}`}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Optional picker toggle for hybrid fields (country / date) */}
          {!requiresInlineWidget && activeNextFieldObj && HYBRID_PICKER_FIELD_TYPES.has(activeNextFieldObj.type) && !readyForPayment && !authRequiredDest && (
            <div className="flex justify-start">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-xs text-blue-700 px-2 h-7"
                onClick={() => setShowHybridPicker(true)}
                data-testid="ai-journey-open-picker"
              >
                Or pick from list…
              </Button>
            </div>
          )}

          {/* Final Payment & Submission embedded inside chat */}
          {readyForPayment && !authRequiredDest && (
            <div
              className="rounded-lg border border-green-200 bg-white p-4 space-y-4 shadow-xs"
              data-testid="ai-journey-payment-step"
            >
              <div className="flex items-center gap-2 text-green-800">
                <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0" aria-hidden="true" />
                <div>
                  <h4 className="text-sm font-semibold">Ready to complete your application</h4>
                  <p className="text-xs text-slate-600">
                    {visiblePaymentField
                      ? 'Choose your payment method below to finish your membership application.'
                      : 'Review your details and submit your membership application below.'}
                  </p>
                </div>
              </div>
              <div>{renderPaymentSection()}</div>
            </div>
          )}

          {/* Errors */}
          {(errorMessage || transitionError || submissionError) && (
            <div
              className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 flex items-start gap-2"
              role="alert"
              data-testid="ai-journey-error"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMessage || transitionError || submissionError}</span>
            </div>
          )}

          {/* Chat input bar */}
          {!authRequiredDest && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
              className="flex items-center gap-2 pt-2 border-t border-slate-100"
            >
              <Input
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={
                  readyForPayment
                    ? 'Ask a question or request a change to your answers…'
                    : 'Type your answer or ask a question…'
                }
                disabled={loading || isTransitioning}
                aria-label="Message the membership assistant"
                data-testid="ai-journey-input"
                className="flex-1 bg-white"
              />
              <Button
                type="submit"
                disabled={loading || isTransitioning || !inputValue.trim()}
                data-testid="ai-journey-send"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-4 h-4" aria-hidden="true" />
                )}
                <span className="sr-only">Send</span>
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

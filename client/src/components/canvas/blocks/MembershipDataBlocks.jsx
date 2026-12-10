import { useContext, useId, useState } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { ArrowRight, CreditCard, ExternalLink, Loader2, RotateCcw, TriangleAlert } from 'lucide-react';
import { useTenantBranding } from '@/contexts/TenantBrandingContext';
import {
  buildTenantButtonInlineStyle, composeButtonLabelStyle, resolveTenantButtonStyle,
} from '@/lib/tenantButtonStyle';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ColorField } from './ColorField';
import { FormPickerField } from './FormPickerField';
import {
  LinkField, TypographyStyleField, useTenantTypographyStylesState,
  resolveTenantStyle, isAwaitingTypographyStyle, buildTypographyInlineStyle,
  buildTenantTypographyResponsiveCss, renderStyleIcon,
} from './registry';
import { useReportReflowHeight } from '../AccordionReflowContext';
import { useCanvasMembershipSummary } from '@/hooks/useCanvasMembershipSummary';
import { MemberDdCancellationAction, MemberDdCancellationNotice } from './MemberDdCancellation';
import {
  normalizeCanvasMembershipContent, normalizeCanvasMembershipSummary,
  getCanvasMembershipDefaults,
  MEMBERSHIP_DATA_STATES, MEMBERSHIP_PAYMENT_STATES, MEMBERSHIP_PAYMENT_METHODS, MEMBERSHIP_TEXT_ROLES,
  formatMembershipAmount, formatMembershipDate, safeMembershipLink, membershipRenewalFormSlug,
} from '@/lib/canvasMembershipData';
import {
  BREAKPOINT_MAX_PX, hasResponsiveOverride, resolveResponsiveValue, writeResponsiveValue,
} from '@/lib/canvasDesign';

const roleNames = {
  eyebrow: 'Eyebrow', heading: 'Heading', supporting: 'Supporting text',
  fieldLabel: 'Field labels', value: 'Values', status: 'Status text', link: 'Link',
};
const roleDefaults = {
  eyebrow: { fontSize: 14, fontWeight: 700, color: 'var(--cb-color-primary, #365787)', letterSpacing: '.025em', marginBottom: 20 },
  heading: { fontSize: 30, lineHeight: 1.2, fontWeight: 700, color: '#1f2937' },
  supporting: { fontSize: 16, lineHeight: 1.6, color: '#667085' },
  fieldLabel: { fontSize: 13, lineHeight: 1.5, color: '#667085', marginBottom: 8 },
  value: { fontSize: 16, lineHeight: 1.5, fontWeight: 700, color: '#1f2937' },
  status: { fontSize: 16, lineHeight: 1.5, fontWeight: 700 },
  link: { fontSize: 17, lineHeight: 1.5, fontWeight: 700, color: 'var(--cb-color-primary, #9a4d16)' },
};
const stateColors = {
  current_direct_debit: '#237249', cancellation_scheduled: '#865d10', cancelled: '#667085',
  active: '#237249', paid: '#237249', pending: '#865d10', paused: '#865d10', expired: '#667085',
  failed: '#b42318', unavailable: '#667085', none: '#667085',
};

// Use the same Primary slot, size/background/border and label composition as
// Canvas Button, rather than the membership link typography or a local colour.
export function MembershipRenewalButton({
  href, newTab, asEditor, tenantStyles, stylesResolved, breakpoint, restart = false, joining = false, continuing = false, resumingPayment = false,
}) {
  const branding = useTenantBranding()?.branding || null;
  const buttonStyle = resolveTenantButtonStyle('tenant-primary', branding);
  const [hovered, setHovered] = useState(false);
  const labelStyle = resolveTenantStyle(buttonStyle?.labelTypographyStyleId, tenantStyles);
  const awaitingLabel = isAwaitingTypographyStyle(buttonStyle?.labelTypographyStyleId, labelStyle, stylesResolved);
  const labelCss = composeButtonLabelStyle({
    typographyCss: labelStyle ? buildTypographyInlineStyle(labelStyle, {
      breakpoint: breakpoint || 'desktop', omitMarginBottom: true,
    }) : null,
    textColor: buttonStyle ? (hovered ? buttonStyle.hoverTextColor || buttonStyle.textColor : buttonStyle.textColor) || '#ffffff' : null,
    labelSize: buttonStyle?.labelSize,
  });
  const icon = buttonStyle?.icon;
  const iconElement = icon?.name ? renderStyleIcon(icon.name, Number.isFinite(icon.size) ? icon.size : 18, icon.color) : null;
  return <a href={href} data-testid={resumingPayment ? 'membership-payment-recovery-link' : joining ? 'membership-joining-cta' : 'membership-renewal-cta'}
    target={newTab ? '_blank' : undefined} rel={newTab ? 'noopener noreferrer' : undefined}
    onClick={asEditor ? event => event.preventDefault() : undefined}
    onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    className={buttonStyle
      ? 'inline-flex items-center justify-center gap-1.5 font-medium'
      : 'inline-flex items-center justify-center gap-1.5 rounded-md font-medium bg-primary text-primary-foreground hover-elevate active-elevate-2 h-10 px-5 text-base'}
    style={{
      ...buildTenantButtonInlineStyle(buttonStyle, { hovered }),
      // Canvas Button leaves label line-height to typography/inheritance.
      lineHeight: undefined, maxWidth: '100%', textDecoration: 'none',
    }}>
    {iconElement && icon.position !== 'after' && <span aria-hidden="true" style={{ display: 'inline-flex', flexShrink: 0 }}>{iconElement}</span>}
    <span style={{ ...labelCss, visibility: awaitingLabel ? 'hidden' : undefined }}>{resumingPayment ? 'Continue your payment' : joining ? 'Become a member' : continuing ? 'Continue your membership' : restart ? 'Restart your membership' : 'Renew your subscription'}</span>
    {iconElement && icon.position === 'after' && <span aria-hidden="true" style={{ display: 'inline-flex', flexShrink: 0 }}>{iconElement}</span>}
  </a>;
}

function UnfinishedDirectDebitSetupActions({ resumeUrl, canRestart, asEditor = false }) {
  const queryClient = useContext(QueryClientContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleRestart() {
    if (asEditor || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/membership/direct-debit', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel_unfinished_setup' }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data?.error || 'We could not cancel your unfinished Direct Debit setup. Please try again.');
        return;
      }
      if (queryClient) {
        await queryClient.invalidateQueries({ queryKey: ['canvas-membership-summary'] });
      }
    } catch {
      setError('We could not reach the server to check your unfinished setup. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 12 }} data-testid="membership-unfinished-setup-actions">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        {resumeUrl && (
          <a
            href={asEditor ? undefined : resumeUrl}
            onClick={asEditor ? event => event.preventDefault() : undefined}
            data-testid="membership-unfinished-setup-resume"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              padding: '10px 18px', borderRadius: 8, fontWeight: 600, fontSize: 14,
              background: 'var(--cb-color-primary, #365787)', color: '#ffffff', textDecoration: 'none',
              cursor: asEditor ? 'default' : 'pointer',
            }}
          >
            Resume on GoCardless
            <ExternalLink size={16} aria-hidden="true" />
          </a>
        )}
        {canRestart && (
          <button
            type="button"
            disabled={busy}
            onClick={handleRestart}
            data-testid="membership-unfinished-setup-restart"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              padding: '10px 18px', borderRadius: 8, fontWeight: 600, fontSize: 14,
              background: 'transparent', color: '#374151', border: '1px solid #d1d5db',
              cursor: asEditor || busy ? 'default' : 'pointer', opacity: busy ? 0.7 : 1,
            }}
          >
            {busy ? <Loader2 size={16} aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <RotateCcw size={16} aria-hidden="true" />}
            {busy ? 'Checking and cancelling…' : 'Start again'}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" data-testid="membership-unfinished-setup-error" style={{ margin: 0, fontSize: 14, color: '#b42318' }}>
          {error}
        </p>
      )}
    </div>
  );
}

// Separate view makes the state contract testable without authentication/network.
export function MembershipDataView({
  block, type = 'membership-summary', breakpoint, asEditor = false,
  result, tenantStyles = [], stylesResolved = true, viewportBreakpoint,
}) {
  const content = normalizeCanvasMembershipContent(block.content, type);
  const paymentCard = type === 'payment-details';
  const id = `membership-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const selector = `[data-membership-card="${id}"]`;
  const summary = normalizeCanvasMembershipSummary(result?.data);
  const ready = result?.status === 'ready';
  const checkingPayment = paymentCard && result?.status === 'loading';
  const state = ready ? (paymentCard ? summary.payment.state : summary.membership.state) : 'unavailable';
  const renewalHref = safeMembershipLink(summary.renewal.entryHref || (
    summary.renewal.journeyMode === 'questionnaire' ? null : content.renewalLink));
  const restart = summary.renewal.state === 'post_grace_renewal';
  // A confirmed-cancelled Direct Debit or monthly card plan, or a verified
  // payment-grace exit: the old arrangement's payment facts are no longer
  // actionable, so the payment card shows only the restart explanation and
  // the restart button. Unpaid arrears remain recorded server-side.
  const cancelledPlanRestart = restart && summary.renewal.eligible
    && (summary.renewal.cancelledDirectDebit === true || summary.renewal.cancelledCardPlan === true
      || summary.renewal.paymentGraceExit === true);
   const bankSetupPending = summary.payment.state === 'bank_setup_pending';
   const showRenewal = paymentCard && ready && !bankSetupPending && summary.renewal.eligible && !!renewalHref;
  const joiningHref = safeMembershipLink(summary.joining.entryHref);
  const showJoining = paymentCard && ready && state === 'none' && !showRenewal && summary.joining.eligible && !!joiningHref;
  const showSetupRecovery = paymentCard && ready && state === 'none' && !showRenewal
    && summary.joining.recovery && !!joiningHref;
  const recoveryHref = safeMembershipLink(summary.paymentRecovery.entryHref);
  const showPaymentRecovery = paymentCard && ready && !showRenewal && !bankSetupPending
    && summary.paymentRecovery.available && !!recoveryHref;
  const showUnfinishedSetup = paymentCard && ready && !showRenewal && !bankSetupPending && !showPaymentRecovery
    && summary.unfinishedSetup.available;
  const copy = showPaymentRecovery ? { ...content.states[state], heading: 'Your renewal payment is unfinished',
    supporting: 'Return to the renewal form to review your existing checkout and continue payment. Your membership has not yet been renewed.' }
    : showUnfinishedSetup ? { ...content.states[state], heading: 'Direct Debit set-up not finished',
    supporting: 'Your Direct Debit mandate has not been completed yet. You can resume on GoCardless, or start again to cancel this unfinished attempt and choose a payment method.' }
    : showSetupRecovery ? { ...content.states[state], heading: 'Membership checkout unfinished',
    supporting: summary.joining.needsReview
      ? 'Your earlier payment setup could not be verified. Contact the membership team to resolve it before making another payment.'
      : 'You started a membership checkout but setup has not finished. Return to the form to check the existing attempt and safely return to payment choices.' }
    : showJoining ? { ...content.states[state], heading: 'Become a member',
    supporting: 'Answer a few questions to find the right membership for you.' } : content.states[state];
  // Collapse only the duplicated generated label, never an author's heading.
  const hideDuplicateEyebrow = paymentCard && ready
    && !['monthly_direct_debit', 'monthly_card'].includes(summary.payment.method)
    && (summary.payment.state === 'paid' || summary.payment.method === 'upfront')
    && content.eyebrow === 'PAYMENT DETAILS' && copy.heading === 'Your subscription';
   const termEndDate = paymentCard && summary.payment.hideTermEndDate
     ? null : summary.membership.termEndDate || summary.membership.expiryDate;
   const termEndLabel = summary.membership.grace || restart ? content.fields.previousMembershipEnded : content.fields.expiryDate;
  const renewalPrice = paymentCard && !bankSetupPending && summary.renewal.price
    ? formatMembershipAmount(summary.renewal.price.amount, summary.renewal.price.currency) : null;
  const showSupporting = copy.supporting.trim() && (!summary.membership.grace
    || copy.supporting !== getCanvasMembershipDefaults(type).states[state].supporting);
  const styles = Object.fromEntries(MEMBERSHIP_TEXT_ROLES.map(role => [
    role, resolveTenantStyle(content.typography[role], tenantStyles),
  ]));
  const awaitingStyles = MEMBERSHIP_TEXT_ROLES.some(role => (
    isAwaitingTypographyStyle(content.typography[role], styles[role], stylesResolved)
  ));
  const css = !breakpoint ? MEMBERSHIP_TEXT_ROLES.map(role => (
    buildTenantTypographyResponsiveCss(`${selector} [data-membership-role="${role}"]`, styles[role]) || ''
  )).join('') : '';
  const role = (name, extra = {}) => ({
    'data-membership-role': name,
    style: {
      margin: 0, overflowWrap: 'anywhere', ...roleDefaults[name], ...extra,
      ...buildTypographyInlineStyle(styles[name], { breakpoint: breakpoint || 'desktop' }),
    },
  });
  const style = block.style || {};
  const extraHeight = (Number(style.paddingTop) || 0) + (Number(style.paddingBottom) || 0)
    + (style.borderStyle === 'none' ? 0 : 2 * (Number(style.borderWidth) || 0));
  // minHeight is authored for the complete Canvas block (border + padding +
  // content), while this component is mounted inside that wrapper. Subtract
  // the wrapper chrome so the visible outer card reaches exactly the requested
  // floor. The measured section still reports the floor to both V1 reflow and
  // V2 flow layout, so long/async content remains free to grow beyond it.
  const contentMinHeight = bp => Math.max(0, (resolveResponsiveValue(content.minHeight, bp) || 0) - extraHeight);
  const activeBreakpoint = breakpoint || viewportBreakpoint || 'desktop';
  const minHeight = contentMinHeight(activeBreakpoint);
  const responsiveMinHeightCss = !breakpoint && typeof content.minHeight === 'object' ? `
    @media (max-width:${BREAKPOINT_MAX_PX.tablet}px){${selector}{min-height:${contentMinHeight('tablet')}px !important}}
    @media (max-width:${BREAKPOINT_MAX_PX.mobile}px){${selector}{min-height:${contentMinHeight('mobile')}px !important}}
  ` : '';
  const ref = useReportReflowHeight(block.id, extraHeight, {
    includeExtraHeightPublic: true,
  });
  const href = safeMembershipLink(content.manageLink);
  const plannedPayment = summary.payment.plannedPayment;
  const confirmedPayment = summary.payment.confirmedPayment;
  const nextCollection = summary.payment.nextCollection
    || (plannedPayment ? { ...plannedPayment, status: 'planned' } : null);
  // A nextCollection is independently future-scoped backend evidence. A
  // confirmedPayment is historical context only and can never become next.
  const paymentDate = nextCollection?.date
    || (summary.payment.collectionStatus === 'planned' ? summary.payment.nextPayment : null);
  const paymentDateLabel = nextCollection?.status === 'confirmed'
    ? content.fields.confirmedPaymentDate
    : nextCollection?.status === 'planned' ? content.fields.plannedPaymentDate : content.fields.nextPayment;
  const displayMethod = summary.payment.method === 'flat_rate' || content.methods[summary.payment.method] === 'Flat Rate'
    ? null : content.methods[summary.payment.method];
  const upfrontPayment = paymentCard && summary.payment.method === 'upfront';
  const methodLabel = upfrontPayment && content.fields.method === 'Payment method'
    ? content.fields.availablePaymentMethod : content.fields.method;
  const methodValue = upfrontPayment ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
    <CreditCard size={20} aria-hidden="true" style={{ flexShrink: 0 }} />{displayMethod}
  </span> : displayMethod;
  const nextPaymentAmount = formatMembershipAmount(summary.payment.amount, summary.payment.currency)
    || content.messages.amountUnknown;
   const expectedPrice = bankSetupPending ? summary.payment.expectedMonthlyPrice : null;
   const expectedAmount = formatMembershipAmount(expectedPrice?.amount, expectedPrice?.currency);
  const amountLabel = summary.payment.collectionBasis === 'projected' ? content.fields.projectedAmount
    : summary.payment.collectionBasis === 'held' ? content.fields.configuredAmount : content.fields.amount;
  const confirmedAmount = formatMembershipAmount(confirmedPayment?.amount, confirmedPayment?.currency)
    || content.messages.amountUnknown;
  // Retire only these stock explanations in the portal, not actionable notices
  // or the shared report/API wording.
  const collectionNotice = summary.payment.collectionNotice === 'Projected collection amount — not yet bank scheduled'
    ? '' : summary.payment.collectionNotice;
  const structureNotice = summary.payment.structureNotice === 'Structure effective on planned collection date'
    ? '' : summary.payment.structureNotice;
  const collectionStructure = summary.payment.collectionStructure || structureNotice;
  const values = {
    memberSince: formatMembershipDate(summary.membership.memberSince, true) || content.messages.joinDateNotRecorded,
    amount: nextPaymentAmount,
    membershipType: summary.membership.membershipType === 'Flat Rate' ? null : summary.membership.membershipType,
    method: displayMethod || content.messages.missing,
    nextPayment: formatMembershipDate(paymentDate)
      || (summary.payment.collectionStatus === 'unscheduled' ? content.messages.noPaymentScheduled : content.messages.missing),
    paymentHistoryFrom: summary.membership.paymentHistoryFrom
      ? new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' })
        .format(new Date(summary.membership.paymentHistoryFrom)) : content.messages.missing,
  };
  const paymentFactsAvailable = !['unavailable', 'none', 'paid', 'cancelled'].includes(summary.payment.state);
  // A scheduled cancellation keeps payment history but promises no future amount.
  const cancellationScheduled = summary.payment.state === 'cancellation_scheduled';
  const fieldKeys = ['memberSince',
    ...(content.fields.membershipType && values.membershipType ? ['membershipType'] : []),
     ...(paymentFactsAvailable && !bankSetupPending ? ['amount', 'method', 'nextPayment'] : []),
    ...(summary.membership.paymentHistoryFrom ? ['paymentHistoryFrom'] : [])];
  return (
    <section ref={ref} data-membership-card={id} data-testid={`canvas-${type}`}
      data-membership-state={state} aria-labelledby={`${id}-heading`}
      aria-busy={result?.status === 'loading'}
      style={{ width: '100%', minWidth: 0, minHeight, containerType: 'inline-size', visibility: awaitingStyles ? 'hidden' : undefined }}>
      <style dangerouslySetInnerHTML={{ __html: `${css}
        ${responsiveMinHeightCss}
        ${selector} .membership-fields{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px;margin:40px 0 0;padding:0}
        ${selector} .membership-fields > div{display:grid;grid-template-rows:subgrid;grid-row:span 2;row-gap:0;min-width:0}
        ${selector} .membership-fields > div > dd{align-self:start}
        ${selector} .membership-title{display:flex;align-items:center;gap:24px 60px;flex-wrap:wrap}
        @container (max-width:650px){${selector} .membership-fields{grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}}
        @container (max-width:380px){${selector} .membership-fields{grid-template-columns:minmax(0,1fr)}}
        ${selector} a:focus-visible{outline:2px solid currentColor;outline-offset:4px}
      ` }} />
      {asEditor && result?.isSample && (
        <p data-testid="membership-editor-sample" style={{ margin: '0 0 12px', fontSize: 12, color: '#667085' }}>
          Editor preview — sample data, not a member record
        </p>
      )}
      {!hideDuplicateEyebrow && <p {...role('eyebrow')}>{content.eyebrow}</p>}
      <div className="membership-title">
        <h2 id={`${id}-heading`} {...role('heading')}>
          {checkingPayment ? 'Checking membership status' : copy.heading}
        </h2>
        {ready && !paymentCard && <span {...role('status', { color: summary.membership.grace ? '#865d10' : stateColors[state], display: 'inline-flex', alignItems: 'center', gap: 8 })}>
          <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: '50%', background: 'currentColor', flexShrink: 0 }} />
          {summary.membership.grace ? 'In grace period — renewal due' : copy.status}
        </span>}
      </div>
      {ready && summary.payment.warning && <p role="alert" {...role('supporting', { marginTop: 16 })}
        data-testid="membership-payment-warning">{summary.payment.warning.message}</p>}
      {ready && summary.membership.grace && <div data-testid="membership-grace-notice"
        style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 16 }}>
        <TriangleAlert size={18} aria-hidden="true" style={{ color: '#a16b13', flexShrink: 0, marginTop: 4 }} />
        <p {...role('supporting')}>
          Your membership is in its grace period until {formatMembershipDate(summary.membership.grace.graceEndDate)}.
          {' '}{content.messages.graceRenewalAction}
        </p>
      </div>}
      {ready && restart && <p {...role('supporting', { marginTop: 16 })} data-testid="membership-restart-notice">
        {summary.renewal.eligible && (summary.renewal.cancelledDirectDebit || summary.renewal.cancelledCardPlan)
          ? 'Restart your membership using the renewal form. Your new membership starts on successful payment. Any dates shown before payment are estimates; setting up a payment method alone does not restart membership.'
          : summary.renewal.eligible
          ? 'Your grace period has ended. Restart your membership using the renewal form. Membership starts on successful payment, not from your previous expiry date. Any dates shown before payment are estimates; setting up a payment method alone does not restart membership.'
          : 'Membership restart is not currently available. Please contact the membership team before paying.'}
      </p>}
      {!ready ? (
        <p {...role('supporting', { marginTop: 16 })} role={result?.status === 'error' || result?.status === 'denied' ? 'alert' : 'status'}>
          {checkingPayment ? <>
            <Loader2 size={18} aria-hidden="true" className="inline-block animate-spin motion-reduce:animate-none"
              style={{ marginRight: 8, verticalAlign: 'middle' }} />
            Please wait while we check your membership details.
          </> : content.messages[result?.status] || content.messages.error}
        </p>
      ) : paymentCard && (cancelledPlanRestart || showPaymentRecovery) ? null : paymentCard ? (
        <div data-testid="membership-payment-panel" style={{
          marginTop: 30, padding: '18px 22px', background: content.panel.background,
          border: `${content.panel.borderWidth}px solid ${content.panel.borderColor || 'transparent'}`,
          borderRadius: content.panel.borderRadius, minWidth: 0,
        }}>
          <dl className="membership-fields" style={{ margin: 0 }}>
             {bankSetupPending && <div style={{ minWidth: 0 }}>
               <dt {...role('fieldLabel')}>{content.fields.expectedMonthlyAmount}</dt>
               <dd {...role('value', { fontSize: 24 })}>{expectedAmount ? `${expectedAmount} per month` : content.messages.amountUnknown}</dd>
             </div>}
             {paymentFactsAvailable && !bankSetupPending && !cancellationScheduled && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{amountLabel}</dt>
              <dd {...role('value', { fontSize: 24 })}>{nextPaymentAmount}</dd>
            </div>}
             {paymentFactsAvailable && !bankSetupPending && paymentDate && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{paymentDateLabel}</dt>
              <dd {...role('value')}>{formatMembershipDate(paymentDate)}</dd>
            </div>}
             {paymentFactsAvailable && !bankSetupPending && confirmedPayment && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>
                {confirmedPayment.historical ? content.fields.historicalPayment : content.fields.confirmedPayment}
              </dt>
              <dd {...role('value')}>{formatMembershipDate(confirmedPayment.date)} · {confirmedAmount}</dd>
            </div>}
            {paymentFactsAvailable && displayMethod && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{methodLabel}</dt>
              <dd {...role('value')}>{methodValue}</dd>
            </div>}
             {paymentFactsAvailable && !bankSetupPending && summary.payment.mandateStatus && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{content.fields.mandateStatus}</dt>
              <dd {...role('value', { color: stateColors[state] })}>{summary.payment.mandateStatus}</dd>
            </div>}
          </dl>
          {expectedAmount && <p {...role('supporting', { marginTop: 16 })}>
            {expectedPrice.variable ? content.messages.variableSignupPriceBasis : content.messages.signupPriceBasis}
          </p>}
          {!bankSetupPending && summary.payment.collectionBasis && (collectionNotice?.trim() || collectionStructure?.trim()) && <div style={{ marginTop: 16 }}>
            {collectionNotice?.trim() && <p {...role('supporting')}>{collectionNotice}</p>}
            {collectionStructure?.trim() && <dl style={{ margin: collectionNotice?.trim() ? '16px 0 0' : 0 }}>
              <dt {...role('fieldLabel')}>{content.fields.collectionStructure}</dt>
              <dd {...role('value')}>{collectionStructure}</dd>
            </dl>}
            {summary.payment.collectionStructure && structureNotice?.trim() && <p {...role('supporting', { marginTop: 8 })}>{structureNotice}</p>}
          </div>}
          {(summary.membership.termStartDate || termEndDate || renewalPrice) && <dl className="membership-fields" style={{ marginTop: 16 }}>
            {summary.membership.termStartDate && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{content.fields.termStartDate}</dt>
              <dd {...role('value')}>{formatMembershipDate(summary.membership.termStartDate)}</dd>
            </div>}
            {termEndDate && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{termEndLabel}</dt>
              <dd {...role('value')}>{formatMembershipDate(termEndDate)}</dd>
            </div>}
            {renewalPrice && <div style={{ minWidth: 0 }} data-testid="membership-renewal-price">
              <dt {...role('fieldLabel')}>{content.fields.renewalAmount}</dt>
              <dd {...role('value')}>{renewalPrice}</dd>
            </div>}
          </dl>}
          {!bankSetupPending && summary.renewal.eligible && !renewalPrice && summary.renewal.priceState && (
            <p {...role('supporting', { marginTop: 16 })} role="status" data-testid="membership-renewal-price-status">
              {summary.renewal.priceState === 'loading' ? content.messages.renewalPriceLoading : content.messages.renewalPriceUnavailable}
            </p>
          )}
          {summary.payment.state === 'paid' && summary.payment.method === 'upfront' && <dl style={{ marginTop: 16 }}>
            <dt {...role('fieldLabel')}>{methodLabel}</dt>
            <dd {...role('value')}>{methodValue}</dd>
          </dl>}
          {showSupporting && <p {...role('supporting', { marginTop: 16 })}>
            {copy.supporting}
          </p>}
        </div>
      ) : (
        <>
          {showSupporting && <p {...role('supporting', { marginTop: 12 })}>{copy.supporting}</p>}
          <dl className="membership-fields">
            {summary.membership.termStartDate && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{content.fields.termStartDate}</dt>
              <dd {...role('value')}>{formatMembershipDate(summary.membership.termStartDate)}</dd>
            </div>}
            {termEndDate && <div style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{termEndLabel}</dt>
              <dd {...role('value')}>{formatMembershipDate(termEndDate)}</dd>
            </div>}
            {fieldKeys.map(key => <div key={key} style={{ minWidth: 0 }}>
              <dt {...role('fieldLabel')}>{key === 'nextPayment' ? paymentDateLabel : key === 'amount' ? amountLabel : content.fields[key]}</dt>
              <dd {...role('value')}>{values[key]}</dd>
            </div>)}
          </dl>
        </>
      )}
       {paymentCard && href && ready && !bankSetupPending && <a href={href}
        target={content.manageLinkNewTab ? '_blank' : undefined}
        rel={content.manageLinkNewTab ? 'noopener noreferrer' : undefined}
        onClick={asEditor ? event => event.preventDefault() : undefined}
        {...role('link', { display: 'inline-flex', alignItems: 'center', gap: 10, marginTop: 24, textDecoration: 'none' })}>
        {content.manageLinkText}<ArrowRight size={18} aria-hidden="true" style={{ flexShrink: 0 }} />
      </a>}
      {showPaymentRecovery && <div style={{ marginTop: 24 }}>
        <MembershipRenewalButton href={recoveryHref} resumingPayment
          asEditor={asEditor} tenantStyles={tenantStyles} stylesResolved={stylesResolved}
          breakpoint={breakpoint || viewportBreakpoint} />
      </div>}
      {showUnfinishedSetup && <UnfinishedDirectDebitSetupActions
        resumeUrl={summary.unfinishedSetup.resumeUrl}
        canRestart={summary.unfinishedSetup.canRestart}
        asEditor={asEditor} />}
      {showRenewal && <div style={{ marginTop: 24 }}>
        {summary.renewal.journeyMode === 'questionnaire' && <p {...role('supporting')} style={{ marginBottom: 12 }}>
          Answer a few questions to find the right membership for your circumstances before renewing.
        </p>}
        <MembershipRenewalButton href={renewalHref} newTab={content.renewalLinkNewTab}
          restart={restart}
          continuing={summary.renewal.paymentGraceExit === true}
          asEditor={asEditor} tenantStyles={tenantStyles} stylesResolved={stylesResolved}
          breakpoint={breakpoint || viewportBreakpoint} />
      </div>}
      {showJoining && <div style={{ marginTop: 24 }}>
        <MembershipRenewalButton href={joiningHref} joining
          asEditor={asEditor} tenantStyles={tenantStyles} stylesResolved={stylesResolved}
          breakpoint={breakpoint || viewportBreakpoint} />
      </div>}
      {showSetupRecovery && <div style={{ marginTop: 24 }}>
        <a href={asEditor ? undefined : joiningHref} onClick={asEditor ? event => event.preventDefault() : undefined}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8, textDecoration: 'underline' }}
          data-testid="membership-setup-recovery-link">
          Review unfinished checkout <ArrowRight size={18} aria-hidden="true" />
        </a>
      </div>}
      {paymentCard && ready && <MemberDdCancellationNotice request={summary.selfCancellation.request} role={role} />}
      {paymentCard && ready && !result?.isSample && summary.selfCancellation.eligible && !summary.selfCancellation.request
        && <MemberDdCancellationAction asEditor={asEditor} />}
      {paymentCard && ready && summary.renewal.journeyUnavailable && <p role="status" {...role('supporting')} style={{ marginTop: 16 }}>
        We could not load your renewal journey. Please try again or contact the membership team.
      </p>}
    </section>
  );
}

function MembershipDataRender(props) {
  const result = useCanvasMembershipSummary({ asEditor: props.asEditor });
  const { styles, resolved } = useTenantTypographyStylesState();
  // Deterministic authoring-only example: never save a member or eligibility
  // into the Canvas document, and never use sample data on the public path.
  const previewRenewal = props.asEditor && props.type === 'payment-details'
    && safeMembershipLink(props.block.content?.renewalLink);
  const displayResult = previewRenewal ? { status: 'ready', isSample: true, data: {
    membership: { state: 'active', memberSince: '2020-01-01', membershipType: 'Example membership',
      termStartDate: '2029-10-02', termEndDate: '2030-10-01', expiryDate: '2030-10-01' },
    payment: { state: 'paid', method: 'upfront' },
    renewal: { eligible: true },
  } } : result;
  return <MembershipDataView {...props} result={displayResult} tenantStyles={styles} stylesResolved={resolved} />;
}

export function MembershipSummaryRender(props) {
  return <MembershipDataRender {...props} type="membership-summary" />;
}

export function PaymentDetailsRender(props) {
  return <MembershipDataRender {...props} type="payment-details" />;
}

export function MembershipDataInspector({ block, update, breakpoint = 'desktop' }) {
  const c = normalizeCanvasMembershipContent(block.content, block.type);
  const [state, setState] = useState('active');
  const [showRenewalForms, setShowRenewalForms] = useState(false);
  const editableStates = block.type === 'payment-details' ? MEMBERSHIP_PAYMENT_STATES : MEMBERSHIP_DATA_STATES;
  const set = patch => update(b => ({
    ...b, content: normalizeCanvasMembershipContent({ ...normalizeCanvasMembershipContent(b.content, b.type), ...patch }, b.type),
  }));
  const minHeight = resolveResponsiveValue(c.minHeight, breakpoint) || 0;
  const minHeightMode = minHeight > 0 ? 'custom' : 'auto';
  const setMinHeight = value => set({
    minHeight: writeResponsiveValue(c.minHeight, breakpoint, value),
  });
  const field = (label, value, onChange, key) => (
    <div className="space-y-1" key={key || label}>
      <Label className="text-xs">{label}
        <Input className="mt-1" value={value} onChange={event => onChange(event.target.value)}
          data-testid={`membership-input-${key || label.replace(/\s+/g, '-').toLowerCase()}`} />
      </Label>
    </div>
  );
  return <div className="space-y-4" data-testid="membership-data-inspector">
    <p className="text-xs text-slate-500">Published cards use the signed-in member’s data. Editor samples are not saved. Wording does not change membership or payment state.</p>
    <div className="space-y-2">
      <Label className="text-xs">Outer minimum height ({breakpoint})
        <select className="mt-1 w-full rounded border p-2 text-sm" value={minHeightMode}
          onChange={event => setMinHeight(event.target.value === 'auto'
            ? 0
            : (minHeight > 0 ? minHeight : (block.type === 'payment-details' ? 330 : 280)))}
          data-testid="membership-min-height-mode">
          <option value="auto">Auto</option>
          <option value="custom">Custom</option>
        </select>
      </Label>
      <p className="text-xs text-slate-500" data-testid="membership-min-height-help">
        Includes the card’s outer padding and border. Longer content can still grow, so it will not be clipped.
      </p>
      {minHeightMode === 'custom' && <Label className="text-xs">Minimum height (px)
        <Input className="mt-1" type="number" min="1" max="4000" value={minHeight}
          onChange={event => {
            const raw = event.target.value;
            setMinHeight(raw === '' ? 0 : Math.max(1, Math.min(4000, Number(raw) || 1)));
          }}
          data-testid="membership-min-height" />
      </Label>}
      {breakpoint !== 'desktop' && !hasResponsiveOverride(c.minHeight, breakpoint) && (
        <p className="text-xs text-slate-500">Inherited from the larger breakpoint.</p>
      )}
    </div>
    {field('Eyebrow', c.eyebrow, eyebrow => set({ eyebrow }))}
    <div className="space-y-2">
      <Label className="text-xs">State-specific wording
        <select className="mt-1 w-full rounded border p-2 text-sm" value={state} onChange={event => setState(event.target.value)} data-testid="membership-state-wording">
          {editableStates.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
      </Label>
      {['heading', 'supporting', 'status'].map(key => field(
        `${state} ${key}`, c.states[state][key],
        value => set({ states: { ...c.states, [state]: { ...c.states[state], [key]: value } } }), `${state}-${key}`,
      ))}
    </div>
    <details><summary className="cursor-pointer text-sm font-medium">Field and payment-method labels</summary>
      <div className="space-y-2 pt-2">
        {Object.entries(c.fields).map(([key, value]) => field(key, value, next => set({ fields: { ...c.fields, [key]: next } }), `field-${key}`))}
        {MEMBERSHIP_PAYMENT_METHODS.map(key => field(key.replace(/_/g, ' '), c.methods[key], value => set({ methods: { ...c.methods, [key]: value } }), `method-${key}`))}
      </div>
    </details>
    <details><summary className="cursor-pointer text-sm font-medium">Loading and empty-state wording</summary>
      <div className="space-y-2 pt-2">{Object.entries(c.messages).map(([key, value]) => field(key, value, next => set({ messages: { ...c.messages, [key]: next } }), `message-${key}`))}</div>
    </details>
    <div className="space-y-3">
      <p className="text-sm font-medium">Typography</p>
      {MEMBERSHIP_TEXT_ROLES.map(role => <TypographyStyleField key={role} label={roleNames[role]}
        value={c.typography[role]} onChange={value => set({ typography: { ...c.typography, [role]: value } })}
        testId={`membership-typography-${role}`} />)}
    </div>
    {block.type === 'payment-details' && <>
      <LinkField label="Manage payments destination" value={c.manageLink} onChange={manageLink => set({ manageLink })}
        newTab={c.manageLinkNewTab} onNewTabChange={manageLinkNewTab => set({ manageLinkNewTab })}
        testId="membership-manage-link" />
      <p className="text-xs text-slate-500">For payment management only, not membership renewal. This link is not controlled by renewal eligibility and can appear for Direct Debit members. Use Renew subscription destination for renewal, even if you change this link’s text.</p>
      {c.manageLink && !safeMembershipLink(c.manageLink) && <p className="text-xs text-amber-700" role="status">
        Enter a site path beginning with / or an http(s) URL. The link is hidden until the destination is valid.
      </p>}
      {field('Manage payments link text', c.manageLinkText, manageLinkText => set({ manageLinkText }))}
      <LinkField label="Renew subscription destination" value={c.renewalLink}
        onChange={renewalLink => set({ renewalLink })}
        newTab={c.renewalLinkNewTab} onNewTabChange={renewalLinkNewTab => set({ renewalLinkNewTab })}
        testId="membership-renewal-link" />
      <button type="button" className="text-sm underline" onClick={() => setShowRenewalForms(value => !value)}
        data-testid="membership-renewal-form-picker">Choose a renewal form</button>
      {showRenewalForms && <FormPickerField
        value={membershipRenewalFormSlug(c.renewalLink)}
        onChange={slug => set({ renewalLink: `/forms/${encodeURIComponent(slug)}` })}
        testId="membership-renewal-form" />}
       <p className="text-xs text-slate-500">Controlled by the server’s renewal eligibility: shown only to eligible upfront payers within their assigned membership schedule’s renewal period, not members with automatically continuing Direct Debit. Choose an internal page, enter a full URL, or select a form. A configured link previews an eligible upfront example in the editor.</p>
      {c.renewalLink && !safeMembershipLink(c.renewalLink) && <p className="text-xs text-amber-700" role="status">
        Enter a site path beginning with / or an http(s) URL. The renewal button is hidden until the destination is valid.
      </p>}
      <ColorField label="Payment panel background" value={c.panel.background}
        onChange={background => set({ panel: { ...c.panel, background } })} testId="membership-panel-background" />
      <ColorField label="Payment panel border colour" value={c.panel.borderColor}
        onChange={borderColor => set({ panel: { ...c.panel, borderColor } })} testId="membership-panel-border" />
      {field('Payment panel border width', c.panel.borderWidth, borderWidth => set({ panel: { ...c.panel, borderWidth } }))}
      {field('Payment panel corner radius', c.panel.borderRadius, borderRadius => set({ panel: { ...c.panel, borderRadius } }))}
    </>}
  </div>;
}
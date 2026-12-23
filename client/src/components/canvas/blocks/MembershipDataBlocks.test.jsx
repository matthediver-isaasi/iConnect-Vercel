import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createCanvasSummaryHandler } from '../../../../../api/_routes/membership/canvas-summary.js';
import { correctPortalDesign, BLOCK, DESTINATION } from '../../../../../scripts/correct-bnms-portal-renewal-link.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://tenant.test/' });
for (const name of ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'HTMLElement', 'Element', 'Node', 'DocumentFragment', 'CustomEvent', 'MutationObserver', 'NodeFilter', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'FocusEvent']) {
  Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true });
}
globalThis.getComputedStyle = dom.window.getComputedStyle;
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.ResizeObserver = globalThis.ResizeObserver;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
// Inspector typography discovery is unrelated to these presentation tests.
// Keep it local even when cached options trigger a background refresh.
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/TypographyStyle') || url.startsWith('/api/public/typography-styles')) {
    return new Response(JSON.stringify([]), { headers: { 'Content-Type': 'application/json' } });
  }
  throw new Error(`Unexpected presentation-test request: ${url}`);
};
const React = (await import('react')).default;
globalThis.React = React;
const { act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { Simulate } = await import('react-dom/test-utils');
const { renderToStaticMarkup } = await import('react-dom/server');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { MembershipDataView, MembershipDataInspector } = await import('./MembershipDataBlocks.jsx');
const { normalizeCanvasMembershipSummary } = await import('../../../lib/canvasMembershipData.js');
test('unfinished renewal has a continuation action without granting another renewal', () => {
  const data = {
    membership: { state: 'unavailable' }, payment: { state: 'unavailable' },
    renewal: { eligible: false },
    paymentRecovery: { available: true, entryHref: '/FormView?slug=restart-with-bnms' },
  };
  const normalized = normalizeCanvasMembershipSummary(data);
  assert.equal(normalized.renewal.eligible, false);
  assert.equal(normalized.paymentRecovery.available, true);
  const html = renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
    result={{ status: 'ready', data }} />);
  assert.match(html, /Your renewal payment is unfinished/);
  assert.match(html, /Continue your payment/);
  assert.match(html, /href="\/FormView\?slug=restart-with-bnms"/);
  assert.doesNotMatch(html, /cannot confirm your payment arrangement|membership-payment-panel|membership-renewal-cta/);
  for (const entryHref of ['https://foreign.test', '//foreign.test', '/FormView?slug=x&admin=true']) {
    assert.equal(normalizeCanvasMembershipSummary({ ...data,
      paymentRecovery: { available: true, entryHref } }).paymentRecovery.available, false);
  }
  const hidden = renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
    result={{ status: 'ready', data: { ...data, paymentRecovery: { available: false } } }} />);
  assert.doesNotMatch(hidden, /membership-payment-recovery-link/);
});
test('cancelled Direct Debit warning remains visible with recognised active membership', () => {
  for (const type of ['payment-details', 'membership-details']) {
    const html = renderToStaticMarkup(<MembershipDataView type={type} block={{}} result={{
      status: 'ready', data: {
        membership: { state: 'active' },
        payment: { state: 'paused', warning: { code: 'cancelled_after_grace', message: 'untrusted copy' } },
        renewal: { eligible: false },
      },
    }} />);
    assert.match(html, /membership-payment-warning/);
    assert.match(html, /payment grace period has ended/);
    assert.doesNotMatch(html, /untrusted copy|membership-renewal-cta/);
  }
});

test('verified payment-grace expiry uses Continue your membership and the full renewal journey', () => {
  const html = renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
    result={{status:'ready',data:{membership:{state:'expired'},payment:{state:'paused'},
      renewal:{eligible:true,state:'post_grace_renewal',paymentGraceExit:true,
        journeyMode:'questionnaire',entryHref:'/FormView?slug=continuing-with-bnms'}}}} />);
  assert.match(html,/Continue your membership/);
  assert.match(html,/href="\/FormView\?slug=continuing-with-bnms"/);
  assert.doesNotMatch(html,/Restart your membership<\/span>/);
  assert.doesNotMatch(html,/membership-payment-panel/,
    'the exited arrangement\'s payment facts are not shown beside the restart action');
});
test('confirmed-cancelled Direct Debit shows Restart your membership beside the cancellation warning', () => {
  const data = normalizeCanvasMembershipSummary({membership:{state:'active'},
    payment:{state:'paused',warning:{code:'cancelled',message:'Your Direct Debit arrangement has been cancelled. Further payments cannot be collected through it.'}},
    renewal:{eligible:true,state:'post_grace_renewal',cancelledDirectDebit:true,
      journeyMode:'questionnaire',entryHref:'/FormView?slug=restart-with-bnms'}});
  assert.equal(data.renewal.cancelledDirectDebit,true);
  const html = renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
    result={{status:'ready',data:{membership:{state:'active'},
      payment:{state:'paused',warning:{code:'cancelled',message:'Your Direct Debit arrangement has been cancelled. Further payments cannot be collected through it.'}},
      renewal:{eligible:true,state:'post_grace_renewal',cancelledDirectDebit:true,
        journeyMode:'questionnaire',entryHref:'/FormView?slug=restart-with-bnms'}}}} />);
  assert.match(html,/Direct Debit arrangement has been cancelled/);
  assert.match(html,/Restart your membership<\/span>/);
  assert.match(html,/href="\/FormView\?slug=restart-with-bnms"/);
  assert.doesNotMatch(html,/grace period has ended/);
  assert.doesNotMatch(html,/membership-payment-panel|Direct Debit status|Collection structure|Amount not available/,
    'the cancelled arrangement\'s payment facts are not shown');
});
test('payment facts stay visible for other paused or restart scenarios', () => {
  const payment={state:'paused',method:'direct_debit',mandateStatus:'cancelled'};
  for (const renewal of [{eligible:true,state:'post_grace_renewal',journeyMode:'questionnaire',entryHref:'/FormView?slug=restart-with-bnms'},
    {eligible:false,state:'post_grace_renewal',cancelledDirectDebit:true}, {eligible:true,state:'renewal',entryHref:'/FormView?slug=renew'}]) {
    const html = renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
      result={{status:'ready',data:{membership:{state:'active'},payment,renewal}}} />);
    assert.match(html,/membership-payment-panel/, JSON.stringify(renewal));
  }
});
test('confirmed-cancelled monthly card plan shows Restart your membership with the immediate restart notice', () => {
  const renewal={eligible:true,state:'post_grace_renewal',cancelledCardPlan:true,
    journeyMode:'questionnaire',entryHref:'/FormView?slug=restart-with-bnms'};
  const data = normalizeCanvasMembershipSummary({membership:{state:'active'},payment:{state:'paused'},renewal});
  assert.equal(data.renewal.cancelledCardPlan,true);
  assert.equal(data.renewal.cancelledDirectDebit,undefined);
  const html = renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
    result={{status:'ready',data:{membership:{state:'active'},payment:{state:'paused'},renewal}}} />);
  assert.match(html,/Restart your membership<\/span>/);
  assert.match(html,/href="\/FormView\?slug=restart-with-bnms"/);
  assert.match(html,/Your new membership starts on successful payment/);
  assert.doesNotMatch(html,/grace period has ended/);
  const warned = renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
    result={{status:'ready',data:{membership:{state:'active'},
      payment:{state:'paused',warning:{code:'card_plan_cancelled',message:'untrusted copy'}},renewal}}} />);
  assert.match(warned,/membership-payment-warning/);
  assert.match(warned,/monthly card payment plan has been cancelled/);
  assert.match(warned,/Restart your membership<\/span>/);
  assert.doesNotMatch(html+warned,/membership-payment-panel/);
  assert.doesNotMatch(warned,/Direct Debit|untrusted copy/);
  const ignored = normalizeCanvasMembershipSummary({membership:{state:'active'},payment:{state:'paused'},
    renewal:{...renewal,state:'renewal'}});
  assert.equal(ignored.renewal.cancelledCardPlan,undefined,'only a restart carries the card-plan flag');
});
test('first membership action keeps the empty payment card visible and uses only the joining route', () => {
  const result = {status:'ready',data:{membership:{state:'none'},payment:{state:'none'},
    joining:{eligible:true,entryHref:'/FormView?slug=getting-started-with-bnms'}}};
  const html=renderToStaticMarkup(<MembershipDataView type="payment-details"
    block={{content:{renewalLink:'/FormView?slug=renewing-with-bnms'}}} result={result} />);
  assert.match(html,/Become a member/);
  assert.match(html,/href="\/FormView\?slug=getting-started-with-bnms"/);
  assert.doesNotMatch(html,/<section[^>]*hidden|membership-renewal-cta|No payment arrangement|renewing-with-bnms/);
  for(const state of ['pending','paid','unavailable','bank_setup_pending']) {
    const blocked=renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
      result={{...result,data:{...result.data,payment:{state}}}} />);
    assert.doesNotMatch(blocked,/membership-joining-cta/);
  }
  const unknown=renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
    result={{...result,status:'loading'}} />);
  assert.doesNotMatch(unknown,/membership-joining-cta/);
});
test('unfinished checkout exposes a recovery route rather than an empty card or Join',()=>{
 for(const needsReview of [false,true]){
  const html=renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
   result={{status:'ready',data:{membership:{state:'none'},payment:{state:'none'},joining:{
    eligible:false,recovery:true,needsReview,entryHref:'/FormView?slug=continuing-with-bnms'}}}} />);
  assert.match(html,/Membership checkout unfinished/);
  assert.match(html,/membership-setup-recovery-link/);
  assert.match(html,/href="\/FormView\?slug=continuing-with-bnms"/);
  assert.doesNotMatch(html,/There is no payment arrangement to display|membership-joining-cta/);
  if(needsReview)assert.match(html,/Contact the membership team/);
 }
});
test('questionnaire routes override canvas links without authorising an ineligible renewal', () => {
  for (const state of [undefined, 'post_grace_renewal']) {
    const html = renderToStaticMarkup(<MembershipDataView type="payment-details"
      block={{content:{renewalLink:'/FormView?slug=old-schedule'}}}
      result={{status:'ready',data:{membership:{state:'expired'},payment:{state:'paid',method:'upfront'},
        renewal:{eligible:true,state,journeyMode:'questionnaire',entryHref:'/FormView?slug=renewing-with-bnms'}}}} />);
    assert.match(html,/href="\/FormView\?slug=renewing-with-bnms"/);
    assert.doesNotMatch(html,/href="\/FormView\?slug=old-schedule"/);
    assert.match(html,/Answer a few questions/);
  }
  const html = renderToStaticMarkup(<MembershipDataView type="payment-details" block={{}}
    result={{status:'ready',data:{membership:{state:'active'},payment:{state:'pending'},
      renewal:{eligible:false,journeyMode:'questionnaire',entryHref:'/FormView?slug=renewing-with-bnms'}}}} />);
  assert.doesNotMatch(html,/membership-renewal-cta/);
});
const { TenantBrandingProvider } = await import('../../../contexts/TenantBrandingContext.jsx');
const { publicClient } = await import('../../../api/publicClient');
const {
  getCanvasMembershipDefaults, MEMBERSHIP_DATA_STATES, MEMBERSHIP_PAYMENT_STATES, MEMBERSHIP_TEXT_ROLES,
} = await import('../../../lib/canvasMembershipData.js');

const live = {
  membership: { state: 'active', memberSince: '2017-01-01', membershipType: 'Professional' },
  payment: {
    state: 'active', method: 'monthly_direct_debit', nextPayment: '2029-10-01',
    amount: 21.5, currency: 'GBP', collectionStatus: 'planned',
    plannedPayment: { date: '2029-10-01', amount: 21.5, currency: 'GBP' }, mandateStatus: 'active',
  },
};

test('grace uses member-friendly copy without internal policy diagnostics', () => {
  const data = {
    membership: { state: 'expired', membershipYear: '2025/2026', expiryDate: '2026-09-23',
      grace: { inGrace: true, graceEndDate: '2026-12-22', policySource: 'display_only_renewal_boundary' } },
    payment: { state: 'paid', method: 'upfront' }, renewal: { eligible: true },
  };
  for (const type of ['membership-summary', 'payment-details']) {
    const html = render({ type, result: { status: 'ready', data } });
    assert.match(html, /Your membership is in its grace period until/);
    assert.match(html, /23 September 2026/);
    assert.match(html, /22 December 2026/);
    assert.match(html, /Renew now to keep your membership beyond the grace period/);
    assert.match(html, /Your previous payment does not cover the renewal/);
    assert.doesNotMatch(html, /DISPLAY ONLY|renewal boundary|historical policy|recorded prior term|Recorded paid term|Renewal payment is separate/);
    assert.match(html, /Previous membership ended/);
    const doc = new JSDOM(html).window.document;
    const warning = doc.querySelector('[data-testid="membership-grace-notice"] svg');
    assert.equal(warning.getAttribute('aria-hidden'), 'true');
    assert.equal(warning.style.color, 'rgb(161, 107, 19)');
    assert.doesNotMatch(doc.body.textContent, /Your current membership has been paid in full/);
  }
});

test('upfront stock payment headings deduplicate without rewriting saved custom text', () => {
  const data = { membership: { state: 'active' }, payment: { state: 'paid', method: 'upfront' } };
  for (const breakpoint of ['desktop', 'mobile']) {
    for (const asEditor of [false, true]) {
      const doc = new JSDOM(render({ type: 'payment-details', breakpoint, asEditor,
        result: { status: 'ready', data } })).window.document;
      assert.equal(doc.querySelector('[data-membership-role="eyebrow"]'), null);
      assert.equal(doc.querySelector('h2').textContent, 'Your subscription');
      assert.equal(doc.querySelector('section').getAttribute('aria-labelledby'), doc.querySelector('h2').id);
    }
  }
  for (const content of [
    { eyebrow: 'YOUR PAYMENTS' },
    { states: { paid: { heading: 'Your annual payment', supporting: 'Our membership team can help.' } } },
  ]) {
    const doc = new JSDOM(render({ type: 'payment-details', block: { id: 'custom-upfront', content },
      result: { status: 'ready', data } })).window.document;
    assert.ok(doc.querySelector('[data-membership-role="eyebrow"]'));
    assert.ok(doc.body.textContent.includes(content.eyebrow || 'Your annual payment'));
  }
  assert.match(render({ type: 'payment-details' }), /data-membership-role="eyebrow"/);
  for (const method of ['monthly_card', 'monthly_direct_debit']) {
    const html = render({ type: 'payment-details', result: { status: 'ready', data: {
      ...live, payment: { ...live.payment, method },
    } } });
    assert.match(html, /data-membership-role="eyebrow"/);
    assert.match(html, /Next payment amount/);
    assert.match(html, /£21.50/);
    assert.match(html, /1 October 2029/);
  }
});

test('both cards display retained term dates and grace labels, never dates inferred from join or renewal', () => {
  for (const type of ['membership-summary', 'payment-details']) {
    for (const grace of [undefined, { inGrace: true, graceEndDate: '2027-12-22' }]) {
      const data = { membership: { state: 'active', termStartDate: '2026-09-24', termEndDate: '2027-09-23',
        expiryDate: '2027-09-22', renewalDate: '2027-09-24', grace },
      payment: { state: 'paid', method: 'upfront' } };
      const html = render({ type, result: { status: 'ready', data } });
      assert.match(html, /Membership valid from/);
      assert.match(html, /24 September 2026/);
      assert.match(html, /23 September 2027/);
      assert.doesNotMatch(html, /22 September 2027|24 September 2027/);
      assert.ok(html.includes(grace ? 'Previous membership ended' : 'Membership valid until'));
    }
    const html = render({ type, result: { status: 'ready', data: {
      membership: { state: 'active', renewalDate: '2027-09-24' }, payment: { state: 'paid', method: 'upfront' },
    } } });
    assert.doesNotMatch(html, /Membership valid from|Membership valid until|24 September 2027/);
  }
});

test('renewal price is independent from historical payment and grace preserves custom wording and labels', () => {
  const data = {
    membership: { state: 'expired', termStartDate: '2025-09-24', termEndDate: '2026-09-23',
      grace: { inGrace: true, graceEndDate: '2026-12-22' } },
    payment: { state: 'paid', method: 'upfront', amount: 117, currency: 'GBP',
      confirmedPayment: { date: '2025-09-24', amount: 117, currency: 'GBP', historical: true } },
    renewal: { eligible: true, price: { verified: true, amount: 163.75, currency: 'GBP' } },
  };
  const block = { id: 'priced-renewal', content: {
    renewalLink: '/forms/renew', fields: { termStartDate: 'Your term began', renewalAmount: 'Your renewal fee',
      previousMembershipEnded: 'Your previous term ended' },
    states: { paid: { supporting: 'Contact our membership team for help.' } },
  } };
  for (const breakpoint of ['desktop', 'mobile']) {
    const html = render({ type: 'payment-details', block, breakpoint, result: { status: 'ready', data } });
    for (const text of ['Your term began', 'Your renewal fee', 'Your previous term ended',
      '£163.75', 'Contact our membership team for help.', 'Renew your subscription']) assert.ok(html.includes(text), text);
    assert.doesNotMatch(html, /£117/);
  }
  for (const price of [undefined, { verified: false, amount: 163.75, currency: 'GBP' }]) {
    const html = render({ type: 'payment-details', block, result: {
      status: 'ready', data: { ...data, renewal: { eligible: true, price } },
    } });
    assert.doesNotMatch(html, /membership-renewal-price|Your renewal fee|£163|£117/);
    assert.match(html, /Renew your subscription/);
  }
  for (const priceState of ['loading', 'unavailable']) {
    const doc = new JSDOM(render({ type: 'payment-details', block, result: {
      status: 'ready', data: { ...data, renewal: { eligible: true, priceState } },
    } })).window.document;
    const notice = doc.querySelector('[data-testid="membership-renewal-price-status"]');
    assert.equal(notice.getAttribute('role'), 'status');
    assert.ok(notice.textContent.includes(priceState === 'loading' ? 'Checking your renewal price' : 'Check the renewal form'));
    assert.ok(doc.querySelector('[data-testid="membership-renewal-cta"]'));
    assert.doesNotMatch(doc.body.textContent, /£117|£163/);
  }
});
function render(overrides = {}) {
  return renderToStaticMarkup(<MembershipDataView
    block={{ id: 'membership-test', content: {} }}
    result={{ status: 'ready', data: live }}
    {...overrides}
  />);
}

test('rolling DD hides end labels and expiry fallback only in Payment Details', () => {
  for (const fallback of [false, true]) {
    for (const state of ['active', 'bank_setup_pending', 'paused', 'current_direct_debit']) {
      const data = { ...live, membership: { ...live.membership, termStartDate: '2026-09-24',
        ...(fallback ? {} : { termEndDate: '2027-09-23' }), expiryDate: '2027-09-23' },
      payment: { ...live.payment, state, hideTermEndDate: true } };
      for (const breakpoint of ['desktop', 'mobile']) {
        const html = render({ type: 'payment-details', breakpoint, result: { status: 'ready', data } });
        assert.doesNotMatch(html, /Membership valid until|23 September 2027/);
        assert.match(html, /Membership valid from|24 September 2026/);
        assert.match(render({ result: { status: 'ready', data } }), /Membership valid until/);
        for (const method of ['upfront', 'card', 'monthly_card', 'monthly_direct_debit']) {
          const unchanged = { ...data, payment: { ...data.payment, method, hideTermEndDate: false } };
          assert.match(render({ type: 'payment-details', result: { status: 'ready', data: unchanged } }),
            /23 September 2027/);
        }
      }
    }
  }
});

test('post-grace Canvas restart CTA uses server state, strict eligibility and existing renewal destination', () => {
  const block = { id: 'restart', content: { renewalLink: '/forms/renew?source=portal' } };
  for (const eligible of [true, false, undefined, 'true']) {
    const html = render({ type: 'payment-details', block, result: { status: 'ready', data: {
      membership: { state: 'expired', termEndDate: '2026-09-25' },
      payment: { state: 'unavailable' },
      renewal: { state: 'post_grace_renewal', eligible, commencementBasis: 'confirmed_payment', provisional: true },
    } } });
    const doc = new JSDOM(html).window.document;
    const cta = doc.querySelector('[data-testid="membership-renewal-cta"]');
    assert.equal(!!cta, eligible === true);
    if (cta) {
      assert.equal(cta.textContent, 'Restart your membership');
      assert.equal(cta.getAttribute('href'), '/forms/renew?source=portal');
      assert.match(html, /Membership starts on successful payment/);
      assert.match(html, /dates shown before payment are estimates/);
    } else assert.match(html, /restart is not currently available/);
    assert.doesNotMatch(html, /Renew your subscription/);
  }
  const ordinary = render({ type: 'payment-details', block, result: { status: 'ready', data: {
    ...live, renewal: { state: 'eligible_renewal', eligible: true },
  } } });
  assert.match(ordinary, /Renew your subscription/);
  assert.doesNotMatch(ordinary, /Restart your membership|membership-restart-notice/);
});

test('date facts share intrinsic label/value tracks across wrapped labels and responsive columns', () => {
  for (const type of ['membership-summary', 'payment-details']) {
    for (const breakpoint of [undefined, 'desktop', 'mobile']) {
      const doc = new JSDOM(render({ type, breakpoint,
        block: { id: 'wrapped-dates', content: { fields: {
          previousMembershipEnded: 'The previous membership term ended on this date',
        } } },
        result: { status: 'ready', data: {
          membership: { state: 'expired', termStartDate: '2025-08-26', termEndDate: '2026-08-25',
            grace: { inGrace: true, graceEndDate: '2026-11-24' } },
          payment: { state: 'paid', method: 'upfront' },
        } },
      })).window.document;
      const fields = [...doc.querySelectorAll('.membership-fields > div')];
      const dates = fields.filter(field => /26 August 2025|25 August 2026/.test(field.textContent));
      assert.equal(dates.length, 2);
      for (const field of dates) {
        assert.equal(field.firstElementChild.tagName, 'DT');
        assert.equal(field.lastElementChild.tagName, 'DD');
      }
      const css = doc.querySelector('style').textContent;
      assert.match(css, /\.membership-fields > div\{[^}]*grid-template-rows:subgrid;grid-row:span 2;row-gap:0/);
      assert.match(css, /@container \(max-width:650px\)[^]*repeat\(2,minmax\(0,1fr\)\)/);
      assert.match(css, /@container \(max-width:380px\)[^]*grid-template-columns:minmax\(0,1fr\)/);
      assert.doesNotMatch(css, /white-space:nowrap|height:\d+px/);
    }
  }
});

test('saved upfront defaults render as an available card option, not a historical network claim', () => {
  const data = { membership: { state: 'active' }, payment: { state: 'paid', method: 'upfront' } };
  for (const asEditor of [false, true]) {
    const doc = new JSDOM(render({ type: 'payment-details', asEditor,
      block: { id: 'saved-stock', content: { states: { paid: { heading: 'Payment details' } },
        methods: { upfront: 'Upfront' }, fields: { method: 'Payment method' } } },
      result: { status: 'ready', data },
    })).window.document;
    assert.equal(doc.querySelector('h2').textContent, 'Your subscription');
    const method = [...doc.querySelectorAll('dl')].find(dl => dl.textContent.includes('Credit/debit card'));
    assert.equal(method.querySelector('dt').textContent, 'You can pay by');
    assert.equal(method.querySelector('svg').getAttribute('aria-hidden'), 'true');
    assert.ok(method.querySelector('.lucide-credit-card'));
    assert.doesNotMatch(doc.body.textContent, /Upfront|Visa|Mastercard|Amex|paid using|last paid by/i);
  }
  const custom = render({ type: 'payment-details',
    block: { id: 'custom-payment', content: {
      states: { paid: { heading: 'Your annual plan' } },
      fields: { method: 'Choose your payment option' }, methods: { upfront: 'Card at checkout' },
    } }, result: { status: 'ready', data },
  });
  for (const text of ['Your annual plan', 'Choose your payment option', 'Card at checkout']) assert.ok(custom.includes(text));
  for (const method of ['monthly_direct_debit', 'monthly_card']) {
    const doc = new JSDOM(render({ type: 'payment-details',
      result: { status: 'ready', data: { ...live, payment: { ...live.payment, method } } },
    })).window.document;
    assert.match(doc.body.textContent, /Payment method/);
    assert.match(doc.body.textContent, method === 'monthly_card' ? /Monthly card/ : /Monthly Direct Debit/);
    assert.equal(doc.querySelector('.lucide-credit-card'), null);
    assert.doesNotMatch(doc.body.textContent, /You can pay by|Credit\/debit card/);
  }
});

test('renewal uses tenant Primary design, label typography, hover and safe editor navigation', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const originalGetBranding = publicClient.getTenantBranding;
  const primary = {
    background: { type: 'solid', solidColor: '#163d58' },
    hover: { type: 'solid', solidColor: '#315c71' },
    textColor: '#f7ead6', hoverTextColor: '#f9d397',
    border: { width: 3, style: 'dashed', color: '#589aa1' }, radius: 13,
    size: { paddingX: 29, paddingY: 12 }, labelSize: 19,
    labelTypographyStyleId: 'primary-label',
  };
  const data = { membership: { state: 'active' }, payment: { state: 'paid', method: 'upfront' },
    renewal: { eligible: true } };
  try {
    // Exercise both current and legacy branding shapes through the real context.
    for (const branding of [{ buttonStyles: { primary } }, { brandingConfig: { button_styles: { primary } } }]) {
      publicClient.getTenantBranding = async () => ({ success: true, branding });
      await act(async () => root.render(<TenantBrandingProvider key={JSON.stringify(branding)}>
        <MembershipDataView type="payment-details" asEditor
          tenantStyles={[{ id: 'primary-label', font_family: 'Georgia', font_size: 27, color: '#a11234' }]}
          block={{ id: 'tenant-renewal', content: {
            renewalLink: 'https://renew.example.org/form?source=portal', renewalLinkNewTab: true,
            typography: { link: 'wrong-link-style' },
          } }}
          result={{ status: 'ready', data }} />
      </TenantBrandingProvider>));
      const cta = container.querySelector('[data-testid="membership-renewal-cta"]');
      assert.equal(cta.getAttribute('href'), 'https://renew.example.org/form?source=portal');
      assert.equal(cta.target, '_blank');
      assert.equal(cta.rel, 'noopener noreferrer');
      assert.equal(cta.style.backgroundColor, 'rgb(22, 61, 88)');
      assert.equal(cta.style.border, '3px dashed rgb(88, 154, 161)');
      assert.equal(cta.style.borderRadius, '13px');
      assert.equal(cta.style.paddingLeft, '29px');
      assert.equal(cta.style.paddingTop, '12px');
      const label = cta.querySelector('span');
      assert.equal(label.style.fontFamily, 'Georgia');
      assert.equal(label.style.fontSize, '19px');
      assert.equal(label.style.color, 'rgb(247, 234, 214)');
      assert.equal(cta.querySelector('svg'), null);
      await act(async () => Simulate.mouseEnter(cta));
      assert.equal(cta.style.backgroundColor, 'rgb(49, 92, 113)');
      assert.equal(cta.querySelector('span').style.color, 'rgb(249, 211, 151)');
      await act(async () => Simulate.mouseLeave(cta));
      assert.equal(cta.style.backgroundColor, 'rgb(22, 61, 88)');
      const event = new window.MouseEvent('click', { bubbles: true, cancelable: true });
      cta.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
    }
  } finally {
    await act(async () => root.unmount());
    publicClient.getTenantBranding = originalGetBranding;
    container.remove();
  }
  const fallback = new JSDOM(render({ type: 'payment-details',
    block: { id: 'fallback-renewal', content: { renewalLink: '/forms/renew' } },
    result: { status: 'ready', data },
  })).window.document.querySelector('[data-testid="membership-renewal-cta"]');
  assert.ok(fallback.classList.contains('bg-primary'));
  assert.ok(fallback.classList.contains('text-primary-foreground'));
  assert.equal(fallback.getAttribute('target'), null);
  assert.equal(fallback.getAttribute('rel'), null);
});

test('completed bank setup shows separate expected price and suppresses saved repeat-setup links', () => {
  const data = { membership: { state: 'pending' }, renewal: { eligible: true },
    payment: { state: 'bank_setup_pending', method: 'monthly_direct_debit',
      expectedMonthlyPrice: { amount: 13, currency: 'GBP', variable: true } } };
  const block = { id: 'saved-pending', content: {
    manageLink: '/forms/join', manageLinkText: 'Renew subscription', renewalLink: '/forms/renew',
    fields: { amount: 'Custom scheduled charge', expectedMonthlyAmount: 'Expected monthly fee' },
  } };
  for (const breakpoint of ['desktop', 'mobile']) {
    for (const asEditor of [false, true]) {
      const html = render({ type: 'payment-details', block, breakpoint, asEditor,
        result: { status: 'ready', data, isSample: asEditor } });
      const text = new JSDOM(html).window.document.body.textContent;
      assert.match(text, /Your subscription/);
      assert.match(text, /Expected monthly fee/);
      assert.match(text, /£13.00 per month/);
      assert.match(text, /Based on the price when you joined. This amount may change/);
      assert.match(text, /You’ve completed your Direct Debit setup/);
      assert.match(text, /You don’t need to do anything/);
      assert.doesNotMatch(text, /Custom scheduled charge|Renew subscription|Renew your subscription|mandate|snapshot|reconciliation|administrator|paid in full/i);
      assert.doesNotMatch(html, /<a /);
    }
  }
  const missing = render({ type: 'payment-details', result: { status: 'ready',
    data: { ...data, payment: { ...data.payment, expectedMonthlyPrice: null } } } });
  assert.match(missing, /Amount not available/);
  assert.doesNotMatch(missing, /£13|Based on the price/);
});

test('scoped completed no-plan signup flows from the real membership API into the payment card', async () => {
  const tenantId = 'tenant-integration';
  const memberId = 'member-integration';
  const owner = { id: memberId, tenant_id: tenantId, organization_id: null, role_id: 'role-integration' };
  const rows = {
    member: [owner],
    member_membership_history: [{
      id: 'term-integration', tenant_id: tenantId, member_id: memberId,
      term_key: '2026-term', term_start_date: '2026-09-30',
      membership_renewal_date: '2027-09-30', term_end_date: '2027-09-29',
      tier_label: 'Professional', membership_year: '2026/2027',
      status: 'pending_payment_setup', payment_status: 'unpaid',
      payment_method: 'direct_debit', billing_period: 'monthly_direct_debit',
      billing_agreement_id: 'agreement-integration',
    }],
    membership_billing_agreements: [{
      id: 'agreement-integration', tenant_id: tenantId, member_id: memberId, organization_id: null,
      provider: 'gocardless', environment: 'live', status: 'mandate_pending',
      term_key: '2026-term', term_start_date: '2026-09-30',
      gocardless_billing_request_id: 'BRQ-integration', gocardless_mandate_id: 'MD-integration',
      metadata: { dd: {
        monthly_amount_minor: 1300, monthly_amount: 13, currency: 'GBP',
        collection_policy: { version: 1, end_policy: 'continue', pricing_policy: 'dynamic' },
      } },
    }],
    gocardless_mandates: [{
      tenant_id: tenantId, gocardless_mandate_id: 'MD-integration',
      environment: 'live', status: 'created',
    }],
    payment_webhook_events: [{
      tenant_id: tenantId, provider: 'gocardless', resource_type: 'billing_requests',
      action: 'fulfilled', resource_id: 'BRQ-integration', processing_status: 'processed',
      processing_error: null, event_id: 'EV-integration',
      payload: { id: 'EV-integration', resource_type: 'billing_requests', action: 'fulfilled',
        links: { billing_request: 'BRQ-integration', mandate_request_mandate: 'MD-integration' } },
    }],
  };
  const calls = [];
  const db = {
    from(table) {
      const call = { table, filters: [], offset: 0, end: Infinity };
      calls.push(call);
      const resolve = () => {
        let data = (rows[table] || []).filter(row => call.filters.every(([key, value]) => row[key] === value));
        data = data.slice(call.offset, call.end + 1);
        if (call.columns && call.columns !== '*') data = data.map(row => Object.fromEntries(
          call.columns.split(',').map(column => column.trim()).map(column => [column, row[column]]),
        ));
        return { data, error: null };
      };
      const query = {
        select(columns) { call.columns = columns; return query; },
        eq(key, value) { call.filters.push([key, value]); return query; },
        is(key, value) { call.filters.push([key, value]); return query; },
        order() { return query; },
        limit(count) { call.end = count - 1; return query; },
        range(start, end) { call.offset = start; call.end = end; return query; },
        maybeSingle() { const result = resolve(); return Promise.resolve({ ...result, data: result.data[0] || null }); },
        then(fulfill, reject) { return Promise.resolve(resolve()).then(fulfill, reject); },
      };
      return query;
    },
  };
  const handler = createCanvasSummaryHandler({
    db, now: () => new Date('2026-09-30T12:00:00Z'),
    getSessionMember: async () => owner,
    getTenantContext: async () => ({ tenantId }),
    hasAdminAccess: async () => true,
  });
  const res = {
    statusCode: 200, setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(data) { this.payload = data; return data; },
  };
  await handler({ method: 'GET', query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.payment.state, 'bank_setup_pending');
  assert.deepEqual(res.payload.payment.expectedMonthlyPrice, { amount: 13, currency: 'GBP', variable: true });
  assert.equal(res.payload.payment.amount, null);
  assert.equal(res.payload.payment.nextPayment, null);
  assert.deepEqual(res.payload.renewal, { eligible: false });
  assert.ok(calls.every(call => call.filters.some(([column, value]) => column === 'tenant_id' && value === tenantId)));
  assert.ok(!calls.some(call => call.table === 'gocardless_payments'));
  const html = render({
    type: 'payment-details',
    block: { id: 'saved-integration', content: {
      manageLink: '/forms/join', manageLinkText: 'Renew subscription', renewalLink: '/forms/renew',
    } },
    result: { status: 'ready', data: res.payload },
  });
  const text = new JSDOM(html).window.document.body.textContent;
  assert.match(text, /Expected monthly amount/);
  assert.match(text, /£13.00 per month/);
  assert.match(text, /Based on the price when you joined. This amount may change/);
  assert.match(text, /You’ve completed your Direct Debit setup/);
  assert.match(text, /You don’t need to do anything/);
  assert.doesNotMatch(text, /Next payment amount|Planned payment date|Confirmed payment date|paid in full|Renew subscription/i);
  assert.doesNotMatch(html, /<a /);
});

test('renewal CTA requires authoritative true eligibility and a safe independent destination', () => {
  const data = { ...live, payment: { state: 'paid', method: 'upfront' }, renewal: { eligible: true } };
  for (const renewalLink of ['/members/renew?source=portal', 'https://example.org/renew', '/forms/renew-membership']) {
    const block = { id: 'renewal', content: { renewalLink, renewalLinkNewTab: true, manageLink: '/payments' } };
    const html = render({ type: 'payment-details', block, result: { status: 'ready', data } });
    assert.match(html, /Renew your subscription/);
    assert.match(html, /Manage payments/);
    assert.ok(html.includes(`href="${renewalLink}"`));
    assert.match(html, /noopener noreferrer/);
    for (const eligible of [false, undefined, 'true', 1]) {
      assert.doesNotMatch(render({ type: 'payment-details', block,
        result: { status: 'ready', data: { ...data, renewal: { eligible } } } }), /Renew your subscription/);
    }
    for (const status of ['loading', 'guest', 'denied', 'error']) {
      assert.doesNotMatch(render({ type: 'payment-details', block, result: { status, data } }), /Renew your subscription/);
    }
    assert.doesNotMatch(render({ block, result: { status: 'ready', data } }), /Renew your subscription/);
  }
  for (const renewalLink of ['', 'javascript:alert(1)', '//evil.test', 'https://user:pass@example.org']) {
    assert.doesNotMatch(render({ type: 'payment-details', block: { id: 'renewal', content: { renewalLink } },
      result: { status: 'ready', data } }), /Renew your subscription/);
  }
});

test('verified BNMS generic renewal misconfiguration and targeted correction respect server eligibility', () => {
  const original = { id: BLOCK, type: 'payment-details', content: {
    manageLink: DESTINATION, manageLinkText: 'Renew subscription', manageLinkNewTab: false,
    renewalLink: '', renewalLinkNewTab: false,
  } };
  const corrected = correctPortalDesign({ children: [original] }).design.children[0];
  const dd = { ...live, renewal: { eligible: false } };
  assert.match(render({ type: 'payment-details', block: original,
    result: { status: 'ready', data: dd } }), /Renew subscription/);
  for (const [payment, eligible, expected] of [
    [live.payment, false, false],
    [{ state: 'paid', method: 'upfront' }, true, true],
    [{ state: 'paid', method: 'upfront' }, false, false],
    [{ state: 'bank_setup_pending', method: 'monthly_direct_debit' }, true, false],
  ]) {
    const doc = new JSDOM(render({ type: 'payment-details', block: corrected,
      result: { status: 'ready', data: { ...live, payment, renewal: { eligible } } } })).window.document;
    assert.equal(!!doc.querySelector('a'), expected);
    if (expected) assert.equal(doc.querySelector('a').getAttribute('href'), DESTINATION);
  }
  const management = { ...corrected, content: {
    ...corrected.content, manageLink: '/payments/manage', manageLinkText: 'Update bank details',
  } };
  const html = render({ type: 'payment-details', block: management, result: { status: 'ready', data: dd } });
  assert.match(html, /Update bank details/);
  assert.match(html, /href="\/payments\/manage"/);
  assert.doesNotMatch(html, /membership-renewal-cta/);
});

test('after-expiry grace renewal remains visible even when payment lifecycle is unavailable', () => {
  for (const membershipState of ['expired', 'unavailable']) {
    for (const paymentState of ['expired', 'unavailable', 'none']) {
      const html = render({ type: 'payment-details',
        block: { id: 'renewal-grace', content: { renewalLink: '/forms/renew-membership' } },
        result: { status: 'ready', data: {
          membership: { state: membershipState, expiryDate: '2026-09-20' },
          payment: { state: paymentState, method: 'unavailable' },
          renewal: { eligible: true },
        } },
      });
      assert.match(html, /Renew your subscription/);
      const fragment = document.createElement('div');
      fragment.innerHTML = html;
      const section = fragment.querySelector('section');
      assert.equal(section.hidden, false);
      assert.notEqual(section.dataset.paymentDetailsVisibility, 'hidden');
    }
  }
});

test('attested upfront membership shows known expiry and no invented payment or renewal', () => {
  const data = {
    membership: { state: 'active', membershipType: 'Full Membership UK',
      expiryDate: '2026-10-16', memberSince: null, renewalDate: null },
    payment: { state: 'paid', method: 'upfront', amount: null, nextPayment: null },
  };
  for (const type of ['membership-summary', 'payment-details']) {
    const html = render({ type, result: { status: 'ready', data } });
    assert.match(html, /Membership valid until/);
    assert.match(html, /16 October 2026/);
    assert.doesNotMatch(html, /Payment details unavailable|Renewal date|17 October|Next payment amount|£/);
    if (type === 'payment-details') {
      assert.match(html, /Credit\/debit card/);
      assert.match(html, /Your current membership has been paid in full/);
    }
  }
});

test('current dynamic DD shows projected amount, planned date and structure without claiming settlement', () => {
  const data = {
    membership: { state: 'active', memberSince: null },
    payment: { state: 'current_direct_debit', method: 'monthly_direct_debit',
      amount: 13, currency: 'GBP', mandateStatus: 'active', collectionBasis: 'projected',
      collectionStatus: 'planned', nextPayment: '2026-10-01',
      nextCollection: { date: '2026-10-01', amount: 13, currency: 'GBP', status: 'planned' },
      collectionNotice: 'Projected collection amount — not yet bank scheduled',
      collectionStructure: '2026-2027 Full member with NMC',
      structureNotice: 'Structure effective on planned collection date',
    },
  };
  const html = render({ type: 'payment-details', result: { status: 'ready', data } });
  assert.match(html, /Projected next payment amount/);
  assert.match(html, /£13.00/);
  assert.match(html, /Planned payment date/);
  assert.match(html, /1 October 2026/);
  assert.match(html, /2026-2027 Full member with NMC/);
   assert.doesNotMatch(html, /Your membership is current|not yet bank scheduled|Structure effective on planned collection date/);
  assert.doesNotMatch(html, /awaiting confirmation|paid in full|Confirmed payment date/);
  const held = render({ type: 'payment-details', result: { status: 'ready', data: {
    ...data, payment: { ...data.payment, state: 'paused', collectionBasis: 'held',
      collectionNotice: 'Configured amount — collection held', nextCollection: null,
      nextPayment: null, collectionStatus: 'unscheduled' },
  } } });
  assert.match(held, /Configured amount/);
  assert.match(held, /collection held/);
  assert.doesNotMatch(held, /1 October 2026|Your membership is current/);
});

test('summary semantic labels, values, responsive grid and sample boundary', () => {
  const html = render();
  assert.match(html, /Your membership/);
  assert.match(html, /<dl[^]*<dt[^]*Member since/);
  assert.match(html, /2017/);
  assert.match(html, /Next payment amount/);
  assert.match(html, /£21.50/);
  assert.match(html, /Monthly Direct Debit/);
  assert.match(html, /Planned payment date/);
  assert.match(html, /1 October 2029/);
  assert.match(html, /@container \(max-width:380px\)/);
  assert.doesNotMatch(html, /sample data/);
  assert.match(render({ asEditor: true, result: { status: 'ready', data: live, isSample: true } }), /sample data, not a member record/);
});

test('saved DD stock copy disappears in public and editor layouts without empty paragraphs or notice gaps', () => {
  const data = {
    membership: { state: 'active', expiryDate: '2027-09-30' },
    payment: {
      state: 'current_direct_debit', method: 'monthly_direct_debit', amount: 13, currency: 'GBP',
      mandateStatus: 'active', collectionBasis: 'projected',
      nextCollection: { date: '2026-10-01', status: 'planned' },
      collectionNotice: 'Projected collection amount — not yet bank scheduled',
      collectionStructure: '2026-2027 Full member with NMC',
      structureNotice: 'Structure effective on planned collection date',
    },
  };
  for (const breakpoint of ['desktop', 'mobile']) {
    for (const asEditor of [false, true]) {
      const html = render({ type: 'payment-details', breakpoint, asEditor,
        block: { id: 'saved-payment', content: { states: { current_direct_debit: {
          supporting: 'Your membership is current. Payment collection is shown separately.',
        } } } }, result: { status: 'ready', data, isSample: asEditor } });
      const doc = new JSDOM(html).window.document;
      const panel = doc.querySelector('[data-testid="membership-payment-panel"]');
      assert.equal(panel.querySelectorAll('p').length, 0);
      assert.equal(panel.querySelector('div > dl:not(.membership-fields)').style.margin, '0px');
      for (const fact of ['£13.00', 'Projected next payment amount', 'Planned payment date', '1 October 2026',
        'Collection structure', '2026-2027 Full member with NMC', 'Monthly Direct Debit', 'Direct Debit status',
        'active', 'Membership valid until', '30 September 2027']) assert.ok(panel.textContent.includes(fact), fact);
    }
  }
});

test('payment details retain held, review, failed and authored notices', () => {
  for (const [state, collectionNotice, structureNotice, collectionStructure] of [
    ['paused', 'Configured amount — collection held', 'Review required — structure name missing', null],
    ['failed', 'Review required — collection pricing could not be resolved', 'Review required — collection structure unavailable', null],
    ['current_direct_debit', 'Please check your bank details.', 'Agreed plan structure', 'Member plan'],
  ]) {
    const html = render({ type: 'payment-details',
      block: { id: 'custom', content: { states: { current_direct_debit: { supporting: 'Contact the membership team.' } } } },
      result: { status: 'ready', data: { ...live, payment: {
        ...live.payment, state, collectionBasis: 'held', collectionNotice, structureNotice, collectionStructure,
      } } } });
    for (const notice of [collectionNotice, structureNotice]) assert.ok(html.includes(notice));
    if (state === 'failed') assert.match(html, /Your payment could not be completed/);
    if (state === 'current_direct_debit') assert.match(html, /Contact the membership team/);
    assert.doesNotMatch(html, /<p[^>]*>\s*<\/p>/);
  }
});

test('responsive outer minimum height subtracts wrapper chrome and keeps Auto content-sized', () => {
  const style = {
    paddingTop: 20, paddingBottom: 30, borderStyle: 'solid', borderWidth: 2,
  };
  const html = render({ block: {
    id: 'minimum-height', style,
    content: { minHeight: { desktop: 500, tablet: 360, mobile: 0 } },
  } });
  assert.match(html, /min-height:446px/);
  assert.match(html, /max-width:1023\.98px[^]*min-height:306px/);
  assert.match(html, /max-width:639\.98px[^]*min-height:0px/);
  const mobile = render({ breakpoint: 'mobile', block: {
    id: 'minimum-height-mobile', style, content: { minHeight: 280 },
  } });
  assert.match(mobile, /min-height:226px/);
  assert.doesNotMatch(mobile, /@media \(max-width:1023\.98px\).*min-height/);
  assert.match(render(), /min-height:0/);
});

test('all lifecycle states select their own copy for both cards', () => {
  for (const type of ['membership-summary', 'payment-details']) {
    const defaults = getCanvasMembershipDefaults(type);
    const states = type === 'payment-details' ? MEMBERSHIP_PAYMENT_STATES : MEMBERSHIP_DATA_STATES;
    for (const state of states) {
      const html = render({
        type, result: { status: 'ready', data: {
          membership: { ...live.membership, state }, payment: { ...live.payment, state },
        } },
      });
      assert.ok(html.includes(defaults.states[state].heading));
      assert.ok(html.includes(defaults.states[state].supporting));
      assert.ok(html.includes(`data-membership-state="${state}"`));
      if (state !== 'active') assert.ok(!html.includes(defaults.states.active.supporting));
    }
  }
});

test('paid-upfront cards render renewal without implying an automatic charge', () => {
  const paid = {
    membership: { ...live.membership, renewalDate: '2030-04-15' },
    payment: { state: 'paid', method: 'card', nextPayment: null },
  };
  const paymentHtml = render({
    type: 'payment-details', result: { status: 'ready', data: paid },
  });
  assert.match(paymentHtml, /Your subscription/);
  assert.match(paymentHtml, /Your current membership has been paid in full\./);
  assert.doesNotMatch(paymentHtml, /automatic|auto-renew|saved card/i);

  const summaryHtml = render({ result: { status: 'ready', data: paid } });
  assert.doesNotMatch(summaryHtml, /Next payment amount|Payment method|Payment date/);

  const withoutRenewal = {
    membership: live.membership,
    payment: { state: 'paid', method: 'bank_transfer', nextPayment: null },
  };
  for (const type of ['membership-summary', 'payment-details']) {
    const html = render({ type, result: { status: 'ready', data: withoutRenewal } });
    assert.doesNotMatch(html, /automatic|auto-renew|saved card/i);
  }
});

test('recurring Direct Debit keeps its actual next payment presentation', () => {
  const html = render({ result: { status: 'ready', data: live } });
  assert.match(html, /Monthly Direct Debit/);
  assert.match(html, /Next payment/);
  assert.match(html, /1 October 2029/);
  assert.doesNotMatch(html, /Renewal date|No scheduled payment recorded/);
});

test('planned payment never presents as confirmed and Flat Rate is hidden', () => {
  const html = render({ result: { status: 'ready', data: {
    membership: { state: 'active', memberSince: null, paymentHistoryFrom: '2021-03-01' },
    payment: {
      state: 'active', method: 'flat_rate', amount: 0, currency: 'GBP',
      nextPayment: '2030-11-01',
      plannedPayment: { date: '2030-11-01', amount: 0, currency: 'GBP' },
      confirmedPayment: { date: '2030-10-01', amount: 12.5, currency: 'GBP', historical: true },
      collectionStatus: 'planned',
    },
  } } });
  assert.match(html, /Join date not recorded/);
  assert.match(html, /£0.00/);
  assert.match(html, /Planned payment date/);
  assert.match(html, /1 November 2030/);
  assert.match(html, /Payment history from[^]*March 2021/);
  assert.doesNotMatch(html, /Flat Rate|1 October 2030/);
});

test('next collection is prioritised in payment details while historical confirmation is never a next collection', () => {
  const data = {
    membership: { state: 'active' },
    payment: {
      state: 'active', method: 'monthly_direct_debit', amount: 24, currency: 'GBP', collectionStatus: 'confirmed',
      nextPayment: '2031-01-15',
      nextCollection: { date: '2031-01-15', amount: 24, currency: 'GBP', status: 'confirmed' },
      confirmedPayment: { date: '2030-12-15', amount: 22, currency: 'GBP', historical: true },
      mandateStatus: 'active',
    },
  };
  const html = render({ type: 'payment-details', result: { status: 'ready', data } });
  assert.match(html, /Next payment amount[^]*£24.00/);
  assert.match(html, /Historical confirmed payment[^]*15 December 2030/);
  assert.match(html, /Confirmed payment date[^]*15 January 2031/);
  assert.match(html, /Direct Debit status[^]*active/);
  const summary = render({ result: { status: 'ready', data } });
  assert.match(summary, /Next payment amount[^]*£24.00/);
  assert.match(summary, /Confirmed payment date[^]*15 January 2031/);
  assert.doesNotMatch(summary, /15 December 2030/);
});

test('payment loading uses a friendly heading and spinner without presenting cached details or an error', () => {
  const html = render({ type: 'payment-details', result: { status: 'loading', data: live } });
  assert.match(html, /Checking membership status/);
  assert.match(html, /Please wait while we check your membership details/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /role="status"/);
  assert.match(html, /animate-spin motion-reduce:animate-none/);
  assert.doesNotMatch(html, /Payment details unavailable|Professional|Monthly Direct Debit|membership-(joining|renewal)-cta/);
  const failed = render({ type: 'payment-details', result: { status: 'error', data: live } });
  assert.match(failed, /Payment details unavailable/);
  assert.doesNotMatch(failed, /Checking membership status|animate-spin/);
});

test('guest, denied, error and loading never paint cached active data', () => {
  for (const status of ['guest', 'denied', 'error', 'loading']) {
    const html = render({ result: { status, data: live } });
    assert.ok(html.includes(getCanvasMembershipDefaults().messages[status]));
    assert.doesNotMatch(html, /Professional|Monthly Direct Debit|1 October 2029/);
    if (status === 'error' || status === 'denied') assert.match(html, /role="alert"/);
  }
  assert.match(render({ result: { status: 'ready', data: {} } }), /Join date not recorded/);
});

test('published payment details remain visible when loading resolves without a payment arrangement or eligible action', () => {
  const none = {
    membership: { state: 'active' },
    payment: { state: 'none' },
  };
  const published = render({
    type: 'payment-details',
    result: { status: 'ready', data: none },
  });
  assert.doesNotMatch(published, /data-payment-details-visibility|<section[^>]*hidden=""/);
  assert.doesNotMatch(published, /display:none !important/);
  assert.match(published, /No payment arrangement/);
  assert.doesNotMatch(published, /membership-(joining|renewal)-cta/);

  const editor = render({
    type: 'payment-details',
    asEditor: true,
    result: { status: 'ready', data: none, isSample: true },
  });
  assert.doesNotMatch(editor, /<section[^>]*data-payment-details-visibility="hidden"/);
  assert.doesNotMatch(editor, /<section[^>]*hidden=""/);
  assert.match(editor, /No payment arrangement/);

  for (const result of [
    { status: 'loading', data: none },
    { status: 'error', data: none },
    { status: 'ready', data: { membership: {}, payment: { state: 'unavailable' } } },
    { status: 'ready', data: { membership: {}, payment: { state: 'unexpected' } } },
  ]) {
    const html = render({ type: 'payment-details', result });
    assert.doesNotMatch(html, /<section[^>]*data-payment-details-visibility="hidden"/);
    assert.doesNotMatch(html, /<section[^>]*hidden=""/);
  }

  const summary = render({ result: { status: 'ready', data: none } });
  assert.doesNotMatch(summary, /<section[^>]*data-payment-details-visibility="hidden"/);
});

test('custom membership type remains paired to the actual record while generated type copy retires', () => {
  const data = {
    membership: { state: 'active', membershipType: 'Chartered member' },
    payment: { state: 'active', method: 'card', amount: 12, currency: 'GBP', collectionStatus: 'unscheduled' },
  };
  const custom = render({ block: { id: 'custom-type', content: {
    fields: { membershipType: 'Membership level' },
  } }, result: { status: 'ready', data } });
  assert.match(custom, /Membership level[^]*Chartered member/);
  const generated = render({ block: { id: 'old-type', content: {
    fields: { membershipType: 'Membership type' },
  } }, result: { status: 'ready', data } });
  assert.doesNotMatch(generated, /Membership type|Chartered member/);
});

test('authored legacy and semantic collection labels render for their matching future evidence', () => {
  const planned = {
    membership: { state: 'active' },
    payment: {
      state: 'active', method: 'card', amount: 12, currency: 'GBP', collectionStatus: 'planned',
      nextPayment: '2031-03-01', nextCollection: { date: '2031-03-01', amount: 12, currency: 'GBP', status: 'planned' },
    },
  };
  const legacy = render({ block: { id: 'legacy-date', content: {
    fields: { nextPayment: 'Collection expected on' },
  } }, result: { status: 'ready', data: planned } });
  assert.match(legacy, /Collection expected on[^]*1 March 2031/);
  const confirmed = render({ block: { id: 'confirmed-date', content: {
    fields: { confirmedPaymentDate: 'Provider-confirmed collection date' },
  } }, result: { status: 'ready', data: { ...planned, payment: {
    ...planned.payment, collectionStatus: 'confirmed',
    nextCollection: { ...planned.payment.nextCollection, status: 'confirmed' },
  } } } });
  assert.match(confirmed, /Provider-confirmed collection date[^]*1 March 2031/);
});

test('organisation and paid-upfront records do not imply a pending collection', () => {
  const organisation = render({ result: { status: 'ready', data: {
    membership: { state: 'active', membershipType: 'Organisation membership' },
    payment: { state: 'unavailable', method: 'unavailable', amount: null, collectionStatus: 'unavailable' },
  } } });
  assert.doesNotMatch(organisation, /Next payment amount|Payment method|Payment date/);
  const paid = render({ result: { status: 'ready', data: {
    membership: { state: 'active' },
    payment: { state: 'paid', method: 'card', amount: null, collectionStatus: 'unavailable' },
  } } });
  assert.doesNotMatch(paid, /Next payment amount|Payment method|Payment date/);
});

test('manage payments hidden without safe destination, editor prevents navigation, new tab is safe', () => {
  for (const manageLink of ['', 'javascript:alert(1)', '//evil.test']) {
    assert.doesNotMatch(render({ type: 'payment-details', block: { id: 'p', content: { manageLink } } }), /<a /);
  }
  const html = render({ type: 'payment-details', block: { id: 'p', content: {
    manageLink: '/membership-payments', manageLinkText: 'Review payments', manageLinkNewTab: true,
  } } });
  assert.match(html, /href="\/membership-payments"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Review payments/);
  assert.doesNotMatch(render({ type: 'payment-details', block: { id: 'p', content: { manageLink: '/pay' } }, result: { status: 'guest' } }), /<a /);
});

test('seven typography roles resolve saved IDs and responsive CSS on their text elements', () => {
  const content = getCanvasMembershipDefaults();
  content.typography = Object.fromEntries(MEMBERSHIP_TEXT_ROLES.map(role => [role, 'tenant-style']));
  const tenantStyles = [{ id: 'tenant-style', font_family: 'Example Serif', font_size: 24, font_size_mobile: 15, line_height: 1.7, color: '#123456' }];
  const html = render({ block: { id: 'typo', content }, tenantStyles });
  for (const role of MEMBERSHIP_TEXT_ROLES) assert.ok(html.includes(`[data-membership-role="${role}"]`));
  assert.match(html, /font-family:Example Serif/);
  assert.match(html, /font-size:15px !important/);
  const mobile = render({ block: { id: 'typo', content }, tenantStyles, asEditor: true, breakpoint: 'mobile' });
  assert.match(mobile, /font-size:15px/);
  assert.doesNotMatch(mobile, /font-size:15px !important/);
  assert.match(render({ block: { id: 'typo', content }, stylesResolved: false }), /visibility:hidden/);
  assert.doesNotMatch(render({ block: { id: 'typo', content }, stylesResolved: true }), /visibility:hidden/);
});

test('inspector state edits preserve metadata, independent state copy, seven style selectors and panel controls', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // Avoid unrelated typography/colour network reads in this authoring test.
  client.setQueryData(['/api/public/typography-styles', null], [{ id: 'heading-style', name: 'Heading', style_type: 'h2' }]);
  const block = { id: 'p', type: 'payment-details', locked: true, content: {} };
  const updates = [];
  try {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <MembershipDataInspector block={block} update={updater => updates.push(updater)} />
    </QueryClientProvider>));
    const state = container.querySelector('[data-testid="membership-state-wording"]');
    assert.ok([...state.options].some(option => option.value === 'paid'));
    await act(async () => Simulate.change(state, { target: { value: 'paused' } }));
    const heading = container.querySelector('[data-testid="membership-input-paused-heading"]');
    await act(async () => Simulate.change(heading, { target: { value: 'Collections on hold' } }));
    const next = updates.at(-1)(block);
    assert.equal(next.content.states.paused.heading, 'Collections on hold');
    assert.equal(next.content.states.active.heading, 'Your subscription');
    assert.equal(next.locked, true);
    assert.equal(next.id, 'p');
    for (const role of MEMBERSHIP_TEXT_ROLES) assert.ok(container.querySelector(`[data-testid="membership-typography-${role}"]`));
    assert.ok(container.querySelector('[data-testid="membership-panel-background"]'));
    assert.ok(container.querySelector('[data-testid="membership-manage-link"]'));
    const heightMode = container.querySelector('[data-testid="membership-min-height-mode"]');
    assert.equal(heightMode.value, 'auto');
    assert.match(
      container.querySelector('[data-testid="membership-min-height-help"]').textContent,
      /outer padding and border[^]*will not be clipped/i,
    );
    await act(async () => Simulate.change(heightMode, { target: { value: 'custom' } }));
    const heightBlock = updates.at(-1)(block);
    assert.equal(heightBlock.content.minHeight, 330);
    assert.equal(next.content.sample, undefined);
    await act(async () => root.render(<QueryClientProvider client={client}>
      <MembershipDataInspector block={{ ...block, type: 'membership-summary' }} update={() => {}} />
    </QueryClientProvider>));
    assert.equal(
      [...container.querySelector('[data-testid="membership-state-wording"]').options]
        .some(option => option.value === 'paid'),
      false,
    );
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test('inspector writes independent responsive Auto and custom minimum heights', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const block = {
    id: 'responsive-height', type: 'membership-summary',
    content: { minHeight: { desktop: 480, tablet: 360 } },
  };
  const updates = [];
  try {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <MembershipDataInspector block={block} breakpoint="mobile" update={updater => updates.push(updater)} />
    </QueryClientProvider>));
    assert.equal(container.querySelector('[data-testid="membership-min-height-mode"]').value, 'custom');
    assert.equal(container.querySelector('[data-testid="membership-min-height"]').value, '360');
    await act(async () => Simulate.change(
      container.querySelector('[data-testid="membership-min-height"]'),
      { target: { value: '' } },
    ));
    const next = updates.at(-1)(block);
    assert.deepEqual(next.content.minHeight, { desktop: 480, tablet: 360, mobile: 0 });
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test('the configured payment link cannot navigate from an editor sample', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<MembershipDataView
      block={{ id: 'payment-preview', content: { manageLink: '/payments' } }}
      type="payment-details" asEditor
      result={{ status: 'ready', data: live, isSample: true }}
    />));
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    container.querySelector('a').dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
test('eligible DD member cancels through reason and a separate final confirmation; duplicates are harmless', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const originalFetch = globalThis.fetch;
  const posted = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url !== '/api/membership/member-amendments') return originalFetch(input, init);
    const body = JSON.parse(init.body);
    posted.push(body);
    const reply = body.action === 'member_dd_cancellation_preview'
      ? { eligible: true, fingerprint: 'f'.repeat(64), summary: { paidThroughDate: '2027-02-28', effectiveDate: '2027-03-01',
        fallbackRoleName: 'Supporter', collectionsInFlight: 0 } }
      : { request: { id: 'r1', state: 'scheduled', effectiveDate: '2027-03-01', paidThroughDate: '2027-02-28',
        fallbackRoleName: 'Supporter', providerState: 'stopped', needsReview: false } };
    return new Response(JSON.stringify(reply), { headers: { 'Content-Type': 'application/json' } });
  };
  const queryClient = new QueryClient();
  const data = { membership: { state: 'active' }, payment: { state: 'current_direct_debit', method: 'monthly_direct_debit' },
    selfCancellation: { eligible: true, request: null } };
  try {
    await act(async () => root.render(<QueryClientProvider client={queryClient}>
      <MembershipDataView type="payment-details" block={{ id: 'pd', content: {} }} result={{ status: 'ready', data }} />
    </QueryClientProvider>));
    const link = container.querySelector('[data-testid="member-dd-cancel-link"]');
    assert.equal(link.tagName, 'BUTTON');
    assert.equal(link.textContent, 'Cancel membership');
    await act(async () => Simulate.click(link));
    const dialog = () => document.querySelector('[data-testid="member-dd-cancel-dialog"]');
    assert.ok(dialog());
    // The reason is required before anything is checked.
    const continueButton = [...dialog().querySelectorAll('button')].find(b => b.textContent === 'Continue');
    assert.equal(continueButton.disabled, true);
    const reason = dialog().querySelector('textarea');
    await act(async () => Simulate.change(reason, { target: { value: '  Moving abroad ' } }));
    await act(async () => Simulate.submit(dialog().querySelector('form')));
    assert.equal(posted.length, 1);
    assert.deepEqual(posted[0], { reason: 'Moving abroad', action: 'member_dd_cancellation_preview' });
    assert.equal(posted[0].memberId, undefined);
    const summary = dialog().querySelector('[data-testid="member-dd-cancel-summary"]').textContent;
    assert.match(summary, /28 February 2027/);
    assert.match(summary, /1 March 2027/);
    assert.match(summary, /Supporter/);
    assert.match(summary, /No new membership payments/);
    const confirm = dialog().querySelector('[data-testid="member-dd-cancel-confirm"]');
    await act(async () => { Simulate.click(confirm); Simulate.click(confirm); });
    const confirms = posted.filter(p => p.action === 'member_dd_cancellation_confirm');
    assert.ok(confirms.length >= 1);
    assert.ok(confirms.every(p => p.idempotencyKey === confirms[0].idempotencyKey && p.approve === true));
    assert.match(dialog().textContent, /Cancellation scheduled/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    container.remove();
  }
});

test('scheduled, cancelled and ineligible states never offer a working cancellation action', () => {
  const base = { membership: { state: 'active' }, payment: { state: 'cancellation_scheduled', method: 'monthly_direct_debit' } };
  const scheduled = render({ type: 'payment-details', result: { status: 'ready', data: { ...base,
    selfCancellation: { eligible: false, request: { id: 'r', state: 'scheduled', effectiveDate: '2027-03-01',
      paidThroughDate: '2027-02-28', fallbackRoleName: 'Supporter', providerState: 'uncertain', needsReview: true } } } } });
  assert.match(scheduled, /Cancellation scheduled for 1 March 2027/);
  assert.match(scheduled, /confirming with your bank/);
  assert.doesNotMatch(scheduled, /member-dd-cancel-link/);
  const cancelled = render({ type: 'payment-details', result: { status: 'ready', data: { ...base,
    payment: { state: 'cancelled', method: 'monthly_direct_debit' },
    selfCancellation: { eligible: false, request: { id: 'r', state: 'cancelled', effectiveDate: '2027-03-01' } } } } });
  assert.match(cancelled, /Cancelled/);
  for (const selfCancellation of [undefined, { eligible: false, request: null }]) {
    const html = render({ type: 'payment-details', result: { status: 'ready', data: { ...live, selfCancellation } } });
    assert.doesNotMatch(html, /member-dd-cancel-link|Cancel membership/);
  }
  // Membership Summary card and sample data never show the action.
  assert.doesNotMatch(render({ result: { status: 'ready', data: { ...live, selfCancellation: { eligible: true, request: null } } } }),
    /member-dd-cancel-link/);
  assert.doesNotMatch(render({ type: 'payment-details', result: { status: 'ready', isSample: true,
    data: { ...live, selfCancellation: { eligible: true, request: null } } } }), /member-dd-cancel-link/);
});

test('unfinished GoCardless setup renders Resume on GoCardless and Start again on payment details only', () => {
  const unfinished = {
    membership: { state: 'pending' },
    payment: { state: 'pending', method: 'monthly_direct_debit' },
    unfinishedSetup: {
      available: true,
      provider: 'gocardless',
      resumeUrl: 'https://pay.gocardless.com/billing/static/flow?id=BRF01TEST',
      canRestart: true,
    },
  };
  const html = render({ type: 'payment-details', result: { status: 'ready', data: unfinished } });
  assert.match(html, /Direct Debit set-up not finished/);
  assert.match(html, /membership-unfinished-setup-resume/);
  assert.match(html, /https:\/\/pay\.gocardless\.com\/billing\/static\/flow\?id=BRF01TEST/);
  assert.match(html, /membership-unfinished-setup-restart/);
  assert.match(html, /Start again/);

  // Non-GoCardless URLs are stripped by normalization while Start again remains safe.
  const spoofed = render({
    type: 'payment-details',
    result: {
      status: 'ready',
      data: { ...unfinished, unfinishedSetup: { ...unfinished.unfinishedSetup, resumeUrl: 'https://evil.example/phish' } },
    },
  });
  assert.doesNotMatch(spoofed, /evil\.example/);
  assert.doesNotMatch(spoofed, /membership-unfinished-setup-resume/);
  assert.match(spoofed, /membership-unfinished-setup-restart/);

  // Completed bank setup suppresses unfinished-setup actions.
  const completed = render({
    type: 'payment-details',
    result: { status: 'ready', data: { ...unfinished, payment: { state: 'bank_setup_pending', method: 'monthly_direct_debit' } } },
  });
  assert.doesNotMatch(completed, /membership-unfinished-setup-actions/);

  // Membership summary card never renders the payment-details unfinished actions.
  const summaryHtml = render({ result: { status: 'ready', data: unfinished } });
  assert.doesNotMatch(summaryHtml, /membership-unfinished-setup-actions/);
});

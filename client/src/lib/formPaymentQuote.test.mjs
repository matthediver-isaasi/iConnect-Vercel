/**
 * Task #3498 — client decision logic for membership-fee form payments.
 *
 * Unit tests for the React-free helpers plus source contracts pinning the
 * server quote action and the FormPaymentSubmit fallback gating.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  resolveMembershipMatch,
  membershipQuoteKey,
  resolveEffectivePayment,
  filterPaymentProvidersForMembership,
} from './formPaymentQuote.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..', '..', '..');

const membershipRule = {
  id: 'rule_1',
  trigger_field_id: 'field_class',
  operator: 'equals',
  value: 'Full member',
  actions: [{
    id: 'act_1',
    action_type: 'membership_structure',
    config_id: 'cfg-123',
    field_mappings: { 'core:member_count': 'field_staff' },
  }],
};

const form = {
  id: 'form-1',
  visibility_rules: [membershipRule],
  lmic_country_codes: null,
};

// ---------- resolveMembershipMatch ----------

test('matches the membership rule when the condition is met', () => {
  const match = resolveMembershipMatch(form, { field_class: 'Full member' });
  assert.equal(match?.configId, 'cfg-123');
});

test('no match when the condition fails or form is missing', () => {
  assert.equal(resolveMembershipMatch(form, { field_class: 'Associate' }), null);
  assert.equal(resolveMembershipMatch(null, {}), null);
});

// ---------- membershipQuoteKey ----------

test('key is null without a match', () => {
  assert.equal(membershipQuoteKey(null, {}), null);
});

test('key changes only when mapped answers change', () => {
  const match = resolveMembershipMatch(form, { field_class: 'Full member', field_staff: '10' });
  const k1 = membershipQuoteKey(match, { field_class: 'Full member', field_staff: '10', unrelated: 'a' });
  const k2 = membershipQuoteKey(match, { field_class: 'Full member', field_staff: '10', unrelated: 'b' });
  const k3 = membershipQuoteKey(match, { field_class: 'Full member', field_staff: '25' });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test('key refreshes after a relationship parent transition normalizes its dependent answer', () => {
  const relationshipForm = {
    ...form,
    fields: [
      { id: 'university', type: 'organisation_dropdown', not_listed_choice: { enabled: true, label: 'Not listed' } },
      {
        id: 'department',
        type: 'relationship_dropdown',
        parent_field_id: 'university',
        not_listed_choice: { enabled: true, label: 'Not listed' },
      },
      { id: 'unrelated', type: 'text' },
    ],
  };
  const match = resolveMembershipMatch(relationshipForm, { field_class: 'Full member' });
  const stale = {
    field_class: 'Full member',
    university: '__form_not_listed__',
    department: 'stale-record',
    __not_listed_choice_text: { university: 'Example University' },
  };
  const normalized = { ...stale, department: '__form_not_listed__' };
  assert.notEqual(
    membershipQuoteKey(match, stale, relationshipForm),
    membershipQuoteKey(match, normalized, relationshipForm),
  );
});

test('key refreshes when required not-listed text is corrected but ignores unrelated edits', () => {
  const relationshipForm = {
    ...form,
    fields: [
      { id: 'university', type: 'organisation_dropdown', not_listed_choice: { enabled: true, label: 'Not listed' } },
      { id: 'unrelated', type: 'text' },
    ],
  };
  const match = resolveMembershipMatch(relationshipForm, { field_class: 'Full member' });
  const missing = { field_class: 'Full member', university: '__form_not_listed__', unrelated: 'a' };
  const corrected = {
    ...missing,
    __not_listed_choice_text: { university: 'Example University' },
  };
  assert.notEqual(
    membershipQuoteKey(match, missing, relationshipForm),
    membershipQuoteKey(match, corrected, relationshipForm),
  );
  assert.equal(
    membershipQuoteKey(match, corrected, relationshipForm),
    membershipQuoteKey(match, { ...corrected, unrelated: 'b' }, relationshipForm),
  );
});

test('visibility rules for unrelated fields do not destabilize the quote key', () => {
  const relationshipForm = {
    ...form,
    fields: [
      { id: 'university', type: 'organisation_dropdown' },
      { id: 'newsletter', type: 'checkbox' },
      { id: 'newsletter_details', type: 'text' },
    ],
    visibility_rules: [
      ...form.visibility_rules,
      {
        trigger_field_id: 'newsletter',
        operator: 'equals',
        value: true,
        action: 'show',
        target_field_ids: ['newsletter_details'],
      },
    ],
  };
  const match = resolveMembershipMatch(relationshipForm, { field_class: 'Full member' });
  const first = { field_class: 'Full member', university: 'university-1', newsletter: false };
  const second = { ...first, newsletter: true };
  assert.equal(
    membershipQuoteKey(match, first, relationshipForm),
    membershipQuoteKey(match, second, relationshipForm),
  );
});

test('key refreshes when a required address is completed after quote validation fails', () => {
  const addressForm = {
    ...form,
    fields: [
      { id: 'billing_address', type: 'address_lookup', required: true },
      { id: 'unrelated', type: 'text' },
    ],
  };
  const match = resolveMembershipMatch(addressForm, { field_class: 'Full member' });
  const incomplete = {
    field_class: 'Full member',
    billing_address: { line_1: '', city: '', postcode: '' },
  };
  const complete = {
    ...incomplete,
    billing_address: { line_1: '1 High Street', city: 'London', postcode: 'SW1A 1AA' },
  };
  assert.notEqual(
    membershipQuoteKey(match, incomplete, addressForm),
    membershipQuoteKey(match, complete, addressForm),
  );
  assert.equal(
    membershipQuoteKey(match, complete, addressForm),
    membershipQuoteKey(match, { ...complete, unrelated: 'changed' }, addressForm),
  );
});

test('hosted and embedded forms pass the form-aware answers through the shared quote hook', () => {
  const hook = readFileSync(join(repoRoot, 'client', 'src', 'lib', 'useMembershipFeeQuote.js'), 'utf8');
  assert.match(hook, /membershipQuoteKey\(match, formValues, form\)/);
  for (const page of ['FormView.jsx', 'EmbedForm.jsx']) {
    const source = readFileSync(join(repoRoot, 'client', 'src', 'pages', page), 'utf8');
    assert.match(source, /useMembershipFeeQuote\(\{/);
    assert.match(source, /\bformValues,/, 'both surfaces must supply their current normalized answers');
  }
});

// ---------- resolveEffectivePayment ----------

test('no membership match: derived (price-source) amount, never blocked', () => {
  const r = resolveEffectivePayment({ membershipMatched: false, derivedAmount: 42.5, derivedCurrency: 'GBP' });
  assert.deepEqual([r.amount, r.blocked, r.pending], [42.5, false, false]);
});

test('membership match while loading: pending AND blocked (no unpaid fallback)', () => {
  const r = resolveEffectivePayment({ membershipMatched: true, quoteLoading: true, derivedAmount: 0 });
  assert.equal(r.pending, true);
  assert.equal(r.blocked, true);
  assert.equal(r.amount, null);
});

test('membership match with quote error: blocked with the error surfaced', () => {
  const r = resolveEffectivePayment({ membershipMatched: true, quoteError: 'boom', derivedAmount: 0 });
  assert.equal(r.blocked, true);
  assert.equal(r.error, 'boom');
  assert.equal(r.amount, null);
});

test('membership match with a quote: server amount/currency/context win over derived 0', () => {
  const r = resolveEffectivePayment({
    membershipMatched: true,
    quote: { required: true, amount: 185, currency: 'gbp', membership: { config_name: 'Full', membership_year: '2026-27' } },
    derivedAmount: 0,
    derivedCurrency: 'USD',
  });
  assert.equal(r.amount, 185);
  assert.equal(r.currency, 'GBP');
  assert.equal(r.membership.config_name, 'Full');
  assert.equal(r.blocked, false);
});

test('membership match but server says nothing due: plain submit allowed', () => {
  const r = resolveEffectivePayment({ membershipMatched: true, quote: { required: false }, derivedAmount: 0 });
  assert.equal(r.amount, 0);
  assert.equal(r.blocked, false);
});

test('membership provider filtering hides Direct Debit when the quote disallows it', () => {
  const providers = [{ id: 'stripe' }, { id: 'gocardless' }];
  assert.deepEqual(
    filterPaymentProvidersForMembership(providers, { direct_debit_allowed: false }),
    [{ id: 'stripe' }],
  );
  assert.deepEqual(
    filterPaymentProvidersForMembership(providers, { direct_debit_allowed: true }),
    providers,
  );
});

test('generic forms retain their configured Direct Debit provider', () => {
  const providers = [{ id: 'gocardless' }];
  assert.deepEqual(filterPaymentProvidersForMembership(providers, null), providers);
});

// ---------- source contracts ----------

test('server form-payment endpoint wires the quote action through the shared resolver', () => {
  const src = readFileSync(join(repoRoot, 'api', '_routes', 'public', 'form-payment.js'), 'utf8');
  const normalization = src.indexOf('prefill_organization_id: normalizeFormPrefillOrganizationId(');
  const routing = src.indexOf("if (action === 'create')");
  assert.ok(normalization > -1 && normalization < routing,
    'all quote and payment actions must normalize stale-client not-listed targets before routing');
  assert.match(src, /action === 'quote'.*handleQuote/s, 'quote action must be routed');
  const quoteBody = src.slice(
    src.indexOf('async function handleQuote'),
    src.indexOf('async function handleCreateMonthlyCard'),
  );
  assert.match(quoteBody, /resolvePayableCharge/, 'quote must reuse the same charge resolver as create');
  assert.ok(!/\.insert\(|\.update\(/.test(quoteBody), 'quote must never write');
  assert.ok(!/req\.body[^\n]*amount/.test(quoteBody), 'quote must never read an amount from the client');
  const createBody = src.slice(src.indexOf('async function handleCreate'));
  assert.match(createBody, /resolvePayableCharge/, 'create must use the shared resolver');
});

test('quote and payment creation retain the same authoritative relationship validation', () => {
  const src = readFileSync(join(repoRoot, 'api', '_routes', 'public', 'form-payment.js'), 'utf8');
  const quote = src.slice(src.indexOf('async function handleQuote'), src.indexOf('async function handleCreateMonthlyCard'));
  const monthly = src.slice(src.indexOf('async function handleCreateMonthlyCard'), src.indexOf('async function handleCreate('));
  const create = src.slice(src.indexOf('async function handleCreate('), src.indexOf('async function handleConfirm'));
  for (const [name, body] of [['quote', quote], ['monthly create', monthly], ['create', create]]) {
    const validationIndex = body.indexOf('validatePaymentRelationships(');
    const chargeIndex = body.indexOf('resolvePayableCharge(');
    assert.ok(validationIndex > -1, `${name} must validate visible relationship selections`);
    assert.ok(chargeIndex > validationIndex, `${name} must validate relationships before deriving a charge`);
  }
});

test('handleCreate checks submit-control BEFORE resolving the charge (pre-existing ordering)', () => {
  const src = readFileSync(join(repoRoot, 'api', '_routes', 'public', 'form-payment.js'), 'utf8');
  const createBody = src.slice(src.indexOf('async function handleCreate'));
  const submitIdx = createBody.indexOf('resolveSubmitControl(');
  const chargeIdx = createBody.indexOf('resolvePayableCharge(');
  assert.ok(submitIdx > -1 && chargeIdx > -1);
  assert.ok(submitIdx < chargeIdx, 'a disabled submit must short-circuit before any membership resolution');
});

test('FormView quote and submission payload share ONE resolved organisation id', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'pages', 'FormView.jsx'), 'utf8');
  const dropdownDeclaration = src.indexOf('const orgDropdownField = useMemo(');
  const selectedOrgConsumer = src.indexOf('const selectedOrgId = useMemo(');
  assert.ok(dropdownDeclaration > -1 && dropdownDeclaration < selectedOrgConsumer,
    'the organisation dropdown used by runtime validation must be declared before render consumers');
  assert.match(src, /resolveFormSubmissionOrganizationId\(\{/, 'shared resolution must sanitize the not-listed sentinel');
  assert.match(src, /prefillOrganizationId:\s*resolvedOrgIdForSubmission/, 'quote hook must use the shared memo');
  assert.match(src, /const resolvedOrganizationId = resolvedOrgIdForSubmission/, 'payload must use the shared memo');
});

test('FormPaymentSubmit blocks the unpaid fallback while a membership quote is unresolved', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'components', 'forms', 'FormPaymentSubmit.jsx'), 'utf8');
  assert.match(src, /!effective\.blocked\s*&&/, 'fallbackToNormalSubmit must be gated on effective.blocked');
  assert.match(src, /resolveEffectivePayment/, 'must use the shared decision helper');
});

test('monthly card is shown with server-quoted amount, instalments, total, and currency', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'components', 'forms', 'FormPaymentSubmit.jsx'), 'utf8');
  assert.match(src, /effective\.membership\?\.monthly_card/, 'offer must be conditional on the server quote');
  assert.match(src, /Pay monthly by card/, 'choice must be clearly labelled');
  assert.match(src, /monthlyAmount/, 'label must show the monthly amount');
  assert.match(src, /instalmentCount/, 'label must show the instalment count');
  assert.match(src, /planTotal/, 'label must show the plan total');
  assert.match(src, /monthly_card\.currency \|\| currency/, 'offer currency must drive formatting');
});

test('GoCardless membership choice shows canonical terms and first-collection timing', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'components', 'forms', 'FormPaymentSubmit.jsx'), 'utf8');
  assert.match(src, /effective\.membership\?\.direct_debit/, 'membership DD choice must use the canonical offer');
  assert.match(src, /monthlyAmount/, 'choice must show monthly amount');
  assert.match(src, /instalmentCount/, 'choice must show instalment count');
  assert.match(src, /planTotal/, 'choice must show the plan total');
  assert.match(src, /directDebitFirstCollectionText/, 'choice must show first-collection timing');
  assert.match(src, /First collection:/, 'timing must be clearly labelled');
});

test('monthly card starts a server-derived subscription checkout and preserves return recovery', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'components', 'forms', 'FormPaymentSubmit.jsx'), 'utf8');
  const monthly = src.slice(src.indexOf('const startMonthlyCard'), src.indexOf('const handleStripeConfirm'));
  assert.match(monthly, /action:\s*'create_monthly_card'/);
  assert.doesNotMatch(monthly, /\bamount\s*:/, 'browser must not submit a price');
  assert.match(monthly, /savePaymentSubmissionContext\(\{/);
  assert.match(monthly, /returnPath:\s*paymentNavigation\.returnPath/);
  assert.ok(
    monthly.indexOf('savePaymentSubmissionContext') < monthly.indexOf('leaveForProvider'),
    'recovery id must be stored before leaving for Stripe',
  );
});

test('form payment Checkout only escapes a verified same-origin embedded frame', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'components', 'forms', 'FormPaymentSubmit.jsx'), 'utf8');
  assert.match(src, /getPaymentNavigationContext\(\)/);
  assert.match(src, /leaveForProvider\(json\.checkoutUrl,\s*paymentNavigation\)/);
  assert.match(src, /paymentNavigation\.framed && paymentNavigation\.target === 'self'/);
  assert.match(src, /setExternalCheckoutUrl\(url\)/);
  assert.match(src, /navigateToPaymentProvider\(url,\s*paymentNavigation\)/);
  assert.doesNotMatch(src, /window\.top\.location\.href\s*=\s*json\.checkoutUrl/);
});

test('existing one-off card and Direct Debit choices remain wired', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'components', 'forms', 'FormPaymentSubmit.jsx'), 'utf8');
  assert.match(src, /action:\s*'create'/, 'one-off create action must remain');
  assert.match(src, /providerId === 'gocardless'/, 'GoCardless path must remain');
  assert.match(src, /\(usableProviders \|\| \[\]\)\.map/, 'configured one-off choices must still render');
  assert.match(src, /onClick=\{\(\) => startPayment\(p\.id\)\}/, 'one-off provider buttons must still start their provider');
});

test('membership Direct Debit is rejected after authoritative quote resolution and before pending writes', () => {
  const src = readFileSync(join(repoRoot, 'api', '_routes', 'public', 'form-payment.js'), 'utf8');
  const create = src.slice(src.indexOf('async function handleCreate('), src.indexOf('async function handleConfirm'));
  const resolution = create.indexOf('resolvePayableCharge(');
  const rejection = create.indexOf('MEMBERSHIP_DIRECT_DEBIT_NOT_ALLOWED');
  // An initial idempotency read is intentionally allowed before quote
  // resolution so same-key answer mutations can be rejected safely.  The
  // assertion is about reusing/creating a pending payment row, which begins
  // at the post-resolution submission block.
  const pendingReuse = create.indexOf('let submissionRow = null');
  // The client factory may be dependency-injected:
  // `(dependencies.gocardlessForTenant || gocardlessForTenant)(...)`.
  const providerCallMatch = /gocardlessForTenant\)?\(/.exec(create);
  const providerCall = providerCallMatch ? providerCallMatch.index : -1;
  assert.ok(resolution > -1 && rejection > resolution, 'the schedule must be re-resolved before enforcement');
  assert.ok(pendingReuse > rejection, 'rejection must happen before a pending submission is reused or written');
  assert.ok(providerCall > -1 && providerCall > rejection, 'rejection must happen before GoCardless is contacted');
});

test('payment choices and selected Stripe content use responsive full-width layout', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'components', 'forms', 'FormPaymentSubmit.jsx'), 'utf8');
  assert.match(src, /form-payment-provider-choices-/);
  assert.match(src, /repeat\(auto-fit,minmax\(min\(100%,12\.5rem\),1fr\)\)/,
    'choices must respond to container width rather than a fixed two-column viewport grid');
  assert.doesNotMatch(src, /md:grid-cols-2/);
  assert.match(src, /Select your desired payment method/);
  assert.match(src, /Pay in full by card/);
  assert.match(src, /Pay monthly by Direct Debit/);
  assert.match(src, /form-payment-provider-content-/);
  assert.match(src, /w-full max-w-2xl space-y-4/);
  assert.doesNotMatch(src, /space-y-3 max-w-lg/, 'Stripe must not retain the narrow footer-era constraint');
});

test('hosted and embedded forms render payment in a separate full-width action row', () => {
  const hosted = readFileSync(join(repoRoot, 'client', 'src', 'pages', 'FormView.jsx'), 'utf8');
  const embedded = readFileSync(join(repoRoot, 'client', 'src', 'pages', 'EmbedForm.jsx'), 'utf8');
  assert.match(hosted, /data-testid="form-final-actions"/);
  assert.match(hosted, /data-testid="form-payment-area"/);
  assert.match(hosted, /className="w-full border-t pt-5"/);
  assert.match(embedded, /data-testid="embed-form-final-actions"/);
  assert.match(embedded, /data-testid="embed-form-payment-area"/);
  assert.match(embedded, /className="w-full border-t pt-5"/);
});

test('server monthly checkout re-derives membership terms and uses durable idempotency', () => {
  const src = readFileSync(join(repoRoot, 'api', '_routes', 'public', 'form-payment.js'), 'utf8');
  const monthly = src.slice(src.indexOf('async function handleCreateMonthlyCard'), src.indexOf('async function handleCreate('));
  assert.match(monthly, /resolvePayableCharge/, 'checkout must re-resolve answers and membership server-side');
  assert.doesNotMatch(monthly, /req\.body[^\n]*amount/, 'checkout must not accept a browser price');
  assert.match(monthly, /membership_billing_agreements/);
  assert.match(monthly, /idempotencyKey:\s*`form-card-session:/, 'Stripe session creation must be idempotent');
  assert.match(monthly, /mode:\s*'subscription'/);
  assert.match(monthly, /form_payment_submission/, 'success return must use shared form return parameters');
  assert.match(monthly, /form_payment_provider/);
});

test('monthly checkout prevents duplicate member-year plans before Stripe can charge', () => {
  const src = readFileSync(join(repoRoot, 'api', '_routes', 'public', 'form-payment.js'), 'utf8');
  const monthly = src.slice(src.indexOf('async function handleCreateMonthlyCard'), src.indexOf('async function handleCreate('));
  const identityKey = monthly.indexOf('formMonthlyCardApplicantAgreementKey');
  const crossAttemptGuard = monthly.indexOf('MEMBERSHIP_PAYMENT_IN_PROGRESS');
  const memberYearClaim = monthly.indexOf('claimFormMonthlyCardMembership');
  const stripeCreate = monthly.indexOf('stripe.checkout.sessions.create');
  assert.ok(identityKey > -1, 'all form attempts for one applicant/year need one agreement key');
  assert.ok(crossAttemptGuard > identityKey, 'a second form attempt must be rejected against the shared agreement');
  assert.ok(memberYearClaim > -1 && memberYearClaim < stripeCreate,
    'a returning member year must be atomically reserved before Stripe Checkout');
  assert.match(monthly, /MEMBERSHIP_EMAIL_REQUIRED/, 'the pipeline identity must be stable before recurring checkout');
});

test('server confirm securely retrieves and replays a monthly-card checkout', () => {
  const src = readFileSync(join(repoRoot, 'api', '_routes', 'public', 'form-payment.js'), 'utf8');
  const confirm = src.slice(src.indexOf('async function handleConfirm'));
  assert.match(confirm, /payment_provider === 'stripe_monthly_card'/);
  assert.match(
    confirm,
    /checkout\.sessions\.retrieve\(checkoutSessionId,\s*\{\s*expand:\s*\['subscription\.latest_invoice(?:\.payment_intent)?'\]/s,
    'monthly-card confirmation must retrieve the latest invoice for completion/accounting verification',
  );
  assert.match(confirm, /session\.status !== 'complete'/);
  assert.match(confirm, /processStripeCardPlanEvent/);
  assert.match(confirm, /outcome\.conflict/);
  assert.match(confirm, /MEMBERSHIP_YEAR_CONFLICT/);
});

test('completed monthly-card applications remain visible in Form Submissions', () => {
  const src = readFileSync(join(repoRoot, 'client', 'src', 'pages', 'FormSubmissions.jsx'), 'utf8');
  assert.match(src, /payment_provider === 'stripe_monthly_card'.*payment_status === 'setup_complete'/s);
  assert.match(src, /Monthly card set up/);
});

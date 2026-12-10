import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.ROLE_ACCESS_OVERLAY_SKIP_PRIME = '1';

const {
  normalizeCourseAccessPayload,
  detectPrerequisiteCycle,
  saveCourseAccessConfig,
  evaluateLearnerCourseAccess,
  selfEnrolInCourse,
  initiatePaidCourseCheckout,
  confirmPaidCourseCheckout,
  validateLmsPaymentEvidence,
  adminEnrolLearners,
  updateCourseEnrolment,
  listCourseEnrolments,
} = await import('./lmsAccessService.js');
const { handleCourseSelfEnrol } = await import('../lms/courses/[id]/enrol.js');

const uuid = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function createInMemoryDb(initial = {}) {
  const tables = {
    lms_tenant_settings: [],
    lms_course: [],
    lms_course_prerequisite: [],
    lms_enrolment: [],
    lms_course_completion: [],
    lms_enrolment_payment_order: [],
    lms_audit_log: [],
    member: [],
    member_group: [],
    member_group_assignment: [],
    role: [],
    organization: [],
    ...initial,
  };

  function makeQuery(tableName) {
    let op = 'select';
    let payload = null;
    let conflictCols = null;
    const filters = [];
    let orderCols = [];
    let limitN = null;

    const applyFilters = (rows) => rows.filter((row) => filters.every((fn) => fn(row)));

    const execute = async () => {
      const list = tables[tableName] || (tables[tableName] = []);
      if (op === 'select') {
        let rows = applyFilters(list).map((r) => ({ ...r }));
        for (const { col, asc } of [...orderCols].reverse()) {
          rows.sort((a, b) => {
            const av = a[col] ?? '';
            const bv = b[col] ?? '';
            if (av < bv) return asc ? -1 : 1;
            if (av > bv) return asc ? 1 : -1;
            return 0;
          });
        }
        if (limitN != null) rows = rows.slice(0, limitN);
        return { data: rows, error: null };
      }
      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = items.map((item) => ({
          id: item.id || crypto.randomUUID(),
          created_at: item.created_at || new Date().toISOString(),
          ...item,
        }));
        list.push(...inserted);
        return { data: inserted, error: null };
      }
      if (op === 'upsert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const keys = conflictCols ? conflictCols.split(',').map((s) => s.trim()) : ['id'];
        const out = [];
        for (const item of items) {
          const idx = list.findIndex((r) => keys.every((k) => r[k] !== undefined && r[k] === item[k]));
          if (idx >= 0) {
            list[idx] = { ...list[idx], ...item };
            out.push({ ...list[idx] });
          } else {
            const row = {
              id: item.id || crypto.randomUUID(),
              created_at: item.created_at || new Date().toISOString(),
              ...item,
            };
            list.push(row);
            out.push({ ...row });
          }
        }
        return { data: out, error: null };
      }
      if (op === 'update') {
        const matched = applyFilters(list);
        for (const row of matched) {
          Object.assign(row, payload);
        }
        return { data: matched.map((r) => ({ ...r })), error: null };
      }
      if (op === 'delete') {
        const toKeep = list.filter((row) => !filters.every((fn) => fn(row)));
        tables[tableName] = toKeep;
        return { data: [], error: null };
      }
      return { data: [], error: null };
    };

    const q = {
      select() { return q; },
      insert(val) { op = 'insert'; payload = val; return q; },
      upsert(val, opts = {}) { op = 'upsert'; payload = val; conflictCols = opts.onConflict || null; return q; },
      update(val) { op = 'update'; payload = val; return q; },
      delete() { op = 'delete'; return q; },
      eq(col, val) { filters.push((r) => r[col] === val); return q; },
      neq(col, val) { filters.push((r) => r[col] !== val); return q; },
      in(col, vals) { filters.push((r) => (vals || []).includes(r[col])); return q; },
      is(col, val) { filters.push((r) => (r[col] ?? null) === val); return q; },
      not(col, _op, val) { filters.push((r) => r[col] !== val); return q; },
      order(col, { ascending = true } = {}) { orderCols.push({ col, asc: ascending }); return q; },
      limit(n) { limitN = n; return q; },
      async maybeSingle() {
        const res = await execute();
        return { data: res.data[0] || null, error: res.error };
      },
      async single() {
        const res = await execute();
        return { data: res.data[0] || null, error: res.error };
      },
      then(resolve, reject) {
        return execute().then(resolve, reject);
      },
    };
    return q;
  }

  return {
    tables,
    from: (tableName) => makeQuery(tableName),
  };
}

test('normalizeCourseAccessPayload validates independent visibility, eligibility, pricing, and duration', () => {
  const restrictedEmpty = normalizeCourseAccessPayload({
    visibility: 'restricted',
    visibility_restrictions: { role_ids: [], group_ids: [], organization_ids: [] },
    enrolment_mode: 'free',
  });
  assert.ok(restrictedEmpty.errors.length > 0);

  const paidZero = normalizeCourseAccessPayload({
    visibility: 'public',
    enrolment_mode: 'paid',
    member_price_amount: 0,
    non_member_price_amount: 0,
  });
  assert.ok(paidZero.errors.some((e) => /greater than zero/i.test(e)));

  const valid = normalizeCourseAccessPayload({
    visibility: 'public',
    enrolment_eligibility: { mode: 'members_only' },
    enrolment_mode: 'paid',
    currency: 'gbp',
    member_price_amount: 0,
    non_member_price_amount: 49.5,
    access_duration_type: 'days_from_enrolment',
    access_duration_days: 90,
    prerequisites_enabled: true,
    prerequisite_mode: 'any',
    prerequisite_course_ids: [uuid(2), uuid(2), uuid(3)],
  });
  assert.deepEqual(valid.errors, []);
  assert.equal(valid.data.visibility, 'public');
  assert.equal(valid.data.access_rules.enrolment_eligibility.mode, 'members_only');
  assert.equal(valid.data.member_price_amount, 0);
  assert.equal(valid.data.non_member_price_amount, 49.5);
  assert.equal(valid.data.currency, 'GBP');
  assert.equal(valid.data.access_duration_days, 90);
  assert.deepEqual(valid.data.prerequisite_course_ids, [uuid(2), uuid(3)]);
});

test('detectPrerequisiteCycle blocks self-reference, direct cycles, and transitive cycles', () => {
  const cA = uuid(10);
  const cB = uuid(11);
  const cC = uuid(12);

  // Self-reference
  const selfRes = detectPrerequisiteCycle(cA, [cA], []);
  assert.equal(selfRes.ok, false);
  assert.equal(selfRes.code, 'PREREQUISITE_SELF_REFERENCE');

  // Direct cycle: B -> A exists; proposing A -> B must fail
  const directRes = detectPrerequisiteCycle(cA, [cB], [
    { course_id: cB, prerequisite_course_id: cA },
  ]);
  assert.equal(directRes.ok, false);
  assert.equal(directRes.code, 'PREREQUISITE_CYCLE_DETECTED');

  // Transitive cycle: B -> C and C -> A exist; proposing A -> B must fail
  const transRes = detectPrerequisiteCycle(cA, [cB], [
    { course_id: cB, prerequisite_course_id: cC },
    { course_id: cC, prerequisite_course_id: cA },
  ]);
  assert.equal(transRes.ok, false);
  assert.equal(transRes.code, 'PREREQUISITE_CYCLE_DETECTED');

  // Valid DAG: B -> C exists; proposing A -> B is acyclic
  const validRes = detectPrerequisiteCycle(cA, [cB], [
    { course_id: cB, prerequisite_course_id: cC },
  ]);
  assert.equal(validRes.ok, true);
});

test('saveCourseAccessConfig enforces tenant isolation and persists prerequisites + audit log', async () => {
  const tenantA = uuid(1);
  const tenantB = uuid(2);
  const c1 = uuid(10);
  const c2 = uuid(11);
  const foreignCourse = uuid(12);
  const roleA = uuid(20);

  const db = createInMemoryDb({
    lms_course: [
      { id: c1, tenant_id: tenantA, title: 'Course 1', slug: 'course-1', status: 'published', currency: 'GBP' },
      { id: c2, tenant_id: tenantA, title: 'Course 2', slug: 'course-2', status: 'published', currency: 'GBP' },
      { id: foreignCourse, tenant_id: tenantB, title: 'Foreign', slug: 'foreign', status: 'published', currency: 'GBP' },
    ],
    role: [{ id: roleA, tenant_id: tenantA, name: 'Full Member' }],
  });

  // Cross-tenant prerequisite must be rejected
  const crossTenant = await saveCourseAccessConfig(db, tenantA, c1, {
    visibility: 'members_only',
    enrolment_mode: 'free',
    prerequisites_enabled: true,
    prerequisite_mode: 'all',
    prerequisite_course_ids: [foreignCourse],
  });
  assert.equal(crossTenant.ok, false);
  assert.equal(crossTenant.status, 400);

  // Valid save succeeds and writes audit log
  const saved = await saveCourseAccessConfig(
    db,
    tenantA,
    c1,
    {
      visibility: 'public',
      enrolment_eligibility: { mode: 'restricted', role_ids: [roleA] },
      enrolment_mode: 'paid',
      member_price_amount: 25,
      non_member_price_amount: 60,
      currency: 'GBP',
      prerequisites_enabled: true,
      prerequisite_mode: 'any',
      prerequisite_course_ids: [c2],
    },
    { actor_kind: 'tenant_user', actor_id: uuid(99), actor_name: 'Admin' }
  );
  assert.equal(saved.ok, true);
  assert.equal(db.tables.lms_course_prerequisite.length, 1);
  assert.equal(db.tables.lms_audit_log.length, 1);
  assert.equal(db.tables.lms_audit_log[0].action, 'access_updated');
});

test('evaluateLearnerCourseAccess separates visibility from enrolment eligibility and routes public non-members to registration', async () => {
  const tenantId = uuid(1);
  const courseId = uuid(10);
  const guestMemberId = uuid(30);
  const fullMemberId = uuid(31);

  const db = createInMemoryDb({
    lms_course: [
      {
        id: courseId,
        tenant_id: tenantId,
        title: 'Public Catalogue, Members Enrol',
        slug: 'public-catalogue-members-enrol',
        status: 'published',
        visibility: 'public',
        enrolment_mode: 'free',
        access_rules: {
          enrolment_eligibility: { mode: 'members_only' },
        },
      },
    ],
    member: [
      { id: guestMemberId, tenant_id: tenantId, first_name: 'Guest', last_name: 'User', email: 'guest@example.com', is_guest: true },
      { id: fullMemberId, tenant_id: tenantId, first_name: 'Member', last_name: 'User', email: 'member@example.com', is_guest: false },
    ],
  });

  // Unauthenticated visitor can VIEW public course, cannot enrol (members only)
  const anonEval = await evaluateLearnerCourseAccess(db, tenantId, courseId, { memberId: null });
  assert.equal(anonEval.can_view, true);
  assert.equal(anonEval.can_enrol, false);
  assert.equal(anonEval.reason_code, 'MEMBERSHIP_REQUIRED');

  // Guest non-member can VIEW, cannot enrol
  const guestEval = await evaluateLearnerCourseAccess(db, tenantId, courseId, { memberId: guestMemberId });
  assert.equal(guestEval.can_view, true);
  assert.equal(guestEval.can_enrol, false);
  assert.equal(guestEval.reason_code, 'MEMBERSHIP_REQUIRED');

  // Full member can VIEW and ENROL
  const memberEval = await evaluateLearnerCourseAccess(db, tenantId, courseId, { memberId: fullMemberId });
  assert.equal(memberEval.can_view, true);
  assert.equal(memberEval.can_enrol, true);

  // When enrolment is also open to public (match_visibility), unauthenticated visitor gets ACCOUNT_REGISTRATION_REQUIRED
  db.tables.lms_course[0].access_rules.enrolment_eligibility.mode = 'match_visibility';
  const publicSelfEnrol = await selfEnrolInCourse(db, tenantId, courseId, { memberId: null });
  assert.equal(publicSelfEnrol.ok, false);
  assert.equal(publicSelfEnrol.status, 401);
  assert.equal(publicSelfEnrol.code, 'ACCOUNT_REGISTRATION_REQUIRED');
  assert.equal(publicSelfEnrol.requires_account_registration, true);
  assert.ok(publicSelfEnrol.login_url.includes('/login?redirect='));
});

test('prerequisites honour prior completions and enforce ALL vs ANY modes', async () => {
  const tenantId = uuid(1);
  const courseId = uuid(10);
  const prereq1 = uuid(11);
  const prereq2 = uuid(12);
  const memberId = uuid(31);

  const db = createInMemoryDb({
    lms_course: [
      { id: courseId, tenant_id: tenantId, title: 'Advanced', slug: 'adv', status: 'published', visibility: 'members_only', enrolment_mode: 'free', prerequisite_mode: 'all' },
      { id: prereq1, tenant_id: tenantId, title: 'Intro 1', slug: 'intro-1', status: 'published' },
      { id: prereq2, tenant_id: tenantId, title: 'Intro 2', slug: 'intro-2', status: 'published' },
    ],
    lms_course_prerequisite: [
      { id: uuid(40), tenant_id: tenantId, course_id: courseId, prerequisite_course_id: prereq1 },
      { id: uuid(41), tenant_id: tenantId, course_id: courseId, prerequisite_course_id: prereq2 },
    ],
    lms_course_completion: [
      { id: uuid(50), tenant_id: tenantId, course_id: prereq1, member_id: memberId, completed_at: '2026-01-01T00:00:00Z' },
    ],
    member: [{ id: memberId, tenant_id: tenantId, first_name: 'Jane', last_name: 'Doe', email: 'jane@example.com', is_guest: false }],
  });

  // Mode = ALL: only 1 of 2 completed -> blocked
  const allEval = await evaluateLearnerCourseAccess(db, tenantId, courseId, { memberId });
  assert.equal(allEval.can_enrol, false);
  assert.equal(allEval.reason_code, 'PREREQUISITES_NOT_MET');
  assert.equal(allEval.prerequisites.missing.length, 1);

  // Mode = ANY: 1 of 2 completed -> allowed!
  db.tables.lms_course[0].prerequisite_mode = 'any';
  const anyEval = await evaluateLearnerCourseAccess(db, tenantId, courseId, { memberId });
  assert.equal(anyEval.can_enrol, true);
  assert.equal(anyEval.prerequisites.satisfied, true);
});

test('paid checkout uses member/non-member pricing, durable order, Stripe verification, and idempotent accounting reconciliation', async () => {
  const tenantId = uuid(1);
  const courseId = uuid(10);
  const memberId = uuid(31);
  const guestId = uuid(32);

  const db = createInMemoryDb({
    lms_course: [
      {
        id: courseId,
        tenant_id: tenantId,
        title: 'Paid Clinical Course',
        slug: 'paid-clinical',
        status: 'published',
        visibility: 'public',
        enrolment_mode: 'paid',
        member_price_amount: 30,
        non_member_price_amount: 75,
        currency: 'GBP',
        access_duration_type: 'days_from_enrolment',
        access_duration_days: 30,
      },
    ],
    member: [
      { id: memberId, tenant_id: tenantId, first_name: 'Dr', last_name: 'Member', email: 'm@example.com', is_guest: false },
      { id: guestId, tenant_id: tenantId, first_name: 'Public', last_name: 'Learner', email: 'g@example.com', is_guest: true },
    ],
  });

  let createdIntents = [];
  const fakeStripe = {
    paymentIntents: {
      async create(params, opts) {
        const pi = {
          id: `pi_test${createdIntents.length + 1}`,
          client_secret: `pi_secret_${createdIntents.length + 1}`,
          status: 'requires_payment_method',
          amount: params.amount,
          currency: params.currency,
          metadata: params.metadata,
          livemode: false,
          idempotencyKey: opts.idempotencyKey,
        };
        createdIntents.push(pi);
        return pi;
      },
      async retrieve(id) {
        return createdIntents.find((p) => p.id === id);
      },
    },
  };

  let invoiceCalls = 0;
  let capturedInvoiceArgs = null;
  const fakeDeps = {
    getStripeCredentials: async () => ({
      is_enabled: true,
      mode: 'test',
      secret_key: 'sk_test_123',
      publishable_key: 'pk_test_123',
    }),
    createStripeClient: async () => fakeStripe,
    findOrCreateStripeCustomer: async () => ({ id: 'cus_test_1' }),
    retrieveTenantPaymentIntent: async (_t, _f, piId) => ({
      paymentIntent: {
        ...createdIntents.find((p) => p.id === piId),
        status: 'succeeded',
        amount_received: createdIntents.find((p) => p.id === piId).amount,
      },
    }),
    getAccountingProvider: async () => ({
      name: 'xero',
      async createMembershipInvoice(args) {
        invoiceCalls += 1;
        capturedInvoiceArgs = args;
        return {
          provider: 'xero',
          invoiceId: 'xero-inv-1',
          invoiceNumber: 'INV-1001',
          payment_recorded: true,
        };
      },
    }),
  };

  // Non-member gets non-member price (7500 minor units)
  const guestInit = await initiatePaidCourseCheckout(db, tenantId, courseId, { memberId: guestId }, fakeDeps);
  assert.equal(guestInit.ok, true);
  assert.equal(guestInit.amount_minor, 7500);
  assert.equal(guestInit.pricing_tier, 'non_member');

  // Member gets member price (3000 minor units)
  const memInit = await initiatePaidCourseCheckout(db, tenantId, courseId, { memberId }, fakeDeps);
  assert.equal(memInit.ok, true);
  assert.equal(memInit.amount_minor, 3000);
  assert.equal(memInit.pricing_tier, 'member');

  // Re-initiating reuses the exact same PaymentIntent (no duplicate PI)
  const memInitAgain = await initiatePaidCourseCheckout(db, tenantId, courseId, { memberId }, fakeDeps);
  assert.equal(memInitAgain.payment_intent_id, memInit.payment_intent_id);
  assert.equal(createdIntents.length, 2);

  // Confirm member checkout activates enrolment + creates Xero invoice once
  const confirmed = await confirmPaidCourseCheckout(
    db,
    tenantId,
    courseId,
    { memberId, orderId: memInit.order_id },
    fakeDeps
  );
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.enrolment.source, 'purchase');
  assert.equal(confirmed.enrolment.amount_paid, 30);
  assert.ok(confirmed.enrolment.expires_at);
  assert.equal(confirmed.accounting.accounting_invoice_number, 'INV-1001');
  assert.equal(invoiceCalls, 1);

  // Verify exact Xero/QuickBooks createMembershipInvoice argument contract
  assert.equal(capturedInvoiceArgs.appTenantId, tenantId);
  assert.equal(capturedInvoiceArgs.organizationName, 'Dr Member');
  assert.equal(capturedInvoiceArgs.invoicingEmail, 'm@example.com');
  assert.equal(capturedInvoiceArgs.invoiceDescription, 'Course enrolment: Paid Clinical Course');
  assert.equal(capturedInvoiceArgs.finalCost, 30);
  assert.equal(capturedInvoiceArgs.currency, 'GBP');
  assert.equal(capturedInvoiceArgs.markAsPaid, true);
  assert.equal(capturedInvoiceArgs.stripePaymentIntentId, memInit.payment_intent_id);
  assert.match(capturedInvoiceArgs.stripePaymentIntentId, /^pi_[A-Za-z0-9]+$/);
  assert.ok(capturedInvoiceArgs.idempotencyKey && capturedInvoiceArgs.idempotencyKey.length <= 50);
  assert.ok(capturedInvoiceArgs.paymentIdempotencyKey && capturedInvoiceArgs.paymentIdempotencyKey.length <= 50);
  assert.notEqual(capturedInvoiceArgs.idempotencyKey, capturedInvoiceArgs.paymentIdempotencyKey);

  // Idempotent replay of confirm does NOT create a second invoice
  const replay = await confirmPaidCourseCheckout(
    db,
    tenantId,
    courseId,
    { memberId, orderId: memInit.order_id },
    fakeDeps
  );
  assert.equal(replay.already_confirmed, true);
  assert.equal(invoiceCalls, 1);

  // Evidence mismatch check rejects tampered intent
  const mismatch = validateLmsPaymentEvidence(db.tables.lms_enrolment_payment_order[1], {
    ...createdIntents[1],
    amount: 999,
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'PAYMENT_AUTHORITY_MISMATCH');
});

test('adminEnrolLearners supports bulk enrolment, requires explicit prerequisite override confirmation, and logs audit trail', async () => {
  const tenantId = uuid(1);
  const courseId = uuid(10);
  const prereqId = uuid(11);
  const roleId = uuid(20);
  const m1 = uuid(31);
  const m2 = uuid(32);

  const db = createInMemoryDb({
    lms_course: [
      { id: courseId, tenant_id: tenantId, title: 'Module 2', slug: 'm2', status: 'published', prerequisite_mode: 'all' },
      { id: prereqId, tenant_id: tenantId, title: 'Module 1', slug: 'm1', status: 'published' },
    ],
    lms_course_prerequisite: [
      { id: uuid(40), tenant_id: tenantId, course_id: courseId, prerequisite_course_id: prereqId },
    ],
    lms_course_completion: [
      { id: uuid(50), tenant_id: tenantId, course_id: prereqId, member_id: m1, completed_at: '2026-01-01T00:00:00Z' },
    ],
    member: [
      { id: m1, tenant_id: tenantId, first_name: 'Alice', last_name: 'Done', email: 'a@example.com', role_id: roleId },
      { id: m2, tenant_id: tenantId, first_name: 'Bob', last_name: 'Missing', email: 'b@example.com', role_id: roleId },
    ],
    role: [{ id: roleId, tenant_id: tenantId, name: 'Clinical' }],
  });

  const actor = { actor_kind: 'tenant_user', actor_id: uuid(99), actor_name: 'Course Admin' };

  // Bulk enrol by role without override -> 409 PREREQUISITE_OVERRIDE_REQUIRED naming Bob
  const blocked = await adminEnrolLearners(db, tenantId, courseId, {
    roleIds: [roleId],
    overridePrerequisites: false,
    actor,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.code, 'PREREQUISITE_OVERRIDE_REQUIRED');
  assert.equal(blocked.unmet_learners.length, 1);
  assert.equal(blocked.unmet_learners[0].member_id, m2);

  // Confirm with override -> both enrolled, Bob marked with prerequisite_override + audit logged
  const enrolled = await adminEnrolLearners(db, tenantId, courseId, {
    roleIds: [roleId],
    overridePrerequisites: true,
    overrideReason: 'Prior external accreditation verified',
    actor,
  });
  assert.equal(enrolled.ok, true);
  assert.equal(enrolled.enrolled_count, 2);
  assert.equal(enrolled.overridden_count, 1);

  const list = await listCourseEnrolments(db, tenantId, courseId);
  const bobEnrol = list.find((e) => e.member_id === m2);
  const aliceEnrol = list.find((e) => e.member_id === m1);
  assert.equal(bobEnrol.prerequisite_override, true);
  assert.equal(bobEnrol.prerequisite_override_reason, 'Prior external accreditation verified');
  assert.equal(aliceEnrol.prerequisite_override, false);

  assert.ok(db.tables.lms_audit_log.some((l) => l.action === 'admin_enrolment_prerequisite_override'));

  // Update Bob's access expiry
  const updated = await updateCourseEnrolment(db, tenantId, courseId, bobEnrol.id, {
    expiresAt: '2027-06-01T00:00:00Z',
    actor,
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.enrolment.expires_at, '2027-06-01T00:00:00.000Z');
});

test('GET /api/lms/courses/:id/enrol returns 404 without leaking metadata for non-visible courses', async () => {
  const tenantId = uuid(1);
  const draftCourseId = uuid(15);
  const db = createInMemoryDb({
    lms_course: [
      {
        id: draftCourseId,
        tenant_id: tenantId,
        title: 'Secret Draft Course',
        slug: 'secret-draft',
        status: 'draft',
        visibility: 'private',
        enrolment_mode: 'paid',
        member_price_amount: 199,
      },
    ],
  });

  const res = {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await handleCourseSelfEnrol(
    { method: 'GET', query: { id: draftCourseId } },
    res,
    {
      db,
      getTenantContext: async () => ({ tenantId, isAuthenticated: false, memberId: null }),
      hasAdminAccess: async () => false,
    }
  );
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.course_title, undefined);
  assert.equal(res.body.pricing, undefined);
});

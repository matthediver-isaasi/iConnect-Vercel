import assert from 'node:assert/strict';
import test from 'node:test';
import handler from '../_routes/public/form-submission.js';

const TENANT_ID = '00000000-0000-4000-8000-000000000010';
const FORM_ID = '00000000-0000-4000-8000-000000000020';
const SUBMISSION_ID = '00000000-0000-4000-8000-000000000030';
const MEMBER_ID = '00000000-0000-4000-8000-000000000040';
const IDEM_KEY = 'idem-student-dd-retry-1';

function makeResponseRecorder() {
  const response = { statusCode: 200, body: null };
  const res = {
    status(code) { response.statusCode = code; return this; },
    json(payload) { response.body = payload; return this; },
    setHeader() { return this; },
  };
  return { response, res };
}

function makeRetryDb({ form, existingSubmission, onEmailReady }) {
  const rpcCalls = [];
  const updates = [];
  const submissionState = { ...existingSubmission };

  class Query {
    constructor(table) {
      this.table = table;
      this.filters = [];
      this.updatePayload = null;
    }
    select() { return this; }
    update(payload) { this.updatePayload = payload; return this; }
    eq(column, value) { this.filters.push(['eq', column, value]); return this; }
    ilike(column, value) { this.filters.push(['ilike', column, value]); return this; }
    order() { return this; }
    limit() { return this; }
    async single() {
      if (this.table === 'form') return { data: form, error: null };
      return { data: null, error: null };
    }
    async maybeSingle() {
      if (this.table === 'form') return { data: form, error: null };
      if (this.table === 'form_submission') {
        if (this.updatePayload) {
          updates.push(this.updatePayload);
          Object.assign(submissionState, this.updatePayload);
          if (this.updatePayload.submission_email_state?.status === 'ready') {
            onEmailReady?.();
          }
          return { data: { ...submissionState }, error: null };
        }
        const idFilter = this.filters.find(([op, col]) => op === 'eq' && col === 'id');
        if (idFilter && idFilter[2] === submissionState.id) {
          return { data: { ...submissionState }, error: null };
        }
        const keyFilter = this.filters.find(([op, col]) => op === 'eq' && col === 'idempotency_key');
        if (keyFilter && keyFilter[2] === submissionState.idempotency_key) {
          return { data: { ...submissionState }, error: null };
        }
      }
      return { data: null, error: null };
    }
    then(resolve, reject) {
      if (this.table === 'form_submission' && this.updatePayload) {
        updates.push(this.updatePayload);
        Object.assign(submissionState, this.updatePayload);
        if (this.updatePayload.submission_email_state?.status === 'ready') {
          onEmailReady?.();
        }
        return Promise.resolve({ data: [{ id: submissionState.id }], error: null }).then(resolve, reject);
      }
      return Promise.resolve({ data: [], error: null }).then(resolve, reject);
    }
  }

  return {
    rpcCalls,
    updates,
    client: {
      from(table) { return new Query(table); },
      async rpc(fn, args) {
        rpcCalls.push({ fn, args });
        return { data: null, error: null };
      },
    },
  };
}

function makeDueDiligenceForm(overrides = {}) {
  return {
    id: FORM_ID,
    name: 'Student join',
    tenant_id: TENANT_ID,
    form_type: 'standard',
    require_authentication: false,
    access_policy: null,
    due_diligence_required: true,
    is_anonymous: false,
    fields: [{ id: 'email', type: 'email', required: true }],
    pages: [],
    visibility_rules: [],
    field_mappings: [],
    entity_pipelines: { members: [], organisations: [] },
    structured_actions: null,
    allow_submitter_email_copy: false,
    prevent_duplicate_email_submission: false,
    is_event_related: false,
    ...overrides,
  };
}

test('ordinary idempotency retry after transient failure initializes Due Diligence before returning success', async () => {
  const form = makeDueDiligenceForm();
  const events = [];
  const db = makeRetryDb({
    form,
    existingSubmission: {
      id: SUBMISSION_ID,
      form_id: FORM_ID,
      tenant_id: TENANT_ID,
      idempotency_key: IDEM_KEY,
      created_member_id: MEMBER_ID,
      submission_data: { email: 'student@example.test' },
      communication_finalization_state: { status: 'completed' },
      submission_email_state: {
        status: 'pending',
        post_processing_completed_at: '2026-12-14T10:00:00.000Z',
      },
    },
    onEmailReady: () => events.push('email_ready'),
  });

  const ddCalls = [];
  const emailCalls = [];
  const { response, res } = makeResponseRecorder();

  await handler(
    {
      method: 'POST',
      headers: { host: 'bnms.test' },
      body: {
        form_id: FORM_ID,
        idempotency_key: IDEM_KEY,
        submission_data: { email: 'student@example.test' },
      },
    },
    res,
    {
      supabase: db.client,
      tenantData: { id: TENANT_ID, slug: 'bnms', domain: 'bnms.test' },
      getSessionMember: async () => null,
      initializeFormDueDiligence: async (args) => {
        events.push('dd_init');
        ddCalls.push(args);
        return { ok: true, claimed: true };
      },
      sendSubmissionEmailsGuarded: async (args) => {
        events.push('email_send');
        emailCalls.push(args);
        return { success: true, emails: [], durable: true };
      },
    },
  );

  assert.equal(response.statusCode, 200, JSON.stringify(response.body));
  assert.equal(response.body.success, true);
  assert.equal(response.body.id, SUBMISSION_ID);
  assert.equal(ddCalls.length, 1);
  assert.equal(ddCalls[0].submissionId, SUBMISSION_ID);
  assert.equal(ddCalls[0].tenantId, TENANT_ID);
  assert.equal(emailCalls.length, 1);
  assert.deepEqual(events, ['dd_init', 'email_ready', 'email_send']);
});

test('ordinary idempotency retry also initializes Due Diligence when submission emails already completed', async () => {
  const form = makeDueDiligenceForm();
  const db = makeRetryDb({
    form,
    existingSubmission: {
      id: SUBMISSION_ID,
      form_id: FORM_ID,
      tenant_id: TENANT_ID,
      idempotency_key: IDEM_KEY,
      created_member_id: MEMBER_ID,
      submission_data: { email: 'student@example.test' },
      communication_finalization_state: { status: 'completed' },
      submission_email_state: {
        status: 'sent',
        post_processing_completed_at: '2026-12-01T10:00:00.000Z',
      },
    },
  });

  const ddCalls = [];
  const { response, res } = makeResponseRecorder();

  await handler(
    {
      method: 'POST',
      headers: { host: 'bnms.test' },
      body: {
        form_id: FORM_ID,
        idempotency_key: IDEM_KEY,
        submission_data: { email: 'student@example.test' },
      },
    },
    res,
    {
      supabase: db.client,
      tenantData: { id: TENANT_ID, slug: 'bnms', domain: 'bnms.test' },
      getSessionMember: async () => null,
      initializeFormDueDiligence: async (args) => {
        ddCalls.push(args);
        return { ok: true, claimed: true };
      },
      sendSubmissionEmailsGuarded: async () => ({ success: true, emails: [], durable: true }),
    },
  );

  assert.equal(response.statusCode, 200, JSON.stringify(response.body));
  assert.equal(ddCalls.length, 1);
  assert.equal(ddCalls[0].submissionId, SUBMISSION_ID);
});

test('ordinary idempotency retry does not initialize Due Diligence while post-processing is still pending', async () => {
  const form = makeDueDiligenceForm();
  const db = makeRetryDb({
    form,
    existingSubmission: {
      id: SUBMISSION_ID,
      form_id: FORM_ID,
      tenant_id: TENANT_ID,
      idempotency_key: IDEM_KEY,
      created_member_id: null,
      submission_data: { email: 'student@example.test' },
      communication_finalization_state: { status: 'completed' },
      submission_email_state: {
        status: 'pending',
        post_processing_completed_at: null,
      },
    },
  });

  const ddCalls = [];
  const { response, res } = makeResponseRecorder();

  await handler(
    {
      method: 'POST',
      headers: { host: 'bnms.test' },
      body: {
        form_id: FORM_ID,
        idempotency_key: IDEM_KEY,
        submission_data: { email: 'student@example.test' },
      },
    },
    res,
    {
      supabase: db.client,
      tenantData: { id: TENANT_ID, slug: 'bnms', domain: 'bnms.test' },
      getSessionMember: async () => null,
      initializeFormDueDiligence: async (args) => {
        ddCalls.push(args);
        return { ok: true, claimed: true };
      },
      sendSubmissionEmailsGuarded: async () => {
        throw new Error('Emails must not send before post-processing completes');
      },
    },
  );

  assert.equal(response.statusCode, 503);
  assert.equal(response.body.code, 'SUBMISSION_EMAIL_PENDING');
  assert.equal(ddCalls.length, 0);
});

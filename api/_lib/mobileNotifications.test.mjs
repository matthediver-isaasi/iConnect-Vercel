import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import {
  buildInboxPushPayload,
  buildNewsPushPayload,
  buildBlogPushPayload,
  buildJobPushPayload,
  buildResourcePushPayload,
  buildForumPushPayload,
} from './mobilePushPayloads.js';
import {
  getMobileNotificationPreferences,
  updateMobileNotificationPreferences,
  registerMobilePushDevice,
  unregisterMobilePushDevice,
  getMobileForumThreadPreferences,
  setMobileForumThreadPreference,
  bulkSetMobileForumThreadPreferences,
} from './mobileNotificationsService.js';
import {
  matchResourceToMemberInterests,
  runMobilePushWorker,
} from './mobilePushWorker.js';
import { runAnnouncementPush } from './eventAnnouncementPush.js';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const APNS_TEST_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });
const ENABLED_ENV = {
  APNS_KEY_ID: 'ABC1234567',
  APNS_TEAM_ID: 'DEF9876543',
  APNS_BUNDLE_ID: 'com.iconnect.mobile',
  APNS_PRIVATE_KEY: APNS_TEST_KEY,
  APNS_USE_SANDBOX: 'true',
  VERCEL_ENV: 'preview',
};

const T = randomUUID();
const M1 = randomUUID();
const M2 = randomUUID();
const R1 = randomUUID();
const CAT1 = randomUUID();
const CAT2 = randomUUID();
const INSTALL1 = randomUUID();
const INSTALL2 = randomUUID();
const TOKEN1 = 'a'.repeat(64);
const TOKEN2 = 'b'.repeat(64);

function makeViewer(overrides = {}) {
  return {
    tenantId: T,
    userId: M1,
    memberId: M1,
    email: 'member@example.org',
    roleId: R1,
    isPrivileged: false,
    isTenantUser: false,
    session: {
      id: 'sid-mobile-1',
      data: { authMethod: 'bearer', tenantId: T, memberId: M1 },
    },
    availableTopics: {
      eventAnnouncements: true,
      inbox: true,
      news: true,
      blogs: true,
      jobs: true,
      resources: true,
      forums: true,
    },
    ...overrides,
  };
}

// Lightweight in-memory Supabase-like query mock
function createMockDb(tables = {}, rpcImpl = null) {
  const store = {
    mobile_push_device: [],
    mobile_push_preference: [],
    mobile_push_forum_thread_preference: [],
    mobile_push_cursor: [],
    mobile_push_delivery: [],
    member_resource_category: [],
    resource_category: [],
    mobile_navigation_config: [],
    member: [],
    role: [],
    system_settings: [],
    campaign_inbox_recipient: [],
    member_transactional_message: [],
    project_mention_inbox_visible: [],
    news_post: [],
    blog_post: [],
    job_posting: [],
    resource: [],
    forum_category: [],
    forum_thread: [],
    forum_post: [],
    member_group: [],
    member_group_assignment: [],
    ...tables,
  };

  function filterRows(table, filters) {
    return (store[table] || []).filter((row) => filters.every((f) => f(row)));
  }

  function makeQuery(table) {
    const filters = [];
    let pendingInsert = null;
    let pendingUpsert = null;
    let pendingUpdate = null;
    let pendingDelete = false;
    let limitN = null;

    const q = {
      select() { return q; },
      eq(col, val) {
        if (col.includes('.')) {
          const [rel, field] = col.split('.');
          filters.push((r) => r[rel]?.[field] === val);
        } else {
          filters.push((r) => r[col] === val);
        }
        return q;
      },
      neq(col, val) { filters.push((r) => r[col] !== val); return q; },
      in(col, vals) { filters.push((r) => vals.includes(r[col])); return q; },
      gte(col, val) { filters.push((r) => r[col] && Date.parse(r[col]) >= Date.parse(val)); return q; },
      or(expr) {
        // Simple support for "col1.gte.ISO,col2.gte.ISO"
        const parts = String(expr).split(',').map((p) => p.trim());
        filters.push((r) => parts.some((part) => {
          const m = /^([^.]+)\.gte\.(.+)$/.exec(part);
          if (!m) return true;
          const [, col, val] = m;
          return r[col] && Date.parse(r[col]) >= Date.parse(val);
        }));
        return q;
      },
      order() { return q; },
      limit(n) { limitN = n; return q; },
      insert(rows) { pendingInsert = Array.isArray(rows) ? rows : [rows]; return q; },
      upsert(rows, opts = {}) { pendingUpsert = { rows: Array.isArray(rows) ? rows : [rows], onConflict: opts.onConflict || '' }; return q; },
      update(patch) { pendingUpdate = patch; return q; },
      delete() { pendingDelete = true; return q; },
      async maybeSingle() {
        const res = await exec();
        if (res.error) return res;
        return { data: res.data?.[0] ?? null, error: null };
      },
      async single() {
        const res = await exec();
        if (res.error) return res;
        return { data: res.data?.[0] ?? null, error: null };
      },
      then(resolve, reject) {
        return exec().then(resolve, reject);
      },
    };

    async function exec() {
      if (pendingInsert) {
        const inserted = [];
        for (const raw of pendingInsert) {
          const row = { id: raw.id || randomUUID(), ...raw };
          if (table === 'mobile_push_delivery') {
            const dup = store[table].find(
              (x) => x.tenant_id === row.tenant_id && x.topic === row.topic
                && x.source_id === row.source_id && x.device_id === row.device_id,
            );
            if (dup) return { data: null, error: { code: '23505', message: 'duplicate key' } };
          }
          store[table].push(row);
          inserted.push(row);
        }
        return { data: inserted, error: null };
      }

      if (pendingUpsert) {
        const cols = pendingUpsert.onConflict.split(',').map((s) => s.trim()).filter(Boolean);
        const saved = [];
        for (const raw of pendingUpsert.rows) {
          const idx = cols.length > 0
            ? store[table].findIndex((x) => cols.every((c) => x[c] === raw[c]))
            : -1;
          if (idx >= 0) {
            store[table][idx] = { ...store[table][idx], ...raw };
            saved.push(store[table][idx]);
          } else {
            const row = { id: raw.id || randomUUID(), ...raw };
            store[table].push(row);
            saved.push(row);
          }
        }
        return { data: saved, error: null };
      }

      if (pendingUpdate) {
        const matched = filterRows(table, filters);
        for (const row of matched) Object.assign(row, pendingUpdate);
        return { data: matched, error: null };
      }

      if (pendingDelete) {
        const matched = filterRows(table, filters);
        const matchSet = new Set(matched);
        store[table] = (store[table] || []).filter((r) => !matchSet.has(r));
        return { data: matched, error: null };
      }

      let rows = filterRows(table, filters);
      if (limitN !== null) rows = rows.slice(0, limitN);
      return { data: rows, error: null };
    }

    return q;
  }

  return {
    store,
    from(table) { return makeQuery(table); },
    async rpc(name, args) {
      if (rpcImpl) return rpcImpl(name, args, store);
      if (name === 'mobile_push_active_devices') {
        const active = store.mobile_push_device.filter(
          (d) => d.active && d.app_environment === args.p_environment && d.application_id === args.p_application && d.token,
        );
        return { data: active, error: null };
      }
      return { data: null, error: null };
    },
  };
}

test('rich APNs payload builders populate aps.alert.{title, subtitle, body} and routing keys for all 5 new topics', () => {
  const inbox = buildInboxPushPayload({
    messageId: 'msg-1',
    source: 'transactional',
    subject: 'Membership Renewal Confirmed',
    fromName: 'GFI Secretariat',
    label: 'Membership',
    bodyHtml: '<p>Thank you &amp; welcome back! Your <strong>2027</strong> membership is now active.</p>',
  });
  assert.equal(inbox.kind, 'inbox');
  assert.equal(inbox.version, 1);
  assert.equal(inbox.messageId, 'msg-1');
  assert.equal(inbox.source, 'transactional');
  assert.equal(inbox.aps.sound, 'default');
  assert.equal(inbox.aps.alert.title, 'Membership Renewal Confirmed');
  assert.equal(inbox.aps.alert.subtitle, 'GFI Secretariat · Membership');
  assert.equal(inbox.aps.alert.body, 'Thank you & welcome back! Your 2027 membership is now active.');

  const news = buildNewsPushPayload({
    postId: 'news-1',
    slug: 'annual-policy-update',
    title: 'Annual Policy Update',
    summary: 'Key regulatory changes taking effect this quarter across all member clinics.',
    subcategory: 'Policy',
  });
  assert.equal(news.kind, 'news');
  assert.equal(news.postId, 'news-1');
  assert.equal(news.slug, 'annual-policy-update');
  assert.equal(news.aps.alert.subtitle, 'News · Policy');
  assert.match(news.aps.alert.body, /Key regulatory changes/);

  const blog = buildBlogPushPayload({
    postId: 'blog-1',
    slug: 'clinical-insights',
    title: 'Clinical Insights 2026',
    content: '<p>' + 'A very detailed clinical article '.repeat(12) + '</p>',
    displayName: 'Articles',
    authorName: 'Dr Jane Smith',
  });
  assert.equal(blog.kind, 'blogs');
  assert.equal(blog.aps.alert.subtitle, 'Articles · Dr Jane Smith');
  assert.ok(blog.aps.alert.body.length <= 160);
  assert.ok(blog.aps.alert.body.endsWith('…'));

  const job = buildJobPushPayload({
    jobId: 'job-1',
    title: 'Senior Clinical Scientist',
    companyName: 'Royal Hospital',
    location: 'London',
    salaryRange: '£65,000 - £75,000',
    jobType: 'Full-time',
    description: '<p>Lead our nuclear medicine imaging team.</p>',
  });
  assert.equal(job.kind, 'jobs');
  assert.equal(job.jobId, 'job-1');
  assert.equal(job.aps.alert.title, 'Senior Clinical Scientist');
  assert.equal(job.aps.alert.subtitle, 'Royal Hospital · London');
  assert.match(job.aps.alert.body, /£65,000 - £75,000 · Full-time — Lead our nuclear medicine/);

  const resource = buildResourcePushPayload({
    resourceId: 'res-1',
    title: 'PET-CT Quality Guidelines',
    description: 'Updated calibration checklist for clinical departments.',
    matchedCategory: 'Clinical Guidelines',
    resourceType: 'pdf',
  });
  assert.equal(resource.kind, 'resources');
  assert.equal(resource.resourceId, 'res-1');
  assert.equal(resource.matchedCategory, 'Clinical Guidelines');
  assert.equal(resource.aps.alert.subtitle, 'Resources · Clinical Guidelines');
  assert.equal(resource.aps.alert.body, 'Updated calibration checklist for clinical departments.');
});

test('matchResourceToMemberInterests enforces strict area-of-interest matching and respects hidden subcategories', () => {
  const interests = new Set(['Clinical Guidelines', 'Safety']);
  assert.equal(
    matchResourceToMemberInterests({ subcategories: ['Policy', 'Clinical Guidelines'] }, interests),
    'Clinical Guidelines',
  );
  assert.equal(
    matchResourceToMemberInterests({ subcategories: ['Policy', 'Finance'] }, interests),
    null,
  );
  assert.equal(
    matchResourceToMemberInterests({ subcategories: ['Clinical Guidelines'] }, new Set()),
    null,
  );
  assert.equal(
    matchResourceToMemberInterests({ subcategories: ['Clinical Guidelines'] }, interests, new Set(['Clinical Guidelines'])),
    null,
  );
});

test('preferences GET and POST support master allEnabled switch, partial topic updates, and resourceInterests summary', async () => {
  const db = createMockDb({
    resource_category: [
      { id: CAT1, tenant_id: T, name: 'Clinical', subcategories: ['Imaging', 'Therapy'], is_active: true, applies_to_content_types: ['Resources'] },
    ],
    member_resource_category: [
      { member_id: M1, resource_category_id: CAT1, subcategory_name: 'Imaging' },
    ],
  });
  const viewer = makeViewer();

  const initial = await getMobileNotificationPreferences(db, ENABLED_ENV, viewer, { installationId: INSTALL1 });
  assert.equal(initial.deviceRegistered, false);
  assert.equal(initial.preferences.allEnabled, true);
  assert.equal(initial.preferences.topics.resources, true);
  assert.equal(initial.resourceInterests.count, 1);
  assert.deepEqual(initial.resourceInterests.subcategories, ['Imaging']);

  // Turn off jobs & news while keeping everything else on
  const updated = await updateMobileNotificationPreferences(db, viewer, {
    topics: { jobs: false, news: false },
  });
  assert.equal(updated.preferences.allEnabled, true);
  assert.equal(updated.preferences.topics.jobs, false);
  assert.equal(updated.preferences.topics.news, false);
  assert.equal(updated.preferences.topics.inbox, true);
  assert.equal(updated.preferences.topics.resources, true);

  // Turn off master switch
  const muted = await updateMobileNotificationPreferences(db, viewer, { allEnabled: false });
  assert.equal(muted.preferences.allEnabled, false);
  // Preserves individual topic selections underneath
  assert.equal(muted.preferences.topics.inbox, true);
  assert.equal(muted.preferences.topics.jobs, false);

  // Rejects unknown topic
  await assert.rejects(
    () => updateMobileNotificationPreferences(db, viewer, { topics: { unknownTopic: true } }),
    (err) => err.status === 400,
  );
});

test('registerMobilePushDevice and unregisterMobilePushDevice enforce bearer session, hex token, monotonic revision, and token uniqueness', async () => {
  const db = createMockDb();
  const viewer = makeViewer();

  // Register v1
  const reg = await registerMobilePushDevice(db, ENABLED_ENV, viewer, {
    installationId: INSTALL1,
    deviceRevision: 1,
    platform: 'ios',
    appEnvironment: 'development',
    pushTransport: 'direct_apns',
    devicePushToken: TOKEN1.toUpperCase(),
  });
  assert.equal(reg.pushEnabled, true);
  assert.equal(reg.deviceRevision, 1);

  // Idempotent retry with same revision & identical fields succeeds
  const retry = await registerMobilePushDevice(db, ENABLED_ENV, viewer, {
    installationId: INSTALL1,
    deviceRevision: 1,
    platform: 'ios',
    appEnvironment: 'development',
    pushTransport: 'direct_apns',
    devicePushToken: TOKEN1,
  });
  assert.equal(retry.pushEnabled, true);

  // Conflicting token on another installation rejected with 409
  await assert.rejects(
    () => registerMobilePushDevice(db, ENABLED_ENV, viewer, {
      installationId: INSTALL2,
      deviceRevision: 1,
      platform: 'ios',
      appEnvironment: 'development',
      pushTransport: 'direct_apns',
      devicePushToken: TOKEN1,
    }),
    (err) => err.status === 409,
  );

  // Unregister v2
  const unreg = await unregisterMobilePushDevice(db, ENABLED_ENV, viewer, {
    installationId: INSTALL1,
    deviceRevision: 2,
  });
  assert.equal(unreg.pushEnabled, false);

  // Stale revision rejected with 409
  await assert.rejects(
    () => registerMobilePushDevice(db, ENABLED_ENV, viewer, {
      installationId: INSTALL1,
      deviceRevision: 1,
      platform: 'ios',
      appEnvironment: 'development',
      pushTransport: 'direct_apns',
      devicePushToken: TOKEN1,
    }),
    (err) => err.status === 409,
  );
});

test('runMobilePushWorker initializes cursors without historical spam, delivers rich alerts for matching items, filters resources by areas of interest, and deactivates 410 devices', async () => {
  const t0 = Date.parse('2026-12-19T12:00:00.000Z');
  const t1 = Date.parse('2026-12-19T12:05:00.000Z');
  const dev1Id = randomUUID();
  const dev2Id = randomUUID();
  const idUser1 = randomUUID();

  const db = createMockDb({
    mobile_push_device: [
      { id: dev1Id, application_id: 'com.iconnect.mobile', app_environment: 'development', installation_id: INSTALL1, revision: 1, tenant_id: T, user_id: M1, member_id: M1, token: TOKEN1, platform: 'ios', active: true },
      { id: dev2Id, application_id: 'com.iconnect.mobile', app_environment: 'development', installation_id: INSTALL2, revision: 1, tenant_id: T, user_id: M2, member_id: M2, token: TOKEN2, platform: 'ios', active: true },
    ],
    mobile_push_preference: [
      // M1 has all enabled; M2 has news & jobs disabled and no resource interests
      { tenant_id: T, user_id: M1, member_id: M1, all_enabled: true, event_announcements: true, inbox: true, news: true, blogs: true, jobs: true, resources: true },
      { tenant_id: T, user_id: M2, member_id: M2, all_enabled: true, event_announcements: true, inbox: true, news: false, blogs: true, jobs: false, resources: true },
    ],
    member: [
      { id: M1, tenant_id: T, role_id: R1, member_excluded_features: [], identity_id: idUser1, status: 'active' },
      { id: M2, tenant_id: T, role_id: R1, member_excluded_features: [], identity_id: null, status: 'active' },
    ],
    role: [
      { id: R1, tenant_id: T, excluded_features: [], is_admin: false },
    ],
    resource_category: [
      { id: CAT1, tenant_id: T, name: 'Clinical', subcategories: ['Imaging', 'Therapy'], is_active: true, applies_to_content_types: ['Resources', 'News', 'Articles'] },
      { id: CAT2, tenant_id: T, name: 'Admin', subcategories: ['Billing'], is_active: true, applies_to_content_types: ['Resources'] },
    ],
    member_resource_category: [
      { member_id: M1, resource_category_id: CAT1, subcategory_name: 'Imaging' },
    ],
    // Historical news post before t0
    news_post: [
      { id: 'old-news', tenant_id: T, title: 'Old News', slug: 'old-news', summary: 'Old', status: 'published', published_date: '2026-12-18T10:00:00.000Z', created_date: '2026-12-18T10:00:00.000Z', subcategories: [] },
    ],
  });

  const sentPayloads = [];
  const fakeSend = async ({ token, payload }) => {
    sentPayloads.push({ token, payload });
    if (token === TOKEN2 && payload.kind === 'blogs') {
      return { status: 410, reason: 'Unregistered', apnsId: '' };
    }
    return { status: 200, reason: '', apnsId: randomUUID() };
  };

  // Tick 1 (t0): initializes cursors -> zero historical sends
  const firstRun = await runMobilePushWorker({ db, env: ENABLED_ENV, sendApns: fakeSend, now: () => t0 });
  assert.equal(firstRun.sent, 0);
  assert.equal(sentPayloads.length, 0);

  // Publish new items between t0 and t1
  const newTime = '2026-12-19T12:03:00.000Z';
  db.store.member_transactional_message.push({
    id: 'tx-1', tenant_id: T, member_id: M1, subject: 'Invoice Paid', from_name: 'Finance',
    label_key: 'billing', preheader: 'Receipt attached.', body_html: '', sent_at: newTime,
  });
  db.store.news_post.push({
    id: 'new-news', tenant_id: T, title: 'Breaking Update', slug: 'breaking-update',
    summary: 'Important sector news.', status: 'published', published_date: newTime, created_date: newTime, subcategories: ['Imaging'],
  });
  db.store.blog_post.push({
    id: 'new-blog', tenant_id: T, title: 'Deep Dive Blog', slug: 'deep-dive',
    summary: 'Insights from our members.', status: 'published', published_date: newTime, created_date: newTime, subcategories: [],
  });
  db.store.job_posting.push({
    id: 'new-job', tenant_id: T, title: 'Lead Physicist', company_name: 'City Hospital',
    location: 'Manchester', salary_range: '£70k', job_type: 'Full-time', description: 'Join our team.',
    status: 'active', closing_date: '2027-01-31', created_date: newTime,
  });
  // Two resources: one matches M1's 'Imaging' interest, one is 'Billing' (does NOT match M1)
  db.store.resource.push(
    { id: 'res-match', tenant_id: T, title: 'Imaging Protocol v2', description: 'Updated imaging guide.', subcategories: ['Imaging'], resource_type: 'pdf', release_date: newTime, created_date: newTime, is_public: true, status: 'active' },
    { id: 'res-nomatch', tenant_id: T, title: 'Billing FAQ', description: 'Billing guide.', subcategories: ['Billing'], resource_type: 'pdf', release_date: newTime, created_date: newTime, is_public: true, status: 'active' },
  );

  // Tick 2 (t1): delivers new items
  const secondRun = await runMobilePushWorker({ db, env: ENABLED_ENV, sendApns: fakeSend, now: () => t1 });
  assert.equal(secondRun.sent, 5); // M1 gets inbox + news + blog + job + res-match; M2's blog returns 410
  assert.equal(secondRun.deactivated, 1);

  const m1Kinds = sentPayloads.filter((s) => s.token === TOKEN1).map((s) => s.payload.kind).sort();
  assert.deepEqual(m1Kinds, ['blogs', 'inbox', 'jobs', 'news', 'resources']);

  // Verify M1 received ONLY res-match (not res-nomatch)
  const m1Res = sentPayloads.find((s) => s.token === TOKEN1 && s.payload.kind === 'resources');
  assert.equal(m1Res.payload.resourceId, 'res-match');
  assert.equal(m1Res.payload.aps.alert.subtitle, 'Resources · Imaging');

  // Verify M2 did NOT receive news, jobs, or resources (opted out / no interests), and was deactivated on 410
  const m2Kinds = sentPayloads.filter((s) => s.token === TOKEN2).map((s) => s.payload.kind);
  assert.deepEqual(m2Kinds, ['blogs']);
  const dev2 = db.store.mobile_push_device.find((d) => d.id === dev2Id);
  assert.equal(dev2.active, false);
  assert.equal(dev2.token, null);

  // Tick 3 (same t1): deduplication prevents resending any already-delivered items
  const thirdRun = await runMobilePushWorker({ db, env: ENABLED_ENV, sendApns: fakeSend, now: () => t1 });
  assert.equal(thirdRun.sent, 0);
});

test('runAnnouncementPush respects mobile_push_preference all_enabled=false / event_announcements=false', async () => {
  const claim = { id: randomUUID(), claimId: randomUUID() };
  const A = randomUUID();
  const E = randomUUID();
  const completed = [];
  let apnsCalls = 0;

  const db = createMockDb({
    mobile_push_preference: [
      { tenant_id: T, user_id: M1, all_enabled: true, event_announcements: false },
    ],
  }, async (name, args) => {
    if (name === 'event_announcement_worker_store') {
      if (args.p_action === 'claim') return { data: [claim], error: null };
      if (args.p_action === 'context') {
        return {
          data: {
            ...claim, announcementId: A, tenantId: T, userId: M1, eventId: E,
            eventType: 'complex', sessionId: 'sid-1', token: TOKEN1,
          },
          error: null,
        };
      }
      if (args.p_action === 'complete') completed.push(args.p_data);
      return { data: {}, error: null };
    }
    return { data: null, error: null };
  });

  await runAnnouncementPush({
    db,
    env: ENABLED_ENV,
    sendApns: async () => { apnsCalls++; return { status: 200, apnsId: randomUUID(), reason: '' }; },
    identity: async () => ({
      scope: { tenantId: T, userId: M1 },
      viewer: { tenantId: T, userId: M1, email: 'member@example.org' },
    }),
    ownBookings: async () => [{ status: 'confirmed' }],
  });

  assert.equal(apnsCalls, 0);
  assert.equal(completed.length, 1);
  assert.equal(completed[0].status, 'cancelled');
  assert.equal(completed[0].errorCode, 'USER_OPTED_OUT');
});

test('buildForumPushPayload produces rich APNs alert and forum deep-link keys', () => {
  const threadId = randomUUID();
  const postId = randomUUID();
  const categoryId = randomUUID();
  const groupId = randomUUID();
  const p = buildForumPushPayload({
    threadId,
    postId,
    categoryId,
    groupId,
    threadTitle: '<b>Annual Conference Ideas</b>',
    forumName: 'Scotland Community',
    authorName: 'Gina Black',
    content: '<p>Great point — let us include a workshop track.</p>',
  });

  assert.equal(p.kind, 'forums');
  assert.equal(p.version, 1);
  assert.equal(p.threadId, threadId);
  assert.equal(p.postId, postId);
  assert.equal(p.categoryId, categoryId);
  assert.equal(p.groupId, groupId);
  assert.equal(p.aps.alert.title, 'Annual Conference Ideas');
  assert.equal(p.aps.alert.subtitle, 'Scotland Community · Gina Black');
  assert.equal(p.aps.alert.body, 'Great point — let us include a workshop track.');
});

test('per-thread forum push preference mute, unmute, reset, list, and bulk clearAllMuted', async () => {
  const groupId = randomUUID();
  const catId = randomUUID();
  const th1 = randomUUID();
  const th2 = randomUUID();
  const otherTenantThread = randomUUID();

  const db = createMockDb({
    member_group: [{ id: groupId, tenant_id: T, name: 'Scotland Community' }],
    forum_category: [{ id: catId, tenant_id: T, name: 'General', group_id: groupId, is_active: true }],
    forum_thread: [
      { id: th1, tenant_id: T, category_id: catId, title: 'Thread One', is_hidden: false, last_post_at: '2026-12-21T10:00:00Z' },
      { id: th2, tenant_id: T, category_id: catId, title: 'Thread Two', is_hidden: false, last_post_at: '2026-12-21T11:00:00Z' },
      { id: otherTenantThread, tenant_id: randomUUID(), category_id: catId, title: 'Other Tenant', is_hidden: false },
    ],
  });
  const viewer = makeViewer();

  // Cross-tenant thread is rejected with 404
  await assert.rejects(
    () => setMobileForumThreadPreference(db, viewer, { threadId: otherTenantThread, enabled: false }),
    (err) => err.status === 404,
  );

  // Mute th1 via muted: true convenience alias
  const mutedRes = await setMobileForumThreadPreference(db, viewer, { threadId: th1, muted: true });
  assert.equal(mutedRes.muted, true);
  assert.equal(mutedRes.enabled, false);
  assert.equal(mutedRes.override, 'muted');
  assert.equal(mutedRes.effectiveEnabled, false);
  assert.equal(mutedRes.mutedForumThreadCount, 1);

  // Default muted list returns th1 with enriched group/category metadata
  const listRes = await getMobileForumThreadPreferences(db, viewer, {});
  assert.equal(listRes.items.length, 1);
  assert.equal(listRes.items[0].threadId, th1);
  assert.equal(listRes.items[0].groupId, groupId);
  assert.equal(listRes.items[0].groupName, 'Scotland Community');
  assert.equal(listRes.items[0].muted, true);

  // Batch lookup returns both th1 (muted) and th2 (default / effectiveEnabled true)
  const batchLookup = await getMobileForumThreadPreferences(db, viewer, { threadIds: `${th1},${th2}` });
  assert.equal(batchLookup.items.length, 2);
  assert.equal(batchLookup.items.find((i) => i.threadId === th1).override, 'muted');
  assert.equal(batchLookup.items.find((i) => i.threadId === th2).override, 'default');
  assert.equal(batchLookup.items.find((i) => i.threadId === th2).effectiveEnabled, true);

  // Bulk mute both threads
  const bulkRes = await bulkSetMobileForumThreadPreferences(db, viewer, {
    threadIds: [th1, th2],
    enabled: false,
  });
  assert.equal(bulkRes.updatedCount, 2);
  assert.equal(bulkRes.mutedForumThreadCount, 2);

  // Clear all muted in one tap
  const clearRes = await bulkSetMobileForumThreadPreferences(db, viewer, { clearAllMuted: true });
  assert.equal(clearRes.clearedAllMuted, true);
  assert.equal(clearRes.mutedForumThreadCount, 0);

  // Preferences endpoint reflects mutedForumThreadCount = 0 and topics.forums = true
  const prefs = await getMobileNotificationPreferences(db, ENABLED_ENV, viewer);
  assert.equal(prefs.preferences.topics.forums, true);
  assert.equal(prefs.mutedForumThreadCount, 0);
});

test('runMobilePushWorker dispatches forum replies, excludes author, enforces per-thread mute and group roles', async () => {
  const M3 = randomUUID();
  const M4 = randomUUID();
  const G1 = randomUUID();
  const FC1 = randomUUID();
  const TH_MUTED = randomUUID();
  const TH_OPEN = randomUUID();
  const POST_ON_MUTED = randomUUID();
  const POST_ON_OPEN = randomUUID();
  const D1 = randomUUID();
  const D2 = randomUUID();
  const D3 = randomUUID();
  const D4 = randomUUID();
  const past = new Date(Date.now() - 60_000).toISOString();
  const nowIso = new Date().toISOString();

  const db = createMockDb({
    role: [{ id: R1, tenant_id: T, excluded_features: [], is_admin: false }],
    member: [
      { id: M1, tenant_id: T, role_id: R1, first_name: 'Alice', last_name: 'Author', member_excluded_features: [] },
      { id: M2, tenant_id: T, role_id: R1, first_name: 'Bob', last_name: 'Muted', member_excluded_features: [] },
      { id: M3, tenant_id: T, role_id: R1, first_name: 'Carol', last_name: 'Outsider', member_excluded_features: [] },
      { id: M4, tenant_id: T, role_id: R1, first_name: 'Dan', last_name: 'ForumsOff', member_excluded_features: [] },
    ],
    mobile_push_preference: [
      { tenant_id: T, user_id: M1, all_enabled: true, forums: true },
      { tenant_id: T, user_id: M2, all_enabled: true, forums: true },
      { tenant_id: T, user_id: M3, all_enabled: true, forums: true },
      { tenant_id: T, user_id: M4, all_enabled: true, forums: false },
    ],
    mobile_push_forum_thread_preference: [
      // M2 silenced TH_MUTED, but did NOT silence TH_OPEN
      { tenant_id: T, user_id: M2, member_id: M2, thread_id: TH_MUTED, enabled: false },
    ],
    mobile_push_cursor: [
      { tenant_id: T, source_key: 'inbox_campaign', last_checked_at: past },
      { tenant_id: T, source_key: 'inbox_transactional', last_checked_at: past },
      { tenant_id: T, source_key: 'inbox_project', last_checked_at: past },
      { tenant_id: T, source_key: 'news', last_checked_at: past },
      { tenant_id: T, source_key: 'blogs', last_checked_at: past },
      { tenant_id: T, source_key: 'jobs', last_checked_at: past },
      { tenant_id: T, source_key: 'resources', last_checked_at: past },
      { tenant_id: T, source_key: 'forums', last_checked_at: past },
    ],
    member_group: [
      { id: G1, tenant_id: T, name: 'Leaders Group', is_active: true, forum_enabled: true, access_closes_at: null },
    ],
    member_group_assignment: [
      { tenant_id: T, group_id: G1, member_id: M1, guest_id: null, group_role: 'Chair', expires_at: null },
      { tenant_id: T, group_id: G1, member_id: M2, guest_id: null, group_role: 'Chair', expires_at: null },
      // M3 is NOT in G1
      { tenant_id: T, group_id: G1, member_id: M4, guest_id: null, group_role: 'Chair', expires_at: null },
    ],
    forum_category: [
      { id: FC1, tenant_id: T, name: 'Chairs Forum', group_id: G1, is_active: true, allowed_group_roles: ['Chair'] },
    ],
    forum_thread: [
      { id: TH_MUTED, tenant_id: T, category_id: FC1, title: 'Noisy Thread', is_hidden: false },
      { id: TH_OPEN, tenant_id: T, category_id: FC1, title: 'Important Thread', is_hidden: false },
    ],
    forum_post: [
      { id: POST_ON_MUTED, tenant_id: T, thread_id: TH_MUTED, content: 'Reply on muted thread', created_by: M1, created_by_type: 'member', is_hidden: false, is_deleted: false, created_at: nowIso },
      { id: POST_ON_OPEN, tenant_id: T, thread_id: TH_OPEN, content: 'Reply on open thread', created_by: M1, created_by_type: 'member', is_hidden: false, is_deleted: false, created_at: nowIso },
    ],
  }, async (name) => {
    if (name === 'mobile_push_active_devices') {
      return {
        data: [
          { id: D1, tenant_id: T, user_id: M1, member_id: M1, token: TOKEN1, platform: 'ios' },
          { id: D2, tenant_id: T, user_id: M2, member_id: M2, token: TOKEN2, platform: 'ios' },
          { id: D3, tenant_id: T, user_id: M3, member_id: M3, token: 'c'.repeat(64), platform: 'ios' },
          { id: D4, tenant_id: T, user_id: M4, member_id: M4, token: 'd'.repeat(64), platform: 'ios' },
        ],
        error: null,
      };
    }
    return { data: [], error: null };
  });

  const sent = [];
  const res = await runMobilePushWorker({
    db,
    env: ENABLED_ENV,
    sendApns: async ({ token, payload }) => {
      sent.push({ token, payload });
      return { status: 200, apnsId: randomUUID(), reason: '' };
    },
  });

  assert.equal(res.sent, 1);
  // Only M2 receives ONLY POST_ON_OPEN:
  // - M1 is the author (excluded)
  // - M2 muted TH_MUTED (excluded for POST_ON_MUTED, delivered for POST_ON_OPEN)
  // - M3 is not a member of G1 (excluded)
  // - M4 disabled topics.forums (excluded)
  assert.equal(sent.length, 1);
  assert.equal(sent[0].token, TOKEN2);
  assert.equal(sent[0].payload.kind, 'forums');
  assert.equal(sent[0].payload.threadId, TH_OPEN);
  assert.equal(sent[0].payload.postId, POST_ON_OPEN);
  assert.equal(sent[0].payload.groupId, G1);
});

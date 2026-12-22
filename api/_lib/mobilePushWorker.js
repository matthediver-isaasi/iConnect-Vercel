import { timingSafeEqual } from 'node:crypto';
import { isArticlePublished } from '../../shared/articlePublication.js';
import { isResourceReleased } from '../../shared/resourceRelease.js';
import { pushConfiguration } from './eventAnnouncements.js';
import { createApnsHttp2Sender, clearApnsJwtCache } from './eventAnnouncementPush.js';
import {
  buildInboxPushPayload,
  buildNewsPushPayload,
  buildBlogPushPayload,
  buildJobPushPayload,
  buildResourcePushPayload,
  buildForumPushPayload,
  buildLearningPushPayload,
} from './mobilePushPayloads.js';
import {
  MOBILE_INBOX_FEATURE,
  MOBILE_NEWS_FEATURE,
  MOBILE_BLOGS_FEATURE,
  MOBILE_JOB_BOARD_FEATURE,
  MOBILE_RESOURCES_FEATURE,
  MOBILE_MEMBER_GROUPS_FEATURE,
  MOBILE_LEARNING_CATALOGUE_FEATURE,
  MOBILE_LEARNING_MY_LEARNING_FEATURE,
} from './mobileAccess.js';
import { isResourceExcluded } from './roleVisibility.js';
import {
  readTenantMobileNavigationRow,
  mergeTenantNavigationConfig,
  isMobileDestinationEnabledInConfig,
} from './mobileNavigation.js';
import {
  computeHiddenSubcategories,
  isResourceHiddenByCategories,
} from './resourceCategoryAccess.js';
import { resolveTransactionalInboxLabel } from './transactionalInbox.js';
import { campaignInboxRecipients } from './campaignInbox.js';

const CURSOR_OVERLAP_MS = 2 * 60 * 1000; // 2-minute overlap window; deduped by mobile_push_delivery
const MAX_ITEMS_PER_SOURCE = 25;

const SOURCE_KEYS = Object.freeze([
  'inbox_campaign',
  'inbox_transactional',
  'inbox_project',
  'news',
  'blogs',
  'jobs',
  'resources',
  'forums',
  'learning_drip',
  'learning_assessment',
]);

function isSchemaMissing(error) {
  return Boolean(error && ['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code));
}

function isJobOpen(job, nowMs) {
  if (!job || job.status !== 'active') return false;
  for (const field of ['closing_date', 'expiry_date']) {
    if (!job[field]) continue;
    const raw = String(job[field]);
    const datePart = raw.split('T')[0];
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
    const cutoff = m
      ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1) - 1
      : Date.parse(raw);
    if (Number.isFinite(cutoff) && cutoff < nowMs) return false;
  }
  return true;
}

/**
 * Pure helper: determine whether a resource matches a member's saved areas of interest
 * (from member_resource_category joined with active resource_category).
 * Returns the first matched interest subcategory/category label, or null if no match.
 */
export function matchResourceToMemberInterests(resource, interestSubcategories, hiddenSubcategories = new Set()) {
  if (!interestSubcategories || interestSubcategories.size === 0) return null;
  const resourceSubs = (Array.isArray(resource?.subcategories) ? resource.subcategories : [])
    .filter((s) => typeof s === 'string' && s.trim() && !hiddenSubcategories.has(s));
  for (const sub of resourceSubs) {
    if (interestSubcategories.has(sub.trim())) {
      return sub.trim();
    }
  }
  return null;
}

function buildMemberInterestSet(selections, resourceCategoriesById) {
  const set = new Set();
  for (const sel of selections || []) {
    const cat = resourceCategoriesById.get(sel.resource_category_id);
    if (!cat) continue;
    const sub = typeof sel.subcategory_name === 'string' && sel.subcategory_name.trim()
      ? sel.subcategory_name.trim()
      : null;
    if (sub) {
      set.add(sub);
    } else {
      const catSubs = Array.isArray(cat.subcategories) ? cat.subcategories : [];
      if (catSubs.length > 0) {
        for (const s of catSubs) {
          if (typeof s === 'string' && s.trim()) set.add(s.trim());
        }
      } else if (typeof cat.name === 'string' && cat.name.trim()) {
        set.add(cat.name.trim());
      }
    }
  }
  return set;
}

async function getOrInitCursor(db, tenantId, sourceKey, nowIso) {
  const { data, error } = await db
    .from('mobile_push_cursor')
    .select('last_checked_at')
    .eq('tenant_id', tenantId)
    .eq('source_key', sourceKey)
    .maybeSingle();
  if (error) throw error;
  if (!data?.last_checked_at) {
    // First sight: initialize cursor to now so historical items are never pushed.
    await db
      .from('mobile_push_cursor')
      .upsert(
        { tenant_id: tenantId, source_key: sourceKey, last_checked_at: nowIso, updated_at: nowIso },
        { onConflict: 'tenant_id,source_key' },
      );
    return null;
  }
  const ts = Date.parse(data.last_checked_at);
  return Number.isFinite(ts) ? new Date(ts - CURSOR_OVERLAP_MS).toISOString() : null;
}

async function advanceCursor(db, tenantId, sourceKey, nowIso) {
  await db
    .from('mobile_push_cursor')
    .upsert(
      { tenant_id: tenantId, source_key: sourceKey, last_checked_at: nowIso, updated_at: nowIso },
      { onConflict: 'tenant_id,source_key' },
    );
}

async function loadTenantContext(db, tenantId, devices) {
  const userIds = [...new Set(devices.map((d) => String(d.user_id)))];
  const memberIds = [...new Set(devices.map((d) => d.member_id).filter(Boolean))];

  const [
    navRow,
    prefsRes,
    membersRes,
    rolesRes,
    categoriesRes,
    interestsRes,
    settingsRes,
  ] = await Promise.all([
    readTenantMobileNavigationRow(db, tenantId),
    db
      .from('mobile_push_preference')
      .select('user_id, all_enabled, event_announcements, inbox, news, blogs, jobs, resources, forums, learning')
      .eq('tenant_id', tenantId)
      .in('user_id', userIds)
      .then((res) => {
        if (res.error && ['42703', 'PGRST204'].includes(res.error.code)) {
          return db
            .from('mobile_push_preference')
            .select('user_id, all_enabled, event_announcements, inbox, news, blogs, jobs, resources, forums')
            .eq('tenant_id', tenantId)
            .in('user_id', userIds);
        }
        return res;
      }),
    memberIds.length > 0
      ? db
        .from('member')
        .select('id, role_id, member_excluded_features, identity_id, status')
        .eq('tenant_id', tenantId)
        .in('id', memberIds)
      : Promise.resolve({ data: [], error: null }),
    db
      .from('role')
      .select('id, excluded_features, is_admin')
      .eq('tenant_id', tenantId),
    db
      .from('resource_category')
      .select('id, name, subcategories, is_active, applies_to_content_types, excluded_role_ids, subcategory_excluded_role_ids')
      .eq('tenant_id', tenantId)
      .eq('is_active', true),
    memberIds.length > 0
      ? db
        .from('member_resource_category')
        .select('member_id, resource_category_id, subcategory_name')
        .in('member_id', memberIds)
      : Promise.resolve({ data: [], error: null }),
    db
      .from('system_settings')
      .select('setting_key, setting_value')
      .eq('tenant_id', tenantId)
      .in('setting_key', ['article_display_name']),
  ]);

  const navConfig = mergeTenantNavigationConfig(navRow);
  const prefsByUser = new Map((prefsRes.data || []).map((p) => [String(p.user_id), p]));
  const membersById = new Map((membersRes.data || []).map((m) => [m.id, m]));
  const rolesById = new Map((rolesRes.data || []).map((r) => [r.id, r]));

  const allCategories = categoriesRes.data || [];
  const categoriesFor = (contentType) =>
    allCategories.filter((c) => Array.isArray(c.applies_to_content_types) && c.applies_to_content_types.includes(contentType));

  const resourceCats = categoriesFor('Resources');
  const resourceCatsById = new Map(resourceCats.map((c) => [c.id, c]));

  const interestsByMember = new Map();
  for (const row of interestsRes.data || []) {
    let list = interestsByMember.get(row.member_id);
    if (!list) {
      list = [];
      interestsByMember.set(row.member_id, list);
    }
    list.push(row);
  }

  const interestSetsByMember = new Map();
  for (const memberId of memberIds) {
    interestSetsByMember.set(
      memberId,
      buildMemberInterestSet(interestsByMember.get(memberId) || [], resourceCatsById),
    );
  }

  const articleDisplayNameRow = (settingsRes.data || []).find((s) => s.setting_key === 'article_display_name');
  const articleDisplayName = typeof articleDisplayNameRow?.setting_value === 'string' && articleDisplayNameRow.setting_value.trim()
    ? articleDisplayNameRow.setting_value.trim()
    : 'Blogs';

  // Enrich each device with computed permissions & preferences.
  const enrichedDevices = devices.map((device) => {
    const pref = prefsByUser.get(String(device.user_id)) || null;
    const allEnabled = !pref || pref.all_enabled !== false;
    const member = device.member_id ? membersById.get(device.member_id) : null;
    const role = member?.role_id ? rolesById.get(member.role_id) : null;
    const isPrivileged = !device.member_id || role?.is_admin === true;
    const exclusions = [
      ...(Array.isArray(role?.excluded_features) ? role.excluded_features : []),
      ...(Array.isArray(member?.member_excluded_features) ? member.member_excluded_features : []),
    ];
    const hasMemberRole = Boolean(member && role);

    const canTopic = (topicKey, navKey, featureKey, requireMember = false) => {
      if (!allEnabled) return false;
      if (pref && pref[topicKey] === false) return false;
      if (!isMobileDestinationEnabledInConfig(navConfig, navKey)) return false;
      if (requireMember && !member) return false;
      if (member) {
        if (!hasMemberRole) return false;
        if (isResourceExcluded(exclusions, featureKey)) return false;
      }
      return true;
    };

    return {
      ...device,
      member,
      roleId: member?.role_id || null,
      identityId: member?.identity_id || null,
      isPrivileged,
      interests: device.member_id ? (interestSetsByMember.get(device.member_id) || new Set()) : new Set(),
      eligible: {
        inbox: canTopic('inbox', 'inbox', MOBILE_INBOX_FEATURE, true),
        news: canTopic('news', 'news', MOBILE_NEWS_FEATURE, false),
        blogs: canTopic('blogs', 'blogs', MOBILE_BLOGS_FEATURE, false),
        jobs: canTopic('jobs', 'job_board', MOBILE_JOB_BOARD_FEATURE, false),
        resources: canTopic('resources', 'resources', MOBILE_RESOURCES_FEATURE, false),
        forums: canTopic('forums', 'member_groups', MOBILE_MEMBER_GROUPS_FEATURE, false),
        learning: Boolean(
          allEnabled
          && (!pref || pref.learning !== false)
          && isMobileDestinationEnabledInConfig(navConfig, 'learning')
          && member
          && hasMemberRole
          && (!isResourceExcluded(exclusions, MOBILE_LEARNING_CATALOGUE_FEATURE)
            || !isResourceExcluded(exclusions, MOBILE_LEARNING_MY_LEARNING_FEATURE)),
        ),
      },
    };
  });

  return {
    devices: enrichedDevices,
    categories: {
      news: categoriesFor('News'),
      blogs: categoriesFor('Articles'),
      resources: resourceCats,
    },
    articleDisplayName,
  };
}

async function deliverPush({ db, sender, tenantId, topic, sourceId, device, payload, now }) {
  // Reserve delivery slot (idempotency & dedup across overlapping cron windows).
  const { data: inserted, error: insertErr } = await db
    .from('mobile_push_delivery')
    .insert({
      tenant_id: tenantId,
      topic,
      source_id: String(sourceId),
      device_id: device.id,
      user_id: String(device.user_id),
      status: 'queued',
      attempts: 1,
    })
    .select('id')
    .single();

  if (insertErr) {
    // 23505 = unique violation -> already delivered or attempted for this device.
    if (insertErr.code === '23505') return 'duplicate';
    return 'error';
  }

  try {
    const response = await sender.send({ token: device.token, payload });
    const status = Number(response?.status);
    const reason = typeof response?.reason === 'string' ? response.reason : '';

    if (status === 200) {
      await db
        .from('mobile_push_delivery')
        .update({
          status: 'sent',
          apns_id: response.apnsId || null,
          sent_at: new Date(now()).toISOString(),
        })
        .eq('id', inserted.id);
      return 'sent';
    }

    if (status === 410 || (status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic'))) {
      await Promise.all([
        db
          .from('mobile_push_device')
          .update({ active: false, token: null, updated_at: new Date(now()).toISOString() })
          .eq('id', device.id),
        db
          .from('mobile_push_delivery')
          .update({ status: 'failed', error_code: 'DeviceNotRegistered' })
          .eq('id', inserted.id),
      ]);
      return 'deactivated';
    }

    if (status === 403) {
      clearApnsJwtCache();
    }

    await db
      .from('mobile_push_delivery')
      .update({
        status: 'failed',
        error_code: reason || `APNS_HTTP_${status || 'ERR'}`,
      })
      .eq('id', inserted.id);
    return 'failed';
  } catch {
    await db
      .from('mobile_push_delivery')
      .update({ status: 'failed', error_code: 'TRANSPORT_ERROR' })
      .eq('id', inserted.id);
    return 'failed';
  }
}

export async function runMobilePushWorker({
  db,
  env = process.env,
  sendApns,
  now = Date.now,
  maxDurationMs = 25000,
} = {}) {
  const config = pushConfiguration(env);
  if (!config.configured) return { enabled: false, reason: 'not_configured', sent: 0 };

  const { data: activeDevices, error: devErr } = await db.rpc('mobile_push_active_devices', {
    p_environment: config.environment,
    p_application: config.applicationId,
  });

  if (devErr) {
    if (isSchemaMissing(devErr)) {
      return { enabled: false, reason: 'not_installed', sent: 0 };
    }
    throw devErr;
  }

  const devicesList = Array.isArray(activeDevices) ? activeDevices : [];
  if (devicesList.length === 0) {
    return { enabled: true, tenants: 0, sent: 0, failed: 0 };
  }

  const byTenant = new Map();
  for (const dev of devicesList) {
    let arr = byTenant.get(dev.tenant_id);
    if (!arr) {
      arr = [];
      byTenant.set(dev.tenant_id, arr);
    }
    arr.push(dev);
  }

  const sender = sendApns ? { send: sendApns, close() {} } : createApnsHttp2Sender(config, { now });
  const deadline = now() + maxDurationMs;
  const nowDate = new Date(now());
  const nowIso = nowDate.toISOString();

  let sent = 0;
  let failed = 0;
  let deactivated = 0;

  const trackOutcome = (outcome) => {
    if (outcome === 'sent') sent++;
    else if (outcome === 'deactivated') { failed++; deactivated++; }
    else if (outcome === 'failed') failed++;
  };

  try {
    for (const [tenantId, rawDevices] of byTenant.entries()) {
      if (now() >= deadline) break;

      const ctx = await loadTenantContext(db, tenantId, rawDevices);

      // 1. Inbox: Campaign messages
      const inboxDevices = ctx.devices.filter((d) => d.eligible.inbox && d.member_id);
      if (inboxDevices.length > 0 && now() < deadline) {
        const inboxMemberIds = [...new Set(inboxDevices.map((d) => d.member_id))];
        const devicesByMember = new Map();
        for (const d of inboxDevices) {
          let arr = devicesByMember.get(d.member_id);
          if (!arr) { arr = []; devicesByMember.set(d.member_id, arr); }
          arr.push(d);
        }

        // 1a. Campaign inbox recipients
        const campSince = await getOrInitCursor(db, tenantId, 'inbox_campaign', nowIso);
        if (campSince) {
          const { data: campRows } = await campaignInboxRecipients(db)
            .select('id, member_id, inbox_subject, sent_at, inbox_published_at, email_campaign!inner(id, tenant_id, subject, from_name, preheader, name)')
            .eq('email_campaign.tenant_id', tenantId)
            .in('member_id', inboxMemberIds)
            .gte('sent_at', campSince)
            .order('sent_at', { ascending: false })
            .limit(MAX_ITEMS_PER_SOURCE * 4);

          for (const row of campRows || []) {
            if (now() >= deadline) break;
            const camp = row.email_campaign || {};
            const payload = buildInboxPushPayload({
              messageId: row.id,
              source: 'campaign',
              subject: row.inbox_subject || camp.subject || camp.name || '',
              fromName: camp.from_name || '',
              label: 'Inbox',
              preheader: camp.preheader || '',
            });
            for (const device of devicesByMember.get(row.member_id) || []) {
              if (now() >= deadline) break;
              trackOutcome(await deliverPush({
                db, sender, tenantId, topic: 'inbox', sourceId: `campaign:${row.id}`, device, payload, now,
              }));
            }
          }
          await advanceCursor(db, tenantId, 'inbox_campaign', nowIso);
        }

        // 1b. Transactional inbox messages
        const txSince = await getOrInitCursor(db, tenantId, 'inbox_transactional', nowIso);
        if (txSince && now() < deadline) {
          const { data: txRows } = await db
            .from('member_transactional_message')
            .select('id, member_id, subject, preheader, body_html, from_name, label_key, sent_at')
            .eq('tenant_id', tenantId)
            .in('member_id', inboxMemberIds)
            .gte('sent_at', txSince)
            .order('sent_at', { ascending: false })
            .limit(MAX_ITEMS_PER_SOURCE * 4);

          for (const row of txRows || []) {
            if (now() >= deadline) break;
            const label = resolveTransactionalInboxLabel(row.label_key, null);
            const payload = buildInboxPushPayload({
              messageId: row.id,
              source: 'transactional',
              subject: row.subject || '',
              fromName: row.from_name || '',
              label,
              preheader: row.preheader || '',
              bodyHtml: row.body_html || '',
            });
            for (const device of devicesByMember.get(row.member_id) || []) {
              if (now() >= deadline) break;
              trackOutcome(await deliverPush({
                db, sender, tenantId, topic: 'inbox', sourceId: `transactional:${row.id}`, device, payload, now,
              }));
            }
          }
          await advanceCursor(db, tenantId, 'inbox_transactional', nowIso);
        }

        // 1c. Project mention inbox messages
        const identityIds = [...new Set(inboxDevices.map((d) => d.identityId).filter(Boolean))];
        if (identityIds.length > 0 && now() < deadline) {
          const projSince = await getOrInitCursor(db, tenantId, 'inbox_project', nowIso);
          if (projSince) {
            const { data: projRows } = await db
              .from('project_mention_inbox_visible')
              .select('id, recipient_id, board_name, card_title, author_name, content, created_at')
              .eq('tenant_id', tenantId)
              .in('recipient_id', identityIds)
              .gte('created_at', projSince)
              .order('created_at', { ascending: false })
              .limit(MAX_ITEMS_PER_SOURCE * 4);

            const devicesByIdentity = new Map();
            for (const d of inboxDevices) {
              if (!d.identityId) continue;
              let arr = devicesByIdentity.get(d.identityId);
              if (!arr) { arr = []; devicesByIdentity.set(d.identityId, arr); }
              arr.push(d);
            }

            for (const row of projRows || []) {
              if (now() >= deadline) break;
              const payload = buildInboxPushPayload({
                messageId: row.id,
                source: 'project',
                subject: `Mentioned in ${row.card_title || 'a card'}`,
                fromName: row.author_name || 'Board member',
                label: row.board_name || 'Project mentions',
                preheader: row.content || '',
              });
              for (const device of devicesByIdentity.get(row.recipient_id) || []) {
                if (now() >= deadline) break;
                trackOutcome(await deliverPush({
                  db, sender, tenantId, topic: 'inbox', sourceId: `project:${row.id}`, device, payload, now,
                }));
              }
            }
            await advanceCursor(db, tenantId, 'inbox_project', nowIso);
          }
        }
      }

      // 2. News
      const newsDevices = ctx.devices.filter((d) => d.eligible.news);
      if (newsDevices.length > 0 && now() < deadline) {
        const newsSince = await getOrInitCursor(db, tenantId, 'news', nowIso);
        if (newsSince) {
          const { data: posts, error: newsError } = await db
            .from('news_post')
            .select('id, title, slug, summary, content, subcategories, status, published_date')
            .eq('tenant_id', tenantId)
            .eq('status', 'published')
            .gte('published_date', newsSince)
            .order('published_date', { ascending: false, nullsFirst: false })
            .limit(MAX_ITEMS_PER_SOURCE);

          if (newsError) {
            console.error('[mobile-push] news_post query failed:', newsError.message || newsError);
          } else {
            const livePosts = (posts || []).filter((p) => {
              if (!p.published_date) return true;
              const ts = Date.parse(p.published_date);
              return Number.isFinite(ts) && ts <= nowDate.getTime();
            });

            for (const post of livePosts) {
              if (now() >= deadline) break;
              for (const device of newsDevices) {
                if (now() >= deadline) break;
                const hidden = computeHiddenSubcategories(ctx.categories.news, {
                  roleId: device.roleId,
                  isGuest: false,
                  isPrivileged: device.isPrivileged,
                });
                if (isResourceHiddenByCategories(post.subcategories, hidden)) continue;
                const visibleSubs = (Array.isArray(post.subcategories) ? post.subcategories : [])
                  .filter((s) => typeof s === 'string' && s.trim() && !hidden.has(s));
                const payload = buildNewsPushPayload({
                  postId: post.id,
                  slug: post.slug,
                  title: post.title,
                  summary: post.summary,
                  content: post.content,
                  subcategory: visibleSubs[0] || '',
                });
                trackOutcome(await deliverPush({
                  db, sender, tenantId, topic: 'news', sourceId: post.id, device, payload, now,
                }));
              }
            }
            await advanceCursor(db, tenantId, 'news', nowIso);
          }
        }
      }

      // 3. Blogs / Articles
      const blogDevices = ctx.devices.filter((d) => d.eligible.blogs);
      if (blogDevices.length > 0 && now() < deadline) {
        const blogSince = await getOrInitCursor(db, tenantId, 'blogs', nowIso);
        if (blogSince) {
          const { data: posts, error: blogError } = await db
            .from('blog_post')
            .select('id, title, slug, summary, content, subcategories, status, published_date')
            .eq('tenant_id', tenantId)
            .eq('status', 'published')
            .gte('published_date', blogSince)
            .order('published_date', { ascending: false, nullsFirst: false })
            .limit(MAX_ITEMS_PER_SOURCE);

          if (blogError) {
            console.error('[mobile-push] blog_post query failed:', blogError.message || blogError);
          } else {
            const livePosts = (posts || []).filter((p) => isArticlePublished(p, nowDate));

            for (const post of livePosts) {
              if (now() >= deadline) break;
              for (const device of blogDevices) {
                if (now() >= deadline) break;
                const hidden = computeHiddenSubcategories(ctx.categories.blogs, {
                  roleId: device.roleId,
                  isGuest: false,
                  isPrivileged: device.isPrivileged,
                });
                if (isResourceHiddenByCategories(post.subcategories, hidden)) continue;
                const payload = buildBlogPushPayload({
                  postId: post.id,
                  slug: post.slug,
                  title: post.title,
                  summary: post.summary,
                  content: post.content,
                  displayName: ctx.articleDisplayName,
                });
                trackOutcome(await deliverPush({
                  db, sender, tenantId, topic: 'blogs', sourceId: post.id, device, payload, now,
                }));
              }
            }
            await advanceCursor(db, tenantId, 'blogs', nowIso);
          }
        }
      }

      // 4. Jobs
      const jobDevices = ctx.devices.filter((d) => d.eligible.jobs);
      if (jobDevices.length > 0 && now() < deadline) {
        const jobSince = await getOrInitCursor(db, tenantId, 'jobs', nowIso);
        if (jobSince) {
          const { data: jobs } = await db
            .from('job_posting')
            .select('id, title, description, company_name, location, salary_range, job_type, status, closing_date, expiry_date, created_date')
            .eq('tenant_id', tenantId)
            .eq('status', 'active')
            .gte('created_date', jobSince)
            .order('created_date', { ascending: false })
            .limit(MAX_ITEMS_PER_SOURCE);

          const openJobs = (jobs || []).filter((j) => isJobOpen(j, nowDate.getTime()));

          for (const job of openJobs) {
            if (now() >= deadline) break;
            const payload = buildJobPushPayload({
              jobId: job.id,
              title: job.title,
              companyName: job.company_name,
              location: job.location,
              salaryRange: job.salary_range,
              jobType: job.job_type,
              description: job.description,
            });
            for (const device of jobDevices) {
              if (now() >= deadline) break;
              trackOutcome(await deliverPush({
                db, sender, tenantId, topic: 'jobs', sourceId: job.id, device, payload, now,
              }));
            }
          }
          await advanceCursor(db, tenantId, 'jobs', nowIso);
        }
      }

      // 5. Resources (ONLY for categories the member has selected as areas of interest)
      const resourceDevices = ctx.devices.filter((d) => d.eligible.resources && d.interests.size > 0);
      if (resourceDevices.length > 0 && now() < deadline) {
        const resSince = await getOrInitCursor(db, tenantId, 'resources', nowIso);
        if (resSince) {
          const { data: resources, error: resError } = await db
            .from('resource')
            .select('id, title, description, subcategories, resource_type, release_date, is_public, allowed_role_ids, status, linked_events, member_group_id')
            .eq('tenant_id', tenantId)
            .eq('status', 'active')
            .gte('release_date', resSince)
            .order('release_date', { ascending: false, nullsFirst: false })
            .limit(MAX_ITEMS_PER_SOURCE);

          if (resError) {
            console.error('[mobile-push] resource query failed:', resError.message || resError);
          } else {
            const liveResources = (resources || []).filter((r) => isResourceReleased(r, nowDate));

            for (const resource of liveResources) {
              if (now() >= deadline) break;
              for (const device of resourceDevices) {
                if (now() >= deadline) break;
                // Skip private group-scoped or event-locked resources for non-privileged viewers.
                if (!device.isPrivileged) {
                  if (resource.member_group_id) continue;
                  if (Array.isArray(resource.linked_events) && resource.linked_events.length > 0) continue;
                  if (!resource.is_public) {
                    const allowedRoles = Array.isArray(resource.allowed_role_ids) ? resource.allowed_role_ids : [];
                    if (allowedRoles.length > 0 && (!device.roleId || !allowedRoles.includes(device.roleId))) {
                      continue;
                    }
                  }
                }
                const hidden = computeHiddenSubcategories(ctx.categories.resources, {
                  roleId: device.roleId,
                  isGuest: false,
                  isPrivileged: device.isPrivileged,
                });
                if (isResourceHiddenByCategories(resource.subcategories, hidden)) continue;

                const matchedCategory = matchResourceToMemberInterests(resource, device.interests, hidden);
                if (!matchedCategory) continue;

                const payload = buildResourcePushPayload({
                  resourceId: resource.id,
                  title: resource.title,
                  description: resource.description,
                  matchedCategory,
                  resourceType: resource.resource_type,
                });
                trackOutcome(await deliverPush({
                  db, sender, tenantId, topic: 'resources', sourceId: resource.id, device, payload, now,
                }));
              }
            }
            await advanceCursor(db, tenantId, 'resources', nowIso);
          }
        }
      }

      // 6. Forums (respects module-level topics.forums AND per-thread mute overrides)
      const forumDevices = ctx.devices.filter((d) => d.eligible.forums);
      if (forumDevices.length > 0 && now() < deadline) {
        let forumSince = null;
        try {
          forumSince = await getOrInitCursor(db, tenantId, 'forums', nowIso);
        } catch (cursorErr) {
          // Tolerate pre-migration CHECK constraint before 'forums' is installed on mobile_push_cursor
          if (!['23514', '42P01', 'PGRST205'].includes(cursorErr?.code)) throw cursorErr;
        }
        if (forumSince) {
          const { data: posts } = await db
            .from('forum_post')
            .select('id, thread_id, content, created_by, created_by_type, is_hidden, is_deleted, created_at')
            .eq('tenant_id', tenantId)
            .gte('created_at', forumSince)
            .order('created_at', { ascending: false })
            .limit(MAX_ITEMS_PER_SOURCE);

          const visiblePosts = (posts || []).filter(
            (p) => p.is_hidden !== true && p.is_deleted !== true,
          );

          if (visiblePosts.length > 0) {
            const threadIds = [...new Set(visiblePosts.map((p) => p.thread_id).filter(Boolean))];
            const forumUserIds = [...new Set(forumDevices.map((d) => String(d.user_id)))];
            const authorMemberIds = [...new Set(
              visiblePosts
                .filter((p) => p.created_by && p.created_by_type !== 'tenant_user')
                .map((p) => p.created_by),
            )];

            const [threadsRes, threadPrefsRes, authorsRes] = await Promise.all([
              db
                .from('forum_thread')
                .select('id, category_id, title, is_hidden')
                .eq('tenant_id', tenantId)
                .in('id', threadIds),
              db
                .from('mobile_push_forum_thread_preference')
                .select('user_id, thread_id, enabled')
                .eq('tenant_id', tenantId)
                .in('thread_id', threadIds)
                .in('user_id', forumUserIds),
              authorMemberIds.length > 0
                ? db
                  .from('member')
                  .select('id, first_name, last_name')
                  .eq('tenant_id', tenantId)
                  .in('id', authorMemberIds)
                : Promise.resolve({ data: [], error: null }),
            ]);

            const threadsById = new Map(
              (threadsRes.data || [])
                .filter((t) => t.is_hidden !== true)
                .map((t) => [t.id, t]),
            );

            // Map<"userId:threadId", boolean>
            const threadPrefByUserThread = new Map();
            if (!threadPrefsRes.error) {
              for (const row of threadPrefsRes.data || []) {
                if (typeof row.enabled === 'boolean') {
                  threadPrefByUserThread.set(`${row.user_id}:${row.thread_id}`, row.enabled);
                }
              }
            }

            const authorNameById = new Map();
            for (const m of authorsRes.data || []) {
              const name = [m.first_name, m.last_name].filter(Boolean).join(' ').trim();
              if (name) authorNameById.set(m.id, name);
            }

            const catIds = [...new Set(
              [...threadsById.values()].map((t) => t.category_id).filter(Boolean),
            )];
            const catsById = new Map();
            const groupIds = new Set();

            if (catIds.length > 0) {
              const { data: cats } = await db
                .from('forum_category')
                .select('id, name, group_id, is_active, allowed_group_roles')
                .eq('tenant_id', tenantId)
                .in('id', catIds);
              for (const c of cats || []) {
                if (c.is_active === false) continue;
                catsById.set(c.id, c);
                if (c.group_id) groupIds.add(c.group_id);
              }
            }

            const groupsById = new Map();
            const assignmentsByGroupMember = new Map();
            const forumMemberIds = [...new Set(forumDevices.map((d) => d.member_id).filter(Boolean))];
            if (groupIds.size > 0) {
              const groupIdList = [...groupIds];
              const [groupsRes, assignRes] = await Promise.all([
                db
                  .from('member_group')
                  .select('id, name, is_active, forum_enabled, access_closes_at')
                  .eq('tenant_id', tenantId)
                  .in('id', groupIdList),
                forumMemberIds.length > 0
                  ? db
                    .from('member_group_assignment')
                    .select('group_id, member_id, guest_id, group_role, expires_at')
                    .eq('tenant_id', tenantId)
                    .in('group_id', groupIdList)
                    .in('member_id', forumMemberIds)
                  : Promise.resolve({ data: [], error: null }),
              ]);
              for (const g of groupsRes.data || []) {
                groupsById.set(g.id, g);
              }
              const nowMs = nowDate.getTime();
              for (const a of assignRes.data || []) {
                if (a.guest_id) continue;
                if (a.expires_at) {
                  const exp = Date.parse(a.expires_at);
                  if (Number.isFinite(exp) && exp <= nowMs) continue;
                }
                const key = `${a.group_id}:${a.member_id}`;
                let list = assignmentsByGroupMember.get(key);
                if (!list) {
                  list = [];
                  assignmentsByGroupMember.set(key, list);
                }
                list.push(a);
              }
            }

            const nowMs = nowDate.getTime();
            for (const post of visiblePosts) {
              if (now() >= deadline) break;
              const thread = threadsById.get(post.thread_id);
              if (!thread) continue;
              const category = catsById.get(thread.category_id);
              if (!category) continue;

              const group = category.group_id ? (groupsById.get(category.group_id) || null) : null;
              if (category.group_id) {
                if (!group || group.is_active === false || group.forum_enabled === false) continue;
                if (group.access_closes_at) {
                  const closesMs = Date.parse(group.access_closes_at);
                  if (Number.isFinite(closesMs) && closesMs <= nowMs) continue;
                }
              }

              const allowedRoles = Array.isArray(category.allowed_group_roles)
                ? category.allowed_group_roles.filter((r) => typeof r === 'string' && r.trim())
                : [];
              const authorName = authorNameById.get(post.created_by)
                || (post.created_by_type === 'tenant_user' ? 'Moderator' : '');
              const forumName = group?.name || category.name || 'Forum';

              const payload = buildForumPushPayload({
                threadId: thread.id,
                postId: post.id,
                categoryId: category.id,
                groupId: category.group_id || null,
                threadTitle: thread.title,
                forumName,
                authorName,
                content: post.content,
              });

              for (const device of forumDevices) {
                if (now() >= deadline) break;

                // Never push a post to its own author.
                if (
                  post.created_by
                  && (post.created_by === device.member_id || String(post.created_by) === String(device.user_id))
                ) {
                  continue;
                }

                // Enforce per-thread mute override.
                const threadOverride = threadPrefByUserThread.get(`${device.user_id}:${thread.id}`);
                if (threadOverride === false) continue;

                // Enforce group membership & allowed_group_roles for group-linked forums.
                if (category.group_id && !device.isPrivileged) {
                  if (!device.member_id) continue;
                  const activeAssignments = assignmentsByGroupMember.get(`${category.group_id}:${device.member_id}`) || [];
                  if (activeAssignments.length === 0) continue;
                  if (allowedRoles.length > 0) {
                    const hasAllowedRole = activeAssignments.some(
                      (a) => a.group_role && allowedRoles.includes(a.group_role),
                    );
                    if (!hasAllowedRole) continue;
                  }
                }

                trackOutcome(await deliverPush({
                  db, sender, tenantId, topic: 'forums', sourceId: post.id, device, payload, now,
                }));
              }
            }
          }
          await advanceCursor(db, tenantId, 'forums', nowIso);
        }
      }

      // 7. Learning (LMS drip unlocks + marked assessments)
      const learningDevices = ctx.devices.filter((d) => d.eligible.learning && d.member_id);
      if (learningDevices.length > 0 && now() < deadline) {
        const learningByMember = new Map();
        for (const d of learningDevices) {
          let list = learningByMember.get(d.member_id);
          if (!list) {
            list = [];
            learningByMember.set(d.member_id, list);
          }
          list.push(d);
        }
        const learningMemberIds = [...learningByMember.keys()];

        // 7a. Drip content unlocks
        let dripSince = null;
        try {
          dripSince = await getOrInitCursor(db, tenantId, 'learning_drip', nowIso);
        } catch (cursorErr) {
          if (!['23514', '42P01', 'PGRST205'].includes(cursorErr?.code)) throw cursorErr;
        }
        if (dripSince && now() < deadline) {
          const { data: drips } = await db
            .from('lms_drip_notification_log')
            .select('id, course_id, member_id, target_type, target_id, status, sent_at, created_at')
            .eq('tenant_id', tenantId)
            .eq('status', 'sent')
            .in('member_id', learningMemberIds)
            .gte('sent_at', dripSince)
            .order('sent_at', { ascending: false })
            .limit(MAX_ITEMS_PER_SOURCE);

          if ((drips || []).length > 0) {
            const courseIds = [...new Set(drips.map((r) => r.course_id).filter(Boolean))];
            const lessonIds = [...new Set(drips.filter((r) => r.target_type === 'lesson').map((r) => r.target_id).filter(Boolean))];
            const moduleIds = [...new Set(drips.filter((r) => r.target_type === 'module').map((r) => r.target_id).filter(Boolean))];
            const [coursesRes, lessonsRes, modulesRes] = await Promise.all([
              courseIds.length > 0
                ? db.from('lms_course').select('id, title').eq('tenant_id', tenantId).in('id', courseIds)
                : Promise.resolve({ data: [] }),
              lessonIds.length > 0
                ? db.from('lms_lesson').select('id, title').eq('tenant_id', tenantId).in('id', lessonIds)
                : Promise.resolve({ data: [] }),
              moduleIds.length > 0
                ? db.from('lms_module').select('id, title').eq('tenant_id', tenantId).in('id', moduleIds)
                : Promise.resolve({ data: [] }),
            ]);
            const courseTitles = new Map((coursesRes.data || []).map((c) => [c.id, c.title]));
            const lessonTitles = new Map((lessonsRes.data || []).map((l) => [l.id, l.title]));
            const moduleTitles = new Map((modulesRes.data || []).map((m) => [m.id, m.title]));

            for (const drip of drips) {
              if (now() >= deadline) break;
              const targetTitle = drip.target_type === 'lesson'
                ? (lessonTitles.get(drip.target_id) || 'New lesson unlocked')
                : (moduleTitles.get(drip.target_id) || 'New module unlocked');
              const payload = buildLearningPushPayload({
                eventType: 'drip_unlock',
                courseId: drip.course_id,
                courseTitle: courseTitles.get(drip.course_id) || '',
                lessonId: drip.target_type === 'lesson' ? drip.target_id : null,
                moduleId: drip.target_type === 'module' ? drip.target_id : null,
                targetTitle,
              });
              for (const device of learningByMember.get(drip.member_id) || []) {
                if (now() >= deadline) break;
                trackOutcome(await deliverPush({
                  db, sender, tenantId, topic: 'learning', sourceId: `drip:${drip.id}`, device, payload, now,
                }));
              }
            }
          }
          await advanceCursor(db, tenantId, 'learning_drip', nowIso);
        }

        // 7b. Marked / graded assessments
        let assessSince = null;
        try {
          assessSince = await getOrInitCursor(db, tenantId, 'learning_assessment', nowIso);
        } catch (cursorErr) {
          if (!['23514', '42P01', 'PGRST205'].includes(cursorErr?.code)) throw cursorErr;
        }
        if (assessSince && now() < deadline) {
          const { data: attempts } = await db
            .from('lms_assessment_attempt')
            .select('id, assessment_id, member_id, status, passed, score_percent, marked_at')
            .eq('tenant_id', tenantId)
            .in('member_id', learningMemberIds)
            .gte('marked_at', assessSince)
            .order('marked_at', { ascending: false })
            .limit(MAX_ITEMS_PER_SOURCE);

          const markedAttempts = (attempts || []).filter(
            (a) => a.marked_at && ['graded', 'passed', 'failed'].includes(String(a.status || '').toLowerCase()),
          );

          if (markedAttempts.length > 0) {
            const assessmentIds = [...new Set(markedAttempts.map((a) => a.assessment_id).filter(Boolean))];
            const { data: assessments } = await db
              .from('lms_assessment')
              .select('id, course_id, lesson_id, title')
              .eq('tenant_id', tenantId)
              .in('id', assessmentIds);
            const assessById = new Map((assessments || []).map((a) => [a.id, a]));
            const courseIds = [...new Set((assessments || []).map((a) => a.course_id).filter(Boolean))];
            const { data: courses } = courseIds.length > 0
              ? await db.from('lms_course').select('id, title').eq('tenant_id', tenantId).in('id', courseIds)
              : { data: [] };
            const courseTitles = new Map((courses || []).map((c) => [c.id, c.title]));

            for (const att of markedAttempts) {
              if (now() >= deadline) break;
              const assessment = assessById.get(att.assessment_id);
              if (!assessment) continue;
              const payload = buildLearningPushPayload({
                eventType: 'assessment_marked',
                courseId: assessment.course_id,
                courseTitle: courseTitles.get(assessment.course_id) || '',
                lessonId: assessment.lesson_id || null,
                assessmentId: assessment.id,
                attemptId: att.id,
                targetTitle: assessment.title || 'Assessment marked',
                passed: att.passed,
                scorePercent: att.score_percent,
              });
              for (const device of learningByMember.get(att.member_id) || []) {
                if (now() >= deadline) break;
                trackOutcome(await deliverPush({
                  db, sender, tenantId, topic: 'learning', sourceId: `assessment:${att.id}`, device, payload, now,
                }));
              }
            }
          }
          await advanceCursor(db, tenantId, 'learning_assessment', nowIso);
        }
      }
    }
  } finally {
    sender.close();
  }

  return {
    enabled: true,
    tenants: byTenant.size,
    sent,
    failed,
    deactivated,
  };
}

export function createMobilePushCronHandler(defaults = {}) {
  return async (req, res) => {
    const env = defaults.env || process.env;
    res.setHeader('Cache-Control', 'private, no-store');
    const expected = `Bearer ${env.CRON_SECRET || ''}`;
    const actual = req.headers?.authorization || '';
    if (
      !env.CRON_SECRET
      || typeof actual !== 'string'
      || Buffer.byteLength(actual) !== Buffer.byteLength(expected)
      || !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
    ) {
      return res.status(401).json({ error: 'Unauthorised' });
    }
    if (!['GET', 'POST'].includes(req.method)) {
      return res.status(405).json({ error: 'Method not allowed' });
    }
    try {
      return res.status(200).json(await runMobilePushWorker(defaults));
    } catch {
      return res.status(503).json({ error: 'Mobile push worker temporarily unavailable' });
    }
  };
}

export { SOURCE_KEYS };

/** Who is asking for suggestion cards, and what they may see. */
import { loadTenantAiAssistant } from './tenantAiAssistant.js';
import { loadDiscoveryProfile } from './memberAiDiscovery.js';
import { listSuggestions } from './memberAiSuggestions.js';
import { getMemberAiSettings } from './memberAiUsage.js';
import { makeFeatureAccessChecker, resolveMemberExclusions } from './memberFeatureAccess.js';
import {
  resolveAccessibleEventIds, resolveAccessibleSessionIds, resolveMemberContentGroupIds,
} from './memberContentAccess.js';

const FAMILY_FEATURES = {
  news_post: 'content.news', blog_post: 'content.articles', resource: 'content.resources',
  event: 'events.browse-events', complex_event: 'events.browse-events',
};

export async function viewerSuggestions({ db, req, ctx, getSessionMember, getSessionTenantUser }) {
  const { tenantId } = ctx;
  const profile = await loadDiscoveryProfile(db, tenantId);
  if (!profile.guided) return { status: 200, body: { guided: false } };
  if (!(await loadTenantAiAssistant(tenantId, db)).enabled) {
    return { status: 403, body: { error: 'The AI assistant is disabled for this organisation.', code: 'assistant_disabled' } };
  }

  const member = await getSessionMember(req);
  let exclusions = [];
  let groupIds = new Set();
  let accessibleEventIds = new Set();
  let accessibleSessionIds = new Set();
  let isAdmin = false;
  if (member) {
    if (member.tenant_id && member.tenant_id !== tenantId) return { status: 403, body: { error: 'Not available' } };
    exclusions = await resolveMemberExclusions(
      { roleId: member.role_id, memberExcludedFeatures: member.member_excluded_features }, db);
    [groupIds, accessibleEventIds, accessibleSessionIds] = await Promise.all([
      resolveMemberContentGroupIds({ supabase: db, tenantId, memberId: member.id }),
      resolveAccessibleEventIds({ supabase: db, tenantId, member }),
      resolveAccessibleSessionIds({ supabase: db, tenantId, member }),
    ]);
  } else {
    const tenantUser = await getSessionTenantUser(req);
    if (!tenantUser || (tenantUser._sessionTenantId || tenantUser.tenant_id) !== tenantId) {
      return { status: 403, body: { error: 'A member or workspace administrator account is required.' } };
    }
    isAdmin = true;
  }
  const access = makeFeatureAccessChecker(exclusions);
  if (member && !access.canAccessFeature('support.member-ai')) {
    return { status: 403, body: { error: 'The AI assistant is not available for your account.', code: 'feature_excluded' } };
  }
  const settings = await getMemberAiSettings({ supabase: db, tenantId });
  const enabled = Array.isArray(settings.allowed_content_types)
    ? settings.allowed_content_types : [...Object.keys(FAMILY_FEATURES), 'canvas_page'];
  const allowed = enabled
    .filter((type) => FAMILY_FEATURES[type] && access.canAccessFeature(FAMILY_FEATURES[type]));
  const result = await listSuggestions({
    db, tenantId, profile, allowedContentTypes: allowed, accessibleEventIds, accessibleSessionIds,
    visibilityCtx: {
      tenantId, isAdmin, isAuthenticated: true, roleId: member?.role_id || null, groupIds, member,
      canAccessFeature: (key) => access.canAccessFeature(key), now: new Date(),
    },
  });
  const pages = enabled.some((type) => type === 'canvas_page' || type === 'iedit_page');
  return { status: 200, body: { guided: true, pages, ...result } };
}

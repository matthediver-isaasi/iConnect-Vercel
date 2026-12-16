import bcrypt from 'bcryptjs';
import {
  ABOUT_ME_ERROR_CODES,
  aboutMeError,
  aboutMeUnavailable,
} from './mobileAboutMeAccess.js';
import { loadMemberCommunicationCategoryEligibility } from './communicationCategoryEligibility.js';
import { loadActiveSelfBadges } from './selfMemberBadges.js';
import { isMemberGroupAccessClosed } from '../../shared/memberGroupAccess.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MOBILE_SUPPORTED_SECTIONS = [
  'profile_information',
  'communications',
  'additional_info',
  'engagement_stats',
  'engagement_awards',
  'groups',
  'membership_badges',
  'awards',
  'professional_biography',
  'password_security',
];

const MOBILE_SUPPORTED_SECTION_SET = new Set(MOBILE_SUPPORTED_SECTIONS);

const MEMBER_OVERVIEW_COLUMNS = [
  'id',
  'tenant_id',
  'email',
  'first_name',
  'last_name',
  'handle',
  'job_title',
  'biography',
  'profile_photo_url',
  'mobile',
  'landline',
  'linkedin_url',
  'show_in_directory',
  'role_id',
  'role_effective_from',
  'organization_id',
  'organization_group_id',
  'supplied_organization_name',
  'engagement_opening_balances',
  'communications_opted_out_all',
  'google_id',
].join(',');

const EDITABLE_PROFILE_FIELDS = [
  { bodyKey: 'firstName', dbCol: 'first_name', permKey: 'first_name', type: 'string', maxLen: 150 },
  { bodyKey: 'lastName', dbCol: 'last_name', permKey: 'last_name', type: 'string', maxLen: 150 },
  { bodyKey: 'jobTitle', dbCol: 'job_title', permKey: 'job_title', type: 'string', maxLen: 200 },
  { bodyKey: 'mobile', dbCol: 'mobile', permKey: 'mobile', type: 'string', maxLen: 60 },
  { bodyKey: 'landline', dbCol: 'landline', permKey: 'landline', type: 'string', maxLen: 60 },
  { bodyKey: 'linkedinUrl', dbCol: 'linkedin_url', permKey: 'linkedin_url', type: 'string', maxLen: 500 },
  { bodyKey: 'biography', dbCol: 'biography', permKey: 'biography', type: 'biography', maxWords: 500 },
  { bodyKey: 'showInDirectory', dbCol: 'show_in_directory', permKey: 'show_in_directory', type: 'boolean' },
];

function isMissingRelationOrColumn(error) {
  return Boolean(error && ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(error.code));
}

async function readRows(query) {
  const { data, error } = await query;
  if (error) throw aboutMeUnavailable(error);
  return data || [];
}

async function readOptionalRows(query) {
  const { data, error } = await query;
  if (error) {
    if (isMissingRelationOrColumn(error)) return [];
    throw aboutMeUnavailable(error);
  }
  return data || [];
}

function isAssignmentCurrent(assignment, nowMs) {
  if (!assignment) return false;
  if (!assignment.expires_at) return true;
  const expiry = Date.parse(assignment.expires_at);
  return !Number.isFinite(expiry) || expiry > nowMs;
}

function countWords(text) {
  if (typeof text !== 'string') return 0;
  return text.trim().split(/\s+/).filter((w) => w.length > 0).length;
}

function resolveSectionOrder(rawSettingValue, permissions, { isGoogleAccount }) {
  let ordered = MOBILE_SUPPORTED_SECTIONS.map((id) => ({ id, visible: true }));
  if (rawSettingValue) {
    try {
      const parsed = JSON.parse(rawSettingValue);
      if (Array.isArray(parsed)) {
        const stored = parsed
          .map((entry) => (typeof entry === 'string' ? { id: entry, visible: true } : entry))
          .filter((entry) => entry && typeof entry.id === 'string' && MOBILE_SUPPORTED_SECTION_SET.has(entry.id));

        const passwordEntry = stored.find((s) => s.id === 'password_security');
        const withoutPassword = stored.filter((s) => s.id !== 'password_security');
        const seen = new Set(withoutPassword.map((s) => s.id));
        const missing = MOBILE_SUPPORTED_SECTIONS
          .filter((id) => id !== 'password_security' && !seen.has(id))
          .map((id) => ({ id, visible: true }));

        ordered = [
          ...withoutPassword,
          ...missing,
          passwordEntry || { id: 'password_security', visible: true },
        ];
      }
    } catch {
      // Fall back to default section order if setting JSON is malformed.
    }
  }

  return ordered
    .filter((s) => s.visible !== false)
    .filter((s) => {
      if (s.id === 'communications') return permissions.canManageCommunicationPreferences;
      if (s.id === 'additional_info') return permissions.canManageAdditionalInfo;
      if (s.id === 'engagement_stats') return permissions.canViewEngagementStats;
      if (s.id === 'engagement_awards') return permissions.canViewEngagementAwards;
      if (s.id === 'groups') return permissions.canViewGroups;
      if (s.id === 'membership_badges') return permissions.canViewMembershipBadges;
      if (s.id === 'awards') return permissions.canViewAwards;
      if (s.id === 'professional_biography') return permissions.canViewBiography;
      if (s.id === 'password_security') return permissions.canChangePassword && !isGoogleAccount;
      return true;
    })
    .map((s) => s.id);
}

async function loadRoleFieldPermissionMap(db, roleId) {
  if (!roleId) return {};
  const rows = await readOptionalRows(
    db
      .from('role_member_field_permission')
      .select('field_key,permission')
      .eq('role_id', roleId),
  );
  const map = {};
  for (const row of rows) {
    if (row?.field_key && row?.permission) {
      map[row.field_key] = row.permission;
    }
  }
  return map;
}

function getEffectiveFieldPermission(permissionMap, key) {
  const perm = permissionMap?.[key];
  if (perm === 'hidden' || perm === 'view' || perm === 'edit') return perm;
  return 'edit';
}

async function loadActiveGroupsForMember(db, tenantId, memberId, nowMs) {
  const assignments = await readRows(
    db
      .from('member_group_assignment')
      .select('id,group_id,group_role,is_group_admin,expires_at,created_at')
      .eq('tenant_id', tenantId)
      .eq('member_id', memberId)
      .is('guest_id', null),
  );
  const current = assignments.filter((a) => a.group_id && isAssignmentCurrent(a, nowMs));
  if (current.length === 0) return { groups: [], rawAssignments: [], rawGroups: [] };

  const groupIds = [...new Set(current.map((a) => a.group_id))];
  let groupRows;
  try {
    groupRows = await readRows(
      db
        .from('member_group')
        .select('id,name,is_active,allow_members_to_leave,access_closes_at,role_badge_ids')
        .eq('tenant_id', tenantId)
        .in('id', groupIds)
        .neq('is_active', false),
    );
  } catch (error) {
    if (
      ['42703', 'PGRST204'].includes(error?.cause?.code || error?.code)
      && /access_closes_at/.test(error?.cause?.message || error?.message || '')
    ) {
      groupRows = await readRows(
        db
          .from('member_group')
          .select('id,name,is_active,allow_members_to_leave,role_badge_ids')
          .eq('tenant_id', tenantId)
          .in('id', groupIds)
          .neq('is_active', false),
      );
    } else {
      throw error;
    }
  }

  const groupById = new Map(
    groupRows
      .filter((g) => g && g.is_active !== false && !isMemberGroupAccessClosed(g, nowMs))
      .map((g) => [g.id, g]),
  );

  const visibleGroups = current
    .filter((a) => groupById.has(a.group_id))
    .map((a) => {
      const g = groupById.get(a.group_id);
      return {
        assignmentId: a.id,
        groupId: g.id,
        name: g.name || '',
        groupRole: a.group_role || null,
        isGroupAdmin: a.is_group_admin === true,
        joinedAt: a.created_at || null,
        expiresAt: a.expires_at || null,
        allowMembersToLeave: g.allow_members_to_leave !== false,
        accessClosesAt: g.access_closes_at || null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return { groups: visibleGroups, rawAssignments: current, rawGroups: [...groupById.values()] };
}

export async function getMobileAboutMeOverview(db, viewer, now = new Date(), deps = {}) {
  const nowMs = now.getTime();
  const loadEligibility = deps.loadMemberCommunicationCategoryEligibility || loadMemberCommunicationCategoryEligibility;
  const loadSelfBadges = deps.loadActiveSelfBadges || loadActiveSelfBadges;

  if (!viewer.memberId) {
    return {
      aboutMeV1: true,
      serverTime: now.toISOString(),
      hasMemberRecord: false,
      sectionOrder: ['profile_information'],
      permissions: viewer.permissions,
      profile: {
        id: null,
        email: viewer.email,
        firstName: viewer.firstName || '',
        lastName: viewer.lastName || '',
        handle: null,
        jobTitle: null,
        profilePhotoUrl: null,
        mobile: null,
        landline: null,
        linkedinUrl: null,
        showInDirectory: false,
        roleEffectiveFrom: null,
        role: null,
        organization: null,
        organizationGroup: null,
        suppliedOrganizationName: null,
      },
      fieldPermissions: {},
      biography: null,
      communicationPreferences: null,
      additionalInfo: null,
      engagementStats: null,
      engagementAwards: [],
      groups: [],
      membershipBadges: { roleBadges: [], libraryBadges: [] },
      awards: { online: [], offline: [] },
      passwordSecurity: { available: false, isGoogleAccount: false },
    };
  }

  const { data: member, error: memberError } = await db
    .from('member')
    .select(MEMBER_OVERVIEW_COLUMNS)
    .eq('tenant_id', viewer.tenantId)
    .eq('id', viewer.memberId)
    .maybeSingle();
  if (memberError) throw aboutMeUnavailable(memberError);
  if (!member) {
    throw aboutMeError(404, 'Member profile not found', ABOUT_ME_ERROR_CODES.NOT_FOUND);
  }

  const effectiveRoleId = member.role_id || viewer.roleId || null;

  const [
    roleRow,
    orgRow,
    fieldPermissions,
    sectionOrderRows,
    commEligibility,
    commPrefRows,
    prefFields,
    prefValues,
    bookings,
    articles,
    jobPostings,
    onlineAwards,
    offlineAssignments,
    offlineAwards,
    engagementAssignments,
    engagementAwards,
    awardSublevels,
    awardClassifications,
    groupData,
    selfBadgesResult,
  ] = await Promise.all([
    effectiveRoleId
      ? readOptionalRows(
          db
            .from('role')
            .select('id,name,description,badge_image_url,badge_background_colour,badge_text_colour')
            .eq('tenant_id', viewer.tenantId)
            .eq('id', effectiveRoleId)
            .limit(1),
        ).then((rows) => rows[0] || null)
      : Promise.resolve(null),
    member.organization_id
      ? readOptionalRows(
          db
            .from('organization')
            .select('id,name,logo_url,organization_group_id')
            .eq('tenant_id', viewer.tenantId)
            .eq('id', member.organization_id)
            .limit(1),
        ).then((rows) => rows[0] || null)
      : Promise.resolve(null),
    loadRoleFieldPermissionMap(db, effectiveRoleId),
    readOptionalRows(
      db
        .from('system_settings')
        .select('setting_key,setting_value')
        .eq('tenant_id', viewer.tenantId)
        .eq('setting_key', 'preferences_section_order')
        .limit(1),
    ),
    viewer.permissions.canManageCommunicationPreferences
      ? loadEligibility(db, { tenantId: viewer.tenantId, memberId: member.id }).catch(() => null)
      : Promise.resolve(null),
    viewer.permissions.canManageCommunicationPreferences
      ? readOptionalRows(
          db
            .from('member_communication_preference')
            .select('id,category_id,is_subscribed')
            .eq('tenant_id', viewer.tenantId)
            .eq('member_id', member.id),
        )
      : Promise.resolve([]),
    viewer.permissions.canManageAdditionalInfo
      ? readOptionalRows(
          db
            .from('preference_field')
            .select('id,name,label,field_type,options,is_required,display_order,is_active,entity_scope,min_selections,max_selections,show_in_my_preferences,min_length,max_length,all_countries,selected_countries,default_country,default_countries')
            .eq('tenant_id', viewer.tenantId)
            .eq('entity_scope', 'member')
            .eq('is_active', true)
            .order('display_order', { ascending: true }),
        )
      : Promise.resolve([]),
    viewer.permissions.canManageAdditionalInfo
      ? readOptionalRows(
          db
            .from('member_preference_value')
            .select('id,field_id,value,updated_at')
            .eq('member_id', member.id),
        )
      : Promise.resolve([]),
    (viewer.permissions.canViewEngagementStats || viewer.permissions.canViewAwards)
      ? readOptionalRows(
          db
            .from('booking')
            .select('id')
            .eq('member_id', member.id)
            .eq('status', 'confirmed'),
        )
      : Promise.resolve([]),
    (viewer.permissions.canViewEngagementStats || viewer.permissions.canViewAwards)
      ? readOptionalRows(
          db
            .from('blog_post')
            .select('id')
            .eq('author_id', member.id)
            .eq('status', 'published'),
        )
      : Promise.resolve([]),
    (viewer.permissions.canViewEngagementStats || viewer.permissions.canViewAwards)
      ? readOptionalRows(
          db
            .from('job_posting')
            .select('id')
            .eq('posted_by_member_id', member.id),
        )
      : Promise.resolve([]),
    viewer.permissions.canViewAwards
      ? readOptionalRows(
          db
            .from('award')
            .select('id,name,description,classification_id,award_type,threshold,level,image_url,is_active')
            .eq('tenant_id', viewer.tenantId)
            .eq('is_active', true)
            .order('level', { ascending: true }),
        )
      : Promise.resolve([]),
    viewer.permissions.canViewAwards
      ? readOptionalRows(
          db
            .from('offline_award_assignment')
            .select('id,offline_award_id,sublevel_id,assigned_date,notes')
            .eq('member_id', member.id),
        )
      : Promise.resolve([]),
    viewer.permissions.canViewAwards
      ? readOptionalRows(
          db
            .from('offline_award')
            .select('id,name,description,classification_id,period_text,level,image_url,is_active')
            .eq('tenant_id', viewer.tenantId)
            .eq('is_active', true),
        )
      : Promise.resolve([]),
    viewer.permissions.canViewEngagementAwards
      ? readOptionalRows(
          db
            .from('engagement_award_assignment')
            .select('id,engagement_award_id,sublevel_id,assigned_date,notes')
            .eq('member_id', member.id),
        )
      : Promise.resolve([]),
    viewer.permissions.canViewEngagementAwards
      ? readOptionalRows(
          db
            .from('engagement_award')
            .select('id,name,description,classification_id,period_text,level,image_url,is_active')
            .eq('tenant_id', viewer.tenantId)
            .eq('is_active', true),
        )
      : Promise.resolve([]),
    (viewer.permissions.canViewAwards || viewer.permissions.canViewEngagementAwards)
      ? readOptionalRows(
          db
            .from('award_sublevel')
            .select('id,name,description,image_url,display_order')
            .eq('tenant_id', viewer.tenantId),
        )
      : Promise.resolve([]),
    (viewer.permissions.canViewAwards || viewer.permissions.canViewEngagementAwards)
      ? readOptionalRows(
          db
            .from('award_classification')
            .select('id,name,description,display_order')
            .eq('tenant_id', viewer.tenantId),
        )
      : Promise.resolve([]),
    (viewer.permissions.canViewGroups || viewer.permissions.canViewMembershipBadges)
      ? loadActiveGroupsForMember(db, viewer.tenantId, member.id, nowMs)
      : Promise.resolve({ groups: [], rawAssignments: [], rawGroups: [] }),
    viewer.permissions.canViewMembershipBadges
      ? loadSelfBadges(db, {
          isAuthenticated: true,
          tenantId: viewer.tenantId,
          memberId: member.id,
        }).catch(() => ({ status: 200, badges: [] }))
      : Promise.resolve({ status: 200, badges: [] }),
  ]);

  const effectiveOrgGroupId = orgRow?.organization_group_id || member.organization_group_id || null;
  const orgGroupRow = effectiveOrgGroupId
    ? (await readOptionalRows(
        db
          .from('organization_group')
          .select('id,name')
          .eq('tenant_id', viewer.tenantId)
          .eq('id', effectiveOrgGroupId)
          .limit(1),
      ))[0] || null
    : null;

  // Opening balances for engagement stats (matches Preferences.jsx)
  const opening = (member.engagement_opening_balances && typeof member.engagement_opening_balances === 'object')
    ? member.engagement_opening_balances
    : {};
  const engagementStats = viewer.permissions.canViewEngagementStats
    ? {
        eventsAttended: bookings.length + (Number(opening.events_attended) || 0),
        articlesWritten: articles.length + (Number(opening.articles_published ?? opening.articles_written) || 0),
        jobsPosted: jobPostings.length + (Number(opening.jobs_posted) || 0),
      }
    : null;

  const statEvents = bookings.length + (Number(opening.events_attended) || 0);
  const statArticles = articles.length + (Number(opening.articles_published ?? opening.articles_written) || 0);
  const statJobs = jobPostings.length + (Number(opening.jobs_posted) || 0);

  const sublevelById = new Map(awardSublevels.map((s) => [s.id, s]));
  const classificationById = new Map(awardClassifications.map((c) => [c.id, c]));

  const earnedOnlineAwards = viewer.permissions.canViewAwards
    ? onlineAwards
        .filter((award) => {
          const stat =
            award.award_type === 'events_attended'
              ? statEvents
              : award.award_type === 'articles_published'
                ? statArticles
                : award.award_type === 'jobs_posted'
                  ? statJobs
                  : 0;
          return stat >= (Number(award.threshold) || 0);
        })
        .map((a) => ({
          id: a.id,
          name: a.name || '',
          description: a.description || null,
          awardType: a.award_type || null,
          threshold: a.threshold ?? null,
          level: a.level ?? null,
          imageUrl: a.image_url || null,
          classification: classificationById.get(a.classification_id)?.name || null,
        }))
    : [];

  const offlineAwardById = new Map(offlineAwards.map((a) => [a.id, a]));
  const earnedOfflineAwards = viewer.permissions.canViewAwards
    ? offlineAssignments
        .map((assignment) => {
          const award = offlineAwardById.get(assignment.offline_award_id);
          if (!award) return null;
          const sublevel = assignment.sublevel_id ? sublevelById.get(assignment.sublevel_id) : null;
          return {
            assignmentId: assignment.id,
            id: award.id,
            name: award.name || '',
            description: award.description || null,
            periodText: award.period_text || null,
            level: award.level ?? null,
            imageUrl: sublevel?.image_url || award.image_url || null,
            sublevel: sublevel ? { id: sublevel.id, name: sublevel.name || '' } : null,
            classification: classificationById.get(award.classification_id)?.name || null,
            assignedDate: assignment.assigned_date || null,
          };
        })
        .filter(Boolean)
        .sort((a, b) => (a.level || 0) - (b.level || 0))
    : [];

  const engagementAwardById = new Map(engagementAwards.map((a) => [a.id, a]));
  const earnedEngagementAwards = viewer.permissions.canViewEngagementAwards
    ? engagementAssignments
        .map((assignment) => {
          const award = engagementAwardById.get(assignment.engagement_award_id);
          if (!award) return null;
          const sublevel = assignment.sublevel_id ? sublevelById.get(assignment.sublevel_id) : null;
          return {
            assignmentId: assignment.id,
            id: award.id,
            name: award.name || '',
            description: award.description || null,
            periodText: award.period_text || null,
            level: award.level ?? null,
            imageUrl: sublevel?.image_url || award.image_url || null,
            sublevel: sublevel ? { id: sublevel.id, name: sublevel.name || '' } : null,
            classification: classificationById.get(award.classification_id)?.name || null,
            assignedDate: assignment.assigned_date || null,
          };
        })
        .filter(Boolean)
        .sort((a, b) => (a.level || 0) - (b.level || 0))
    : [];

  // Role & library badges
  const roleBadges = [];
  if (viewer.permissions.canViewMembershipBadges && roleRow?.badge_image_url) {
    roleBadges.push({
      id: roleRow.id,
      name: roleRow.name || '',
      imageUrl: roleRow.badge_image_url,
      backgroundColour: roleRow.badge_background_colour || null,
      textColour: roleRow.badge_text_colour || null,
    });
  }

  const libraryBadges = viewer.permissions.canViewMembershipBadges
    ? (selfBadgesResult?.badges || []).map((b) => ({
        id: b.id,
        name: b.name || '',
        description: b.description || null,
        imageUrl: b.image_url || null,
        awardedAt: b.awarded_at || null,
        speakerEvents: Array.isArray(b.speaker_events) ? b.speaker_events : [],
      }))
    : [];

  // Communication preferences
  const communicationPreferences = viewer.permissions.canManageCommunicationPreferences && commEligibility
    ? {
        optedOutAll: commEligibility.member?.communications_opted_out_all === true,
        categories: (commEligibility.eligibleCategories || []).map((cat) => ({
          id: cat.id,
          name: cat.name || '',
          description: cat.description || null,
          systemKey: cat.system_key || null,
          isSubscribed: commPrefRows.find((p) => p.category_id === cat.id)?.is_subscribed === true,
        })),
      }
    : null;

  // Additional info (custom member preference fields)
  const valueByFieldId = new Map(prefValues.map((v) => [v.field_id, v.value]));
  const additionalInfo = viewer.permissions.canManageAdditionalInfo
    ? {
        fields: prefFields
          .filter((f) => f.show_in_my_preferences !== false)
          .map((f) => {
            const perm = getEffectiveFieldPermission(fieldPermissions, `custom_${f.id}`);
            if (perm === 'hidden') return null;
            return {
              id: f.id,
              name: f.name || '',
              label: f.label || f.name || '',
              fieldType: f.field_type || 'text',
              options: Array.isArray(f.options) ? f.options : [],
              isRequired: f.is_required === true,
              displayOrder: f.display_order ?? 0,
              minLength: f.min_length ?? null,
              maxLength: f.max_length ?? null,
              minSelections: f.min_selections ?? null,
              maxSelections: f.max_selections ?? null,
              permission: perm,
              value: valueByFieldId.has(f.id) ? valueByFieldId.get(f.id) : null,
            };
          })
          .filter(Boolean),
      }
    : null;

  const isGoogleAccount = Boolean(member.google_id);
  const sectionOrder = resolveSectionOrder(
    sectionOrderRows[0]?.setting_value || null,
    viewer.permissions,
    { isGoogleAccount },
  );

  // Strip hidden core fields from profile payload
  const readVisibleField = (permKey, value) => (
    getEffectiveFieldPermission(fieldPermissions, permKey) === 'hidden' ? null : (value ?? null)
  );

  const biographyPerm = getEffectiveFieldPermission(fieldPermissions, 'biography');
  const biography = viewer.permissions.canViewBiography && biographyPerm !== 'hidden'
    ? {
        text: member.biography || '',
        maxWords: 500,
        canEdit: viewer.permissions.canEditBiography && biographyPerm === 'edit',
      }
    : null;

  return {
    aboutMeV1: true,
    serverTime: now.toISOString(),
    hasMemberRecord: true,
    sectionOrder,
    permissions: viewer.permissions,
    profile: {
      id: member.id,
      email: member.email || '',
      firstName: readVisibleField('first_name', member.first_name || ''),
      lastName: readVisibleField('last_name', member.last_name || ''),
      handle: readVisibleField('handle', member.handle),
      jobTitle: readVisibleField('job_title', member.job_title),
      profilePhotoUrl: readVisibleField('profile_photo_url', member.profile_photo_url),
      mobile: readVisibleField('mobile', member.mobile),
      landline: readVisibleField('landline', member.landline),
      linkedinUrl: readVisibleField('linkedin_url', member.linkedin_url),
      showInDirectory:
        viewer.permissions.canToggleShowInDirectory
        && getEffectiveFieldPermission(fieldPermissions, 'show_in_directory') !== 'hidden'
          ? member.show_in_directory !== false
          : null,
      roleEffectiveFrom: member.role_effective_from || null,
      role: roleRow
        ? { id: roleRow.id, name: roleRow.name || '', description: roleRow.description || null }
        : null,
      organization: orgRow
        ? { id: orgRow.id, name: orgRow.name || '', logoUrl: orgRow.logo_url || null }
        : null,
      organizationGroup: orgGroupRow
        ? { id: orgGroupRow.id, name: orgGroupRow.name || '' }
        : null,
      suppliedOrganizationName: member.supplied_organization_name || null,
    },
    fieldPermissions,
    biography,
    communicationPreferences,
    additionalInfo,
    engagementStats,
    engagementAwards: earnedEngagementAwards,
    groups: viewer.permissions.canViewGroups ? groupData.groups : [],
    membershipBadges: { roleBadges, libraryBadges },
    awards: { online: earnedOnlineAwards, offline: earnedOfflineAwards },
    passwordSecurity: {
      available: viewer.permissions.canChangePassword && !isGoogleAccount,
      isGoogleAccount,
    },
  };
}

export async function updateMobileAboutMeProfile(db, viewer, body = {}, now = new Date()) {
  if (!viewer.memberId) {
    throw aboutMeError(403, 'A member profile is required to edit profile details.', ABOUT_ME_ERROR_CODES.MEMBER_REQUIRED);
  }

  const fieldPermissions = await loadRoleFieldPermissionMap(db, viewer.roleId);
  const updates = {};

  for (const spec of EDITABLE_PROFILE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, spec.bodyKey)) continue;

    if (spec.bodyKey === 'showInDirectory') {
      if (!viewer.permissions.canToggleShowInDirectory) {
        throw aboutMeError(403, 'You do not have permission to change directory visibility.', ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN);
      }
    } else if (spec.bodyKey === 'biography') {
      if (!viewer.permissions.canEditBiography) {
        throw aboutMeError(403, 'You do not have permission to edit your biography.', ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN);
      }
    } else if (!viewer.permissions.canEditProfile) {
      throw aboutMeError(403, 'You do not have permission to edit your profile.', ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN);
    }

    if (getEffectiveFieldPermission(fieldPermissions, spec.permKey) !== 'edit') {
      throw aboutMeError(
        403,
        `Field "${spec.bodyKey}" is not editable for your role.`,
        ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN,
      );
    }

    const raw = body[spec.bodyKey];
    if (spec.type === 'boolean') {
      if (typeof raw !== 'boolean') {
        throw aboutMeError(400, `${spec.bodyKey} must be a boolean.`, ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
      }
      updates[spec.dbCol] = raw;
    } else if (spec.type === 'biography') {
      const text = raw == null ? '' : String(raw);
      if (countWords(text) > spec.maxWords) {
        throw aboutMeError(400, `Biography must be ${spec.maxWords} words or less.`, ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
      }
      updates[spec.dbCol] = text;
    } else {
      const str = raw == null ? '' : String(raw).trim();
      if (str.length > spec.maxLen) {
        throw aboutMeError(400, `${spec.bodyKey} must be ${spec.maxLen} characters or fewer.`, ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
      }
      updates[spec.dbCol] = str;
    }
  }

  if (Object.keys(updates).length === 0) {
    throw aboutMeError(400, 'At least one editable profile field is required.', ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
  }

  const { data: updated, error } = await db
    .from('member')
    .update({ ...updates, updated_at: now.toISOString() })
    .eq('tenant_id', viewer.tenantId)
    .eq('id', viewer.memberId)
    .select('id,first_name,last_name,job_title,mobile,landline,linkedin_url,biography,show_in_directory')
    .maybeSingle();
  if (error) throw aboutMeUnavailable(error);
  if (!updated) {
    throw aboutMeError(404, 'Member profile not found', ABOUT_ME_ERROR_CODES.NOT_FOUND);
  }

  return {
    aboutMeV1: true,
    serverTime: now.toISOString(),
    updated: true,
    profile: {
      id: updated.id,
      firstName: updated.first_name || '',
      lastName: updated.last_name || '',
      jobTitle: updated.job_title ?? null,
      mobile: updated.mobile ?? null,
      landline: updated.landline ?? null,
      linkedinUrl: updated.linkedin_url ?? null,
      biography: updated.biography || '',
      showInDirectory: updated.show_in_directory !== false,
    },
  };
}

export async function updateMobileAboutMeCommunicationPreferences(
  db,
  viewer,
  body = {},
  now = new Date(),
  deps = {},
) {
  if (!viewer.memberId) {
    throw aboutMeError(403, 'A member profile is required to manage communication preferences.', ABOUT_ME_ERROR_CODES.MEMBER_REQUIRED);
  }
  if (!viewer.permissions.canManageCommunicationPreferences) {
    throw aboutMeError(403, 'Communication preferences access denied.', ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN);
  }

  const loadEligibility = deps.loadMemberCommunicationCategoryEligibility || loadMemberCommunicationCategoryEligibility;
  const eligibility = await loadEligibility(db, {
    tenantId: viewer.tenantId,
    memberId: viewer.memberId,
  });
  if (!eligibility) {
    throw aboutMeError(404, 'Member profile not found', ABOUT_ME_ERROR_CODES.NOT_FOUND);
  }

  const { mode, categoryId, isSubscribed, optOutAll } = body || {};

  if (mode === 'toggle_all' || typeof optOutAll === 'boolean') {
    if (typeof optOutAll !== 'boolean') {
      throw aboutMeError(400, 'optOutAll boolean is required.', ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
    }
    const { error: globalError } = await db.rpc('set_email_preference_global_state', {
      p_tenant_id: viewer.tenantId,
      p_email: eligibility.member.email,
      p_member_id: viewer.memberId,
      p_opt_out_all: optOutAll,
      p_campaign_id: null,
      p_category_ids: eligibility.eligibleCategories.map((c) => c.id),
    });
    if (globalError) throw aboutMeUnavailable(globalError);
    return {
      aboutMeV1: true,
      serverTime: now.toISOString(),
      updated: true,
      optedOutAll: optOutAll,
    };
  }

  if (typeof categoryId !== 'string' || !UUID_RE.test(categoryId.trim()) || typeof isSubscribed !== 'boolean') {
    throw aboutMeError(400, 'Valid categoryId and boolean isSubscribed are required.', ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
  }

  const validCategoryId = categoryId.trim();
  const matchedCategory = eligibility.allCategories.find((c) => c.id === validCategoryId);
  if (!matchedCategory) {
    throw aboutMeError(404, 'Communication category not found.', ABOUT_ME_ERROR_CODES.NOT_FOUND);
  }
  if (isSubscribed && !eligibility.eligibleCategoryIds.has(validCategoryId)) {
    throw aboutMeError(403, 'This communication category is not available for your role.', ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN);
  }

  if (matchedCategory.system_key === 'job_postings') {
    const { error } = await db.rpc('set_email_preference_category_state', {
      p_tenant_id: viewer.tenantId,
      p_email: eligibility.member.email,
      p_member_id: viewer.memberId,
      p_category_id: validCategoryId,
      p_is_subscribed: isSubscribed,
      p_campaign_id: null,
    });
    if (error) throw aboutMeUnavailable(error);
    const { error: promptError } = await db.from('job_alert_prompt').upsert(
      {
        tenant_id: viewer.tenantId,
        member_id: viewer.memberId,
        never_ask: true,
        ask_after: null,
      },
      { onConflict: 'tenant_id,member_id' },
    );
    if (promptError) throw aboutMeUnavailable(promptError);
  } else {
    const { error } = await db.from('member_communication_preference').upsert(
      {
        tenant_id: viewer.tenantId,
        member_id: viewer.memberId,
        category_id: validCategoryId,
        is_subscribed: isSubscribed,
      },
      { onConflict: 'member_id,category_id' },
    );
    if (error) throw aboutMeUnavailable(error);
  }

  return {
    aboutMeV1: true,
    serverTime: now.toISOString(),
    updated: true,
    categoryId: validCategoryId,
    isSubscribed,
  };
}

export async function updateMobileAboutMeAdditionalInfo(db, viewer, body = {}, now = new Date()) {
  if (!viewer.memberId) {
    throw aboutMeError(403, 'A member profile is required to edit additional info.', ABOUT_ME_ERROR_CODES.MEMBER_REQUIRED);
  }
  if (!viewer.permissions.canManageAdditionalInfo) {
    throw aboutMeError(403, 'Additional info editing is not permitted for your role.', ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN);
  }

  const entries = Array.isArray(body.values)
    ? body.values
    : (body.fieldId ? [{ fieldId: body.fieldId, value: body.value }] : []);

  if (entries.length === 0 || entries.length > 100) {
    throw aboutMeError(400, 'Provide between 1 and 100 field values to update.', ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
  }

  const fieldIds = [];
  for (const entry of entries) {
    if (!entry || typeof entry.fieldId !== 'string' || !UUID_RE.test(entry.fieldId.trim())) {
      throw aboutMeError(400, 'Each entry must include a valid fieldId UUID.', ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
    }
    fieldIds.push(entry.fieldId.trim());
  }

  const [fields, fieldPermissions] = await Promise.all([
    readRows(
      db
        .from('preference_field')
        .select('id,label,field_type,is_required,min_length,max_length,min_selections,max_selections,show_in_my_preferences')
        .eq('tenant_id', viewer.tenantId)
        .eq('entity_scope', 'member')
        .eq('is_active', true)
        .in('id', [...new Set(fieldIds)]),
    ),
    loadRoleFieldPermissionMap(db, viewer.roleId),
  ]);

  const fieldById = new Map(fields.filter((f) => f.show_in_my_preferences !== false).map((f) => [f.id, f]));
  const upsertRows = [];

  for (const entry of entries) {
    const fieldId = entry.fieldId.trim();
    const field = fieldById.get(fieldId);
    if (!field) {
      throw aboutMeError(404, `Additional info field not found: ${fieldId}`, ABOUT_ME_ERROR_CODES.NOT_FOUND);
    }
    if (getEffectiveFieldPermission(fieldPermissions, `custom_${fieldId}`) !== 'edit') {
      throw aboutMeError(
        403,
        `Field "${field.label || fieldId}" is not editable for your role.`,
        ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN,
      );
    }

    const val = entry.value ?? '';
    const isEmpty = Array.isArray(val) ? val.length === 0 : String(val).trim() === '';
    if (field.is_required === true && isEmpty) {
      throw aboutMeError(400, `"${field.label || 'Field'}" is required.`, ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
    }
    if (!isEmpty && typeof val === 'string') {
      if (field.min_length != null && val.trim().length < field.min_length) {
        throw aboutMeError(400, `"${field.label || 'Field'}" must be at least ${field.min_length} characters.`, ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
      }
      if (field.max_length != null && val.trim().length > field.max_length) {
        throw aboutMeError(400, `"${field.label || 'Field'}" must be ${field.max_length} characters or fewer.`, ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
      }
    }
    if (Array.isArray(val)) {
      if (field.min_selections != null && val.length < field.min_selections) {
        throw aboutMeError(400, `"${field.label || 'Field'}" requires at least ${field.min_selections} selections.`, ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
      }
      if (field.max_selections != null && val.length > field.max_selections) {
        throw aboutMeError(400, `"${field.label || 'Field'}" allows at most ${field.max_selections} selections.`, ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
      }
    }

    const serializedValue = Array.isArray(val) ? JSON.stringify(val) : String(val);
    upsertRows.push({
      member_id: viewer.memberId,
      field_id: fieldId,
      value: serializedValue,
      updated_at: now.toISOString(),
    });
  }

  const { error } = await db
    .from('member_preference_value')
    .upsert(upsertRows, { onConflict: 'member_id,field_id' });
  if (error) throw aboutMeUnavailable(error);

  return {
    aboutMeV1: true,
    serverTime: now.toISOString(),
    updated: true,
    updatedFieldIds: upsertRows.map((r) => r.field_id),
  };
}

export async function changeMobileAboutMePassword(db, viewer, body = {}, now = new Date()) {
  if (!viewer.memberId) {
    throw aboutMeError(403, 'A member account is required to change password.', ABOUT_ME_ERROR_CODES.MEMBER_REQUIRED);
  }
  if (!viewer.permissions.canChangePassword) {
    throw aboutMeError(403, 'Changing password is not permitted for your role.', ABOUT_ME_ERROR_CODES.ACTION_FORBIDDEN);
  }

  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (!currentPassword || !newPassword) {
    throw aboutMeError(400, 'Current and new password are required.', ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
  }
  if (newPassword.length < 8) {
    throw aboutMeError(400, 'New password must be at least 8 characters.', ABOUT_ME_ERROR_CODES.INVALID_REQUEST);
  }

  const { data: credentials, error: credError } = await db
    .from('member_credentials')
    .select('id,member_id,password_hash')
    .eq('member_id', viewer.memberId)
    .maybeSingle();
  if (credError) throw aboutMeUnavailable(credError);
  if (!credentials) {
    throw aboutMeError(404, 'Password credentials not found for this account.', ABOUT_ME_ERROR_CODES.NOT_FOUND);
  }

  if (credentials.password_hash) {
    const isValid = await bcrypt.compare(currentPassword, credentials.password_hash);
    if (!isValid) {
      throw aboutMeError(401, 'Current password is incorrect.', ABOUT_ME_ERROR_CODES.INVALID_PASSWORD);
    }
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  const { error: updateError } = await db
    .from('member_credentials')
    .update({
      password_hash: passwordHash,
      is_temp_password: false,
      password_set_at: now.toISOString(),
    })
    .eq('id', credentials.id);
  if (updateError) throw aboutMeUnavailable(updateError);

  return {
    aboutMeV1: true,
    serverTime: now.toISOString(),
    changed: true,
  };
}

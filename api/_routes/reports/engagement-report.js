import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { loadEngagementSettings, saveEngagementSettings, engagementCohort } from '../../_lib/engagementReportSettings.js';
import { isResourceExcluded } from '../../_lib/roleVisibility.js';
import { resolvePrimaryOrganizationId } from '../../_lib/primaryOrganization.js';
import {
  startOfWeek, endOfWeek, subWeeks,
  startOfDay, endOfDay,
  format, parseISO, differenceInCalendarDays,
  subDays,
} from 'date-fns';

export const ENGAGEMENT_REPORT_FEATURE = 'reports.org-engagement';

export async function authorizeEngagementReport(context, db = supabase) {
  if (context?.tenantMismatch) {
    return { allowed: false, status: 409, error: 'Workspace context mismatch' };
  }
  if (!context?.isAuthenticated || !context.tenantId) {
    return { allowed: false, status: 401, error: 'Authentication required' };
  }

  // Tenant dashboard users are the established explicit admin bypass. Portal
  // members are authorized independently by the report-specific capability.
  if (context.tenantUserId) return { allowed: true };
  if (!context.roleId || !db) {
    return { allowed: false, status: 403, error: 'Engagement Report permission required' };
  }

  try {
    const { data: role, error } = await db
      .from('role')
      .select('excluded_features')
      .eq('tenant_id', context.tenantId)
      .eq('id', context.roleId)
      .maybeSingle();
    if (error || !role) {
      return { allowed: false, status: 403, error: 'Engagement Report permission required' };
    }

    const exclusions = [
      ...(Array.isArray(role.excluded_features) ? role.excluded_features : []),
      ...(Array.isArray(context.memberExcludedFeatures) ? context.memberExcludedFeatures : []),
    ];
    const canViewReport = !isResourceExcluded(exclusions, ENGAGEMENT_REPORT_FEATURE);
    if (!canViewReport) {
      return { allowed: false, status: 403, error: 'Engagement Report permission required' };
    }
    return { allowed: true };
  } catch (error) {
    console.error('[Engagement Report] Failed to verify access:', error);
    return { allowed: false, status: 403, error: 'Engagement Report permission required' };
  }
}

export function createEngagementReportHandler(deps = {}) {
  const db = deps.db === undefined ? supabase : deps.db;
  const getContext = deps.getTenantContext || getTenantContext;

  return async function handler(req, res) {
   res.setHeader?.('Cache-Control', 'private, no-store');
   const settingsRequest = req.query?.settings === 'true';
   if (req.method !== 'GET' && !(settingsRequest && req.method === 'PUT')) {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!db) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  try {
    const tenantContext = await getContext(req);
    const access = await authorizeEngagementReport(tenantContext, db);
    if (!access.allowed) {
      return res.status(access.status).json({ error: access.error });
    }

    const { tenantId } = tenantContext;
    if (settingsRequest) {
      const individuallyDeniedAdmin = !tenantContext.tenantUserId
        && (!tenantContext.roleId || isResourceExcluded(
          Array.isArray(tenantContext.memberExcludedFeatures) ? tenantContext.memberExcludedFeatures : [],
          'admin.role-management',
        ));
      const canManage = !individuallyDeniedAdmin
        && await (deps.hasAdminAccess || hasAdminAccess)(tenantContext);
      if (req.method === 'PUT' && !canManage) {
        return res.status(403).json({ error: 'Workspace administrator access required' });
      }
      const settings = req.method === 'PUT'
        ? await saveEngagementSettings(db, tenantId, req.body)
        : await loadEngagementSettings(db, tenantId);
      return res.status(200).json({ ...settings, canManage, tenantId });
    }
    const { weekOffset = '0', startDate, endDate } = req.query;

    let periodStart;
    let periodEnd;

    const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
    const hasStart = typeof startDate === 'string' && startDate.length > 0;
    const hasEnd = typeof endDate === 'string' && endDate.length > 0;

    if (hasStart !== hasEnd) {
      return res.status(400).json({ error: 'Both startDate and endDate must be provided together' });
    }

    const hasCustomRange = hasStart && hasEnd;
    if (hasCustomRange && (!isoDateRe.test(startDate) || !isoDateRe.test(endDate))) {
      return res.status(400).json({ error: 'startDate and endDate must be in yyyy-MM-dd format' });
    }

    if (hasCustomRange) {
      const parsedStart = parseISO(startDate);
      const parsedEnd = parseISO(endDate);
      if (Number.isNaN(parsedStart.getTime()) || Number.isNaN(parsedEnd.getTime())) {
        return res.status(400).json({ error: 'Invalid startDate or endDate' });
      }
      if (parsedStart > parsedEnd) {
        return res.status(400).json({ error: 'startDate must be on or before endDate' });
      }
      periodStart = startOfDay(parsedStart);
      periodEnd = endOfDay(parsedEnd);
    } else {
      const offset = parseInt(weekOffset, 10) || 0;
      const now = new Date();
      const targetDate = offset > 0 ? subWeeks(now, offset) : now;
      periodStart = startOfWeek(targetDate, { weekStartsOn: 1 });
      periodEnd = endOfWeek(targetDate, { weekStartsOn: 1 });
    }

    const periodLengthDays = differenceInCalendarDays(periodEnd, periodStart) + 1;
    const prevPeriodEnd = endOfDay(subDays(periodStart, 1));
    const prevPeriodStart = startOfDay(subDays(periodStart, periodLengthDays));
    const appliedFilter = await loadEngagementSettings(db, tenantId);
    if (appliedFilter.configured && !appliedFilter.valid) {
      return res.status(409).json({ error: appliedFilter.warning });
    }

    const members = [];
    const memberBatchSize = 1000;
    let memberFrom = 0;
    while (true) {
      const { data: memberBatch, error: membersError } = await db
        .from('member')
        .select('id, first_name, last_name, email, organization_id, last_activity, login_enabled, profile_photo_url')
        .eq('tenant_id', tenantId)
        .not('organization_id', 'is', null)
        .not('email', 'ilike', 'deleted_%@deleted.local')
        .order('id')
        .range(memberFrom, memberFrom + memberBatchSize - 1);

      if (membersError) {
        console.error('[Engagement Report] Error fetching members:', membersError);
        return res.status(500).json({ error: 'Failed to fetch members' });
      }

      const batch = memberBatch || [];
      members.push(...batch);
      if (batch.length < memberBatchSize) break;
      memberFrom += memberBatchSize;
    }

    const orgIds = [...new Set((members || []).map(m => m.organization_id).filter(Boolean))];

    let organizations = {};
    if (orgIds.length > 0) {
      const batchSize = 100;
      for (let i = 0; i < orgIds.length; i += batchSize) {
        const batch = orgIds.slice(i, i + batchSize);
        const { data: orgs, error: orgsError } = await db
          .from('organization')
          .select('id, name')
          .eq('tenant_id', tenantId)
          .in('id', batch);

        if (orgsError) throw new Error('Failed to fetch organisations');
        if (orgs) {
          for (const org of orgs) {
            organizations[org.id] = org.name;
          }
        }
      }
    }

    const orgMap = new Map();
    const cohort = await engagementCohort(db, tenantId, Object.keys(organizations), appliedFilter);
    const memberToOrg = new Map();

    for (const member of (members || [])) {
      const orgId = member.organization_id;
      if (!orgId || !cohort.has(orgId)) continue;
      memberToOrg.set(member.id, orgId);

      if (!orgMap.has(orgId)) {
        orgMap.set(orgId, {
          organizationId: orgId,
          organizationName: organizations[orgId] || 'Unknown Organisation',
          totalMembers: 0,
          activeMembers: 0,
          prevActiveMembers: 0,
          lastMeetingDate: null,
          learningEnrolments: 0,
          learningCompletions: 0,
          members: [],
        });
      }

      const orgData = orgMap.get(orgId);
      orgData.totalMembers++;

      const lastActivity = member.last_activity ? new Date(member.last_activity) : null;
      const isActiveThisPeriod = lastActivity && lastActivity >= periodStart && lastActivity <= periodEnd;
      const isActivePrevPeriod = lastActivity && lastActivity >= prevPeriodStart && lastActivity <= prevPeriodEnd;

      if (isActiveThisPeriod) {
        orgData.activeMembers++;
      }
      if (isActivePrevPeriod) {
        orgData.prevActiveMembers++;
      }

      orgData.members.push({
        id: member.id,
        name: `${member.first_name || ''} ${member.last_name || ''}`.trim() || 'Unknown',
        email: member.email,
        profilePhoto: member.profile_photo_url,
        lastActivity: member.last_activity,
        isActiveThisWeek: isActiveThisPeriod,
        isActiveThisPeriod,
        loginEnabled: member.login_enabled !== false,
        learningEnrolments: 0,
        learningCompletions: 0,
      });
    }

    if (memberToOrg.size > 0) {
      const primaryOrganizationId = await resolvePrimaryOrganizationId(db, tenantId);
      const meetingDateById = new Map();
      let meetingsUnavailable = false;
      let meetingFrom = 0;
      const meetingBatchSize = 1000;
      while (true) {
        const { data: meetingBatch, error: meetingsError } = await db
          .from('crm_member_meeting')
          .select('id, occurred_at')
          .eq('tenant_id', tenantId)
          .order('id')
          .range(meetingFrom, meetingFrom + meetingBatchSize - 1);

        if (meetingsError) {
          if (['42P01', 'PGRST205'].includes(meetingsError.code)) {
            meetingsUnavailable = true;
            break;
          }
          console.error('[Engagement Report] Error fetching meetings:', meetingsError);
          meetingsUnavailable = true;
          break;
        }
        const batch = meetingBatch || [];
        for (const row of batch) {
          if (row.id && row.occurred_at) meetingDateById.set(row.id, row.occurred_at);
        }
        if (batch.length < meetingBatchSize) break;
        meetingFrom += meetingBatchSize;
      }

      if (!meetingsUnavailable && meetingDateById.size > 0) {
        let attendeeFrom = 0;
        while (true) {
          const { data: attendeeBatch, error: attendeesError } = await db
            .from('crm_member_meeting_attendee')
            .select('meeting_id, member_id')
            .eq('tenant_id', tenantId)
            .order('meeting_id')
            .order('member_id')
            .range(attendeeFrom, attendeeFrom + meetingBatchSize - 1);

          if (attendeesError) {
            console.error('[Engagement Report] Error fetching meeting attendees:', attendeesError);
            break;
          }
          const batch = attendeeBatch || [];
          for (const row of batch) {
            const orgId = memberToOrg.get(row.member_id);
            if (!orgId || (primaryOrganizationId && orgId === primaryOrganizationId)) continue;
            const occurredAt = meetingDateById.get(row.meeting_id);
            if (!occurredAt) continue;
            const orgData = orgMap.get(orgId);
            if (!orgData) continue;
            const currentTs = orgData.lastMeetingDate ? Date.parse(orgData.lastMeetingDate) : -Infinity;
            const nextTs = Date.parse(occurredAt);
            if (Number.isFinite(nextTs) && nextTs > currentTs) {
              orgData.lastMeetingDate = occurredAt;
            }
          }
          if (batch.length < meetingBatchSize) break;
          attendeeFrom += meetingBatchSize;
        }
      }
    }

    // Load LMS learning enrolments and completions for the selected period
    let learningAvailable = true;
    if (memberToOrg.size > 0) {
      const memberLookup = new Map();
      for (const orgData of orgMap.values()) {
        for (const m of orgData.members) {
          memberLookup.set(m.id, { orgData, memberData: m });
        }
      }

      const lmsBatchSize = 1000;
      let enrolFrom = 0;
      while (true) {
        const { data: enrolBatch, error: enrolError } = await db
          .from('lms_enrolment')
          .select('id, member_id, status, enrolled_at')
          .eq('tenant_id', tenantId)
          .order('id')
          .range(enrolFrom, enrolFrom + lmsBatchSize - 1);

        if (enrolError) {
          if (['42P01', 'PGRST205'].includes(enrolError.code)) {
            learningAvailable = false;
            break;
          }
          console.error('[Engagement Report] Error fetching LMS enrolments:', enrolError);
          learningAvailable = false;
          break;
        }
        const batch = enrolBatch || [];
        for (const row of batch) {
          if (row.status === 'cancelled' || row.status === 'pending_payment') continue;
          const entry = memberLookup.get(row.member_id);
          if (!entry) continue;
          const enrolledDt = row.enrolled_at ? new Date(row.enrolled_at) : null;
          if (enrolledDt && !Number.isNaN(enrolledDt.getTime()) && enrolledDt >= periodStart && enrolledDt <= periodEnd) {
            entry.orgData.learningEnrolments += 1;
            entry.memberData.learningEnrolments += 1;
          }
        }
        if (batch.length < lmsBatchSize) break;
        enrolFrom += lmsBatchSize;
      }

      if (learningAvailable) {
        let compFrom = 0;
        while (true) {
          const { data: compBatch, error: compError } = await db
            .from('lms_course_completion')
            .select('id, member_id, completed_at')
            .eq('tenant_id', tenantId)
            .order('id')
            .range(compFrom, compFrom + lmsBatchSize - 1);

          if (compError) {
            if (['42P01', 'PGRST205'].includes(compError.code)) {
              learningAvailable = false;
              break;
            }
            console.error('[Engagement Report] Error fetching LMS completions:', compError);
            learningAvailable = false;
            break;
          }
          const batch = compBatch || [];
          for (const row of batch) {
            const entry = memberLookup.get(row.member_id);
            if (!entry) continue;
            const compDt = row.completed_at ? new Date(row.completed_at) : null;
            if (compDt && !Number.isNaN(compDt.getTime()) && compDt >= periodStart && compDt <= periodEnd) {
              entry.orgData.learningCompletions += 1;
              entry.memberData.learningCompletions += 1;
            }
          }
          if (batch.length < lmsBatchSize) break;
          compFrom += lmsBatchSize;
        }
      }
    }

    const orgList = Array.from(orgMap.values()).map(org => {
      const engagementRate = org.totalMembers > 0
        ? Math.round((org.activeMembers / org.totalMembers) * 100)
        : 0;

      let trend = 'stable';
      if (org.activeMembers > org.prevActiveMembers) trend = 'up';
      else if (org.activeMembers < org.prevActiveMembers) trend = 'down';

      const trendDiff = org.activeMembers - org.prevActiveMembers;

      org.members.sort((a, b) => {
        if (a.isActiveThisPeriod && !b.isActiveThisPeriod) return -1;
        if (!a.isActiveThisPeriod && b.isActiveThisPeriod) return 1;
        const aDate = a.lastActivity ? new Date(a.lastActivity).getTime() : 0;
        const bDate = b.lastActivity ? new Date(b.lastActivity).getTime() : 0;
        return bDate - aDate;
      });

      return {
        ...org,
        engagementRate,
        trend,
        trendDiff,
      };
    });

    orgList.sort((a, b) => {
      if (b.activeMembers !== a.activeMembers) return b.activeMembers - a.activeMembers;
      return b.engagementRate - a.engagementRate;
    });

    orgList.forEach((org, idx) => {
      org.rank = idx + 1;
    });

    const totalOrgsWithActivity = orgList.filter(o => o.activeMembers > 0).length;
    const totalActiveMembers = orgList.reduce((sum, o) => sum + o.activeMembers, 0);
    const totalMembers = orgList.reduce((sum, o) => sum + o.totalMembers, 0);
    const totalLearningEnrolments = learningAvailable
      ? orgList.reduce((sum, o) => sum + (o.learningEnrolments || 0), 0)
      : null;
    const totalLearningCompletions = learningAvailable
      ? orgList.reduce((sum, o) => sum + (o.learningCompletions || 0), 0)
      : null;
    const overallEngagementRate = totalMembers > 0
      ? Math.round((totalActiveMembers / totalMembers) * 100)
      : 0;
    const topOrg = orgList.length > 0 && orgList[0].activeMembers > 0
      ? orgList[0].organizationName
      : null;

    const periodPayload = {
      start: format(periodStart, 'yyyy-MM-dd'),
      end: format(periodEnd, 'yyyy-MM-dd'),
      label: `${format(periodStart, 'dd MMM yyyy')} - ${format(periodEnd, 'dd MMM yyyy')}`,
    };

    return res.status(200).json({
      organizations: orgList,
      appliedFilter,
      summary: {
        totalOrganizations: orgList.length,
        totalOrgsWithActivity,
        totalActiveMembers,
        totalMembers,
        overallEngagementRate,
        topOrganization: topOrg,
        learningAvailable,
        totalLearningEnrolments,
        totalLearningCompletions,
      },
      period: {
        ...periodPayload,
        previousStart: format(prevPeriodStart, 'yyyy-MM-dd'),
        previousEnd: format(prevPeriodEnd, 'yyyy-MM-dd'),
      },
      week: {
        ...periodPayload,
        offset: hasCustomRange ? null : (parseInt(weekOffset, 10) || 0),
      },
      lastUpdated: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Engagement Report] Error:', error);
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to fetch engagement report' });
  }
  };
}

export default createEngagementReportHandler();

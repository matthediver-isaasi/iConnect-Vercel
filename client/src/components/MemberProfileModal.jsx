import { useState, useMemo } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  User, Mail, FileText, Trophy, Calendar, Building2, Briefcase,
  ChevronDown, ChevronUp, Linkedin, Copy, Check, Layers
} from "lucide-react";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { isVisibleOnBack, isFieldVisibleOnBackFor, getDirectoryOrderedFields, enrichFieldForDirectory, isFieldInDirectory, hasDirectoryFieldValue, resolveBackFieldOrder, MEMBER_BACK_DEFAULT_ORDER, groupBackOrderItems, applyCoreFieldVisibility, resolveCustomFieldsLabel, resolveMemberOrganizationGroup } from "@/utils/directorySettings";
import { CustomFieldFileDisplay } from "@/components/CustomFieldFileUpload";
import { DirectoryContactValue } from "@/components/directory/DirectoryContactValue";

// `backFieldOrder`: optional per-directory back-of-card order override
// (dynamic_directory.back_field_order); falls back to the tenant default in
// member_directory_display, then the hardcoded default.
// `coreFieldVisibility`: optional per-directory core-field visibility
// overrides (dynamic_directory.core_field_visibility) layered over the
// tenant-global member_directory_display settings.
// `customFieldsLabel`: optional per-directory override for the heading above
// the custom-field grid; falls back to the tenant-global
// member_directory_display custom_fields_label, then "Additional Information".
export default function MemberProfileModal({ memberId, open, onOpenChange, backFieldOrder = null, coreFieldVisibility = null, customFieldsLabel = null }) {
  const { isFeatureExcluded } = useMemberAccess();
  const canViewMemberBiography = !isFeatureExcluded('view_member_biography');

  const [bioExpanded, setBioExpanded] = useState(false);
  const [emailCopied, setEmailCopied] = useState(false);

  const { data: member } = useQuery({
    queryKey: ['member-profile-member', memberId],
    enabled: open && !!memberId,
    queryFn: async () => {
      try {
        return await base44.entities.Member.get(memberId);
      } catch {
        return null;
      }
    },
    staleTime: 60 * 1000,
  });

  const { data: globalDisplaySettings } = useQuery({
    queryKey: ['memberDirectoryDisplay'],
    enabled: open,
    queryFn: async () => {
      const allSettings = await base44.entities.SystemSettings.list();
      const setting = allSettings.find(s => s.setting_key === 'member_directory_display');
      if (setting?.setting_value) {
        try {
          return JSON.parse(setting.setting_value);
        } catch {
          return defaultDisplaySettings();
        }
      }
      return defaultDisplaySettings();
    },
    staleTime: 0,
  });

  // Per-directory core-field visibility overrides layered over the
  // tenant-global settings (no overrides = identical to the global config).
  const displaySettings = useMemo(
    () => applyCoreFieldVisibility(globalDisplaySettings, coreFieldVisibility),
    [globalDisplaySettings, coreFieldVisibility]
  );

  const { data: roles = [] } = useQuery({
    queryKey: ['roles'],
    enabled: open,
    queryFn: () => base44.entities.Role.list(),
    staleTime: 5 * 60 * 1000,
  });

  const { data: organizations = [] } = useQuery({
    queryKey: ['organizations'],
    enabled: open,
    queryFn: () => base44.entities.Organization.list(),
    staleTime: 5 * 60 * 1000,
  });

  const { data: organizationGroups = [] } = useQuery({
    queryKey: ['organization-groups'],
    enabled: open,
    queryFn: () => base44.entities.OrganizationGroup.listAll(),
    staleTime: 5 * 60 * 1000,
  });

  const { data: awards = [] } = useQuery({
    queryKey: ['awards'],
    enabled: open,
    queryFn: async () => {
      const all = await base44.entities.Award.list();
      return all.filter(a => a.is_active);
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: offlineAssignments = [] } = useQuery({
    queryKey: ['offline-assignments'],
    enabled: open,
    queryFn: () => base44.entities.OfflineAwardAssignment.list(),
    staleTime: 60 * 1000,
  });

  const { data: offlineAwards = [] } = useQuery({
    queryKey: ['offline-awards'],
    enabled: open,
    queryFn: async () => {
      const all = await base44.entities.OfflineAward.list();
      return all.filter(a => a.is_active);
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: allBookings = [] } = useQuery({
    queryKey: ['all-bookings'],
    enabled: open,
    queryFn: () => base44.entities.Booking.list(),
    staleTime: 60 * 1000,
  });

  const { data: allArticles = [] } = useQuery({
    queryKey: ['all-articles'],
    enabled: open,
    queryFn: () => base44.entities.BlogPost.list(),
    staleTime: 60 * 1000,
  });

  const { data: directoryCustomFields = [] } = useQuery({
    queryKey: ['member-directory-custom-fields'],
    enabled: open,
    queryFn: async () => {
      const isVisibleInMain = (field) => isFieldInDirectory(field, 'main', 'show_in_member_directory');
      const enrich = (field) => enrichFieldForDirectory(field, 'main');
      try {
        const fields = await base44.entities.PreferenceField.list({
          filter: { is_active: true, entity_scope: 'member' },
          sort: { display_order: 'asc' }
        });
        return (fields || []).filter(f => f.entity_scope === 'member' && isVisibleInMain(f)).map(enrich);
      } catch {
        try {
          const allFields = await base44.entities.PreferenceField.list({
            filter: { is_active: true },
            sort: { display_order: 'asc' }
          });
          return (allFields || []).filter(f =>
            (!f.entity_scope || f.entity_scope === 'member') && isVisibleInMain(f)
          ).map(enrich);
        } catch {
          return [];
        }
      }
    },
    staleTime: 5 * 60 * 1000,
  });

  const { data: memberPreferenceValues = [] } = useQuery({
    queryKey: ['all-member-preference-values'],
    enabled: open && directoryCustomFields.length > 0,
    queryFn: async () => {
      try {
        return await base44.entities.MemberPreferenceValue.list() || [];
      } catch {
        return [];
      }
    },
    staleTime: 60 * 1000,
  });

  const memberPreferenceMap = useMemo(() => {
    if (!member) return {};
    const map = {};
    memberPreferenceValues.forEach(pv => {
      if (pv.member_id !== member.id) return;
      if (!map[pv.member_id]) map[pv.member_id] = {};
      let normalizedValue = pv.value;
      if (typeof pv.value === 'string') {
        const trimmed = pv.value.trim();
        if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
          try { normalizedValue = JSON.parse(trimmed); } catch {}
        }
      }
      const fieldId = pv.field_id || pv.preference_field_id;
      if (fieldId) {
        map[pv.member_id][fieldId] = normalizedValue;
      }
    });
    return map;
  }, [member, memberPreferenceValues]);

  const stats = useMemo(() => {
    if (!member) return { publishedArticles: 0, eventsAttended: 0, onlineAwards: [], offlineAwards: [], totalAwards: 0 };

    const publishedArticles = allArticles.filter(
      a => a.author_id === member.id && a.status === 'published'
    ).length;

    const eventsAttended = allBookings.filter(
      b => b.member_id === member.id && b.status === 'confirmed'
    ).length;

    const earnedOnlineAwards = awards.filter(award => {
      const stat = award.award_type === 'events_attended' ? eventsAttended :
                   award.award_type === 'articles_published' ? publishedArticles : 0;
      return stat >= award.threshold;
    });

    const memberOfflineAssignments = offlineAssignments.filter(a => a.member_id === member.id);
    const earnedOfflineAwards = memberOfflineAssignments
      .map(assignment => offlineAwards.find(award => award.id === assignment.offline_award_id))
      .filter(Boolean);

    return {
      publishedArticles,
      eventsAttended,
      onlineAwards: earnedOnlineAwards,
      offlineAwards: earnedOfflineAwards,
      totalAwards: earnedOnlineAwards.length + earnedOfflineAwards.length
    };
  }, [member, allArticles, allBookings, awards, offlineAssignments, offlineAwards]);

  const handleOpenChange = (nextOpen) => {
    if (!nextOpen) {
      setBioExpanded(false);
      setEmailCopied(false);
    }
    onOpenChange(nextOpen);
  };

  const handleEmailMember = (email) => {
    window.location.href = `mailto:${email}`;
  };

  const handleCopyEmail = async (email) => {
    try {
      await navigator.clipboard.writeText(email);
      setEmailCopied(true);
      toast.success("Email address copied to clipboard");
      setTimeout(() => setEmailCopied(false), 2000);
    } catch {
      toast.error("Failed to copy email address");
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="sr-only">Member Information</DialogTitle>
        </DialogHeader>

        {member && (
          <div className="space-y-6">
            <div className="flex items-start gap-6">
              <div className="flex-shrink-0">
                {isVisibleOnBack(displaySettings, 'show_profile_photo') && member.profile_photo_url ? (
                  <img
                    src={member.profile_photo_url}
                    alt={`${member.first_name} ${member.last_name}`}
                    className="w-24 h-24 rounded-full object-cover border-4 border-slate-200"
                  />
                ) : (
                  <div className="w-24 h-24 rounded-full bg-gradient-to-br from-blue-100 to-blue-200 flex items-center justify-center border-4 border-slate-200">
                    <User className="w-12 h-12 text-blue-600" />
                  </div>
                )}
              </div>

              <div className="flex-1">
                <h2 className="text-2xl font-bold text-slate-900 mb-2">
                  {member.first_name} {member.last_name}
                </h2>
                {isVisibleOnBack(displaySettings, 'show_job_title') && member.job_title && (
                  <div className="flex items-center gap-2 text-slate-600 mb-3">
                    <Briefcase className="w-4 h-4" />
                    <span>{member.job_title}</span>
                  </div>
                )}
                {isVisibleOnBack(displaySettings, 'show_role') && (() => {
                  const role = roles.find(r => r.id === member.role_id);
                  return role ? (
                    <Badge
                      variant="secondary"
                      className="bg-blue-100 text-blue-700"
                    >
                      {role.name}
                    </Badge>
                  ) : null;
                })()}
              </div>
            </div>

            {(() => {
              // Unified back-of-card ordering: sections render in the resolved
              // order (directory override → tenant default → hardcoded default).
              const orderedFields = getDirectoryOrderedFields(directoryCustomFields, displaySettings);
              const resolvedOrder = resolveBackFieldOrder({
                directoryOrder: backFieldOrder,
                tenantOrder: displaySettings?.back_field_order,
                defaultOrder: MEMBER_BACK_DEFAULT_ORDER,
                customFields: orderedFields,
              });
              const fieldById = new Map(orderedFields.map(f => [String(f.id), f]));
              const memberValues = memberPreferenceMap[member.id] || {};

              const renderCustomField = (field) => {
                let displayValue = memberValues[field.id];
                if (field.field_type === 'picklist' && displayValue) {
                  const arr = Array.isArray(displayValue) ? displayValue : (() => {
                    try { return JSON.parse(displayValue); } catch { return [displayValue]; }
                  })();
                  if (Array.isArray(arr) && field.options) {
                    displayValue = arr
                      .map(v => field.options.find(o => o.value === v)?.label || v)
                      .join(', ');
                  }
                } else if (field.field_type === 'dropdown' && displayValue && field.options) {
                  const option = field.options.find(o => o.value === displayValue);
                  if (option) displayValue = option.label;
                } else if (field.field_type === 'boolean') {
                  displayValue = displayValue === true || displayValue === 'true' ? 'Yes' : 'No';
                } else if (field.field_type === 'date' && displayValue) {
                  try {
                    displayValue = new Date(displayValue).toLocaleDateString();
                  } catch {}
                }
                return (
                  <div key={field.id} className="bg-slate-50 rounded-lg p-3 border border-slate-200" data-testid={`custom-field-${field.id}`}>
                    <p className="text-xs font-medium text-slate-500 mb-1">{field._displayLabel || field.label}</p>
                      {field.field_type === 'file'
                        ? <CustomFieldFileDisplay value={memberValues[field.id]} fieldId={`profile-${field.id}`} />
                        : <p className="text-sm text-slate-900 break-words"><DirectoryContactValue field={field} value={memberValues[field.id]}>{String(displayValue)}</DirectoryContactValue></p>}
                  </div>
                );
              };

              const items = [];
              for (const key of resolvedOrder) {
                if (key === 'show_organization') {
                  if (!isVisibleOnBack(displaySettings, 'show_organization')) continue;
                  const organization = organizations.find(o => o.id === member.organization_id);
                  if (!organization) continue;
                  items.push({ kind: 'block', node: (
                    <div key={key} className="bg-slate-50 rounded-lg p-4 border border-slate-200">
                      <div className="flex items-center gap-2 text-slate-700">
                        <Building2 className="w-5 h-5 text-blue-600" />
                        <span className="font-semibold">{organization.name}</span>
                      </div>
                    </div>
                  ) });
                } else if (key === 'show_organization_group') {
                  if (!isVisibleOnBack(displaySettings, 'show_organization_group')) continue;
                  const organization = organizations.find(o => o.id === member.organization_id);
                  const organizationGroup = resolveMemberOrganizationGroup(member, organization, organizationGroups);
                  if (!organizationGroup?.name) continue;
                  items.push({ kind: 'block', node: (
                    <div key={key} className="bg-slate-50 rounded-lg p-4 border border-slate-200" data-testid="detail-member-org-group">
                      <div className="flex items-center gap-2 text-slate-700">
                        <Layers className="w-5 h-5 text-blue-600" />
                        <div>
                          <p className="text-xs font-medium text-slate-500">Organisation Group</p>
                          <span className="font-semibold">{organizationGroup.name}</span>
                        </div>
                      </div>
                    </div>
                  ) });
                } else if (key === 'show_bio_in_popup') {
                  if (!isVisibleOnBack(displaySettings, 'show_bio_in_popup') || !member.biography || !canViewMemberBiography) continue;
                  items.push({ kind: 'block', node: (
                    <div key={key} className="bg-slate-50 rounded-lg p-4 border border-slate-200 space-y-2">
                      <p className="text-xs font-medium text-slate-500">About</p>
                      <p className={`text-sm text-slate-900 leading-relaxed ${!bioExpanded ? 'line-clamp-4' : ''}`}>
                        {member.biography}
                      </p>
                      {member.biography.length > 300 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setBioExpanded(!bioExpanded)}
                          className="text-blue-600 hover:text-blue-700 p-0 h-auto font-medium"
                        >
                          {bioExpanded ? (
                            <><ChevronUp className="w-4 h-4 mr-1" />Show less</>
                          ) : (
                            <><ChevronDown className="w-4 h-4 mr-1" />Read more</>
                          )}
                        </Button>
                      )}
                    </div>
                  ) });
                } else if (key === 'show_events') {
                  if (!isVisibleOnBack(displaySettings, 'show_events')) continue;
                  items.push({ kind: 'stat', node: (
                    <div key={key} className="bg-gradient-to-br from-green-50 to-green-100 rounded-lg p-4 border border-green-200">
                      <div className="flex items-center gap-2 mb-1">
                        <Calendar className="w-5 h-5 text-green-600" />
                        <span className="text-sm font-medium text-green-900">Events Attended</span>
                      </div>
                      <p className="text-2xl font-bold text-green-700">{stats.eventsAttended}</p>
                    </div>
                  ) });
                } else if (key === 'show_articles') {
                  if (!isVisibleOnBack(displaySettings, 'show_articles')) continue;
                  items.push({ kind: 'stat', node: (
                    <div key={key} className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-lg p-4 border border-purple-200">
                      <div className="flex items-center gap-2 mb-1">
                        <FileText className="w-5 h-5 text-purple-600" />
                        <span className="text-sm font-medium text-purple-900">Articles Published</span>
                      </div>
                      <p className="text-2xl font-bold text-purple-700">{stats.publishedArticles}</p>
                    </div>
                  ) });
                } else if (key.startsWith('custom:')) {
                  const field = fieldById.get(key.slice(7));
                  if (!field) continue;
                  if (!isFieldVisibleOnBackFor(field, displaySettings)) continue;
                  if (!hasDirectoryFieldValue(field, memberValues[field.id])) continue;
                  items.push({ kind: 'custom', node: renderCustomField(field) });
                } else if (key === 'show_awards') {
                  if (!isVisibleOnBack(displaySettings, 'show_awards') || !(stats.totalAwards > 0)) continue;
                  items.push({ kind: 'block', node: (
                    <div key={key} className="space-y-3">
                      <h3 className="text-sm font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-2">
                        <Trophy className="w-4 h-4 text-warning" />
                        Awards & Recognition ({stats.totalAwards})
                      </h3>
                      <div className="grid grid-cols-2 gap-3">
                        {stats.onlineAwards.map(award => (
                          <div key={award.id} className="bg-gradient-to-br from-amber-50 to-amber-100 rounded-lg p-3 border border-warning/30">
                            <div className="flex items-center gap-2">
                              {award.image_url && (
                                <img src={award.image_url} alt={award.name} className="w-8 h-8 object-contain" />
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-semibold text-warning line-clamp-1">{award.name}</p>
                                {award.description && (
                                  <p className="text-xs text-warning line-clamp-1">{award.description}</p>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                        {stats.offlineAwards.map(award => (
                          <div key={award.id} className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-lg p-3 border border-purple-200">
                            <div className="flex items-center gap-2">
                              {award.image_url && (
                                <img src={award.image_url} alt={award.name} className="w-8 h-8 object-contain" />
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-semibold text-purple-900 line-clamp-1">{award.name}</p>
                                {award.period_text && (
                                  <p className="text-xs text-purple-700">{award.period_text}</p>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) });
                } else if (key === 'show_linkedin') {
                  if (!isVisibleOnBack(displaySettings, 'show_linkedin') || !member.linkedin_url) continue;
                  items.push({ kind: 'block', node: (
                    <Button
                      key={key}
                      onClick={() => window.open(member.linkedin_url, '_blank')}
                      variant="outline"
                      className="w-full"
                      size="lg"
                    >
                      <Linkedin className="w-5 h-5 mr-2" />
                      View LinkedIn Profile
                    </Button>
                  ) });
                }
                // show_profile_photo / show_job_title render in the fixed header above.
              }

              // Batch consecutive stat/custom items into their grid layouts.
              return groupBackOrderItems(items).map((section, idx) => {
                if (section.type === 'stat') {
                  return (
                    <div key={`stats-${idx}`} className="grid grid-cols-2 gap-4">
                      {section.items.map(it => it.node)}
                    </div>
                  );
                }
                if (section.type === 'custom') {
                  return (
                    <div key={`customs-${idx}`} className="space-y-3 pt-4 border-t border-slate-200">
                      <h3 className="text-sm font-semibold text-slate-900 uppercase tracking-wide">{resolveCustomFieldsLabel(customFieldsLabel, globalDisplaySettings?.custom_fields_label)}</h3>
                      <div className="grid grid-cols-2 gap-3">{section.items.map(it => it.node)}</div>
                    </div>
                  );
                }
                return section.items[0].node;
              });
            })()}

            {isVisibleOnBack(displaySettings, 'show_email') && (
              <div className="pt-4 border-t border-slate-200 space-y-3">
                {member.email && (
                  <div className="flex items-center justify-between bg-slate-50 rounded-lg p-3 border border-slate-200">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <Mail className="w-4 h-4 text-slate-500 flex-shrink-0" />
                      <span className="text-sm text-slate-700 truncate" data-testid="text-member-email">
                        {member.email}
                      </span>
                    </div>
                    <TooltipProvider delayDuration={100}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 flex-shrink-0"
                            onClick={() => handleCopyEmail(member.email)}
                            data-testid="button-copy-email"
                          >
                            {emailCopied ? (
                              <Check className="w-4 h-4 text-green-600" />
                            ) : (
                              <Copy className="w-4 h-4 text-slate-500" />
                            )}
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>{emailCopied ? "Copied!" : "Copy"}</p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </div>
                )}

                <Button
                  onClick={() => handleEmailMember(member.email)}
                  className="w-full bg-blue-600 hover:bg-blue-700"
                  size="lg"
                >
                  <Mail className="w-5 h-5 mr-2" />
                  Send Email to {member.first_name}
                </Button>

              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function defaultDisplaySettings() {
  return {
    show_profile_photo: true,
    show_role: true,
    show_events: true,
    show_articles: true,
    show_organization: true,
    show_organization_group: false,
    show_job_title: true,
    show_linkedin: true,
    show_awards: true,
    show_bio_in_popup: true,
    show_email: true,
  };
}

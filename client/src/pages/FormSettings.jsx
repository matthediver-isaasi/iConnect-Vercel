import { useState, useEffect, useRef } from "react";
import { base44 } from "@/api/base44Client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Loader2, Save, ClipboardList, Mail, FileText, Users, Palette, RotateCcw, Briefcase, XCircle, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useMemberAccess } from "@/hooks/useMemberAccess";
import { createPageUrl } from "@/utils";
import { getReadableTextColor } from "@/components/RoleBadge";
import { publicClient } from "@/api/publicClient";
import { FORM_PRIVACY_SETTINGS_KEY, safeFormPrivacyUrl } from "../../../shared/formConsentSettings.js";
import { FORM_SUBMISSION_LINK_EXPIRY_KEY as LINK_EXPIRY_KEY, isValidLinkExpiry, normalizeLinkExpiry } from "@/lib/formSubmissionLinkExpiry";
import { isFormEligibleForAiJourney, normalizeFormAiJourneySettings } from "../../../shared/formAiJourney.js";

const STATS_CARD_DEFS = [
  { key: 'submissions', defaultLabel: 'Submissions', defaultColour: '#dbeafe', Icon: FileText },
  { key: 'jobs', defaultLabel: 'Jobs', defaultColour: '#fef3c7', Icon: Briefcase },
  { key: 'cancellations', defaultLabel: 'Cancellations', defaultColour: '#ffe4e6', Icon: XCircle },
];

export default function FormSettingsPage() {
  const { isFeatureExcluded, isAccessReady } = useMemberAccess();
  const [accessChecked, setAccessChecked] = useState(false);
  const [consentMessage, setConsentMessage] = useState("");
  const [privacySettingsUrl, setPrivacySettingsUrl] = useState("");
  const [settingId, setSettingId] = useState(null);
  const [newsletterFormId, setNewsletterFormId] = useState("");
  const [newsletterSettingId, setNewsletterSettingId] = useState(null);
  const [statsBarRoleIds, setStatsBarRoleIds] = useState([]);
  const [statsBarSettingId, setStatsBarSettingId] = useState(null);
  const [statsBarFormIds, setStatsBarFormIds] = useState([]);
  const [statsBarFormsSettingId, setStatsBarFormsSettingId] = useState(null);
  const [cardStyles, setCardStyles] = useState({});
  const [cardStylesSettingId, setCardStylesSettingId] = useState(null);
  const [linkExpiryDays, setLinkExpiryDays] = useState("7");
  const [linkExpiryError, setLinkExpiryError] = useState("");
  const linkExpiryDirty = useRef(false);
  const [selectedAiFormId, setSelectedAiFormId] = useState("");
  const [aiJourneyDraft, setAiJourneyDraft] = useState(() => normalizeFormAiJourneySettings(null));

  const queryClient = useQueryClient();

  const { data: roles, isLoading: rolesLoading } = useQuery({
    queryKey: ['all-roles-list'],
    queryFn: () => base44.entities.Role.list(),
    staleTime: 60000,
  });

  const { data: activeForms, isLoading: formsLoading } = useQuery({
    queryKey: ['active-forms-list'],
    queryFn: async () => {
      const allForms = await base44.entities.Form.list();
      return allForms.filter(f => f.is_active);
    },
    staleTime: 60000,
  });

  const { data: formSettings, isLoading, isError: settingsLoadFailed, refetch: retrySettings } = useQuery({
    queryKey: ['formDefaultSettings'],
    queryFn: async () => {
      const allSettings = await base44.entities.SystemSettings.list();
      const consentSetting = allSettings.find(s => s.setting_key === 'form_default_consent_message');
      const newsletterSetting = allSettings.find(s => s.setting_key === 'newsletter_signup_form_id');
      const statsBarSetting = allSettings.find(s => s.setting_key === 'submission_stats_allowed_roles');
      const statsBarFormsSetting = allSettings.find(s => s.setting_key === 'submission_stats_included_form_ids');
      const cardStylesSetting = allSettings.find(s => s.setting_key === 'submission_stats_card_styles');
      const linkExpirySetting = allSettings.find(s => s.setting_key === LINK_EXPIRY_KEY);
      
      let statsBarFormIds = [];
      if (statsBarFormsSetting?.setting_value) {
        try {
          statsBarFormIds = JSON.parse(statsBarFormsSetting.setting_value);
        } catch (e) {
          statsBarFormIds = [];
        }
      }

      let cardStyles = {};
      if (cardStylesSetting?.setting_value) {
        try {
          const parsed = JSON.parse(cardStylesSetting.setting_value);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            cardStyles = parsed;
          }
        } catch (e) {
          cardStyles = {};
        }
      }

      return {
        id: consentSetting?.id || null,
        consent_message: consentSetting?.setting_value || "",
        privacy_settings_url: allSettings.find(s => s.setting_key === FORM_PRIVACY_SETTINGS_KEY)?.setting_value || "",
        newsletter_setting_id: newsletterSetting?.id || null,
        newsletter_form_id: newsletterSetting?.setting_value || "",
        stats_bar_setting_id: statsBarSetting?.id || null,
        stats_bar_role_ids: statsBarSetting?.setting_value ? JSON.parse(statsBarSetting.setting_value) : [],
        stats_bar_forms_setting_id: statsBarFormsSetting?.id || null,
        stats_bar_form_ids: statsBarFormIds,
        card_styles_setting_id: cardStylesSetting?.id || null,
        card_styles: cardStyles,
        link_expiry_setting_id: linkExpirySetting?.id || null,
        link_expiry_days: normalizeLinkExpiry(linkExpirySetting?.setting_value)
      };
    },
    staleTime: 0,
    refetchOnMount: true,
  });

  useEffect(() => {
    if (isAccessReady) {
      if (isFeatureExcluded('page_FormSettings')) {
        window.location.href = createPageUrl('Events');
      } else {
        setAccessChecked(true);
      }
    }
  }, [isFeatureExcluded, isAccessReady]);

  useEffect(() => {
    if (formSettings) {
      setConsentMessage(formSettings.consent_message || "");
      setPrivacySettingsUrl(formSettings.privacy_settings_url || "");
      setSettingId(formSettings.id || null);
      setNewsletterFormId(formSettings.newsletter_form_id || "");
      setNewsletterSettingId(formSettings.newsletter_setting_id || null);
      setStatsBarRoleIds(formSettings.stats_bar_role_ids || []);
      setStatsBarSettingId(formSettings.stats_bar_setting_id || null);
      setStatsBarFormIds(formSettings.stats_bar_form_ids || []);
      setStatsBarFormsSettingId(formSettings.stats_bar_forms_setting_id || null);
      setCardStyles(formSettings.card_styles || {});
      setCardStylesSettingId(formSettings.card_styles_setting_id || null);
    }
  }, [formSettings]);

  useEffect(() => {
    if (formSettings && !linkExpiryDirty.current) {
      setLinkExpiryDays(formSettings.link_expiry_days);
    }
  }, [formSettings]);

  const saveLinkExpiryMutation = useMutation({
    mutationFn: async (value) => {
      if (!isValidLinkExpiry(value)) {
        throw new Error('Enter a whole number from 1 to 365.');
      }
      const setting = { setting_value: String(Number(value)) };
      if (formSettings?.link_expiry_setting_id) {
        return base44.entities.SystemSettings.update(formSettings.link_expiry_setting_id, setting);
      }
      return base44.entities.SystemSettings.create({
        setting_key: LINK_EXPIRY_KEY,
        ...setting,
        description: 'Lifetime in days for new automatic alert and forwarded submission links'
      });
    },
    onSuccess: (data, value) => {
      linkExpiryDirty.current = false;
      setLinkExpiryDays(String(Number(value)));
      setLinkExpiryError("");
      queryClient.setQueryData(['formDefaultSettings'], (old) => old ? {
        ...old,
        link_expiry_setting_id: data?.id || old.link_expiry_setting_id,
        link_expiry_days: String(Number(value))
      } : old);
      queryClient.invalidateQueries({ queryKey: ['formDefaultSettings'] });
      toast.success('Submission link expiry saved');
    },
    onError: (error) => {
      const message = error?.message || 'Failed to save submission link expiry. Please try again.';
      setLinkExpiryError(message);
      toast.error(message);
    }
  });

  const handleSaveLinkExpiry = (event) => {
    event.preventDefault();
    if (!isValidLinkExpiry(linkExpiryDays)) {
      setLinkExpiryError('Enter a whole number from 1 to 365.');
      return;
    }
    setLinkExpiryError("");
    saveLinkExpiryMutation.mutate(linkExpiryDays);
  };

  const saveSettingsMutation = useMutation({
    mutationFn: async (newConsentMessage) => {
      if (privacySettingsUrl.trim() && !safeFormPrivacyUrl(privacySettingsUrl)) {
        throw new Error('Enter a valid HTTP or HTTPS Privacy Settings URL.');
      }
      await publicClient.saveFormPrivacySettingsUrl(privacySettingsUrl.trim());
      if (settingId) {
        return await base44.entities.SystemSettings.update(settingId, {
          setting_value: newConsentMessage
        });
      } else {
        return await base44.entities.SystemSettings.create({
          setting_key: 'form_default_consent_message',
          setting_value: newConsentMessage,
          description: 'Default consent message displayed below form submit buttons'
        });
      }
    },
    onSuccess: (data) => {
      if (data?.id && !settingId) {
        setSettingId(data.id);
      }
      queryClient.invalidateQueries({ queryKey: ['formDefaultSettings'] });
      queryClient.invalidateQueries({ queryKey: ['formDefaultConsentMessage'] });
      toast.success('Form settings saved successfully');
    },
    onError: (error) => {
      console.error('Failed to save form settings:', error);
      toast.error(error.message || 'Failed to save form settings');
    }
  });

  const saveNewsletterFormMutation = useMutation({
    mutationFn: async (formId) => {
      if (newsletterSettingId) {
        return await base44.entities.SystemSettings.update(newsletterSettingId, {
          setting_value: formId
        });
      } else {
        return await base44.entities.SystemSettings.create({
          setting_key: 'newsletter_signup_form_id',
          setting_value: formId,
          description: 'Form used for newsletter signup in the public footer'
        });
      }
    },
    onSuccess: (data) => {
      if (data?.id && !newsletterSettingId) {
        setNewsletterSettingId(data.id);
      }
      queryClient.invalidateQueries({ queryKey: ['formDefaultSettings'] });
      queryClient.invalidateQueries({ queryKey: ['newsletter-signup-form'] });
      toast.success('Newsletter form setting saved');
    },
    onError: (error) => {
      console.error('Failed to save newsletter form setting:', error);
      toast.error('Failed to save newsletter form setting');
    }
  });

  const saveStatsBarRolesMutation = useMutation({
    mutationFn: async (roleIds) => {
      const value = JSON.stringify(roleIds);
      if (statsBarSettingId) {
        return await base44.entities.SystemSettings.update(statsBarSettingId, {
          setting_value: value
        });
      } else {
        return await base44.entities.SystemSettings.create({
          setting_key: 'submission_stats_allowed_roles',
          setting_value: value,
          description: 'Role IDs that can see the form submissions stats bar in the sidebar'
        });
      }
    },
    onSuccess: (data) => {
      if (data?.id && !statsBarSettingId) {
        setStatsBarSettingId(data.id);
      }
      queryClient.invalidateQueries({ queryKey: ['formDefaultSettings'] });
      queryClient.invalidateQueries({ queryKey: ['form-submission-stats'] });
      toast.success('Stats bar visibility saved');
    },
    onError: (error) => {
      console.error('Failed to save stats bar roles:', error);
      toast.error('Failed to save stats bar visibility settings');
    }
  });

  const saveStatsBarFormsMutation = useMutation({
    mutationFn: async (formIds) => {
      const value = JSON.stringify(formIds);
      if (statsBarFormsSettingId) {
        return await base44.entities.SystemSettings.update(statsBarFormsSettingId, {
          setting_value: value
        });
      } else {
        return await base44.entities.SystemSettings.create({
          setting_key: 'submission_stats_included_form_ids',
          setting_value: value,
          description: 'Form IDs whose submissions count toward the sidebar Submission Stats Bar new-submissions tile'
        });
      }
    },
    onSuccess: (data) => {
      if (data?.id && !statsBarFormsSettingId) {
        setStatsBarFormsSettingId(data.id);
      }
      queryClient.invalidateQueries({ queryKey: ['formDefaultSettings'] });
      queryClient.invalidateQueries({ queryKey: ['form-submission-stats'] });
      toast.success('Stats bar forms saved');
    },
    onError: (error) => {
      console.error('Failed to save stats bar forms:', error);
      toast.error('Failed to save stats bar forms');
    }
  });

  const saveCardStylesMutation = useMutation({
    mutationFn: async (styles) => {
      const value = JSON.stringify(styles);
      if (cardStylesSettingId) {
        return await base44.entities.SystemSettings.update(cardStylesSettingId, {
          setting_value: value
        });
      } else {
        return await base44.entities.SystemSettings.create({
          setting_key: 'submission_stats_card_styles',
          setting_value: value,
          description: 'Per-card background colour and label overrides for the sidebar Submission Stats Bar'
        });
      }
    },
    onSuccess: (data) => {
      if (data?.id && !cardStylesSettingId) {
        setCardStylesSettingId(data.id);
      }
      queryClient.invalidateQueries({ queryKey: ['formDefaultSettings'] });
      queryClient.invalidateQueries({ queryKey: ['form-submission-stats'] });
      toast.success('Stats bar appearance saved');
    },
    onError: (error) => {
      console.error('Failed to save stats bar appearance:', error);
      toast.error('Failed to save stats bar appearance');
    }
  });

  const handleCardLabelChange = (key, label) => {
    const next = { ...cardStyles, [key]: { ...(cardStyles[key] || {}), label } };
    setCardStyles(next);
  };

  const handleCardColourChange = (key, colour) => {
    const next = { ...cardStyles, [key]: { ...(cardStyles[key] || {}), colour } };
    setCardStyles(next);
    saveCardStylesMutation.mutate(next);
  };

  const handleCardTextColorChange = (key, textColor) => {
    const next = { ...cardStyles, [key]: { ...(cardStyles[key] || {}), textColor } };
    setCardStyles(next);
    saveCardStylesMutation.mutate(next);
  };

  const handleCardLabelBlur = () => {
    saveCardStylesMutation.mutate(cardStyles);
  };

  const handleResetCard = (key) => {
    const next = { ...cardStyles };
    delete next[key];
    setCardStyles(next);
    saveCardStylesMutation.mutate(next);
  };

  const handleToggleStatsForm = (formId) => {
    const newFormIds = statsBarFormIds.includes(formId)
      ? statsBarFormIds.filter(id => id !== formId)
      : [...statsBarFormIds, formId];
    setStatsBarFormIds(newFormIds);
    saveStatsBarFormsMutation.mutate(newFormIds);
  };

  const handleSave = () => {
    saveSettingsMutation.mutate(consentMessage);
  };

  const handleNewsletterFormChange = (formId) => {
    setNewsletterFormId(formId);
    saveNewsletterFormMutation.mutate(formId);
  };

  const handleToggleRole = (roleId) => {
    const newRoleIds = statsBarRoleIds.includes(roleId)
      ? statsBarRoleIds.filter(id => id !== roleId)
      : [...statsBarRoleIds, roleId];
    setStatsBarRoleIds(newRoleIds);
    saveStatsBarRolesMutation.mutate(newRoleIds);
  };

  const activeRoles = (roles || []).filter(r => r.is_active !== false);
  const eligibleAiForms = (activeForms || []).filter(f => isFormEligibleForAiJourney(f));
  const selectedAiForm = eligibleAiForms.find(f => f.id === selectedAiFormId) || null;

  useEffect(() => {
    if (selectedAiForm) {
      setAiJourneyDraft(normalizeFormAiJourneySettings(selectedAiForm.ai_journey_settings));
    } else {
      setAiJourneyDraft(normalizeFormAiJourneySettings(null));
    }
  }, [selectedAiForm?.id, selectedAiForm?.ai_journey_settings]);

  const saveAiJourneyMutation = useMutation({
    mutationFn: async ({ formId, settings }) => {
      const normalized = normalizeFormAiJourneySettings(settings);
      return await base44.entities.Form.update(formId, {
        ai_journey_settings: normalized,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['active-forms-list'] });
      toast.success('AI Journey settings saved');
    },
    onError: (error) => {
      toast.error(error?.message || 'Failed to save AI Journey settings');
    },
  });

  if (!accessChecked || isLoading) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center" data-testid="loading-container">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" data-testid="loading-spinner" />
      </div>
    );
  }

  return (
    <div className="min-h-screen p-4 md:p-8" data-testid="form-settings-page">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center gap-3 mb-6">
          <ClipboardList className="w-8 h-8 text-blue-600" />
          <div>
            <h1 className="text-2xl font-bold text-slate-900" data-testid="page-title">Form Settings</h1>
            <p className="text-slate-500">Configure default settings for all forms</p>
          </div>
        </div>

        <Card data-testid="submission-link-expiry-card" className="mb-6">
          <CardHeader>
            <CardTitle>Submission Link Lifetime</CardTitle>
            <CardDescription id="submission-link-expiry-help">
              Applies only to new automatic alert and forwarded submission links for this workspace.
              This does not change submission retention or the expiry of existing links.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveLinkExpiry} noValidate className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="submission-link-expiry-days">Submission link expiry (days)</Label>
                <Input
                  id="submission-link-expiry-days"
                  data-testid="input-submission-link-expiry-days"
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  required
                  value={linkExpiryDays}
                  disabled={settingsLoadFailed || saveLinkExpiryMutation.isPending}
                  aria-invalid={!!linkExpiryError}
                  aria-describedby={`submission-link-expiry-help submission-link-expiry-range${linkExpiryError ? ' submission-link-expiry-error' : ''}`}
                  className="max-w-xs"
                  onChange={(event) => {
                    linkExpiryDirty.current = true;
                    setLinkExpiryDays(event.target.value);
                    setLinkExpiryError("");
                  }}
                />
                <p id="submission-link-expiry-range" className="text-sm text-slate-500">
                  Enter a whole number from 1 to 365. Default: 7 days.
                </p>
                {linkExpiryError && (
                  <p id="submission-link-expiry-error" role="alert" className="text-sm text-red-600">
                    {linkExpiryError}
                  </p>
                )}
                {settingsLoadFailed && (
                  <div role="alert" className="space-y-2">
                    <p className="text-sm text-red-600">Unable to load settings. Retry before saving link expiry.</p>
                    <Button type="button" variant="outline" onClick={() => retrySettings()}>Retry loading settings</Button>
                  </div>
                )}
              </div>
              <Button
                type="submit"
                data-testid="button-save-submission-link-expiry"
                disabled={settingsLoadFailed || saveLinkExpiryMutation.isPending}
              >
                {saveLinkExpiryMutation.isPending ? (
                  <><Loader2 aria-hidden="true" className="w-4 h-4 mr-2 animate-spin" />Saving...</>
                ) : (
                  <><Save aria-hidden="true" className="w-4 h-4 mr-2" />Save Link Expiry</>
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card data-testid="stats-bar-visibility-card" className="mb-6">
          <CardHeader>
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" />
              <CardTitle>Submission Stats Bar Visibility</CardTitle>
            </div>
            <CardDescription>
              Select which roles can see the form submissions stats bar in the sidebar.
              If no roles are selected, the stats bar will not be visible to anyone.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {rolesLoading ? (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading roles...
              </div>
            ) : activeRoles.length === 0 ? (
              <p className="text-sm text-slate-500">No active roles found.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activeRoles.map(role => (
                  <div 
                    key={role.id}
                    className="flex items-center gap-3 p-2 bg-white rounded hover:bg-blue-50 transition-colors cursor-pointer border border-slate-200"
                    onClick={() => handleToggleRole(role.id)}
                    onKeyDown={(e) => e.key === 'Enter' || e.key === ' ' ? handleToggleRole(role.id) : null}
                    tabIndex={0}
                    role="checkbox"
                    aria-checked={statsBarRoleIds.includes(role.id)}
                    data-testid={`role-checkbox-container-${role.id}`}
                  >
                    <Checkbox
                      id={`stats-role-${role.id}`}
                      checked={statsBarRoleIds.includes(role.id)}
                      className="data-[state=checked]:bg-blue-600 data-[state=checked]:border-blue-600 pointer-events-none"
                      tabIndex={-1}
                      data-testid={`checkbox-stats-role-${role.id}`}
                    />
                    <span className="flex-1 text-sm font-medium text-slate-700">
                      <span className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-slate-400" />
                        {role.name}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
            {saveStatsBarRolesMutation.isPending && (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-3 h-3 animate-spin" />
                Saving...
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="stats-bar-forms-card" className="mb-6">
          <CardHeader>
            <div className="flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" />
              <CardTitle>Forms Counted in Stats Bar</CardTitle>
            </div>
            <CardDescription>
              Select which forms feed the "new submissions" tile on the sidebar Submission Stats Bar.
              If none are selected, all forms are counted.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {formsLoading ? (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading forms...
              </div>
            ) : !activeForms || activeForms.length === 0 ? (
              <p className="text-sm text-slate-500">No active forms found.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {activeForms.map(form => (
                  <div
                    key={form.id}
                    className="flex items-center gap-3 p-2 bg-white rounded hover:bg-blue-50 transition-colors cursor-pointer border border-slate-200"
                    onClick={() => handleToggleStatsForm(form.id)}
                    onKeyDown={(e) => e.key === 'Enter' || e.key === ' ' ? handleToggleStatsForm(form.id) : null}
                    tabIndex={0}
                    role="checkbox"
                    aria-checked={statsBarFormIds.includes(form.id)}
                    data-testid={`stats-form-checkbox-container-${form.id}`}
                  >
                    <Checkbox
                      id={`stats-form-${form.id}`}
                      checked={statsBarFormIds.includes(form.id)}
                      className="data-[state=checked]:bg-blue-600 data-[state=checked]:border-blue-600 pointer-events-none"
                      tabIndex={-1}
                      data-testid={`checkbox-stats-form-${form.id}`}
                    />
                    <span className="flex-1 text-sm font-medium text-slate-700">
                      <span className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-slate-400" />
                        {form.name}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
            {saveStatsBarFormsMutation.isPending && (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-3 h-3 animate-spin" />
                Saving...
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="stats-bar-appearance-card" className="mb-6">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Palette className="w-5 h-5 text-blue-600" />
              <CardTitle>Stats Bar Appearance</CardTitle>
            </div>
            <CardDescription>
              Customise the background colour, text colour and label for each card in the sidebar Submission Stats Bar.
              Leave the text colour unset to have it chosen automatically for readability. Leave a card unchanged to use its default style.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {STATS_CARD_DEFS.map(card => {
              const config = cardStyles[card.key] || {};
              const colour = (typeof config.colour === 'string' && config.colour) ? config.colour : '';
              const textColor = (typeof config.textColor === 'string' && config.textColor) ? config.textColor : '';
              const label = (typeof config.label === 'string') ? config.label : '';
              const previewColour = colour || card.defaultColour;
              const previewLabel = label.trim() || null;
              const previewTextColor = textColor || getReadableTextColor(previewColour);
              const isCustomised = !!colour || !!textColor || !!label.trim();
              return (
                <div
                  key={card.key}
                  className="flex flex-col sm:flex-row sm:items-end gap-3 p-3 rounded-md border border-slate-200"
                  data-testid={`stats-card-style-row-${card.key}`}
                >
                  <div className="flex-1 space-y-1">
                    <Label htmlFor={`card-label-${card.key}`} className="text-xs">Label</Label>
                    <Input
                      id={`card-label-${card.key}`}
                      value={label}
                      placeholder={card.defaultLabel}
                      onChange={(e) => handleCardLabelChange(card.key, e.target.value)}
                      onBlur={handleCardLabelBlur}
                      data-testid={`input-card-label-${card.key}`}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`card-colour-${card.key}`} className="text-xs">Colour</Label>
                    <input
                      id={`card-colour-${card.key}`}
                      type="color"
                      value={colour || card.defaultColour}
                      onChange={(e) => handleCardColourChange(card.key, e.target.value)}
                      className="h-9 w-14 rounded-md border border-slate-200 bg-white cursor-pointer p-1"
                      data-testid={`input-card-colour-${card.key}`}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`card-text-colour-${card.key}`} className="text-xs">Text Colour</Label>
                    <input
                      id={`card-text-colour-${card.key}`}
                      type="color"
                      value={textColor || previewTextColor}
                      onChange={(e) => handleCardTextColorChange(card.key, e.target.value)}
                      className="h-9 w-14 rounded-md border border-slate-200 bg-white cursor-pointer p-1"
                      data-testid={`input-card-text-colour-${card.key}`}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Preview</Label>
                    <div
                      className="flex flex-col items-center justify-center gap-1 h-14 w-20 rounded-md border"
                      style={{ backgroundColor: previewColour, color: previewTextColor, borderColor: previewColour }}
                      data-testid={`preview-card-${card.key}`}
                    >
                      <card.Icon className="w-3.5 h-3.5" style={{ color: previewTextColor }} />
                      <span className="text-base font-bold leading-none">0</span>
                      {previewLabel && <span className="text-[10px] font-medium leading-tight text-center px-1 truncate max-w-full">{previewLabel}</span>}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs invisible hidden sm:block">Reset</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleResetCard(card.key)}
                      disabled={!isCustomised || saveCardStylesMutation.isPending}
                      data-testid={`button-reset-card-${card.key}`}
                    >
                      <RotateCcw className="w-3 h-3 mr-1" />
                      Reset
                    </Button>
                  </div>
                </div>
              );
            })}
            {saveCardStylesMutation.isPending && (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-3 h-3 animate-spin" />
                Saving...
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="ai-journey-settings-card" className="mb-6">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-blue-600" />
              <CardTitle>AI Membership Journey</CardTitle>
            </div>
            <CardDescription>
              Enable conversational AI Journey mode on any active standard routing form.
              Applicants can answer questions in natural language, see live membership rates from your active tier configurations, complete specialised form widgets inline, and pay without leaving the chat.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ai-journey-form-select">Select a form to configure</Label>
              <Select
                value={selectedAiFormId}
                onValueChange={setSelectedAiFormId}
                disabled={formsLoading || saveAiJourneyMutation.isPending}
              >
                <SelectTrigger id="ai-journey-form-select" data-testid="select-ai-journey-form">
                  <SelectValue placeholder="Choose an active standard form..." />
                </SelectTrigger>
                <SelectContent>
                  {eligibleAiForms.map((form) => {
                    const enabled = normalizeFormAiJourneySettings(form.ai_journey_settings).enabled;
                    return (
                      <SelectItem key={form.id} value={form.id}>
                        {form.name}{enabled ? ' (AI Journey enabled)' : ''}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            {selectedAiForm && (
              <div className="space-y-4 rounded-md border border-slate-200 bg-slate-50/70 p-4" data-testid="ai-journey-form-config">
                <div className="flex items-center justify-between gap-4">
                  <div className="space-y-0.5">
                    <Label htmlFor="ai-journey-enabled" className="text-sm font-medium">
                      Enable AI Journey mode
                    </Label>
                    <p className="text-xs text-slate-500">
                      Allows applicants on this form (and eligible portal Payment Details links pointing to it) to use the guided AI chat.
                    </p>
                  </div>
                  <Switch
                    id="ai-journey-enabled"
                    checked={aiJourneyDraft.enabled}
                    onCheckedChange={(checked) => setAiJourneyDraft((prev) => ({ ...prev, enabled: checked }))}
                    data-testid="switch-ai-journey-enabled"
                  />
                </div>

                {aiJourneyDraft.enabled && (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="ai-journey-default-mode">Default presentation</Label>
                      <Select
                        value={aiJourneyDraft.default_mode}
                        onValueChange={(value) => setAiJourneyDraft((prev) => ({ ...prev, default_mode: value }))}
                      >
                        <SelectTrigger id="ai-journey-default-mode" data-testid="select-ai-journey-default-mode">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ai">Open in AI Journey chat by default</SelectItem>
                          <SelectItem value="standard">Open in standard form (with AI chat option)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="flex items-center justify-between gap-4">
                      <div className="space-y-0.5">
                        <Label htmlFor="ai-journey-fallback" className="text-sm font-medium">
                          Allow switching to standard form
                        </Label>
                        <p className="text-xs text-slate-500">
                          Shows a button in the chat header so applicants can switch to the traditional form view without losing their answers.
                        </p>
                      </div>
                      <Switch
                        id="ai-journey-fallback"
                        checked={aiJourneyDraft.allow_standard_fallback}
                        onCheckedChange={(checked) => setAiJourneyDraft((prev) => ({ ...prev, allow_standard_fallback: checked }))}
                        data-testid="switch-ai-journey-fallback"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="ai-journey-assistant-name">Assistant name (optional)</Label>
                      <Input
                        id="ai-journey-assistant-name"
                        value={aiJourneyDraft.assistant_name}
                        onChange={(e) => setAiJourneyDraft((prev) => ({ ...prev, assistant_name: e.target.value }))}
                        placeholder="e.g., Membership Assistant"
                        maxLength={100}
                        data-testid="input-ai-journey-assistant-name"
                      />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="ai-journey-welcome-message">Custom welcome message (optional)</Label>
                      <Textarea
                        id="ai-journey-welcome-message"
                        value={aiJourneyDraft.welcome_message}
                        onChange={(e) => setAiJourneyDraft((prev) => ({ ...prev, welcome_message: e.target.value }))}
                        placeholder="Leave blank to use an automatic welcome prompt based on the form."
                        rows={3}
                        maxLength={1000}
                        data-testid="input-ai-journey-welcome-message"
                      />
                    </div>
                  </>
                )}

                <Button
                  type="button"
                  onClick={() => saveAiJourneyMutation.mutate({ formId: selectedAiForm.id, settings: aiJourneyDraft })}
                  disabled={saveAiJourneyMutation.isPending}
                  data-testid="button-save-ai-journey-settings"
                >
                  {saveAiJourneyMutation.isPending ? (
                    <><Loader2 className="w-4 h-4 mr-2 animate-spin" />Saving...</>
                  ) : (
                    <><Save className="w-4 h-4 mr-2" />Save AI Journey Settings</>
                  )}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card data-testid="newsletter-form-card" className="mb-6">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Mail className="w-5 h-5 text-blue-600" />
              <CardTitle>Newsletter Signup Form</CardTitle>
            </div>
            <CardDescription>
              Select which form to use for the newsletter signup button in the public footer.
              The form must be active to appear in the dropdown.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="newsletter-form">Newsletter Form</Label>
              <Select
                value={newsletterFormId}
                onValueChange={handleNewsletterFormChange}
                disabled={formsLoading || saveNewsletterFormMutation.isPending}
              >
                <SelectTrigger id="newsletter-form" data-testid="select-newsletter-form">
                  <SelectValue placeholder="Select a form..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None (disable newsletter signup)</SelectItem>
                  {activeForms?.map(form => (
                    <SelectItem key={form.id} value={form.id}>
                      {form.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {saveNewsletterFormMutation.isPending && (
                <div className="flex items-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Saving...
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card data-testid="consent-message-card">
          <CardHeader>
            <CardTitle>Default Consent Message</CardTitle>
            <CardDescription>
              This message will appear below the submit button on all forms. 
              Leave blank if you don't want to display a default consent message.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="consent-message">Consent Message</Label>
              <Textarea
                id="consent-message"
                data-testid="input-consent-message"
                placeholder="e.g., By submitting this form, you agree to our terms and conditions and privacy policy."
                value={consentMessage}
                onChange={(e) => setConsentMessage(e.target.value)}
                rows={4}
                className="resize-none"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="privacy-settings-url">Privacy Settings URL</Label>
              <Input id="privacy-settings-url" type="url"
                data-testid="input-privacy-settings-url"
                value={privacySettingsUrl}
                onChange={(e) => setPrivacySettingsUrl(e.target.value)}
                placeholder="https://example.com/privacy-settings" />
              <p className="text-sm text-slate-500">
                Optional. Appears below the consent message and opens in a new tab.
              </p>
            </div>
            <Button 
              onClick={handleSave} 
              disabled={saveSettingsMutation.isPending}
              data-testid="button-save-settings"
            >
              {saveSettingsMutation.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 mr-2" />
                  Save Settings
                </>
              )}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

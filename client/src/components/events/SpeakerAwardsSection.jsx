// Task #3285: "Speaker awards" section for event create/edit (simple and
// complex). Admins configure a default training-voucher amount + expiry and/or
// a library badge for all speakers, with per-speaker overrides/exclusions.
// Assignment awards reconcile only after the editor successfully saves.
import React, { useState, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Award, Info, CheckCircle2, XCircle, AlertCircle } from "lucide-react";
import { base44 } from "@/api/base44Client";
import {
  emptySpeakerAwardConfig,
  configToFormState,
  formStateToConfig,
  resolveSpeakerAwardFormValue,
} from "@/lib/speakerAwardsConfig";

const NO_BADGE = "__none__";
export { configToFormState, formStateToConfig };

export default function SpeakerAwardsSection({ speakers, value, onChange, eventId, eventType, agendaItemId }) {
  const state = value || emptySpeakerAwardConfig();
  const [badges, setBadges] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [templateError, setTemplateError] = useState("");
  const [eligibility, setEligibility] = useState({});
  const { data: allGrants, error: grantsError } = useQuery({
    queryKey: ['speaker-award-grants', eventType, eventId],
    enabled: Boolean(eventId && eventType),
    queryFn: async () => {
      const response = await fetch(`/api/admin/speaker-award-grants?event_id=${encodeURIComponent(eventId)}&event_type=${encodeURIComponent(eventType)}`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load speaker award processing");
      const body = await response.json();
      if (!Array.isArray(body.grants)) throw new Error("Speaker award processing returned an invalid response");
      return body.grants;
    },
  });
  const grants = allGrants?.filter(g => (g.agenda_item_id || null) === (agendaItemId || null));

  const speakerIdsKey = useMemo(
    () => (speakers || []).map(s => s.id).sort().join(","),
    [speakers]
  );

  useEffect(() => {
    if (!state.enabled) return;
    let cancelled = false;
    base44.entities.Badge.list()
      .then(list => { if (!cancelled) setBadges((list || []).filter(b => b.is_active !== false)); })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.enabled]);

  useEffect(() => {
    if (!state.enabled) return;
    let cancelled = false;
    fetch("/api/admin/speakers/certificate-templates", { credentials: "include" })
      .then(async r => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || body.message || "Could not load certificate templates");
        return body.templates || [];
      })
      .then(list => { if (!cancelled) { setTemplates(list); setTemplateError(""); } })
      .catch(error => { if (!cancelled) setTemplateError(error.message); });
    return () => { cancelled = true; };
  }, [state.enabled]);

  useEffect(() => {
    if (!state.enabled || !speakerIdsKey) { setEligibility({}); return; }
    let cancelled = false;
    fetch("/api/admin/speaker-award-eligibility", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speaker_ids: speakerIdsKey.split(",") }),
    })
      .then(r => (r.ok ? r.json() : { eligibility: {} }))
      .then(d => { if (!cancelled) setEligibility(d.eligibility || {}); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [state.enabled, speakerIdsKey]);

  const update = (patch) => onChange({ ...state, ...patch });
  const updateDefault = (patch) => update({ default: { ...state.default, ...patch } });
  const updateOverride = (speakerId, patch) => {
    const current = state.overrides?.[speakerId];
    const base = current && !current.excluded ? current : { voucher_value: "", voucher_expiry: "", badge_id: null };
    update({ overrides: { ...state.overrides, [speakerId]: { ...base, ...patch } } });
  };
  const clearOverride = (speakerId) => {
    const next = { ...state.overrides };
    delete next[speakerId];
    update({ overrides: next });
  };

  const badgeName = (id) => badges.find(b => b.id === id)?.name || "Badge";
  const templateName = (id) => templates.find(t => t.id === id)?.name || "Certificate template";

  const grantStatusLabel = {
    pending: "Pending — will retry shortly",
    granted: "Granted",
    skipped_excluded: "Excluded",
    skipped_no_member: "Skipped — no linked member",
    skipped_no_award: "No award configured",
  };
  const rewardStatusLabel = status => ({
    issued: "Granted", waiting_start: "Waiting until start", waiting_end: "Waiting until end",
    waiting_assignment: "Waiting for a published assignment", blocked_boundary: "Pending — missing or invalid date",
    retry: "Pending — will retry", skipped_no_award: "Not configured", skipped_excluded: "Excluded",
    skipped_no_member: "Not eligible", cancelled: "Assignment removed",
  }[status] || status || "Pending");

  return (
    <div className="space-y-3 border border-slate-200 rounded-lg p-4" data-testid="section-speaker-awards">
      <div className="flex items-center justify-between">
        <Label className="flex items-center gap-2">
          <Award className="h-4 w-4 text-slate-500" />
          Speaker Awards
        </Label>
        <Switch
          checked={state.enabled}
          onCheckedChange={(checked) => update({ enabled: checked })}
          data-testid="switch-speaker-awards"
        />
      </div>

      {grants && (
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2" data-testid="list-speaker-award-grants">
          <p className="text-sm font-medium text-slate-700">Speaker award processing</p>
          {grants.map(g => (
            <div key={g.id} className="flex items-start gap-2 text-sm text-slate-600">
              {g.status === "granted"
                ? <CheckCircle2 className="w-4 h-4 text-green-600 mt-0.5 shrink-0" />
                : <XCircle className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />}
              <span>
                <span className="font-medium">{g.speaker_name || g.speaker_id}</span>
                {" — "}{grantStatusLabel[g.status] || g.status}
                 {g.lifecycle_version === 1 && `; badge: ${rewardStatusLabel(g.badge_state)}${g.badge_error ? ` (${g.badge_error})` : ""}; voucher: ${rewardStatusLabel(g.voucher_state)}${g.voucher_error ? ` (${g.voucher_error})` : ""}`}
                {g.agenda_snapshot && `; ${g.agenda_snapshot.description || 'Agenda item'} (${g.agenda_snapshot.start_date})`}
                {g.recognition && `; certificate ${g.recognition.certificate_status}`}
                {g.voucher_id && g.voucher_value ? `; voucher £${g.voucher_value}` : ""}
                {g.member_badge_id && g.badge_name ? `; badge "${g.badge_name}"` : ""}
                {g.speaker_badge_status && g.badge_name ? `; speaker badge "${g.badge_name}" (${g.speaker_badge_status})` : ""}
                {g.certificate_status ? `; certificate ${g.certificate_status}` : ""}
                {g.detail ? ` (${g.detail})` : ""}
              </span>
            </div>
          ))}
        </div>
      )}
      {grantsError && <p role="alert" className="text-xs text-red-600">{grantsError.message}</p>}

      {state.enabled && (
        <>
          <div className="flex items-start gap-2 text-xs text-slate-500">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Badges, vouchers and certificates are awarded independently at assignment, start or end.
              Assignment awards require a successfully saved, published assignment; draft saves issue nothing.
              Start and end use the parent event, or the assigned agenda item for training events, in the event timezone.
              Training vouchers can only be awarded when the speaker is a member connected to an organisation
              (the voucher is credited to that organisation).
              Certificates are issued to all speakers (including those without a linked member) and emailed automatically when a valid speaker email is on file.
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label htmlFor="award-voucher-value" className="text-xs">Voucher amount (£)</Label>
              <Input
                id="award-voucher-value"
                type="number"
                min="0"
                step="0.01"
                value={state.default.voucher_value}
                onChange={(e) => updateDefault({ voucher_value: e.target.value })}
                placeholder="e.g. 100"
                data-testid="input-award-voucher-value"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="award-voucher-expiry" className="text-xs">Voucher expiry date</Label>
              <Input
                id="award-voucher-expiry"
                type="date"
                value={state.default.voucher_expiry}
                onChange={(e) => updateDefault({ voucher_expiry: e.target.value })}
                data-testid="input-award-voucher-expiry"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Badge</Label>
              <Select
                value={state.default.badge_id || NO_BADGE}
                onValueChange={(v) => updateDefault({ badge_id: v === NO_BADGE ? null : v })}
              >
                <SelectTrigger data-testid="select-award-badge">
                  <SelectValue placeholder="No badge" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_BADGE}>No badge</SelectItem>
                  {badges.map(b => (
                    <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Certificate template (optional)</Label>
            <Select
              value={state.default.certificate_template_id || NO_BADGE}
              onValueChange={(v) => updateDefault({ certificate_template_id: v === NO_BADGE ? null : v })}
            >
              <SelectTrigger data-testid="select-award-certificate">
                <SelectValue placeholder="No certificate" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_BADGE}>No certificate</SelectItem>
                {templates.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {templateError && <p role="alert" className="text-xs text-red-600">{templateError}</p>}
            {state.default.certificate_template_id && !templates.some(t => t.id === state.default.certificate_template_id) && !templateError && (
              <p className="text-xs text-amber-700">Selected certificate template is no longer active or available.</p>
            )}
          </div>
          {[
            { key: "badge", label: "Badge timing" },
            { key: "voucher", label: "Voucher timing" },
            { key: "certificate", label: "Certificate timing" },
          ].map(({ key: reward, label }) => (
          <div key={reward} className="space-y-1">
            <Label className="text-xs">{label}</Label>
            <Select
              value={state[`${reward}_timing`] || "event_start"}
              onValueChange={(timing) => update({ [`${reward}_timing`]: timing })}
            >
              <SelectTrigger data-testid={`select-award-${reward}-timing`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="on_assignment">At assignment</SelectItem>
                <SelectItem value="event_start">At start</SelectItem>
                <SelectItem value="event_end">At end</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-slate-500">Already issued awards are retained and never reissued by timing edits. Missing or invalid boundaries remain pending.</p>
          </div>
          ))}
          {state.default.voucher_value && !state.default.voucher_expiry && (
            <div className="flex items-center gap-2 text-xs text-warning-foreground">
              <AlertCircle className="w-4 h-4 text-warning" />
              <span>Set an expiry date — vouchers cannot be awarded without one.</span>
            </div>
          )}

          {(speakers || []).length === 0 ? (
            <p className="text-xs text-slate-500">No speakers selected yet. The award above will apply to speakers you add.</p>
          ) : (
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-600">Per-speaker awards</p>
              {(speakers || []).map(speaker => {
                const elig = eligibility[speaker.id];
                const override = state.overrides?.[speaker.id];
                const excluded = override?.excluded === true;
                const hasOverride = override && !excluded;
                const award = resolveSpeakerAwardFormValue(state, speaker.id);
                return (
                  <div key={speaker.id} className="border border-slate-200 rounded-md p-3 space-y-2" data-testid={`speaker-award-row-${speaker.id}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-slate-800">{speaker.full_name}</span>
                      {elig && (
                        elig.voucher_eligible ? (
                          <Badge variant="outline" className="text-green-700 border-green-300">
                            Voucher eligible{elig.organization_name ? ` — ${elig.organization_name}` : ""}
                          </Badge>
                        ) : elig.badge_eligible ? (
                          <Badge variant="outline" className="text-amber-700 border-amber-300">Member, no organisation — badge only</Badge>
                        ) : (
                          <Badge variant="outline" className="text-slate-500">No linked member — speaker recognition and certificates still available</Badge>
                        )
                      )}
                      <div className="ml-auto flex items-center gap-2">
                        {!excluded && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => (hasOverride ? clearOverride(speaker.id) : updateOverride(speaker.id, {}))}
                            data-testid={`button-award-override-${speaker.id}`}
                          >
                            {hasOverride ? "Use default" : "Override"}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => (excluded ? clearOverride(speaker.id) : update({ overrides: { ...state.overrides, [speaker.id]: { excluded: true } } }))}
                          data-testid={`button-award-exclude-${speaker.id}`}
                        >
                          {excluded ? "Include" : "Exclude"}
                        </Button>
                      </div>
                    </div>

                    {excluded ? (
                      <p className="text-xs text-slate-500">Excluded — this speaker receives no award.</p>
                    ) : hasOverride ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label className="text-xs">Voucher amount (£)</Label>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={override.voucher_value ?? ""}
                            onChange={(e) => updateOverride(speaker.id, { voucher_value: e.target.value })}
                            placeholder={state.default.voucher_value || "Default"}
                            data-testid={`input-override-voucher-value-${speaker.id}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Voucher expiry</Label>
                          <Input
                            type="date"
                            value={override.voucher_expiry ?? ""}
                            onChange={(e) => updateOverride(speaker.id, { voucher_expiry: e.target.value })}
                            data-testid={`input-override-voucher-expiry-${speaker.id}`}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Badge</Label>
                          <Select
                            value={override.badge_id || NO_BADGE}
                            onValueChange={(v) => updateOverride(speaker.id, { badge_id: v === NO_BADGE ? null : v })}
                          >
                            <SelectTrigger data-testid={`select-override-badge-${speaker.id}`}>
                              <SelectValue placeholder="Default badge" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NO_BADGE}>Use default</SelectItem>
                              {badges.map(b => (
                                <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Certificate</Label>
                            <Select
                              value={!Object.hasOwn(override, "certificate_template_id")
                                ? "__inherit__" : override.certificate_template_id || NO_BADGE}
                              onValueChange={(v) => {
                                if (v === "__inherit__") {
                                  const next = { ...override };
                                  delete next.certificate_template_id;
                                  update({ overrides: { ...state.overrides, [speaker.id]: next } });
                                } else {
                                  updateOverride(speaker.id, { certificate_template_id: v === NO_BADGE ? null : v });
                                }
                              }}
                            >
                              <SelectTrigger data-testid={`select-override-certificate-${speaker.id}`}>
                                <SelectValue placeholder="Use default" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__inherit__">Use default</SelectItem>
                                <SelectItem value={NO_BADGE}>No certificate for this speaker</SelectItem>
                                {templates.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        {award.voucher_value && award.voucher_expiry ? `Voucher £${award.voucher_value} (expires ${award.voucher_expiry})` : "No voucher"}
                        {award.badge_id ? ` · Badge: ${badgeName(award.badge_id)}` : " · No badge"}
                        {award.certificate_template_id ? ` · Certificate: ${templateName(award.certificate_template_id)}` : " · No certificate"}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
